import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import {
	OAUTH_ACCESS_PREFIX,
	hashOauthSecret,
	registerOauthClient,
} from "@secondlayer/platform/db/queries/oauth";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { generateApiKey, generateSessionToken } from "../auth/keys.ts";
import { signMcpProof } from "../auth/mcp-proof.ts";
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
	await db
		.deleteFrom("oauth_clients")
		.where("name", "=", "Introspect test")
		.execute();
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
	allowed_subgraph: string | null;
	read_only: boolean;
	account_id: string;
	account_tier: string;
	error?: string;
}

async function introspect(key: string, mcpProof?: string | null) {
	const res = await app().request("/internal/keys/introspect", {
		method: "POST",
		headers: {
			authorization: `Bearer ${HOST_KEY}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(
			mcpProof === undefined ? { key } : { key, mcp_proof: mcpProof },
		),
	});
	return { status: res.status, body: (await res.json()) as IntrospectBody };
}

const nowSeconds = () => Math.floor(Date.now() / 1000);

async function seedOauthToken(
	opts: {
		funded?: boolean;
		accountTier?: "standard" | "production";
		expired?: boolean;
	} = {},
) {
	const account = await db
		.insertInto("accounts")
		.values({
			email: `introspect-${crypto.randomUUID()}@test.local`,
			account_tier: opts.accountTier ?? "standard",
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	seededAccountIds.push(account.id);
	if (opts.funded ?? true) await creditCredits(db, account.id, 5_000_000n);
	const client = await registerOauthClient(db, {
		name: "Introspect test",
		redirectUris: ["http://127.0.0.1:53682/callback"],
		ip: null,
	});
	const grant = await db
		.insertInto("oauth_grants")
		.values({
			account_id: account.id,
			client_id: client.id,
			scope: "mcp",
			resource: "https://api.secondlayer.tools/mcp",
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	const token = `${OAUTH_ACCESS_PREFIX}${crypto.randomUUID()}`;
	await db
		.insertInto("oauth_tokens")
		.values({
			token_hash: hashOauthSecret(token),
			grant_id: grant.id,
			kind: "access",
			expires_at: new Date(Date.now() + (opts.expired ? -1 : 1) * 3_600_000),
		})
		.execute();
	return { token, accountId: account.id };
}

const proofFor = (token: string, at = nowSeconds()) =>
	signMcpProof(token, at) ?? "";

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
	allowedSubgraph?: string | null;
	spentUsdMicros?: bigint;
	accountTier?: "standard" | "production" | "production_xl";
	plan?: "build" | "production" | "contract_state";
	internal?: boolean;
}) {
	const account = await db
		.insertInto("accounts")
		.values({
			email: `introspect-${crypto.randomUUID()}@test.local`,
			account_tier: opts.accountTier ?? "standard",
			plan: opts.plan ?? "build",
			internal: opts.internal ?? false,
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
			allowed_subgraph: opts.allowedSubgraph ?? null,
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
		expect(body.allowed_subgraph).toBeNull();
	});

	test("a subgraph-scoped key reports allowed_subgraph", async () => {
		const { status, body } = await introspect(
			(await seedKey({ scopes: ["read"], allowedSubgraph: "my-app" })).raw,
		);
		expect(status).toBe(200);
		expect(body.scopes).toEqual(["read"]);
		expect(body.allowed_subgraph).toBe("my-app");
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

	test("a paid plan reports the production tier and the xl override survives it", async () => {
		expect(
			(await introspect((await seedKey({ plan: "contract_state" })).raw)).body,
		).toMatchObject({ account_tier: "production" });
		expect(
			(await introspect((await seedKey({ plan: "production" })).raw)).body,
		).toMatchObject({ account_tier: "production" });
		expect(
			(
				await introspect(
					(
						await seedKey({
							plan: "contract_state",
							accountTier: "production_xl",
						})
					).raw,
				)
			).body,
		).toMatchObject({ account_tier: "production_xl" });
	});

	test("reports the account plan the gateway forwards", async () => {
		for (const plan of ["build", "production", "contract_state"] as const) {
			expect(
				(await introspect((await seedKey({ plan })).raw)).body,
			).toMatchObject({ plan });
		}
	});

	test("an internal account forwards the contract state plan and production tier", async () => {
		expect(
			(await introspect((await seedKey({ plan: "build", internal: true })).raw))
				.body,
		).toMatchObject({ plan: "contract_state", account_tier: "production" });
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

	test("a key with a valid MCP proof resolves read-only, while an invalid or absent proof does not", async () => {
		const { raw } = await seedKey({});
		const proven = await introspect(raw, proofFor(raw));
		expect(proven.status).toBe(200);
		expect(proven.body.read_only).toBe(true);
		expect(proven.body.scopes).toEqual(["read", "write", "keys"]);

		const forged = await introspect(raw, `${nowSeconds()}.${"a".repeat(64)}`);
		expect(forged.status).toBe(200);
		expect(forged.body.read_only).toBe(false);

		const plain = await introspect(raw);
		expect(plain.status).toBe(200);
		expect(plain.body.read_only).toBe(false);
	});

	test("an OAuth token with a fresh MCP proof resolves read-only and metered", async () => {
		const { token, accountId } = await seedOauthToken({
			accountTier: "production",
		});
		const { status, body } = await introspect(token, proofFor(token));
		expect(status).toBe(200);
		expect(body).toMatchObject({
			account_id: accountId,
			credits_ok: true,
			credits_stop_reason: null,
			api_key_id: null,
			meter_reads: true,
			read_only: true,
			scopes: ["read"],
			account_tier: "production",
		});
	});

	test("an OAuth token keeps its account's credits stop reason", async () => {
		const { token } = await seedOauthToken({ funded: false });
		const { body } = await introspect(token, proofFor(token));
		expect(body.credits_ok).toBe(false);
		expect(body.credits_stop_reason).toBe("credits");
	});

	test("an OAuth token without a proof is refused", async () => {
		const { token } = await seedOauthToken();
		for (const proof of [undefined, null, ""]) {
			const { status, body } = await introspect(token, proof);
			expect(status, String(proof)).toBe(401);
			expect(body.error).toBe("invalid_key");
		}
	});

	test("an OAuth token with a stale or future proof is refused", async () => {
		const { token } = await seedOauthToken();
		for (const at of [nowSeconds() - 61, nowSeconds() + 120]) {
			expect((await introspect(token, proofFor(token, at))).status).toBe(401);
		}
	});

	test("an OAuth token with a tampered proof is refused", async () => {
		const { token } = await seedOauthToken();
		const proof = proofFor(token);
		const tampered = `${proof.slice(0, -1)}${proof.endsWith("0") ? "1" : "0"}`;
		expect((await introspect(token, tampered)).status).toBe(401);
	});

	test("a proof minted for one OAuth token is refused with another", async () => {
		const a = await seedOauthToken();
		const b = await seedOauthToken();
		expect((await introspect(b.token, proofFor(a.token))).status).toBe(401);
	});

	test("an expired OAuth token is refused even with a valid proof", async () => {
		const { token } = await seedOauthToken({ expired: true });
		expect((await introspect(token, proofFor(token))).status).toBe(401);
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
