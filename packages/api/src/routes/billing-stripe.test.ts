import { afterAll, describe, expect, test } from "bun:test";
import { getDb, sql } from "@secondlayer/shared/db";
import type Stripe from "stripe";
import { isSentinelEvent, processStripeEvent } from "./billing-stripe.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const db = HAS_DB ? getDb() : (null as never);

// Track seeded account ids for cleanup
const seededAccountIds: string[] = [];

async function makeAccount(email: string): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values({ email })
		.returning("id")
		.executeTakeFirstOrThrow();
	seededAccountIds.push(row.id);
	return row.id;
}

async function cleanupAccount(accountId: string): Promise<void> {
	// account_credits FK cascades on delete; processed_stripe_events has no FK
	await db
		.deleteFrom("account_credits")
		.where("account_id", "=", accountId)
		.execute();
}

async function cleanupEvents(eventId: string): Promise<void> {
	await sql`DELETE FROM processed_stripe_events WHERE event_id = ${eventId}`.execute(
		db,
	);
}

afterAll(async () => {
	for (const id of seededAccountIds) {
		await db.deleteFrom("accounts").where("id", "=", id).execute();
	}
});

function makeRefillEvent(
	eventId: string,
	accountId: string,
	amount: number,
): Stripe.Event {
	return {
		id: eventId,
		type: "payment_intent.succeeded",
		data: {
			object: {
				amount,
				amount_received: amount,
				metadata: {
					kind: "credits_refill",
					secondlayer_account_id: accountId,
				},
			} as unknown as Stripe.PaymentIntent,
		},
	} as Stripe.Event;
}

function makeCheckoutEvent(
	eventId: string,
	accountId: string,
	amountTotal: number,
	paymentIntent?: string,
): Stripe.Event {
	return {
		id: eventId,
		type: "checkout.session.completed",
		data: {
			object: {
				mode: "payment",
				payment_status: "paid",
				...(paymentIntent ? { payment_intent: paymentIntent } : {}),
				metadata: {
					kind: "credits_topup",
					secondlayer_account_id: accountId,
				},
				amount_total: amountTotal,
			} as unknown as Stripe.Checkout.Session,
		},
	} as Stripe.Event;
}

function makeChargeRefundedEvent(
	eventId: string,
	paymentIntent: string,
	amountRefunded: number,
): Stripe.Event {
	return {
		id: eventId,
		type: "charge.refunded",
		data: {
			object: {
				payment_intent: paymentIntent,
				amount_refunded: amountRefunded,
			} as unknown as Stripe.Charge,
		},
	} as Stripe.Event;
}

