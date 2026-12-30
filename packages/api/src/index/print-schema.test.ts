import { describe, expect, it } from "bun:test";
import { Cl, serializeCV } from "@secondlayer/stacks/clarity";
import {
	PrintSchemaCache,
	extractPrintGroup,
	getPrintSchemaBody,
	readPrintSchemaWindows,
} from "./print-schema.ts";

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
		const fakeDb = {
			getExecutor: () => ({
				transformQuery: (node: unknown) => node,
				compileQuery: (node: { sqlFragments?: string[] }) => ({
					sql: (node.sqlFragments ?? []).join("?"),
					parameters: [],
				}),
				executeQuery: async (compiled: { sql: string }) => {
					executedSql.push(compiled.sql);
					return { rows: [] };
				},
			}),
		} as unknown as Parameters<typeof readPrintSchemaWindows>[0]["db"];

		const cache = new PrintSchemaCache();
		const body = await getPrintSchemaBody({
			contractId: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			cache,
			read: ({ contractId }) =>
				readPrintSchemaWindows({ contractId, db: fakeDb }),
		});

		expect(executedSql).toHaveLength(1);
		expect(executedSql[0]).toContain("FROM events");
		expect(executedSql[0]).toContain("data->>'contract_identifier'");
		expect(executedSql[0]).not.toContain("decoded_events");
		expect(body.topics).toEqual([]);
		expect(body.total_events).toBe(0);
		expect(body.total_events_capped).toBe(false);
		expect(cache.size).toBe(0);
	});

	it("short-circuits before oldest and count queries when newest decoded_events window is empty", async () => {
		const executedSql: string[] = [];
		const fakeDb = {
			getExecutor: () => ({
				transformQuery: (node: unknown) => node,
				compileQuery: (node: { sqlFragments?: string[] }) => ({
					sql: (node.sqlFragments ?? []).join("?"),
					parameters: [],
				}),
				executeQuery: async (compiled: { sql: string }) => {
					executedSql.push(compiled.sql);
					if (compiled.sql.includes("FROM events")) {
						return { rows: [{ exists: 1 }] };
					}
					return { rows: [] };
				},
			}),
		} as unknown as Parameters<typeof readPrintSchemaWindows>[0]["db"];

		const result = await readPrintSchemaWindows({
			contractId: "SP1.non-canonical-only",
			db: fakeDb,
		});

		expect(executedSql).toHaveLength(2);
		expect(executedSql[0]).toContain("FROM events");
		expect(executedSql[1]).toContain("FROM decoded_events");
		expect(executedSql[1]).toContain("ORDER BY block_height DESC");
		expect(result).toEqual({
			rows: [],
			total_events: 0,
			total_events_capped: false,
		});
	});
});
