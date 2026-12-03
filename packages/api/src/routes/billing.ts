import {
	PLAN_INTERVALS,
	PLAN_PRICE_LOOKUP_KEYS,
	type PlanInterval,
	ROWS_DELIVERED_MONTHLY_ALLOWANCE,
} from "@secondlayer/platform/billing/prices";
import {
	getBalanceAlerts,
	upsertBalanceAlerts,
} from "@secondlayer/platform/db/queries/account-balance-alerts";
import {
	accountSpendState,
	getCreditRefill,
	getCredits,
	getMonthlyCreditsSpend,
	setCreditRefill,
} from "@secondlayer/platform/db/queries/account-credits";
import {
	getCaps,
	upsertCaps,
} from "@secondlayer/platform/db/queries/account-spend-caps";
import {
	getAccountById,
	setStripeCustomerId,
} from "@secondlayer/platform/db/queries/accounts";
import {
	READ_PATH_PREFIXES,
	failedRequestsByPath,
} from "@secondlayer/platform/db/queries/api-failed-requests";
import { legacyServiceState } from "@secondlayer/platform/db/queries/hosted-stack-state";
import {
	type RowsDay,
	burnRateUsdMicros,
	creditsAdded,
	dailySpendForMonth,
	hostedStackSnapshot,
	monthBounds,
	rowsDaily,
	rowsHourlyToday,
	rowsPerCallHistogram,
	usageForMonth,
} from "@secondlayer/platform/db/queries/usage-ledger";
import { logger } from "@secondlayer/shared";
import { type Database, getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import type { Kysely } from "kysely";
import { z } from "zod";
import { sessionOnly } from "../auth/session-only.ts";
import { getAccountId } from "../lib/ownership.ts";
import { getStripeOrNull } from "../lib/stripe.ts";
import { InvalidJSONError } from "../middleware/error.ts";

const app = new Hono();

/** Prepaid archive-credit packs (USD). Min $10 — card fees make sub-$10 lossy. */
export const CREDIT_PACKS_USD = [10, 25, 50, 100, 250, 500] as const;
export type CreditPackUsd = (typeof CREDIT_PACKS_USD)[number];

export function isCreditPack(n: number): n is CreditPackUsd {
	return (CREDIT_PACKS_USD as readonly number[]).includes(n);
}

/** A top-up: any whole-dollar amount in this range (the packs are inside it). Below $5 the card fee
 *  takes too large a share. Used by the signed-in `/topup` route. */
export const TOPUP_MIN_USD = 5;
export const TOPUP_MAX_USD = 1000;
export function isTopupUsd(n: unknown): n is number {
	return (
		typeof n === "number" &&
		Number.isInteger(n) &&
		n >= TOPUP_MIN_USD &&
		n <= TOPUP_MAX_USD
	);
}

/** The most a refill threshold can be: a refill that fires above the pack it
 *  buys would charge the saved card on every check. */
const REFILL_BELOW_MAX_USD = 1000;

const refillSchema = z
	.object({
		belowUsd: z.coerce
			.number()
			.finite("belowUsd must be a number")
			.min(1, "belowUsd must be at least 1")
			.max(
				REFILL_BELOW_MAX_USD,
				`belowUsd must be at most ${REFILL_BELOW_MAX_USD}`,
			),
		packUsd: z.coerce
			.number()
			.default(25)
			.refine(isCreditPack, {
				message: `packUsd must be one of ${CREDIT_PACKS_USD.join(", ")}`,
			}),
	})
	.refine((v) => v.belowUsd <= v.packUsd, {
		message: "belowUsd must not exceed packUsd",
		path: ["belowUsd"],
	});

export function parseRefillInput(body: {
	belowUsd?: unknown;
	packUsd?: unknown;
}):
	| {
			ok: true;
			belowUsd: number | null;
			belowUsdMicros: bigint | null;
			packUsd: number | null;
	  }
	| { ok: false; error: string } {
	if (body.belowUsd === null) {
		return { ok: true, belowUsd: null, belowUsdMicros: null, packUsd: null };
	}
	const parsed = refillSchema.safeParse(body);
	if (!parsed.success) {
		return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid" };
	}
	const { belowUsd, packUsd } = parsed.data;
	return {
		ok: true,
		belowUsd,
		belowUsdMicros: BigInt(Math.round(belowUsd * 1_000_000)),
		packUsd,
	};
}

/** `account_spend_caps.monthly_cap_cents` is an int4. */
const INT4_MAX = 2_147_483_647;

const capsSchema = z.object({
	monthlyCapCents: z
		.union([
			z
				.number("monthlyCapCents must be a whole number of cents or null")
				.int("monthlyCapCents must be a whole number of cents or null")
				.min(0, "monthlyCapCents must not be negative")
				.max(INT4_MAX, "monthlyCapCents is too large"),
			z.null(),
		])
		.optional(),
	alertThresholdPct: z
		.number("alertThresholdPct must be between 1 and 100")
		.int("alertThresholdPct must be between 1 and 100")
		.min(1, "alertThresholdPct must be between 1 and 100")
		.max(100, "alertThresholdPct must be between 1 and 100")
		.optional(),
});

export function parseCapsInput(
	body: unknown,
):
	| { ok: true; monthlyCapCents?: number | null; alertThresholdPct?: number }
	| { ok: false; error: string } {
	const parsed = capsSchema.safeParse(body);
	if (!parsed.success) {
		return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid" };
	}
	return { ok: true, ...parsed.data };
}

/**
 * Write the monthly spend cap (`null` clears it). Any change of the cap
 * re-arms its emails (`frozen_at`, `alert_sent_at`): the owner set a new
 * limit, so the next crossing of it alerts again. Whether the account is
 * capped is never read from those marks; it is derived from spend
 * (`accountSpendState`). Shared by `PATCH /api/billing/caps`.
 */
export async function applyMonthlyCap(
	db: Kysely<Database>,
	accountId: string,
	monthlyCapCents: number | null,
	extra: Parameters<typeof upsertCaps>[2] = {},
) {
	const patch: Parameters<typeof upsertCaps>[2] = {
		...extra,
		monthly_cap_cents: monthlyCapCents,
	};
	const existing = await getCaps(db, accountId);
	if ((existing?.monthly_cap_cents ?? null) !== monthlyCapCents) {
		patch.frozen_at = null;
		patch.alert_sent_at = null;
	}
	return upsertCaps(db, accountId, patch);
}

async function capsBody(
	db: Kysely<Database>,
	accountId: string,
	caps: Awaited<ReturnType<typeof getCaps>>,
) {
	const { overCap } = await accountSpendState(db, accountId);
	return {
		monthlyCapCents: caps?.monthly_cap_cents ?? null,
		alertThresholdPct: caps?.alert_threshold_pct ?? 80,
		frozenAt: overCap ? (caps?.frozen_at ?? new Date()) : null,
		alertSentAt: caps?.alert_sent_at ?? null,
	};
}

function dashboardBaseUrl(): string {
	return process.env.DASHBOARD_URL ?? "https://secondlayer.tools";
}

export type StripeClient = NonNullable<ReturnType<typeof getStripeOrNull>>;
type AccountRow = NonNullable<Awaited<ReturnType<typeof getAccountById>>>;

/** Stripe's `resource_missing` 400 — the stored customer id no longer exists
 * under the active key (deleted, or minted under a different key, e.g. a
 * test-mode id left over after a test→live flip). */
export function isResourceMissing(err: unknown): boolean {
	return (
		typeof err === "object" &&
		err !== null &&
		(err as { code?: unknown }).code === "resource_missing"
	);
}

/**
 * Lazy Stripe customer — first billing action materializes + persists it.
 *
 * Also self-heals a stale stored id: if the column holds a customer the active
 * key can't resolve (Stripe 404s `retrieve`, or returns a deleted customer),
 * we mint a fresh one and overwrite the column. Guards the test→live key flip
 * footgun where pre-flip test-mode `cus_` ids would otherwise 400 every
 * downstream call forever.
 */
export async function ensureStripeCustomer(
	stripe: StripeClient,
	db: ReturnType<typeof getDb>,
	account: AccountRow,
): Promise<string> {
	const existing = account.stripe_customer_id;
	if (existing) {
		try {
			const customer = await stripe.customers.retrieve(existing);
			// A deleted customer resolves to `{ deleted: true }` rather than
			// throwing — treat it as missing and recreate.
			if (!("deleted" in customer && customer.deleted)) return existing;
		} catch (err) {
			if (!isResourceMissing(err)) throw err;
		}
		logger.warn("Recreating stale Stripe customer", {
			accountId: account.id,
			staleCustomerId: existing,
		});
	}
	const customer = await stripe.customers.create({
		email: account.email ?? undefined,
		metadata: { secondlayer_account_id: account.id },
	});
	const stored = await setStripeCustomerId(
		db,
		account.id,
		customer.id,
		existing ?? null,
	);
	if (stored !== customer.id) {
		// A concurrent request created and stored its own customer first: use
		// that one and drop ours, so the account has exactly one.
		logger.warn("Lost Stripe customer race, reusing stored customer", {
			accountId: account.id,
			stripeCustomerId: stored,
			discardedCustomerId: customer.id,
		});
		try {
			await stripe.customers.del(customer.id);
		} catch {
			// An orphan customer with no charges is harmless.
		}
		return stored;
	}
	logger.info("Created Stripe customer", {
		accountId: account.id,
		stripeCustomerId: customer.id,
	});
	return customer.id;
}

export async function createCreditsCheckoutSession(opts: {
	stripe: StripeClient;
	db: ReturnType<typeof getDb>;
	account: AccountRow;
	usd: number;
	successUrl: string;
	cancelUrl: string;
}): Promise<string | null> {
	const stripeCustomerId = await ensureStripeCustomer(
		opts.stripe,
		opts.db,
		opts.account,
	);
	const metadata = {
		secondlayer_account_id: opts.account.id,
		kind: "credits_topup",
	};
	const session = await opts.stripe.checkout.sessions.create({
		mode: "payment",
		// Card only: Apple Pay and Google Pay ride on it. No async method is
		// enabled, so a session that completes is always paid.
		payment_method_types: ["card"],
		customer: stripeCustomerId,
		line_items: [
			{
				price_data: {
					currency: "usd",
					unit_amount: opts.usd * 100,
					product_data: { name: `Secondlayer archive credits — $${opts.usd}` },
				},
				quantity: 1,
			},
		],
		success_url: opts.successUrl,
		cancel_url: opts.cancelUrl,
		metadata,
		payment_intent_data: {
			setup_future_usage: "off_session",
			metadata,
		},
	});
	return session.url;
}

export const PAID_PLANS = ["production", "contract_state"] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];

