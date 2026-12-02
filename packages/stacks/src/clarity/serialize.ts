import { c32addressDecode } from "../utils/c32.ts";
import {
	asciiToBytes,
	bigIntToBytes,
	bytesToHex,
	concatBytes,
	hexToBytes,
	intToHex,
	isAscii,
	toTwos,
	utf8ToBytes,
	writeUInt32BE,
} from "../utils/encoding.ts";
import {
	type ClarityType,
	type ClarityValue,
	ClarityWireType,
} from "./types.ts";

const CLARITY_INT_SIZE = 128n;
const CLARITY_INT_BYTE_SIZE = 16;
const MAX_U128 = (1n << 128n) - 1n;
const MAX_I128 = (1n << 127n) - 1n;
const MIN_I128 = -(1n << 127n);
/** Largest string a Clarity value can hold (MAX_VALUE_SIZE). */
export const MAX_STRING_BYTES = 1_048_576;

function typeIdByte(type: ClarityType): number {
	return ClarityWireType[type];
}

function withTypeId(type: ClarityType, bytes: Uint8Array): Uint8Array {
	return concatBytes(new Uint8Array([typeIdByte(type)]), bytes);
}

function serializeAddress(c32Address: string): Uint8Array {
	const [version, hash160] = c32addressDecode(c32Address);
	return concatBytes(new Uint8Array([version]), hexToBytes(hash160));
}

function serializeLPString(str: string, prefixBytes = 1): Uint8Array {
	const content = utf8ToBytes(str);
	const lengthPrefix = hexToBytes(intToHex(content.byteLength, prefixBytes));
	return concatBytes(lengthPrefix, content);
}

export function serializeCVBytes(value: ClarityValue): Uint8Array {
	switch (value.type) {
		case "true":
		case "false":
			return new Uint8Array([typeIdByte(value.type)]);

		case "int": {
			const n = BigInt(value.value);
			if (n > MAX_I128 || n < MIN_I128)
				throw new RangeError(`Int is outside i128: ${n}`);
			const bytes = bigIntToBytes(
				toTwos(n, CLARITY_INT_SIZE),
				CLARITY_INT_BYTE_SIZE,
			);
			return withTypeId(value.type, bytes);
		}

		case "uint": {
			const n = BigInt(value.value);
			if (n < 0n || n > MAX_U128)
				throw new RangeError(`UInt is outside u128: ${n}`);
			const bytes = bigIntToBytes(n, CLARITY_INT_BYTE_SIZE);
			return withTypeId(value.type, bytes);
		}

		case "buffer": {
			const bufBytes = hexToBytes(value.value);
			return withTypeId(
				value.type,
				concatBytes(writeUInt32BE(bufBytes.length), bufBytes),
			);
		}

		case "none":
			return new Uint8Array([typeIdByte(value.type)]);

		case "some":
			return withTypeId(value.type, serializeCVBytes(value.value));

		case "ok":
		case "err":
			return withTypeId(value.type, serializeCVBytes(value.value));

		case "address":
			return withTypeId(value.type, serializeAddress(value.value));

		case "contract": {
			const parts = value.value.split(".");
			const [addr, name] = parts;
			if (parts.length !== 2 || !addr || !name)
				throw new Error(`Invalid contract principal: ${value.value}`);
			return withTypeId(
				value.type,
				concatBytes(serializeAddress(addr), serializeLPString(name)),
			);
		}

		case "list": {
			const parts: Uint8Array[] = [writeUInt32BE(value.value.length)];
			for (const item of value.value) {
				parts.push(serializeCVBytes(item));
			}
			return withTypeId(value.type, concatBytes(...parts));
		}

		case "tuple": {
			// Clarity orders tuple fields as a BTreeMap over the raw name bytes.
			// Code-unit comparison equals byte order for the ASCII name grammar;
			// localeCompare does not, and would change the SIP-018 hash.
			const keys = Object.keys(value.value).sort((a, b) =>
				a < b ? -1 : a > b ? 1 : 0,
			);
			const parts: Uint8Array[] = [writeUInt32BE(keys.length)];
			for (const key of keys) {
				parts.push(serializeLPString(key));
				// biome-ignore lint/style/noNonNullAssertion: value is non-null after preceding check or by construction; TS narrowing limitation
				parts.push(serializeCVBytes(value.value[key]!));
			}
			return withTypeId(value.type, concatBytes(...parts));
		}

		case "ascii": {
			if (!isAscii(value.value))
				throw new Error("string-ascii holds only ASCII characters");
			const strBytes = asciiToBytes(value.value);
			return withTypeId(
				value.type,
				concatBytes(writeUInt32BE(strBytes.length), strBytes),
			);
		}

		case "utf8": {
			const strBytes = utf8ToBytes(value.value);
			return withTypeId(
				value.type,
				concatBytes(writeUInt32BE(strBytes.length), strBytes),
			);
		}

		default:
			throw new Error("Cannot serialize unknown clarity type");
	}
}

export function serializeCV(value: ClarityValue): string {
	return bytesToHex(serializeCVBytes(value));
}
