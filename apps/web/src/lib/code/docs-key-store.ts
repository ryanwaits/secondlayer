/** Where the reader's docs key lives for the tab (sessionStorage, never a cookie or a URL). */
export const DOCS_KEY_STORE = "sl-docs-key";

export const DOCS_KEY_FORGET = "sl-docs-key-forget";

export const ANON_OWNER = "anon";

/**
 * Signed out: drop a stored key that belonged to an account, so signing out
 * takes the account's docs key off the tab. A signed-out reader's own key stays.
 */
export function dropAccountKey(): void {
	let owner: unknown;
	try {
		const raw = sessionStorage.getItem(DOCS_KEY_STORE);
		if (!raw) return;
		owner = (JSON.parse(raw) as { accountId?: unknown }).accountId;
	} catch {
		owner = null;
	}
	if (owner === ANON_OWNER) return;
	try {
		sessionStorage.removeItem(DOCS_KEY_STORE);
	} catch {}
	window.dispatchEvent(new Event(DOCS_KEY_FORGET));
}

/** A signed-out reader's key, kept across sign-in so the keys page can swap it
 *  for a lasting one. Separate from `DOCS_KEY_STORE`, which a sign-in clears. */
export const DOCS_KEY_CLAIM = "sl-docs-key-claim";

export function claimableKey(raw: string | null): string | null {
	return raw?.startsWith("sk-sl_") ? raw : null;
}

export function stashClaimableKey(key: string): void {
	try {
		sessionStorage.setItem(DOCS_KEY_CLAIM, key);
	} catch {}
}

export function takeClaimableKey(): string | null {
	try {
		const raw = sessionStorage.getItem(DOCS_KEY_CLAIM);
		sessionStorage.removeItem(DOCS_KEY_CLAIM);
		return claimableKey(raw);
	} catch {
		return null;
	}
}

export function liveStoredKey(
	raw: string | null,
	now = Date.now(),
): string | null {
	if (!raw) return null;
	try {
		const held = JSON.parse(raw) as { key?: unknown; expiresAt?: unknown };
		if (typeof held.key !== "string" || typeof held.expiresAt !== "string")
			return null;
		return Date.parse(held.expiresAt) > now ? held.key : null;
	} catch {
		return null;
	}
}

export function readDocsKey(): string | null {
	try {
		return liveStoredKey(sessionStorage.getItem(DOCS_KEY_STORE));
	} catch {
		return null;
	}
}
