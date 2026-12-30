import { describe, expect, test } from "bun:test";
import { defineSubgraph } from "../define.ts";
import { deriveBlockUtcFields } from "../infer.ts";
import { parseSandboxBlockRequest } from "../runtime/sandbox-protocol.ts";
import { evaluateSandboxBlock } from "../sandbox-worker.ts";
import { createTestContext } from "./harness.ts";
import { runSubgraphTest } from "./run.ts";

describe("deriveBlockUtcFields", () => {
	test("returns epoch start for timestamp <= 0 or non-finite", () => {
		const expected = {
			utcDate: "1970-01-01",
			utcHour: "1970-01-01T00",
			dayTimestamp: 0,
		};
		expect(deriveBlockUtcFields(0)).toEqual(expected);
		expect(deriveBlockUtcFields(-1)).toEqual(expected);
		expect(deriveBlockUtcFields(-86_400)).toEqual(expected);
		expect(deriveBlockUtcFields(Number.NaN)).toEqual(expected);
	});

	test("handles leap days accurately", () => {
		const leap2024Start = Date.UTC(2024, 1, 29, 0, 0, 0) / 1000;
		const leap2024Late = Date.UTC(2024, 1, 29, 23, 59, 59) / 1000;
		const march1 = Date.UTC(2024, 2, 1, 0, 0, 0) / 1000;

		expect(deriveBlockUtcFields(leap2024Start)).toEqual({
			utcDate: "2024-02-29",
			utcHour: "2024-02-29T00",
			dayTimestamp: leap2024Start,
		});
		expect(deriveBlockUtcFields(leap2024Late)).toEqual({
			utcDate: "2024-02-29",
			utcHour: "2024-02-29T23",
			dayTimestamp: leap2024Start,
		});
		expect(deriveBlockUtcFields(march1)).toEqual({
			utcDate: "2024-03-01",
			utcHour: "2024-03-01T00",
			dayTimestamp: march1,
		});

		const leap2000 = Date.UTC(2000, 1, 29, 12, 30, 0) / 1000;
		expect(deriveBlockUtcFields(leap2000)).toEqual({
			utcDate: "2000-02-29",
			utcHour: "2000-02-29T12",
			dayTimestamp: Date.UTC(2000, 1, 29, 0, 0, 0) / 1000,
		});

		const nonLeap2100 = Date.UTC(2100, 2, 1, 5, 0, 0) / 1000;
		expect(deriveBlockUtcFields(nonLeap2100)).toEqual({
			utcDate: "2100-03-01",
			utcHour: "2100-03-01T05",
			dayTimestamp: Date.UTC(2100, 2, 1, 0, 0, 0) / 1000,
		});
	});

	test("handles year rollovers and dayTimestamp alignment", () => {
		const dec31Late = Date.UTC(2026, 11, 31, 23, 59, 59) / 1000;
		const dec31Midnight = Date.UTC(2026, 11, 31, 0, 0, 0) / 1000;
		const jan1Start = Date.UTC(2027, 0, 1, 0, 0, 0) / 1000;

		expect(deriveBlockUtcFields(dec31Late)).toEqual({
			utcDate: "2026-12-31",
			utcHour: "2026-12-31T23",
			dayTimestamp: dec31Midnight,
		});
		expect(deriveBlockUtcFields(jan1Start)).toEqual({
			utcDate: "2027-01-01",
			utcHour: "2027-01-01T00",
			dayTimestamp: jan1Start,
		});
		expect(jan1Start - dec31Midnight).toBe(86_400);
	});

	test("matches Date UTC output across sample dates from 1970 to 2040", () => {
		const samples = [
			Date.UTC(1970, 0, 1, 0, 0, 1) / 1000,
			Date.UTC(1970, 0, 2, 13, 45, 59) / 1000,
			Date.UTC(1999, 11, 31, 23, 59, 59) / 1000,
			Date.UTC(2000, 0, 1, 0, 0, 0) / 1000,
			Date.UTC(2016, 1, 29, 18, 12, 0) / 1000,
			Date.UTC(2025, 6, 4, 9, 5, 3) / 1000,
			Date.UTC(2038, 0, 19, 3, 14, 7) / 1000,
			Date.UTC(2040, 1, 29, 22, 0, 0) / 1000,
		];
		for (const ts of samples) {
			const d = new Date(ts * 1000);
			const iso = d.toISOString();
			const expectedDate = iso.slice(0, 10);
			const expectedHour = iso.slice(0, 13);
			const expectedDayTs =
				Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000;
			const actual = deriveBlockUtcFields(ts);
			expect(actual).toEqual({
				utcDate: expectedDate,
				utcHour: expectedHour,
				dayTimestamp: expectedDayTs,
			});
			expect(actual.dayTimestamp % 86_400).toBe(0);
		}
	});
});

