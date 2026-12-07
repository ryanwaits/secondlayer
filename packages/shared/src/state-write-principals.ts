import { type ClarityValue, deserializeCV } from "@secondlayer/stacks/clarity";
import { c32address } from "@secondlayer/stacks/utils";
import type { Sql } from "postgres";

export type StateWritePrincipals = {
	contractId: string;
	principals: string[];
};

export type StateWritePrincipalRow = {
	principal: string;
	contract_id: string;
	block_height: number;
	ordinal: number;
};

export type StateWriteKeyRow = {
	block_height: number | string | bigint;
	ordinal: number;
	key: string;
};

const KEY_SEPARATOR = "::";
const MAP_ENTRY_KIND = "0";
const FUNGIBLE_BALANCE_KIND = "2";

export function principalsInStateWriteKey(
	key: string,
): StateWritePrincipals | null {
	const parts = key.split(KEY_SEPARATOR);
	if (parts.length < 5 || parts[0] !== "vm") return null;
	const [, contractId, kind] = parts as [string, string, string];
	const subject = parts.slice(4).join(KEY_SEPARATOR);
	if (contractId === "" || subject === "") return null;

	const principals =
		kind === MAP_ENTRY_KIND
			? principalsInMapKey(subject)
			: kind === FUNGIBLE_BALANCE_KIND
				? principalsInTokenOwner(subject)
				: null;
	if (principals === null || principals.length === 0) return null;
	return { contractId, principals };
}

function principalsInMapKey(hex: string): string[] | null {
	let value: ClarityValue;
	try {
		value = deserializeCV(hex);
	} catch {
		return null;
	}
	const found = new Set<string>();
	collectPrincipals(value, found);
	return [...found];
}

function collectPrincipals(value: ClarityValue, found: Set<string>): void {
	switch (value.type) {
		case "address":
		case "contract":
			found.add(value.value);
			return;
		case "some":
		case "ok":
		case "err":
			collectPrincipals(value.value, found);
			return;
		case "list":
			for (const item of value.value) collectPrincipals(item, found);
			return;
		case "tuple":
			for (const item of Object.values(value.value)) {
				collectPrincipals(item, found);
			}
			return;
		default:
			return;
	}
}

type OwnerAddress = [number, number[]];
type TokenOwner =
	| { Standard: OwnerAddress }
	| { Contract: { issuer: OwnerAddress; name: string } };

export function principalsInTokenOwner(json: string): string[] | null {
	let owner: TokenOwner;
	try {
		owner = JSON.parse(json) as TokenOwner;
	} catch {
		return null;
	}
	try {
		if (owner && "Standard" in owner) {
			return [ownerAddress(owner.Standard)];
		}
		if (
			owner &&
			"Contract" in owner &&
			typeof owner.Contract.name === "string"
		) {
			return [`${ownerAddress(owner.Contract.issuer)}.${owner.Contract.name}`];
		}
	} catch {
		return null;
	}
	return null;
}

function ownerAddress([version, hash]: OwnerAddress): string {
	if (
		!Number.isInteger(version) ||
		!Array.isArray(hash) ||
		hash.length !== 20 ||
		!hash.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
	) {
		throw new Error("token owner is not a version byte and 20-byte hash");
	}
	return c32address(version, Buffer.from(hash).toString("hex"));
}

export function stateWritePrincipalRows(
	writes: readonly StateWriteKeyRow[],
): StateWritePrincipalRow[] {
	const rows: StateWritePrincipalRow[] = [];
	for (const write of writes) {
		const named = principalsInStateWriteKey(write.key);
		if (named === null) continue;
		for (const principal of named.principals) {
			rows.push({
				principal,
				contract_id: named.contractId,
				block_height: Number(write.block_height),
				ordinal: write.ordinal,
			});
		}
	}
	return rows;
}

type RawSql = Pick<Sql, "unsafe">;

const BACKFILL_PAGE_ROWS = 5_000;

export async function backfillStateWritePrincipals(
	sql: RawSql,
	fromHeight: number,
	toHeight: number,
): Promise<number> {
	let inserted = 0;
	let cursor = { height: fromHeight, ordinal: -1 };
	for (;;) {
		const page = (await sql.unsafe(
			`SELECT block_height, ordinal, key FROM state_writes
			WHERE (block_height, ordinal) > ($1::bigint, $2::integer)
				AND block_height <= $3::bigint
			ORDER BY block_height, ordinal
			LIMIT ${BACKFILL_PAGE_ROWS}`,
			[cursor.height, cursor.ordinal, toHeight],
		)) as unknown as StateWriteKeyRow[];
		if (page.length === 0) return inserted;
		inserted += await insertStateWritePrincipals(
			sql,
			stateWritePrincipalRows(page),
		);
		const last = page[page.length - 1] as StateWriteKeyRow;
		cursor = { height: Number(last.block_height), ordinal: last.ordinal };
		if (page.length < BACKFILL_PAGE_ROWS) return inserted;
	}
}

export function insertStateWritePrincipalsStatement(
	rows: readonly StateWritePrincipalRow[],
): { text: string; params: [string[], string[], number[], number[]] } {
	return {
		text: `INSERT INTO state_write_principals (principal, contract_id, block_height, ordinal)
		SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[], $4::integer[])
		ON CONFLICT DO NOTHING`,
		params: [
			rows.map((row) => row.principal),
			rows.map((row) => row.contract_id),
			rows.map((row) => row.block_height),
			rows.map((row) => row.ordinal),
		],
	};
}

export async function insertStateWritePrincipals(
	sql: RawSql,
	rows: readonly StateWritePrincipalRow[],
): Promise<number> {
	if (rows.length === 0) return 0;
	const { text, params } = insertStateWritePrincipalsStatement(rows);
	const result = await sql.unsafe(text, params);
	return result.count;
}

export async function deleteStateWritePrincipals(
	sql: RawSql,
	fromHeight: number,
	toHeight: number,
): Promise<void> {
	await sql.unsafe(
		"DELETE FROM state_write_principals WHERE block_height BETWEEN $1 AND $2",
		[fromHeight, toHeight],
	);
}
