/**
 * Signature is verified against STRIPE_WEBHOOK_SECRET — bodies that don't
 * verify are rejected 400 (Stripe will retry). Verified events are audited
 * via `processed_stripe_events`; `checkout.session.completed` (prepaid
 * top-up) and `payment_intent.succeeded` (auto-refill) credit the balance,
 * and `invoice.paid` for a Contract state plan subscription
 * (`kind = "contract_state_plan"`) grants its included usage credit.
 * `charge.refunded` and `charge.dispute.created` take credit back (capped at
 * what the balance still holds): a top-up's money, or a plan charge's grant
 * in proportion to the money refunded, never more than that grant in total.
 * The plan invoice's payment intent is looked up from Stripe before the
 * transaction opens. Every credit and clawback is keyed on the payment
 * intent, so one payment moves the balance once.
 *
 * `customer.subscription.created|updated|deleted` for a plan subscription
 * (`kind = "production_plan"` or `"contract_state_plan"`) set `accounts.plan`.
 * The plan comes from the subscription's price lookup key, so a portal switch
 * between plans moves it; an event older than the one that last set the plan
 * changes nothing.
 *
 * Any other event type is acked 2xx with just the idempotency marker, so
 * Stripe never retries events we deliberately don't handle.
 *
 * The Stripe account is shared with Sentinel, which bills on its own
 * subscriptions and tags its objects `metadata.product = "sentinel"`. Those
 * events are acked and ignored before anything else runs: no marker, no
 * effect, whatever else their metadata says. Every handler added here must
 * stay behind that gate.
 *
 * Important: Hono's default body parser reads JSON, but Stripe signatures
 * are computed over the RAW bytes. We use `c.req.text()` then verify
 * with the SDK, which re-parses internally.
 */

import {
	planForPriceLookupKey,
	planForSubscriptionStatus,
} from "@secondlayer/platform/billing/account-tiers";
import {
	grantCredits,
	recordRefund,
	recordTopup,
} from "@secondlayer/platform/billing/meter";
import { CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH } from "@secondlayer/platform/billing/prices";
import {
	clearRefillPendingIntent,
	lockAccountCredits,
} from "@secondlayer/platform/db/queries/account-credits";
import {
	findOrCreateAccountByEmail,
	setStripeCustomerId,
} from "@secondlayer/platform/db/queries/accounts";
import {
	accountForLedgerKey,
	clawedBackUsdMicros,
	grantForLedgerKey,
	lastCumulativeCents,
} from "@secondlayer/platform/db/queries/usage-ledger";
import { logger } from "@secondlayer/shared";
import type { AccountPlan, Database } from "@secondlayer/shared/db";
import { getDb } from "@secondlayer/shared/db";
import { Hono } from "hono";
import { type ExpressionBuilder, type Kysely, sql } from "kysely";
import type Stripe from "stripe";
import { trackProductEvent } from "../lib/product-events.ts";
import {
	getStripeOrNull,
	getStripeWebhookSecretOrNull,
} from "../lib/stripe.ts";

const app = new Hono();

