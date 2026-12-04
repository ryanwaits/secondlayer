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
import internalSentinelRouter, {
	sentinelIpAllowed,
} from "./internal-sentinel.ts";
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

describe("sentinelIpAllowed", () => {
	test("an unset or empty list allows every caller", () => {
		expect(sentinelIpAllowed("1.2.3.4", {})).toBe(true);
		expect(sentinelIpAllowed("1.2.3.4", { SENTINEL_ALLOWED_IPS: " , " })).toBe(
			true,
		);
	});

	test("a configured list allows only exact matches", () => {
		const env = { SENTINEL_ALLOWED_IPS: "2.28.140.46, 10.0.0.1" };
		expect(sentinelIpAllowed("2.28.140.46", env)).toBe(true);
		expect(sentinelIpAllowed("10.0.0.1", env)).toBe(true);
		expect(sentinelIpAllowed("2.28.140.4", env)).toBe(false);
		expect(sentinelIpAllowed("unknown", env)).toBe(false);
	});
});

describe.skipIf(!HAS_DB)("sentinel link requests", () => {
	test("an unknown account is 404", async () => {
		const res = await requestLink(crypto.randomUUID());
		expect(res.status).toBe(404);
	});

	test("an already linked account answers linked without emailing", async () => {
		const account = await makeAccount();
		await db
			.insertInto("sentinel_accounts")
			.values({ account_id: account.id, via: "created" })
			.execute();
		const res = await requestLink(account.id);
		expect(res.status).toBe(200);
		const body = (await res.json()) as { state: string; linkedAt: string };
		expect(body.state).toBe("linked");
		expect(Number.isNaN(Date.parse(body.linkedAt))).toBe(false);
		expect(emailed).toHaveLength(0);
	});

	test("the first request is 202 pending and stores only the token hash", async () => {
		const account = await makeAccount();
		const res = await requestLink(account.id, { requesterIp: "198.51.100.9" });
		expect(res.status).toBe(202);
		const body = (await res.json()) as { state: string; expiresAt: string };
		expect(body.state).toBe("pending");
		const ttl = Date.parse(body.expiresAt) - Date.now();
		expect(ttl).toBeGreaterThan(59 * 60 * 1000);
		expect(ttl).toBeLessThanOrEqual(60 * 60 * 1000);

		const token = lastEmailedToken();
		expect(emailed[0]?.to).toBe(account.email);
		const rows = await db
			.selectFrom("sentinel_link_requests")
			.selectAll()
			.where("account_id", "=", account.id)
			.execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.token_hash).not.toBe(token);
		expect(rows[0]?.token_hash).toBe(sha256(token));
		expect(rows[0]?.requester_ip).toBe("198.51.100.9");
	});

	test("a second request voids the first", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const first = lastEmailedToken();
		const res = await requestLink(account.id);
		expect(res.status).toBe(202);
		const second = lastEmailedToken();
		expect(second).not.toBe(first);

		expect((await consentGet(first)).status).toBe(410);
		expect((await consentPost(first, "allow")).status).toBe(410);
		expect((await consentGet(second)).status).toBe(200);
	});

	test("the fourth request inside an hour is 429", async () => {
		const account = await makeAccount();
		for (let i = 0; i < 3; i++) {
			expect((await requestLink(account.id)).status).toBe(202);
		}
		expect((await requestLink(account.id)).status).toBe(429);
	});

	test("an invalid requesterIp is 400", async () => {
		const account = await makeAccount();
		for (const requesterIp of ["not-an-ip", 12, `1.2.3.4${"0".repeat(60)}`]) {
			const res = await requestLink(account.id, { requesterIp });
			expect(res.status).toBe(400);
		}
		expect(emailed).toHaveLength(0);
	});

	test("an IPv6 requesterIp is accepted", async () => {
		const account = await makeAccount();
		const res = await requestLink(account.id, { requesterIp: "2001:db8::1" });
		expect(res.status).toBe(202);
	});
});

describe.skipIf(!HAS_DB)("sentinel link status", () => {
	test("unknown account is 404", async () => {
		const res = await internal(`/accounts/${crypto.randomUUID()}/link`);
		expect(res.status).toBe(404);
	});

	test("none, then pending, then linked", async () => {
		const account = await makeAccount();
		const path = `/accounts/${account.id}/link`;

		expect(await (await internal(path)).json()).toEqual({ state: "none" });

		await requestLink(account.id);
		const pending = (await (await internal(path)).json()) as {
			state: string;
			expiresAt: string;
		};
		expect(pending.state).toBe("pending");
		expect(Number.isNaN(Date.parse(pending.expiresAt))).toBe(false);

		await consentPost(lastEmailedToken(), "allow");
		const linked = (await (await internal(path)).json()) as {
			state: string;
			linkedAt: string;
		};
		expect(linked.state).toBe("linked");
		expect(Number.isNaN(Date.parse(linked.linkedAt))).toBe(false);
	});

	test("a declined request reads as none", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		await consentPost(lastEmailedToken(), "decline");
		const res = await internal(`/accounts/${account.id}/link`);
		expect(await res.json()).toEqual({ state: "none" });
	});

	test("reading status never changes state", async () => {
		const account = await makeAccount();
		await requestLink(account.id);
		const before = await db
			.selectFrom("sentinel_link_requests")
			.selectAll()
			.where("account_id", "=", account.id)
			.execute();
		await internal(`/accounts/${account.id}/link`);
		const after = await db
			.selectFrom("sentinel_link_requests")
			.selectAll()
			.where("account_id", "=", account.id)
			.execute();
		expect(after).toEqual(before);
	});
});

