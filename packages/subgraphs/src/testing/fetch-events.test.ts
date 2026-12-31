import { describe, expect, test } from "bun:test";
import {
	SourceReadError,
	type TestIndexClient,
	fetchSubgraphTestEvents,
	indexEventTypeFor,
} from "./fetch-events.ts";

function recordingIndex(rows: Record<string, unknown>[] = []) {
	const eventCalls: Record<string, unknown>[] = [];
	const callCalls: Record<string, unknown>[] = [];
	const index: TestIndexClient = {
		events: {
			async list(params) {
				eventCalls.push(params);
				return { events: rows };
			},
		},
		contractCalls: {
			async list(params) {
				callCalls.push(params);
				return {
					contract_calls: rows,
					next_cursor: null,
					tip: { block_height: 5000 },
				};
			},
		},
	};
	return { index, eventCalls, callCalls };
}

describe("fetchSubgraphTestEvents", () => {
	test("reads VM event types and forwards narrow filters with tx context", async () => {
		const { index, eventCalls } = recordingIndex([{ event_type: "map_set" }]);
		const result = await fetchSubgraphTestEvents({
			index,
			sources: {
				balances: {
					type: "map_set",
					contractId: "SP1.c",
					map: "balances",
				},
				counter: { type: "var_set", contractId: "SP1.c", varName: "n" },
				nested: { type: "nested_contract_call", caller: "SP2.x" },
				pool: { type: "ft_transfer", sender: "SP3", assetIdentifier: "a::b" },
			},
			fromHeight: 10,
			toHeight: 20,
			limit: 50,
		});
		expect(result.sourcesTested).toBe(4);
		expect(eventCalls[0]).toMatchObject({
			eventType: "map_set",
			contractId: "SP1.c",
			map: "balances",
			fromHeight: 10,
			toHeight: 20,
			limit: 50,
			txContext: true,
		});
		expect(eventCalls[1]).toMatchObject({
			eventType: "var_set",
			varName: "n",
		});
		expect(eventCalls[2]).toMatchObject({
			eventType: "nested_contract_call",
			caller: "SP2.x",
		});
		expect(eventCalls[3]).toMatchObject({
			eventType: "ft_transfer",
			sender: "SP3",
			assetIdentifier: "a::b",
		});
	});

	test("recent reads newest first without a range and returns chain order", async () => {
		const { index, eventCalls } = recordingIndex([
			{ cursor: "3" },
			{ cursor: "2" },
			{ cursor: "1" },
		]);
		const result = await fetchSubgraphTestEvents({
			index,
			sources: { p: { type: "print_event", contractId: "SP1.c" } },
			limit: 500,
			recent: 3,
		});
		expect(eventCalls[0]).toMatchObject({ order: "desc", limit: 3 });
		expect(eventCalls[0]).not.toHaveProperty("fromHeight");
		expect(result.events.p?.map((r) => r.cursor)).toEqual(["1", "2", "3"]);
	});

	test("recent contract calls read newest first with order=desc and return chain order", async () => {
		const { index, callCalls } = recordingIndex([
			{ cursor: "c" },
			{ cursor: "b" },
		]);
		const result = await fetchSubgraphTestEvents({
			index,
			sources: { c: { type: "contract_call", contractId: "SP1.c" } },
			limit: 500,
			recent: 2,
		});
		expect(callCalls).toHaveLength(1);
		expect(callCalls[0]).toEqual({
			contractId: "SP1.c",
			order: "desc",
			limit: 2,
		});
		expect(result.events.c?.map((r) => r.cursor)).toEqual(["b", "c"]);
	});

	test("skips sources Index cannot list and reports why", async () => {
		const { index } = recordingIndex();
		const result = await fetchSubgraphTestEvents({
			index,
			sources: { deploy: { type: "contract_deploy" } },
			fromHeight: 1,
			toHeight: 2,
			limit: 10,
		});
		expect(result.sourcesTested).toBe(0);
		expect(result.skipped[0]?.source).toBe("deploy");
	});

	test("a failed read names the source", async () => {
		const index: TestIndexClient = {
			events: {
				async list() {
					throw new Error("boom");
				},
			},
			contractCalls: { list: async () => ({ contract_calls: [] }) },
		};
		const failure = await fetchSubgraphTestEvents({
			index,
			sources: { p: { type: "print_event" } },
			fromHeight: 1,
			toHeight: 2,
			limit: 1,
		}).catch((err) => err);
		expect(failure).toBeInstanceOf(SourceReadError);
		expect((failure as SourceReadError).source).toBe("p");
	});

	test("deduplicates range fetches across multiple print topics on the same contract", async () => {
		const { index, eventCalls } = recordingIndex([
			{
				event_type: "print",
				cursor: "10:0",
				payload: { topic: "print", value: { topic: "deposit" } },
			},
			{
				event_type: "print",
				cursor: "10:1",
				payload: { topic: "print", value: { topic: "withdraw" } },
			},
		]);
		const result = await fetchSubgraphTestEvents({
			index,
			sources: {
				deposits: {
					type: "print_event",
					contractId: "SP1.sbtc-registry",
					topic: "deposit",
				},
				withdrawals: {
					type: "print_event",
					contractId: "SP1.sbtc-registry",
					topic: "withdraw",
				},
			},
			fromHeight: 1,
			toHeight: 20,
			limit: 50,
		});
		expect(eventCalls).toHaveLength(1);
		expect(result.sourcesTested).toBe(2);
		expect(result.events.deposits).toHaveLength(2);
		expect(result.events.withdrawals).toHaveLength(2);
	});

	test("paginates recent print_event topics up to cap and shares fetched pages across topics", async () => {
		const pages = [
			{
				events: [
					{
						event_type: "print",
						cursor: "100:2",
						payload: { topic: "print", value: { topic: "common" } },
					},
					{
						event_type: "print",
						cursor: "100:1",
						payload: { topic: "print", value: { topic: "common" } },
					},
				],
				next_cursor: "desc:100:1",
			},
			{
				events: [
					{
						event_type: "print",
						cursor: "99:2",
						payload: { topic: "print", value: { topic: "rare" } },
					},
					{
						event_type: "print",
						cursor: "99:1",
						payload: { topic: "print", value: { topic: "common" } },
					},
				],
				next_cursor: "desc:99:1",
			},
			{
				events: [
					{
						event_type: "print",
						cursor: "98:1",
						payload: { topic: "print", value: { topic: "rare" } },
					},
				],
				next_cursor: null,
			},
		];
		const eventCalls: Record<string, unknown>[] = [];
		const index: TestIndexClient = {
			events: {
				async list(params) {
					const callIdx = eventCalls.length;
					eventCalls.push(params);
					return pages[callIdx] ?? { events: [], next_cursor: null };
				},
			},
			contractCalls: { list: async () => ({ contract_calls: [] }) },
		};
		const result = await fetchSubgraphTestEvents({
			index,
			sources: {
				common: {
					type: "print_event",
					contractId: "SP1.sbtc-registry",
					topic: "common",
				},
				rare: {
					type: "print_event",
					contractId: "SP1.sbtc-registry",
					topic: "rare",
				},
			},
			limit: 500,
			recent: 2,
		});
		expect(eventCalls).toHaveLength(3);
		expect(eventCalls[1]?.cursor).toBe("desc:100:1");
		expect(eventCalls[2]?.cursor).toBe("desc:99:1");
		expect(result.events.common?.map((r) => r.cursor)).toEqual([
			"100:1",
			"100:2",
		]);
		expect(result.events.rare?.map((r) => r.cursor)).toEqual(["98:1", "99:2"]);
	});

	test("caps recent print_event pagination at 5 pages when rare topic has fewer matches", async () => {
		const eventCalls: Record<string, unknown>[] = [];
		const index: TestIndexClient = {
			events: {
				async list(params) {
					const page = eventCalls.length;
					eventCalls.push(params);
					return {
						events: [
							{
								event_type: "print",
								cursor: `${100 - page}:0`,
								payload: { topic: "print", value: { topic: "other" } },
							},
						],
						next_cursor: `desc:${100 - page}:0`,
					};
				},
			},
			contractCalls: { list: async () => ({ contract_calls: [] }) },
		};
		const result = await fetchSubgraphTestEvents({
			index,
			sources: {
				rare: {
					type: "print_event",
					contractId: "SP1.sbtc-registry",
					topic: "never-seen",
				},
			},
			limit: 500,
			recent: 5,
		});
		expect(eventCalls).toHaveLength(5);
		expect(result.events.rare).toEqual([]);
	});
});

describe("indexEventTypeFor", () => {
	test("maps print_event to print and accepts VM types", () => {
		expect(indexEventTypeFor({ type: "print_event" })).toBe("print");
		expect(indexEventTypeFor({ type: "map_delete" })).toBe("map_delete");
		expect(indexEventTypeFor({ type: "contract_deploy" })).toBeNull();
	});
});
