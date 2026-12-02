import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import type { StreamsEvent } from "@secondlayer/indexer/streams-events";
import { meter } from "@secondlayer/platform/billing/meter";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "@secondlayer/platform/billing/prices";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import { errorHandler } from "../middleware/error.ts";
import {
	type StreamsRouterOptions,
	createStreamsRouter,
} from "../routes/streams.ts";
import {
	DEFAULT_STREAMS_TOKEN_STORE,
	STREAMS_READ_SCOPE,
	type StreamsTokenStore,
} from "./auth.ts";
import type { StreamsEventsReader } from "./events.ts";
import {
	STREAMS_BLOCKS_PER_DAY,
	STREAMS_DEFAULT_FROM_HEIGHT_WINDOW_BLOCKS,
	STREAMS_TIER_CONFIG,
	STREAMS_TIP_REORG_MARGIN_BLOCKS,
} from "./tiers.ts";
import type { StreamsTip } from "./tip.ts";

const HAS_DB = !!process.env.DATABASE_URL;

// Fixture keys for a free account and a scopeless one. They live in this
// file only; the repo's own seed strings never authenticate on platform.
const FREE_KEY = "sk-sl_streams_fixture_free";
const WRONG_SCOPE_KEY = "sk-sl_streams_fixture_wrong_scope";
// The repo's public seed strings: refused on platform (see auth tests).
const PUBLIC_SEED_KEYS = [
	"sk-sl_streams_free_test",
	"sk-sl_streams_status_public",
];

// No paid ladder left in the default seeds, so tests that need an unthrottled,
// unretained (non-free) caller inject their own "internal" tenant through the
// `tokens` seam rather than relying on a deleted static token.
const INTERNAL_KEY = "sk-sl_streams_internal_fixture";
const TEST_TOKENS: StreamsTokenStore = new Map([
	[
		INTERNAL_KEY,
		{
			tenant_id: "tenant_streams_internal_fixture",
			tier: "internal",
			scopes: [STREAMS_READ_SCOPE],
		},
	],
]);

const TEST_TIP: StreamsTip = {
	block_height: 200_000,
	block_hash:
		"0x0000000000000000000000000000000000000000000000000000000000000001",
	burn_block_height: 20_000,
	finalized_height: 199_994,
	lag_seconds: 0,
};

const EMPTY_EVENTS_READER: StreamsEventsReader = async () => ({
	events: [],
	next_cursor: null,
});

// Platform meters by account, so the free fixtures belong to a real account.
const FIXTURE_TOKENS = new Map<
	string,
	{
		tenant_id: string;
		account_id: string;
		tier: "free";
		scopes: readonly string[];
	}
>();
let fixtureAccountId: string | undefined;
beforeAll(async () => {
	if (!HAS_DB) return;
	const row = await getDb()
		.insertInto("accounts")
		.values({ email: `streams-fixture-${crypto.randomUUID()}@example.com` })
		.returning("id")
		.executeTakeFirstOrThrow();
	fixtureAccountId = row.id;
	for (const [key, scopes] of [
		[FREE_KEY, [STREAMS_READ_SCOPE]],
		[WRONG_SCOPE_KEY, []],
	] as const) {
		FIXTURE_TOKENS.set(key, {
			tenant_id: `account:${row.id}`,
			account_id: row.id,
			tier: "free",
			scopes,
		});
	}
});
afterAll(async () => {
	if (!fixtureAccountId) return;
	await getDb()
		.deleteFrom("accounts")
		.where("id", "=", fixtureAccountId)
		.execute();
});

function createApp(
	readEvents: StreamsEventsReader = EMPTY_EVENTS_READER,
	tokens: StreamsTokenStore = FIXTURE_TOKENS,
) {
	const app = new Hono();
	app.onError(errorHandler);
	app.route(
		"/v1/streams",
		createStreamsRouter({
			tokens,
			getTip: () => TEST_TIP,
			readEvents,
			readReorgs: async () => [],
		}),
	);
	return app;
}

