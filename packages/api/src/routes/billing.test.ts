import { afterAll, describe, expect, test } from "bun:test";
import { grantCredits, meter } from "@secondlayer/platform/billing/meter";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "@secondlayer/platform/billing/prices";
import {
	creditCredits,
	recordCreditsSpend,
	setCreditRefill,
} from "@secondlayer/platform/db/queries/account-credits";
import {
	getCaps,
	upsertCaps,
} from "@secondlayer/platform/db/queries/account-spend-caps";
import { insertFailedRequest } from "@secondlayer/platform/db/queries/api-failed-requests";
import { upsertStackStates } from "@secondlayer/platform/db/queries/hosted-stack-state";
import { getDb } from "@secondlayer/shared/db";
import { Hono, type MiddlewareHandler } from "hono";
import type Stripe from "stripe";
import { errorHandler } from "../middleware/error.ts";
import billingRouter, {
	type StripeClient,
	createCreditsCheckoutSession,
	createPlanSession,
	ensureStripeCustomer,
	isCreditPack,
	isTopupUsd,
	parseCapsInput,
	parsePlanInput,
	parseRefillInput,
	isResourceMissing,
	rowsAllowance,
	rowsBySource,
} from "./billing.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const db = HAS_DB ? getDb() : (null as never);

// Track seeded account ids for cleanup
const seededAccountIds: string[] = [];

async function makeAccount(
	email: string,
	stripeCustomerId?: string,
): Promise<Awaited<ReturnType<typeof getAccountRow>>> {
	const row = await db
		.insertInto("accounts")
		.values({ email, stripe_customer_id: stripeCustomerId ?? null })
		.returningAll()
		.executeTakeFirstOrThrow();
	seededAccountIds.push(row.id);
	return row;
}

// Re-select through the same query shape `ensureStripeCustomer` callers use,
// so the fixture matches the `AccountRow` type exactly.
async function getAccountRow(email: string) {
	return db
		.selectFrom("accounts")
		.selectAll()
		.where("email", "=", email)
		.executeTakeFirstOrThrow();
}

