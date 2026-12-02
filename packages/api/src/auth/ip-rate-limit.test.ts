import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { createApiApp } from "../create-app.ts";
import { errorHandler } from "../middleware/error.ts";
import { ipRateLimit } from "./ip-rate-limit.ts";
import { hashToken } from "./keys.ts";
import { mintDocsKey } from "./mint.ts";
import { _resetRateLimitStoreForTests } from "./rate-limit-store.ts";
import keysRouter from "./routes.ts";

describe("ipRateLimit scopes", () => {
	beforeEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
	});

	test("distinct scopes maintain independent per-IP counters", async () => {
		const app = new Hono();
		app.onError(errorHandler);
		app.use("/a/*", ipRateLimit(2, "scope-a"));
		app.use("/b/*", ipRateLimit(2, "scope-b"));
		app.get("/a/hit", (c) => c.json({ ok: true }));
		app.get("/b/hit", (c) => c.json({ ok: true }));

		const headers = { "cf-connecting-ip": "203.0.113.10" };
		expect((await app.request("/a/hit", { headers })).status).toBe(200);
		expect((await app.request("/a/hit", { headers })).status).toBe(200);
		expect((await app.request("/a/hit", { headers })).status).toBe(429);

		expect((await app.request("/b/hit", { headers })).status).toBe(200);
		expect((await app.request("/b/hit", { headers })).status).toBe(200);
		expect((await app.request("/b/hit", { headers })).status).toBe(429);
	});

	test("platform waitlist POST does not double-hit wildcard limiter or starve /api/auth/*", async () => {
		const prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		try {
			const app = createApiApp("platform");
			const headers = {
				"cf-connecting-ip": "203.0.113.20",
				"content-type": "application/json",
			};

			for (let i = 0; i < 20; i++) {
				const res = await app.request("/api/public/waitlist", {
					method: "POST",
					headers,
					body: JSON.stringify({}),
				});
				expect(res.status).toBe(400);
				expect(res.headers.get("X-RateLimit-Limit")).toBe("20");
				expect(res.headers.get("X-RateLimit-Remaining")).toBe(String(19 - i));
			}

			const limited = await app.request("/api/public/waitlist", {
				method: "POST",
				headers,
				body: JSON.stringify({}),
			});
			expect(limited.status).toBe(429);

			const authRes = await app.request("/api/auth/login", {
				method: "POST",
				headers,
				body: JSON.stringify({}),
			});
			expect(authRes.status).not.toBe(429);
		} finally {
			if (prevMode === undefined) delete process.env.INSTANCE_MODE;
			else process.env.INSTANCE_MODE = prevMode;
		}
	});
});

describe.skipIf(!process.env.DATABASE_URL)(
	"keys routes UUID check & mintDocsKey serialization",
	() => {
		test("DELETE /api/keys/:id returns 404 on malformed UUID instead of PG 500", async () => {
			const db = getDb();
			const email = `keys-uuid-${Date.now()}@test.local`;
			const account = await db
				.insertInto("accounts")
				.values({ email })
				.returning("id")
				.executeTakeFirstOrThrow();
			const sessionToken = `ss-sl_${Math.random().toString(36).slice(2)}`;
			await db
				.insertInto("sessions")
				.values({
					account_id: account.id,
					token_hash: hashToken(sessionToken),
					token_prefix: sessionToken.slice(0, 12),
					ip_address: "127.0.0.1",
					expires_at: new Date(Date.now() + 60_000),
				})
				.execute();
			try {
				const app = new Hono();
				app.onError(errorHandler);
				app.route("/api/keys", keysRouter);

				const res = await app.request("/api/keys/not-a-uuid", {
					method: "DELETE",
					headers: { authorization: `Bearer ${sessionToken}` },
				});
				expect(res.status).toBe(404);
			} finally {
				await db.deleteFrom("accounts").where("id", "=", account.id).execute();
			}
		});

		test("concurrent mintDocsKey calls serialize cleanly with one active docs key remaining", async () => {
			const db = getDb();
			const email = `docs-race-${Date.now()}@test.local`;
			const account = await db
				.insertInto("accounts")
				.values({ email })
				.returning("id")
				.executeTakeFirstOrThrow();
			try {
				const results = await Promise.all([
					mintDocsKey(db, { accountId: account.id, ip: "127.0.0.1" }),
					mintDocsKey(db, { accountId: account.id, ip: "127.0.0.1" }),
					mintDocsKey(db, { accountId: account.id, ip: "127.0.0.1" }),
				]);
				expect(results).toHaveLength(3);
				const active = await db
					.selectFrom("api_keys")
					.select("id")
					.where("account_id", "=", account.id)
					.where("product", "=", "docs")
					.where("status", "=", "active")
					.execute();
				expect(active).toHaveLength(1);
			} finally {
				await db.deleteFrom("accounts").where("id", "=", account.id).execute();
			}
		});
	},
);