app.post("/", async (c) => {
	const signature = c.req.header("stripe-signature");
	if (!signature) {
		return c.json({ error: "Missing stripe-signature header" }, 400);
	}

	const stripe = getStripeOrNull();
	const secret = getStripeWebhookSecretOrNull();
	if (!stripe || !secret) {
		logger.info("Stripe webhook received but billing not configured", {
			hasKey: Boolean(stripe),
			hasSecret: Boolean(secret),
		});
		return c.json({ error: "billing_not_configured" }, 503);
	}

	const raw = await c.req.text();

	let event: Stripe.Event;
	try {
		event = await stripe.webhooks.constructEventAsync(raw, signature, secret);
	} catch (err) {
		logger.warn("Stripe webhook signature mismatch", {
			error: err instanceof Error ? err.message : String(err),
		});
		return c.json({ error: "Signature verification failed" }, 400);
	}

	logger.info("Stripe webhook received", {
		id: event.id,
		type: event.type,
		livemode: event.livemode,
	});

	let outcome: StripeWebhookOutcome;
	try {
		outcome = await processStripeEvent(
			getDb(),
			event,
			invoicePaymentIntentLookup(stripe),
			priceLookupKeyResolver(stripe),
		);
	} catch (err) {
		// The transaction rolled back — marker NOT persisted. Return 500 so
		// Stripe redelivers (backoff over ~3 days). A permanently-poisoned event
		// stops retrying on Stripe's side; far better than silently losing a paid
		// event by 200-ing a rolled-back effect.
		logger.error(
			"Stripe webhook handler failed; rolled back, signaling retry",
			{
				id: event.id,
				type: event.type,
				error: err instanceof Error ? err.message : String(err),
			},
		);
		return c.json({ error: "handler_failed" }, 500);
	}

	if (outcome === "ignored") {
		logger.info("Stripe webhook event belongs to Sentinel — ignored", {
			id: event.id,
			type: event.type,
		});
		return c.json({ received: true });
	}
	if (outcome === "duplicate") {
		logger.info("Stripe webhook event already processed — skipping", {
			id: event.id,
			type: event.type,
		});
		return c.body(null, 200);
	}
	return c.json({ received: true });
});

export type StripeWebhookOutcome = "processed" | "duplicate" | "ignored";

export type PaymentIntentForInvoice = (
	invoiceId: string,
) => Promise<string | null>;

export type LookupKeyForPrice = (priceId: string) => Promise<string | null>;

const SENTINEL_PRODUCT = "sentinel";
const CONTRACT_STATE_PLAN_KIND = "contract_state_plan";
const PRODUCTION_PLAN_KIND = "production_plan";
const YEARLY_PERIOD_MIN_DAYS = 45;
const SECONDS_PER_DAY = 86_400;

function invoicePaymentIntentLookup(stripe: Stripe): PaymentIntentForInvoice {
	return async (invoiceId) => {
		const { data } = await stripe.invoicePayments.list({
			invoice: invoiceId,
			limit: 1,
		});
		return stripeId(data[0]?.payment.payment_intent);
	};
}

const noPaymentIntent: PaymentIntentForInvoice = async () => null;

function priceLookupKeyResolver(stripe: Stripe): LookupKeyForPrice {
	return async (priceId) => (await stripe.prices.retrieve(priceId)).lookup_key;
}

const noLookupKey: LookupKeyForPrice = async () => null;

function planForMetadataKind(
	kind: string | undefined,
): Exclude<AccountPlan, "build"> | null {
	if (kind === PRODUCTION_PLAN_KIND) return "production";
	if (kind === CONTRACT_STATE_PLAN_KIND) return "contract_state";
	return null;
}

type MetadataCarrier = {
	metadata?: Record<string, string> | null;
	subscription_details?: { metadata?: Record<string, string> | null } | null;
	parent?: {
		subscription_details?: { metadata?: Record<string, string> | null } | null;
	} | null;
};

export function isSentinelEvent(event: Stripe.Event): boolean {
	const obj = event.data.object as unknown as MetadataCarrier | null;
	if (!obj) return false;
	return [
		obj.metadata,
		obj.subscription_details?.metadata,
		obj.parent?.subscription_details?.metadata,
	].some((m) => m?.product === SENTINEL_PRODUCT);
}

/**
 * Marker + effect in ONE transaction. If the handler throws, the whole
 * transaction (including the processed_stripe_events row) rolls back, so the
 * caller returns non-2xx and Stripe redelivers. Concurrent duplicate
 * deliveries serialize on the event_id unique constraint.
 */
