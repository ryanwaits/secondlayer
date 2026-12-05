import { RateLimitError } from "@secondlayer/shared/errors";
import { isPlatformMode } from "@secondlayer/shared/mode";
import type { MiddlewareHandler } from "hono";
import { getClientIp, ipBucket } from "../auth/http.ts";
import { setRateLimitHeaders } from "../auth/rate-limit-headers.ts";
import { getRateLimitStore } from "../auth/rate-limit-store.ts";
import { CREDITED_RATE_LIMIT_PER_SECOND } from "../lib/read-credits.ts";
import type { StreamsEnv } from "./auth.ts";
import {
	STREAMS_ANON_RATE_LIMIT_PER_SECOND,
	STREAMS_TIER_CONFIG,
} from "./tiers.ts";

const WINDOW_MS = 1_000;

export function streamsRateLimit(): MiddlewareHandler<StreamsEnv> {
	return async (c, next) => {
		if (!isPlatformMode()) {
			await next();
			return;
		}
		const tenant = c.get("streamsTenant");
		if (!tenant) {
			// Accountless reads: per-IP bucket so one caller can't 429 every
			// other accountless caller (headers reflect that caller).
			const anonLimit = STREAMS_ANON_RATE_LIMIT_PER_SECOND;
			const anon = await getRateLimitStore().check(
				`streams:anon:${ipBucket(getClientIp(c))}`,
				anonLimit,
				WINDOW_MS,
			);
			setRateLimitHeaders(c, "streams", anonLimit, WINDOW_MS, anon);
			if (!anon.allowed) {
				throw new RateLimitError("Rate limit exceeded");
			}
			await next();
			return;
		}
		const limit = c.get("credited")
			? CREDITED_RATE_LIMIT_PER_SECOND
			: STREAMS_TIER_CONFIG[tenant.tier].rateLimitPerSecond;

		if (limit === null) {
			await next();
			return;
		}

		const result = await getRateLimitStore().check(
			`streams:${tenant.tenant_id}`,
			limit,
			WINDOW_MS,
		);
		setRateLimitHeaders(c, "streams", limit, WINDOW_MS, result);
		if (!result.allowed) {
			throw new RateLimitError("Rate limit exceeded");
		}

		await next();
	};
}
