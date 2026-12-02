import { describe, expect, it } from "bun:test";
import { contractIdSchema, runeIdSchema } from "./ids.ts";

describe("contractIdSchema", () => {
	it("accepts valid Stacks contract ids", () => {
		for (const valid of [
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.arkadiko-token",
			"SP000000000000000000002Q6VF78.pox-4",
			"SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
			"ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM.my_contract_v1",
			"SN2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.test-1",
		]) {
			expect(contractIdSchema.safeParse(valid).success, valid).toBe(true);
		}
	});

	it("rejects traversal, delimiters, whitespace, and malformed ids", () => {
		for (const invalid of [
			"",
			".",
			"..",
			"a/b",
			"a\\b",
			"a?x=1",
			"a#frag",
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.foo/bar",
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.foo?x=1",
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR.foo bar",
			"SP2C2YFP12AJZB4MABJBAJ55XECVS7E4PMMZ89YZR...",
		]) {
			expect(contractIdSchema.safeParse(invalid).success, invalid).toBe(false);
		}
	});
});

describe("runeIdSchema", () => {
	it("accepts valid Bitcoin Rune ids and names", () => {
		for (const valid of [
			"DOG•GO•TO•THE•MOON",
			"840000:3",
			"1:0",
			"UNCOMMON•GOODS",
			"dog.go.to.the.moon",
			"doggotothemoon",
			"A",
		]) {
			expect(runeIdSchema.safeParse(valid).success, valid).toBe(true);
		}
	});

	it("rejects traversal, delimiters, and whitespace", () => {
		for (const invalid of [
			"",
			".",
			"..",
			"a/b",
			"a\\b",
			"a?x=1",
			"a#frag",
			"DOG GO",
			"840000:3/extra",
			"DOG..MOON",
			".DOG",
			"DOG.",
		]) {
			expect(runeIdSchema.safeParse(invalid).success, invalid).toBe(false);
		}
	});
});
