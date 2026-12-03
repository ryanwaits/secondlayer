import { describe, expect, test } from "bun:test";
import {
	parseRefillBelow,
	refillBelowError,
	refillSetting,
	refillSummary,
	withRefillPack,
} from "./refill";

describe("refillSetting", () => {
	test("off when either half is missing", () => {
		expect(refillSetting(null)).toBeNull();
		expect(
			refillSetting({ belowUsd: null, packUsd: null, lastAt: null }),
		).toBeNull();
	});

	test("on with both", () => {
		expect(refillSetting({ belowUsd: 5, packUsd: 250, lastAt: null })).toEqual({
			belowUsd: 5,
			packUsd: 250,
		});
	});
});

describe("withRefillPack", () => {
	test("a smaller pack pulls the threshold down to it", () => {
		expect(withRefillPack({ belowUsd: 50, packUsd: 100 }, 25)).toEqual({
			belowUsd: 25,
			packUsd: 25,
		});
	});

	test("a bigger pack keeps the threshold", () => {
		expect(withRefillPack({ belowUsd: 5, packUsd: 25 }, 500)).toEqual({
			belowUsd: 5,
			packUsd: 500,
		});
	});
});

describe("parseRefillBelow", () => {
	test("whole dollars from 1 to 1000", () => {
		expect(parseRefillBelow("5")).toBe(5);
		expect(parseRefillBelow("$20")).toBe(20);
		expect(parseRefillBelow("0")).toBeNull();
		expect(parseRefillBelow("2.5")).toBeNull();
		expect(parseRefillBelow("1001")).toBeNull();
	});
});

describe("refillBelowError", () => {
	test("the threshold can't pass the pack", () => {
		expect(refillBelowError(30, 25)).toContain("$25");
		expect(refillBelowError(25, 25)).toBeNull();
		expect(refillBelowError(null, 25)).not.toBeNull();
	});
});

describe("refillSummary", () => {
	test("says what happens, or what is missing", () => {
		expect(refillSummary(null, false)).toContain("Add credits once");
		expect(refillSummary(null, true)).toContain("Off");
		expect(refillSummary({ belowUsd: 5, packUsd: 250 }, true)).toBe(
			"Buys $250 when the balance drops under $5. Checked every 2 minutes.",
		);
	});
});
