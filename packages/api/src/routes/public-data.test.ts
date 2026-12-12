import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import {
	PrintSchemaCache,
	type PrintSchemaReader,
} from "../index/print-schema.ts";
import type { IndexTip } from "../index/tip.ts";
import { errorHandler } from "../middleware/error.ts";
import { createPublicDataRouter } from "./public-data.ts";

const TIP: IndexTip = {
	block_height: 900_000,
	block_hash: "0xabc",
	indexed_at: "2026-12-12T00:00:00.000Z",
	lag_seconds: 2,
};

const CONTRACT_ID =
	"SP2BM6AQSMQ04CX8KDE62QBFVZTDZ2ZX80GZJSBZ4.zc-claim-helper-v2";

function makeApp(readPrintSchema: PrintSchemaReader) {
	const cache = new PrintSchemaCache();
	const app = new Hono();
	app.onError(errorHandler);
	app.route(
		"/",
		createPublicDataRouter({
			getTip: async () => TIP,
			readPrintSchema,
			printSchemaCache: cache,
		}),
	);
	return app;
}

describe("GET /public/contracts/:contract_id/print-schema", () => {
	beforeEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	test("returns 200 with inferred print schema, cache headers, and ETag 304 without auth", async () => {
		const app = makeApp(async () => ({
			rows: [
				{
					cursor: "900000:1",
					block_height: 900_000,
					payload: { value: { topic: "claim", amount: "100" } },
				},
			],
			total_events: 1,
			total_events_capped: false,
		}));

		const res = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema`,
			{ headers: { "x-forwarded-for": "198.51.100.10" } },
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("public, max-age=300");
		const tag = res.headers.get("ETag");
		expect(tag).toBeTruthy();

		const body = (await res.json()) as {
			contract_id: string;
			topics: Array<{ topic: string }>;
			tip: IndexTip;
		};
		expect(body.contract_id).toBe(CONTRACT_ID);
		expect(body.topics.map((t) => t.topic)).toEqual(["claim"]);
		expect(body.tip.block_height).toBe(900_000);

		const notModified = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema`,
			{
				headers: {
					"x-forwarded-for": "198.51.100.10",
					"if-none-match": tag as string,
				},
			},
		);
		expect(notModified.status).toBe(304);
	});

	test("sets Cache-Control: no-store when schema is empty", async () => {
		const app = makeApp(async () => ({
			rows: [],
			total_events: 0,
			total_events_capped: false,
		}));

		const res = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema`,
			{ headers: { "x-forwarded-for": "198.51.100.11" } },
		);
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toBe("no-store");
	});

	test("returns 400 on invalid contract ID or unexpected query params", async () => {
		const app = makeApp(async () => ({
			rows: [],
			total_events: 0,
			total_events_capped: false,
		}));

		const badId = await app.request(
			"/public/contracts/not-a-contract/print-schema",
			{ headers: { "x-forwarded-for": "198.51.100.12" } },
		);
		expect(badId.status).toBe(400);

		const badQuery = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema?limit=5`,
			{ headers: { "x-forwarded-for": "198.51.100.12" } },
		);
		expect(badQuery.status).toBe(400);
	});

	test("returns 429 past 60 requests per IP", async () => {
		const app = makeApp(async () => ({
			rows: [],
			total_events: 0,
			total_events_capped: false,
		}));
		const ip = "198.51.100.20";

		for (let i = 0; i < 60; i++) {
			const res = await app.request(
				`/public/contracts/${CONTRACT_ID}/print-schema`,
				{ headers: { "x-forwarded-for": ip } },
			);
			expect(res.status, `attempt ${i + 1}`).toBe(200);
		}

		const blocked = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema`,
			{ headers: { "x-forwarded-for": ip } },
		);
		expect(blocked.status).toBe(429);

		const otherIp = await app.request(
			`/public/contracts/${CONTRACT_ID}/print-schema`,
			{ headers: { "x-forwarded-for": "198.51.100.21" } },
		);
		expect(otherIp.status).toBe(200);
	});
});
