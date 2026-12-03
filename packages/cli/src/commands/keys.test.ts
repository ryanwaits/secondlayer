import { describe, expect, test } from "bun:test";
import { createKeyBody } from "./keys.ts";

describe("createKeyBody", () => {
	test("no flags sends an empty body, so the API defaults to an admin key", () => {
		expect(createKeyBody({})).toEqual({});
	});

	test("--scope and --cap become scope and cents", () => {
		expect(
			createKeyBody({ name: "agent", scope: "read-only", cap: "25" }),
		).toEqual({ name: "agent", scope: "read-only", monthlyCapCents: 2500 });
	});

	test("--cap accepts a leading dollar sign and cents", () => {
		expect(createKeyBody({ cap: "$1.50" }).monthlyCapCents).toBe(150);
	});

	test("an unknown scope is refused", () => {
		expect(() => createKeyBody({ scope: "owner" })).toThrow(/--scope/);
	});

	test("a cap below one cent is refused", () => {
		expect(() => createKeyBody({ cap: "0" })).toThrow(/--cap/);
		expect(() => createKeyBody({ cap: "lots" })).toThrow(/--cap/);
	});
});
