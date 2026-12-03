import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { logger } from "@secondlayer/shared";
import {
	resetInFlightTicksForTests,
	scheduleCron,
	settleInFlightTicks,
} from "./cron-schedule.ts";

describe("scheduleCron", () => {
	afterEach(() => {
		resetInFlightTicksForTests();
	});

	test("skips overlapping ticks while a previous tick is in flight and logs a warning", async () => {
		const warn = spyOn(logger, "warn").mockImplementation(() => {});
		let active = 0;
		let maxActive = 0;
		let runs = 0;
		let releaseFirst = () => {};
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve;
		});

		const stop = scheduleCron(
			async () => {
				runs++;
				active++;
				maxActive = Math.max(maxActive, active);
				try {
					if (runs === 1) await firstGate;
				} finally {
					active--;
				}
			},
			5,
			15,
		);

		try {
			await Bun.sleep(60);
			expect(runs).toBe(1);
			expect(maxActive).toBe(1);
			expect(
				warn.mock.calls.some(
					(c) => typeof c[0] === "string" && c[0].includes("Cron tick skipped"),
				),
			).toBe(true);

			releaseFirst();
			await Bun.sleep(40);
			expect(runs).toBeGreaterThanOrEqual(2);
			expect(maxActive).toBe(1);
		} finally {
			stop();
			await settleInFlightTicks(1_000);
			warn.mockRestore();
		}
	});

	test("clears running flag after a rejected tick so subsequent ticks execute", async () => {
		let runs = 0;
		const stop = scheduleCron(
			async () => {
				runs++;
				if (runs === 1) throw new Error("boom");
			},
			5,
			20,
		);

		try {
			await Bun.sleep(65);
			expect(runs).toBeGreaterThanOrEqual(2);
		} finally {
			stop();
			await settleInFlightTicks(1_000);
		}
	});
});