function createMeteredApp(opts: {
	readEvents?: StreamsEventsReader;
	readEventsByTxId?: NonNullable<
		Parameters<typeof createStreamsRouter>[0]
	>["readEventsByTxId"];
	readBlockEvents?: NonNullable<
		Parameters<typeof createStreamsRouter>[0]
	>["readBlockEvents"];
}) {
	const app = new Hono();
	app.onError(errorHandler);
	const tokens: StreamsTokenStore = new Map([
		[
			"sk-sl_metered_streams",
			{
				tenant_id: "account:acct_streams",
				account_id: "acct_streams",
				tier: "free",
				scopes: [STREAMS_READ_SCOPE],
			},
		],
		[
			"sk-sl_metered_wrong_scope",
			{
				tenant_id: "account:acct_streams",
				account_id: "acct_streams",
				tier: "free",
				scopes: [],
			},
		],
		...FIXTURE_TOKENS,
	]);
	app.route(
		"/v1/streams",
		createStreamsRouter({
			tokens,
			getTip: () => TEST_TIP,
			readEvents: opts.readEvents ?? EMPTY_EVENTS_READER,
			readEventsByTxId: opts.readEventsByTxId,
			readBlockEvents: opts.readBlockEvents,
			readReorgs: async () => [],
		}),
	);
	return app;
}

function authHeaders(token: string) {
	return { Authorization: `Bearer ${token}` };
}

function streamsEvent(overrides: Partial<StreamsEvent> = {}): StreamsEvent {
	return {
		cursor: "100:0",
		block_height: 100,
		block_hash: TEST_TIP.block_hash,
		burn_block_height: TEST_TIP.burn_block_height,
		tx_id: "0xtx",
		tx_index: 0,
		event_index: 0,
		event_type: "stx_transfer",
		contract_id: null,
		payload: {},
		ts: "2026-05-02T21:43:00.000Z",
		...overrides,
	};
}

