/**
 * Credit lands on payment_intent.succeeded (kind=credits_refill), not here.
 * We claim the attempt (a conditional write of refill_last_at that only one
 * runner wins) before charging, so a crash or an overlapping run cannot
 * double-fire inside the cooldown, and key the Stripe charge on the stored
 * timestamp (`refill:<accountId>:<refill_last_at>`) so a retried call can't
 * charge twice.
 *
 * A first decline is retried once, `REFILL_RETRY_AFTER_DECLINE_MS` later. A
 * second decline, or an authentication-required charge, turns auto top-up
 * OFF for the account and sends the owner one email: the owner turns it back
 * on themselves. Transient Stripe errors (network, 5xx, rate limit) aren't a
 * failed charge; those keep the setting and wait for the next cooldown.
 */

import {
	claimRefill,
	clearRefillPendingIntent,
	listDueRefills,
	setCreditRefill,
	setRefillDeclined,
	setRefillPendingIntent,
} from "@secondlayer/platform/db/queries/account-credits";
import { getAccountById } from "@secondlayer/platform/db/queries/accounts";
import { getErrorMessage, logger } from "@secondlayer/shared";
import { getDb } from "@secondlayer/shared/db";
import { renderEmail, sendEmail } from "@secondlayer/shared/email";
import { getInstanceMode } from "@secondlayer/shared/mode";
import type Stripe from "stripe";
import { getStripeOrNull } from "../lib/stripe.ts";
import { scheduleCron } from "./cron-schedule.ts";

const CREDITS_LINK = "https://secondlayer.tools/account/credits";

const INTERVAL_MS = 2 * 60 * 1000;

export function startCreditsRefillCron(): () => void {
	if (getInstanceMode() !== "platform") {
		logger.info("Credits refill cron skipped (not platform mode)");
		return () => {};
	}

	const tick = async () => {
		try {
			await runDueRefills();
		} catch (err) {
			logger.error("Credits refill cron error", {
				error: getErrorMessage(err),
			});
		}
	};

	return scheduleCron(tick, INTERVAL_MS, INTERVAL_MS);
}

export type RefillDeps = {
	stripe?: Stripe | null;
	sendEmail?: typeof sendEmail;
	now?: Date;
};

function isTransientStripeError(err: unknown): boolean {
	const type = (err as { type?: string } | null)?.type;
	return (
		type === "StripeConnectionError" ||
		type === "StripeAPIError" ||
		type === "StripeRateLimitError"
	);
}

function failureReason(err: unknown): "declined" | "authentication" {
	const e = err as { code?: string; decline_code?: string } | null;
	return e?.code === "authentication_required" ||
		e?.decline_code === "authentication_required"
		? "authentication"
		: "declined";
}

async function turnOffRefill(
	accountId: string,
	reason: "declined" | "authentication",
	packUsd: number,
	send: typeof sendEmail,
): Promise<void> {
	const db = getDb();
	await setCreditRefill(db, accountId, { belowUsdMicros: null, packUsd: null });
	const account = await getAccountById(db, accountId);
	if (!account?.email) return;
	const subject =
		reason === "authentication"
			? "Auto top-up is off: your card needs authentication"
			: "Auto top-up is off: your card was declined";
	const refill = `$${packUsd.toFixed(2)}`;
	const { html, text } = renderEmail({
		heading: "Auto top-up is off",
		preheader:
			reason === "authentication"
				? "Your bank asked for a step we can't do automatically."
				: "It was declined twice. Add credits or update your card.",
		paragraphs:
			reason === "authentication"
				? [
						`We tried to add ${refill} to your balance and your bank asked for authentication we can't complete on our own. We turned auto top-up off and won't try again.`,
						"Add credits once by hand to authenticate the card, then turn auto top-up back on.",
					]
				: [
						`We tried twice to add ${refill} to your balance and your card was declined both times. We turned auto top-up off and won't try again.`,
						"Add credits or update your card, then turn it back on.",
					],
		facts: [{ label: "Refill", value: refill }],
		figure: "auto top-up",
		status: {
			tone: "alarm",
			text:
				reason === "authentication"
					? "Authentication required"
					: "Card declined",
		},
		cta: { label: "Add credits", url: CREDITS_LINK },
		footnote: "You get this because auto top-up was on.",
	});
	try {
		await send({ to: account.email, subject, html, text });
	} catch (err) {
		logger.error("Credits refill failure email not sent", {
			accountId,
			error: getErrorMessage(err),
		});
	}
}

