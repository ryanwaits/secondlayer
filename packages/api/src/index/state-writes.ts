import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import { ValidationError } from "@secondlayer/shared/errors";
import { parsePrincipal } from "@secondlayer/stacks/utils";
import type { Kysely, RawBuilder } from "kysely";
import type { StreamsReorg, StreamsReorgsReader } from "../streams/reorgs.ts";
import {
	type IndexCursorInput,
	encodeIndexCursor,
	parseCursor,
	parseIndexBaseQuery,
	parseNonNegativeInteger,
	readReorgsForEvents,
} from "./_shared.ts";
import { type IndexTip, indexSourceWindowTip } from "./tip.ts";

/**
 * `GET /v1/index/state-writes`: the node's opt-in `state_writes` (the exact
 * MARF writes each block committed, in node order), served the way the
 * `vm_events` types are on `/v1/index/events`: source tip, cursor
 * `<block_height>:<ordinal>`, reorgs overlapped by height.
 *
 * Present only from the height this instance's node subscribed to the
 * `state_writes` observer key. Reads ride the `(block_height, ordinal)`
 * primary key; `tx_context` looks each writing tx up through
 * `transactions_height_tx_index_uniq` within its own block.
 */
export const STATE_WRITES_FILTERS = [
	"limit",
	"cursor",
	"from_cursor",
	"from_height",
	"to_height",
	"block_height",
	"contract_id",
	"principal",
	"tx_context",
] as const;

export type StateWriteTxContext = {
	tx_id: string | null;
	tx_sender: string | null;
	tx_type: string | null;
	tx_status: string | null;
	tx_contract_id: string | null;
	tx_function_name: string | null;
};

export type IndexStateWrite = {
	cursor: string;
	block_height: number;
	ordinal: number;
	tx_index: number | null;
	key: string;
	value_hex: string;
} & Partial<StateWriteTxContext>;

export type StateWritesResponse = {
	state_writes: IndexStateWrite[];
	next_cursor: string | null;
	tip: IndexTip;
	reorgs: StreamsReorg[];
};

export type ReadStateWritesParams = {
	/** Exclusive keyset: `event_index` is the ordinal. */
	after?: IndexCursorInput;
	fromHeight: number;
	toHeight: number;
	limit: number;
	contractId?: string;
	principal?: string;
	txContext?: boolean;
	db?: Kysely<Database>;
};

export type ReadStateWritesResult = {
	state_writes: IndexStateWrite[];
	next_cursor: string | null;
};

export type StateWritesReader = (
	params: ReadStateWritesParams,
) => Promise<ReadStateWritesResult>;

type StateWriteRow = {
	block_height: string | number;
	ordinal: string | number;
	tx_index: string | number | null;
	key: string;
	value_hex: string;
} & Partial<StateWriteTxContext>;

const CONTRACT_ID = /^S[0-9A-Z]{1,40}\.[a-zA-Z][a-zA-Z0-9_-]{0,127}$/;

/**
 * Every key a contract's data maps and vars live under (`vm::<c>::0::…`,
 * `vm::<c>::1::…`, and its FT/NFT keys). `starts_with`, not LIKE: `_` in a
 * contract name would be a wildcard.
 */
export function contractKeyPrefix(contractId: string): string {
	return `vm::${contractId}::`;
}

export const TX_CONTEXT_JOIN = sql`
	LEFT JOIN LATERAL (
		SELECT t.tx_id, t.sender AS tx_sender, t.type AS tx_type,
			t.status AS tx_status, t.contract_id AS tx_contract_id,
			t.function_name AS tx_function_name
		FROM transactions t
		WHERE t.block_height = sw.block_height AND t.tx_index = sw.tx_index
		LIMIT 1
	) tx ON true`;

export const TX_CONTEXT_COLUMNS = sql`, tx.tx_id, tx.tx_sender, tx.tx_type, tx.tx_status, tx.tx_contract_id, tx.tx_function_name`;

export function stateWritesQuery(
	params: Omit<ReadStateWritesParams, "db">,
): RawBuilder<StateWriteRow> {
	const principalSource =
		params.principal && params.contractId
			? sql`state_write_principals p
				CROSS JOIN LATERAL (
					SELECT s.block_height, s.ordinal, s.tx_index, s.key, s.value
					FROM state_writes s
					WHERE s.block_height = p.block_height AND s.ordinal = p.ordinal
					LIMIT 1
				) sw`
			: null;
	const order = principalSource ? sql.raw("p") : sql.raw("sw");
	const predicates: RawBuilder<unknown>[] = [
		sql`b.canonical = true`,
		sql`${order}.block_height >= ${params.fromHeight}`,
		sql`${order}.block_height <= ${params.toHeight}`,
	];
	if (params.after) {
		predicates.push(
			sql`(${order}.block_height, ${order}.ordinal) > (${params.after.block_height}, ${params.after.event_index})`,
		);
	}
	if (principalSource) {
		predicates.push(
			sql`p.principal = ${params.principal}`,
			sql`p.contract_id = ${params.contractId}`,
		);
	} else if (params.contractId) {
		predicates.push(
			sql`starts_with(sw.key, 'vm::')`,
			sql`split_part(sw.key, '::', 2) = ${params.contractId}`,
			sql`starts_with(sw.key, ${contractKeyPrefix(params.contractId)})`,
		);
	}
	return sql<StateWriteRow>`
		SELECT sw.block_height, sw.ordinal, sw.tx_index, sw.key, encode(sw.value, 'hex') AS value_hex
			${params.txContext ? TX_CONTEXT_COLUMNS : sql``}
		FROM ${principalSource ?? sql`state_writes sw`}
		INNER JOIN blocks b ON b.height = sw.block_height
		${params.txContext ? TX_CONTEXT_JOIN : sql``}
		WHERE ${sql.join(predicates, sql` AND `)}
		ORDER BY ${order}.block_height ASC, ${order}.ordinal ASC
		LIMIT ${params.limit}
	`;
}

