import { type ClarityValue, deserializeCV } from "@secondlayer/stacks/clarity";
import { c32address } from "@secondlayer/stacks/utils";

export type StateWritePrincipals = {
	contractId: string;
	principals: string[];
};

const KEY_SEPARATOR = "::";
const MAP_ENTRY_KIND = "0";
const FUNGIBLE_BALANCE_KIND = "2";

export function principalsInStateWriteKey(
	key: string,
): StateWritePrincipals | null {
	const parts = key.split(KEY_SEPARATOR);
	if (parts.length < 5 || parts[0] !== "vm") return null;
	const [, contractId, kind] = parts as [string, string, string];
	const subject = parts.slice(4).join(KEY_SEPARATOR);
	if (contractId === "" || subject === "") return null;

	const principals =
		kind === MAP_ENTRY_KIND
			? principalsInMapKey(subject)
			: kind === FUNGIBLE_BALANCE_KIND
				? principalsInTokenOwner(subject)
				: null;
	if (principals === null || principals.length === 0) return null;
	return { contractId, principals };
}

function principalsInMapKey(hex: string): string[] | null {
	let value: ClarityValue;
	try {
		value = deserializeCV(hex);
	} catch {
		return null;
	}
	const found = new Set<string>();
	collectPrincipals(value, found);
	return [...found];
}

function collectPrincipals(value: ClarityValue, found: Set<string>): void {
	switch (value.type) {
		case "address":
		case "contract":
			found.add(value.value);
			return;
		case "some":
		case "ok":
		case "err":
			collectPrincipals(value.value, found);
			return;
		case "list":
			for (const item of value.value) collectPrincipals(item, found);
			return;
		case "tuple":
			for (const item of Object.values(value.value)) {
				collectPrincipals(item, found);
			}
			return;
		default:
			return;
	}
}

type OwnerAddress = [number, number[]];
type TokenOwner =
	| { Standard: OwnerAddress }
	| { Contract: { issuer: OwnerAddress; name: string } };

function principalsInTokenOwner(json: string): string[] | null {
	let owner: TokenOwner;
	try {
		owner = JSON.parse(json) as TokenOwner;
	} catch {
		return null;
	}
	try {
		if (owner && "Standard" in owner) {
			return [ownerAddress(owner.Standard)];
		}
		if (
			owner &&
			"Contract" in owner &&
			typeof owner.Contract.name === "string"
		) {
			return [`${ownerAddress(owner.Contract.issuer)}.${owner.Contract.name}`];
		}
	} catch {
		return null;
	}
	return null;
}

function ownerAddress([version, hash]: OwnerAddress): string {
	if (
		!Number.isInteger(version) ||
		!Array.isArray(hash) ||
		hash.length !== 20 ||
		!hash.every((byte) => Number.isInteger(byte) && byte >= 0 && byte <= 255)
	) {
		throw new Error("token owner is not a version byte and 20-byte hash");
	}
	return c32address(version, Buffer.from(hash).toString("hex"));
}
