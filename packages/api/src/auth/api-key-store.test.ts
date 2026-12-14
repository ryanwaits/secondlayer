import { afterAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { backfillApiKeyLastUsed } from "../../../shared/migrations/0243_backfill_api_key_last_used.ts";
import { createApiKeyTokenStore } from "./api-key-store.ts";
import { resetKeyLastUsedThrottle } from "./key-last-used.ts";
import { mintApiKey } from "./mint.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const accounts: string[] = [];

afterAll(async () => {
	if (!HAS_DB) return;
	for (const id of accounts) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

async function accountWithKey() {
	const account = await db
		.insertInto("accounts")
		.values({ email: `last-used-${crypto.randomUUID()}@test.local` })
		.returning("id")
		.executeTakeFirstOrThrow();
	accounts.push(account.id);
	const minted = await mintApiKey(db, {
		accountId: account.id,
		product: "account",
		ip: "127.0.0.1",
	});
	return { accountId: account.id, key: minted.key };
}

async function lastUsedAt(raw: string): Promise<Date | null> {
	const { hashToken } = await import("./keys.ts");
	const row = await db
		.selectFrom("api_keys")
		.select("last_used_at")
		.where("key_hash", "=", hashToken(raw))
		.executeTakeFirstOrThrow();
	return row.last_used_at;
}

async function withPlatformMode<T>(fn: () => Promise<T>): Promise<T> {
	const prev = process.env.INSTANCE_MODE;
	process.env.INSTANCE_MODE = "platform";
	try {
		return await fn();
	} finally {
		if (prev === undefined)
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		else process.env.INSTANCE_MODE = prev;
	}
}

describe.skipIf(!HAS_DB)("api key last-used tracking", () => {
	test("an Index read with an account key records when the key was last used", async () => {
		resetKeyLastUsedThrottle();
		const { key } = await accountWithKey();
		expect(await lastUsedAt(key)).toBeNull();

		const store = createApiKeyTokenStore({
			staticTokens: { get: () => undefined },
			requiredScope: "index:read",
			product: "index",
		});
		const tenant = await withPlatformMode(async () => store.get(key));
		expect(tenant?.api_key_id).toBeDefined();

		let recorded: Date | null = null;
		for (let i = 0; i < 50 && !recorded; i++) {
			await Bun.sleep(20);
			recorded = await lastUsedAt(key);
		}
		expect(recorded).not.toBeNull();
	});

	test("the backfill sets last use from the newest usage ledger row", async () => {
		const { accountId, key } = await accountWithKey();
		const { hashToken } = await import("./keys.ts");
		const row = await db
			.selectFrom("api_keys")
			.select("id")
			.where("key_hash", "=", hashToken(key))
			.executeTakeFirstOrThrow();
		const earlier = new Date("2026-11-01T00:00:00Z");
		const later = new Date("2026-11-20T00:00:00Z");
		for (const [at, n] of [
			[earlier, 1],
			[later, 2],
		] as const) {
			await db
				.insertInto("usage_ledger")
				.values({
					account_id: accountId,
					unit: "webhook.event",
					quantity: 1,
					observed_quantity: null,
					usd_micros: 0,
					source: "test",
					api_key_id: row.id,
					idempotency_key: `backfill-${row.id}-${n}`,
					occurred_at: at,
				})
				.execute();
		}

		await backfillApiKeyLastUsed(db as never);

		expect((await lastUsedAt(key))?.toISOString()).toBe(later.toISOString());
	});

	test("a subgraph-scoped key is refused on Index and Streams token stores", async () => {
		const { accountId } = await accountWithKey();
		const { mintApiKey } = await import("./mint.ts");
		const scoped = await mintApiKey(db, {
			accountId,
			name: "widget",
			product: "account",
			ip: "127.0.0.1",
			scopes: ["read"],
			allowedSubgraph: "my-app",
		});

		for (const product of ["index", "streams"] as const) {
			const store = createApiKeyTokenStore({
				staticTokens: { get: () => undefined },
				requiredScope: `${product}:read`,
				product,
			});
			await expect(
				withPlatformMode(async () => store.get(scoped.key)),
			).rejects.toThrow(/Subgraph-scoped keys/);
		}
	});
});