const PLAN_SUBSCRIPTION_KINDS: Record<PaidPlan, string> = {
	production: "production_plan",
	contract_state: "contract_state_plan",
};

export function parsePlanInput(
	body: unknown,
): { ok: true; plan: PaidPlan; interval: PlanInterval } | { ok: false } {
	const { plan, interval } = (body ?? {}) as {
		plan?: unknown;
		interval?: unknown;
	};
	if (
		!(PAID_PLANS as readonly unknown[]).includes(plan) ||
		!(PLAN_INTERVALS as readonly unknown[]).includes(interval)
	) {
		return { ok: false };
	}
	return {
		ok: true,
		plan: plan as PaidPlan,
		interval: interval as PlanInterval,
	};
}

export type PlanSessionResult =
	| { ok: true; url: string | null }
	| { ok: false; error: "plan_price_missing" | "plan_portal_missing" };

export async function createPlanSession(opts: {
	stripe: StripeClient;
	db: ReturnType<typeof getDb>;
	account: AccountRow;
	plan: PaidPlan;
	interval: PlanInterval;
	successUrl: string;
	cancelUrl: string;
	returnUrl: string;
}): Promise<PlanSessionResult> {
	const customer = await ensureStripeCustomer(
		opts.stripe,
		opts.db,
		opts.account,
	);
	if (opts.account.plan_subscription_id) {
		const { data: configurations } =
			await opts.stripe.billingPortal.configurations.list({
				active: true,
				limit: 100,
			});
		const configuration = configurations.find(
			(candidate) => candidate.metadata?.product === "secondlayer",
		);
		if (!configuration) return { ok: false, error: "plan_portal_missing" };
		const portal = await opts.stripe.billingPortal.sessions.create({
			customer,
			configuration: configuration.id,
			return_url: opts.returnUrl,
		});
		return { ok: true, url: portal.url };
	}
	const lookupKey = PLAN_PRICE_LOOKUP_KEYS[opts.plan][opts.interval];
	const { data } = await opts.stripe.prices.list({
		lookup_keys: [lookupKey],
		active: true,
		limit: 1,
	});
	const price = data[0];
	if (!price) return { ok: false, error: "plan_price_missing" };
	const metadata = {
		secondlayer_account_id: opts.account.id,
		kind: PLAN_SUBSCRIPTION_KINDS[opts.plan],
	};
	const session = await opts.stripe.checkout.sessions.create({
		mode: "subscription",
		payment_method_types: ["card"],
		customer,
		line_items: [{ price: price.id, quantity: 1 }],
		success_url: opts.successUrl,
		cancel_url: opts.cancelUrl,
		metadata,
		subscription_data: { metadata },
	});
	return { ok: true, url: session.url };
}

