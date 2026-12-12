import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "@secondlayer/platform/billing/prices";
import {
	creditCredits,
	recordCreditsSpend,
} from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import creditsRouter from "./internal-accounts-credits.ts";
import metersRouter from "./internal-meters.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const HOST_KEY = "internal-meters-test-host-key";
const seeded: string[] = [];
let previousHostKey: string | undefined;

beforeAll(() => {
	previousHostKey = process.env.WORKLOAD_HOST_KEY;
	process.env.WORKLOAD_HOST_KEY = HOST_KEY;
});

afterAll(async () => {
	if (previousHostKey === undefined) delete process.env.WORKLOAD_HOST_KEY;
	else process.env.WORKLOAD_HOST_KEY = previousHostKey;
	if (!HAS_DB) return;
	for (const id of seeded) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

function app() {
	const root = new Hono();
	root.onError(errorHandler);
	root.route("/internal/meters", metersRouter);
	root.route("/internal/accounts/credits", creditsRouter);
	return root;
}

function post(path: string, body: unknown, key = HOST_KEY) {
	return app().request(path, {
		method: "POST",
		headers: {
			authorization: `Bearer ${key}`,
			"content-type": "application/json",
		},
		body: JSON.stringify(body),
	});
}

async function seedAccount(
	overrides: { internal?: boolean } = {},
): Promise<string> {
	const id = crypto.randomUUID();
	seeded.push(id);
	await db
		.insertInto("accounts")
		.values({
			id,
			email: `internal-meters-${id}@test.invalid`,
			plan: "build",
			internal: overrides.internal ?? false,
		})
		.execute();
	return id;
}

describe.skipIf(!HAS_DB)("internal meters and accounts credits", () => {
	test("accepts rows.delivered attributed per accountId and replays idempotently", async () => {
		const acctA = await seedAccount();
		const acctB = await seedAccount();
		const keyA = `rows:${acctA}:${crypto.randomUUID()}`;
		const keyB = `rows:${acctB}:${crypto.randomUUID()}`;

		const res = await post("/internal/meters", {
			items: [
				{
					accountId: acctA,
					unit: "rows.delivered",
					quantity: 120,
					idempotencyKey: keyA,
					source: "shared-subgraphs",
				},
				{
					accountId: acctB,
					unit: "rows.delivered",
					quantity: 45,
					idempotencyKey: keyB,
					source: "shared-subgraphs",
				},
			],
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			results: Array<{
				status: string;
				accountId: string;
				unit: string;
				idempotencyKey: string;
			}>;
		};
		expect(body.results).toHaveLength(2);
		expect(body.results[0]).toMatchObject({
			status: "ok",
			accountId: acctA,
			unit: "rows.delivered",
			idempotencyKey: keyA,
		});
		expect(body.results[1]).toMatchObject({
			status: "ok",
			accountId: acctB,
			unit: "rows.delivered",
			idempotencyKey: keyB,
		});

		const replay = await post("/internal/meters", {
			items: [
				{
					accountId: acctA,
					unit: "rows.delivered",
					quantity: 120,
					idempotencyKey: keyA,
				},
			],
		});
		expect(replay.status).toBe(200);
	});

	test("rejects missing or invalid workload host key", async () => {
		const res = await post(
			"/internal/meters",
			{
				items: [
					{
						accountId: crypto.randomUUID(),
						unit: "rows.delivered",
						quantity: 1,
						idempotencyKey: crypto.randomUUID(),
					},
				],
			},
			"wrong-key",
		);
		expect(res.status).toBe(401);
	});

	test("/internal/accounts/credits returns read_ok and read_stop_reason honoring free rows allowance and spend cap", async () => {
		const freeUnderAllowance = await seedAccount();
		const freePastAllowance = await seedAccount();
		const capped = await seedAccount();
		const credited = await seedAccount();
		const internal = await seedAccount({ internal: true });

		await post("/internal/meters", {
			items: [
				{
					accountId: freePastAllowance,
					unit: "rows.delivered",
					quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
					idempotencyKey: `rows:${freePastAllowance}:allowance`,
				},
			],
		});

		await creditCredits(db, credited, 10_000_000n);
		await creditCredits(db, capped, 10_000_000n);
		await db
			.insertInto("account_spend_caps")
			.values({ account_id: capped, monthly_cap_cents: 100 })
			.execute();
		await recordCreditsSpend(db, capped, 1_500_000n);

		const res = await post("/internal/accounts/credits", {
			account_ids: [
				freeUnderAllowance,
				freePastAllowance,
				capped,
				credited,
				internal,
			],
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as Record<
			string,
			{
				ok: boolean;
				reason: string | null;
				read_ok: boolean;
				read_stop_reason: string | null;
			}
		>;

		expect(body[freeUnderAllowance]).toMatchObject({
			ok: false,
			reason: "credits",
			read_ok: true,
			read_stop_reason: null,
		});
		expect(body[freePastAllowance]).toMatchObject({
			ok: false,
			reason: "credits",
			read_ok: false,
			read_stop_reason: "credits",
		});
		expect(body[capped]).toMatchObject({
			ok: false,
			reason: "cap",
			read_ok: false,
			read_stop_reason: "cap",
		});
		expect(body[credited]).toMatchObject({
			ok: true,
			reason: null,
			read_ok: true,
			read_stop_reason: null,
		});
		expect(body[internal]).toMatchObject({
			ok: true,
			reason: null,
			read_ok: true,
			read_stop_reason: null,
		});
	});
});