export async function processStripeEvent(
	db: Kysely<Database>,
	event: Stripe.Event,
	paymentIntentForInvoice: PaymentIntentForInvoice = noPaymentIntent,
	lookupKeyForPrice: LookupKeyForPrice = noLookupKey,
): Promise<StripeWebhookOutcome> {
	if (isSentinelEvent(event)) return "ignored";
	const invoice = event.type === "invoice.paid" ? event.data.object : null;
	const contractStateInvoice = invoice
		? await contractStatePlanInvoice(invoice, lookupKeyForPrice)
		: null;
	const planPaymentIntentId =
		invoice && contractStateInvoice
			? await paymentIntentForInvoice(invoice.id)
			: null;
	return db.transaction().execute(async (trx) => {
		const inserted = await trx
			.insertInto("processed_stripe_events")
			.values({ event_id: event.id, event_type: event.type })
			.onConflict((oc) => oc.column("event_id").doNothing())
			.executeTakeFirst();
		if ((inserted.numInsertedOrUpdatedRows ?? 0n) === 0n) return "duplicate";

		if (event.type === "checkout.session.completed") {
			await onCheckoutCompleted(
				trx,
				event.data.object as Stripe.Checkout.Session,
				event.id,
			);
		} else if (event.type === "payment_intent.succeeded") {
			await onPaymentIntentSucceeded(
				trx,
				event.data.object as Stripe.PaymentIntent,
				event.id,
			);
		} else if (event.type === "payment_intent.payment_failed") {
			await onPaymentIntentFailed(
				trx,
				event.data.object as Stripe.PaymentIntent,
				event.id,
			);
		} else if (event.type === "invoice.paid") {
			await onInvoicePaid(
				trx,
				event.data.object as Stripe.Invoice,
				event.id,
				contractStateInvoice,
				planPaymentIntentId,
			);
		} else if (
			event.type === "customer.subscription.created" ||
			event.type === "customer.subscription.updated" ||
			event.type === "customer.subscription.deleted"
		) {
			await onSubscriptionChanged(trx, event, event.data.object);
		} else if (event.type === "charge.refunded") {
			await onChargeRefunded(trx, event.data.object as Stripe.Charge, event.id);
		} else if (event.type === "charge.dispute.created") {
			await onDisputeCreated(
				trx,
				event.data.object as Stripe.Dispute,
				event.id,
			);
		}
		return "processed";
	});
}

function stripeId(
	ref: string | { id: string } | null | undefined,
): string | null {
	if (!ref) return null;
	return typeof ref === "string" ? ref : ref.id;
}

function topupKey(paymentIntentId: string | null, eventId: string): string {
	return paymentIntentId ? `stripe:pi:${paymentIntentId}` : `stripe:${eventId}`;
}

function planGrantKey(paymentIntentId: string): string {
	return `stripe:plan:pi:${paymentIntentId}`;
}

function planDisputeKey(paymentIntentId: string, disputeId: string): string {
	return `stripe:dispute:${paymentIntentId}:${disputeId}`;
}

function minBigint(a: bigint, b: bigint): bigint {
	return a < b ? a : b;
}

async function remainingPlanGrant(
	db: Kysely<Database>,
	accountId: string,
	paymentIntentId: string,
	grant: { usdMicros: bigint },
): Promise<bigint> {
	const taken = await clawedBackUsdMicros(db, accountId, [
		`stripe:refund:${paymentIntentId}:`,
		`stripe:dispute:${paymentIntentId}:`,
	]);
	return grant.usdMicros - taken;
}

