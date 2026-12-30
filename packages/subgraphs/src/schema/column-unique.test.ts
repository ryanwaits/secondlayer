import { describe, expect, test } from "bun:test";
import { MemoryStore, MemorySubgraphContext } from "../runtime/memory-store.ts";
import { evaluateSandboxBlock } from "../sandbox-worker.ts";
import type {
	SubgraphDefinition,
	SubgraphSchema,
	SubgraphTable,
} from "../types.ts";
import { validateSubgraphDefinition } from "../validate.ts";
import { compareRows } from "../verify/compare.ts";
import { diffSchema, hasBreakingChanges } from "./deployer.ts";
import { generateDrizzleSchema } from "./drizzle.ts";
import { effectiveUniqueKeys, emitTableDDL } from "./generator.ts";
import { generatePrismaSchema } from "./prisma.ts";

describe("column-level unique: true shorthand", () => {
	test("effectiveUniqueKeys merges and deduplicates column unique flags with uniqueKeys", () => {
		const table: SubgraphTable = {
			columns: {
				address: { type: "principal", unique: true },
				slug: { type: "text", unique: true },
				label: { type: "text", unique: false },
				day: { type: "text" },
			},
			uniqueKeys: [["address"], ["address", "day"]],
		};
		expect(effectiveUniqueKeys(table)).toEqual([
			["address"],
			["slug"],
			["address", "day"],
		]);
	});

	test("emitTableDDL generates UNIQUE constraint and deduplicates when both unique and uniqueKeys are set", () => {
		const shorthandTable: SubgraphTable = {
			columns: {
				address: { type: "principal", unique: true },
				balance: { type: "uint" },
			},
		};
		const explicitTable: SubgraphTable = {
			columns: {
				address: { type: "principal" },
				balance: { type: "uint" },
			},
			uniqueKeys: [["address"]],
		};
		const bothTable: SubgraphTable = {
			columns: {
				address: { type: "principal", unique: true },
				balance: { type: "uint" },
			},
			uniqueKeys: [["address"]],
		};

		const shorthandDDL = emitTableDDL(
			"subgraph_test",
			"holders",
			shorthandTable,
		);
		const explicitDDL = emitTableDDL("subgraph_test", "holders", explicitTable);
		const bothDDL = emitTableDDL("subgraph_test", "holders", bothTable);

		expect(shorthandDDL).toEqual(explicitDDL);
		expect(bothDDL).toEqual(explicitDDL);
		expect(
			shorthandDDL.filter((stmt) =>
				stmt.includes(
					"ALTER TABLE subgraph_test.holders ADD CONSTRAINT uq_subgraph_test_holders_address UNIQUE (address)",
				),
			),
		).toHaveLength(1);
	});

	test("diffSchema treats unique: true and uniqueKeys: [['address']] as zero diff", () => {
		const withUniqueKeys: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal" },
					balance: { type: "uint" },
				},
				uniqueKeys: [["address"]],
			},
		};
		const withColUnique: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		};

		const forward = diffSchema(withUniqueKeys, withColUnique);
		expect(forward.addedTables).toEqual([]);
		expect(forward.removedTables).toEqual([]);
		expect(forward.tables.holders).toEqual({
			added: [],
			removed: [],
			changed: [],
			indexChanged: [],
		});
		expect(forward.constraints.holders).toEqual({
			addedUniqueKeys: [],
			removedUniqueKeys: [],
			addedIndexes: [],
			removedIndexes: [],
		});
		expect(hasBreakingChanges(forward)).toEqual({
			breaking: false,
			reasons: [],
		});

		const backward = diffSchema(withColUnique, withUniqueKeys);
		expect(backward.tables.holders).toEqual({
			added: [],
			removed: [],
			changed: [],
			indexChanged: [],
		});
		expect(backward.constraints.holders).toEqual({
			addedUniqueKeys: [],
			removedUniqueKeys: [],
			addedIndexes: [],
			removedIndexes: [],
		});
		expect(hasBreakingChanges(backward)).toEqual({
			breaking: false,
			reasons: [],
		});
	});

	test("diffSchema classifies adding unique: true as additive and removing it as breaking", () => {
		const plain: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal" },
					balance: { type: "uint" },
				},
			},
		};
		const withUnique: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		};

		const added = diffSchema(plain, withUnique);
		expect(added.tables.holders?.changed).toEqual([]);
		expect(added.tables.holders?.indexChanged).toEqual([]);
		expect(added.constraints.holders?.addedUniqueKeys).toEqual([["address"]]);
		expect(hasBreakingChanges(added)).toEqual({ breaking: false, reasons: [] });

		const removed = diffSchema(withUnique, plain);
		expect(removed.tables.holders?.changed).toEqual([]);
		expect(removed.constraints.holders?.removedUniqueKeys).toEqual([
			["address"],
		]);
		expect(hasBreakingChanges(removed).breaking).toBe(true);
	});

	test("validateSubgraphDefinition accepts unique: true on columns", () => {
		const def: SubgraphDefinition = {
			name: "holders-unique",
			sources: {
				transfer: { type: "stx_transfer" },
			},
			schema: {
				holders: {
					columns: {
						address: { type: "principal", unique: true },
						balance: { type: "uint" },
					},
				},
			},
			handlers: {
				transfer: () => {},
			},
		};
		expect(() => validateSubgraphDefinition(def)).not.toThrow();
	});

	test("drizzle and prisma codegen emit unique constraints for unique: true columns", () => {
		const def: SubgraphDefinition = {
			name: "holders-codegen",
			sources: { transfer: { type: "stx_transfer" } },
			schema: {
				holders: {
					columns: {
						address: { type: "principal", unique: true },
						balance: { type: "uint" },
					},
				},
			},
			handlers: { transfer: () => {} },
		};
		const drizzle = generateDrizzleSchema(def);
		expect(drizzle).toContain("uniqueIndex");
		expect(drizzle).toContain('uniqueIndex("uq_holders_0").on(t.address)');

		const prisma = generatePrismaSchema(def);
		expect(prisma).toContain("@@unique([address])");
	});

	test("MemorySubgraphContext and sandbox-worker accept upsert and increment on unique: true columns", async () => {
		const schema: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		};

		const store = new MemoryStore();
		const memCtx = new MemorySubgraphContext(
			store,
			schema,
			{
				height: 10,
				hash: "0x10",
				timestamp: 1_700_000_000,
				burnBlockHeight: 1,
			},
			{
				txId: "0xtx1",
				sender: "SP1",
				type: "contract_call",
				status: "success",
			},
		);
		memCtx.upsert("holders", { address: "SP1ALICE" }, { balance: 100n });
		memCtx.increment("holders", { address: "SP1ALICE" }, { balance: 25n });
		await memCtx.commitOps();
		expect(await memCtx.rowsOf("holders")).toMatchObject([
			{ address: "SP1ALICE", balance: 125n },
		]);

		const res = await evaluateSandboxBlock({
			subgraphId: "sg-col-unique",
			handlerCode: `
				export default {
					handlers: {
						transfer: (_event, ctx) => {
							ctx.upsert("holders", { address: "SP1ALICE" }, { balance: 100n });
							ctx.increment("holders", { address: "SP1ALICE" }, { balance: 25n });
						},
					},
				};
			`,
			schema,
			block: {
				height: 10,
				hash: "0x10",
				timestamp: 1_700_000_000,
				burnBlockHeight: 1,
			},
			events: [
				{
					sourceName: "transfer",
					event: {},
					tx: {
						txId: "0xtx1",
						sender: "SP1",
						type: "contract_call",
						status: "success",
					},
				},
			],
			timeoutMs: 50,
		});
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.ops[0]?.ops).toHaveLength(2);
			expect(res.ops[0]?.ops[0]?.data._upsert_keys).toEqual(["address"]);
			expect(res.ops[0]?.ops[1]?.kind).toBe("increment");
		}
	});

	test("compareRows uses effectiveUniqueKeys for column-level unique tables", () => {
		const schema: SubgraphSchema = {
			holders: {
				columns: {
					address: { type: "principal", unique: true },
					balance: { type: "uint" },
				},
			},
		};
		const comparison = compareRows(
			schema,
			{
				from: 10,
				to: 10,
				tables: new Map([
					[
						"holders",
						[{ address: "SP1ALICE", balance: 100n, _block_height: 10 }],
					],
				]),
			},
			new Map([
				[
					"holders",
					[{ address: "SP1ALICE", balance: "99", _block_height: 10 }],
				],
			]),
		);
		expect(comparison.failures).toHaveLength(1);
		expect(comparison.failures[0]?.key).toEqual({ address: "SP1ALICE" });
	});
});
