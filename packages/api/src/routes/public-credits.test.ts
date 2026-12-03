import { describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import type Stripe from "stripe";
import type { StripeClient } from "./billing.ts";
import { createPublicCreditsApp } from "./public-credits.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);

describe("public-credits routes", () => {
	test("GET /packs returns the credit packs", async () => {
		const app = createPublicCreditsApp({ getStripe: () => null });
		const res = await app.request("/packs");
		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({ packs: [10, 25, 50, 100, 250, 500] });
	});

	test("POST /checkout rejects invalid email and invalid pack amounts", async () => {
		const app = createPublicCreditsApp({ getStripe: () => null });

		const badEmail = await app.request("/checkout", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "not-an-email", amount: 25 }),
		});
		expect(badEmail.status).toBe(400);

		const badAmount = await app.request("/checkout", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "guest@example.com", amount: 17 }),
		});
		expect(badAmount.status).toBe(400);
	});

	test("POST /checkout returns 503 when Stripe is not configured", async () => {
		const app = createPublicCreditsApp({ getStripe: () => null });
		const res = await app.request("/checkout", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: "guest@example.com", amount: 25 }),
		});
		expect(res.status).toBe(503);
	});

	test("POST /checkout defers account and Stripe customer creation until payment", async () => {
		const email = `guest-defer-${crypto.randomUUID()}@example.com`;
		let customerCreateCalls = 0;
		const sessionCalls: Stripe.Checkout.SessionCreateParams[] = [];

		const stubStripe = {
			customers: {
				create: async () => {
					customerCreateCalls += 1;
					throw new Error("must not create Stripe customer before payment");
				},
			},
			checkout: {
				sessions: {
					create: async (params: Stripe.Checkout.SessionCreateParams) => {
						sessionCalls.push(params);
						return { url: "https://checkout.stripe.com/c/pay/cs_guest_123" };
					},
				},
			},
		} as unknown as StripeClient;

		const app = createPublicCreditsApp({ getStripe: () => stubStripe });
		const res = await app.request("/checkout", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ email: `  ${email.toUpperCase()}  `, amount: 25 }),
		});

		expect(res.status).toBe(200);
		expect(await res.json()).toEqual({
			url: "https://checkout.stripe.com/c/pay/cs_guest_123",
		});
		expect(customerCreateCalls).toBe(0);
		expect(sessionCalls).toHaveLength(1);

		const params = sessionCalls[0];
		expect(params?.customer).toBeUndefined();
		expect(params?.customer_email).toBe(email);
		expect(params?.payment_intent_data?.setup_future_usage).toBeUndefined();
		expect(params?.metadata).toEqual({
			kind: "guest_credits_topup",
			email,
			pack_usd: "25",
		});
		expect(params?.payment_intent_data?.metadata).toEqual({
			kind: "guest_credits_topup",
			email,
			pack_usd: "25",
		});

		if (HAS_DB) {
			const account = await db
				.selectFrom("accounts")
				.select("id")
				.where("email", "=", email)
				.executeTakeFirst();
			expect(account).toBeUndefined();
		}
	});
});
