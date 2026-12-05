import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { setRateLimitHeaders } from "./rate-limit-headers.ts";
import type { WindowResult } from "./sliding-window.ts";

const NOW = 1_800_000_000_000;
const NOW_S = NOW / 1000;

async function headersFor(result: WindowResult) {
	const app = new Hono();
	app.get("/", (c) => {
		setRateLimitHeaders(c, "index", 10, 1_000, result, NOW);
		return c.text("ok");
	});
	return (await app.request("/")).headers;
}

describe("setRateLimitHeaders", () => {
	test("an allowed request carries the IETF RateLimit fields and the legacy X- set", async () => {
		const h = await headersFor({
			allowed: true,
			count: 3,
			retryAfter: 0,
			resetAt: NOW_S + 1,
		});
		expect(h.get("RateLimit-Policy")).toBe('"index";q=10;w=1');
		expect(h.get("RateLimit")).toBe('"index";r=7;t=1');
		expect(h.get("X-RateLimit-Limit")).toBe("10");
		expect(h.get("X-RateLimit-Remaining")).toBe("7");
		expect(h.get("X-RateLimit-Reset")).toBe(String(NOW_S + 1));
		expect(h.get("Retry-After")).toBeNull();
	});

	test("a limited request reports nothing remaining and a Retry-After", async () => {
		const h = await headersFor({
			allowed: false,
			count: 10,
			retryAfter: 1,
			resetAt: NOW_S + 1,
		});
		expect(h.get("RateLimit")).toBe('"index";r=0;t=1');
		expect(h.get("X-RateLimit-Remaining")).toBe("0");
		expect(h.get("Retry-After")).toBe("1");
	});

	test("a reset already past never reports negative seconds", async () => {
		const h = await headersFor({
			allowed: true,
			count: 1,
			retryAfter: 0,
			resetAt: NOW_S - 5,
		});
		expect(h.get("RateLimit")).toBe('"index";r=9;t=0');
	});
});