afterAll(async () => {
	for (const id of seededAccountIds) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

/** Build a stub Stripe client implementing only what `ensureStripeCustomer`
 * calls, with call counters so double-create regressions are caught. */
function makeStubStripe(opts: {
	retrieve: (id: string) => Promise<unknown>;
	createdCustomerId: string;
}): { stripe: StripeClient; calls: { retrieve: number; create: number } } {
	const calls = { retrieve: 0, create: 0 };
	const stripe = {
		customers: {
			retrieve: async (id: string) => {
				calls.retrieve++;
				return opts.retrieve(id);
			},
			create: async (_params: unknown) => {
				calls.create++;
				return { id: opts.createdCustomerId } as unknown as Stripe.Customer;
			},
		},
	} as unknown as StripeClient;
	return { stripe, calls };
}

describe("isCreditPack", () => {
	test("accepts the four packs", () => {
		expect(isCreditPack(10)).toBe(true);
		expect(isCreditPack(25)).toBe(true);
		expect(isCreditPack(7)).toBe(false);
	});

	test("the $250 and $500 packs are packs", () => {
		expect(isCreditPack(250)).toBe(true);
		expect(isCreditPack(500)).toBe(true);
		expect(isCreditPack(1000)).toBe(false);
	});
});

describe("isTopupUsd", () => {
	test("accepts any whole dollar from 5 to 1000", () => {
		for (const n of [5, 25, 150, 1000]) expect(isTopupUsd(n)).toBe(true);
	});

	test("rejects out-of-range, fractional and non-number amounts", () => {
		for (const n of [4, 1001, 12.5, "25", Number.NaN, null])
			expect(isTopupUsd(n)).toBe(false);
	});
});

describe("isResourceMissing", () => {
	test("matches Stripe's resource_missing code", () => {
		expect(isResourceMissing({ code: "resource_missing" })).toBe(true);
	});

	test("does not match a different error code", () => {
		expect(isResourceMissing({ code: "rate_limit" })).toBe(false);
	});

	test("does not match a plain Error with no code", () => {
		expect(isResourceMissing(new Error("boom"))).toBe(false);
	});

	test("does not match null/undefined/primitives", () => {
		expect(isResourceMissing(null)).toBe(false);
		expect(isResourceMissing(undefined)).toBe(false);
		expect(isResourceMissing("resource_missing")).toBe(false);
	});
});

describe.skipIf(!HAS_DB)("ensureStripeCustomer", () => {
	test("new customer: no stored id -> creates once and persists it", async () => {
		const email = `billing-test-new-${Date.now()}@test.invalid`;
		await makeAccount(email);
		const account = await getAccountRow(email);
		expect(account.stripe_customer_id).toBeNull();

		const { stripe, calls } = makeStubStripe({
			retrieve: async () => {
				throw new Error("should not be called — no stored id");
			},
			createdCustomerId: "cus_new_123",
		});

		const id = await ensureStripeCustomer(stripe, db, account);

		expect(id).toBe("cus_new_123");
		expect(calls.retrieve).toBe(0);
		expect(calls.create).toBe(1);

		const persisted = await getAccountRow(email);
		expect(persisted.stripe_customer_id).toBe("cus_new_123");
	});

	test("existing valid customer: reuses it, never creates", async () => {
		const email = `billing-test-valid-${Date.now()}@test.invalid`;
		await makeAccount(email, "cus_existing_valid");
		const account = await getAccountRow(email);

		const { stripe, calls } = makeStubStripe({
			retrieve: async (id) => {
				expect(id).toBe("cus_existing_valid");
				return { id, deleted: false } as unknown as Stripe.Customer;
			},
			createdCustomerId: "cus_should_not_be_created",
		});

		const id = await ensureStripeCustomer(stripe, db, account);

		expect(id).toBe("cus_existing_valid");
		expect(calls.retrieve).toBe(1);
		expect(calls.create).toBe(0);

		const persisted = await getAccountRow(email);
		expect(persisted.stripe_customer_id).toBe("cus_existing_valid");
	});

	test("existing-but-missing (retrieve throws resource_missing): recreates once", async () => {
		const email = `billing-test-missing-throw-${Date.now()}@test.invalid`;
		await makeAccount(email, "cus_stale_throws");
		const account = await getAccountRow(email);

		const { stripe, calls } = makeStubStripe({
			retrieve: async () => {
				const err = new Error("No such customer") as Error & {
					code: string;
				};
				err.code = "resource_missing";
				throw err;
			},
			createdCustomerId: "cus_recreated_via_throw",
		});

		const id = await ensureStripeCustomer(stripe, db, account);

		expect(id).toBe("cus_recreated_via_throw");
		expect(calls.retrieve).toBe(1);
		expect(calls.create).toBe(1);

		const persisted = await getAccountRow(email);
		expect(persisted.stripe_customer_id).toBe("cus_recreated_via_throw");
	});

	test("existing-but-deleted (retrieve resolves { deleted: true }): recreates once, no throw path", async () => {
		const email = `billing-test-missing-deleted-${Date.now()}@test.invalid`;
		await makeAccount(email, "cus_stale_deleted");
		const account = await getAccountRow(email);

		const { stripe, calls } = makeStubStripe({
			retrieve: async (id) =>
				({ id, deleted: true }) as unknown as Stripe.Customer,
			createdCustomerId: "cus_recreated_via_deleted",
		});

		const id = await ensureStripeCustomer(stripe, db, account);

		expect(id).toBe("cus_recreated_via_deleted");
		expect(calls.retrieve).toBe(1);
		expect(calls.create).toBe(1);

		const persisted = await getAccountRow(email);
		expect(persisted.stripe_customer_id).toBe("cus_recreated_via_deleted");
	});

	test("losing the race to a concurrent request reuses the stored customer and drops its own", async () => {
		const email = `billing-test-race-${Date.now()}@test.invalid`;
		await makeAccount(email);
		const account = await getAccountRow(email);
		const deleted: string[] = [];
		const stripe = {
			customers: {
				retrieve: async () => {
					throw new Error("no stored id yet");
				},
				// The concurrent request stores its customer while ours is created.
				create: async () => {
					await db
						.updateTable("accounts")
						.set({ stripe_customer_id: "cus_race_winner" })
						.where("id", "=", account.id)
						.execute();
					return { id: "cus_race_loser" } as unknown as Stripe.Customer;
				},
				del: async (id: string) => {
					deleted.push(id);
					return { id, deleted: true };
				},
			},
		} as unknown as StripeClient;

		const id = await ensureStripeCustomer(stripe, db, account);

		expect(id).toBe("cus_race_winner");
		expect(deleted).toEqual(["cus_race_loser"]);
		expect((await getAccountRow(email)).stripe_customer_id).toBe(
			"cus_race_winner",
		);
	});

	test("propagates a non-resource_missing retrieve error without creating", async () => {
		const email = `billing-test-other-error-${Date.now()}@test.invalid`;
		await makeAccount(email, "cus_other_error");
		const account = await getAccountRow(email);

		const { stripe, calls } = makeStubStripe({
			retrieve: async () => {
				const err = new Error("rate limited") as Error & { code: string };
				err.code = "rate_limit";
				throw err;
			},
			createdCustomerId: "cus_should_not_be_created",
		});

		await expect(ensureStripeCustomer(stripe, db, account)).rejects.toThrow(
			"rate limited",
		);
		expect(calls.retrieve).toBe(1);
		expect(calls.create).toBe(0);

		const persisted = await getAccountRow(email);
		expect(persisted.stripe_customer_id).toBe("cus_other_error");
	});
});

describe.skipIf(!HAS_DB)("GET /usage", () => {
	function appFor(accountId?: string) {
		const a = new Hono();
		const setAccountId: MiddlewareHandler = async (c, next) => {
			if (accountId) c.set("accountId", accountId);
			await next();
		};
		a.use("*", setAccountId);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	test("unauthenticated → 401", async () => {
		const res = await appFor().request("/usage");
		expect(res.status).toBe(401);
	});

	test("malformed month → 400", async () => {
		const email = `billing-usage-bad-month-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		const res = await appFor(account.id).request("/usage?month=2026-9");
		expect(res.status).toBe(400);
	});

	test("groups this month's ledger by unit", async () => {
		const email = `billing-usage-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);
		const now = new Date("2026-09-24T12:00:00.000Z");
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 2,
			source: "test",
			idempotencyKey: `usage-test-${account.id}-1`,
			occurredAt: now,
		});
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition.events",
			quantity: 1,
			source: "test",
			idempotencyKey: `usage-test-${account.id}-2`,
			occurredAt: now,
		});

		const res = await appFor(account.id).request("/usage?month=2026-09");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			month: string;
			usage: Array<{ unit: string; quantity: string; usdMicros: string }>;
		};
		expect(body.month).toBe("2026-09");
		const byUnit = new Map(body.usage.map((u) => [u.unit, u]));
		expect(byUnit.get("archive.partition")?.usdMicros).toBe("100000");
		expect(byUnit.get("archive.partition.events")?.usdMicros).toBe("150000");
	});

	test("a debited: false charge shows up as unpaidUsdMicros, not folded into the paid total", async () => {
		const email = `billing-usage-unpaid-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		// No credits: the charge lands with debited: false.
		const now = new Date("2026-09-24T12:00:00.000Z");
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 1,
			source: "test",
			idempotencyKey: `unpaid-${account.id}`,
			occurredAt: now,
		});

		const res = await appFor(account.id).request("/usage?month=2026-09");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			usage: Array<{
				unit: string;
				quantity: string;
				usdMicros: string;
				unpaidUsdMicros: string;
			}>;
		};
		const row = body.usage.find((u) => u.unit === "archive.partition");
		// usdMicros still sums every row regardless of debited — unchanged
		// behavior; unpaidUsdMicros is the additive new field.
		expect(row?.usdMicros).toBe("50000");
		expect(row?.unpaidUsdMicros).toBe("50000");
	});

	type UsageResponseBody = {
		month: string;
		usage: Array<{ unit: string; quantity: string; usdMicros: string }>;
		daily: Array<{ date: string; unit: string; usdMicros: string }>;
		burn: { rateDayUsdMicros: string; windowHours: number };
		service: {
			stack: string;
			state: "running" | "stopped" | "none";
			lastChargedAt: string | null;
			memory24h: Array<{
				hour: string;
				billedGb: number;
				observedGb: number | null;
			}>;
		};
	};

	test("service reports the stack the workload host last reported, and keeps the three-value state", async () => {
		const email = `billing-usage-svc-running-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);
		await upsertStackStates(db, [
			{
				accountId: account.id,
				state: "running",
				stopReason: null,
				observedAt: new Date(),
			},
		]);
		await meter(db, {
			accountId: account.id,
			unit: "memory.gb_hour",
			quantity: 0.5,
			observedQuantity: 0.3,
			source: "test",
			idempotencyKey: `svc-running-${account.id}`,
			occurredAt: new Date(Date.now() - 30 * 60 * 1000),
		});

		const res = await appFor(account.id).request("/usage");
		expect(res.status).toBe(200);
		const body = (await res.json()) as UsageResponseBody;
		expect(body.service.stack).toBe("running");
		expect(body.service.state).toBe("running");
		expect(body.service.lastChargedAt).not.toBeNull();
		expect(body.service.memory24h.length).toBeGreaterThan(0);
		expect(body.service.memory24h[0]?.observedGb).toBeCloseTo(0.3, 6);
	});

	test("an idle stop is stack stopped_idle, and stale ledger heartbeats do not make it running", async () => {
		const email = `billing-usage-svc-stopped-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);
		await upsertStackStates(db, [
			{
				accountId: account.id,
				state: "stopped",
				stopReason: "idle",
				observedAt: new Date(),
			},
		]);
		await meter(db, {
			accountId: account.id,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "test",
			idempotencyKey: `svc-stopped-${account.id}`,
			occurredAt: new Date(Date.now() - 10 * 60 * 1000),
		});

		const res = await appFor(account.id).request("/usage");
		const body = (await res.json()) as UsageResponseBody;
		expect(body.service.stack).toBe("stopped_idle");
		expect(body.service.state).toBe("stopped");
	});

	test("service.state is none with no memory.gb_hour history", async () => {
		const email = `billing-usage-svc-none-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);

		const res = await appFor(account.id).request("/usage");
		const body = (await res.json()) as UsageResponseBody;
		expect(body.service.state).toBe("none");
		expect(body.service.stack).toBe("none");
		expect(body.service.lastChargedAt).toBeNull();
		expect(body.service.memory24h).toHaveLength(0);
	});

	test("daily groups by UTC day, splitting a charge either side of midnight", async () => {
		const email = `billing-usage-daily-midnight-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 1,
			source: "test",
			idempotencyKey: `daily-before-midnight-${account.id}`,
			occurredAt: new Date("2026-09-01T23:30:00.000Z"),
		});
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 2,
			source: "test",
			idempotencyKey: `daily-after-midnight-${account.id}`,
			occurredAt: new Date("2026-09-02T00:30:00.000Z"),
		});

		const res = await appFor(account.id).request("/usage?month=2026-09");
		const body = (await res.json()) as UsageResponseBody;
		const byDate = new Map(body.daily.map((d) => [d.date, d]));
		expect(byDate.get("2026-09-01")?.usdMicros).toBe("50000");
		expect(byDate.get("2026-09-02")?.usdMicros).toBe("100000");
	});

	test("burn excludes a charge older than the trailing 24h window", async () => {
		const email = `billing-usage-burn-window-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		await creditCredits(db, account.id, 1_000_000n);
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 10,
			source: "test",
			idempotencyKey: `burn-old-${account.id}`,
			occurredAt: new Date(Date.now() - 25 * 60 * 60 * 1000),
		});
		await meter(db, {
			accountId: account.id,
			unit: "archive.partition",
			quantity: 1,
			source: "test",
			idempotencyKey: `burn-recent-${account.id}`,
			occurredAt: new Date(Date.now() - 60 * 60 * 1000),
		});

		const res = await appFor(account.id).request("/usage");
		const body = (await res.json()) as UsageResponseBody;
		// 1 partition x 50,000µ$ = 50,000µ$; the 10-partition charge 25h ago must not count.
		expect(body.burn.rateDayUsdMicros).toBe("50000");
		expect(body.burn.windowHours).toBe(24);
	});
});