describe.skipIf(!HAS_DB)("processStripeEvent", () => {
	test("happy path: credits account and inserts marker row", async () => {
		const accountId = await makeAccount(
			`webhook-test-happy-${Date.now()}@test.invalid`,
		);
		const eventId = `evt_happy_${crypto.randomUUID()}`;

		await cleanupEvents(eventId);
		await cleanupAccount(accountId);

		const outcome = await processStripeEvent(
			db,
			makeCheckoutEvent(eventId, accountId, 5000),
		);

		expect(outcome).toBe("processed");

		// Marker row must exist
		const marker = await db
			.selectFrom("processed_stripe_events")
			.select("event_id")
			.where("event_id", "=", eventId)
			.executeTakeFirst();
		expect(marker?.event_id).toBe(eventId);

		// Credits must be applied: 5000 cents * 10_000 = 50_000_000 micros
		const credits = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", accountId)
			.executeTakeFirst();
		expect(credits).toBeDefined();
		expect(BigInt(credits?.balance_usd_micros ?? "0")).toBe(50_000_000n);

		// Cleanup
		await cleanupEvents(eventId);
		await cleanupAccount(accountId);
	});

	test("refill payment_intent.succeeded credits the account", async () => {
		const accountId = await makeAccount(
			`webhook-test-refill-${Date.now()}@test.invalid`,
		);
		const eventId = `evt_refill_${crypto.randomUUID()}`;
		await cleanupEvents(eventId);
		await cleanupAccount(accountId);

		const outcome = await processStripeEvent(
			db,
			makeRefillEvent(eventId, accountId, 2500),
		);
		expect(outcome).toBe("processed");
		const credits = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", accountId)
			.executeTakeFirst();
		expect(BigInt(credits?.balance_usd_micros ?? "0")).toBe(25_000_000n);
		await cleanupEvents(eventId);
		await cleanupAccount(accountId);
	});

	test("unhandled event type (legacy subscription lifecycle) is acked with marker and no effect", async () => {
		// Prod Stripe may still deliver subscription events for pre-retirement
		// data — they must be marked processed (so the route 200s), never 500.
		const eventId = `evt_legacy_sub_${crypto.randomUUID()}`;
		await cleanupEvents(eventId);

		const outcome = await processStripeEvent(db, {
			id: eventId,
			type: "customer.subscription.updated",
			data: { object: {} as unknown as Stripe.Subscription },
		} as Stripe.Event);
		expect(outcome).toBe("processed");

		const marker = await db
			.selectFrom("processed_stripe_events")
			.select("event_id")
			.where("event_id", "=", eventId)
			.executeTakeFirst();
		expect(marker?.event_id).toBe(eventId);

		await cleanupEvents(eventId);
	});

	test("atomic rollback: failed handler rolls back marker row", async () => {
		// Use a non-existent account id — account_credits FK will throw
		const badAccountId = "00000000-0000-0000-0000-000000000000";
		const eventId = `evt_rollback_${crypto.randomUUID()}`;

		await cleanupEvents(eventId);

		// processStripeEvent must reject (FK violation inside transaction)
		await expect(
			processStripeEvent(db, makeCheckoutEvent(eventId, badAccountId, 5000)),
		).rejects.toThrow();

		// The processed_stripe_events row must NOT exist (transaction rolled back)
		const marker = await db
			.selectFrom("processed_stripe_events")
			.select("event_id")
			.where("event_id", "=", eventId)
			.executeTakeFirst();
		expect(marker).toBeUndefined();
	});

	test("duplicate: second call returns 'duplicate' without reapplying effect", async () => {
		const accountId = await makeAccount(
			`webhook-test-dup-${Date.now()}@test.invalid`,
		);
		const eventId = `evt_dup_${crypto.randomUUID()}`;

		await cleanupEvents(eventId);
		await cleanupAccount(accountId);

		const first = await processStripeEvent(
			db,
			makeCheckoutEvent(eventId, accountId, 1000),
		);
		expect(first).toBe("processed");

		const second = await processStripeEvent(
			db,
			makeCheckoutEvent(eventId, accountId, 1000),
		);
		expect(second).toBe("duplicate");

		// Balance must equal exactly one top-up (1000 cents = 10_000_000 micros)
		const credits = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", accountId)
			.executeTakeFirst();
		expect(BigInt(credits?.balance_usd_micros ?? "0")).toBe(10_000_000n);

		// Cleanup
		await cleanupEvents(eventId);
		await cleanupAccount(accountId);
	});

	test("concurrent partial refunds debit only the cumulative refunded amount", async () => {
		const accountId = await makeAccount(
			`webhook-test-concurrent-refund-${Date.now()}@test.invalid`,
		);
		const paymentIntentId = `pi_concurrent_refund_${crypto.randomUUID()}`;
		const topupEventId = `evt_topup_${crypto.randomUUID()}`;
		const refund500EventId = `evt_refund_500_${crypto.randomUUID()}`;
		const refund1000EventId = `evt_refund_1000_${crypto.randomUUID()}`;

		await cleanupEvents(topupEventId);
		await cleanupEvents(refund500EventId);
		await cleanupEvents(refund1000EventId);
		await cleanupAccount(accountId);

		const topupOutcome = await processStripeEvent(
			db,
			makeCheckoutEvent(topupEventId, accountId, 2000, paymentIntentId),
		);
		expect(topupOutcome).toBe("processed");

		const [first, second] = await Promise.all([
			processStripeEvent(
				db,
				makeChargeRefundedEvent(refund500EventId, paymentIntentId, 500),
			),
			processStripeEvent(
				db,
				makeChargeRefundedEvent(refund1000EventId, paymentIntentId, 1000),
			),
		]);
		expect(first).toBe("processed");
		expect(second).toBe("processed");

		const credits = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", accountId)
			.executeTakeFirst();
		expect(BigInt(credits?.balance_usd_micros ?? "0")).toBe(10_000_000n);

		await cleanupEvents(topupEventId);
		await cleanupEvents(refund500EventId);
		await cleanupEvents(refund1000EventId);
		await cleanupAccount(accountId);
	});

	test("refill payment_intent.succeeded and payment_intent.payment_failed clear refill_pending_intent_id", async () => {
		const accountId = await makeAccount(
			`webhook-test-pending-${Date.now()}@test.invalid`,
		);
		const piSuccess = `pi_pending_ok_${crypto.randomUUID()}`;
		const piFail = `pi_pending_fail_${crypto.randomUUID()}`;
		const evtSuccess = `evt_pending_ok_${crypto.randomUUID()}`;
		const evtFail = `evt_pending_fail_${crypto.randomUUID()}`;

		await db
			.insertInto("account_credits")
			.values({
				account_id: accountId,
				balance_usd_micros: "0",
				refill_pending_intent_id: piSuccess,
			})
			.execute();

		await processStripeEvent(db, {
			id: evtSuccess,
			type: "payment_intent.succeeded",
			data: {
				object: {
					id: piSuccess,
					amount: 2500,
					amount_received: 2500,
					metadata: {
						kind: "credits_refill",
						secondlayer_account_id: accountId,
					},
				} as unknown as Stripe.PaymentIntent,
			},
		} as Stripe.Event);

		const afterSuccess = await db
			.selectFrom("account_credits")
			.select(["balance_usd_micros", "refill_pending_intent_id"])
			.where("account_id", "=", accountId)
			.executeTakeFirstOrThrow();
		expect(BigInt(afterSuccess.balance_usd_micros)).toBe(25_000_000n);
		expect(afterSuccess.refill_pending_intent_id).toBeNull();

		await db
			.updateTable("account_credits")
			.set({ refill_pending_intent_id: piFail })
			.where("account_id", "=", accountId)
			.execute();

		await processStripeEvent(db, {
			id: evtFail,
			type: "payment_intent.payment_failed",
			data: {
				object: {
					id: piFail,
					metadata: {
						kind: "credits_refill",
						secondlayer_account_id: accountId,
					},
				} as unknown as Stripe.PaymentIntent,
			},
		} as Stripe.Event);

		const afterFail = await db
			.selectFrom("account_credits")
			.select("refill_pending_intent_id")
			.where("account_id", "=", accountId)
			.executeTakeFirstOrThrow();
		expect(afterFail.refill_pending_intent_id).toBeNull();

		await cleanupEvents(evtSuccess);
		await cleanupEvents(evtFail);
		await cleanupAccount(accountId);
	});

	test("guest_credits_topup creates account on payment, attaches empty customer id, and credits idempotently", async () => {
		const email = `webhook-guest-new-${crypto.randomUUID()}@test.invalid`;
		const pi = `pi_guest_${crypto.randomUUID()}`;
		const evt1 = `evt_guest_1_${crypto.randomUUID()}`;
		const evt2 = `evt_guest_2_${crypto.randomUUID()}`;

		const makeGuestEvent = (eventId: string, customer: string): Stripe.Event =>
			({
				id: eventId,
				type: "checkout.session.completed",
				data: {
					object: {
						mode: "payment",
						payment_status: "paid",
						payment_intent: pi,
						customer,
						customer_email: email,
						metadata: {
							kind: "guest_credits_topup",
							email,
							pack_usd: "25",
						},
						amount_total: 2500,
					} as unknown as Stripe.Checkout.Session,
				},
			}) as Stripe.Event;

		expect(
			await processStripeEvent(db, makeGuestEvent(evt1, "cus_guest_1")),
		).toBe("processed");

		const account = await db
			.selectFrom("accounts")
			.select(["id", "email", "stripe_customer_id"])
			.where("email", "=", email)
			.executeTakeFirstOrThrow();
		seededAccountIds.push(account.id);
		expect(account.stripe_customer_id).toBe("cus_guest_1");

		const credits = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", account.id)
			.executeTakeFirstOrThrow();
		expect(BigInt(credits.balance_usd_micros)).toBe(25_000_000n);

		expect(
			await processStripeEvent(db, makeGuestEvent(evt2, "cus_guest_other")),
		).toBe("processed");

		const accountAfter = await db
			.selectFrom("accounts")
			.select("stripe_customer_id")
			.where("id", "=", account.id)
			.executeTakeFirstOrThrow();
		expect(accountAfter.stripe_customer_id).toBe("cus_guest_1");

		const creditsAfter = await db
			.selectFrom("account_credits")
			.select("balance_usd_micros")
			.where("account_id", "=", account.id)
			.executeTakeFirstOrThrow();
		expect(BigInt(creditsAfter.balance_usd_micros)).toBe(25_000_000n);

		await cleanupEvents(evt1);
		await cleanupEvents(evt2);
		await cleanupAccount(account.id);
	});
});

