import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	spyOn,
	test,
} from "bun:test";
import { createHash } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import internalSentinelRouter from "./internal-sentinel.ts";
import sentinelConsentRouter from "./sentinel-consent.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const SERVICE_KEY = "test-sentinel-service-key";
const CALLER_IP = "203.0.113.7";

const app = new Hono();
app.onError(errorHandler);
app.route("/internal/sentinel", internalSentinelRouter);
app.route("/api/sentinel/consent", sentinelConsentRouter);

const seededAccountIds: string[] = [];
let logSpy: ReturnType<typeof spyOn>;
let emailed: { to: string; token: string }[] = [];

async function makeAccount(prefix = "owner"): Promise<{
	id: string;
	email: string;
}> {
	const email = `${prefix}-${crypto.randomUUID()}@example.test`;
	const row = await db
		.insertInto("accounts")
		.values({ email })
		.returning(["id", "email"])
		.executeTakeFirstOrThrow();
	seededAccountIds.push(row.id);
	return { id: row.id, email };
}

function internal(
	path: string,
	init: { method?: string; body?: unknown; key?: string | null } = {},
) {
	const headers: Record<string, string> = {
		"Content-Type": "application/json",
		"X-Forwarded-For": CALLER_IP,
	};
	if (init.key !== null)
		headers.Authorization = `Bearer ${init.key ?? SERVICE_KEY}`;
	return app.request(`/internal/sentinel${path}`, {
		method: init.method ?? "GET",
		headers,
		body: init.body === undefined ? undefined : JSON.stringify(init.body),
	});
}

function requestLink(accountId: string, extra: Record<string, unknown> = {}) {
	return internal("/accounts/link-requests", {
		method: "POST",
		body: { accountId, ...extra },
	});
}

function lastEmailedToken(): string {
	const last = emailed[emailed.length - 1];
	if (!last) throw new Error("no consent email captured");
	return last.token;
}

function consentGet(token: string) {
	return app.request(
		`/api/sentinel/consent?token=${encodeURIComponent(token)}`,
	);
}

function consentPost(token: string, decision: string, extra = {}) {
	return app.request("/api/sentinel/consent", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ token, decision, ...extra }),
	});
}

const sha256 = (value: string) =>
	createHash("sha256").update(value).digest("hex");

const savedEnv = { ...process.env };

beforeAll(() => {
	process.env.DEV_MODE = "true";
	process.env.SENTINEL_SERVICE_KEY = SERVICE_KEY;
	process.env.WEB_URL = "https://web.test";
});

beforeEach(() => {
	emailed = [];
	process.env.SENTINEL_ALLOWED_IPS = "";
	process.env.SENTINEL_CONSENT_RETURN_URL = "";
	logSpy = spyOn(console, "log").mockImplementation((...args: unknown[]) => {
		const line = String(args[0]);
		const match = line.match(
			/Sentinel consent link for (\S+): \S+\/sentinel\/consent\?token=([\w-]+)/,
		);
		if (match)
			emailed.push({ to: match[1] as string, token: match[2] as string });
	});
});

afterEach(() => {
	logSpy.mockRestore();
});

