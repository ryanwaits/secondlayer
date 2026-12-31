import { describe, expect, it } from "bun:test";
import { Cl, serializeCV } from "@secondlayer/stacks/clarity";
import { PostgresQueryCompiler, type RootOperationNode } from "kysely";
import {
	PrintSchemaCache,
	extractPrintGroup,
	getPrintSchemaBody,
	readPrintSchemaWindows,
} from "./print-schema.ts";

function makeFakeDb(
	handler: (sqlText: string) => { rows: unknown[] },
): Parameters<typeof readPrintSchemaWindows>[0]["db"] {
	const compiler = new PostgresQueryCompiler();
	return {
		getExecutor: () => ({
			transformQuery: (node: unknown) => node,
			compileQuery: (node: RootOperationNode, queryId: { queryId: string }) =>
				compiler.compileQuery(node, queryId),
			executeQuery: async (compiled: { sql: string }) => handler(compiled.sql),
		}),
	} as unknown as Parameters<typeof readPrintSchemaWindows>[0]["db"];
}

describe("extractPrintGroup", () => {
	it("uses a tuple topic string", () => {
		expect(
			extractPrintGroup({ value: { topic: "deposit", action: "x" } }),
		).toEqual({ topic: "deposit", discriminant: "topic" });
	});

	it("falls back to a tuple action string", () => {
		expect(extractPrintGroup({ value: { action: "swap-x-for-y" } })).toEqual({
			topic: "swap-x-for-y",
			discriminant: "action",
		});
	});

	it("groups non-string discriminants and non-tuples under the wildcard", () => {
		expect(extractPrintGroup({ value: { action: 5 } })).toEqual({ topic: "*" });
		expect(extractPrintGroup({ value: "0xabcd" })).toEqual({ topic: "*" });
		expect(extractPrintGroup({ value: [{ topic: "a" }] })).toEqual({
			topic: "*",
		});
	});
});