// Sentinel shares this Stripe account and tags its objects
// `metadata.product = "sentinel"`. These events must never reach the database.
describe("Sentinel-tagged events", () => {
	const noDb = new Proxy(
		{},
		{
			get() {
				throw new Error("a Sentinel event must not touch the database");
			},
		},
	) as never;

	const sentinel = { product: "sentinel", sentinel_user_id: "u_1" };
	const accountId = "00000000-0000-0000-0000-000000000001";

	const events: [string, Stripe.Event][] = [
		[
			"checkout session (even tagged as a credits top-up)",
			{
				id: "evt_s_checkout",
				type: "checkout.session.completed",
				data: {
					object: {
						mode: "payment",
						payment_status: "paid",
						amount_total: 5000,
						metadata: {
							...sentinel,
							kind: "credits_topup",
							secondlayer_account_id: accountId,
						},
					},
				},
			} as unknown as Stripe.Event,
		],
		[
			"payment intent (even tagged as a credits refill)",
			{
				id: "evt_s_pi",
				type: "payment_intent.succeeded",
				data: {
					object: {
						amount: 5000,
						amount_received: 5000,
						metadata: {
							...sentinel,
							kind: "credits_refill",
							secondlayer_account_id: accountId,
						},
					},
				},
			} as unknown as Stripe.Event,
		],
		[
			"subscription",
			{
				id: "evt_s_sub",
				type: "customer.subscription.updated",
				data: { object: { metadata: sentinel } },
			} as unknown as Stripe.Event,
		],
		[
			"customer",
			{
				id: "evt_s_cus",
				type: "customer.updated",
				data: { object: { metadata: sentinel } },
			} as unknown as Stripe.Event,
		],
		[
			"invoice (subscription metadata, current API shape)",
			{
				id: "evt_s_inv",
				type: "invoice.paid",
				data: {
					object: {
						metadata: {},
						parent: { subscription_details: { metadata: sentinel } },
					},
				},
			} as unknown as Stripe.Event,
		],
		[
			"invoice (subscription metadata, older API shape)",
			{
				id: "evt_s_inv_old",
				type: "invoice.payment_failed",
				data: {
					object: { subscription_details: { metadata: sentinel } },
				},
			} as unknown as Stripe.Event,
		],
	];

	test.each(events)(
		"%s is ignored before any database use",
		async (_n, event) => {
			expect(isSentinelEvent(event)).toBe(true);
			expect(await processStripeEvent(noDb, event)).toBe("ignored");
		},
	);

	test("secondlayer's own events are not mistaken for Sentinel's", () => {
		for (const metadata of [
			undefined,
			{},
			{ kind: "credits_topup", secondlayer_account_id: accountId },
			{ product: "secondlayer" },
		]) {
			expect(
				isSentinelEvent({
					id: "evt_own",
					type: "checkout.session.completed",
					data: { object: { metadata } },
				} as unknown as Stripe.Event),
			).toBe(false);
		}
	});

	test.skipIf(!HAS_DB)(
		"a Sentinel top-up lookalike credits nobody and leaves no marker",
		async () => {
			const id = await makeAccount(
				`webhook-test-sentinel-${Date.now()}@test.invalid`,
			);
			const eventId = `evt_sentinel_${crypto.randomUUID()}`;
			await cleanupEvents(eventId);
			await cleanupAccount(id);

			const event = {
				id: eventId,
				type: "checkout.session.completed",
				data: {
					object: {
						mode: "payment",
						payment_status: "paid",
						amount_total: 5000,
						metadata: {
							...sentinel,
							kind: "credits_topup",
							secondlayer_account_id: id,
						},
					},
				},
			} as unknown as Stripe.Event;
			expect(await processStripeEvent(db, event)).toBe("ignored");

			expect(
				await db
					.selectFrom("account_credits")
					.select("balance_usd_micros")
					.where("account_id", "=", id)
					.executeTakeFirst(),
			).toBeUndefined();
			expect(
				await db
					.selectFrom("processed_stripe_events")
					.select("event_id")
					.where("event_id", "=", eventId)
					.executeTakeFirst(),
			).toBeUndefined();
		},
	);
});

