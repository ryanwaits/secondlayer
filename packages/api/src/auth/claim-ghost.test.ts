import { afterAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import { generateSessionToken, hashToken } from "./keys.ts";
import { mintApiKey, mintDocsKey } from "./mint.ts";
import keysRouter from "./routes.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const accounts: string[] = [];

afterAll(async () => {
	if (!HAS_DB) return;
	for (const id of accounts) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

async function account(ghost: boolean): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values(
			ghost
				? { email: null, ghost: true }
				: { email: `claim-${crypto.randomUUID()}@test.local` },
		)
		.returning("id")
		.executeTakeFirstOrThrow();
	accounts.push(row.id);
	return row.id;
}

async function bearer(accountId: string, session: boolean): Promise<string> {
	if (!session) {
		return (
			await mintApiKey(db, { accountId, product: "account", ip: "127.0.0.1" })
		).key;
	}
	const token = generateSessionToken();
	await db
		.insertInto("sessions")
		.values({
			token_hash: token.hash,
			token_prefix: token.prefix,
			account_id: accountId,
			ip_address: "127.0.0.1",
		})
		.execute();
	return token.raw;
}

function app() {
	const root = new Hono();
	root.onError(errorHandler);
	root.route("/api/keys", keysRouter);
	return root;
}

async function claim(accountId: string, ghostKey: string, session = true) {
	const res = await app().request("/api/keys/claim", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			authorization: `Bearer ${await bearer(accountId, session)}`,
		},
		body: JSON.stringify({ ghostKey }),
	});
	return { status: res.status, body: (await res.json()) as never };
}

describe.skipIf(!HAS_DB)("POST /api/keys/claim", () => {
	test("swaps a signed-out docs key for a read-only account key and revokes it", async () => {
		const ghost = await account(true);
		const owner = await account(false);
		const docs = await mintDocsKey(db, { accountId: ghost, ip: "127.0.0.1" });
		await db
			.insertInto("usage_ledger")
			.values({
				account_id: ghost,
				unit: "rows.delivered",
				quantity: 1200,
				usd_micros: "0",
				debited: true,
				debited_usd_micros: "0",
				source: "test",
				idempotency_key: `claim-${crypto.randomUUID()}`,
				occurred_at: new Date(),
			})
			.execute();

		const { status, body } = await claim(owner, docs.key);
		expect(status).toBe(201);
		const claimed = body as {
			key: string;
			scopes: string[];
			product: string;
			claimedFrom: { prefix: string; rowsRead: number };
		};
		expect(claimed.key.startsWith("sk-sl_")).toBe(true);
		expect(claimed.product).toBe("account");
		expect(claimed.scopes).toEqual(["read"]);
		expect(claimed.claimedFrom).toEqual({
			prefix: docs.prefix,
			rowsRead: 1200,
		});

		const newKey = await db
			.selectFrom("api_keys")
			.select(["account_id", "status"])
			.where("key_hash", "=", hashToken(claimed.key))
			.executeTakeFirstOrThrow();
		expect(newKey).toEqual({ account_id: owner, status: "active" });
		const oldKey = await db
			.selectFrom("api_keys")
			.select("status")
			.where("key_hash", "=", hashToken(docs.key))
			.executeTakeFirstOrThrow();
		expect(oldKey.status).toBe("revoked");

		expect((await claim(owner, docs.key)).status).toBe(409);
	});

	test("refuses a key that is not a signed-out docs key", async () => {
		const owner = await account(false);
		const other = await account(false);
		const accountKey = await mintApiKey(db, {
			accountId: other,
			product: "account",
			ip: "127.0.0.1",
		});
		expect((await claim(owner, accountKey.key)).status).toBe(403);
		const signedInDocs = await mintDocsKey(db, {
			accountId: other,
			ip: "127.0.0.1",
		});
		expect((await claim(owner, signedInDocs.key)).status).toBe(403);
	});

	test("an unknown key is a 404", async () => {
		const owner = await account(false);
		expect(
			(await claim(owner, "sk-sl_00000000000000000000000000000000")).status,
		).toBe(404);
	});

	test("an API key caller cannot claim", async () => {
		const ghost = await account(true);
		const owner = await account(false);
		const docs = await mintDocsKey(db, { accountId: ghost, ip: "127.0.0.1" });
		expect((await claim(owner, docs.key, false)).status).toBe(403);
	});
});
