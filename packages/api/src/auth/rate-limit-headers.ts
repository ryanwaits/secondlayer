import type { Context } from "hono";
import type { WindowResult } from "./sliding-window.ts";

export const RATE_LIMIT_HEADERS = [
	"RateLimit",
	"RateLimit-Policy",
	"X-RateLimit-Limit",
	"X-RateLimit-Remaining",
	"X-RateLimit-Reset",
	"Retry-After",
] as const;

export function setRateLimitHeaders(
	c: Context,
	policy: string,
	limit: number,
	windowMs: number,
	result: WindowResult,
	now: number = Date.now(),
): void {
	const remaining = result.allowed ? Math.max(0, limit - result.count) : 0;
	const resetIn = Math.max(0, result.resetAt - Math.floor(now / 1000));
	const name = `"${policy}"`;
	c.header(
		"RateLimit-Policy",
		`${name};q=${limit};w=${Math.ceil(windowMs / 1000)}`,
	);
	c.header("RateLimit", `${name};r=${remaining};t=${resetIn}`);
	c.header("X-RateLimit-Limit", String(limit));
	c.header("X-RateLimit-Remaining", String(remaining));
	c.header("X-RateLimit-Reset", String(result.resetAt));
	if (!result.allowed) c.header("Retry-After", String(result.retryAfter));
}
