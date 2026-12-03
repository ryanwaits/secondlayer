export type InspectRef =
	| { kind: "height"; height: number }
	| { kind: "tx"; txId: string };

export function parseInspectRef(raw: string): InspectRef | null {
	const value = raw.trim();
	if (/^\d+$/.test(value)) {
		const height = Number(value);
		return Number.isSafeInteger(height) ? { kind: "height", height } : null;
	}
	const hex = value.replace(/^0x/i, "").toLowerCase();
	return /^[0-9a-f]{64}$/.test(hex) ? { kind: "tx", txId: `0x${hex}` } : null;
}

export type ProvenWrite = {
	ordinal: number;
	tx_index: number | null;
	key: string;
	value_hex: string;
};

export type WriteGroup = {
	owner: string;
	kind: string;
	name: string | null;
	count: number;
};

const CONTRACT_STORE: Record<string, string> = {
	"0": "map",
	"1": "data var",
	"2": "token balance",
	"4": "NFT owner",
};

export function describeWriteKey(key: string): Omit<WriteGroup, "count"> {
	const [prefix = "", owner = "", store = "", name = ""] = key.split("::");
	if (prefix === "vm")
		return {
			owner,
			kind: CONTRACT_STORE[store] ?? "contract store",
			name: name || null,
		};
	if (prefix === "vm-account") return { owner, kind: "account", name: null };
	if (prefix === "_stx-data")
		return { owner: "STX", kind: "chain total", name: owner || null };
	return { owner: owner || prefix, kind: "other", name: null };
}

export function groupWrites(writes: readonly ProvenWrite[]): WriteGroup[] {
	const groups = new Map<string, WriteGroup>();
	for (const write of writes) {
		const described = describeWriteKey(write.key);
		const id = `${described.owner}\u0000${described.kind}\u0000${described.name}`;
		const group = groups.get(id);
		if (group) group.count++;
		else groups.set(id, { ...described, count: 1 });
	}
	return [...groups.values()];
}

export const contractName = (principal: string) =>
	principal.includes(".")
		? principal.slice(principal.indexOf(".") + 1)
		: principal;

export const shortPrincipal = (principal: string) => {
	const [address = "", name] = principal.split(".");
	const short =
		address.length > 12
			? `${address.slice(0, 5)}…${address.slice(-4)}`
			: address;
	return name ? `${short}.${name}` : short;
};

export const sentAsAnother = (row: { sender: string | null; caller: string }) =>
	!!row.sender?.includes(".") && row.sender !== row.caller;