/**
 * POST /api/billing/plan   body: { plan: "production" | "contract_state", interval: "month" | "year" }
 *
 * Starts a plan subscription: a Stripe Checkout Session in `mode: "subscription"`.
 * An account that already has a plan subscription gets a Billing Portal
 * session instead, where it switches plan, changes interval or cancels. The
 * plan itself is set by the `customer.subscription.*` webhooks, never here.
 */
app.post("/plan", sessionOnly(), async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const body = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});
	const parsed = parsePlanInput(body);
	if (!parsed.ok) {
		return c.json(
			{
				error: `plan must be one of ${PAID_PLANS.join(", ")} and interval one of ${PLAN_INTERVALS.join(", ")}`,
			},
			400,
		);
	}

	const stripe = getStripeOrNull();
	if (!stripe) {
		logger.info("Plan checkout called but Stripe not configured");
		return c.json({ error: "billing_not_configured" }, 503);
	}

	const db = getDb();
	const account = await getAccountById(db, accountId);
	if (!account) return c.json({ error: "Account not found" }, 404);

	const result = await createPlanSession({
		stripe,
		db,
		account,
		plan: parsed.plan,
		interval: parsed.interval,
		successUrl: `${dashboardBaseUrl()}/account/credits?plan=success`,
		cancelUrl: `${dashboardBaseUrl()}/account/credits?plan=cancelled`,
		returnUrl: `${dashboardBaseUrl()}/account/credits`,
	});
	if (!result.ok) return c.json({ error: result.error }, 503);
	return c.json({ url: result.url });
});