const PLAN_MONTH_MICROS = 50_000_000n;
const PLAN_MONTH_CENTS = 29_900;
const DAY_SECONDS = 86_400;

function makePlanInvoiceEvent(
	eventId: string,
	invoiceId: string,
	metadata: Record<string, string>,
	periodDays = 30,
	amountPaid = PLAN_MONTH_CENTS,
): Stripe.Event {
	const start = 1_780_000_000;
	return {
		id: eventId,
		type: "invoice.paid",
		data: {
			object: {
				id: invoiceId,
				amount_paid: amountPaid,
				metadata: {},
				parent: { subscription_details: { metadata } },
				lines: {
					data: [{ period: { start, end: start + periodDays * DAY_SECONDS } }],
				},
			} as unknown as Stripe.Invoice,
		},
	} as Stripe.Event;
}

function planMetadata(accountId: string): Record<string, string> {
	return { kind: "contract_state_plan", secondlayer_account_id: accountId };
}

function makePlanChargeRefundedEvent(
	eventId: string,
	paymentIntent: string,
	amount: number,
	amountRefunded: number,
): Stripe.Event {
	return {
		id: eventId,
		type: "charge.refunded",
		data: {
			object: {
				payment_intent: paymentIntent,
				amount,
				amount_refunded: amountRefunded,
			} as unknown as Stripe.Charge,
		},
	} as Stripe.Event;
}

function makePlanDisputeEvent(
	eventId: string,
	disputeId: string,
	paymentIntent: string,
	amount: number,
): Stripe.Event {
	return {
		id: eventId,
		type: "charge.dispute.created",
		data: {
			object: {
				id: disputeId,
				payment_intent: paymentIntent,
				amount,
			} as unknown as Stripe.Dispute,
		},
	} as Stripe.Event;
}

const paymentIntentIs =
	(paymentIntentId: string | null) => async (): Promise<string | null> =>
		paymentIntentId;

async function balanceOf(accountId: string): Promise<bigint | undefined> {
	const row = await db
		.selectFrom("account_credits")
		.select("balance_usd_micros")
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return row ? BigInt(row.balance_usd_micros) : undefined;
}

async function planAccount(label: string): Promise<string> {
	return makeAccount(
		`webhook-test-plan-${label}-${crypto.randomUUID()}@test.invalid`,
	);
}

async function grantPlan(
	accountId: string,
	paymentIntentId: string,
	periodDays = 30,
): Promise<void> {
	expect(
		await processStripeEvent(
			db,
			makePlanInvoiceEvent(
				`evt_plan_${crypto.randomUUID()}`,
				`in_${crypto.randomUUID()}`,
				planMetadata(accountId),
				periodDays,
			),
			paymentIntentIs(paymentIntentId),
		),
	).toBe("processed");
}

async function topUp(accountId: string, cents: number): Promise<void> {
	expect(
		await processStripeEvent(
			db,
			makeCheckoutEvent(
				`evt_plan_topup_${crypto.randomUUID()}`,
				accountId,
				cents,
				`pi_topup_${crypto.randomUUID()}`,
			),
		),
	).toBe("processed");
}

afterAll(async () => {
	if (!HAS_DB) return;
	await sql`DELETE FROM processed_stripe_events WHERE event_id LIKE 'evt_plan_%'`.execute(
		db,
	);
});

