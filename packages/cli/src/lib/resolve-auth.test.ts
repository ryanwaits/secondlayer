import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StacksApiClient } from "../utils/api.ts";
import { getContractPrintSchema } from "./api-client.ts";
import { assertInstanceOrAccountKey, resolveAuth } from "./resolve-auth.ts";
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

describe("assertInstanceOrAccountKey", () => {
	it("rejects api.secondlayer.tools when neither account key nor session exists", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		await expect(assertInstanceOrAccountKey()).rejects.toThrow(
			"api.secondlayer.tools",
		);
	});

	it("accepts a stored login session on api.secondlayer.tools", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		await writeSession({
			token: "ss-sl_session_token_value",
			email: "dev@example.com",
			accountId: "11111111-1111-4111-8111-111111111111",
			expiresAt: "2030-01-01T00:00:00.000Z",
		});

		await expect(assertInstanceOrAccountKey()).resolves.toBeUndefined();
	});

	it("accepts SECONDLAYER_API_KEY on api.secondlayer.tools", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		process.env.SECONDLAYER_API_KEY = "sk-sl_test_key";
		await expect(assertInstanceOrAccountKey()).resolves.toBeUndefined();
	});
});

describe("getContractPrintSchema", () => {
	const contractId = "SP2BM6AQSMQ04CX8KDE62QBFVZTDZ2ZX80GZJSBZ4.zc-claim-v2";
	const schemaPayload = {
		contract_id: contractId,
		topics: [],
		total_events: 0,
		total_events_capped: false,
		sampled_events: 0,
		tip: {
			block_height: 100,
			block_hash: "0xabc",
			indexed_at: "2026-12-12T00:00:00.000Z",
			lag_seconds: 0,
		},
	};

	afterEach(() => {
		spyOn(globalThis, "fetch").mockRestore();
	});

	it("calls hosted /public/contracts/:id/print-schema when zero env vars and no session are set", async () => {
		const calls: Array<{ url: string; auth: string | null }> = [];
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const reqUrl = typeof input === "string" ? input : input.toString();
			const headers = new Headers(init?.headers);
			calls.push({ url: reqUrl, auth: headers.get("authorization") });
			return Response.json(schemaPayload);
		}) as unknown as typeof fetch);

		const res = await getContractPrintSchema(contractId);
		expect(res?.contract_id).toBe(contractId);
		expect(calls).toEqual([
			{
				url: `https://api.secondlayer.tools/public/contracts/${encodeURIComponent(contractId)}/print-schema`,
				auth: null,
			},
		]);
	});

	it("falls back to /public/contracts/:id/print-schema when SECONDLAYER_API_URL is hosted with no key", async () => {
		process.env.SECONDLAYER_API_URL = "https://api.secondlayer.tools";
		const calls: string[] = [];
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
		) => {
			calls.push(typeof input === "string" ? input : input.toString());
			return Response.json(schemaPayload);
		}) as unknown as typeof fetch);

		await getContractPrintSchema(contractId);
		expect(calls).toEqual([
			`https://api.secondlayer.tools/public/contracts/${encodeURIComponent(contractId)}/print-schema`,
		]);
	});

	it("uses /v1/index/contracts/:id/print-schema with Bearer auth when a login session exists", async () => {
		await writeSession({
			token: "ss-sl_session_token_value",
			email: "dev@example.com",
			accountId: "11111111-1111-4111-8111-111111111111",
			expiresAt: "2030-01-01T00:00:00.000Z",
		});
		const calls: Array<{ url: string; auth: string | null }> = [];
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const reqUrl = typeof input === "string" ? input : input.toString();
			const headers = new Headers(init?.headers);
			calls.push({ url: reqUrl, auth: headers.get("authorization") });
			return Response.json(schemaPayload);
		}) as unknown as typeof fetch);

		await getContractPrintSchema(contractId);
		expect(calls).toEqual([
			{
				url: `https://api.secondlayer.tools/v1/index/contracts/${encodeURIComponent(contractId)}/print-schema`,
				auth: "Bearer ss-sl_session_token_value",
			},
		]);
	});

	it("uses /v1/index/contracts/:id/print-schema on custom instance URL", async () => {
		process.env.SECONDLAYER_API_URL = "http://127.0.0.1:3800";
		const calls: string[] = [];
		spyOn(globalThis, "fetch").mockImplementation((async (
			input: string | URL | Request,
		) => {
			calls.push(typeof input === "string" ? input : input.toString());
			return Response.json(schemaPayload);
		}) as unknown as typeof fetch);

		await getContractPrintSchema(contractId);
		expect(calls).toEqual([
			`http://127.0.0.1:3800/v1/index/contracts/${encodeURIComponent(contractId)}/print-schema`,
		]);
	});
});

describe("StacksApiClient ensureProxy", () => {
	it("uses SECONDLAYER_API_KEY on hosted api.secondlayer.tools without a login session", async () => {
		process.env.SECONDLAYER_API_KEY = "sk-sl_test_hosted_key";
		const client = new StacksApiClient() as unknown as {
			ensureProxy: () => Promise<void>;
			baseUrl: string;
			headers: Record<string, string>;
		};
		await client.ensureProxy();
		expect(client.baseUrl).toBe("https://api.secondlayer.tools");
		expect(client.headers).toEqual({
			authorization: "Bearer sk-sl_test_hosted_key",
		});
	});

	it("omits authorization header on keyless loopback", async () => {
		process.env.SECONDLAYER_API_URL = "http://127.0.0.1:3800";
		const client = new StacksApiClient() as unknown as {
			ensureProxy: () => Promise<void>;
			baseUrl: string;
			headers: Record<string, string>;
		};
		await client.ensureProxy();
		expect(client.baseUrl).toBe("http://127.0.0.1:3800");
		expect(client.headers).toEqual({});
	});
});
