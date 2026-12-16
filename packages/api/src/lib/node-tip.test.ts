import { describe, expect, test } from "bun:test";
import { createNodeTipReader } from "./node-tip.ts";

describe("createNodeTipReader", () => {
	test("clears inflight and recovers when fetchInfo hangs past timeoutMs", async () => {
		let calls = 0;
		const read = createNodeTipReader({
			timeoutMs: 30,
			ttlMs: 1_000,
			fetchInfo: () => {
				calls += 1;
				if (calls === 1) return new Promise(() => {});
				return Promise.resolve({
					stacks_tip_height: 100,
					burn_block_height: 200,
				});
			},
		});

		expect(await read()).toBeNull();
		expect(await read()).toEqual({ stacksTip: 100, bitcoinTip: 200 });
		expect(calls).toBe(2);
	});
});
