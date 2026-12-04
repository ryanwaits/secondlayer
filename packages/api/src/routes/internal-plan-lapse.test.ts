import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { errorHandler } from "../middleware/error.ts";
import creditsRouter from "./internal-accounts-credits.ts";
import planLapseRouter from "./internal-plan-lapse.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const HOST_KEY = "plan-lapse-test-host-key";
const PENDING_AT = new Date("2026-12-01T00:00:00.000Z");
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
	root.route("/internal/accounts/credits", creditsRouter);
	root.route("/internal/accounts/plan-lapse", planLapseRouter);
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

async function lapsedAccount(
	overrides: { plan?: "build" | "contract_state"; internal?: boolean } = {},
) {
	const id = crypto.randomUUID();
	seeded.push(id);
	await db
		.insertInto("accounts")
		.values({
			id,
			email: `plan-lapse-${id}@test.invalid`,
			plan: overrides.plan ?? "build",
			internal: overrides.internal ?? false,
			plan_lapse_pending_at: PENDING_AT,
		})
		.execute();
	return id;
}

async function pendingOf(id: string) {
	const row = await db
		.selectFrom("accounts")
		.select("plan_lapse_pending_at")
		.where("id", "=", id)
		.executeTakeFirstOrThrow();
	return row.plan_lapse_pending_at?.toISOString() ?? null;
}

describe.skipIf(!HAS_DB)("plan lapse internal routes", () => {
	test("the credits poll reports a pending lapse only while the effective plan is off contract state", async () => {
		const lapsed = await lapsedAccount();
		const back = await lapsedAccount({ plan: "contract_state" });
		const internal = await lapsedAccount({ internal: true });
		const res = await post("/internal/accounts/credits", {
			account_ids: [lapsed, back, internal],
		});
		expect(res.status).toBe(200);
		const body = (await res.json()) as Record<
			string,
			{ plan_lapse_pending_at?: string }
		>;
		expect(body[lapsed]?.plan_lapse_pending_at).toBe(PENDING_AT.toISOString());
		expect(body[back]?.plan_lapse_pending_at).toBeUndefined();
		expect(body[internal]?.plan_lapse_pending_at).toBeUndefined();
	});

	test("a report without the workload host key is refused", async () => {
		const id = await lapsedAccount();
		const res = await post(
			"/internal/accounts/plan-lapse",
			{
				account_id: id,
				pending_at: PENDING_AT.toISOString(),
				paused: [],
				stopped: [],
			},
			"wrong-key",
		);
		expect(res.status).toBe(401);
		expect(await pendingOf(id)).toBe(PENDING_AT.toISOString());
	});

	test("a report clears the lapse once and a repeat clears nothing", async () => {
		const id = await lapsedAccount();
		const report = {
			account_id: id,
			pending_at: PENDING_AT.toISOString(),
			paused: [{ id: crypto.randomUUID(), name: "state-hook" }],
			stopped: ["state-subgraph"],
		};
		const first = await post("/internal/accounts/plan-lapse", report);
		expect(await first.json()).toEqual({ cleared: true });
		expect(await pendingOf(id)).toBeNull();

		const second = await post("/internal/accounts/plan-lapse", report);
		expect(await second.json()).toEqual({ cleared: false });
	});

	test("a report for an older lapse leaves a newer one pending", async () => {
		const id = await lapsedAccount();
		const res = await post("/internal/accounts/plan-lapse", {
			account_id: id,
			pending_at: "2026-11-01T00:00:00.000Z",
			paused: [],
			stopped: [],
		});
		expect(await res.json()).toEqual({ cleared: false });
		expect(await pendingOf(id)).toBe(PENDING_AT.toISOString());
	});
});
