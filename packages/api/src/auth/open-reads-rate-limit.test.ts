import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	OPEN_READS_PER_MINUTE,
	OPEN_READ_PATHS,
	createApiApp,
} from "../create-app.ts";
import { _resetRateLimitStoreForTests } from "./rate-limit-store.ts";

describe("open /v1 reads", () => {
	let prevMode: string | undefined;

	beforeEach(async () => {
		prevMode = process.env.INSTANCE_MODE;
		await _resetRateLimitStoreForTests();
	});

	afterEach(async () => {
		await _resetRateLimitStoreForTests();
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	const get = (
		app: ReturnType<typeof createApiApp>,
		path: string,
		ip = "203.0.113.7",
	) => app.request(path, { headers: { "x-forwarded-for": ip } });

	test("hosted: every open path reports its per-IP ceiling", async () => {
		process.env.INSTANCE_MODE = "platform";
		const app = createApiApp("platform");
		for (const path of OPEN_READ_PATHS) {
			const res = await get(app, path, `198.51.100.${path.length}`);
			expect(res.headers.get("RateLimit-Policy"), path).toBe(
				`"open";q=${OPEN_READS_PER_MINUTE};w=60`,
			);
			expect(res.headers.get("RateLimit"), path).toMatch(
				/^"open";r=\d+;t=\d+$/,
			);
		}
	});

	test("hosted: past the ceiling one IP gets 429 with Retry-After, another IP does not", async () => {
		process.env.INSTANCE_MODE = "platform";
		const app = createApiApp("platform");
		for (let i = 0; i < OPEN_READS_PER_MINUTE; i++) {
			expect((await get(app, "/v1/openapi.json")).status).toBe(200);
		}
		const blocked = await get(app, "/v1/openapi.json");
		expect(blocked.status).toBe(429);
		expect(blocked.headers.get("Retry-After")).toBeTruthy();
		expect((await get(app, "/v1/openapi.json", "203.0.113.8")).status).toBe(
			200,
		);
	});

	test("self-host: open reads are not throttled", async () => {
		process.env.INSTANCE_MODE = "oss";
		const res = await get(createApiApp("oss"), "/v1/openapi.json");
		expect(res.status).toBe(200);
		expect(res.headers.get("RateLimit")).toBeNull();
	});
});
