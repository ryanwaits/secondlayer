import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import type { Block, Event, Transaction } from "@secondlayer/shared/db";
import { getDb } from "@secondlayer/shared/db";
import type { SimulateWebhookResult } from "@secondlayer/shared/schemas/webhooks";
import type { SimulateSources } from "@secondlayer/subgraphs/runtime/simulate";
import { Hono } from "hono";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import { INDEX_READ_SCOPE, type IndexTokenStore } from "../index/auth.ts";
import { errorHandler } from "../middleware/error.ts";
import {
	createWebhooksSimulateRouter,
	resolveSimulateRange,
} from "./v1-webhooks.ts";

type BlockData = Awaited<
	ReturnType<SimulateSources["loadBlockRange"]>
> extends Map<number, infer B>
	? B
	: never;

const HAS_DB = !!process.env.DATABASE_URL;
const VAULT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01";
const KEY = "sk-sl_simulate_fixture";
const TIP = 2_000;

function block(height: number): BlockData {
	const txId = `0x${height.toString(16).padStart(64, "0")}`;
	return {
		block: {
			height,
			hash: `0xhash${height}`,
			timestamp: 1_750_000_000,
		} as Block,
		txs: [{ tx_id: txId, block_height: height, tx_index: 0 } as Transaction],
		events: [
			{
				tx_id: txId,
				block_height: height,
				event_index: 0,
				type: "stx_transfer_event",
				data: { sender: "SP1", recipient: "SP2", amount: "5" },
			} as Event,
		],
		vmEvents: [
			{
				tx_id: txId,
				block_height: height,
				event_index: 0,
				type: "map_set",
				data: { contract_identifier: VAULT, map_name: "reserve" },
			} as Event,
		],
	};
}

function fakeSources(): SimulateSources & { reads: [number, number][] } {
	const reads: [number, number][] = [];
	return {
		reads,
		reader: {
			sbtcEvents: async () => [],
			traitContractIds: async () => [],
			registryClassifiedThrough: async () => null,
			settlementsSince: async () => [],
		} as unknown as SimulateSources["reader"],
		loadBlockRange: async (from, to) => {
			reads.push([from, to]);
			const out = new Map<number, BlockData>();
			for (let h = from; h <= to; h++) out.set(h, block(h));
			return out;
		},
	};
}

type Metered = { accountId: string; rows: number; source: string };

function createApp(opts: {
	sources?: SimulateSources;
	tokens?: IndexTokenStore;
	metered?: Metered[];
}) {
	const app = new Hono();
	app.onError(errorHandler);
	app.route(
		"/v1/webhooks",
		createWebhooksSimulateRouter({
			tokens: opts.tokens ?? new Map(),
			getTip: () => ({
				block_height: TIP,
				finalized_height: TIP - 6,
				lag_seconds: 0,
			}),
			sources: () => opts.sources ?? fakeSources(),
			meter: async (accountId, rows, source) => {
				opts.metered?.push({ accountId, rows, source });
			},
		}),
	);
	return app;
}

function post(
	app: Hono,
	body: unknown,
	headers: Record<string, string> = {},
): Promise<Response> {
	return Promise.resolve(
		app.request("/v1/webhooks/simulate", {
			method: "POST",
			headers: { "Content-Type": "application/json", ...headers },
			body: JSON.stringify(body),
		}),
	);
}

const MAP_SET = [{ type: "map_set", contractId: VAULT, map: "reserve" }];

describe("resolveSimulateRange", () => {
	test("defaults to the newest 100 blocks", () => {
		expect(resolveSimulateRange({ triggers: [] }, TIP)).toEqual({
			fromHeight: TIP - 99,
			toHeight: TIP,
		});
	});

	test("clamps to_height to the tip", () => {
		expect(
			resolveSimulateRange(
				{ triggers: [], from_height: 1_990, to_height: 9_999 },
				TIP,
			),
		).toEqual({ fromHeight: 1_990, toHeight: TIP });
	});

	test("refuses a span past 1,000 blocks", () => {
		expect(() =>
			resolveSimulateRange(
				{ triggers: [], from_height: 0, to_height: 1_000 },
				TIP,
			),
		).toThrow("at most 1,000 blocks");
	});
});