describe.skipIf(!HAS_DB)("GET/PUT /alerts", () => {
	function appFor(accountId?: string) {
		const a = new Hono();
		const setAccountId: MiddlewareHandler = async (c, next) => {
			if (accountId) c.set("accountId", accountId);
			// Billing writes are session-only.
			c.set("session", { id: "session-fixture" });
			await next();
		};
		a.use("*", setAccountId);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	test("GET unauthenticated → 401", async () => {
		const res = await appFor().request("/alerts");
		expect(res.status).toBe(401);
	});

	test("PUT unauthenticated → 401", async () => {
		const res = await appFor().request("/alerts", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ notify7d: false }),
		});
		expect(res.status).toBe(401);
	});

	test("GET with no row yet defaults both alerts on", async () => {
		const email = `billing-alerts-default-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		const res = await appFor(account.id).request("/alerts");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { notify7d: boolean; notify2d: boolean };
		expect(body).toEqual({ notify7d: true, notify2d: true });
	});

	test("PUT one field leaves the other untouched, then GET reflects it", async () => {
		const email = `billing-alerts-put-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);

		const put = await appFor(account.id).request("/alerts", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ notify7d: false }),
		});
		expect(put.status).toBe(200);
		expect(await put.json()).toEqual({ notify7d: false, notify2d: true });

		const get = await appFor(account.id).request("/alerts");
		expect(await get.json()).toEqual({ notify7d: false, notify2d: true });
	});

	test("PUT a non-boolean value → 400", async () => {
		const email = `billing-alerts-bad-value-${Date.now()}@test.invalid`;
		const account = await makeAccount(email);
		const res = await appFor(account.id).request("/alerts", {
			method: "PUT",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ notify2d: "yes" }),
		});
		expect(res.status).toBe(400);
	});
});

