import { RateLimitError } from "@secondlayer/shared/errors";
import type { MiddlewareHandler } from "hono";
import { getClientIp, ipBucket } from "./http.ts";
import { setRateLimitHeaders } from "./rate-limit-headers.ts";
import { getRateLimitStore } from "./rate-limit-store.ts";

const WINDOW_MS = 60_000;

/**
 * Per-IP limiter. `scope` gives a route group its own counter; without it every
 * limiter shares one bucket per IP, so a chatty route (the CLI's sign-in poll)
 * would eat the budget of a stricter one (`/api/auth/*`).
 */
export function ipRateLimit(
	max: number,
	scope: string,
	{ failClosed = true }: { failClosed?: boolean } = {},
): MiddlewareHandler {
	return async (c, next) => {
		const ip = ipBucket(getClientIp(c));
		// An unknown IP (no trusted proxy header) must NOT bypass — that would
		// grant uncapped auth attempts. Fail closed under one shared bucket. Auth
		// routes also fail closed if Redis is down (abuse-sensitive); open reads
		// pass failClosed: false.
		const prefix = `ip:${scope}`;
		const key = ip === "unknown" ? `${prefix}:unknown` : `${prefix}:${ip}`;
		const result = await getRateLimitStore().check(key, max, WINDOW_MS, {
			failClosed,
		});

		setRateLimitHeaders(c, scope, max, WINDOW_MS, result);
		if (!result.allowed) {
			throw new RateLimitError("Rate limit exceeded");
		}

		await next();
	};
}