export async function runDueRefills(deps: RefillDeps = {}): Promise<number> {
	const stripe = deps.stripe !== undefined ? deps.stripe : getStripeOrNull();
	if (!stripe) {
		logger.info("Credits refill skipped — Stripe not configured");
		return 0;
	}

	const db = getDb();
	const now = deps.now ?? new Date();
	const due = await listDueRefills(db, now);
	let charged = 0;

	for (const row of due) {
		let charging = false;
		const attemptAt = await claimRefill(db, row.accountId, now);
		if (!attemptAt) continue;
		try {
			if (row.refillPendingIntentId) {
				let pendingStatus: string | null = null;
				try {
					const pending = await stripe.paymentIntents.retrieve(
						row.refillPendingIntentId,
					);
					pendingStatus = pending.status;
				} catch (retrieveErr) {
					if (
						(retrieveErr as { code?: unknown } | null)?.code !==
						"resource_missing"
					) {
						throw retrieveErr;
					}
				}
				if (pendingStatus === "succeeded" || pendingStatus === "processing") {
					logger.info(
						"Credits refill skipped — pending payment intent active",
						{
							accountId: row.accountId,
							paymentIntentId: row.refillPendingIntentId,
							status: pendingStatus,
						},
					);
					continue;
				}
				await clearRefillPendingIntent(
					db,
					row.accountId,
					row.refillPendingIntentId,
				);
			}
			const customer = await stripe.customers.retrieve(row.stripeCustomerId);
			if ("deleted" in customer && customer.deleted) {
				logger.warn("Credits refill skipped — customer deleted", {
					accountId: row.accountId,
				});
				continue;
			}
			const defaultPm =
				typeof customer.invoice_settings?.default_payment_method === "string"
					? customer.invoice_settings.default_payment_method
					: customer.invoice_settings?.default_payment_method?.id;
			const paymentMethod =
				defaultPm ??
				(
					await stripe.paymentMethods.list({
						customer: row.stripeCustomerId,
						type: "card",
						limit: 1,
					})
				).data[0]?.id;
			if (!paymentMethod) {
				logger.warn("Credits refill skipped — no saved card", {
					accountId: row.accountId,
				});
				continue;
			}
			charging = true;
			const intent = await stripe.paymentIntents.create(
				{
					amount: row.packUsd * 100,
					currency: "usd",
					customer: row.stripeCustomerId,
					payment_method: paymentMethod,
					off_session: true,
					confirm: true,
					metadata: {
						kind: "credits_refill",
						secondlayer_account_id: row.accountId,
					},
				},
				{
					idempotencyKey: `refill:${row.accountId}:${attemptAt.toISOString()}`,
				},
			);
			if (intent.status === "requires_payment_method") {
				throw Object.assign(new Error("card_declined"), {
					code: "card_declined",
				});
			}
			if (intent.status === "requires_action") {
				throw Object.assign(new Error("authentication_required"), {
					code: "authentication_required",
				});
			}
			if (intent.id) {
				await setRefillPendingIntent(db, row.accountId, intent.id);
			}
			if (row.declinedAt) await setRefillDeclined(db, row.accountId, null);
			charged += 1;
			logger.info("Credits refill payment created", {
				accountId: row.accountId,
				packUsd: row.packUsd,
				balanceUsdMicros: row.balanceUsdMicros.toString(),
			});
		} catch (err) {
			logger.error("Credits refill charge failed", {
				accountId: row.accountId,
				error: getErrorMessage(err),
			});
			if (!charging || isTransientStripeError(err)) continue;
			const reason = failureReason(err);
			if (reason === "declined" && !row.declinedAt) {
				await setRefillDeclined(db, row.accountId, attemptAt);
				continue;
			}
			await turnOffRefill(
				row.accountId,
				reason,
				row.packUsd,
				deps.sendEmail ?? sendEmail,
			);
		}
	}

	return charged;
}