describe.skipIf(!HAS_DB)("Contract state plan invoices", () => {
	test("a paid Contract state plan invoice grants one month of usage credit", async () => {
		const accountId = await planAccount("month");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await grantPlan(accountId, pi);
		expect(await balanceOf(accountId)).toBe(PLAN_MONTH_MICROS);
		const row = await db
			.selectFrom("usage_ledger")
			.select(["unit", "idempotency_key"])
			.where("account_id", "=", accountId)
			.executeTakeFirstOrThrow();
		expect(row).toEqual({
			unit: "grant",
			idempotency_key: `stripe:plan:pi:${pi}`,
		});
	});

	test("a paid yearly Contract state plan invoice grants twelve months of usage credit", async () => {
		const accountId = await planAccount("year");
		await grantPlan(accountId, `pi_plan_${crypto.randomUUID()}`, 365);
		expect(await balanceOf(accountId)).toBe(PLAN_MONTH_MICROS * 12n);
	});

	test("the same plan invoice delivered under a second event id grants nothing more", async () => {
		const accountId = await planAccount("dup");
		const invoiceId = `in_${crypto.randomUUID()}`;
		for (const eventId of [
			`evt_plan_a_${crypto.randomUUID()}`,
			`evt_plan_b_${crypto.randomUUID()}`,
		]) {
			expect(
				await processStripeEvent(
					db,
					makePlanInvoiceEvent(eventId, invoiceId, planMetadata(accountId)),
					paymentIntentIs(null),
				),
			).toBe("processed");
		}
		expect(await balanceOf(accountId)).toBe(PLAN_MONTH_MICROS);
	});

	test("a plan invoice with no account id grants nothing", async () => {
		const accountId = await planAccount("no-account");
		expect(
			await processStripeEvent(
				db,
				makePlanInvoiceEvent(
					`evt_plan_${crypto.randomUUID()}`,
					`in_${crypto.randomUUID()}`,
					{
						kind: "contract_state_plan",
					},
				),
				paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
			),
		).toBe("processed");
		expect(await balanceOf(accountId)).toBeUndefined();
	});

	test("a paid invoice without the plan kind grants nothing", async () => {
		const accountId = await planAccount("no-kind");
		expect(
			await processStripeEvent(
				db,
				makePlanInvoiceEvent(
					`evt_plan_${crypto.randomUUID()}`,
					`in_${crypto.randomUUID()}`,
					{
						secondlayer_account_id: accountId,
					},
				),
				paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
			),
		).toBe("processed");
		expect(await balanceOf(accountId)).toBeUndefined();
	});

	test("a Sentinel invoice that also carries the plan kind is ignored", async () => {
		const accountId = await planAccount("sentinel");
		const eventId = `evt_plan_${crypto.randomUUID()}`;
		expect(
			await processStripeEvent(
				db,
				makePlanInvoiceEvent(eventId, `in_${crypto.randomUUID()}`, {
					...planMetadata(accountId),
					product: "sentinel",
				}),
				paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
			),
		).toBe("ignored");
		expect(await balanceOf(accountId)).toBeUndefined();
	});

	test("a Contract state plan checkout session or payment intent is not a top-up", async () => {
		const accountId = await planAccount("not-topup");
		const metadata = planMetadata(accountId);
		await processStripeEvent(db, {
			id: `evt_plan_checkout_${crypto.randomUUID()}`,
			type: "checkout.session.completed",
			data: {
				object: {
					mode: "payment",
					payment_status: "paid",
					amount_total: PLAN_MONTH_CENTS,
					payment_intent: `pi_plan_${crypto.randomUUID()}`,
					metadata,
				} as unknown as Stripe.Checkout.Session,
			},
		} as Stripe.Event);
		await processStripeEvent(db, {
			id: `evt_plan_pi_${crypto.randomUUID()}`,
			type: "payment_intent.succeeded",
			data: {
				object: {
					id: `pi_plan_${crypto.randomUUID()}`,
					amount: PLAN_MONTH_CENTS,
					amount_received: PLAN_MONTH_CENTS,
					metadata,
				} as unknown as Stripe.PaymentIntent,
			},
		} as Stripe.Event);
		expect(await balanceOf(accountId)).toBeUndefined();
	});
});

