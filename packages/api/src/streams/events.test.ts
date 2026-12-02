import { describe, expect, test } from "bun:test";
import { streamsEventsCachePlan } from "./cache.ts";
import {
	type StreamsEventsReader,
	getClampedStreamsTipHeight,
	getStreamsEventsResponse,
	parseStreamsEventsQuery,
} from "./events.ts";
import {
	STREAMS_DEFAULT_FROM_HEIGHT_WINDOW_BLOCKS,
	STREAMS_INTERNAL_TIP_REORG_MARGIN_BLOCKS,
	STREAMS_TIP_REORG_MARGIN_BLOCKS,
} from "./tiers.ts";
import type { StreamsTip } from "./tip.ts";

const TIP: StreamsTip = {
	block_height: 10,
	block_hash:
		"0x0000000000000000000000000000000000000000000000000000000000000001",
	burn_block_height: 20,
	finalized_height: 4,
	lag_seconds: 0,
};

function params(query: string) {
	return new URL(`http://localhost/v1/streams/events${query}`).searchParams;
}

describe("getClampedStreamsTipHeight", () => {
	test("clamps to a fixed block margin, independent of lag_seconds", () => {
		// Regression: the clamp used to subtract lag_seconds (a wall-clock value)
		// from a block height — a unit mismatch that, post-Nakamoto, held the
		// servable tip back ~lag_seconds blocks (~80s). The servable tip must
		// depend only on the reorg block margin, never on wall-clock lag.
		const recent = { ...TIP, block_height: 10_000, lag_seconds: 0 };
		const stale = { ...TIP, block_height: 10_000, lag_seconds: 80 };
		const expected = 10_000 - STREAMS_TIP_REORG_MARGIN_BLOCKS;
		expect(getClampedStreamsTipHeight(recent)).toBe(expected);
		expect(getClampedStreamsTipHeight(stale)).toBe(expected);
	});

	test("never returns a negative height", () => {
		expect(
			getClampedStreamsTipHeight({ ...TIP, block_height: 1, lag_seconds: 0 }),
		).toBe(Math.max(0, 1 - STREAMS_TIP_REORG_MARGIN_BLOCKS));
	});

	test("an internal-tier caller reads at margin 0 (D1)", () => {
		const tip = { ...TIP, block_height: 10_000, lag_seconds: 0 };
		expect(getClampedStreamsTipHeight(tip, "internal")).toBe(
			10_000 - STREAMS_INTERNAL_TIP_REORG_MARGIN_BLOCKS,
		);
		expect(getClampedStreamsTipHeight(tip, "internal")).toBe(10_000);
	});

	test("a free/public-tier caller keeps the default margin, not the internal one", () => {
		const tip = { ...TIP, block_height: 10_000, lag_seconds: 0 };
		expect(getClampedStreamsTipHeight(tip, "free")).toBe(
			10_000 - STREAMS_TIP_REORG_MARGIN_BLOCKS,
		);
		expect(getClampedStreamsTipHeight(tip)).toBe(
			getClampedStreamsTipHeight(tip, "free"),
		);
	});
});

describe("parseStreamsEventsQuery — internal tier margin (D1)", () => {
	test("an internal reader's default window reaches the raw tip, not tip - margin", () => {
		const tip = { ...TIP, block_height: 10_000, finalized_height: 9_000 };
		const parsed = parseStreamsEventsQuery(params(""), tip, "internal");
		expect(parsed.toHeight).toBe(10_000);
	});

	test("a public reader's default window still stops margin blocks short", () => {
		const tip = { ...TIP, block_height: 10_000, finalized_height: 9_000 };
		const parsed = parseStreamsEventsQuery(params(""), tip);
		expect(parsed.toHeight).toBe(10_000 - STREAMS_TIP_REORG_MARGIN_BLOCKS);
	});
});

