import { describe, expect, test } from "bun:test";
import { decodeStateWrite } from "../index-api/state-write.ts";
import writes from "./fixtures/state-writes.json";

const ascii = (text: string) => Buffer.from(text, "ascii").toString("hex");

describe("decodeStateWrite on mainnet state writes", () => {
	test("a map entry write decodes its key and the value inside (some …)", () => {
		expect(decodeStateWrite(writes.map_set)).toEqual({
			kind: "map",
			contractId: "SP4SZE494VC2YC5JYG7AYFQ44F5Q4PYV7DVMDPBG.native-pool-v2",
			name: "delegating",
			key: {
				type: "tuple",
				value: {
					sm: {
						type: "contract",
						value:
							"SP4SZE494VC2YC5JYG7AYFQ44F5Q4PYV7DVMDPBG.native-pool-signer-manager-v2",
					},
					staker: {
						type: "address",
						value: "SP1NMGN5BGN6AWZTAQR8G9W9547V0FVHZPTH2FJGJ",
					},
				},
			},
			value: { type: "true" },
			deleted: false,
		});
	});

	test("a map entry stored as none is a delete with a null value", () => {
		const decoded = decodeStateWrite(writes.map_delete);
		expect(decoded).toMatchObject({
			kind: "map",
			contractId: "SP000000000000000000002Q6VF78.pox-5",
			name: "staker-signer-cycle-memberships",
			value: null,
			deleted: true,
		});
		expect(decoded.kind === "map" && decoded.key.type).toBe("tuple");
	});

	test("a data var write decodes the stored Clarity value", () => {
		expect(decodeStateWrite(writes.var)).toEqual({
			kind: "var",
			contractId: "SP000000000000000000002Q6VF78.pox-5",
			name: "signer-manager-call-active",
			value: { type: "true" },
		});
	});

	test("a token balance names a standard owner and reads a decimal amount", () => {
		expect(decodeStateWrite(writes.ft_balance_standard)).toEqual({
			kind: "ft-balance",
			contractId: "SP120SBRBQJ00MCWS7TM5R8WJNTTKD5K0HFRC2CNE.usdcx",
			token: "usdcx-token",
			owner: "SPZ09C10S5TKP22VZ8H42M41QBWN3S236XD8Y6A7",
			amount: 39785486289n,
		});
	});

	test("a token balance names a contract owner", () => {
		expect(decodeStateWrite(writes.ft_balance_contract)).toEqual({
			kind: "ft-balance",
			contractId: "SP120SBRBQJ00MCWS7TM5R8WJNTTKD5K0HFRC2CNE.usdcx",
			token: "usdcx-token",
			owner: "SP2NK9P261ZN3ZG2M1DS68PCJCRDFZVFMPYA6ZEST.clmm-pool-v1",
			amount: 51595520621n,
		});
	});

	test("a token supply write reads a decimal amount", () => {
		expect(decodeStateWrite(writes.ft_supply)).toEqual({
			kind: "ft-supply",
			contractId: "SP21EK0KSQG7HEHBGCVRJGPGFMV8SCA2B85X01DK2.blocksurvey-token",
			token: "blocksurvey",
			amount: 399518126n,
		});
	});

	test("an NFT owner write names the owner and decodes the asset id", () => {
		expect(decodeStateWrite(writes.nft_owner)).toEqual({
			kind: "nft-owner",
			contractId:
				"SM1FKXGNZJWSTWDWXQZJNF7B5TV5ZB235JTCXYXKD.dlmm-pool-sbtc-usdcx-v-1-bps-10",
			asset: "pool-token-id",
			id: {
				type: "tuple",
				value: {
					owner: {
						type: "address",
						value: "SPW2CZXHMRMEG52KY06A00KRNXC5J19EB4MJYG56",
					},
					"token-id": { type: "uint", value: 151n },
				},
			},
			owner: "SPW2CZXHMRMEG52KY06A00KRNXC5J19EB4MJYG56",
		});
	});

	test("an NFT burn has a null owner", () => {
		expect(decodeStateWrite(writes.nft_burn)).toMatchObject({
			kind: "nft-owner",
			asset: "pool-token-id",
			owner: null,
		});
	});

	test("an account nonce reads a decimal integer", () => {
		expect(decodeStateWrite(writes.nonce)).toEqual({
			kind: "nonce",
			principal: "SP3SBQ9PZEMBNBAWTR7FRPE3XK0EFW9JWVX4G80S2",
			nonce: 3746890n,
		});
	});

	test("a 40-byte STX balance with nothing locked has no PoX version", () => {
		expect(decodeStateWrite(writes.stx_balance_legacy)).toEqual({
			kind: "stx-balance",
			principal: "SP3SBQ9PZEMBNBAWTR7FRPE3XK0EFW9JWVX4G80S2",
			unlocked: 201266232n,
			locked: 0n,
			unlockHeight: 0n,
			poxVersion: null,
		});
	});

	test("a 41-byte STX balance reads its version byte as the locking PoX version", () => {
		expect(decodeStateWrite(writes.stx_balance_versioned)).toEqual({
			kind: "stx-balance",
			principal: "SP1NMGN5BGN6AWZTAQR8G9W9547V0FVHZPTH2FJGJ",
			unlocked: 10302981n,
			locked: 7198541451n,
			unlockHeight: 1163750n,
			poxVersion: 5,
		});
	});

	test("chain bookkeeping keys are other", () => {
		expect(decodeStateWrite(writes.chain_bookkeeping)).toEqual({
			kind: "other",
			key: "_stx-data::clarity_storage::block_time",
		});
	});
});

describe("decodeStateWrite on malformed rows", () => {
	test("a locked 40-byte STX balance is PoX version 1", () => {
		const fields = `${"0".repeat(31)}1${"0".repeat(31)}2${"0".repeat(15)}3`;
		expect(
			decodeStateWrite({
				key: "vm-account::SP1::19",
				value_hex: ascii(fields),
			}),
		).toMatchObject({ locked: 2n, unlockHeight: 3n, poxVersion: 1 });
	});

	test.each([
		["an unknown store type", "vm::SP1.c::9::x", ascii("03")],
		["an unknown account field", "vm-account::SP1::20", ascii("1")],
		["a non-decimal token supply", "vm::SP1.c::3::t", ascii("0a")],
		["a non-decimal nonce", "vm-account::SP1::18", ascii("ff")],
		["an STX balance of the wrong length", "vm-account::SP1::19", ascii("00")],
		["a map value that is not (some …)", writes.map_set.key, ascii("03")],
		["an unparsable map key", "vm::SP1.c::0::m::zz", ascii("09")],
		["an unparsable token owner", "vm::SP1.c::2::t::{", ascii("1")],
		[
			"an NFT owner that is not a principal",
			writes.nft_owner.key,
			ascii("0a03"),
		],
		["a value that is not hex", writes.var.key, "zz"],
		["a value that is not ASCII", writes.var.key, "ff"],
		["a data var key with a subject", "vm::SP1.c::1::v::x", ascii("03")],
	])("%s is other, never a throw", (_case, key, value_hex) => {
		expect(decodeStateWrite({ key, value_hex })).toEqual({
			kind: "other",
			key,
		});
	});
});