describe("getPrintSchemaBody", () => {
	it("returns action-grouped topics with their discriminant", async () => {
		const row = (i: number, action: string) => ({
			cursor: `c${i}`,
			block_height: i,
			payload: {
				topic: "print",
				value: { action },
				raw_value: `0x${serializeCV(Cl.tuple({ action: Cl.stringAscii(action), dx: Cl.uint(i) }))}`,
			},
		});
		const body = await getPrintSchemaBody({
			contractId: "SP1.amm",
			cache: new PrintSchemaCache(),
			read: async () => ({
				rows: [row(1, "swap-x-for-y"), row(2, "swap-y-for-x")],
				total_events: 2,
				total_events_capped: false,
			}),
		});
		expect(body.topics.map((t) => [t.topic, t.discriminant])).toEqual([
			["swap-x-for-y", "action"],
			["swap-y-for-x", "action"],
		]);
		expect(body.topics[0]?.fields.map((f) => f.name)).toEqual(["dx"]);
	});

	it("short-circuits zero-print contracts via events without scanning decoded_events", async () => {
		const executedSql: string[] = [];
		const fakeDb = makeFakeDb((sqlText) => {
			executedSql.push(sqlText);
			return { rows: [] };
		});

		const cache = new PrintSchemaCache();
		const body = await getPrintSchemaBody({
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			cache,
			read: ({ contractId }) =>
				readPrintSchemaWindows({ contractId, db: fakeDb }),
		});

		expect(executedSql).toHaveLength(1);
		expect(executedSql[0]).toContain("FROM events e");
		expect(executedSql[0]).toContain("JOIN blocks b");
		expect(executedSql[0]).toContain("e.data->>'contract_identifier'");
		expect(executedSql[0]).toContain("ORDER BY e.block_height DESC");
		expect(executedSql[0]).not.toContain("decoded_events");
		expect(body.topics).toEqual([]);
		expect(body.total_events).toBe(0);
		expect(body.total_events_capped).toBe(false);
		expect(cache.size).toBe(0);
	});

	it("decodes raw_value-only events rows for sbtc-token memo buffers and caps count", async () => {
		const executedSql: string[] = [];
		const memoHex = `0x${serializeCV(Cl.bufferFromAscii("sbtc-memo"))}`;
		const fakeDb = makeFakeDb((sqlText) => {
			executedSql.push(sqlText);
			if (sqlText.includes("ORDER BY e.block_height DESC")) {
				return {
					rows: [
						{
							block_height: 850_000,
							event_index: 4,
							data: {
								topic: "print",
								contract_identifier:
									"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
								raw_value: memoHex,
							},
						},
					],
				};
			}
			if (sqlText.includes("ORDER BY e.block_height ASC")) {
				return {
					rows: [
						{
							block_height: 700_000,
							event_index: 1,
							data: {
								topic: "print",
								contract_identifier:
									"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
								raw_value: memoHex,
							},
						},
					],
				};
			}
			return { rows: [{ count: "50001" }] };
		});

		const body = await getPrintSchemaBody({
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			cache: new PrintSchemaCache(),
			read: ({ contractId }) =>
				readPrintSchemaWindows({ contractId, db: fakeDb }),
		});

		expect(executedSql).toHaveLength(3);
		for (const q of executedSql) {
			expect(q).toContain("FROM events e");
			expect(q).toContain("JOIN blocks b");
			expect(q).not.toContain("decoded_events");
		}
		expect(body.total_events).toBe(50_000);
		expect(body.total_events_capped).toBe(true);
		expect(body.sampled).toBe(true);
		expect(body.sample).toEqual({
			size: 2,
			newest_height: 850_000,
			oldest_height: 700_000,
		});
		expect(body.topics).toEqual([
			{
				topic: "*",
				count: 2,
				first_height: 700_000,
				last_height: 850_000,
				non_tuple: true,
				fields: [],
			},
		]);
	});

	it("decodes raw_value-only tuple prints with topic and action discriminants and dedupes cursors", async () => {
		const topicHex = `0x${serializeCV(
			Cl.tuple({
				topic: Cl.stringAscii("completed-deposit"),
				amount: Cl.uint(100_000),
			}),
		)}`;
		const actionHex = `0x${serializeCV(
			Cl.tuple({
				action: Cl.stringAscii("swap-x-for-y"),
				dx: Cl.uint(42),
			}),
		)}`;
		const row1 = {
			block_height: 900_002,
			event_index: 3,
			data: {
				topic: "print",
				contract_identifier: "SP1.router",
				raw_value: topicHex,
			},
		};
		const row2 = {
			block_height: 900_001,
			event_index: 0,
			data: {
				topic: "print",
				contract_identifier: "SP1.router",
				raw_value: actionHex,
			},
		};
		const fakeDb = makeFakeDb((sqlText) => {
			if (sqlText.includes("ORDER BY e.block_height DESC")) {
				return { rows: [row1, row2] };
			}
			if (sqlText.includes("ORDER BY e.block_height ASC")) {
				return { rows: [row2, row1] };
			}
			return { rows: [{ count: 2 }] };
		});

		const body = await getPrintSchemaBody({
			contractId: "SP1.router",
			cache: new PrintSchemaCache(),
			read: ({ contractId }) =>
				readPrintSchemaWindows({ contractId, db: fakeDb }),
		});

		expect(body.total_events).toBe(2);
		expect(body.total_events_capped).toBe(false);
		expect(body.sample.size).toBe(2);
		expect(body.topics.map((t) => [t.topic, t.discriminant])).toEqual([
			["completed-deposit", "topic"],
			["swap-x-for-y", "action"],
		]);
		expect(body.topics[0]?.fields.map((f) => f.name)).toEqual(["amount"]);
		expect(body.topics[1]?.fields.map((f) => f.name)).toEqual(["dx"]);
	});
});
