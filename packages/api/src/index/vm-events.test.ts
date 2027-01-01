import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { getSourceDb } from "@secondlayer/shared/db";
import {
	insertChainReorg,
	readChainReorgsForRange,
} from "@secondlayer/shared/db/queries/chain-reorgs";
import { sql } from "kysely";
import {
	getIndexEventsResponse,
	parseIndexEventsQuery,
	readIndexEvents,
} from "./events.ts";
import type { IndexTip } from "./tip.ts";
import { VM_INDEX_EVENT_CONFIG } from "./vm-events.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const H = 990_301;
const TIP: IndexTip = {
	block_height: H,
	finalized_height: H - 6,
	lag_seconds: 1,
};

describe("Index VM resume reorgs", () => {
	for (const scenario of ["empty", "later match", "tip rewound"] as const) {
		test(`reports the checkpoint's orphaned height with ${scenario}`, async () => {
			const response = await getIndexEventsResponse({
				query: new URLSearchParams("event_type=map_set&cursor=100:5"),
				tip: {
					block_height: 90,
					source_block_height: scenario === "tip rewound" ? 99 : 110,
					finalized_height: 80,
					lag_seconds: 0,
				},
				readEvents: async () => {
					if (scenario === "tip rewound") {
						throw new Error("must not read past the source tip");
					}
					return {
						events:
							scenario === "later match"
								? [
										{
											cursor: "110:0",
											block_height: 110,
											block_time: null,
											tx_id: "0xnew",
											tx_index: 0,
											event_index: 0,
											event_type: "map_set",
											contract_id: "SP.store",
											map: "balances",
										},
									]
								: [],
						next_cursor: scenario === "later match" ? "110:0" : null,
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
});

describe("Index vm_events config", () => {
	test("nested_contract_call requires function_name so the partial index stays usable", () => {
		expect(
			VM_INDEX_EVENT_CONFIG.nested_contract_call.requiredNonNull,
		).toContain("function_name");
	});
});

describe("Index vm_events query parse", () => {
	function params(query: string) {
		return new URL(`http://localhost/v1/index/events${query}`).searchParams;
	}

	test("nested_contract_call is an Index event_type", () => {
		const parsed = parseIndexEventsQuery(
			params("?event_type=nested_contract_call"),
			TIP,
		);
		expect(parsed.eventType).toBe("nested_contract_call");
	});

	test("contract_call is still not an Index event_type", () => {
		expect(() =>
			parseIndexEventsQuery(params("?event_type=contract_call"), TIP),
		).toThrow("unknown event_type");
	});

	test("every allowed vm filter lands in filters (none silently ignored)", () => {
		const parsed = parseIndexEventsQuery(
			params(
				"?event_type=nested_contract_call&sender=SP1&caller=SP.wrapper&function_name=transfer&tx_id=0xab",
			),
			TIP,
		);
		expect(parsed.filters.sender).toBe("SP1");
		expect(parsed.filters.caller).toBe("SP.wrapper");
		expect(parsed.filters.function_name).toBe("transfer");
		expect(parsed.filters.tx_id).toBe("0xab");
	});

	test("tx_id is accepted for classic event types", () => {
		const parsed = parseIndexEventsQuery(
			params("?event_type=ft_transfer&tx_id=0xab"),
			TIP,
		);
		expect(parsed.filters.tx_id).toBe("0xab");
	});

	test("map filter is accepted for map_set", () => {
		const parsed = parseIndexEventsQuery(
			params("?event_type=map_set&map=store"),
			TIP,
		);
		expect(parsed.filters.map).toBe("store");
	});

	test("decoded field is accepted for map_set", () => {
		const parsed = parseIndexEventsQuery(
			params("?event_type=map_set&fields=decoded"),
			TIP,
		);
		expect(parsed.fields).toContain("decoded");
	});
});

describe.skipIf(!HAS_DB)("Index vm_events read", () => {
	const db = HAS_DB ? getSourceDb() : null;
	const txId = "0xvm-index-tx";

	async function cleanup(): Promise<void> {
		if (!db) return;
		await db.deleteFrom("vm_events").where("block_height", "=", H).execute();
		await db.deleteFrom("transactions").where("block_height", "=", H).execute();
		await db.deleteFrom("blocks").where("height", "=", H).execute();
	}

	beforeEach(cleanup);
	// Leave no canonical block behind: other suites assert the DB tip.
	afterAll(cleanup);

	async function seed() {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("blocks")
			.values({
				height: H,
				hash: "0xvm-index",
				parent_hash: "0xparent",
				burn_block_height: 1,
				timestamp: 1_700_000_000,
				canonical: true,
			})
			.execute();
		await db
			.insertInto("transactions")
			.values({
				tx_id: txId,
				block_height: H,
				tx_index: 0,
				type: "contract_call",
				sender: "SP1",
				status: "success",
				raw_tx: "0x00",
			})
			.execute();
		await db
			.insertInto("vm_events")
			.values([
				{
					block_height: H,
					ordinal: 0,
					tx_index: 0,
					type: "nested_contract_call",
					data: {
						contract_identifier: "SP.store",
						sender: "SP1",
						caller: "SP.caller",
						function_name: "set-value",
						function_args: ["0x0d"],
						raw_result: "0x0703",
					},
				},
				{
					block_height: H,
					ordinal: 1,
					tx_index: 0,
					type: "map_set",
					data: {
						contract_identifier: "SP.store",
						map_name: "store",
						raw_key: "0x0a",
						raw_value: "0x0b",
					},
				},
			])
			.execute();
	}

	test("reads remapped nested call + map_set on ordinal cursor", async () => {
		await seed();
		const nested = await readIndexEvents({
			eventType: "nested_contract_call",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			db: db ?? undefined,
		});
		expect(nested.events).toHaveLength(1);
		expect(nested.events[0]?.event_type).toBe("nested_contract_call");
		expect(nested.events[0]?.event_index).toBe(0);
		expect(nested.events[0]?.cursor).toBe(`${H}:0`);
		expect(nested.events[0]?.function_name).toBe("set-value");

		const maps = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			db: db ?? undefined,
		});
		expect(maps.events).toHaveLength(1);
		expect(maps.events[0]?.event_index).toBe(1);
		expect(maps.events[0]?.map).toBe("store");
	});

	test("function_name filter returns only that function's inner calls across the range", async () => {
		await seed();
		if (!db) throw new Error("missing db");
		await db
			.insertInto("vm_events")
			.values({
				block_height: H,
				ordinal: 2,
				tx_index: 0,
				type: "nested_contract_call",
				data: {
					contract_identifier: "SP.store",
					sender: "SP1",
					caller: "SP.caller",
					function_name: "other-fn",
					function_args: ["0x0d"],
					raw_result: "0x0703",
				},
			})
			.execute();
		const page = await readIndexEvents({
			eventType: "nested_contract_call",
			fromHeight: 0,
			toHeight: H,
			limit: 25,
			filters: { function_name: "set-value" },
			db,
		});
		expect(page.events.map((e) => e.event_index)).toEqual([0]);
	});

	test.skipIf(process.env.VEIN === "1")(
		"a chain-wide function_name read is served by vm_events_function_height_idx",
		async () => {
			await seed();
			if (!db) throw new Error("missing db");
			const plan = await db.transaction().execute(async (trx) => {
				await sql`SET LOCAL enable_seqscan = off`.execute(trx);
				const { rows } = await sql<{ "QUERY PLAN": string }>`
				EXPLAIN SELECT vm.block_height, vm.ordinal FROM vm_events vm
				WHERE vm.type = ${"nested_contract_call"}
					AND vm.block_height >= 0 AND vm.block_height <= ${H}
					AND vm.data->>'contract_identifier' IS NOT NULL
					AND vm.data->>'caller' IS NOT NULL
					AND vm.data->>'function_name' IS NOT NULL
					AND vm.data->>'function_name' = ${"set-value"}
				ORDER BY vm.block_height, vm.ordinal LIMIT 26
			`.execute(trx);
				return rows.map((r) => r["QUERY PLAN"]).join("\n");
			});
			expect(plan).toMatch(
				/Index (Only )?Scan using vm_events_function_height_idx|Bitmap Index Scan on vm_events_function_height_idx/,
			);
		},
	);

	describe("decoded state values", () => {
		const UINT_100 = "0x0100000000000000000000000000000064";
		const HELLO = "0x0d0000000568656c6c6f";

		async function seedState() {
			await seed();
			if (!db) throw new Error("missing db");
			await db
				.insertInto("vm_events")
				.values([
					{
						block_height: H,
						ordinal: 10,
						tx_index: 0,
						type: "var_set",
						data: {
							contract_identifier: "SP.store",
							var_name: "counter",
							raw_value: UINT_100,
						},
					},
					{
						block_height: H,
						ordinal: 11,
						tx_index: 0,
						type: "map_set",
						data: {
							contract_identifier: "SP.store",
							map_name: "names",
							raw_key: HELLO,
							raw_value: UINT_100,
						},
					},
					{
						block_height: H,
						ordinal: 12,
						tx_index: 0,
						type: "map_delete",
						data: {
							contract_identifier: "SP.store",
							map_name: "names",
							raw_key: HELLO,
						},
					},
				])
				.execute();
		}

		function read(
			eventType: "var_set" | "map_set" | "map_delete",
			fields?: string[],
		) {
			return readIndexEvents({
				eventType,
				fromHeight: H,
				toHeight: H,
				limit: 25,
				fields,
				db: db ?? undefined,
			});
		}

		test("var_set carries the decoded value beside the hex", async () => {
			await seedState();
			const { events } = await read("var_set");
			expect(events[0]?.decoded).toEqual({ value: "100" });
			expect(events[0]?.raw_value).toBe(UINT_100);
		});

		test("map_set carries the decoded key and value", async () => {
			await seedState();
			const { events } = await read("map_set");
			const row = events.find((e) => e.event_index === 11);
			expect(row?.decoded).toEqual({ key: "hello", value: "100" });
		});

		test("map_delete carries the decoded key", async () => {
			await seedState();
			const { events } = await read("map_delete");
			expect(events[0]?.decoded).toEqual({ key: "hello" });
		});

		test("fields=decoded returns decoded without the raw columns", async () => {
			await seedState();
			const { events } = await read("map_set", ["decoded"]);
			const row = events.find((e) => e.cursor === `${H}:11`);
			expect(row?.decoded).toEqual({ key: "hello", value: "100" });
			expect(row).not.toHaveProperty("raw_key");
			expect(row).not.toHaveProperty("raw_value");
		});

		test("fields without decoded omit it", async () => {
			await seedState();
			const { events } = await read("map_set", ["raw_value"]);
			const row = events.find((e) => e.cursor === `${H}:11`);
			expect(row?.raw_value).toBe(UINT_100);
			expect(row).not.toHaveProperty("decoded");
		});
	});

	test("tx_id filter returns exactly that transaction's rows and the response keeps tx_id and tx_index", async () => {
		await seed();
		if (!db) throw new Error("missing db");
		const otherTx = "0xvm-index-other-tx";
		await db
			.insertInto("transactions")
			.values({
				tx_id: otherTx,
				block_height: H,
				tx_index: 1,
				type: "contract_call",
				sender: "SP1",
				status: "success",
				raw_tx: "0x00",
			})
			.execute();
		await db
			.insertInto("vm_events")
			.values({
				block_height: H,
				ordinal: 2,
				tx_index: 1,
				type: "map_set",
				data: {
					contract_identifier: "SP.store",
					map_name: "other",
					raw_key: "0x0c",
					raw_value: "0x0d",
				},
			})
			.execute();

		const mine = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			filters: { tx_id: otherTx },
			db,
		});
		const all = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			db,
		});
		const none = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			filters: { tx_id: "0xunknown" },
			db,
		});

		expect(mine.events.map((e) => e.event_index)).toEqual([2]);
		expect(mine.events[0]).toMatchObject({ tx_id: otherTx, tx_index: 1 });
		expect(all.events.map((e) => [e.tx_id, e.tx_index])).toEqual([
			[txId, 0],
			[otherTx, 1],
		]);
		expect(none.events).toEqual([]);
	});

	test("desc pages VM events newest ordinal first and resumes below the cursor", async () => {
		await seed();
		if (!db) throw new Error("missing db");
		await db
			.insertInto("vm_events")
			.values({
				block_height: H,
				ordinal: 2,
				tx_index: 0,
				type: "map_set",
				data: {
					contract_identifier: "SP.store",
					map_name: "store",
					raw_key: "0x0c",
					raw_value: "0x0d",
				},
			})
			.execute();
		const first = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 1,
			order: "desc",
			db,
		});
		expect(first.events.map((e) => e.event_index)).toEqual([2]);
		expect(first.next_cursor).toBe(`desc:${H}:2`);
		const second = await readIndexEvents({
			eventType: "map_set",
			after: { block_height: H, event_index: 2 },
			fromHeight: H,
			toHeight: H,
			limit: 1,
			order: "desc",
			db,
		});
		expect(second.events.map((e) => e.event_index)).toEqual([1]);
	});

	test("a row without contract_identifier never reaches a page (requiredNonNull parity)", async () => {
		await seed();
		if (!db) throw new Error("missing db");
		await db
			.insertInto("vm_events")
			.values({
				block_height: H,
				ordinal: 2,
				tx_index: 0,
				type: "map_set",
				// Envelope-shaped garbage: no contract_identifier / map_name.
				data: { txid: txId, committed: true, type: "map_set_event" },
			})
			.execute();
		const maps = await readIndexEvents({
			eventType: "map_set",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			db,
		});
		expect(maps.events.map((e) => e.event_index)).toEqual([1]);
	});

	test("empty vm_events table yields empty Index pages", async () => {
		if (!db) throw new Error("missing db");
		await db
			.insertInto("blocks")
			.values({
				height: H,
				hash: "0xvm-empty",
				parent_hash: "0xparent",
				burn_block_height: 1,
				timestamp: 1_700_000_000,
				canonical: true,
			})
			.execute();
		const nested = await readIndexEvents({
			eventType: "nested_contract_call",
			fromHeight: H,
			toHeight: H,
			limit: 25,
			db,
		});
		expect(nested.events).toHaveLength(0);
		expect(nested.next_cursor).toBeNull();
	});

	test("an empty resumed SQL page reports a reorg with a lower classic ordinal", async () => {
		await seed();
		if (!db) throw new Error("missing db");
		const reorg = await insertChainReorg({
			db,
			forkPointHeight: H,
			oldIndexBlockHash: "0xvm-orphan",
			newIndexBlockHash: "0xvm-index",
			orphanedFrom: { block_height: H, event_index: 0 },
			orphanedTo: { block_height: H, event_index: 0 },
			newCanonicalTip: { block_height: H, event_index: 0 },
		});
		try {
			const response = await getIndexEventsResponse({
				query: new URLSearchParams(`event_type=map_set&cursor=${H}:5`),
				tip: TIP,
				readEvents: (p) => readIndexEvents({ ...p, db }),
				readReorgs: (range) => readChainReorgsForRange({ ...range, db }),
			});
			expect(response.events).toEqual([]);
			expect(response.reorgs.map((r) => r.id)).toContain(reorg.id);
		} finally {
			await db.deleteFrom("chain_reorgs").where("id", "=", reorg.id).execute();
		}
	});
});