/**
 * POST /api/billing/topup   body: { amount: whole dollars, 5–1000 }
 *
 * One-time prepaid dev-credit top-up. Returns a Stripe Checkout Session URL in
 * `mode: "payment"` (one-shot Checkout, not a recurring price) with an inline price for the chosen
 * pack. The balance is credited by the `checkout.session.completed` webhook —
 * never here — so credit only lands on confirmed payment.
 */
app.post("/topup", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const body = (await c.req.json().catch(() => {
		throw new InvalidJSONError();
	})) as { amount?: unknown };

	if (!isTopupUsd(body.amount)) {
		return c.json(
			{
				error: `amount must be a whole number of dollars from ${TOPUP_MIN_USD} to ${TOPUP_MAX_USD}`,
			},
			400,
		);
	}
	const usd = body.amount;

	const stripe = getStripeOrNull();
	if (!stripe) {
		logger.info("Topup called but Stripe not configured");
		return c.json({ error: "billing_not_configured" }, 503);
	}

	const db = getDb();
	const account = await getAccountById(db, accountId);
	if (!account) return c.json({ error: "Account not found" }, 404);

	const url = await createCreditsCheckoutSession({
		stripe,
		db,
		account,
		usd,
		successUrl: `${dashboardBaseUrl()}/account/credits?topup=success`,
		cancelUrl: `${dashboardBaseUrl()}/account/credits?topup=cancelled`,
	});
	return c.json({ url });
});