export async function readStateWrites(
	params: ReadStateWritesParams,
): Promise<ReadStateWritesResult> {
	if (params.toHeight < params.fromHeight) {
		return { state_writes: [], next_cursor: null };
	}
	const db = params.db ?? getSourceReadDb();
	const { rows } = await stateWritesQuery(params).execute(db);

	const stateWrites = rows.map((row): IndexStateWrite => {
		const blockHeight = Number(row.block_height);
		const ordinal = Number(row.ordinal);
		return {
			cursor: encodeIndexCursor({
				block_height: blockHeight,
				event_index: ordinal,
			}),
			block_height: blockHeight,
			ordinal,
			tx_index: row.tx_index === null ? null : Number(row.tx_index),
			key: row.key,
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
		};
	});
	return {
		state_writes: stateWrites,
		next_cursor: stateWrites.at(-1)?.cursor ?? null,
	};
}

export async function readBlockStateWrites(
	height: number,
	db: Kysely<Database> = getSourceReadDb(),
): Promise<Omit<IndexStateWrite, "cursor" | "block_height">[]> {
	const { rows } = await sql<StateWriteRow>`
		SELECT sw.ordinal, sw.tx_index, sw.key, encode(sw.value, 'hex') AS value_hex
		FROM state_writes sw
		INNER JOIN blocks b ON b.height = sw.block_height
		WHERE sw.block_height = ${height} AND b.canonical = true
		ORDER BY sw.ordinal ASC
	`.execute(db);
	return rows.map((row) => ({
		ordinal: Number(row.ordinal),
		tx_index: row.tx_index === null ? null : Number(row.tx_index),
		key: row.key,
		value_hex: row.value_hex,
	}));
}

export function parseStateWritesFilters(query: URLSearchParams): {
	contractId?: string;
	principal?: string;
	txContext: boolean;
} {
	const contractId = query.get("contract_id") ?? undefined;
	if (contractId !== undefined && !CONTRACT_ID.test(contractId)) {
		throw new ValidationError(
			"contract_id must be one contract principal, <address>.<contract-name>",
		);
	}
	const principal = query.get("principal") ?? undefined;
	if (principal !== undefined) {
		if (parsePrincipal(principal) === null) {
			throw new ValidationError(
				"principal must be one Stacks address or contract principal",
			);
		}
		if (contractId === undefined) {
			throw new ValidationError("principal needs contract_id");
		}
	}
	const raw = query.get("tx_context");
	if (raw !== null && raw !== "true" && raw !== "false") {
		throw new ValidationError("tx_context must be true or false");
	}
	return {
		contractId,
		...(principal === undefined ? {} : { principal }),
		txContext: raw === "true",
	};
}

export function resolveStateWritesQuery(
	query: URLSearchParams,
): URLSearchParams {
	const raw = query.get("block_height");
	if (raw === null) return query;
	const height = parseNonNegativeInteger(raw, "block_height");
	if (query.has("from_height") || query.has("to_height")) {
		throw new ValidationError(
			"block_height and from_height/to_height are mutually exclusive",
		);
	}
	const resolved = new URLSearchParams(query);
	resolved.delete("block_height");
	resolved.set("to_height", String(height));
	const cursor = query.get("cursor") ?? query.get("from_cursor");
	if (cursor === null) {
		resolved.set("from_height", String(height));
	} else if (parseCursor(cursor).block_height !== height) {
		throw new ValidationError("cursor must sit at block_height");
	}
	return resolved;
}

export async function getStateWritesResponse(opts: {
	query: URLSearchParams;
	tip: IndexTip;
	readStateWrites?: StateWritesReader;
	readReorgs?: StreamsReorgsReader;
}): Promise<StateWritesResponse> {
	const filters = parseStateWritesFilters(opts.query);
	// Writes land with the block: no decoder, so the source tip bounds them.
	const tip = indexSourceWindowTip(opts.tip);
	const base = parseIndexBaseQuery(opts.query, tip);
	// Ordinals are a second clock: overlap reorgs by height, never by ordinal.
	const reorgOpts = { overlap: "height" } as const;

	if (base.cursorPastTip) {
		return {
			state_writes: [],
			next_cursor: base.cursorRaw ?? null,
			tip,
			reorgs: base.cursor
				? await readReorgsForEvents([base.cursor], opts.readReorgs, reorgOpts)
				: [],
		};
	}

	const read = opts.readStateWrites ?? readStateWrites;
	const result = await read({
		after: base.cursor,
		fromHeight: base.fromHeight,
		toHeight: base.toHeight,
		limit: base.limit,
		...filters,
	});

	let span: IndexCursorInput[] = result.state_writes.map((row) => ({
		block_height: row.block_height,
		event_index: row.ordinal,
	}));
	// A resumed feed must report a rollback of the consumer's checkpoint even
	// when the page is empty or starts at a later height.
	if (base.cursor) {
		span = [
			base.cursor,
			span.at(-1) ?? {
				block_height: Math.max(base.cursor.block_height, base.toHeight),
				event_index: 0,
			},
		];
	}

	return {
		state_writes: result.state_writes,
		next_cursor: result.next_cursor,
		tip,
		reorgs: await readReorgsForEvents(span, opts.readReorgs, reorgOpts),
	};
}
