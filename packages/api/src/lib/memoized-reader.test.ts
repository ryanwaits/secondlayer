import { describe, expect, test } from "bun:test";
import { createMemoizedReader } from "./memoized-reader.ts";

describe("createMemoizedReader", () => {
	test("clears inflight and recovers when a refresh hangs past maxRefreshMs", async () => {
		let calls = 0;
		const errors: unknown[] = [];
		const read = createMemoizedReader(
			() => {
				calls += 1;
				if (calls === 1) return new Promise<string>(() => {});
				return Promise.resolve("ok");
			},
			{
				ttlMs: 1_000,
				staleMs: 5_000,
				waitMs: 25,
				maxRefreshMs: 50,
				onError: (err) => errors.push(err),
			},
		);

		expect(await read()).toBeNull();
		await Bun.sleep(70);
		expect(errors).toHaveLength(1);
		expect(await read()).toBe("ok");
		expect(calls).toBe(2);
	});

	test("serves fresh cached value without re-reading", async () => {
		let now = 1_000;
		let calls = 0;
		const read = createMemoizedReader(
			async () => {
				calls += 1;
				return `v${calls}`;
			},
			{
				now: () => now,
				ttlMs: 5_000,
				staleMs: 10_000,
				waitMs: 500,
			},
		);

		expect(await read()).toBe("v1");
		now += 1_000;
		expect(await read()).toBe("v1");
		expect(calls).toBe(1);
	});

	test("serves stale value immediately while refreshing in background", async () => {
		let now = 1_000;
		let calls = 0;
		const read = createMemoizedReader(
			async () => {
				calls += 1;
				return `v${calls}`;
			},
			{
				now: () => now,
				ttlMs: 1_000,
				staleMs: 10_000,
				waitMs: 500,
			},
		);

		expect(await read()).toBe("v1");
		now += 2_000;
		expect(await read()).toBe("v1");
		await Bun.sleep(10);
		expect(await read()).toBe("v2");
		expect(calls).toBe(2);
	});
});
