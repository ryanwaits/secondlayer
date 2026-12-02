import { describe, expect, test } from "bun:test";
import {
	DrainWindow,
	EventCounter,
	MemoryAccumulator,
	type MeterBatchItem,
	collectShutdownFlushItems,
	eventsMeterItem,
	mergePending,
} from "./meters.ts";
import { skipWhileRunning } from "./tick-guard.ts";

describe("skipWhileRunning", () => {
	test("skips overlapping ticks and notifies onSkip", async () => {
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		let runs = 0;
		let skips = 0;
		const guarded = skipWhileRunning(
			async () => {
				runs++;
				await gate;
			},
			() => {
				skips++;
			},
		);

		const first = guarded();
		await guarded();
		expect(runs).toBe(1);
		expect(skips).toBe(1);

		release();
		await first;
		await guarded();
		expect(runs).toBe(2);
	});

	test("drain resolves true immediately when idle", async () => {
		const guarded = skipWhileRunning(async () => {});
		expect(await guarded.drain(1_000)).toBe(true);
	});

	test("drain waits for an in-flight tick to finish and resolves true", async () => {
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const guarded = skipWhileRunning(async () => {
			await gate;
		});

		const active = guarded();
		let settled = false;
		const draining = guarded.drain(5_000).then((ok) => {
			settled = true;
			return ok;
		});
		await Bun.sleep(20);
		expect(settled).toBe(false);

		release();
		expect(await draining).toBe(true);
		await active;
	});

	test("drain resolves false when timeout expires", async () => {
		let release = () => {};
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		const guarded = skipWhileRunning(async () => {
			await gate;
		});

		const active = guarded();
		expect(await guarded.drain(25)).toBe(false);
		release();
		await active;
	});

	test("drain resolves true when an in-flight tick rejects", async () => {
		let fail = (_err: Error) => {};
		const gate = new Promise<void>((_resolve, reject) => {
			fail = reject;
		});
		const guarded = skipWhileRunning(async () => {
			await gate;
		});

		const active = guarded().catch(() => {});
		const draining = guarded.drain(5_000);
		fail(new Error("boom"));
		expect(await draining).toBe(true);
		await active;
	});

	test("draining an in-flight meter flush before shutdown preserves drained samples", async () => {
		let releaseFlush = () => {};
		const flushGate = new Promise<void>((resolve) => {
			releaseFlush = resolve;
		});
		const counter = new EventCounter();
		const eventCounters = new Map([["acct_1", counter]]);
		const eventWindow = new DrainWindow(new Date("2026-12-01T10:00:00.000Z"));
		const memory = new MemoryAccumulator(new Date("2026-12-01T10:00:00.000Z"));
		let eventPending: MeterBatchItem[] = [];

		counter.add(42);
		const eventFlushTick = skipWhileRunning(async () => {
			const window = eventWindow.roll(new Date("2026-12-01T10:01:00.000Z"));
			const fresh: MeterBatchItem[] = [];
			for (const [accountId, c] of eventCounters) {
				const item = eventsMeterItem(accountId, c.drain(), window);
				if (item) fresh.push(item);
			}
			const { items } = mergePending(eventPending, fresh, 100);
			await flushGate;
			eventPending = items;
		});

		const inFlight = eventFlushTick();
		counter.add(8);

		const shutdownDrain = eventFlushTick.drain(5_000);
		releaseFlush();
		expect(await shutdownDrain).toBe(true);
		await inFlight;

		const shutdownItems = collectShutdownFlushItems(
			{
				eventCounters,
				eventWindow,
				eventPending,
				memory,
				memoryPending: [],
				storagePending: [],
			},
			new Date("2026-12-01T10:01:30.000Z"),
		);
		expect(shutdownItems.map((i) => i.quantity)).toEqual([42, 8]);
	});
});