describe.skipIf(!HAS_DB)("GET /credits", () => {
	function appFor(accountId?: string) {
		const a = new Hono();
		const setAccountId: MiddlewareHandler = async (c, next) => {
			if (accountId) c.set("accountId", accountId);
			await next();
		};
		a.use("*", setAccountId);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	test("unauthenticated → 401", async () => {
		const res = await appFor().request("/credits");
		expect(res.status).toBe(401);
	});

	test("lists a grant with a positive amount", async () => {
		const account = await makeAccount(
			`billing-credits-grant-${Date.now()}@test.invalid`,
		);
		await grantCredits(db, {
			accountId: account.id,
			usdMicros: 5_000_000n,
			source: "sentinel:starter",
			idempotencyKey: `credits-route-${account.id}`,
			occurredAt: new Date("2026-10-09T10:00:00.000Z"),
		});
		const res = await appFor(account.id).request("/credits");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			credits: [
				{
					occurredAt: "2026-10-09T10:00:00.000Z",
					kind: "grant",
					source: "sentinel:starter",
					usdMicros: "5000000",
				},
			],
		});
	});
});

describe("rowsBySource", () => {
	test("sums rows and calls across days per source, ordered by source", () => {
		const day = (
			date: string,
			source: string,
			rows: number,
			calls: number,
		) => ({
			date,
			source,
			rows,
			calls,
		});
		expect(
			rowsBySource([
				day("2026-10-10", "streams", 5, 1),
				day("2026-10-10", "index", 10, 1),
				day("2026-10-11", "streams", 7, 2),
				day("2026-10-11", "index", 20, 1),
			]),
		).toEqual([
			{ source: "index", rows: 30, calls: 2 },
			{ source: "streams", rows: 12, calls: 3 },
		]);
	});

	test("is empty with no days", () => {
		expect(rowsBySource([])).toEqual([]);
	});
});

describe("rowsAllowance", () => {
	const now = new Date("2026-10-15T12:00:00.000Z");
	const day = (date: string, rows: number, paidRows = 0) => ({
		date,
		rows,
		paidRows,
		paidUsdMicros: String(paidRows),
	});

	test("exhaustedOn is the first day the running total reaches the allowance", () => {
		const allowance = rowsAllowance(
			[
				day("2026-10-02", 1_200_000),
				day("2026-10-06", 800_000),
				day("2026-10-07", 50, 50),
			],
			now,
		);
		expect(allowance.exhaustedOn).toBe("2026-10-06");
		expect(allowance.usedThisMonth).toBe(2_000_050);
		expect(allowance.paidRowsThisMonth).toBe(50);
		expect(allowance.paidUsdMicrosThisMonth).toBe("50");
		expect(allowance.resetsOn).toBe("2026-11-01");
		expect(allowance.monthly).toBe(ROWS_DELIVERED_MONTHLY_ALLOWANCE);
	});

	test("ignores last month's days and stays null under the allowance", () => {
		const allowance = rowsAllowance(
			[day("2026-09-30", 2_000_000, 1_000_000), day("2026-10-03", 10)],
			now,
		);
		expect(allowance.exhaustedOn).toBeNull();
		expect(allowance.usedThisMonth).toBe(10);
		expect(allowance.paidRowsThisMonth).toBe(0);
	});
});

