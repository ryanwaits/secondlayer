import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { generateApiKey, generateSessionToken } from "../auth/keys.ts";
import { errorHandler } from "../middleware/error.ts";
import introspectRouter from "./internal-introspect.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const HOST_KEY = "introspect-test-host-key";
const seededAccountIds: string[] = [];
let previousHostKey: string | undefined;

beforeAll(() => {
	previousHostKey = process.env.WORKLOAD_HOST_KEY;
	process.env.WORKLOAD_HOST_KEY = HOST_KEY;
});

afterAll(async () => {
	if (previousHostKey === undefined) process.env.WORKLOAD_HOST_KEY = undefined;
	else process.env.WORKLOAD_HOST_KEY = previousHostKey;
	if (!HAS_DB) return;
	for (const id of seededAccountIds) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

function app() {
	const root = new Hono();
	root.onError(errorHandler);
	root.route("/internal/keys/introspect", introspectRouter);
	return root;
}

interface IntrospectBody {
	meter_reads: boolean;
	api_key_id: string | null;
	credits_ok: boolean;
	credits_stop_reason: string | null;
	scopes: string[];
}

async function introspect(key: string) {
	const res = await app().request("/internal/keys/introspect", {
		method: "POST",
		headers: {
			authorization: `Bearer ${HOST_KEY}`,
			"content-type": "application/json",
		},
		body: JSON.stringify({ key }),
	});
	return { status: res.status, body: (await res.json()) as IntrospectBody };
}

async function seedSession(kind: "web" | "cli", funded: boolean) {
	const account = await db
		.insertInto("accounts")
		.values({ email: `introspect-${crypto.randomUUID()}@test.local` })
		.returning("id")
		.executeTakeFirstOrThrow();
	seededAccountIds.push(account.id);
	if (funded) await creditCredits(db, account.id, 5_000_000n);
	const token = generateSessionToken();
	await db
		.insertInto("sessions")
		.values({
			token_hash: token.hash,
			token_prefix: token.prefix,
			account_id: account.id,
			ip_address: "127.0.0.1",
			kind,
		})
		.execute();
	return token.raw;
}

async function seedKey(opts: {
	scopes?: string[];
	monthlyCapCents?: number | null;
	spentUsdMicros?: bigint;
	accountTier?: "standard" | "production" | "production_xl";
}) {
	const account = await db
		.insertInto("accounts")
		.values({
			email: `introspect-${crypto.randomUUID()}@test.local`,
			account_tier: opts.accountTier ?? "standard",
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	seededAccountIds.push(account.id);
	await creditCredits(db, account.id, 5_000_000n);
	const minted = generateApiKey();
	const key = await db
		.insertInto("api_keys")
		.values({
			key_hash: minted.hash,
			key_prefix: minted.prefix,
			ip_address: "127.0.0.1",
			account_id: account.id,
			product: "account",
			tier: "free",
			scopes: (opts.scopes ?? ["read", "write", "keys"]) as never,
			monthly_cap_cents: opts.monthlyCapCents ?? null,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	if (opts.spentUsdMicros) {
		await db
			.insertInto("usage_ledger")
			.values({
				account_id: account.id,
				unit: "subgraph.read",
				quantity: 1,
				usd_micros: opts.spentUsdMicros.toString(),
				debited: true,
				debited_usd_micros: opts.spentUsdMicros.toString(),
				source: "test",
				api_key_id: key.id,
				idempotency_key: `introspect-test:${crypto.randomUUID()}`,
				occurred_at: new Date(),
			})
			.execute();
	}
	return { raw: minted.raw, accountId: account.id };
}

describe.skipIf(!HAS_DB)("POST /internal/keys/introspect", () => {
	test("an existing key keeps every scope", async () => {
		const { body } = await introspect((await seedKey({})).raw);
		expect(body.scopes).toEqual(["read", "write", "keys"]);
		expect(body.credits_ok).toBe(true);
	});

	test("a read-only key reports only the read scope", async () => {
		const { body } = await introspect(
			(await seedKey({ scopes: ["read"] })).raw,
		);
		expect(body.scopes).toEqual(["read"]);
	});

	test("a key under its monthly cap is ok", async () => {
		const { body } = await introspect(
			(await seedKey({ monthlyCapCents: 100, spentUsdMicros: 999_999n })).raw,
		);
		expect(body.credits_ok).toBe(true);
		expect(body.credits_stop_reason).toBeNull();
	});

	test("a key at its monthly cap stops with key_cap", async () => {
		const { body } = await introspect(
			(await seedKey({ monthlyCapCents: 100, spentUsdMicros: 1_000_000n })).raw,
		);
		expect(body.credits_ok).toBe(false);
		expect(body.credits_stop_reason).toBe("key_cap");
	});

	test("a key with no cap ignores its spend", async () => {
		const { body } = await introspect(
			(await seedKey({ spentUsdMicros: 50_000_000n })).raw,
		);
		expect(body.credits_ok).toBe(true);
	});

	test("reports the account tier the gateway limits reads by", async () => {
		expect((await introspect((await seedKey({})).raw)).body).toMatchObject({
			account_tier: "standard",
		});
		expect(
			(await introspect((await seedKey({ accountTier: "production" })).raw))
				.body,
		).toMatchObject({ account_tier: "production" });
	});

	test("the database refuses an unknown account tier", async () => {
		await expect(
			db
				.insertInto("accounts")
				.values({ email: "tier@test.local", account_tier: "gold" as never })
				.execute(),
		).rejects.toThrow(/accounts_account_tier_check/);
	});

	test("the database refuses a scope set outside the presets", async () => {
		await expect(seedKey({ scopes: ["write"] })).rejects.toThrow(
			/api_keys_scopes_check/,
		);
	});

	test("a CLI session meters reads", async () => {
		const { status, body } = await introspect(await seedSession("cli", true));
		expect(status).toBe(200);
		expect(body.meter_reads).toBe(true);
		expect(body.api_key_id).toBeNull();
		expect(body.credits_ok).toBe(true);
		expect(body.credits_stop_reason).toBeNull();
	});

	test("a dashboard session does not meter reads", async () => {
		const { status, body } = await introspect(await seedSession("web", true));
		expect(status).toBe(200);
		expect(body.meter_reads).toBe(false);
	});

	test("an unfunded account reports the credits stop reason", async () => {
		const { body } = await introspect(await seedSession("cli", false));
		expect(body.credits_ok).toBe(false);
		expect(body.credits_stop_reason).toBe("credits");
	});

	test("a sessions row rejects an unknown kind", async () => {
		const account = await db
			.insertInto("accounts")
			.values({ email: `introspect-${crypto.randomUUID()}@test.local` })
			.returning("id")
			.executeTakeFirstOrThrow();
		seededAccountIds.push(account.id);
		const token = generateSessionToken();
		await expect(
			db
				.insertInto("sessions")
				.values({
					token_hash: token.hash,
					token_prefix: token.prefix,
					account_id: account.id,
					ip_address: "127.0.0.1",
					kind: "bogus" as never,
				})
				.execute(),
		).rejects.toThrow(/sessions_kind_check/);
	});
});
