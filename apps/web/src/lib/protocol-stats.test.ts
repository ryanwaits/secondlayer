import { describe, expect, test } from "bun:test";
import { parseRune } from "./protocol-stats";

const rune = (divisibility: unknown) => ({
	id: "840000:3",
	spaced_name: "UNCOMMON•GOODS",
	symbol: "⧉",
	mints: "100",
	supply: "1000",
	divisibility,
});

describe("parseRune divisibility", () => {
	test("accepts integers from 0 to 38", () => {
		for (const divisibility of [0, 8, 38]) {
			expect(parseRune(rune(divisibility))?.divisibility).toBe(divisibility);
		}
	});

	test("rejects fractional, negative, oversized, and non-numeric values", () => {
		for (const divisibility of [1.5, -1, 39, Number.NaN, "8", null]) {
			expect(parseRune(rune(divisibility))).toBeNull();
		}
	});
});
