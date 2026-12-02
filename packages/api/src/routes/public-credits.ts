import { normalizeEmail } from "@secondlayer/platform/db/queries/accounts";
import { logger } from "@secondlayer/shared";
import { Hono } from "hono";
import { getStripeOrNull } from "../lib/stripe.ts";
import { InvalidJSONError } from "../middleware/error.ts";
import {
	CREDIT_PACKS_USD,
	type StripeClient,
	isCreditPack,
} from "./billing.ts";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function dashboardBaseUrl(): string {
	return process.env.DASHBOARD_URL ?? "https://secondlayer.tools";
}

export async function createGuestCreditsCheckoutSession(opts: {
	stripe: StripeClient;
	email: string;
	usd: number;
	successUrl: string;
	cancelUrl: string;
}): Promise<string | null> {
	const metadata = {
		kind: "guest_credits_topup",
		email: opts.email,
		pack_usd: String(opts.usd),
	};
	const session = await opts.stripe.checkout.sessions.create({
		mode: "payment",
		payment_method_types: ["card"],
		customer_email: opts.email,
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
			metadata,
		},
	});
	return session.url;
}

export function createPublicCreditsApp(deps?: {
	getStripe?: () => StripeClient | null;
}): Hono {
	const app = new Hono();

	app.get("/packs", (c) => c.json({ packs: CREDIT_PACKS_USD }));

	app.post("/checkout", async (c) => {
		const body = (await c.req.json().catch(() => {
			throw new InvalidJSONError();
		})) as { email?: unknown; amount?: unknown };

		const email =
			typeof body.email === "string" ? normalizeEmail(body.email) : "";
		if (!EMAIL_RE.test(email)) {
			return c.json({ error: "email must be a valid address" }, 400);
		}

		const usd =
			typeof body.amount === "number" ? body.amount : Number(body.amount);
		if (!isCreditPack(usd)) {
			return c.json(
				{
					error: `amount must be one of ${CREDIT_PACKS_USD.join(", ")} (USD)`,
				},
				400,
			);
		}

		const stripe = deps?.getStripe ? deps.getStripe() : getStripeOrNull();
		if (!stripe) {
			logger.info("Guest credits checkout called but Stripe not configured");
			return c.json({ error: "billing_not_configured" }, 503);
		}

		const url = await createGuestCreditsCheckoutSession({
			stripe,
			email,
			usd,
			successUrl: `${dashboardBaseUrl()}/p/archive?topup=success`,
			cancelUrl: `${dashboardBaseUrl()}/p/archive?topup=cancelled`,
		});
		if (!url) return c.json({ error: "checkout_failed" }, 502);
		return c.json({ url });
	});

	return app;
}

const app: Hono = createPublicCreditsApp();

export default app;
