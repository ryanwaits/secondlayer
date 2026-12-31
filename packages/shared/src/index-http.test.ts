import { afterEach, describe, expect, test } from "bun:test";
import { IndexHttpClient, IndexHttpStatusError } from "./index-http.ts";

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;

afterEach(() => {
	globalThis.fetch = originalFetch;
	globalThis.setTimeout = originalSetTimeout;
});

function stubImmediateTimeouts(): number[] {
	const delays: number[] = [];
	globalThis.setTimeout = ((fn: () => void, ms?: number) => {
		delays.push(ms ?? 0);
		fn();
		return 0 as unknown as ReturnType<typeof setTimeout>;
	}) as typeof setTimeout;
	return delays;
}

function client(): IndexHttpClient {
	return new IndexHttpClient({
		indexBaseUrl: "https://index.test",
		streamsBaseUrl: "https://streams.test",
		indexApiKey: "sk-sl_test",
	});
}

describe("IndexHttpClient 429 retries", () => {
	test("retries HTTP 429 honoring Retry-After and succeeds once the window opens", async () => {
		const delays = stubImmediateTimeouts();
		let calls = 0;
		globalThis.fetch = (async () => {
			calls += 1;
			if (calls === 1) {
				return new Response(JSON.stringify({ error: "rate_limited" }), {
					status: 429,
					headers: { "Retry-After": "2" },
				});
			}
			if (calls === 2) {
				return new Response(JSON.stringify({ error: "rate_limited" }), {
					status: 429,
					headers: { "Retry-After": "30" },
				});
			}
			return new Response(JSON.stringify({ blocks: [], next_cursor: null }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as unknown as typeof fetch;

		const rows = await client().walkBlocks(1, 2);
		expect(rows).toEqual([]);
		expect(calls).toBe(3);
		expect(delays).toEqual([2000, 5000]);
	});

	test("retries HTTP 429 without Retry-After with linear 1s*attempt backoff up to 5 attempts", async () => {
		const delays = stubImmediateTimeouts();
		let calls = 0;
		globalThis.fetch = (async () => {
			calls += 1;
			return new Response("too many requests", { status: 429 });
		}) as unknown as typeof fetch;

		await expect(client().walkBlocks(1, 2)).rejects.toThrow(
			IndexHttpStatusError,
		);
		expect(calls).toBe(5);
		expect(delays).toEqual([1000, 2000, 3000, 4000]);
	});

	test("still retries 503 up to 4 attempts with exponential backoff", async () => {
		const delays = stubImmediateTimeouts();
		let calls = 0;
		globalThis.fetch = (async () => {
			calls += 1;
			return new Response("unavailable", { status: 503 });
		}) as unknown as typeof fetch;

		await expect(client().walkBlocks(1, 2)).rejects.toThrow(
			IndexHttpStatusError,
		);
		expect(calls).toBe(4);
		expect(delays).toEqual([150, 300, 600]);
	});
});