describe("ctx.block UTC fields wiring", () => {
	test("createTestContext and setBlock automatically derive UTC fields", () => {
		const ts1 = Date.UTC(2024, 1, 29, 14, 22, 10) / 1000;
		const ts2 = Date.UTC(2026, 11, 31, 23, 15, 0) / 1000;
		const ctx = createTestContext(
			{ rollups: { columns: { day: { type: "text" } } } },
			{ block: { height: 100, timestamp: ts1 } },
		);

		expect(ctx.block.utcDate).toBe("2024-02-29");
		expect(ctx.block.utcHour).toBe("2024-02-29T14");
		expect(ctx.block.dayTimestamp).toBe(Date.UTC(2024, 1, 29, 0, 0, 0) / 1000);

		ctx.setBlock({ height: 101, timestamp: ts2 });
		expect(ctx.block.utcDate).toBe("2026-12-31");
		expect(ctx.block.utcHour).toBe("2026-12-31T23");
		expect(ctx.block.dayTimestamp).toBe(Date.UTC(2026, 11, 31, 0, 0, 0) / 1000);
	});

	test("sandbox protocol and sandbox-worker populate UTC fields on ctx.block", async () => {
		const ts = Date.UTC(2024, 1, 29, 23, 45, 0) / 1000;
		const parsed = parseSandboxBlockRequest({
			subgraphId: "sg-utc",
			handlerCode: "export default { handlers: {} };",
			schema: {
				rollups: {
					columns: {
						utc_date: { type: "text" },
						utc_hour: { type: "text" },
						day_ts: { type: "uint" },
					},
				},
			},
			block: {
				height: 200,
				hash: "0x200",
				timestamp: ts,
				burnBlockHeight: 850_000,
			},
			events: [],
			timeoutMs: 50,
		});
		expect(parsed.block.utcDate).toBe("2024-02-29");
		expect(parsed.block.utcHour).toBe("2024-02-29T23");
		expect(parsed.block.dayTimestamp).toBe(
			Date.UTC(2024, 1, 29, 0, 0, 0) / 1000,
		);

		const res = await evaluateSandboxBlock({
			subgraphId: "sg-utc",
			handlerCode: `
				export default {
					handlers: {
						transfer: (_event, ctx) => {
							ctx.insert("rollups", {
								utc_date: ctx.block.utcDate,
								utc_hour: ctx.block.utcHour,
								day_ts: BigInt(ctx.block.dayTimestamp),
							});
						},
					},
				};
			`,
			schema: {
				rollups: {
					columns: {
						utc_date: { type: "text" },
						utc_hour: { type: "text" },
						day_ts: { type: "uint" },
					},
				},
			},
			block: {
				height: 200,
				hash: "0x200",
				timestamp: ts,
				burnBlockHeight: 850_000,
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
			const row = res.ops[0]?.ops[0]?.data;
			expect(row?.utc_date).toBe("2024-02-29");
			expect(row?.utc_hour).toBe("2024-02-29T23");
			expect(row?.day_ts).toBe(BigInt(Date.UTC(2024, 1, 29, 0, 0, 0) / 1000));
		}
	});

	test("runSubgraphTest populates ctx.block UTC fields from row block_time", async () => {
		const def = defineSubgraph({
			name: "utc-test",
			sources: {
				x: { type: "stx_transfer" },
			},
			schema: {
				days: {
					columns: {
						day: { type: "text" },
						hour: { type: "text" },
						day_ts: { type: "uint" },
					},
				},
			},
			handlers: {
				x: (_event, ctx) => {
					ctx.insert("days", {
						day: ctx.block.utcDate,
						hour: ctx.block.utcHour,
						day_ts: ctx.block.dayTimestamp,
					});
				},
			},
		});

		const result = await runSubgraphTest({
			schema: def.schema,
			handlers: def.handlers,
			sources: def.sources,
			events: {
				x: [
					{
						id: "evt-1",
						block_height: 500,
						block_hash: "0x500",
						block_time: "2026-12-31T23:59:59.000Z",
						tx_id: "0xtx",
						tx_index: 0,
						event_index: 0,
						event_type: "stx_transfer_event",
						tx_sender: "SP1",
						tx_type: "token_transfer",
						tx_status: "success",
						data: { sender: "SP1", recipient: "SP2", amount: "10" },
					},
				],
			},
		});

		expect(result.ok).toBe(true);
		expect(result.tables[0]?.sampleRow).toMatchObject({
			day: "2026-12-31",
			hour: "2026-12-31T23",
			day_ts: Date.UTC(2026, 11, 31, 0, 0, 0) / 1000,
		});
	});
});