async function onCheckoutCompleted(
	db: Kysely<Database>,
	session: Stripe.Checkout.Session,
	eventId: string,
): Promise<void> {
	const kind = session.metadata?.kind;
	if (
		session.mode !== "payment" ||
		(kind !== "credits_topup" && kind !== "guest_credits_topup")
	) {
		return;
	}
	if (session.payment_status !== "paid") return;
	const cents = session.amount_total ?? 0;
	if (cents <= 0) return;

	let accountId: string | undefined;
	if (kind === "guest_credits_topup") {
		const rawEmail =
			session.metadata?.email ??
			session.customer_details?.email ??
			session.customer_email ??
			null;
		if (!rawEmail) {
			logger.warn("guest credits topup: no email on session", { eventId });
			return;
		}
		const { account, created } = await findOrCreateAccountByEmail(db, rawEmail);
		if (created) {
			trackProductEvent(
				{ distinctId: account.id },
				{ event: "account_created", properties: { via: "checkout" } },
			);
		}
		const customerId = stripeId(session.customer);
		if (customerId && !account.stripe_customer_id) {
			await setStripeCustomerId(db, account.id, customerId, null);
		}
		accountId = account.id;
	} else {
		accountId = session.metadata?.secondlayer_account_id;
		if (!accountId) {
			logger.warn("credits topup: no account_id in session metadata", {
				eventId,
			});
			return;
		}
	}

	const usdMicros = BigInt(cents) * 10_000n;
	const paymentIntentId = stripeId(session.payment_intent);
	const { balance } = await recordTopup(db, {
		accountId,
		usdMicros,
		source: "stripe:checkout",
		idempotencyKey: topupKey(paymentIntentId, eventId),
	});
	logger.info("Credited account from top-up", {
		eventId,
		accountId,
		cents,
		balanceUsdMicros: balance.toString(),
	});
}

async function onPaymentIntentSucceeded(
	db: Kysely<Database>,
	intent: Stripe.PaymentIntent,
	eventId: string,
): Promise<void> {
	if (intent.metadata?.kind !== "credits_refill") return;
	const accountId = intent.metadata.secondlayer_account_id;
	if (!accountId) {
		logger.warn("credits refill: no account_id in payment intent", { eventId });
		return;
	}
	const cents = intent.amount_received || intent.amount;
	if (cents <= 0) return;
	const usdMicros = BigInt(cents) * 10_000n;
	const { balance } = await recordTopup(db, {
		accountId,
		usdMicros,
		source: "stripe:refill",
		idempotencyKey: topupKey(intent.id, eventId),
	});
	await clearRefillPendingIntent(db, accountId, intent.id || undefined);
	logger.info("Credited account from refill", {
		eventId,
		accountId,
		cents,
		balanceUsdMicros: balance.toString(),
	});
}

function planInvoiceMetadata(
	invoice: Stripe.Invoice,
): Record<string, string> | null {
	const carrier = invoice as unknown as MetadataCarrier;
	const metadata =
		carrier.parent?.subscription_details?.metadata ??
		carrier.subscription_details?.metadata;
	return planForMetadataKind(metadata?.kind) ? (metadata ?? null) : null;
}

async function invoiceLinePlan(
	invoice: Stripe.Invoice,
	lookupKeyForPrice: LookupKeyForPrice,
): Promise<AccountPlan | null> {
	const price = invoice.lines?.data?.[0]?.pricing?.price_details?.price;
	if (!price) return null;
	const lookupKey =
		typeof price === "string"
			? await lookupKeyForPrice(price)
			: price.lookup_key;
	return planForPriceLookupKey(lookupKey);
}

async function contractStatePlanInvoice(
	invoice: Stripe.Invoice,
	lookupKeyForPrice: LookupKeyForPrice,
): Promise<Record<string, string> | null> {
	const metadata = planInvoiceMetadata(invoice);
	if (!metadata?.secondlayer_account_id || invoice.amount_paid <= 0) {
		return null;
	}
	const plan =
		(await invoiceLinePlan(invoice, lookupKeyForPrice)) ??
		planForMetadataKind(metadata.kind);
	return plan === "contract_state" ? metadata : null;
}

async function onInvoicePaid(
	db: Kysely<Database>,
	invoice: Stripe.Invoice,
	eventId: string,
	metadata: Record<string, string> | null,
	paymentIntentId: string | null,
): Promise<void> {
	if (!metadata) return;
	const accountId = metadata.secondlayer_account_id;
	if (!accountId) {
		logger.warn("contract state plan: no account_id in subscription metadata", {
			eventId,
			invoiceId: invoice.id,
		});
		return;
	}
	if (invoice.amount_paid <= 0) return;
	const months = invoiceMonths(invoice);
	const { balance } = await grantCredits(db, {
		accountId,
		usdMicros: CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH * BigInt(months),
		source: "stripe:contract-state-plan",
		idempotencyKey: paymentIntentId
			? planGrantKey(paymentIntentId)
			: `stripe:plan:invoice:${invoice.id}`,
	});
	logger.info("Granted Contract state plan usage credit", {
		eventId,
		accountId,
		months,
		balanceUsdMicros: balance.toString(),
	});
}