describe.skipIf(!HAS_DB)("sentinel account routes kept", () => {
	test("resolve on a new email creates the account without linking it", async () => {
		const email = `fresh-${crypto.randomUUID()}@example.test`;
		const res = await internal("/accounts/resolve", {
			method: "POST",
			body: { email },
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			accountId: string;
			created: boolean;
			hadAccount: boolean;
			linked: boolean;
		};
		seededAccountIds.push(body.accountId);
		expect(body.created).toBe(true);
		expect(body.hadAccount).toBe(false);
		expect(body.linked).toBe(false);
		const row = await db
			.selectFrom("sentinel_accounts")
			.selectAll()
			.where("account_id", "=", body.accountId)
			.executeTakeFirst();
		expect(row).toBeUndefined();
	});

	test("a just-created account can't mint keys until the owner allows", async () => {
		const email = `fresh-${crypto.randomUUID()}@example.test`;
		const resolved = (await (
			await internal("/accounts/resolve", { method: "POST", body: { email } })
		).json()) as { accountId: string };
		seededAccountIds.push(resolved.accountId);

		const minted = await internal("/keys", {
			method: "POST",
			body: {
				accountId: resolved.accountId,
				name: "k",
				areas: { plans: "read", monitoring: "read", alerts: "read" },
			},
		});
		expect(minted.status).toBe(403);
		expect(((await minted.json()) as { error: string }).error).toBe(
			"account_not_linked",
		);

		const requested = await requestLink(resolved.accountId);
		expect(requested.status).toBe(202);
		expect(emailed).toHaveLength(1);
		expect(emailed[0]?.to).toBe(email);

		expect((await consentPost(lastEmailedToken(), "allow")).status).toBe(200);
		const row = await db
			.selectFrom("sentinel_accounts")
			.selectAll()
			.where("account_id", "=", resolved.accountId)
			.executeTakeFirstOrThrow();
		expect(row.via).toBe("consent");
	});

	test("resolve leaves an existing account unlinked", async () => {
		const account = await makeAccount();
		const res = await internal("/accounts/resolve", {
			method: "POST",
			body: { email: account.email },
		});
		const body = (await res.json()) as { created: boolean; linked: boolean };
		expect(body.created).toBe(false);
		expect(body.linked).toBe(false);
	});

	test("the removed direct link route answers 404", async () => {
		const account = await makeAccount();
		const res = await internal("/accounts/link", {
			method: "POST",
			body: { accountId: account.id },
		});
		expect(res.status).toBe(404);
		const row = await db
			.selectFrom("sentinel_accounts")
			.selectAll()
			.where("account_id", "=", account.id)
			.executeTakeFirst();
		expect(row).toBeUndefined();
	});
});

describe.skipIf(!HAS_DB)("sentinel ip allowlist middleware", () => {
	test("unset allows the caller through to the key check", async () => {
		const res = await internal("/accounts/resolve", {
			method: "POST",
			body: {},
			key: "wrong",
		});
		expect(res.status).toBe(401);
	});

	test("a set list refuses another ip with 403 ip_not_allowed before the key check", async () => {
		process.env.SENTINEL_ALLOWED_IPS = "198.51.100.1";
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		const res = await internal("/accounts/resolve", {
			method: "POST",
			body: {},
			key: null,
		});
		expect(res.status).toBe(403);
		expect(((await res.json()) as { error: string }).error).toBe(
			"ip_not_allowed",
		);
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0]?.[0])).toContain(CALLER_IP);
		warn.mockRestore();
	});

	test("a matching ip passes to the key check", async () => {
		process.env.SENTINEL_ALLOWED_IPS = `198.51.100.1, ${CALLER_IP}`;
		const wrongKey = await internal("/accounts/resolve", {
			method: "POST",
			body: {},
			key: "wrong",
		});
		expect(wrongKey.status).toBe(401);
		const account = await makeAccount();
		const ok = await internal(`/accounts/${account.id}/link`);
		expect(ok.status).toBe(200);
	});
});
