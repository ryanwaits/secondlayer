import { describe, expect, test } from "bun:test";
import { serializeCVBytes } from "../../clarity/serialize.ts";
import { SerializationError } from "../../errors/transaction.ts";
import { deserializePostConditionWire } from "../../transactions/wire/deserialize.ts";
import { c32address, c32addressDecode } from "../c32.ts";
import {
	bigIntToBytes,
	bytesToAscii,
	intToBigInt,
	intToBytes,
	intToHex,
} from "../encoding.ts";
import { formatUnits, parseUnits } from "../units.ts";

describe("byte-width encoding", () => {
	test("bigIntToBytes rejects values that overflow or are negative", () => {
		expect(() => bigIntToBytes(1n << 64n, 8)).toThrow(RangeError);
		expect(() => bigIntToBytes(-1n, 8)).toThrow(RangeError);
		expect(bigIntToBytes((1n << 64n) - 1n, 8)).toHaveLength(8);
	});

	test("intToBytes and intToHex reject an overflowing u64 and a u8", () => {
		expect(() => intToBytes(1n << 64n, 8)).toThrow(RangeError);
		expect(() => intToHex(256, 1)).toThrow(RangeError);
		expect(intToHex(255, 1)).toBe("ff");
	});

	test("intToBigInt rejects unsafe numbers of either sign", () => {
		expect(() => intToBigInt(Number.MAX_SAFE_INTEGER + 2)).toThrow(RangeError);
		expect(() => intToBigInt(-(Number.MAX_SAFE_INTEGER + 2))).toThrow(
			RangeError,
		);
	});
});

describe("bytesToAscii", () => {
	test("decodes a buffer far larger than the argument-count limit", () => {
		const bytes = new Uint8Array(1_000_000).fill(0x61);
		const text = bytesToAscii(bytes);
		expect(text).toHaveLength(1_000_000);
		expect(text.startsWith("aaa")).toBe(true);
	});
});

describe("c32addressDecode", () => {
	test("rejects a checksum-valid address whose hash is not 20 bytes", () => {
		const valid = c32address(22, "a46ff88886c2ef9762d970b4d2c63678835bd39d");
		expect(c32addressDecode(valid)[1]).toHaveLength(40);
		expect(() => c32addressDecode("SPANEYCVPNEEXH0")).toThrow("20 bytes");
		expect(() =>
			c32addressDecode("SP54DZW8H1P2XYBP5PBGPK9CCDKRGDDX77DAQF8MG524"),
		).toThrow("20 bytes");
	});
});

describe("contract principal serialization", () => {
	test("rejects a principal with extra dots", () => {
		const bad = {
			type: "contract" as const,
			value: "SP2J6ZY48GV1EZ5V2V5RB9MP66SW86PYKKNRV9EJ7.a.b",
		};
		expect(() => serializeCVBytes(bad)).toThrow("Invalid contract principal");
	});
});

describe("post-condition principal", () => {
	test("an unknown principal type throws instead of becoming origin", () => {
		expect(() =>
			deserializePostConditionWire("00090300000000000000ff"),
		).toThrow(SerializationError);
	});
});

describe("units", () => {
	test("reject fractional and negative decimals", () => {
		expect(() => formatUnits(1n, 1.5)).toThrow(RangeError);
		expect(() => formatUnits(1n, -1)).toThrow(RangeError);
		expect(() => parseUnits("1", Number.NaN)).toThrow(RangeError);
		expect(() => parseUnits("1", -2)).toThrow(RangeError);
		expect(formatUnits(1500000n, 6)).toBe("1.5");
	});
});
