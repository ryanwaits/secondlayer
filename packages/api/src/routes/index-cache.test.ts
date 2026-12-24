import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import {
	INDEX_READ_SCOPE,
	type IndexEnv,
	type IndexTokenStore,
} from "../index/auth.ts";
import type { IndexBlock } from "../index/blocks.ts";
import type { IndexEvent } from "../index/events.ts";
import type { IndexTip } from "../index/tip.ts";
import { errorHandler } from "../middleware/error.ts";
import { createIndexRouter } from "./index.ts";

const INTERNAL_KEY = "sk-sl_index_cache_test";
const TOKENS: IndexTokenStore = new Map([
	[
		INTERNAL_KEY,
		{
			tenant_id: "tenant_cache_test",
			tier: "internal",
			scopes: [INDEX_READ_SCOPE],
		},
	],
]);

function authHeaders() {
	return { Authorization: `Bearer ${INTERNAL_KEY}` };
}

function makeBlock(height: number): IndexBlock {
	return {
		cursor: `${height}:0`,
		block_height: height,
		block_hash: `0x${height.toString(16)}`,
		parent_hash: `0x${(height - 1).toString(16)}`,
		burn_block_height: height + 1000,
		burn_block_hash: null,
		index_block_hash: null,
		block_time: null,
		canonical: true,
	};
}

function makeEvent(height: number, extraPayload?: string): IndexEvent {
	return {
		cursor: `${height}:0`,
		block_height: height,
		block_time: null,
		tx_id: `0xtx${height}`,
		tx_index: 0,
		event_index: 0,
		event_type: "ft_transfer",
		contract_id: "SP123.token",
		sender: "SP123",
		recipient: extraPayload ?? "SP456",
		amount: "100",
		asset_identifier: "SP123.token::tok",
	};
}

