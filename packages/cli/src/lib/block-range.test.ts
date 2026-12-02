import { describe, expect, test } from "bun:test";
import { parseBlockRange } from "./block-range.ts";

describe("parseBlockRange", () => {
	test("leaves absent bounds open", () => {
		expect(parseBlockRange({})).toEqual({
			fromBlock: undefined,
			toBlock: undefined,
		});
	});

	test("parses both bounds", () => {
		expect(parseBlockRange({ fromBlock: "10", toBlock: "20" })).toEqual({
			fromBlock: 10,
			toBlock: 20,
		});
	});

	test("rejects a negative or non-integer height naming the flag", () => {
		expect(() => parseBlockRange({ fromBlock: "-1" })).toThrow(
			'--from-block must be a non-negative integer, got "-1"',
		);
		expect(() => parseBlockRange({ toBlock: "1.5" })).toThrow("--to-block");
	});

	test("rejects an inverted range", () => {
		expect(() => parseBlockRange({ fromBlock: "100", toBlock: "50" })).toThrow(
			"--to-block must be >= --from-block",
		);
	});
});