describe.skipIf(!HAS_DB)("Contract state plan refunds and disputes", () => {
	test("a full refund of a plan charge takes back its usage credit and leaves topped-up money", async () => {
		const accountId = await planAccount("refund-full");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await topUp(accountId, 2500);
		await grantPlan(accountId, pi);
		expect(await balanceOf(accountId)).toBe(25_000_000n + PLAN_MONTH_MICROS);

		await processStripeEvent(
			db,
			makePlanChargeRefundedEvent(
				`evt_plan_refund_${crypto.randomUUID()}`,
				pi,
				PLAN_MONTH_CENTS,
				PLAN_MONTH_CENTS,
			),
		);
		expect(await balanceOf(accountId)).toBe(25_000_000n);
	});

	test("partial refunds of a plan charge take back the credit in proportion and never twice", async () => {
		const accountId = await planAccount("refund-partial");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await grantPlan(accountId, pi);

		const chargeCents = 30_000;
		const third = chargeCents / 3;
		for (const refunded of [third, third * 2, third * 2]) {
			await processStripeEvent(
				db,
				makePlanChargeRefundedEvent(
					`evt_plan_refund_${crypto.randomUUID()}`,
					pi,
					chargeCents,
					refunded,
				),
			);
		}
		expect(await balanceOf(accountId)).toBe(
			PLAN_MONTH_MICROS - 2n * (PLAN_MONTH_MICROS / 3n),
		);
	});

	test("a refund of a plan charge after the credit was spent takes only what is left", async () => {
		const accountId = await planAccount("refund-spent");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await grantPlan(accountId, pi);
		await db
			.updateTable("account_credits")
			.set({ balance_usd_micros: "40000000" })
			.where("account_id", "=", accountId)
			.execute();

		await processStripeEvent(
			db,
			makePlanChargeRefundedEvent(
				`evt_plan_refund_${crypto.randomUUID()}`,
				pi,
				PLAN_MONTH_CENTS,
				PLAN_MONTH_CENTS,
			),
		);
		expect(await balanceOf(accountId)).toBe(0n);
		const refund = await db
			.selectFrom("usage_ledger")
			.select(["usd_micros", "debited_usd_micros"])
			.where("account_id", "=", accountId)
			.where("unit", "=", "refund")
			.executeTakeFirstOrThrow();
		expect(BigInt(refund.usd_micros)).toBe(PLAN_MONTH_MICROS);
		expect(BigInt(refund.debited_usd_micros)).toBe(40_000_000n);
	});

	test("a dispute on a plan charge takes back its usage credit once", async () => {
		const accountId = await planAccount("dispute");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await topUp(accountId, 2500);
		await grantPlan(accountId, pi);

		const disputeId = `dp_${crypto.randomUUID()}`;
		for (const eventId of [
			`evt_plan_dispute_a_${crypto.randomUUID()}`,
			`evt_plan_dispute_b_${crypto.randomUUID()}`,
		]) {
			await processStripeEvent(db, {
				id: eventId,
				type: "charge.dispute.created",
				data: {
					object: {
						id: disputeId,
						payment_intent: pi,
						amount: PLAN_MONTH_CENTS,
					} as unknown as Stripe.Dispute,
				},
			} as Stripe.Event);
		}
		expect(await balanceOf(accountId)).toBe(25_000_000n);
	});

	test("a partial refund then a dispute on a plan charge never takes back more than its usage credit", async () => {
		const accountId = await planAccount("refund-then-dispute");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await topUp(accountId, 2500);
		await grantPlan(accountId, pi);

		const half = PLAN_MONTH_CENTS / 2;
		await processStripeEvent(
			db,
			makePlanChargeRefundedEvent(
				`evt_plan_refund_${crypto.randomUUID()}`,
				pi,
				PLAN_MONTH_CENTS,
				half,
			),
		);
		expect(await balanceOf(accountId)).toBe(
			25_000_000n + PLAN_MONTH_MICROS / 2n,
		);

		await processStripeEvent(
			db,
			makePlanDisputeEvent(
				`evt_plan_dispute_${crypto.randomUUID()}`,
				`dp_${crypto.randomUUID()}`,
				pi,
				half,
			),
		);
		expect(await balanceOf(accountId)).toBe(25_000_000n);
	});

	test("a dispute then a refund on a plan charge takes nothing more", async () => {
		const accountId = await planAccount("dispute-then-refund");
		const pi = `pi_plan_${crypto.randomUUID()}`;
		await topUp(accountId, 2500);
		await grantPlan(accountId, pi);

		await processStripeEvent(
			db,
			makePlanDisputeEvent(
				`evt_plan_dispute_${crypto.randomUUID()}`,
				`dp_${crypto.randomUUID()}`,
				pi,
				PLAN_MONTH_CENTS,
			),
		);
		expect(await balanceOf(accountId)).toBe(25_000_000n);

		await processStripeEvent(
			db,
			makePlanChargeRefundedEvent(
				`evt_plan_refund_${crypto.randomUUID()}`,
				pi,
				PLAN_MONTH_CENTS,
				PLAN_MONTH_CENTS,
			),
		);
		expect(await balanceOf(accountId)).toBe(25_000_000n);
	});
});

const PRODUCTION_PLAN_MONTHLY = "secondlayer_production_monthly";
const CONTRACT_STATE_PLAN_MONTHLY = "secondlayer_contract_state_monthly";

function makeSubscriptionEvent(opts: {
	type: "created" | "updated" | "deleted";
	accountId: string;
	subscriptionId: string;
	lookupKey: string;
	status: string;
	created: number;
	kind?: string;
	eventId?: string;
}): Stripe.Event {
	return {
		id: opts.eventId ?? `evt_plan_sub_${crypto.randomUUID()}`,
		type: `customer.subscription.${opts.type}`,
		created: opts.created,
		data: {
			object: {
				id: opts.subscriptionId,
				status: opts.status,
				metadata: {
					kind: opts.kind ?? "production_plan",
					secondlayer_account_id: opts.accountId,
				},
				items: { data: [{ price: { lookup_key: opts.lookupKey } }] },
			} as unknown as Stripe.Subscription,
		},
	} as Stripe.Event;
}

async function planRow(accountId: string) {
	return db
		.selectFrom("accounts")
		.select(["plan", "plan_subscription_id", "plan_updated_at"])
		.where("id", "=", accountId)
		.executeTakeFirstOrThrow();
}

const T0 = 1_780_000_000;

