import { describe, expect, test } from "bun:test";
import { liveStoredKey } from "./code/docs-key-store";
import {
	groupWrites,
	parseInspectRef,
	sentAsAnother,
	shortPrincipal,
} from "./state-inspect";

const VAULT = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM.amm-vault-v2-01";

describe("parseInspectRef", () => {
	test("reads digits as a block height", () => {
		expect(parseInspectRef(" 1508068 ")).toEqual({
			kind: "height",
			height: 1508068,
		});
	});

	test("reads 64 hex as a transaction id, with or without 0x", () => {
		const hex = "E8".repeat(32);
		expect(parseInspectRef(hex)).toEqual({
			kind: "tx",
			txId: `0x${"e8".repeat(32)}`,
		});
		expect(parseInspectRef(`0x${hex}`)?.kind).toBe("tx");
	});

	test("refuses anything else", () => {
		expect(parseInspectRef("0x1234")).toBeNull();
		expect(parseInspectRef("block")).toBeNull();
	});
});

describe("groupWrites", () => {
	test("groups proven writes by contract, store and name in block order", () => {
		const write = (ordinal: number, key: string) => ({
			ordinal,
			tx_index: 0,
			key,
			value_hex: "00",
		});
		expect(
			groupWrites([
				write(0, `vm-account::${VAULT}::19`),
				write(1, `vm::${VAULT}::0::reserve::0616`),
				write(2, `vm::${VAULT}::0::reserve::0617`),
				write(
					3,
					"vm::SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::2::sbtc-token::{}",
				),
				write(4, "_stx-data::ustx_liquid_supply"),
			]),
		).toEqual([
			{ owner: VAULT, kind: "account", name: null, count: 1 },
			{ owner: VAULT, kind: "map", name: "reserve", count: 2 },
			{
				owner: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
				kind: "token balance",
				name: "sbtc-token",
				count: 1,
			},
			{
				owner: "STX",
				kind: "chain total",
				name: "ustx_liquid_supply",
				count: 1,
			},
		]);
	});
});

describe("sentAsAnother", () => {
	test("flags a nested call made as a contract that is not its caller", () => {
		expect(sentAsAnother({ sender: VAULT, caller: "SP2.fake-token" })).toBe(
			true,
		);
		expect(sentAsAnother({ sender: VAULT, caller: VAULT })).toBe(false);
		expect(sentAsAnother({ sender: null, caller: VAULT })).toBe(false);
		expect(
			sentAsAnother({
				sender: "SP2VCNXGRZCBTP8E9MQ6DJPFVXRBPWBN63FE06A1M",
				caller: VAULT,
			}),
		).toBe(false);
	});
});

describe("shortPrincipal", () => {
	test("keeps the contract name and shortens the address", () => {
		expect(shortPrincipal(VAULT)).toBe("SP102…T0AM.amm-vault-v2-01");
	});
});

describe("liveStoredKey", () => {
	const now = Date.parse("2026-12-03T12:00:00Z");
	test("returns the stored docs key while it is live", () => {
		const raw = JSON.stringify({
			key: "sk-sl_docs",
			expiresAt: "2026-12-03T13:00:00Z",
		});
		expect(liveStoredKey(raw, now)).toBe("sk-sl_docs");
	});

	test("returns null for an expired, missing or unreadable key", () => {
		const expired = JSON.stringify({
			key: "sk-sl_docs",
			expiresAt: "2026-12-03T11:00:00Z",
		});
		expect(liveStoredKey(expired, now)).toBeNull();
		expect(liveStoredKey(null, now)).toBeNull();
		expect(liveStoredKey("{", now)).toBeNull();
	});
});