describe("Streams events route helpers", () => {
	test("flags events at or below the finality boundary as finalized", async () => {
		const event = (block_height: number, event_index: number) => ({
			cursor: `${block_height}:${event_index}`,
			block_height,
			block_hash: TIP.block_hash,
			burn_block_height: TIP.burn_block_height,
			tx_id: "0x01",
			tx_index: 0,
			event_index,
			event_type: "stx_transfer" as const,
			contract_id: null,
			payload: {},
			ts: "2026-05-02T21:43:00.000Z",
		});
		const body = await getStreamsEventsResponse({
			query: params("?from_height=0&to_height=10"),
			// finalized_height: 4 -> heights 3,4 finalized; 5 not.
			tip: { ...TIP, finalized_height: 4 },
			readEvents: async () => ({
				events: [event(3, 0), event(4, 0), event(5, 0)],
				next_cursor: null,
			}),
		});

		expect(body.events.map((e) => e.finalized)).toEqual([true, true, false]);
	});

	test("forwards sender/recipient/asset_identifier filters to the reader", async () => {
		let seen: Record<string, unknown> = {};
		await getStreamsEventsResponse({
			query: params(
				"?from_height=0&sender=SP1&recipient=SP2&asset_identifier=SP3.t::tok",
			),
			tip: { ...TIP, block_height: 10_000 },
			readEvents: async (p) => {
				seen = p;
				return { events: [], next_cursor: null };
			},
		});

		expect(seen.sender).toBe("SP1");
		expect(seen.recipient).toBe("SP2");
		expect(seen.assetIdentifier).toBe("SP3.t::tok");
	});

	test("rejects an empty payload filter", async () => {
		await expect(
			getStreamsEventsResponse({
				query: params("?from_height=0&sender="),
				tip: TIP,
				readEvents: async () => ({ events: [], next_cursor: null }),
			}),
		).rejects.toThrow("sender must not be empty");
	});

	test("defaults to the last day when no explicit height or cursor is provided", async () => {
		let seenFromHeight: number | undefined;
		const body = await getStreamsEventsResponse({
			query: params(""),
			tip: { ...TIP, block_height: 10_000 },
			readEvents: async ({ fromHeight }) => {
				seenFromHeight = fromHeight;
				return {
					events: [
						{
							cursor: "9999:0",
							block_height: 9999,
							block_hash: TIP.block_hash,
							burn_block_height: TIP.burn_block_height,
							tx_id: "0x01",
							tx_index: 0,
							event_index: 0,
							event_type: "stx_transfer",
							contract_id: null,
							payload: {},
							ts: "2026-05-02T21:43:00.000Z",
						},
					],
					next_cursor: "9999:0",
				};
			},
		});

		expect(seenFromHeight).toBe(
			Math.max(0, 10_000 - STREAMS_DEFAULT_FROM_HEIGHT_WINDOW_BLOCKS),
		);
		expect(body.next_cursor).toBe("9999:0");
	});

	test("explicit from_height=0 bypasses the default window", async () => {
		let seenFromHeight: number | undefined;
		await getStreamsEventsResponse({
			query: params("?from_height=0"),
			tip: { ...TIP, block_height: 10_000 },
			readEvents: async ({ fromHeight }) => {
				seenFromHeight = fromHeight;
				return { events: [], next_cursor: null };
			},
		});

		expect(seenFromHeight).toBe(0);
	});

	test("explicit from_cursor=0:0 bypasses the default window", async () => {
		let seenFromHeight: number | undefined = -1;
		let seenAfter: unknown;
		await getStreamsEventsResponse({
			query: params("?from_cursor=0:0"),
			tip: { ...TIP, block_height: 10_000 },
			readEvents: async ({ after, fromHeight }) => {
				seenAfter = after;
				seenFromHeight = fromHeight;
				return { events: [], next_cursor: null };
			},
		});

		expect(seenAfter).toEqual({ block_height: 0, event_index: 0 });
		expect(seenFromHeight).toBeUndefined();
	});

	test("types filter returns only requested types", async () => {
		const readEvents: StreamsEventsReader = async ({ types }) => ({
			events: (types ?? []).map((eventType, i) => ({
				cursor: `1:${i}`,
				block_height: 1,
				block_hash: TIP.block_hash,
				burn_block_height: TIP.burn_block_height,
				tx_id: `0x${i}`,
				tx_index: i,
				event_index: i,
				event_type: eventType,
				contract_id: null,
				payload: {},
				ts: "2026-05-02T21:43:00.000Z",
			})),
			next_cursor: null,
		});

		const body = await getStreamsEventsResponse({
			query: params("?types=stx_transfer,print"),
			tip: TIP,
			readEvents,
		});

		expect(body.events.map((event) => event.event_type)).toEqual([
			"stx_transfer",
			"print",
		]);
		expect(body.reorgs).toEqual([]);
	});

	test("passes contract_id filter to the reader", async () => {
		let seenContractId: string | readonly string[] | undefined;
		await getStreamsEventsResponse({
			query: params("?contract_id=SP123.token"),
			tip: TIP,
			readEvents: async ({ contractId }) => {
				seenContractId = contractId;
				return { events: [], next_cursor: null };
			},
		});

		expect(seenContractId).toBe("SP123.token");
	});

	test("passes not_types and list filters to the reader", async () => {
		let seen: Parameters<StreamsEventsReader>[0] | undefined;
		await getStreamsEventsResponse({
			query: params(
				"?not_types=print&contract_id=SP1.a,SP2.b&sender=SP1,SP2&recipient=SP3",
			),
			tip: TIP,
			readEvents: async (p) => {
				seen = p;
				return { events: [], next_cursor: null };
			},
		});

		expect(seen?.notTypes).toEqual(["print"]);
		expect(seen?.contractId).toEqual(["SP1.a", "SP2.b"]);
		expect(seen?.sender).toEqual(["SP1", "SP2"]);
		expect(seen?.recipient).toBe("SP3");
	});

	test("full pagination walk over fixture range ends with null cursor", async () => {
		const allEvents = Array.from({ length: 5 }, (_, i) => ({
			cursor: `1:${i}`,
			block_height: 1,
			block_hash: TIP.block_hash,
			burn_block_height: TIP.burn_block_height,
			tx_id: `0x${i}`,
			tx_index: i,
			event_index: i,
			event_type: "stx_transfer" as const,
			contract_id: null,
			payload: {},
			ts: "2026-05-02T21:43:00.000Z",
		}));
		const readEvents: StreamsEventsReader = async ({ after, limit }) => {
			const start = after ? after.event_index + 1 : 0;
			const events = allEvents.slice(start, start + limit);
			const nextEvent = allEvents[start + limit];
			return {
				events,
				next_cursor: nextEvent ? (events.at(-1)?.cursor ?? null) : null,
			};
		};

		let cursor: string | null = null;
		const walked: string[] = [];
		do {
			const body = await getStreamsEventsResponse({
				query: params(`?limit=2${cursor ? `&cursor=${cursor}` : ""}`),
				tip: TIP,
				readEvents,
			});
			walked.push(...body.events.map((event) => event.cursor));
			cursor = body.next_cursor;
		} while (cursor);

		expect(walked).toEqual(allEvents.map((event) => event.cursor));
		expect(cursor).toBeNull();
	});

	test("cursor past current clamped tip returns empty page and echoes cursor", async () => {
		const body = await getStreamsEventsResponse({
			query: params("?cursor=99:0"),
			tip: TIP,
			readEvents: async () => {
				throw new Error("should not read events");
			},
		});

		expect(body.events).toEqual([]);
		expect(body.next_cursor).toBe("99:0");
		expect(body.tip).toEqual(TIP);
		expect(body.reorgs).toEqual([]);
	});

	test("types filter can return no events while advancing the cursor", async () => {
		const body = await getStreamsEventsResponse({
			query: params("?types=print"),
			tip: TIP,
			readEvents: async () => ({
				events: [],
				next_cursor: "1:99",
			}),
		});

		expect(body.events).toEqual([]);
		expect(body.next_cursor).toBe("1:99");
		expect(body.reorgs).toEqual([]);
	});

	test("unknown types return a 400-class validation error", async () => {
		await expect(
			getStreamsEventsResponse({
				query: params("?types=contract_call"),
				tip: TIP,
				readEvents: async () => ({ events: [], next_cursor: null }),
			}),
		).rejects.toThrow("Unknown Streams event type: contract_call");
	});
});

