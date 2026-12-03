import type { ApiKeyScope } from "@secondlayer/shared/db";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const READ_WRITES = new Set([
	"/api/archive/quote",
	"/api/archive/fetch",
	"/v1/feedback",
]);

const KEY_MANAGEMENT = /^\/api\/keys(\/|$)/;

export function requiredKeyScope(method: string, path: string): ApiKeyScope {
	const normalized = path.length > 1 ? path.replace(/\/+$/, "") : path;
	if (SAFE_METHODS.has(method.toUpperCase())) return "read";
	if (KEY_MANAGEMENT.test(normalized)) return "keys";
	if (READ_WRITES.has(normalized)) return "read";
	return "write";
}

export function keyScopeDeniedMessage(scope: ApiKeyScope): string {
	return scope === "keys"
		? "This key cannot manage keys. Use an admin key or a signed-in session."
		: "This key is read-only. Use a builder or admin key to change anything.";
}