describe("finalized Index route LRU cache", () => {
	let prevMode: string | undefined;

	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
	});

	afterAll(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	test("caches finalized /blocks pages, attaches fresh tip, serves 304, and skips non-finalized/wait/tip_only", async () => {
		let currentTip: IndexTip = {
			block_height: 10_000,
			finalized_height: 9_994,
			lag_seconds: 1,
		};
		let blockReads = 0;
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/index",
			createIndexRouter({
				tokens: TOKENS,
				getTip: () => currentTip,
				readBlocks: async () => {
					blockReads++;
					return { blocks: [makeBlock(100)], next_cursor: "100:0" };
				},
			}),
		);

		const first = await app.request(
			"/v1/index/blocks?from_height=100&to_height=200",
			{ headers: authHeaders() },
		);
		expect(first.status).toBe(200);
		expect(blockReads).toBe(1);
		const tag = first.headers.get("ETag");
		expect(tag).not.toBeNull();
		expect(first.headers.get("Cache-Control")).toContain("immutable");

		currentTip = {
			block_height: 10_050,
			finalized_height: 10_044,
			lag_seconds: 1,
		};
		const second = await app.request(
			"/v1/index/blocks?to_height=200&from_height=100",
			{ headers: authHeaders() },
		);
		expect(second.status).toBe(200);
		expect(blockReads).toBe(1);
		expect(second.headers.get("ETag")).toBe(tag);
		expect(second.headers.get("Cache-Control")).toContain("immutable");
		const secondBody = (await second.json()) as {
			blocks: IndexBlock[];
			tip: IndexTip;
		};
		expect(secondBody.blocks).toHaveLength(1);
		expect(secondBody.tip.block_height).toBe(10_050);

		const notModified = await app.request(
			"/v1/index/blocks?from_height=100&to_height=200",
			{
				headers: { ...authHeaders(), "If-None-Match": tag as string },
			},
		);
		expect(notModified.status).toBe(304);
		expect(blockReads).toBe(1);

		const unauth = await app.request(
			"/v1/index/blocks?from_height=100&to_height=200",
		);
		expect(unauth.status).toBe(401);

		const unfinalized = await app.request(
			"/v1/index/blocks?from_height=100&to_height=10050",
			{ headers: authHeaders() },
		);
		expect(unfinalized.status).toBe(200);
		expect(blockReads).toBe(2);

		const withWait = await app.request(
			"/v1/index/blocks?from_height=100&to_height=200&wait=0",
			{ headers: authHeaders() },
		);
		expect(withWait.status).toBe(200);
		expect(blockReads).toBe(3);

		const tipOnly = await app.request(
			"/v1/index/blocks?from_height=100&to_height=200&tip_only=true",
			{ headers: authHeaders() },
		);
		expect(tipOnly.status).toBe(200);
		expect(tipOnly.headers.get("Cache-Control")).not.toContain("immutable");
	});

	test("caches finalized /contract-calls and /events pages while still recording rowsServed on hits", async () => {
		const tip: IndexTip = {
			block_height: 10_000,
			finalized_height: 9_994,
			lag_seconds: 1,
		};
		let callReads = 0;
		let eventReads = 0;
		const observedRows: (number | undefined)[] = [];

		const app = new Hono<IndexEnv>();
		app.onError(errorHandler);
		app.use("*", async (c, next) => {
			await next();
			observedRows.push(c.get("rowsServed"));
		});
		app.route(
			"/v1/index",
			createIndexRouter({
				tokens: TOKENS,
				getTip: () => tip,
				readContractCalls: async () => {
					callReads++;
					return {
						contract_calls: [],
						next_cursor: null,
					};
				},
				readEvents: async () => {
					eventReads++;
					return {
						events: [makeEvent(100), makeEvent(101), makeEvent(102)],
						next_cursor: "102:0",
					};
				},
				readReorgs: async () => [],
			}),
		);

		const c1 = await app.request(
			"/v1/index/contract-calls?from_height=100&to_height=200",
			{ headers: authHeaders() },
		);
		expect(c1.status).toBe(200);
		expect(callReads).toBe(1);
		expect(observedRows.at(-1)).toBe(0);

		const c2 = await app.request(
			"/v1/index/contract-calls?to_height=200&from_height=100",
			{ headers: authHeaders() },
		);
		expect(c2.status).toBe(200);
		expect(callReads).toBe(1);
		expect(observedRows.at(-1)).toBe(0);

		const c304 = await app.request(
			"/v1/index/contract-calls?from_height=100&to_height=200",
			{
				headers: {
					...authHeaders(),
					"If-None-Match": c1.headers.get("ETag") as string,
				},
			},
		);
		expect(c304.status).toBe(304);
		expect(callReads).toBe(1);
		expect(observedRows.at(-1)).toBeUndefined();

		const e1 = await app.request(
			"/v1/index/events?event_type=ft_transfer&from_height=100&to_height=200",
			{ headers: authHeaders() },
		);
		expect(e1.status).toBe(200);
		expect(eventReads).toBe(1);
		expect(observedRows.at(-1)).toBe(3);

		const e2 = await app.request(
			"/v1/index/events?to_height=200&from_height=100&event_type=ft_transfer",
			{ headers: authHeaders() },
		);
		expect(e2.status).toBe(200);
		expect(eventReads).toBe(1);
		expect(observedRows.at(-1)).toBe(3);

		const e304 = await app.request(
			"/v1/index/events?event_type=ft_transfer&from_height=100&to_height=200",
			{
				headers: {
					...authHeaders(),
					"If-None-Match": e1.headers.get("ETag") as string,
				},
			},
		);
		expect(e304.status).toBe(304);
		expect(eventReads).toBe(1);
		expect(observedRows.at(-1)).toBeUndefined();
	});

	test("does not cache payloads exceeding maxEntryBytes", async () => {
		const tip: IndexTip = {
			block_height: 10_000,
			finalized_height: 9_994,
			lag_seconds: 1,
		};
		let eventReads = 0;
		const huge = "x".repeat(600_000);
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/index",
			createIndexRouter({
				tokens: TOKENS,
				getTip: () => tip,
				readEvents: async () => {
					eventReads++;
					return { events: [makeEvent(100, huge)], next_cursor: "100:0" };
				},
				readReorgs: async () => [],
			}),
		);

		const r1 = await app.request(
			"/v1/index/events?event_type=ft_transfer&from_height=100&to_height=200",
			{ headers: authHeaders() },
		);
		expect(r1.status).toBe(200);
		expect(eventReads).toBe(1);

		const r2 = await app.request(
			"/v1/index/events?event_type=ft_transfer&from_height=100&to_height=200",
			{ headers: authHeaders() },
		);
		expect(r2.status).toBe(200);
		expect(eventReads).toBe(2);
	});
});