describe("parseStreamsEventsQuery — clock=vm", () => {
	test("accepts vm types only on clock=vm", () => {
		const parsed = parseStreamsEventsQuery(
			params("?clock=vm&types=nested_contract_call,map_set"),
			TIP,
		);
		expect(parsed.clock).toBe("vm");
		expect(parsed.types).toEqual(["nested_contract_call", "map_set"]);
	});

	test("rejects classic types on clock=vm", () => {
		expect(() =>
			parseStreamsEventsQuery(params("?clock=vm&types=print"), TIP),
		).toThrow(/Unknown vm Streams event type/);
	});

	test("rejects classic payload filters on clock=vm instead of ignoring them", () => {
		for (const q of [
			"?clock=vm&sender=SP1",
			"?clock=vm&recipient=SP1",
			"?clock=vm&asset_identifier=SP.t::x",
			`?clock=vm&filters=${encodeURIComponent(JSON.stringify({ a: { types: ["print"] } }))}`,
		]) {
			expect(() => parseStreamsEventsQuery(params(q), TIP)).toThrow(
				/classic Streams 1.0 only/,
			);
		}
	});

	test("not_types on clock=vm parses against the vm vocab", () => {
		const parsed = parseStreamsEventsQuery(
			params("?clock=vm&not_types=map_set"),
			TIP,
		);
		expect(parsed.notTypes).toEqual(["map_set"]);
	});

	test("rejects vm types on classic clock", () => {
		expect(() =>
			parseStreamsEventsQuery(params("?types=nested_contract_call"), TIP),
		).toThrow(/Unknown Streams event type/);
	});
});

