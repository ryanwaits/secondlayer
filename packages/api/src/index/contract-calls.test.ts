import { describe, expect, it } from "bun:test";
import {
	CONTRACT_CALLS_FILTERS,
	getContractCallsResponse,
	parseContractCallsQuery,
	readContractCalls,
} from "./contract-calls.ts";
import type { IndexTip } from "./tip.ts";

const TIP: IndexTip = {
	block_height: 500,
	finalized_height: 494,
	lag_seconds: 0,
};

describe("contract-calls order support", () => {
	it("allows order in CONTRACT_CALLS_FILTERS and parses asc/desc", () => {
		expect(CONTRACT_CALLS_FILTERS).toContain("order");
		expect(
			parseContractCallsQuery(new URLSearchParams("order=desc"), TIP).order,
		).toBe("desc");
		expect(
			parseContractCallsQuery(new URLSearchParams("order=asc"), TIP).order,
		).toBe("asc");
		expect(parseContractCallsQuery(new URLSearchParams(), TIP).order).toBe(
			"asc",
		);
		expect(() =>
			parseContractCallsQuery(new URLSearchParams("order=sideways"), TIP),
		).toThrow("order must be asc or desc");
	});

	it("validates desc: cursor prefix against order", () => {
		const parsed = parseContractCallsQuery(
			new URLSearchParams("order=desc&cursor=desc:400:2"),
			TIP,
		);
		expect(parsed.cursor).toEqual({ block_height: 400, tx_index: 2 });
		expect(parsed.order).toBe("desc");

		expect(() =>
			parseContractCallsQuery(
				new URLSearchParams("order=desc&cursor=400:2"),
				TIP,
			),
		).toThrow(/cursor was issued for order=asc/);

		expect(() =>
			parseContractCallsQuery(
				new URLSearchParams("order=asc&cursor=desc:400:2"),
				TIP,
			),
		).toThrow(/cursor was issued for order=desc/);
	});

	it("emits DESC sort, <= height bound, < row-values keyset, and desc: next_cursor", async () => {
		const flattenRaw = (node: unknown): string => {
			if (!node || typeof node !== "object") return "?";
			const raw = node as {
				kind?: string;
				sqlFragments?: string[];
				parameters?: unknown[];
			};
			if (raw.kind === "RawNode" && Array.isArray(raw.sqlFragments)) {
				let out = "";
				for (let i = 0; i < raw.sqlFragments.length; i++) {
					out += raw.sqlFragments[i] ?? "";
					if (i < (raw.parameters?.length ?? 0)) {
						out += flattenRaw(raw.parameters?.[i]);
					}
				}
				return out;
			}
			return "?";
		};
		let capturedSql = "";
		const fakeDb = {
			getExecutor: () => ({
				transformQuery: (node: unknown) => node,
				compileQuery: (node: unknown) => ({
					sql: flattenRaw(node),
					parameters: [],
				}),
				executeQuery: async (compiled: { sql: string }) => {
					capturedSql = compiled.sql;
					return {
						rows: [
							{
								block_height: 399,
								block_time: "2026-12-30T00:00:00.000Z",
								tx_id: "0x01",
								tx_index: 4,
								contract_id: "SP1.c",
								function_name: "swap",
								sender: "SP2",
								status: "success",
								function_args: [],
								raw_result: null,
							},
						],
					};
				},
			}),
		} as unknown as Parameters<typeof readContractCalls>[0]["db"];

		const result = await readContractCalls({
			after: { block_height: 400, tx_index: 2 },
			fromHeight: 0,
			toHeight: 500,
			limit: 1,
			order: "desc",
			db: fakeDb,
		});

		expect(capturedSql).toContain("t.block_height <= ?");
		expect(capturedSql).toContain("(t.block_height, t.tx_index) < (?, ?)");
		expect(capturedSql).toContain(
			"ORDER BY t.block_height DESC, t.tx_index DESC",
		);
		expect(result.next_cursor).toBe("desc:399:4");
		expect(result.contract_calls[0]?.cursor).toBe("399:4");
	});

	it("forwards order to reader and nulls next_cursor on short desc page", async () => {
		let seenOrder: string | undefined;
		const res = await getContractCallsResponse({
			query: new URLSearchParams("order=desc&limit=10"),
			tip: TIP,
			readContractCalls: async (params) => {
				seenOrder = params.order;
				return {
					contract_calls: [
						{
							cursor: "399:4",
							block_height: 399,
							tx_id: "0x01",
							tx_index: 4,
							contract_id: "SP1.c",
							function_name: "swap",
							sender: "SP2",
							status: "success",
							args: [],
							result: null,
							result_hex: null,
						},
					],
					next_cursor: "desc:399:4",
				};
			},
		});

		expect(seenOrder).toBe("desc");
		expect(res.next_cursor).toBeNull();
	});
});
