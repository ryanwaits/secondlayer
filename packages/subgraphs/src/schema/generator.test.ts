import { describe, expect, test } from "bun:test";
import type { SubgraphTable } from "../types.ts";
import {
	compositeIndexName,
	emitTableDDL,
	trgmIndexName,
	uniqueConstraintName,
} from "./generator.ts";

const SCHEMA = "subgraph_a_long_account_prefix_with_a_long_subgraph_name";
const TABLE = "token_balance_snapshots";

function identifiers(statements: string[]): string[] {
	return statements.flatMap((stmt) => {
		const named = /(?:INDEX(?: IF NOT EXISTS)?|CONSTRAINT) "?(\w+)"?/.exec(
			stmt,
		)?.[1];
		return named ? [named] : [];
	});
}

describe("emitTableDDL identifier names", () => {
	const table = {
		columns: {
			owner_address_with_long_name: { type: "text", indexed: true },
			owner_address_with_long_nick: { type: "text", indexed: true },
			memo: { type: "text", search: true },
		},
		indexes: [["owner_address_with_long_name", "memo"]],
		uniqueKeys: [
			["owner_address_with_long_name", "memo"],
			["owner_address_with_long_nick", "memo"],
		],
	} as unknown as SubgraphTable;

	test("every generated index and constraint name fits Postgres' 63-byte limit", () => {
		for (const name of identifiers(emitTableDDL(SCHEMA, TABLE, table))) {
			expect(Buffer.byteLength(name)).toBeLessThanOrEqual(63);
		}
	});

	test("oversized names that share a 63-byte prefix stay distinct", () => {
		const stored = identifiers(emitTableDDL(SCHEMA, TABLE, table)).map((n) =>
			n.slice(0, 63),
		);
		expect(new Set(stored).size).toBe(stored.length);
		expect(stored.length).toBeGreaterThanOrEqual(9);
	});

	test("names within the limit are unchanged", () => {
		const names = identifiers(
			emitTableDDL("subgraph_short", "t", {
				columns: { a: { type: "text", indexed: true } },
				uniqueKeys: [["a"]],
			} as unknown as SubgraphTable),
		);
		expect(names).toEqual([
			"idx_subgraph_short_t_block_height",
			"idx_subgraph_short_t_tx_id",
			"idx_subgraph_short_t_a",
			"idx_subgraph_short_t_a_id",
			"uq_subgraph_short_t_a",
		]);
	});
});

describe("name builders shared with the deployer", () => {
	const table = {
		columns: { memo: { type: "text", search: true } },
		indexes: [["memo"]],
		uniqueKeys: [["memo"]],
	} as unknown as SubgraphTable;

	test("the names CREATE emits equal the names the deployer checks and drops", () => {
		const created = identifiers(emitTableDDL(SCHEMA, TABLE, table));
		expect(created).toContain(trgmIndexName(SCHEMA, TABLE, "memo"));
		expect(created).toContain(compositeIndexName(SCHEMA, TABLE, 0));
		expect(created).toContain(uniqueConstraintName(SCHEMA, TABLE, ["memo"]));
	});

	test("builders return short names unchanged and bound long ones", () => {
		expect(trgmIndexName("subgraph_s", "t", "c")).toBe(
			"idx_subgraph_s_t_c_trgm",
		);
		expect(
			Buffer.byteLength(trgmIndexName(SCHEMA, TABLE, "memo_text_col_x")),
		).toBeLessThanOrEqual(63);
		expect(uniqueConstraintName("subgraph_s", "t", ["a", "b"])).toBe(
			"uq_subgraph_s_t_a_b",
		);
	});
});