describe("getStreamsEventsResponse — clock=vm reorg overlap", () => {
	for (const scenario of ["empty", "later match", "tip rewound"] as const) {
		test(`includes the checkpoint's rollback with ${scenario}`, async () => {
			const response = await getStreamsEventsResponse({
				query: params("?clock=vm&cursor=100:5"),
				tip: { ...TIP, block_height: scenario === "tip rewound" ? 99 : 200 },
				readEvents: async () => {
					if (scenario === "tip rewound")
						throw new Error("reader ran past tip");
					return {
						events:
							scenario === "later match"
								? [
										{
											cursor: "110:0",
											block_height: 110,
											block_hash: "0xnew",
											burn_block_height: 20,
											tx_id: "0xnew",
											tx_index: 0,
											event_index: 0,
											event_type: "map_set",
											contract_id: "SP.store",
											payload: {},
											ts: "2026-09-15T00:00:00Z",
											canonical: true,
										},
									]
								: [],
						next_cursor:
							scenario === "later match" ? "110:0" : "190:2147483647",
					};
				},
				readReorgs: async (range) =>
					range.from.block_height <= 100 && range.to.block_height >= 100
						? [
								{
									id: "orphaned-map",
									detected_at: "2026-09-15T00:00:00Z",
									fork_point_height: 100,
									old_index_block_hash: "0xold",
									new_index_block_hash: "0xnew",
									orphaned_range: { from: "100:0", to: "100:0" },
									new_canonical_tip: "100:0",
								},
							]
						: [],
			});
			expect(response.reorgs.map((r) => r.id)).toEqual(["orphaned-map"]);
		});
	}

	test("overlaps reorgs by height so a page at H:5 still sees a reorg at H:0", async () => {
		let seenRange:
			| { from: { event_index: number }; to: { event_index: number } }
			| undefined;
		const body = await getStreamsEventsResponse({
			query: params("?clock=vm&from_height=0"),
			tip: TIP,
			readEvents: async () => ({
				events: [
					{
						cursor: "10:5",
						block_height: 10,
						block_hash: TIP.block_hash,
						burn_block_height: TIP.burn_block_height,
						tx_id: "0x01",
						tx_index: 0,
						event_index: 5,
						event_type: "map_set",
						contract_id: "SP.store",
						payload: {},
						ts: "2026-05-02T21:43:00.000Z",
					},
				],
				next_cursor: "10:5",
			}),
			readReorgs: async (range) => {
				seenRange = range;
				return [
					{
						id: "reorg-h0",
						detected_at: "2026-05-03T12:30:00.000Z",
						fork_point_height: 10,
						old_index_block_hash: "0xold",
						new_index_block_hash: "0xnew",
						orphaned_range: { from: "10:0", to: "10:0" },
						new_canonical_tip: "10:0",
					},
				];
			},
		});
		expect(seenRange?.from.event_index).toBe(0);
		expect(seenRange?.to.event_index).toBe(2_147_483_647);
		expect(body.reorgs.map((r) => r.id)).toEqual(["reorg-h0"]);
	});
});

describe("parseStreamsEventsQuery — event_type alias", () => {
	test("event_type=<single> folds into types (the Index spelling)", () => {
		const parsed = parseStreamsEventsQuery(params("?event_type=print"), TIP);
		expect(parsed.types).toEqual(["print"]);
	});

	test("event_type with a set is refused, pointing at types", () => {
		expect(() =>
			parseStreamsEventsQuery(params("?event_type=print,stx_transfer"), TIP),
		).toThrow(/use types=/);
	});

	test("types and event_type together are refused", () => {
		expect(() =>
			parseStreamsEventsQuery(
				params("?types=print&event_type=stx_transfer"),
				TIP,
			),
		).toThrow(/mutually exclusive/);
	});
});

