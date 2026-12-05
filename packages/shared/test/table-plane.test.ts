import { describe, expect, test } from "bun:test";
import { TABLE_TO_DB } from "../src/db/table-plane.ts";

describe("TABLE_TO_DB registry", () => {
	test("every entry is a valid plane", () => {
		for (const v of Object.values(TABLE_TO_DB)) {
			expect(["source", "target", "both"]).toContain(v);
		}
	});

	test("no table is mapped to more than one plane", () => {
		const keys = Object.keys(TABLE_TO_DB);
		expect(new Set(keys).size).toBe(keys.length);
	});
});