function subscriptionPaidPlan(
	subscription: Stripe.Subscription,
): Exclude<AccountPlan, "build"> | null {
	for (const item of subscription.items?.data ?? []) {
		const plan = planForPriceLookupKey(item.price?.lookup_key);
		if (plan === "production" || plan === "contract_state") return plan;
	}
	return planForMetadataKind(subscription.metadata?.kind);
}

function planLapsePendingAt(plan: AccountPlan, at: Date) {
	if (plan === "contract_state") return null;
	return sql<Date | null>`CASE
		WHEN accounts.plan = 'contract_state' AND NOT accounts.internal THEN ${at}::timestamptz
		ELSE accounts.plan_lapse_pending_at
	END`;
}

async function onSubscriptionChanged(
	db: Kysely<Database>,
	event: Stripe.Event,
	subscription: Stripe.Subscription,
): Promise<void> {
	const accountId = subscription.metadata?.secondlayer_account_id;
	const paidPlan = subscriptionPaidPlan(subscription);
	if (!paidPlan) return;
	if (!accountId) {
		logger.warn("plan subscription: no account_id in subscription metadata", {
			eventId: event.id,
			subscriptionId: subscription.id,
		});
		return;
	}
	const plan =
		event.type === "customer.subscription.deleted"
			? "build"
			: planForSubscriptionStatus(subscription.status, paidPlan);
	if (!plan) return;
	const at = new Date(event.created * 1000);
	const newerThanLastEvent = (eb: ExpressionBuilder<Database, "accounts">) =>
		eb.or([eb("plan_updated_at", "is", null), eb("plan_updated_at", "<", at)]);
	const updated = await db
		.updateTable("accounts")
		.set({
			plan,
			plan_subscription_id: plan === "build" ? null : subscription.id,
			plan_updated_at: at,
			plan_lapse_pending_at: planLapsePendingAt(plan, at),
		})
		.where("id", "=", accountId)
		.where(newerThanLastEvent)
		.$if(plan === "build", (qb) =>
			qb.where("plan_subscription_id", "=", subscription.id),
		)
		.executeTakeFirst();
	logger.info("Plan subscription event applied", {
		eventId: event.id,
		accountId,
		subscriptionId: subscription.id,
		plan,
		applied: (updated.numUpdatedRows ?? 0n) > 0n,
	});
}

function invoiceMonths(invoice: Stripe.Invoice): number {
	const period = invoice.lines?.data?.[0]?.period;
	if (!period) return 1;
	const days = (period.end - period.start) / SECONDS_PER_DAY;
	return days > YEARLY_PERIOD_MIN_DAYS ? 12 : 1;
}

async function onPaymentIntentFailed(
	db: Kysely<Database>,
	intent: Stripe.PaymentIntent,
	eventId: string,
): Promise<void> {
	if (intent.metadata?.kind !== "credits_refill") return;
	const accountId = intent.metadata.secondlayer_account_id;
	if (!accountId) return;
	await clearRefillPendingIntent(db, accountId, intent.id || undefined);
	logger.info("Cleared pending refill intent after payment failure", {
		eventId,
		accountId,
		paymentIntentId: intent.id,
	});
}

/**
 * charge.refunded: take back credit for money Stripe returned. The charge
 * carries the CUMULATIVE `amount_refunded`; each step claws back only what is
 * new since the last step recorded for the payment intent, so partial refunds
 * add up and a redelivered or out-of-order event never counts twice. The
 * account is whoever the payment intent's top-up or plan grant credited; a
 * plan charge takes back its grant in proportion to the money refunded, never
 * more than the grant has left after earlier refunds and disputes. Any
 * other charge is ignored.
 */
