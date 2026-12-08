import type { getDb } from "@secondlayer/shared/db";

export const KEY_LAST_USED_WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 10_000;

const lastTouched = new Map<string, number>();

export function touchApiKeyLastUsed(
	db: ReturnType<typeof getDb>,
	keyId: string,
	now = Date.now(),
): void {
	const previous = lastTouched.get(keyId);
	if (previous !== undefined && now - previous <= KEY_LAST_USED_WINDOW_MS) {
		return;
	}
	if (lastTouched.size >= MAX_TRACKED_KEYS) {
		for (const [id, at] of lastTouched) {
			if (now - at > KEY_LAST_USED_WINDOW_MS) lastTouched.delete(id);
		}
	}
	lastTouched.set(keyId, now);
	db.updateTable("api_keys")
		.set({ last_used_at: new Date(now) })
		.where("id", "=", keyId)
		.execute()
		.catch(() => {});
}

export function trackedKeyCount(): number {
	return lastTouched.size;
}

export function resetKeyLastUsedThrottle(): void {
	lastTouched.clear();
}