describe.skipIf(!HAS_DB)("GET /rows", () => {
	function appFor(accountId?: string) {
		const a = new Hono();
		const setAccountId: MiddlewareHandler = async (c, next) => {
			if (accountId) c.set("accountId", accountId);
			await next();
		};
		a.use("*", setAccountId);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	type RowsBody = {
		allowance: {
			usedThisMonth: number;
			exhaustedOn: string | null;
			paidRowsThisMonth: number;
		};
		daily: Array<{ source: string; rows: number; paidRows: number }>;
		bySource: Array<{ source: string; rows: number; calls: number }>;
		histogram: Array<{ bucket: string; calls: number }>;
		errors: Array<{ status: number; path: string; count: number }>;
	};

	test("unauthenticated → 401", async () => {
		const res = await appFor().request("/rows");
		expect(res.status).toBe(401);
	});

	test("an account that crossed the allowance reports exhaustedOn and paid rows", async () => {
		const account = await makeAccount(
			`billing-rows-over-${Date.now()}@test.invalid`,
		);
		await meter(db, {
			accountId: account.id,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "index",
			idempotencyKey: `rows-route-a-${account.id}`,
		});
		await meter(db, {
			accountId: account.id,
			unit: "rows.delivered",
			quantity: 25,
			source: "streams",
			idempotencyKey: `rows-route-b-${account.id}`,
		});

		const res = await appFor(account.id).request("/rows");
		expect(res.status).toBe(200);
		const body = (await res.json()) as RowsBody;
		expect(body.allowance.exhaustedOn).toBe(
			new Date().toISOString().slice(0, 10),
		);
		expect(body.allowance.usedThisMonth).toBe(
			ROWS_DELIVERED_MONTHLY_ALLOWANCE + 25,
		);
		expect(body.allowance.paidRowsThisMonth).toBe(25);
		expect(body.bySource.map((s) => s.source)).toEqual(["index", "streams"]);
		expect(body.histogram).toHaveLength(5);
	});

	test("an account under the allowance has exhaustedOn null", async () => {
		const account = await makeAccount(
			`billing-rows-under-${Date.now()}@test.invalid`,
		);
		await meter(db, {
			accountId: account.id,
			unit: "rows.delivered",
			quantity: 42,
			source: "index",
			idempotencyKey: `rows-route-under-${account.id}`,
		});
		const res = await appFor(account.id).request("/rows");
		const body = (await res.json()) as RowsBody;
		expect(body.allowance.exhaustedOn).toBeNull();
		expect(body.allowance.usedThisMonth).toBe(42);
		expect(body.daily[0]?.paidRows).toBe(0);
	});

	test("includes the account's own failed requests from the last 24h", async () => {
		const account = await makeAccount(
			`billing-rows-errors-${Date.now()}@test.invalid`,
		);
		for (const n of [1, 2]) {
			await insertFailedRequest(db, {
				request_id: `rows-route-err-${n}-${account.id}`,
				account_id: account.id,
				method: "GET",
				path: "/v1/index/ft-transfers",
				status: 404,
				code: "NOT_FOUND",
				message: "nope",
				query: {},
				origin: null,
			});
		}
		const res = await appFor(account.id).request("/rows");
		const body = (await res.json()) as RowsBody;
		expect(body.errors).toHaveLength(1);
		expect(body.errors[0]).toMatchObject({
			status: 404,
			path: "/v1/index/ft-transfers",
			count: 2,
		});
	});
});

describe.skipIf(!HAS_DB)("spend cap routes", () => {
	function appFor(accountId: string) {
		const a = new Hono();
		const setAccountId: MiddlewareHandler = async (c, next) => {
			c.set("accountId", accountId);
			// Billing writes are session-only.
			c.set("session", { id: "session-fixture" });
			await next();
		};
		a.use("*", setAccountId);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	type CapsBody = {
		monthlyCapCents: number | null;
		frozenAt: string | null;
		alertSentAt: string | null;
	};

	async function patchCap(
		accountId: string,
		monthlyCapCents: number | null,
	): Promise<CapsBody> {
		const res = await appFor(accountId).request("/caps", {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ monthlyCapCents }),
		});
		expect(res.status).toBe(200);
		return (await res.json()) as CapsBody;
	}

	test("clearing the cap unfreezes the account and re-arms its emails", async () => {
		const account = await makeAccount(`caps-clear-${Date.now()}@test.invalid`);
		await upsertCaps(db, account.id, {
			monthly_cap_cents: 100,
			frozen_at: new Date("2026-11-01T00:00:00Z"),
			alert_sent_at: new Date("2026-11-01T00:00:00Z"),
		});

		const body = await patchCap(account.id, null);
		expect(body.monthlyCapCents).toBeNull();
		expect(body.frozenAt).toBeNull();
		expect(body.alertSentAt).toBeNull();
		const caps = await getCaps(db, account.id);
		expect(caps?.frozen_at).toBeNull();
		expect(caps?.alert_sent_at).toBeNull();
	});

	test("lowering the cap re-arms its emails too", async () => {
		const account = await makeAccount(`caps-lower-${Date.now()}@test.invalid`);
		await upsertCaps(db, account.id, {
			monthly_cap_cents: 1_000,
			alert_sent_at: new Date("2026-11-01T00:00:00Z"),
		});
		await patchCap(account.id, 500);
		expect((await getCaps(db, account.id))?.alert_sent_at).toBeNull();
	});

	test("frozenAt is set while spend sits at the cap, with no daily check needed, and clears when the cap is raised", async () => {
		const account = await makeAccount(
			`caps-derived-${Date.now()}@test.invalid`,
		);
		await upsertCaps(db, account.id, { monthly_cap_cents: 100 });
		// 100 cents = 1,000,000 micros: spend exactly at the cap.
		await recordCreditsSpend(db, account.id, 1_000_000n);

		const frozen = await appFor(account.id).request("/caps");
		expect(((await frozen.json()) as CapsBody).frozenAt).not.toBeNull();

		const raised = await patchCap(account.id, 101);
		expect(raised.frozenAt).toBeNull();
	});

	test("a leftover frozen_at on an account under its cap is not reported as frozen", async () => {
		const account = await makeAccount(`caps-stale-${Date.now()}@test.invalid`);
		await upsertCaps(db, account.id, {
			monthly_cap_cents: 100,
			frozen_at: new Date("2026-01-01T00:00:00Z"),
		});
		const res = await appFor(account.id).request("/caps");
		expect(((await res.json()) as CapsBody).frozenAt).toBeNull();
	});
});

