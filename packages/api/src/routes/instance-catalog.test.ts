import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createApiApp } from "../create-app.ts";

describe("instance catalog mode gating", () => {
	let prevMode: string | undefined;

	beforeEach(() => {
		prevMode = process.env.INSTANCE_MODE;
	});

	afterEach(() => {
		if (prevMode === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prevMode;
	});

	test("platform mode returns 404 on /v1/instance and /v1/instance/metrics", async () => {
		process.env.INSTANCE_MODE = "platform";
		const app = createApiApp("platform");
		for (const path of [
			"/v1/instance",
			"/v1/instance/metrics",
			"/v1/instance/features",
		]) {
			const res = await app.request(path);
			expect(res.status, path).toBe(404);
			const body = (await res.json()) as { code?: string };
			expect(body.code, path).toBe("NOT_FOUND");
		}
	});

	test("oss mode keeps /v1/instance/features mounted", async () => {
		process.env.INSTANCE_MODE = "oss";
		const app = createApiApp("oss");
		const res = await app.request("/v1/instance/features");
		expect(res.status).toBe(200);
	});
});