describe("POST /v1/webhooks/simulate on a self-hosted instance", () => {
	let prevMode: string | undefined;
	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "oss";
	});
	afterAll(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	test("simulates a contract state trigger whatever plan the account is on", async () => {
		const res = await post(
			createApp({}),
			{ triggers: MAP_SET, recent_blocks: 3 },
			{ "x-secondlayer-account-plan": "build" },
		);
		expect(res.status).toBe(200);
	});

	test("returns the envelopes the live matcher builds, reading only the range", async () => {
		const sources = fakeSources();
		const res = await post(createApp({ sources }), {
			triggers: MAP_SET,
			recent_blocks: 3,
			limit: 2,
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as SimulateWebhookResult;
		expect(sources.reads).toEqual([[TIP - 2, TIP]]);
		expect(body).toMatchObject({
			from_height: TIP - 2,
			to_height: TIP,
			scanned_blocks: 3,
			scanned_rows: 3,
			matched_count: 3,
		});
		expect(body.samples).toHaveLength(2);
		expect(body.samples[0]).toMatchObject({
			block_height: TIP - 2,
			event_type: "chain.map_set.apply",
			payload: {
				action: "apply",
				block_hash: `0xhash${TIP - 2}`,
				canonical: true,
				trigger: "map_set",
				event: { type: "map_set", data: { map_name: "reserve" } },
			},
		});
	});

	test("rejects a range over 1,000 blocks with 400", async () => {
		const res = await post(createApp({}), {
			triggers: MAP_SET,
			from_height: 0,
			to_height: 1_500,
		});
		expect(res.status).toBe(400);
	});

	test("rejects a limit over 50 with 400", async () => {
		const res = await post(createApp({}), { triggers: MAP_SET, limit: 51 });
		expect(res.status).toBe(400);
	});

	test("rejects triggers that do not fire on a Stacks block", async () => {
		const res = await post(createApp({}), {
			triggers: [{ type: "rune_transfer", rune: "840000:3" }],
		});
		expect(res.status).toBe(400);
		expect(JSON.stringify(await res.json())).toContain("rune_transfer");
	});

	test("rejects recent_blocks combined with an explicit range", async () => {
		const res = await post(createApp({}), {
			triggers: MAP_SET,
			recent_blocks: 10,
			from_height: 1_990,
		});
		expect(res.status).toBe(400);
	});
});

describe.skipIf(!HAS_DB)("POST /v1/webhooks/simulate on hosted", () => {
	let prevMode: string | undefined;
	let accountId: string;
	const tokens = new Map<
		string,
		{
			tenant_id: string;
			account_id: string;
			tier: "free";
			scopes: readonly string[];
		}
	>();

	beforeAll(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		const row = await getDb()
			.insertInto("accounts")
			.values({ email: `simulate-${crypto.randomUUID()}@example.com` })
			.returning("id")
			.executeTakeFirstOrThrow();
		accountId = row.id;
		tokens.set(KEY, {
			tenant_id: `account:${row.id}`,
			account_id: row.id,
			tier: "free",
			scopes: [INDEX_READ_SCOPE],
		});
	});
	afterAll(async () => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
		await getDb().deleteFrom("accounts").where("id", "=", accountId).execute();
	});
	beforeEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	test("refuses a request without a key", async () => {
		const res = await post(createApp({ tokens }), { triggers: MAP_SET });
		expect(res.status).toBe(401);
	});

	test("meters scanned rows to the account, contract state on its own source", async () => {
		const metered: Metered[] = [];
		const res = await post(
			createApp({ tokens, metered }),
			{
				triggers: [...MAP_SET, { type: "stx_transfer" }],
				recent_blocks: 4,
			},
			{ Authorization: `Bearer ${KEY}` },
		);
		expect(res.status).toBe(200);
		expect(metered).toEqual([
			{ accountId, rows: 4, source: "index" },
			{ accountId, rows: 4, source: "index:vm_events" },
		]);
	});
});