describe.skipIf(!HAS_DB)("plan subscriptions", () => {
	test("a new active production subscription sets the production plan", async () => {
		const accountId = await planAccount("sub-create");
		expect(
			await processStripeEvent(
				db,
				makeSubscriptionEvent({
					type: "created",
					accountId,
					subscriptionId: "sub_a",
					lookupKey: PRODUCTION_PLAN_MONTHLY,
					status: "active",
					created: T0,
				}),
			),
		).toBe("processed");
		const row = await planRow(accountId);
		expect(row.plan).toBe("production");
		expect(row.plan_subscription_id).toBe("sub_a");
		expect(row.plan_updated_at?.getTime()).toBe(T0 * 1000);
	});

	test("switching the subscription to the contract state price moves the plan", async () => {
		const accountId = await planAccount("sub-switch");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "created",
				accountId,
				subscriptionId: "sub_b",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "active",
				created: T0,
			}),
		);
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "updated",
				accountId,
				subscriptionId: "sub_b",
				lookupKey: CONTRACT_STATE_PLAN_MONTHLY,
				status: "active",
				created: T0 + 10,
			}),
		);
		expect((await planRow(accountId)).plan).toBe("contract_state");
	});

	test("a past due subscription keeps its plan", async () => {
		const accountId = await planAccount("sub-past-due");
		for (const [status, created] of [
			["active", T0],
			["past_due", T0 + 10],
		] as const) {
			await processStripeEvent(
				db,
				makeSubscriptionEvent({
					type: "updated",
					accountId,
					subscriptionId: "sub_c",
					lookupKey: PRODUCTION_PLAN_MONTHLY,
					status,
					created,
				}),
			);
		}
		expect((await planRow(accountId)).plan).toBe("production");
	});

	test("a deleted subscription returns the account to build", async () => {
		const accountId = await planAccount("sub-delete");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "created",
				accountId,
				subscriptionId: "sub_d",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "active",
				created: T0,
			}),
		);
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "deleted",
				accountId,
				subscriptionId: "sub_d",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "canceled",
				created: T0 + 10,
			}),
		);
		const row = await planRow(accountId);
		expect(row.plan).toBe("build");
		expect(row.plan_subscription_id).toBeNull();
	});

	test("an older event delivered after a newer one changes nothing", async () => {
		const accountId = await planAccount("sub-order");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "updated",
				accountId,
				subscriptionId: "sub_e",
				lookupKey: CONTRACT_STATE_PLAN_MONTHLY,
				status: "active",
				created: T0 + 100,
			}),
		);
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "updated",
				accountId,
				subscriptionId: "sub_e",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "active",
				created: T0 + 50,
			}),
		);
		expect((await planRow(accountId)).plan).toBe("contract_state");
	});

	test("a deleted event for another subscription changes nothing", async () => {
		const accountId = await planAccount("sub-other");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "created",
				accountId,
				subscriptionId: "sub_current",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "active",
				created: T0,
			}),
		);
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "deleted",
				accountId,
				subscriptionId: "sub_old",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "canceled",
				created: T0 + 10,
			}),
		);
		const row = await planRow(accountId);
		expect(row.plan).toBe("production");
		expect(row.plan_subscription_id).toBe("sub_current");
	});

	test("an incomplete subscription changes nothing", async () => {
		const accountId = await planAccount("sub-incomplete");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "created",
				accountId,
				subscriptionId: "sub_f",
				lookupKey: PRODUCTION_PLAN_MONTHLY,
				status: "incomplete",
				created: T0,
			}),
		);
		expect((await planRow(accountId)).plan).toBe("build");
	});

	test("a subscription without a plan kind or price is ignored", async () => {
		const accountId = await planAccount("sub-legacy");
		await processStripeEvent(
			db,
			makeSubscriptionEvent({
				type: "created",
				accountId,
				subscriptionId: "sub_legacy",
				lookupKey: "secondlayer_launch_monthly",
				status: "active",
				created: T0,
				kind: "legacy",
			}),
		);
		expect((await planRow(accountId)).plan).toBe("build");
	});

	test("a redelivered subscription event is a duplicate", async () => {
		const accountId = await planAccount("sub-dup");
		const event = makeSubscriptionEvent({
			type: "created",
			accountId,
			subscriptionId: "sub_g",
			lookupKey: PRODUCTION_PLAN_MONTHLY,
			status: "active",
			created: T0,
		});
		expect(await processStripeEvent(db, event)).toBe("processed");
		expect(await processStripeEvent(db, event)).toBe("duplicate");
	});

	test("a Sentinel-tagged subscription never sets a plan", async () => {
		const accountId = await planAccount("sub-sentinel");
		const event = makeSubscriptionEvent({
			type: "created",
			accountId,
			subscriptionId: "sub_s",
			lookupKey: PRODUCTION_PLAN_MONTHLY,
			status: "active",
			created: T0,
		});
		(
			event.data.object as unknown as { metadata: Record<string, string> }
		).metadata.product = "sentinel";
		expect(await processStripeEvent(db, event)).toBe("ignored");
		expect((await planRow(accountId)).plan).toBe("build");
	});
});

