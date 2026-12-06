import { getSourceReadDb, sql } from "@secondlayer/shared/db";
import type { Database } from "@secondlayer/shared/db/schema";
import { ValidationError } from "@secondlayer/shared/errors";
import { parsePrincipal } from "@secondlayer/stacks/utils";
import type { Kysely, RawBuilder } from "kysely";
import { parseLimit } from "./_shared.ts";
import { type IndexTip, indexSourceWindowTip } from "./tip.ts";

export const PRINCIPAL_CONTRACTS_FILTERS = ["cursor", "limit"] as const;

export type IndexPrincipalContract = {
	contract_id: string;
	first_height: number;
	last_height: number;
	writes: number;
};

export type PrincipalContractsResponse = {
	contracts: IndexPrincipalContract[];
	next_cursor: string | null;
	tip: IndexTip;
};

export type ReadPrincipalContractsParams = {
	principal: string;
	afterContractId?: string;
	limit: number;
	db?: Kysely<Database>;
};

export type PrincipalContractsReader = (
	params: ReadPrincipalContractsParams,
) => Promise<IndexPrincipalContract[]>;

type PrincipalContractDbRow = {
	contract_id: string;
	first_height: string | number;
	last_height: string | number;
	writes: string | number;
};

export function encodePrincipalContractsCursor(contractId: string): string {
	return Buffer.from(contractId, "utf8").toString("base64url");
}

export function decodePrincipalContractsCursor(raw: string): string {
	const contractId = Buffer.from(raw, "base64url").toString("utf8");
	if (
		contractId.length === 0 ||
		encodePrincipalContractsCursor(contractId) !== raw
	) {
		throw new ValidationError(
			"cursor must be a next_cursor from /v1/index/principals/{principal}/contracts",
		);
	}
	return contractId;
}

export function parsePrincipalParam(raw: string): string {
	if (parsePrincipal(raw) === null) {
		throw new ValidationError(
			"principal must be one Stacks address or contract principal",
		);
	}
	return raw;
}

function nextContractQuery(
	principal: string,
	after: RawBuilder<unknown> | null,
): RawBuilder<unknown> {
	return sql`(
		SELECT p.contract_id
		FROM state_write_principals p
		INNER JOIN blocks b ON b.height = p.block_height AND b.canonical = true
		WHERE p.principal = ${principal}
			${after === null ? sql`` : sql`AND p.contract_id > ${after}`}
		ORDER BY p.contract_id
		LIMIT 1
	)`;
}

export function principalContractsQuery(
	params: Omit<ReadPrincipalContractsParams, "db">,
): RawBuilder<PrincipalContractDbRow> {
	const first = nextContractQuery(
		params.principal,
		params.afterContractId === undefined
			? null
			: sql`${params.afterContractId}`,
	);
	const next = nextContractQuery(params.principal, sql`c.contract_id`);
	const range = sql`p.principal = ${params.principal} AND p.contract_id = c.contract_id`;
	return sql<PrincipalContractDbRow>`
		WITH RECURSIVE c (contract_id, n) AS (
			SELECT ${first}, 1
			UNION ALL
			SELECT ${next}, c.n + 1
			FROM c
			WHERE c.contract_id IS NOT NULL AND c.n < ${params.limit}
		)
		SELECT c.contract_id,
			(
				SELECT p.block_height
				FROM state_write_principals p
				INNER JOIN blocks b ON b.height = p.block_height AND b.canonical = true
				WHERE ${range}
				ORDER BY p.block_height ASC
				LIMIT 1
			) AS first_height,
			(
				SELECT p.block_height
				FROM state_write_principals p
				INNER JOIN blocks b ON b.height = p.block_height AND b.canonical = true
				WHERE ${range}
				ORDER BY p.block_height DESC
				LIMIT 1
			) AS last_height,
			(
				SELECT count(*) FROM state_write_principals p WHERE ${range}
			) - (
				SELECT count(*)
				FROM blocks b
				INNER JOIN state_write_principals p ON p.block_height = b.height
				WHERE b.canonical = false AND ${range}
			) AS writes
		FROM c
		WHERE c.contract_id IS NOT NULL
		ORDER BY c.contract_id
	`;
}

export async function readPrincipalContracts(
	params: ReadPrincipalContractsParams,
): Promise<IndexPrincipalContract[]> {
	const db = params.db ?? getSourceReadDb();
	const { rows } = await principalContractsQuery(params).execute(db);
	return rows.map((row) => ({
		contract_id: row.contract_id,
		first_height: Number(row.first_height),
		last_height: Number(row.last_height),
		writes: Number(row.writes),
	}));
}

export async function getPrincipalContractsResponse(opts: {
	principal: string;
	query: URLSearchParams;
	tip: IndexTip;
	readPrincipalContracts?: PrincipalContractsReader;
}): Promise<PrincipalContractsResponse> {
	const principal = parsePrincipalParam(opts.principal);
	const rawCursor = opts.query.get("cursor");
	const limit = parseLimit(opts.query.get("limit") ?? undefined);
	const read = opts.readPrincipalContracts ?? readPrincipalContracts;
	const contracts = await read({
		principal,
		...(rawCursor === null
			? {}
			: { afterContractId: decodePrincipalContractsCursor(rawCursor) }),
		limit,
	});
	const last = contracts.at(-1);
	return {
		contracts,
		next_cursor:
			last && contracts.length >= limit
				? encodePrincipalContractsCursor(last.contract_id)
				: null,
		tip: indexSourceWindowTip(opts.tip),
	};
}