describe("Stacks Streams gateway middleware", () => {
	// Rate limit is platform-only (self-host is single-tenant, unthrottled).
	let prevMode: string | undefined;
	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
	});
	afterAll(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});
	beforeEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	test("Free-tier key gets 429 at 11 req/s sustained", async () => {
		const app = createApp();

		for (let i = 0; i < 10; i++) {
			const res = await app.request("/v1/streams/events", {
				headers: authHeaders(FREE_KEY),
			});
			expect(res.status).toBe(200);
		}

		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(FREE_KEY),
		});
		expect(res.status).toBe(429);
		expect(res.headers.get("Retry-After")).toBeTruthy();
		expect(res.headers.get("X-RateLimit-Limit")).toBe("10");
	});

	test("Internal-tier key is unthrottled past the free 10 req/s ceiling", async () => {
		const app = createApp(undefined, TEST_TOKENS);

		for (let i = 0; i < 20; i++) {
			const res = await app.request("/v1/streams/events", {
				headers: authHeaders(INTERNAL_KEY),
			});
			expect(res.status).toBe(200);
		}
	});

	test("tier config is metered free vs unmetered internal, no paid ladder", () => {
		expect(STREAMS_TIER_CONFIG.free.rateLimitPerSecond).toBe(10);
		expect(STREAMS_TIER_CONFIG.internal.rateLimitPerSecond).toBeNull();
	});

	test("an internal-tier key's default window reaches the raw tip (D1: margin 0)", async () => {
		let seenToHeight: number | undefined;
		const app = createApp(async (p) => {
			seenToHeight = p.toHeight;
			return { events: [], next_cursor: null };
		}, TEST_TOKENS);
		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(200);
		expect(seenToHeight).toBe(TEST_TIP.block_height);
	});

	test("a free-tier key's default window still stops short of the raw tip by the public margin", async () => {
		let seenToHeight: number | undefined;
		const app = createApp(async (p) => {
			seenToHeight = p.toHeight;
			return { events: [], next_cursor: null };
		});
		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(FREE_KEY),
		});
		expect(res.status).toBe(200);
		expect(seenToHeight).toBe(
			TEST_TIP.block_height - STREAMS_TIP_REORG_MARGIN_BLOCKS,
		);
	});

	test("finalized closed range is cacheable as immutable", async () => {
		const app = createApp(undefined, TEST_TOKENS);
		// TEST_TIP.finalized_height = 199_994; a closed range below it is immutable.
		const res = await app.request(
			"/v1/streams/events?from_height=199990&to_height=199994",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toContain("immutable");
	});

	test("finalized page is served from the origin cache on repeat", async () => {
		let reads = 0;
		const app = createApp(async () => {
			reads++;
			return { events: [], next_cursor: null };
		}, TEST_TOKENS);
		const path = "/v1/streams/events?from_height=199990&to_height=199994";
		await app.request(path, { headers: authHeaders(INTERNAL_KEY) });
		await app.request(path, { headers: authHeaders(INTERNAL_KEY) });
		expect(reads).toBe(1);
	});

	test("If-None-Match on a finalized page returns 304", async () => {
		const app = createApp(undefined, TEST_TOKENS);
		const path = "/v1/streams/events?from_height=199990&to_height=199994";
		const first = await app.request(path, {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(first.status).toBe(200);
		const etag = first.headers.get("ETag");
		expect(etag).toBeTruthy();

		const second = await app.request(path, {
			headers: {
				...authHeaders(INTERNAL_KEY),
				"If-None-Match": etag as string,
			},
		});
		expect(second.status).toBe(304);
	});

	test("default tip-spanning request is private and short-lived", async () => {
		const app = createApp(undefined, TEST_TOKENS);
		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("private, max-age=2");
	});

	test("Free-tier key requesting from_height older than the old retention floor now succeeds (no retention ladder)", async () => {
		const app = createApp();
		const oldBlock = TEST_TIP.block_height - 1 * STREAMS_BLOCKS_PER_DAY - 1;
		const res = await app.request(
			`/v1/streams/events?from_height=${oldBlock}`,
			{
				headers: authHeaders(FREE_KEY),
			},
		);

		expect(res.status).toBe(200);
	});

	test("Missing token returns 401", async () => {
		const app = createApp();
		const res = await app.request("/v1/streams/events");
		expect(res.status).toBe(401);
	});

	test("the repo's public seed keys read nothing on platform", async () => {
		// Default store, as production builds it.
		const app = createApp(EMPTY_EVENTS_READER, DEFAULT_STREAMS_TOKEN_STORE);
		for (const key of PUBLIC_SEED_KEYS) {
			const res = await app.request("/v1/streams/events?limit=1", {
				headers: authHeaders(key),
			});
			expect(res.status, key).toBe(401);
		}
	});

	test("an account-less non-internal tenant is refused before any read", async () => {
		let reads = 0;
		const app = createApp(
			async () => {
				reads++;
				return { events: [], next_cursor: null };
			},
			new Map([
				[
					"sk-sl_accountless_free",
					{
						tenant_id: "tenant_accountless",
						tier: "free",
						scopes: [STREAMS_READ_SCOPE],
					},
				],
			]),
		);
		const res = await app.request("/v1/streams/events?limit=1", {
			headers: authHeaders("sk-sl_accountless_free"),
		});
		expect(res.status).toBe(401);
		expect(reads).toBe(0);
	});

	test("Wrong scope returns 403", async () => {
		const app = createApp();
		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(WRONG_SCOPE_KEY),
		});
		expect(res.status).toBe(403);
	});

	test("/tip returns 200 with the expected shape", async () => {
		const app = createApp();
		const res = await app.request("/v1/streams/tip");

		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({
			...TEST_TIP,
			oldest_seekable_height: null,
			oldest_cursor: null,
		});
	});

	test("/canonical/:height returns canonical block with nullable burn hash", async () => {
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: TEST_TOKENS,
				getTip: () => TEST_TIP,
				readEvents: EMPTY_EVENTS_READER,
				readReorgs: async () => [],
				readCanonicalBlock: async (height) => ({
					block_height: height,
					block_hash: "0xabc",
					burn_block_height: 77,
					burn_block_hash: null,
					is_canonical: true,
				}),
			}),
		);

		const res = await app.request("/v1/streams/canonical/100", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		expect(res.headers.get("ETag")).toBe('"0xabc"');
		await expect(res.json()).resolves.toEqual({
			block_height: 100,
			block_hash: "0xabc",
			burn_block_height: 77,
			burn_block_hash: null,
			is_canonical: true,
		});
	});

	test("/events/:tx_id returns tx events with overlapping reorgs", async () => {
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: TEST_TOKENS,
				getTip: () => TEST_TIP,
				readEvents: EMPTY_EVENTS_READER,
				readEventsByTxId: async ({ txId }) => ({
					events: [
						streamsEvent({ tx_id: txId, cursor: "100:0", event_index: 0 }),
						streamsEvent({ tx_id: txId, cursor: "100:1", event_index: 1 }),
					],
				}),
				readReorgs: async (range) => [
					{
						id: "reorg-1",
						detected_at: "2026-05-03T12:30:00.000Z",
						fork_point_height: range.from.block_height,
						old_index_block_hash: "0xold",
						new_index_block_hash: "0xnew",
						orphaned_range: { from: "100:0", to: "100:1" },
						new_canonical_tip: "100:0",
					},
				],
			}),
		);

		const res = await app.request("/v1/streams/events/0xtx", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			events: Array<{ tx_id: string }>;
			reorgs: unknown[];
		};
		expect(body.events).toHaveLength(2);
		expect(body.events[0]?.tx_id).toBe("0xtx");
		expect(body.reorgs).toHaveLength(1);
	});

	test("/blocks/:heightOrHash/events returns block events by hash", async () => {
		let seenHash: string | undefined;
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: TEST_TOKENS,
				getTip: () => TEST_TIP,
				readEvents: EMPTY_EVENTS_READER,
				readBlockEvents: async ({ blockHash }) => {
					seenHash = blockHash;
					return { events: [streamsEvent({ block_hash: "0xblock" })] };
				},
				readReorgs: async () => [],
			}),
		);

		const res = await app.request("/v1/streams/blocks/0xblock/events", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		expect(seenHash).toBe("0xblock");
		const body = (await res.json()) as { events: unknown[] };
		expect(body.events).toHaveLength(1);
	});

	test("/reorgs validates since and returns next_since", async () => {
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: TEST_TOKENS,
				getTip: () => TEST_TIP,
				readEvents: EMPTY_EVENTS_READER,
				readReorgs: async () => [],
				readReorgsSince: async ({ since, limit }) => {
					expect(since).toEqual({
						detected_at: "2026-05-03T00:00:00.000Z",
						id: null,
					});
					expect(limit).toBe(2);
					return [
						{
							id: "reorg-1",
							detected_at: "2026-05-03T12:30:00.000Z",
							fork_point_height: 100,
							old_index_block_hash: "0xold",
							new_index_block_hash: "0xnew",
							orphaned_range: { from: "100:0", to: "101:3" },
							new_canonical_tip: "101:0",
						},
					];
				},
			}),
		);

		const res = await app.request(
			"/v1/streams/reorgs?since=2026-05-03T00:00:00.000Z&limit=2",
			{ headers: authHeaders(INTERNAL_KEY) },
		);

		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toMatchObject({
			reorgs: [{ id: "reorg-1" }],
			// detected_at~id: microsecond-safe resume token with an id tiebreak
			next_since: "2026-05-03T12:30:00.000Z~reorg-1",
		});
	});

	test("/tip is anonymous, and a bad key does not turn it into a 401", async () => {
		const app = createApp();
		const res = await app.request("/v1/streams/tip", {
			headers: authHeaders("sk-sl_not_a_real_key"),
		});

		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({
			...TEST_TIP,
			oldest_seekable_height: null,
			oldest_cursor: null,
		});
	});

	test("/events rejects from_height with cursor", async () => {
		const app = createApp(undefined, TEST_TOKENS);
		const res = await app.request(
			"/v1/streams/events?cursor=9999:0&from_height=9999",
			{
				headers: authHeaders(INTERNAL_KEY),
			},
		);

		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("mutually exclusive");
	});

	test("/events rejects malformed cursors", async () => {
		const app = createApp(undefined, TEST_TOKENS);
		const res = await app.request("/v1/streams/events?cursor=0001:0", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("<block_height>:<event_index>");
	});

	test("/events clamps limit to 1000", async () => {
		const app = createApp(
			async ({ limit }) => ({
				events: Array.from({ length: limit }, (_, i) => ({
					cursor: `1:${i}`,
					block_height: 1,
					block_hash: TEST_TIP.block_hash,
					burn_block_height: TEST_TIP.burn_block_height,
					tx_id: `0x${i}`,
					tx_index: i,
					event_index: i,
					event_type: "stx_transfer",
					contract_id: null,
					payload: {},
					ts: "2026-05-02T21:43:00.000Z",
				})),
				next_cursor: "1:999",
			}),
			TEST_TOKENS,
		);
		const res = await app.request("/v1/streams/events?limit=5000", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as { events: unknown[]; reorgs: unknown[] };
		expect(body.events).toHaveLength(1000);
		expect(body.reorgs).toEqual([]);
	});

	test("/events with no params uses the default one-day window quickly", async () => {
		let seenFromHeight: number | undefined;
		const app = createApp(async ({ fromHeight }) => {
			seenFromHeight = fromHeight;
			return {
				events: [
					{
						cursor: "9999:0",
						block_height: 9999,
						block_hash: TEST_TIP.block_hash,
						burn_block_height: TEST_TIP.burn_block_height,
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
		}, TEST_TOKENS);

		const startedAt = performance.now();
		const res = await app.request("/v1/streams/events", {
			headers: authHeaders(INTERNAL_KEY),
		});
		const elapsedMs = performance.now() - startedAt;

		expect(res.status).toBe(200);
		expect(elapsedMs).toBeLessThan(1000);
		expect(seenFromHeight).toBe(
			Math.max(
				0,
				TEST_TIP.block_height - STREAMS_DEFAULT_FROM_HEIGHT_WINDOW_BLOCKS,
			),
		);
		const body = (await res.json()) as { next_cursor: string | null };
		expect(body.next_cursor).toBe("9999:0");
	});

	test("/events from_cursor=0:0 bypasses the default one-day window", async () => {
		let seenAfter: unknown;
		let seenFromHeight: number | undefined = -1;
		const app = createApp(async ({ after, fromHeight }) => {
			seenAfter = after;
			seenFromHeight = fromHeight;
			return { events: [], next_cursor: null };
		}, TEST_TOKENS);

		const res = await app.request("/v1/streams/events?from_cursor=0:0", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		expect(seenAfter).toEqual({ block_height: 0, event_index: 0 });
		expect(seenFromHeight).toBeUndefined();
	});

	test("free tier reads a genesis-height row via /events/:tx_id (no retention refusal)", async () => {
		// streamsEvent defaults to block 100 — under the old 1-day retention
		// floor (182_720). No retention ladder anymore: this succeeds.
		const app = createMeteredApp({
			readEventsByTxId: async ({ txId }) => ({
				events: [streamsEvent({ tx_id: txId })],
			}),
		});

		const res = await app.request("/v1/streams/events/0xtx", {
			headers: authHeaders(FREE_KEY),
		});

		expect(res.status).toBe(200);
	});

	test("free tier reads a genesis-height row via /blocks/:heightOrHash/events (no retention refusal)", async () => {
		const app = createMeteredApp({
			readBlockEvents: async () => ({
				events: [streamsEvent({ block_hash: "0xblock" })],
			}),
		});

		const res = await app.request("/v1/streams/blocks/0xblock/events", {
			headers: authHeaders(FREE_KEY),
		});

		expect(res.status).toBe(200);
	});

	// Plan 059 done-criterion: chain=stacks (the default, chain param omitted)
	// stays byte-identical to the pre-059 wire shape except the additive
	// `chain` field.
	test("chain=stacks (default) response is unchanged except the additive chain field", async () => {
		const app = createApp(
			async () => ({
				events: [streamsEvent()],
				next_cursor: "100:0",
			}),
			TEST_TOKENS,
		);
		const res = await app.request("/v1/streams/events?from_height=0", {
			headers: authHeaders(INTERNAL_KEY),
		});

		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			events: Array<Record<string, unknown>>;
		};
		expect(body.events).toHaveLength(1);
		const event = body.events[0] as Record<string, unknown>;
		expect(event.chain).toBe("stacks");
		const { chain: _chain, ...rest } = event;
		expect(rest).toEqual({
			...streamsEvent(),
			// TEST_TIP.finalized_height (199_994) >= the fixture's block_height (100).
			finalized: true,
		});
		expect(Object.keys(event).sort()).toEqual(
			[...Object.keys(streamsEvent()), "finalized", "chain"].sort(),
		);
	});
});

describe("chain=bitcoin Streams gateway (plan 059)", () => {
	function createBitcoinApp(
		opts: {
			readBitcoinEvents?: StreamsRouterOptions["readBitcoinEvents"];
			readBitcoinReorgs?: StreamsRouterOptions["readBitcoinReorgs"];
		} = {},
	) {
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: TEST_TOKENS,
				getTip: () => TEST_TIP,
				readEvents: EMPTY_EVENTS_READER,
				readReorgs: async () => [],
				getBitcoinTip: async () => ({
					block_height: 900_000,
					block_hash: "btchash900000",
					finalized_height: 899_994,
					lag_seconds: 0,
				}),
				readBitcoinEvents: opts.readBitcoinEvents,
				readBitcoinReorgs: opts.readBitcoinReorgs,
			}),
		);
		return app;
	}

	function runeEtchEvent(overrides: Record<string, unknown> = {}) {
		return {
			cursor: "840000:0",
			chain: "bitcoin" as const,
			block_height: 840000,
			block_hash: "btchash840000",
			tx_id: "0xetch",
			tx_index: 0,
			event_index: 0,
			event_type: "rune_etch" as const,
			rune_id: "840000:3",
			payload: { amount: "0" },
			...overrides,
		};
	}

	test("chain=bitcoin returns 200 with rune events", async () => {
		const app = createBitcoinApp({
			readBitcoinEvents: async () => ({
				events: [runeEtchEvent()],
				next_cursor: "840000:0",
			}),
		});
		const res = await app.request(
			"/v1/streams/events?chain=bitcoin&from_height=0",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			events: Array<Record<string, unknown>>;
			next_cursor: string | null;
			tip: { block_height: number };
		};
		expect(body.events).toHaveLength(1);
		expect(body.events[0]?.chain).toBe("bitcoin");
		expect(body.events[0]?.event_type).toBe("rune_etch");
		expect(body.tip.block_height).toBe(900_000);
	});

	test("chain=bitcoin rejects a Stacks-only event type with 400", async () => {
		const app = createBitcoinApp();
		const res = await app.request(
			"/v1/streams/events?chain=bitcoin&types=ft_transfer",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain(
			"Unknown Streams event type for chain=bitcoin",
		);
	});

	test("chain=bitcoin rejects Stacks-only filters", async () => {
		const app = createBitcoinApp();
		const res = await app.request(
			"/v1/streams/events?chain=bitcoin&contract_id=SP1.token",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string };
		expect(body.error).toContain("Stacks-only");
	});

	test("chain=bitcoin clock=vm is rejected", async () => {
		const app = createBitcoinApp();
		const res = await app.request("/v1/streams/events?chain=bitcoin&clock=vm", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(400);
	});

	test("chain=bitcoin answers 400 to a vm cursor and the classic feed to a btc cursor", async () => {
		const bitcoin = await createBitcoinApp().request(
			"/v1/streams/events?chain=bitcoin&cursor=vm:840000:1",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(bitcoin.status).toBe(400);
		expect(((await bitcoin.json()) as { error: string }).error).toContain(
			"belongs to the vm feed",
		);

		const classic = await createBitcoinApp().request(
			"/v1/streams/events?cursor=btc:840000:1",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(classic.status).toBe(400);
		expect(((await classic.json()) as { error: string }).error).toContain(
			"belongs to the btc feed",
		);
	});

	test("chain=bitcoin cursor round-trips across two pages with no gap or repeat", async () => {
		const allEvents = [
			runeEtchEvent({ cursor: "840000:0", event_index: 0 }),
			runeEtchEvent({
				cursor: "840000:1",
				event_index: 1,
				event_type: "rune_mint",
				payload: { amount: "100" },
			}),
			runeEtchEvent({
				cursor: "840001:0",
				block_height: 840001,
				block_hash: "btchash840001",
				event_index: 0,
				event_type: "rune_transfer",
				payload: { amount: "100", vout: 0, address: "bc1qtest" },
			}),
		];
		const app = createBitcoinApp({
			readBitcoinEvents: async ({ after, limit }) => {
				const startIdx = after
					? allEvents.findIndex(
							(e) =>
								e.block_height === after.block_height &&
								e.event_index === after.event_index,
						) + 1
					: 0;
				const page = allEvents.slice(startIdx, startIdx + limit);
				const next = allEvents[startIdx + limit];
				return {
					events: page,
					next_cursor: next ? (page.at(-1)?.cursor ?? null) : null,
				};
			},
		});

		let cursor: string | null = null;
		const walked: string[] = [];
		do {
			const res: Response = await app.request(
				`/v1/streams/events?chain=bitcoin&limit=2${cursor ? `&cursor=${cursor}` : "&from_height=0"}`,
				{ headers: authHeaders(INTERNAL_KEY) },
			);
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				events: Array<{ cursor: string }>;
				next_cursor: string | null;
			};
			walked.push(...body.events.map((e) => e.cursor));
			cursor = body.next_cursor;
		} while (cursor);

		expect(walked).toEqual(allEvents.map((e) => e.cursor));
		expect(new Set(walked).size).toBe(walked.length);
	});

	test("chain=bitcoin attaches reorgs to the page", async () => {
		const app = createBitcoinApp({
			readBitcoinEvents: async () => ({
				events: [runeEtchEvent()],
				next_cursor: "840000:0",
			}),
			readBitcoinReorgs: async () => [
				{
					id: "1",
					detected_at: "2026-09-25T00:00:00.000Z",
					fork_point_height: 840000,
					old_index_block_hash: "0xold",
					new_index_block_hash: "0xnew",
					orphaned_range: { from: "840000:0", to: "840000:2147483647" },
					new_canonical_tip: "840001:0",
				},
			],
		});
		const res = await app.request(
			"/v1/streams/events?chain=bitcoin&from_height=0",
			{ headers: authHeaders(INTERNAL_KEY) },
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { reorgs: Array<{ id: string }> };
		expect(body.reorgs).toHaveLength(1);
		expect(body.reorgs[0]?.id).toBe("1");
	});

	test("/tip?chain=bitcoin returns the bitcoin tip shape", async () => {
		const app = createBitcoinApp();
		const res = await app.request("/v1/streams/tip?chain=bitcoin", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({
			block_height: 900_000,
			block_hash: "btchash900000",
			finalized_height: 899_994,
			lag_seconds: 0,
		});
	});

	test("chain=stacks default /tip response has no bitcoin fields mixed in", async () => {
		const app = createBitcoinApp();
		const res = await app.request("/v1/streams/tip", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(200);
		await expect(res.json()).resolves.toEqual({
			...TEST_TIP,
			oldest_seekable_height: null,
			oldest_cursor: null,
		});
	});

	test("invalid chain value is a 400", async () => {
		const app = createBitcoinApp();
		const res = await app.request("/v1/streams/events?chain=solana", {
			headers: authHeaders(INTERNAL_KEY),
		});
		expect(res.status).toBe(400);
	});
});

describe.skipIf(!HAS_DB)("credits gate: allowance pre-check (DB)", () => {
	const db = HAS_DB ? getDb() : (null as never);
	let prevMode: string | undefined;
	const accountIds: string[] = [];

	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
	});
	afterAll(async () => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
		if (accountIds.length > 0) {
			await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
		}
	});

	// A signed-up account: a ghost (signed-out docs key) is capped at its own
	// lifetime rows long before the monthly allowance under test.
	async function makeAccount(): Promise<string> {
		const row = await db
			.insertInto("accounts")
			.values({ email: `streams-credits-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountIds.push(row.id);
		return row.id;
	}

	function tokensFor(accountId: string): StreamsTokenStore {
		return new Map([
			[
				`sk-sl_test_${accountId}`,
				{
					tenant_id: `account:${accountId}`,
					account_id: accountId,
					tier: "free",
					scopes: [STREAMS_READ_SCOPE],
				},
			],
		]);
	}

	async function ledgerRows(accountId: string) {
		return db
			.selectFrom("usage_ledger")
			.selectAll()
			.where("account_id", "=", accountId)
			.where("unit", "=", "rows.delivered")
			.execute();
	}

	test("free account under the allowance reads and gets a $0 ledger row", async () => {
		const accountId = await makeAccount();
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: tokensFor(accountId),
				getTip: () => TEST_TIP,
				readEvents: async () => ({
					events: [streamsEvent({ cursor: "0:0" })],
					next_cursor: null,
				}),
				readReorgs: async () => [],
			}),
		);

		const res = await app.request("/v1/streams/events", {
			headers: { Authorization: `Bearer sk-sl_test_${accountId}` },
		});
		expect(res.status).toBe(200);

		const rows = await ledgerRows(accountId);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.usd_micros).toBe("0");
	});

	test("account at the allowance with $0 balance gets 402 insufficient_credits and no rows served", async () => {
		const accountId = await makeAccount();
		const now = new Date();
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test-seed",
			idempotencyKey: `seed-${accountId}`,
			occurredAt: now,
		});

		let readerCalled = false;
		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: tokensFor(accountId),
				getTip: () => TEST_TIP,
				readEvents: async () => {
					readerCalled = true;
					return {
						events: [streamsEvent({ cursor: "1:0" })],
						next_cursor: null,
					};
				},
				readReorgs: async () => [],
			}),
		);

		const res = await app.request("/v1/streams/events", {
			headers: { Authorization: `Bearer sk-sl_test_${accountId}` },
		});
		expect(res.status).toBe(402);
		const body = (await res.json()) as {
			error: string;
			shortfall_usd_micros: number;
			top_up_url: string;
		};
		expect(body.error).toBe("insufficient_credits");
		expect(body.shortfall_usd_micros).toBeGreaterThan(0);
		expect(body.top_up_url).toBeTruthy();
		expect(readerCalled).toBe(false);

		const rows = await ledgerRows(accountId);
		expect(rows).toHaveLength(1); // only the seed row
	});

	test("the same over-allowance account reads again after a top-up, and the row is debited", async () => {
		const accountId = await makeAccount();
		const now = new Date();
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test-seed",
			idempotencyKey: `seed-${accountId}`,
			occurredAt: now,
		});
		await creditCredits(db, accountId, 1_000_000n);

		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: tokensFor(accountId),
				getTip: () => TEST_TIP,
				readEvents: async () => ({
					events: [streamsEvent({ cursor: "2:0" })],
					next_cursor: null,
				}),
				readReorgs: async () => [],
			}),
		);

		const res = await app.request("/v1/streams/events", {
			headers: { Authorization: `Bearer sk-sl_test_${accountId}` },
		});
		expect(res.status).toBe(200);

		const rows = await ledgerRows(accountId);
		const billed = rows.find((r) => r.source === "streams");
		expect(billed).toBeDefined();
		expect(billed?.debited).toBe(true);
		expect(Number(billed?.usd_micros)).toBeGreaterThan(0);
	});

	test("a read that straddles the allowance boundary with $0 balance serves in full, overflow debited=false", async () => {
		const accountId = await makeAccount();
		const now = new Date();
		// 3 rows of allowance left.
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE - 3,
			source: "test-seed",
			idempotencyKey: `seed-${accountId}`,
			occurredAt: now,
		});

		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: tokensFor(accountId),
				getTip: () => TEST_TIP,
				readEvents: async () => ({
					events: [
						streamsEvent({ cursor: "3:0" }),
						streamsEvent({ cursor: "3:1" }),
						streamsEvent({ cursor: "3:2" }),
						streamsEvent({ cursor: "3:3" }),
						streamsEvent({ cursor: "3:4" }),
					],
					next_cursor: null,
				}),
				readReorgs: async () => [],
			}),
		);

		const res = await app.request("/v1/streams/events", {
			headers: { Authorization: `Bearer sk-sl_test_${accountId}` },
		});
		expect(res.status).toBe(200); // served in full — started under the allowance
		const body = (await res.json()) as { events: unknown[] };
		expect(body.events).toHaveLength(5);

		const rows = await ledgerRows(accountId);
		const overflow = rows.find((r) => r.source === "streams");
		expect(overflow).toBeDefined();
		expect(overflow?.debited).toBe(false);
	});

	test("oss/self-host loopback read with no key and no account: 200, no ledger row", async () => {
		process.env.INSTANCE_MODE = "oss";
		try {
			const app = new Hono();
			app.onError(errorHandler);
			app.route(
				"/v1/streams",
				createStreamsRouter({
					getTip: () => TEST_TIP,
					readEvents: async () => ({
						events: [streamsEvent({ cursor: "4:0" })],
						next_cursor: null,
					}),
					readReorgs: async () => [],
				}),
			);
			const res = await app.request("/v1/streams/events");
			expect(res.status).toBe(200);
		} finally {
			process.env.INSTANCE_MODE = "platform";
		}
	});

	test("unmetered /reorgs and /canonical/:height pass even when allowance is exhausted and balance is $0", async () => {
		const accountId = await makeAccount();
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test-seed",
			idempotencyKey: `seed-unmetered-${accountId}`,
			occurredAt: new Date(),
		});

		const app = new Hono();
		app.onError(errorHandler);
		app.route(
			"/v1/streams",
			createStreamsRouter({
				tokens: tokensFor(accountId),
				getTip: () => TEST_TIP,
				readEvents: async () => ({ events: [], next_cursor: null }),
				readReorgs: async () => [],
				readReorgsSince: async () => [],
				readCanonicalBlock: async (height) => ({
					block_height: height,
					block_hash: "0xabc",
					parent_hash: "0xdef",
					burn_block_height: 100,
					burn_block_hash: "0x123",
					is_canonical: true,
				}),
			}),
		);

		const headers = { Authorization: `Bearer sk-sl_test_${accountId}` };
		const eventsRes = await app.request("/v1/streams/events", { headers });
		expect(eventsRes.status).toBe(402);

		const reorgsRes = await app.request(
			"/v1/streams/reorgs?since=2026-01-01T00:00:00Z",
			{ headers },
		);
		expect(reorgsRes.status).toBe(200);

		const canonicalRes = await app.request("/v1/streams/canonical/199990", {
			headers,
		});
		expect(canonicalRes.status).toBe(200);
	});
});