/**
 * GET /api/billing/status
 *
 * Read-only snapshot of the account's credits state — prepaid balance,
 * this month's PAYG draw-down, and the auto-refill config. Pure DB read;
 * never talks to Stripe, so it can never block or 500 on Stripe weather.
 */
app.get("/status", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const db = getDb();
	const [account, refill, credits, spent] = await Promise.all([
		getAccountById(db, accountId),
		getCreditRefill(db, accountId),
		getCredits(db, accountId),
		getMonthlyCreditsSpend(db, accountId),
	]);
	if (!account) return c.json({ error: "Account not found" }, 404);

	return c.json({
		stripeCustomerId: account.stripe_customer_id ?? null,
		plan: account.plan,
		creditsUsdMicros: credits.toString(),
		creditsSpentThisMonthUsdMicros: spent.toString(),
		refill: {
			belowUsd:
				refill.belowUsdMicros != null
					? Number(refill.belowUsdMicros) / 1_000_000
					: null,
			packUsd: refill.packUsd,
			lastAt: refill.lastAt?.toISOString() ?? null,
		},
	});
});

app.post("/refill", sessionOnly(), async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const body = (await c.req.json().catch(() => {
		throw new InvalidJSONError();
	})) as { belowUsd?: unknown; packUsd?: unknown };

	const parsed = parseRefillInput(body);
	if (!parsed.ok) return c.json({ error: parsed.error }, 400);
	const refill = await setCreditRefill(getDb(), accountId, {
		belowUsdMicros: parsed.belowUsdMicros,
		packUsd: parsed.packUsd,
	});
	return c.json({
		belowUsd: parsed.belowUsd,
		packUsd: parsed.packUsd,
		lastAt: refill.lastAt?.toISOString() ?? null,
	});
});

app.get("/caps", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);
	const db = getDb();
	return c.json(await capsBody(db, accountId, await getCaps(db, accountId)));
});

app.patch("/caps", sessionOnly(), async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const body = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});
	const parsed = parseCapsInput(body);
	if (!parsed.ok) return c.json({ error: parsed.error }, 400);

	const extra: Parameters<typeof upsertCaps>[2] = {};
	if (parsed.alertThresholdPct !== undefined) {
		extra.alert_threshold_pct = parsed.alertThresholdPct;
	}

	const db = getDb();
	const updated =
		parsed.monthlyCapCents === undefined
			? await upsertCaps(db, accountId, extra)
			: await applyMonthlyCap(db, accountId, parsed.monthlyCapCents, extra);
	return c.json(await capsBody(db, accountId, updated));
});

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