describe.skipIf(!HAS_DB)("plan lapse marker", () => {
	function subscriptionEvent(
		accountId: string,
		type: "created" | "updated" | "deleted",
		lookupKey: string,
		created: number,
		eventId?: string,
	) {
		return makeSubscriptionEvent({
			type,
			accountId,
			subscriptionId: `sub_lapse_${accountId}`,
			lookupKey,
			status: type === "deleted" ? "canceled" : "active",
			created,
			eventId,
		});
	}

	async function lapseOf(accountId: string) {
		const row = await db
			.selectFrom("accounts")
			.select(["plan", "plan_lapse_pending_at"])
			.where("id", "=", accountId)
			.executeTakeFirstOrThrow();
		return {
			plan: row.plan,
			pendingAt: row.plan_lapse_pending_at?.getTime() ?? null,
		};
	}

	test("leaving the Contract state plan marks the lapse at the event time", async () => {
		const accountId = await planAccount("lapse-delete");
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "created", CONTRACT_STATE_PLAN_MONTHLY, T0),
		);
		expect((await lapseOf(accountId)).pendingAt).toBeNull();
		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"deleted",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 10,
			),
		);
		expect(await lapseOf(accountId)).toEqual({
			plan: "build",
			pendingAt: (T0 + 10) * 1000,
		});
	});

	test("a downgrade to production marks the lapse", async () => {
		const accountId = await planAccount("lapse-downgrade");
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "created", CONTRACT_STATE_PLAN_MONTHLY, T0),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "updated", PRODUCTION_PLAN_MONTHLY, T0 + 10),
		);
		expect(await lapseOf(accountId)).toEqual({
			plan: "production",
			pendingAt: (T0 + 10) * 1000,
		});
	});

	test("ending a production plan marks nothing", async () => {
		const accountId = await planAccount("lapse-production");
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "created", PRODUCTION_PLAN_MONTHLY, T0),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "deleted", PRODUCTION_PLAN_MONTHLY, T0 + 10),
		);
		expect(await lapseOf(accountId)).toEqual({
			plan: "build",
			pendingAt: null,
		});
	});

	test("an internal account never lapses", async () => {
		const accountId = await planAccount("lapse-internal");
		await db
			.updateTable("accounts")
			.set({ internal: true })
			.where("id", "=", accountId)
			.execute();
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "created", CONTRACT_STATE_PLAN_MONTHLY, T0),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"deleted",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 10,
			),
		);
		expect((await lapseOf(accountId)).pendingAt).toBeNull();
	});

	test("re-subscribing clears the lapse and a replayed older cancel changes nothing", async () => {
		const accountId = await planAccount("lapse-resubscribe");
		const cancelId = `evt_lapse_cancel_${crypto.randomUUID()}`;
		await processStripeEvent(
			db,
			subscriptionEvent(accountId, "created", CONTRACT_STATE_PLAN_MONTHLY, T0),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"deleted",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 10,
				cancelId,
			),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"created",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 20,
			),
		);
		expect(await lapseOf(accountId)).toEqual({
			plan: "contract_state",
			pendingAt: null,
		});

		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"deleted",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 10,
				cancelId,
			),
		);
		await processStripeEvent(
			db,
			subscriptionEvent(
				accountId,
				"deleted",
				CONTRACT_STATE_PLAN_MONTHLY,
				T0 + 10,
			),
		);
		expect(await lapseOf(accountId)).toEqual({
			plan: "contract_state",
			pendingAt: null,
		});
	});
});

describe.skipIf(!HAS_DB)("plan invoices after a portal switch", () => {
	function switchedInvoice(accountId: string, price: string | object) {
		const event = makePlanInvoiceEvent(
			`evt_plan_sw_${crypto.randomUUID()}`,
			`in_${crypto.randomUUID()}`,
			{ kind: "production_plan", secondlayer_account_id: accountId },
		);
		const invoice = event.data.object as unknown as {
			lines: { data: Array<Record<string, unknown>> };
		};
		invoice.lines.data[0] = {
			...invoice.lines.data[0],
			pricing: { price_details: { price, product: "prod_x" } },
		};
		return event;
	}

	test("a production kind subscription on the contract state price grants usage credit", async () => {
		const accountId = await planAccount("switch-expanded");
		await processStripeEvent(
			db,
			switchedInvoice(accountId, { lookup_key: CONTRACT_STATE_PLAN_MONTHLY }),
			paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
		);
		expect(await balanceOf(accountId)).toBe(PLAN_MONTH_MICROS);
	});

	test("an unexpanded price id is resolved to its lookup key", async () => {
		const accountId = await planAccount("switch-id");
		const resolved: string[] = [];
		await processStripeEvent(
			db,
			switchedInvoice(accountId, "price_stub"),
			paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
			async (priceId) => {
				resolved.push(priceId);
				return CONTRACT_STATE_PLAN_MONTHLY;
			},
		);
		expect(resolved).toEqual(["price_stub"]);
		expect(await balanceOf(accountId)).toBe(PLAN_MONTH_MICROS);
	});

	test("a contract state kind subscription on a production price grants nothing", async () => {
		const accountId = await planAccount("switch-down");
		const event = makePlanInvoiceEvent(
			`evt_plan_sw_${crypto.randomUUID()}`,
			`in_${crypto.randomUUID()}`,
			planMetadata(accountId),
		);
		(
			event.data.object as unknown as {
				lines: { data: Array<Record<string, unknown>> };
			}
		).lines.data[0].pricing = {
			price_details: { price: { lookup_key: PRODUCTION_PLAN_MONTHLY } },
		};
		await processStripeEvent(
			db,
			event,
			paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
		);
		expect(await balanceOf(accountId)).toBeUndefined();
	});

	test("a production plan invoice grants nothing", async () => {
		const accountId = await planAccount("production-invoice");
		await processStripeEvent(
			db,
			makePlanInvoiceEvent(
				`evt_plan_pr_${crypto.randomUUID()}`,
				`in_${crypto.randomUUID()}`,
				{ kind: "production_plan", secondlayer_account_id: accountId },
			),
			paymentIntentIs(`pi_plan_${crypto.randomUUID()}`),
		);
		expect(await balanceOf(accountId)).toBeUndefined();
	});
});