describe.skipIf(!HAS_DB)("createCreditsCheckoutSession", () => {
	test("creates a card-only payment session for the amount in cents", async () => {
		const account = await makeAccount(
			`checkout-card-${Date.now()}@test.invalid`,
			"cus_checkout_card",
		);
		const created: Stripe.Checkout.SessionCreateParams[] = [];
		const stripe = {
			customers: { retrieve: async (id: string) => ({ id }) },
			checkout: {
				sessions: {
					create: async (params: Stripe.Checkout.SessionCreateParams) => {
						created.push(params);
						return { url: "https://checkout.stripe.test/s" };
					},
				},
			},
		} as unknown as StripeClient;

		const url = await createCreditsCheckoutSession({
			stripe,
			db,
			account,
			usd: 25,
			successUrl: "https://example.test/ok",
			cancelUrl: "https://example.test/no",
		});

		expect(url).toBe("https://checkout.stripe.test/s");
		expect(created).toHaveLength(1);
		expect(created[0]?.payment_method_types).toEqual(["card"]);
		expect(created[0]?.mode).toBe("payment");
		expect(created[0]?.line_items?.[0]?.price_data?.unit_amount).toBe(2_500);
	});
});

describe("parsePlanInput", () => {
	test("accepts each paid plan on each interval", () => {
		for (const plan of ["production", "contract_state"] as const) {
			for (const interval of ["month", "year"] as const) {
				expect(parsePlanInput({ plan, interval })).toEqual({
					ok: true,
					plan,
					interval,
				});
			}
		}
	});

	test("refuses anything else", () => {
		expect(parsePlanInput(null)).toEqual({ ok: false });
		expect(parsePlanInput({ plan: "build", interval: "month" })).toEqual({
			ok: false,
		});
	});
});

