import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { getRateLimitStore } from "../auth/rate-limit-store.ts";
import { createApiApp } from "../create-app.ts";
import { ANON_DOCS_KEY_DAILY_LIMIT } from "./public-docs-key.ts";

const READER_IP = "203.0.113.7";
const DAY_MS = 24 * 60 * 60 * 1000;

describe("trial key and docs key", () => {
	let prevMode: string | undefined;

	beforeEach(async () => {
		prevMode = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "platform";
		await getRateLimitStore().clear();
	});

	afterEach(async () => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
		await getRateLimitStore().clear();
	});

	test("share one per-IP daily bucket, so a reader mints one key a day across both routes", async () => {
		for (let i = 0; i < ANON_DOCS_KEY_DAILY_LIMIT; i++) {
			await getRateLimitStore().check(
				`docs-key-anon:${READER_IP}`,
				ANON_DOCS_KEY_DAILY_LIMIT,
				DAY_MS,
			);
		}
		const app = createApiApp("platform");
		for (const path of ["/api/public/trial-key", "/api/public/docs-key"]) {
			const res = await app.request(path, {
				method: "POST",
				headers: { "x-forwarded-for": READER_IP },
			});
			expect(res.status, path).toBe(429);
			expect(res.headers.get("Retry-After"), path).not.toBeNull();
		}
	});
});
