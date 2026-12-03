export const KEY_SCOPES = ["admin", "builder", "read-only"] as const;
export type KeyScope = (typeof KEY_SCOPES)[number];

export const KEY_SCOPE_OPTIONS: { value: KeyScope; label: string }[] = [
	{ value: "admin", label: "Admin" },
	{ value: "builder", label: "Builder" },
	{ value: "read-only", label: "Read-only" },
];

export const KEY_SCOPE_HINT: Record<KeyScope, string> = {
	admin: "Everything, including making and revoking keys.",
	builder: "Reads, deploys subgraphs and changes webhooks. Can't manage keys.",
	"read-only":
		"Reads Index, Streams and subgraphs. Can't deploy, change webhooks or manage keys.",
};

export type NewKeyInput = {
	name: string;
	scope: KeyScope;
	monthlyCapCents: number | null;
};

export function keyScopeOf(scopes: readonly string[] | undefined): KeyScope {
	if (!scopes || scopes.includes("keys")) return "admin";
	return scopes.includes("write") ? "builder" : "read-only";
}

export function keyScopeLabel(scopes: readonly string[] | undefined): string {
	const scope = keyScopeOf(scopes);
	return KEY_SCOPE_OPTIONS.find((o) => o.value === scope)?.label ?? "Admin";
}

export function keyCapLabel(
	monthlyCapCents: number | null | undefined,
): string {
	if (monthlyCapCents == null) return "No cap";
	const usd = monthlyCapCents / 100;
	return `$${usd.toLocaleString("en-US", {
		minimumFractionDigits: Number.isInteger(usd) ? 0 : 2,
		maximumFractionDigits: 2,
	})} a month`;
}

export type KeyCapParse =
	| { ok: true; cents: number | null }
	| { ok: false; error: string };

export function parseKeyCap(raw: string): KeyCapParse {
	const trimmed = raw.trim().replace(/^\$/, "");
	if (trimmed === "") return { ok: true, cents: null };
	if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) {
		return { ok: false, error: "Give the cap in dollars, like 25" };
	}
	const cents = Math.round(Number(trimmed) * 100);
	if (cents < 1) return { ok: false, error: "A cap is at least $0.01" };
	return { ok: true, cents };
}
