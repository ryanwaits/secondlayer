import { describe, expect, test } from "bun:test";
import { Cl, serializeCV } from "@secondlayer/stacks/clarity";
import { principalsInStateWriteKey } from "./state-write-principals.ts";

const ALEX = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const SBTC = "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token";
const STAKER = "SP182A5TQC0E1BNPKKXQW5Y17ACJC0PNM007AKY4Q";

describe("principalsInStateWriteKey", () => {
	test("a map entry keyed by a contract principal names that contract", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0b746f6b656e2d776b696b69`,
			),
		).toEqual({
			contractId: `${ALEX}.amm-vault-v2-01`,
			principals: [`${ALEX}.token-wkiki`],
		});
	});

	test("a token balance owned by a contract names the owning contract", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.token-alex::2::alex::{"Contract":{"issuer":[22,[64,45,162,192,121,229,211,29,88,185,207,199,40,109,27,30,178,247,131,78]],"name":"amm-vault-v2-01"}}`,
			),
		).toEqual({
			contractId: `${ALEX}.token-alex`,
			principals: [`${ALEX}.amm-vault-v2-01`],
		});
	});

	test("a token balance owned by a standard address names that address", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${SBTC}::2::sbtc-token::{"Standard":[22,[80,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}`,
			),
		).toEqual({ contractId: SBTC, principals: [STAKER] });
	});

	test("a tuple key yields every principal inside it once", () => {
		const keyHex = serializeCV(
			Cl.tuple({
				staker: Cl.principal(STAKER),
				token: Cl.principal(SBTC),
				history: Cl.list([Cl.some(Cl.principal(STAKER)), Cl.uint(1)]),
			}),
		);
		const result = principalsInStateWriteKey(
			`vm::${ALEX}.vault::0::stakers::${keyHex}`,
		);
		expect(result?.contractId).toBe(`${ALEX}.vault`);
		expect(result?.principals.sort()).toEqual([STAKER, SBTC].sort());
	});

	test("a key that does not deserialize yields nothing", () => {
		expect(
			principalsInStateWriteKey(`vm::${ALEX}.vault::0::stakers::ffzz`),
		).toBeNull();
	});

	test("a map key with no principal yields nothing", () => {
		expect(
			principalsInStateWriteKey(
				`vm::${ALEX}.vault::0::requests::0100000000000000000000000000003865`,
			),
		).toBeNull();
	});

	test("data vars, supplies, NFTs and STX accounts are not indexed", () => {
		for (const key of [
			`vm::${ALEX}.vault::1::token-uri`,
			`vm::${ALEX}.token-alex::3::alex`,
			`vm::${ALEX}.nft::4::item::0100000000000000000000000000000001`,
			`vm-account::${STAKER}::19`,
			"_stx-data::something",
		]) {
			expect(principalsInStateWriteKey(key)).toBeNull();
		}
	});

	test("a malformed token owner yields nothing", () => {
		for (const owner of [
			"not json",
			'{"Standard":[22,[1,2,3]]}',
			'{"Standard":[22,[300,37,23,87,96,28,21,214,211,159,111,194,248,39,83,36,192,90,180,0]]}',
			'{"Other":1}',
		]) {
			expect(
				principalsInStateWriteKey(`vm::${SBTC}::2::sbtc-token::${owner}`),
			).toBeNull();
		}
	});
});