describe("parseStreamsEventsQuery — labelled filter maps", () => {
	function parse(qs: string) {
		return parseStreamsEventsQuery(new URLSearchParams(qs), TIP);
	}
	function withFilters(value: unknown): string {
		return `filters=${encodeURIComponent(JSON.stringify(value))}`;
	}

	test("parses labels with per-group types and payload filters", () => {
		const parsed = parse(
			withFilters({
				peg: { types: ["ft_transfer"], assetIdentifier: "SP1.sbtc::sbtc" },
				treasury: { types: ["stx_transfer"], sender: ["SP1", "SP2"] },
			}),
		);

		expect(parsed.filters?.peg).toMatchObject({
			types: ["ft_transfer"],
			assetIdentifier: "SP1.sbtc::sbtc",
		});
		expect(parsed.filters?.treasury?.sender).toEqual(["SP1", "SP2"]);
	});

	test("rejects a non-object body", () => {
		expect(() => parse(withFilters(["peg"]))).toThrow(/JSON object/);
		expect(() => parse("filters=not-json")).toThrow(/JSON object/);
	});

	test("rejects an empty map, too many labels, and a bad label", () => {
		expect(() => parse(withFilters({}))).toThrow(/at least one label/);
		const many = Object.fromEntries(
			Array.from({ length: 9 }, (_, i) => [`l${i}`, {}]),
		);
		expect(() => parse(withFilters(many))).toThrow(/at most 8 labels/);
		expect(() => parse(withFilters({ "1bad": {} }))).toThrow(
			/Invalid filter label/,
		);
	});

	test("rejects unknown fields and unknown event types inside a group", () => {
		expect(() => parse(withFilters({ peg: { topic: "swap" } }))).toThrow(
			/Unknown field in filters.peg: topic/,
		);
		expect(() => parse(withFilters({ peg: { types: ["nope"] } }))).toThrow(
			/Unknown Streams event type: nope/,
		);
	});

	test("omitting filters leaves the parsed query unchanged", () => {
		expect(parse("from_height=1&to_height=5").filters).toBeUndefined();
	});
});

describe("Streams cursor feed tags", () => {
	test("clock=vm reads its own tagged cursor and a bare one", () => {
		for (const raw of ["vm:9:3", "9:3"]) {
			const parsed = parseStreamsEventsQuery(
				params(`?clock=vm&cursor=${raw}`),
				TIP,
			);
			expect(parsed.cursor).toEqual({ block_height: 9, event_index: 3 });
		}
	});

	test("the classic feed refuses a bitcoin or vm cursor with a clear 400", () => {
		for (const raw of ["btc:9:3", "vm:9:3"]) {
			expect(() =>
				parseStreamsEventsQuery(params(`?cursor=${raw}`), TIP),
			).toThrow(
				/belongs to the (btc|vm) feed; this request reads the stacks feed/,
			);
		}
	});

	test("clock=vm refuses a bitcoin cursor", () => {
		expect(() =>
			parseStreamsEventsQuery(params("?clock=vm&from_cursor=btc:9:3"), TIP),
		).toThrow(/belongs to the btc feed; this request reads the vm feed/);
	});

	test("a vm cursor past the tip is echoed back tagged", async () => {
		const response = await getStreamsEventsResponse({
			query: params("?clock=vm&cursor=500:1"),
			tip: TIP,
		});
		expect(response.next_cursor).toBe("vm:500:1");
	});

	test("the classic feed echoes a past-tip cursor bare", async () => {
		const response = await getStreamsEventsResponse({
			query: params("?cursor=500:1"),
			tip: TIP,
		});
		expect(response.next_cursor).toBe("500:1");
	});
});

describe("streamsEventsCachePlan finality guards", () => {
	test("unbounded or truncated queries when block_height <= finalized_height are NOT immutable", () => {
		const laggingTip: StreamsTip = {
			...TIP,
			block_height: 50,
			finalized_height: 90,
		};
		expect(
			streamsEventsCachePlan(params(""), laggingTip, "internal").cacheControl,
		).not.toContain("immutable");
		expect(
			streamsEventsCachePlan(params("?to_height=60"), laggingTip, "internal")
				.cacheControl,
		).not.toContain("immutable");
		expect(
			streamsEventsCachePlan(params("?to_height=50"), laggingTip, "internal")
				.cacheControl,
		).toContain("immutable");
	});

	test("empty tip (block_height=0) is NOT immutable even with to_height=0", () => {
		const emptyTip: StreamsTip = {
			...TIP,
			block_height: 0,
			finalized_height: 0,
		};
		expect(
			streamsEventsCachePlan(params("?to_height=0"), emptyTip, "internal")
				.cacheControl,
		).not.toContain("immutable");
	});
});

describe("parseStreamsEventsQuery — rejects Bitcoin-only filters on chain=stacks", () => {
	test("rejects rune and address with ValidationError", () => {
		for (const q of ["?rune=840000:3", "?address=bc1qtest"]) {
			expect(() => parseStreamsEventsQuery(params(q), TIP)).toThrow(
				/Bitcoin-only/,
			);
		}
	});
});