async function onChargeRefunded(
	db: Kysely<Database>,
	charge: Stripe.Charge,
	eventId: string,
): Promise<void> {
	const paymentIntentId = stripeId(charge.payment_intent);
	if (!paymentIntentId) return;
	const topupAccountId =
		(await accountForLedgerKey(db, `stripe:pi:${paymentIntentId}`)) ??
		creditAccountFromMetadata(charge.metadata);
	const grant = topupAccountId
		? null
		: await grantForLedgerKey(db, planGrantKey(paymentIntentId));
	const accountId = topupAccountId ?? grant?.accountId;
	if (!accountId) {
		logger.warn("refund for a charge that is not a known top-up or plan", {
			eventId,
			paymentIntentId,
		});
		return;
	}
	await lockAccountCredits(db, accountId);
	const prefix = `stripe:refund:${paymentIntentId}:`;
	const refundedCents = charge.amount_refunded;
	const newCents =
		refundedCents - (await lastCumulativeCents(db, accountId, prefix));
	if (newCents <= 0) return;
	if (grant && charge.amount <= 0) return;
	const usdMicros = grant
		? minBigint(
				(grant.usdMicros * BigInt(newCents)) / BigInt(charge.amount),
				await remainingPlanGrant(db, accountId, paymentIntentId, grant),
			)
		: BigInt(newCents) * 10_000n;
	if (usdMicros <= 0n) return;
	const { takenUsdMicros } = await recordRefund(db, {
		accountId,
		usdMicros,
		source: "stripe:refund",
		idempotencyKey: `${prefix}${refundedCents}`,
	});
	logger.info("Took back credit for a refund", {
		eventId,
		accountId,
		newCents,
		takenUsdMicros: takenUsdMicros.toString(),
	});
}

/**
 * charge.dispute.created: take back the disputed amount at once, capped at the
 * balance. The dispute's payment intent finds the top-up's account, or a plan
 * grant's, whose remainder is taken back; keyed per dispute, so a redelivery
 * claws back once. A dispute won later does not
 * restore the credit (handled by hand).
 */
async function onDisputeCreated(
	db: Kysely<Database>,
	dispute: Stripe.Dispute,
	eventId: string,
): Promise<void> {
	const paymentIntentId = stripeId(dispute.payment_intent);
	if (!paymentIntentId) {
		logger.warn("dispute with no payment intent", {
			eventId,
			disputeId: dispute.id,
		});
		return;
	}
	const topupAccountId = await accountForLedgerKey(
		db,
		`stripe:pi:${paymentIntentId}`,
	);
	const grant = topupAccountId
		? null
		: await grantForLedgerKey(db, planGrantKey(paymentIntentId));
	const accountId = topupAccountId ?? grant?.accountId;
	if (!accountId) {
		logger.warn("dispute for a payment that is not a known top-up or plan", {
			eventId,
			disputeId: dispute.id,
			paymentIntentId,
		});
		return;
	}
	if (dispute.amount <= 0) return;
	if (grant) await lockAccountCredits(db, accountId);
	const usdMicros = grant
		? await remainingPlanGrant(db, accountId, paymentIntentId, grant)
		: BigInt(dispute.amount) * 10_000n;
	if (usdMicros <= 0n) return;
	const { takenUsdMicros } = await recordRefund(db, {
		accountId,
		usdMicros,
		source: "stripe:dispute",
		idempotencyKey: grant
			? planDisputeKey(paymentIntentId, dispute.id)
			: `stripe:dispute:${dispute.id}`,
	});
	logger.info("Took back credit for a dispute", {
		eventId,
		accountId,
		disputeId: dispute.id,
		takenUsdMicros: takenUsdMicros.toString(),
	});
}

function creditAccountFromMetadata(
	metadata: Record<string, string> | null | undefined,
): string | null {
	const kind = metadata?.kind;
	if (kind !== "credits_topup" && kind !== "credits_refill") return null;
	return metadata?.secondlayer_account_id ?? null;
}

export default app;
