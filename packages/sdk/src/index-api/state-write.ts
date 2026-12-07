import { principalsInTokenOwner } from "@secondlayer/shared/state-write-principals";
import { type ClarityValue, deserializeCV } from "@secondlayer/stacks/clarity";
import { hexToBytes } from "@secondlayer/stacks/utils";

/** A state write decoded by its key kind. Keys this decoder does not know,
 *  chain bookkeeping, and malformed rows come back as `other`. */
export type DecodedStateWrite =
	| {
			kind: "map";
			contractId: string;
			name: string;
			key: ClarityValue;
			/** The entry's value; null when the write deleted it. */
			value: ClarityValue | null;
			deleted: boolean;
	  }
	| { kind: "var"; contractId: string; name: string; value: ClarityValue }
	| {
			kind: "ft-balance";
			contractId: string;
			token: string;
			owner: string;
			amount: bigint;
	  }
	| { kind: "ft-supply"; contractId: string; token: string; amount: bigint }
	| {
			kind: "nft-owner";
			contractId: string;
			asset: string;
			id: ClarityValue;
			/** Null when the write burned the asset. */
			owner: string | null;
	  }
	| { kind: "nonce"; principal: string; nonce: bigint }
	| {
			kind: "stx-balance";
			principal: string;
			unlocked: bigint;
			locked: bigint;
			unlockHeight: bigint;
			/** The PoX version that locked the STX; null when nothing is locked. */
			poxVersion: number | null;
	  }
	| { kind: "other"; key: string };

/** The fields `decodeStateWrite` reads from a state write row. */
export type StateWriteInput = { key: string; value_hex: string };

const SEPARATOR = "::";
const NONE_HEX = "09";
const DECIMAL = /^\d+$/;
const HEX = /^(?:[0-9a-f]{2})*$/i;
const LEGACY_BALANCE_HEX_LENGTH = 80;
const VERSIONED_BALANCE_HEX_LENGTH = 82;
const FIRST_VERSIONED_POX = 2;

/**
 * Decode one state write from its key kind. `value_hex` is hex of ASCII
 * text; that text is Clarity value hex for maps, variables and NFT owners,
 * a decimal integer for token balances, supplies and nonces, and the node's
 * balance encoding for STX balances. Never throws.
 */
export function decodeStateWrite(row: StateWriteInput): DecodedStateWrite {
	try {
		const text = asciiText(row.value_hex);
		return (
			(text === null ? null : decodeKnown(row.key, text)) ?? {
				kind: "other",
				key: row.key,
			}
		);
	} catch {
		return { kind: "other", key: row.key };
	}
}

function decodeKnown(key: string, text: string): DecodedStateWrite | null {
	const parts = key.split(SEPARATOR);
	if (parts[0] === "vm-account" && parts.length === 3) {
		return decodeAccount(parts[1] as string, parts[2] as string, text);
	}
	if (parts[0] !== "vm" || parts.length < 4) return null;
	const [, contractId, storeType, name] = parts as [
		string,
		string,
		string,
		string,
	];
	const subject = parts.slice(4).join(SEPARATOR);
	if (contractId === "" || name === "") return null;
	switch (storeType) {
		case "0":
			return subject === ""
				? null
				: decodeMapEntry(contractId, name, subject, text);
		case "1":
			return subject === ""
				? { kind: "var", contractId, name, value: deserializeCV(text) }
				: null;
		case "2":
			return subject === ""
				? null
				: decodeFtBalance(contractId, name, subject, text);
		case "3":
			return subject === "" && DECIMAL.test(text)
				? { kind: "ft-supply", contractId, token: name, amount: BigInt(text) }
				: null;
		case "4":
			return subject === ""
				? null
				: decodeNftOwner(contractId, name, subject, text);
		default:
			return null;
	}
}

function decodeMapEntry(
	contractId: string,
	name: string,
	keyHex: string,
	text: string,
): DecodedStateWrite | null {
	const key = deserializeCV(keyHex);
	if (text === NONE_HEX) {
		return { kind: "map", contractId, name, key, value: null, deleted: true };
	}
	const stored = deserializeCV(text);
	if (stored.type !== "some") return null;
	return {
		kind: "map",
		contractId,
		name,
		key,
		value: stored.value,
		deleted: false,
	};
}

function decodeFtBalance(
	contractId: string,
	token: string,
	ownerJson: string,
	text: string,
): DecodedStateWrite | null {
	const owner = principalsInTokenOwner(ownerJson)?.[0];
	if (owner === undefined || !DECIMAL.test(text)) return null;
	return { kind: "ft-balance", contractId, token, owner, amount: BigInt(text) };
}

function decodeNftOwner(
	contractId: string,
	asset: string,
	idHex: string,
	text: string,
): DecodedStateWrite | null {
	const id = deserializeCV(idHex);
	const stored = deserializeCV(text);
	if (stored.type === "none") {
		return { kind: "nft-owner", contractId, asset, id, owner: null };
	}
	if (
		stored.type !== "some" ||
		(stored.value.type !== "address" && stored.value.type !== "contract")
	) {
		return null;
	}
	return {
		kind: "nft-owner",
		contractId,
		asset,
		id,
		owner: stored.value.value,
	};
}

function decodeAccount(
	principal: string,
	storeType: string,
	text: string,
): DecodedStateWrite | null {
	if (principal === "") return null;
	if (storeType === "18") {
		return DECIMAL.test(text)
			? { kind: "nonce", principal, nonce: BigInt(text) }
			: null;
	}
	if (storeType !== "19" || !HEX.test(text)) return null;
	let version: number | null = null;
	let fields = text;
	if (text.length === VERSIONED_BALANCE_HEX_LENGTH) {
		version = Number.parseInt(text.slice(0, 2), 16);
		fields = text.slice(2);
	} else if (text.length !== LEGACY_BALANCE_HEX_LENGTH) {
		return null;
	}
	const unlocked = BigInt(`0x${fields.slice(0, 32)}`);
	const locked = BigInt(`0x${fields.slice(32, 64)}`);
	const unlockHeight = BigInt(`0x${fields.slice(64, 80)}`);
	return {
		kind: "stx-balance",
		principal,
		unlocked,
		locked,
		unlockHeight,
		poxVersion:
			locked === 0n
				? null
				: version === null
					? 1
					: version + FIRST_VERSIONED_POX,
	};
}

function asciiText(valueHex: string): string | null {
	const hex = valueHex.startsWith("0x") ? valueHex.slice(2) : valueHex;
	if (!HEX.test(hex)) return null;
	const bytes = hexToBytes(hex);
	if (bytes.some((byte) => byte > 0x7f)) return null;
	return String.fromCharCode(...bytes);
}
