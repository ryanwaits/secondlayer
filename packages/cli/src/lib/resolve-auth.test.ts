import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveAuth } from "./resolve-auth.ts";
import { writeSession } from "./session.ts";

const ENV_KEYS = [
	"HOME",
	"INSTANCE_TOKEN",
	"SECONDLAYER_API_KEY",
	"SECONDLAYER_API_URL",
	"SL_CREDITS_API_URL",
	"ARCHIVE_OPS_API_URL",
] as const;

let savedEnv: Record<string, string | undefined>;
let tempHome: string;

beforeEach(() => {
	savedEnv = {};
	for (const key of ENV_KEYS) {
		savedEnv[key] = process.env[key];
		delete process.env[key];
	}
	tempHome = mkdtempSync(join(tmpdir(), "sl-resolve-auth-"));
	process.env.HOME = tempHome;
});

afterEach(() => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) delete process.env[key];
		else process.env[key] = savedEnv[key];
	}
	rmSync(tempHome, { recursive: true, force: true });
});

describe("resolveAuth", () => {
	it("never returns INSTANCE_TOKEN for api.secondlayer.tools and throws SESSION_EXPIRED without a session", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		process.env.INSTANCE_TOKEN = "deadbeef0123456789";

		let caught: unknown;
		try {
			await resolveAuth();
		} catch (err) {
			caught = err;
		}
		expect(caught).toBeInstanceOf(Error);
		expect((caught as { code?: string }).code).toBe("SESSION_EXPIRED");
	});

	it("uses the stored session token instead of INSTANCE_TOKEN on api.secondlayer.tools", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		process.env.INSTANCE_TOKEN = "deadbeef0123456789";
		await writeSession({
			token: "ss-sl_session_token_value",
			email: "dev@example.com",
			accountId: "11111111-1111-4111-8111-111111111111",
			expiresAt: "2030-01-01T00:00:00.000Z",
		});

		const auth = await resolveAuth();
		expect(auth.apiUrl).toBe("https://api.secondlayer.tools");
		expect(auth.ephemeralKey).toBe("ss-sl_session_token_value");
		expect(auth.ephemeralKey).not.toBe("deadbeef0123456789");
		expect(auth.fromEnv).toBe(false);
	});

	it("returns INSTANCE_TOKEN on a self-hosted instance URL", async () => {
		process.env.SECONDLAYER_API_URL = "http://127.0.0.1:3800";
		process.env.INSTANCE_TOKEN = "deadbeef0123456789";

		const auth = await resolveAuth();
		expect(auth.apiUrl).toBe("http://127.0.0.1:3800");
		expect(auth.ephemeralKey).toBe("deadbeef0123456789");
		expect(auth.fromEnv).toBe(true);
	});
});
