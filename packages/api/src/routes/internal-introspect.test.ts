import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { creditCredits } from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { generateSessionToken } from "../auth/keys.ts";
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

describe.skipIf(!HAS_DB)("POST /internal/keys/introspect", () => {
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