describe.skipIf(!HAS_DB)("createPlanSession", () => {
	const secondlayerPortal = {
		id: "portal_config_secondlayer_stub",
		metadata: { product: "secondlayer" },
	};

	function planStripe(opts: {
		prices: Array<{ id: string }>;
		portalConfigurations?: Array<{
			id: string;
			metadata?: Record<string, string>;
		}>;
	}) {
		const calls = {
			priceLookups: [] as Stripe.PriceListParams[],
			checkout: [] as Stripe.Checkout.SessionCreateParams[],
			portal: [] as Stripe.BillingPortal.SessionCreateParams[],
		};
		const stripe = {
			customers: { retrieve: async (id: string) => ({ id }) },
			prices: {
				list: async (params: Stripe.PriceListParams) => {
					calls.priceLookups.push(params);
					return { data: opts.prices };
				},
			},
			checkout: {
				sessions: {
					create: async (params: Stripe.Checkout.SessionCreateParams) => {
						calls.checkout.push(params);
						return { url: "https://checkout.stripe.test/plan" };
					},
				},
			},
			billingPortal: {
				configurations: {
					list: async () => ({
						data: opts.portalConfigurations ?? [secondlayerPortal],
					}),
				},
				sessions: {
					create: async (params: Stripe.BillingPortal.SessionCreateParams) => {
						calls.portal.push(params);
						return { url: "https://billing.stripe.test/portal" };
					},
				},
			},
		} as unknown as StripeClient;
		return { stripe, calls };
	}

	const urls = {
		successUrl: "https://example.test/ok",
		cancelUrl: "https://example.test/no",
		returnUrl: "https://example.test/back",
	};

	test("starts a card-only subscription checkout on the plan's lookup key", async () => {
		const account = await makeAccount(
			`plan-checkout-${Date.now()}@test.invalid`,
			"cus_plan_checkout",
		);
		const { stripe, calls } = planStripe({ prices: [{ id: "price_stub" }] });
		const result = await createPlanSession({
			stripe,
			db,
			account,
			plan: "contract_state",
			interval: "year",
			...urls,
		});
		expect(result).toEqual({
			ok: true,
			url: "https://checkout.stripe.test/plan",
		});
		expect(calls.priceLookups[0]?.lookup_keys).toEqual([
			"secondlayer_contract_state_yearly",
		]);
		const [checkout] = calls.checkout;
		expect(checkout?.mode).toBe("subscription");
		expect(checkout?.payment_method_types).toEqual(["card"]);
		expect(checkout?.line_items).toEqual([
			{ price: "price_stub", quantity: 1 },
		]);
		expect(checkout?.subscription_data?.metadata).toEqual({
			secondlayer_account_id: account.id,
			kind: "contract_state_plan",
		});
		expect(calls.portal).toHaveLength(0);
	});

	test("a production purchase tags the subscription with the production kind", async () => {
		const account = await makeAccount(
			`plan-production-${Date.now()}@test.invalid`,
			"cus_plan_production",
		);
		const { stripe, calls } = planStripe({ prices: [{ id: "price_stub" }] });
		await createPlanSession({
			stripe,
			db,
			account,
			plan: "production",
			interval: "month",
			...urls,
		});
		expect(calls.priceLookups[0]?.lookup_keys).toEqual([
			"secondlayer_production_monthly",
		]);
		expect(calls.checkout[0]?.subscription_data?.metadata?.kind).toBe(
			"production_plan",
		);
	});

	test("an account with a plan subscription gets the billing portal", async () => {
		const account = await makeAccount(
			`plan-portal-${Date.now()}@test.invalid`,
			"cus_plan_portal",
		);
		const { stripe, calls } = planStripe({ prices: [{ id: "price_stub" }] });
		const result = await createPlanSession({
			stripe,
			db,
			account: { ...account, plan_subscription_id: "sub_existing" },
			plan: "production",
			interval: "month",
			...urls,
		});
		expect(result).toEqual({
			ok: true,
			url: "https://billing.stripe.test/portal",
		});
		expect(calls.portal).toEqual([
			{
				customer: "cus_plan_portal",
				configuration: secondlayerPortal.id,
				return_url: urls.returnUrl,
			},
		]);
		expect(calls.checkout).toHaveLength(0);
	});

	test("the portal uses the secondlayer configuration even when another product's is listed first", async () => {
		const account = await makeAccount(
			`plan-portal-select-${Date.now()}@test.invalid`,
			"cus_plan_portal_select",
		);
		const { stripe, calls } = planStripe({
			prices: [{ id: "price_stub" }],
			portalConfigurations: [
				{ id: "portal_config_default", metadata: {} },
				{ id: "portal_config_sentinel", metadata: { product: "sentinel" } },
				secondlayerPortal,
			],
		});
		await createPlanSession({
			stripe,
			db,
			account: { ...account, plan_subscription_id: "sub_existing" },
			plan: "production",
			interval: "month",
			...urls,
		});
		expect(calls.portal[0]?.configuration).toBe(secondlayerPortal.id);
	});

	test("an account with a plan subscription and no secondlayer portal reports plan_portal_missing", async () => {
		const account = await makeAccount(
			`plan-portal-missing-${Date.now()}@test.invalid`,
			"cus_plan_portal_missing",
		);
		const { stripe, calls } = planStripe({
			prices: [{ id: "price_stub" }],
			portalConfigurations: [
				{ id: "portal_config_default", metadata: {} },
				{ id: "portal_config_sentinel", metadata: { product: "sentinel" } },
			],
		});
		expect(
			await createPlanSession({
				stripe,
				db,
				account: { ...account, plan_subscription_id: "sub_existing" },
				plan: "production",
				interval: "month",
				...urls,
			}),
		).toEqual({ ok: false, error: "plan_portal_missing" });
		expect(calls.portal).toHaveLength(0);
	});

	test("a missing price reports plan_price_missing", async () => {
		const account = await makeAccount(
			`plan-missing-${Date.now()}@test.invalid`,
			"cus_plan_missing",
		);
		const { stripe, calls } = planStripe({ prices: [] });
		expect(
			await createPlanSession({
				stripe,
				db,
				account,
				plan: "production",
				interval: "year",
				...urls,
			}),
		).toEqual({ ok: false, error: "plan_price_missing" });
		expect(calls.checkout).toHaveLength(0);
	});
});