app.get("/usage", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const monthParam = c.req.query("month");
	if (monthParam !== undefined && !MONTH_RE.test(monthParam)) {
		return c.json({ error: "month must be YYYY-MM" }, 400);
	}
	const now = monthParam
		? new Date(`${monthParam}-01T00:00:00.000Z`)
		: new Date();
	if (
		monthParam !== undefined &&
		(Number(monthParam.slice(0, 4)) < 1 || Number.isNaN(now.getTime()))
	) {
		return c.json({ error: "month must be YYYY-MM" }, 400);
	}

	const db = getDb();
	const [usage, daily, rateDayUsdMicros, service] = await Promise.all([
		usageForMonth(db, accountId, now),
		dailySpendForMonth(db, accountId, now),
		burnRateUsdMicros(db, accountId),
		hostedStackSnapshot(db, accountId),
	]);

	return c.json({
		month: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`,
		usage,
		daily,
		burn: { rateDayUsdMicros: rateDayUsdMicros.toString(), windowHours: 24 },
		service: {
			...service,
			stack: service.state,
			state: legacyServiceState(service.state),
		},
	});
});

app.get("/credits", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);
	const credits = await creditsAdded(getDb(), accountId);
	return c.json({ credits });
});

export type RowsSourceTotal = {
	source: string;
	rows: number;
	calls: number;
};

export function rowsBySource(
	daily: Pick<RowsDay, "source" | "rows" | "calls">[],
): RowsSourceTotal[] {
	const totals = new Map<string, RowsSourceTotal>();
	for (const day of daily) {
		const total = totals.get(day.source) ?? {
			source: day.source,
			rows: 0,
			calls: 0,
		};
		total.rows += day.rows;
		total.calls += day.calls;
		totals.set(day.source, total);
	}
	return [...totals.values()].sort((a, b) =>
		a.source < b.source ? -1 : a.source > b.source ? 1 : 0,
	);
}

export type RowsAllowance = {
	monthly: number;
	usedThisMonth: number;
	exhaustedOn: string | null;
	paidRowsThisMonth: number;
	paidUsdMicrosThisMonth: string;
	resetsOn: string;
};

export function rowsAllowance(
	daily: Pick<RowsDay, "date" | "rows" | "paidRows" | "paidUsdMicros">[],
	now: Date,
): RowsAllowance {
	const { start, end } = monthBounds(now);
	const monthStart = start.toISOString().slice(0, 10);
	const perDay = new Map<string, number>();
	let paidRows = 0;
	let paidUsd = 0n;
	for (const day of daily) {
		if (day.date < monthStart) continue;
		perDay.set(day.date, (perDay.get(day.date) ?? 0) + day.rows);
		paidRows += day.paidRows;
		paidUsd += BigInt(day.paidUsdMicros);
	}
	let running = 0;
	let exhaustedOn: string | null = null;
	for (const date of [...perDay.keys()].sort()) {
		running += perDay.get(date) ?? 0;
		if (exhaustedOn === null && running >= ROWS_DELIVERED_MONTHLY_ALLOWANCE) {
			exhaustedOn = date;
		}
	}
	return {
		monthly: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
		usedThisMonth: running,
		exhaustedOn,
		paidRowsThisMonth: paidRows,
		paidUsdMicrosThisMonth: paidUsd.toString(),
		resetsOn: end.toISOString().slice(0, 10),
	};
}

app.get("/rows", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const db = getDb();
	const now = new Date();
	const [daily, hourlyToday, histogram, errors] = await Promise.all([
		rowsDaily(db, accountId, 30, now),
		rowsHourlyToday(db, accountId, now),
		rowsPerCallHistogram(db, accountId, 30, now),
		// Reads only: billing, keys and hosted-stack failures belong to their own pages.
		failedRequestsByPath(
			db,
			accountId,
			new Date(now.getTime() - 24 * 60 * 60 * 1000),
			READ_PATH_PREFIXES,
		),
	]);

	return c.json({
		allowance: rowsAllowance(daily, now),
		daily,
		hourlyToday,
		bySource: rowsBySource(daily),
		histogram,
		errors,
	});
});

app.get("/alerts", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const alerts = await getBalanceAlerts(getDb(), accountId);
	return c.json({
		notify7d: alerts?.notify_7d ?? true,
		notify2d: alerts?.notify_2d ?? true,
	});
});

app.put("/alerts", async (c) => {
	const accountId = getAccountId(c);
	if (!accountId) return c.json({ error: "Unauthorized" }, 401);

	const body = (await c.req.json().catch(() => {
		throw new InvalidJSONError();
	})) as { notify7d?: unknown; notify2d?: unknown };

	const patch: Parameters<typeof upsertBalanceAlerts>[2] = {};
	if (body.notify7d !== undefined) {
		if (typeof body.notify7d !== "boolean") {
			return c.json({ error: "notify7d must be a boolean" }, 400);
		}
		patch.notify_7d = body.notify7d;
	}
	if (body.notify2d !== undefined) {
		if (typeof body.notify2d !== "boolean") {
			return c.json({ error: "notify2d must be a boolean" }, 400);
		}
		patch.notify_2d = body.notify2d;
	}

	const updated = await upsertBalanceAlerts(getDb(), accountId, patch);
	return c.json({
		notify7d: updated.notify_7d,
		notify2d: updated.notify_2d,
	});
});

export default app;
