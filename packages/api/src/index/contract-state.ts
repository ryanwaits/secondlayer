import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import { ValidationError } from "@secondlayer/shared/errors";
import type { Kysely, RawBuilder } from "kysely";
import { parseLimit, parseNonNegativeInteger } from "./_shared.ts";
import {
	type StateWriteTxContext,
	TX_CONTEXT_COLUMNS,
	TX_CONTEXT_JOIN,
	contractKeyPrefix,
	parseStateWritesFilters,
} from "./state-writes.ts";
import { type IndexTip, indexSourceWindowTip } from "./tip.ts";

export const CONTRACT_STATE_FILTERS = [
	"contract_id",
	"principal",
	"at_height",
	"cursor",
	"limit",
	"tx_context",
] as const;

export type IndexContractStateRow = {
	key: string;
	block_height: number;
	ordinal: number;
	tx_index: number | null;
	value_hex: string;
} & Partial<StateWriteTxContext>;

export type ContractStateResponse = {
	state: IndexContractStateRow[];
	next_cursor: string | null;
	at_height: number;
	tip: IndexTip;
};

export type ReadContractStateParams = {
	contractId: string;
	principal?: string;
	atHeight: number;
	afterKey?: string;
	limit: number;
	txContext?: boolean;
	db?: Kysely<Database>;
};

export type ContractStateReader = (
	params: ReadContractStateParams,
) => Promise<IndexContractStateRow[]>;

type ContractStateDbRow = {
	key: string;
	block_height: string | number;
	ordinal: string | number;
	tx_index: string | number | null;
	value_hex: string;
} & Partial<StateWriteTxContext>;

const MAP_STORE_TYPE = "0";
const MAP_DELETE_VALUE_HEX = "3039";

export function encodeContractStateCursor(key: string): string {
	return Buffer.from(key, "utf8").toString("base64url");
}

export function decodeContractStateCursor(raw: string): string {
	const key = Buffer.from(raw, "base64url").toString("utf8");
	if (key.length === 0 || encodeContractStateCursor(key) !== raw) {
		throw new ValidationError(
			"cursor must be a next_cursor from /v1/index/state",
		);
	}
	return key;
}

function latestWritesQuery(
	params: Omit<ReadContractStateParams, "db" | "limit" | "txContext">,
): RawBuilder<unknown> {
	const afterKey =
		params.afterKey === undefined
			? sql``
			: sql`AND sw.key > ${params.afterKey}`;
	if (params.principal) {
		return sql`
			SELECT DISTINCT ON (sw.key) sw.key, sw.block_height, sw.ordinal, sw.tx_index, sw.value
			FROM state_write_principals p
			CROSS JOIN LATERAL (
				SELECT s.block_height, s.ordinal, s.tx_index, s.key, s.value
				FROM state_writes s
				WHERE s.block_height = p.block_height AND s.ordinal = p.ordinal
				LIMIT 1
			) sw
			INNER JOIN blocks b ON b.height = sw.block_height AND b.canonical = true
			WHERE p.principal = ${params.principal}
				AND p.contract_id = ${params.contractId}
				AND p.block_height <= ${params.atHeight}
				${afterKey}
			ORDER BY sw.key, sw.block_height DESC, sw.ordinal DESC`;
	}
	return sql`
		SELECT DISTINCT ON (sw.key) sw.key, sw.block_height, sw.ordinal, sw.tx_index, sw.value
		FROM state_writes sw
		INNER JOIN blocks b ON b.height = sw.block_height AND b.canonical = true
		WHERE starts_with(sw.key, 'vm::')
			AND split_part(sw.key, '::', 2) = ${params.contractId}
			AND starts_with(sw.key, ${contractKeyPrefix(params.contractId)})
			AND sw.block_height <= ${params.atHeight}
			${afterKey}
		ORDER BY sw.key, sw.block_height DESC, sw.ordinal DESC`;
}

export function contractStateQuery(
	params: Omit<ReadContractStateParams, "db">,
): RawBuilder<ContractStateDbRow> {
	return sql<ContractStateDbRow>`
		SELECT sw.key, sw.block_height, sw.ordinal, sw.tx_index, encode(sw.value, 'hex') AS value_hex
			${params.txContext ? TX_CONTEXT_COLUMNS : sql``}
		FROM (${latestWritesQuery(params)}) sw
		${params.txContext ? TX_CONTEXT_JOIN : sql``}
		WHERE NOT (
			split_part(sw.key, '::', 3) = ${MAP_STORE_TYPE}
			AND sw.value = decode(${MAP_DELETE_VALUE_HEX}, 'hex')
		)
		ORDER BY sw.key
		LIMIT ${params.limit}
	`;
}

export async function readContractState(
	params: ReadContractStateParams,
): Promise<IndexContractStateRow[]> {
	const db = params.db ?? getSourceReadDb();
	const { rows } = await contractStateQuery(params).execute(db);
	return rows.map(
		(row): IndexContractStateRow => ({
			key: row.key,
			block_height: Number(row.block_height),
			ordinal: Number(row.ordinal),
			tx_index: row.tx_index === null ? null : Number(row.tx_index),
			value_hex: row.value_hex,
			...(params.txContext
				? {
						tx_id: row.tx_id ?? null,
						tx_sender: row.tx_sender ?? null,
						tx_type: row.tx_type ?? null,
						tx_status: row.tx_status ?? null,
						tx_contract_id: row.tx_contract_id ?? null,
						tx_function_name: row.tx_function_name ?? null,
					}
				: {}),
		}),
	);
}

export type ContractStateQuery = {
	contractId: string;
	principal?: string;
	txContext: boolean;
	atHeight: number;
	afterKey?: string;
	limit: number;
};

export function parseContractStateQuery(
	query: URLSearchParams,
	tip: IndexTip,
): ContractStateQuery {
	const { contractId, principal, txContext } = parseStateWritesFilters(query);
	if (contractId === undefined) {
		throw new ValidationError("contract_id is required");
	}
	const rawAt = query.get("at_height");
	const atHeight =
		rawAt === null
			? tip.block_height
			: parseNonNegativeInteger(rawAt, "at_height");
	if (atHeight > tip.block_height) {
		throw new ValidationError(
			`at_height must be at or below the tip (${tip.block_height})`,
		);
	}
	const rawCursor = query.get("cursor");
	return {
		contractId,
		...(principal === undefined ? {} : { principal }),
		txContext,
		atHeight,
		...(rawCursor === null
			? {}
			: { afterKey: decodeContractStateCursor(rawCursor) }),
		limit: parseLimit(query.get("limit") ?? undefined),
	};
}

export async function getContractStateResponse(opts: {
	query: URLSearchParams;
	tip: IndexTip;
	readContractState?: ContractStateReader;
}): Promise<ContractStateResponse> {
	const tip = indexSourceWindowTip(opts.tip);
	const params = parseContractStateQuery(opts.query, tip);
	const read = opts.readContractState ?? readContractState;
	const state = await read(params);
	const last = state.at(-1);
	return {
		state,
		next_cursor:
			last && state.length >= params.limit
				? encodeContractStateCursor(last.key)
				: null,
		at_height: params.atHeight,
		tip,
	};
}
