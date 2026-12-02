import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { Hono } from "hono";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import { CREDITED_RATE_LIMIT_PER_SECOND } from "../lib/read-credits.ts";
import { errorHandler } from "../middleware/error.ts";
import type { StreamsEnv } from "./auth.ts";
import { streamsRateLimit } from "./rate-limit.ts";

function app(credited: boolean) {
	const a = new Hono<StreamsEnv>();
	a.onError(errorHandler);
	a.use("*", async (c, next) => {
		c.set("streamsTenant", {
			tenant_id: "account:rate-limit-test",
			account_id: "rate-limit-test",
			tier: "free",
			scopes: [],
		});
		if (credited)
			c.set("credited", { accountId: "rate-limit-test", balance: 1n });
		await next();
	});
	a.use("*", streamsRateLimit());
	a.get("*", (c) => c.json({ ok: true }));
	return a;
}

describe("streamsRateLimit", () => {
	let prevMode: string | undefined;
	beforeAll(() => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
	});
	afterAll(() => {
		if (prevMode === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prevMode;
	});
	beforeEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	test("an uncredited keyed read is held to the tier limit", async () => {
		const a = app(false);
		const first = await a.request("/x");
		expect(first.headers.get("X-RateLimit-Limit")).toBe("10");
		let throttled = 0;
		for (let i = 0; i < 20; i++) {
			if ((await a.request("/x")).status === 429) throttled++;
		}
		expect(throttled).toBeGreaterThan(0);
	});

	test("a credited read is held to the credited ceiling", async () => {
		const a = app(true);
		const first = await a.request("/x");
		expect(first.headers.get("X-RateLimit-Limit")).toBe(
			String(CREDITED_RATE_LIMIT_PER_SECOND),
		);
		for (let i = 0; i < 20; i++) {
			expect((await a.request("/x")).status).toBe(200);
		}
	});

	test("a credited read past the ceiling is refused", async () => {
		const a = app(true);
		let throttled = 0;
		for (let i = 0; i < CREDITED_RATE_LIMIT_PER_SECOND + 20; i++) {
			if ((await a.request("/x")).status === 429) throttled++;
		}
		expect(throttled).toBeGreaterThan(0);
	});
});