describe("billing writes are signed-in session only", () => {
	const ACCOUNT = "00000000-0000-4000-8000-000000000432";

	function appAs(opts: { session: boolean }) {
		const a = new Hono();
		const authenticate: MiddlewareHandler = async (c, next) => {
			c.set("accountId", ACCOUNT);
			if (opts.session) c.set("session", { id: "session-fixture" });
			await next();
		};
		a.use("*", authenticate);
		a.onError(errorHandler);
		a.route("/", billingRouter);
		return a;
	}

	const writes = [
		["POST", "/refill", { belowUsd: 5, packUsd: 25 }],
		["POST", "/plan", { plan: "production", interval: "month" }],
		["PATCH", "/caps", { monthlyCapCents: 100 }],
	] as const;

	for (const [method, path, body] of writes) {
		test(`an account key cannot ${method} ${path}`, async () => {
			const res = await appAs({ session: false }).request(path, {
				method,
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
			expect(res.status).toBe(403);
		});
	}

	test("an account key can still top up and set alert emails", async () => {
		const a = appAs({ session: false });
		const send = (method: string, path: string, body: unknown) =>
			a.request(path, {
				method,
				headers: { "content-type": "application/json" },
				body: JSON.stringify(body),
			});
		// Invalid bodies: refused by validation, not by the session guard.
		expect((await send("POST", "/topup", { amount: 1 })).status).toBe(400);
		expect((await send("PUT", "/alerts", { notify7d: "x" })).status).toBe(400);
	});

	function writeAs(path: string, method: string, body: unknown) {
		return appAs({ session: true }).request(path, {
			method,
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	}

	test("auto-refill refuses a threshold above the pack or above $1000", async () => {
		for (const body of [
			{ belowUsd: 1_000_000_000, packUsd: 100 },
			{ belowUsd: 26, packUsd: 25 },
			{ belowUsd: 1001, packUsd: 100 },
		]) {
			expect((await writeAs("/refill", "POST", body)).status).toBe(400);
		}
	});

	test("a plan purchase refuses an unknown plan or interval", async () => {
		for (const body of [
			{},
			{ plan: "build", interval: "month" },
			{ plan: "production", interval: "week" },
			{ plan: "production_xl", interval: "year" },
		]) {
			expect((await writeAs("/plan", "POST", body)).status).toBe(400);
		}
	});

	test("spend caps refuse negative, fractional and out-of-range values", async () => {
		for (const body of [
			{ monthlyCapCents: -1 },
			{ monthlyCapCents: 1.5 },
			{ monthlyCapCents: "100" },
			{ monthlyCapCents: 2 ** 40 },
			{ alertThresholdPct: 0 },
			{ alertThresholdPct: 101 },
		]) {
			expect((await writeAs("/caps", "PATCH", body)).status).toBe(400);
		}
	});
});

describe("parseRefillInput", () => {
	test("accepts off, and a threshold at or below the pack", () => {
		expect(parseRefillInput({ belowUsd: null })).toMatchObject({
			ok: true,
			belowUsdMicros: null,
		});
		expect(parseRefillInput({ belowUsd: 5, packUsd: 25 })).toMatchObject({
			ok: true,
			belowUsdMicros: 5_000_000n,
			packUsd: 25,
		});
		expect(parseRefillInput({ belowUsd: 25, packUsd: 25 })).toMatchObject({
			ok: true,
		});
		expect(parseRefillInput({ belowUsd: 5 })).toMatchObject({
			ok: true,
			packUsd: 25,
		});
	});

	test("accepts the $250 and $500 packs with a threshold up to the pack", () => {
		expect(parseRefillInput({ belowUsd: 100, packUsd: 250 })).toMatchObject({
			ok: true,
			packUsd: 250,
		});
		expect(parseRefillInput({ belowUsd: 500, packUsd: 500 })).toMatchObject({
			ok: true,
			belowUsdMicros: 500_000_000n,
		});
	});

	test("refuses a threshold above the pack, above $1000, or below $1", () => {
		for (const body of [
			{ belowUsd: 26, packUsd: 25 },
			{ belowUsd: 1e9, packUsd: 100 },
			{ belowUsd: 0.5 },
			{ belowUsd: Number.NaN },
			{ belowUsd: 5, packUsd: 7 },
		]) {
			expect(parseRefillInput(body).ok, JSON.stringify(body)).toBe(false);
		}
	});
});

describe("parseCapsInput", () => {
	test("accepts a whole-cent cap, clearing it, and a threshold", () => {
		expect(parseCapsInput({ monthlyCapCents: 0 })).toMatchObject({ ok: true });
		expect(parseCapsInput({ monthlyCapCents: null })).toMatchObject({
			ok: true,
			monthlyCapCents: null,
		});
		expect(parseCapsInput({ alertThresholdPct: 80 })).toMatchObject({
			ok: true,
		});
		expect(parseCapsInput({})).toMatchObject({ ok: true });
	});

	test("refuses a negative, fractional or non-number cap", () => {
		for (const body of [
			{ monthlyCapCents: -5 },
			{ monthlyCapCents: 0.5 },
			{ monthlyCapCents: "10" },
			{ alertThresholdPct: 0 },
		]) {
			expect(parseCapsInput(body).ok, JSON.stringify(body)).toBe(false);
		}
	});
});

describe.skipIf(!HAS_DB)("billing thresholds in the database", () => {
	test("a negative refill threshold or spend cap cannot be stored", async () => {
		const account = await makeAccount(`nonnegative-${Date.now()}@test.invalid`);
		await expect(
			setCreditRefill(db, account.id, {
				belowUsdMicros: -1n,
				packUsd: 25,
			}),
		).rejects.toThrow();
		await expect(
			upsertCaps(db, account.id, { monthly_cap_cents: -1 }),
		).rejects.toThrow();
	});

	test("GET /api/billing/usage rejects out-of-range month values with 400", async () => {
		const account = await makeAccount(`month-val-${Date.now()}@test.invalid`);
		const app = new Hono<{ Variables: { accountId: string } }>();
		app.onError(errorHandler);
		app.use("*", async (c, next) => {
			c.set("accountId", account.id);
			await next();
		});
		app.route("/api/billing", billingRouter);

		for (const bad of [
			"2026-00",
			"2026-13",
			"2026-99",
			"0000-01",
			"not-a-month",
		]) {
			const res = await app.request(`/api/billing/usage?month=${bad}`);
			expect(res.status, bad).toBe(400);
		}
	});
});