afterAll(async () => {
	process.env.DEV_MODE = savedEnv.DEV_MODE;
	process.env.SENTINEL_SERVICE_KEY = savedEnv.SENTINEL_SERVICE_KEY;
	process.env.WEB_URL = savedEnv.WEB_URL;
	process.env.SENTINEL_ALLOWED_IPS = savedEnv.SENTINEL_ALLOWED_IPS;
	process.env.SENTINEL_CONSENT_RETURN_URL =
		savedEnv.SENTINEL_CONSENT_RETURN_URL;
	if (!HAS_DB) return;
	for (const id of seededAccountIds) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

describe.skipIf(!HAS_DB)("sentinel consent", () => {
	test("details expose the account email, times and requester ip", async () => {
		const account = await makeAccount();
		await requestLink(account.id, { requesterIp: "198.51.100.9" });
		const res = await consentGet(lastEmailedToken());
		expect(res.status).toBe(200);
		const body = (await res.json()) as Record<string, unknown>;
		expect(body.email).toBe(account.email);
		expect(body.requesterIp).toBe("198.51.100.9");
		expect(Number.isNaN(Date.parse(body.requestedAt as string))).toBe(false);
		expect(Number.isNaN(Date.parse(body.expiresAt as string))).toBe(false);
	});

	test("requesterIp is null when Sentinel sent none", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const body = (await (await consentGet(lastEmailedToken())).json()) as {
			requesterIp: string | null;
		};
		expect(body.requesterIp).toBeNull();
	});

	test("reading the page never changes the request", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const token = lastEmailedToken();
		const select = () =>
			db
				.selectFrom("sentinel_link_requests")
				.selectAll()
				.where("token_hash", "=", sha256(token))
				.executeTakeFirstOrThrow();
		const before = await select();
		await consentGet(token);
		await consentGet(token);
		expect(await select()).toEqual(before);
		const linked = await db
			.selectFrom("sentinel_accounts")
			.select("account_id")
			.where("account_id", "=", account.id)
			.executeTakeFirst();
		expect(linked).toBeUndefined();
	});

	test("allow links with via consent and returns the default redirect", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const res = await consentPost(lastEmailedToken(), "allow");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			redirect: "https://runsentinel.app/account",
		});
		const row = await db
			.selectFrom("sentinel_accounts")
			.selectAll()
			.where("account_id", "=", account.id)
			.executeTakeFirstOrThrow();
		expect(row.via).toBe("consent");
	});

	test("the configured redirect is honored and a body redirect is ignored", async () => {
		process.env.SENTINEL_CONSENT_RETURN_URL = "https://return.test/done";
		const account = await makeAccount();
		await requestLink(account.id);
		const res = await consentPost(lastEmailedToken(), "allow", {
			redirect: "https://evil.test/",
		});
		expect(await res.json()).toEqual({ redirect: "https://return.test/done" });
	});

	test("a used token is 410", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const token = lastEmailedToken();
		expect((await consentPost(token, "allow")).status).toBe(200);
		expect((await consentPost(token, "allow")).status).toBe(410);
		expect((await consentGet(token)).status).toBe(410);
	});

	test("an expired token is 410 and links nothing", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const token = lastEmailedToken();
		await db
			.updateTable("sentinel_link_requests")
			.set({ expires_at: new Date(Date.now() - 1000) })
			.where("token_hash", "=", sha256(token))
			.execute();
		expect((await consentGet(token)).status).toBe(410);
		expect((await consentPost(token, "allow")).status).toBe(410);
		const linked = await db
			.selectFrom("sentinel_accounts")
			.select("account_id")
			.where("account_id", "=", account.id)
			.executeTakeFirst();
		expect(linked).toBeUndefined();
	});

	test("decline answers a null redirect, then allow is 410 and nothing links", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const token = lastEmailedToken();
		const declined = await consentPost(token, "decline");
		expect(declined.status).toBe(200);
		expect(await declined.json()).toEqual({ redirect: null });
		expect((await consentPost(token, "allow")).status).toBe(410);
		expect((await consentGet(token)).status).toBe(410);
		const linked = await db
			.selectFrom("sentinel_accounts")
			.select("account_id")
			.where("account_id", "=", account.id)
			.executeTakeFirst();
		expect(linked).toBeUndefined();
	});

	test("an unknown token is 410", async () => {
		expect((await consentGet("nope")).status).toBe(410);
		expect((await consentPost("nope", "allow")).status).toBe(410);
	});

	test("a bad body is 400", async () => {
		expect((await consentPost("x", "maybe")).status).toBe(400);
		expect((await consentPost("", "allow")).status).toBe(400);
		const notJson = await app.request("/api/sentinel/consent", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: "{",
		});
		expect(notJson.status).toBe(400);
		expect((await app.request("/api/sentinel/consent")).status).toBe(400);
	});

	test("two concurrent allows claim the request once", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const token = lastEmailedToken();
		const statuses = (
			await Promise.all([
				consentPost(token, "allow"),
				consentPost(token, "allow"),
			])
		)
			.map((r) => r.status)
			.sort();
		expect(statuses).toEqual([200, 410]);
	});
});
