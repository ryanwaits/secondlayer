import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { _resetRateLimitStoreForTests } from "../auth/rate-limit-store.ts";
import { OAUTH_READABLE_PATHS, createApiApp } from "../create-app.ts";
import { allowedInnerPath } from "./mcp.ts";

describe("/mcp rate limit", () => {
	let prevMode: string | undefined;

	beforeEach(async () => {
		prevMode = process.env.INSTANCE_MODE;
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	test("enforces ipRateLimit and returns 429 past 60 requests per IP", async () => {
		process.env.INSTANCE_MODE = "platform";
		const app = createApiApp("platform");
		const ip = "203.0.113.42";
		const payload = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name: "index_status" },
		});

		for (let i = 0; i < 60; i++) {
			const res = await app.request("/mcp", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-forwarded-for": ip,
				},
				body: payload,
			});
			expect(res.status, `attempt ${i + 1}`).toBe(401);
			expect(res.headers.get("X-RateLimit-Limit")).toBe("60");
		}

		const blocked = await app.request("/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-forwarded-for": ip,
			},
			body: payload,
		});
		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("Retry-After")).toBeTruthy();

		const otherIp = await app.request("/mcp", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				"x-forwarded-for": "203.0.113.43",
			},
			body: payload,
		});
		expect(otherIp.status).toBe(401);
	});
});

describe("hosted /mcp inner paths", () => {
	test("billing status and usage are readable with GET only", () => {
		for (const path of ["/api/billing/status", "/api/billing/usage"]) {
			expect(allowedInnerPath(path, "GET"), path).toBe(true);
			expect(allowedInnerPath(path, "POST"), path).toBe(false);
			expect(OAUTH_READABLE_PATHS.has(path), path).toBe(true);
		}
	});

	test("other billing, key and grant routes stay unreachable", () => {
		for (const path of [
			"/api/billing/topup",
			"/api/billing/refill",
			"/api/billing/caps",
			"/api/keys",
			"/api/keys/abc/rotate",
			"/api/oauth/grants",
			"/mcp",
		]) {
			expect(allowedInnerPath(path, "GET"), path).toBe(false);
			expect(allowedInnerPath(path, "POST"), path).toBe(false);
			expect(OAUTH_READABLE_PATHS.has(path), path).toBe(false);
		}
	});

	test("proofs ride the /v1 read planes", () => {
		expect(allowedInnerPath("/v1/proofs/writes/9137005", "GET")).toBe(true);
	});
});
