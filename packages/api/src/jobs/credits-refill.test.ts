import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import {
	creditCredits,
	getCreditRefill,
	setCreditRefill,
	setRefillPendingIntent,
} from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import type Stripe from "stripe";
import { runDueRefills, startCreditsRefillCron } from "./credits-refill.ts";

describe("credits refill cron", () => {
	let prev: string | undefined;

	beforeEach(() => {
		prev = process.env.INSTANCE_MODE;
		process.env.INSTANCE_MODE = "oss";
	});

	afterEach(() => {
		if (prev === undefined) delete process.env.INSTANCE_MODE;
		else process.env.INSTANCE_MODE = prev;
	});

	test("does not schedule in oss mode", () => {
		const stop = startCreditsRefillCron();
		stop();
		expect(typeof stop).toBe("function");
	});
});

const HAS_DB = !!process.env.DATABASE_URL;
const db = HAS_DB ? getDb() : (null as never);
const ids: string[] = [];

async function makeDueAccount(): Promise<{ id: string; email: string }> {
	const email = `refill-${crypto.randomUUID().slice(0, 8)}@example.com`;
	const row = await db
		.insertInto("accounts")
		.values({
			email,
			ghost: false,
			stripe_customer_id: `cus_${crypto.randomUUID()}`,
		})
		.returning("id")
		.executeTakeFirstOrThrow();
	ids.push(row.id);
	await creditCredits(db, row.id, 1_000_000n);
	await setCreditRefill(db, row.id, {
		belowUsdMicros: 5_000_000n,
		packUsd: 25,
	});
	return { id: row.id, email };
}

type Create = (
	params: Stripe.PaymentIntentCreateParams,
	opts?: Stripe.RequestOptions,
) => Promise<unknown>;

type Retrieve = (id: string) => Promise<unknown>;

function stubStripe(create: Create, retrieve?: Retrieve): Stripe {
	return {
		customers: {
			retrieve: async () => ({
				id: "cus_test",
				invoice_settings: { default_payment_method: "pm_test" },
			}),
		},
		paymentMethods: { list: async () => ({ data: [] }) },
		paymentIntents: {
			create,
			retrieve:
				retrieve ?? (async (id: string) => ({ id, status: "canceled" })),
		},
	} as unknown as Stripe;
}

afterAll(async () => {
	if (!HAS_DB || ids.length === 0) return;
	await db
		.deleteFrom("account_credits")
		.where("account_id", "in", ids)
		.execute();
	await db.deleteFrom("accounts").where("id", "in", ids).execute();
});

describe.skipIf(!HAS_DB)("runDueRefills", () => {
	test("charges with a per-attempt idempotency key and keeps auto top-up on", async () => {
		const { id } = await makeDueAccount();
		const seen: { params: Stripe.PaymentIntentCreateParams; key?: string }[] =
			[];
		const mails: unknown[] = [];
		await runDueRefills({
			stripe: stubStripe(async (params, opts) => {
				seen.push({ params, key: opts?.idempotencyKey });
				return { status: "succeeded" };
			}),
			sendEmail: async (m) => {
				mails.push(m);
				return { id: "x" } as never;
			},
		});
		const mine = seen.filter(
			(s) => s.params.metadata?.secondlayer_account_id === id,
		);
		expect(mine).toHaveLength(1);
		const refill = await getCreditRefill(db, id);
		expect(mine[0]?.key).toBe(`refill:${id}:${refill.lastAt?.toISOString()}`);
		expect(refill.belowUsdMicros).toBe(5_000_000n);
		expect(mails).toHaveLength(0);
	});

	test("two overlapping runners charge an account once", async () => {
		const { id } = await makeDueAccount();
		let charges = 0;
		const deps = {
			stripe: stubStripe(async (params) => {
				if (params.metadata?.secondlayer_account_id === id) charges += 1;
				return { status: "succeeded" };
			}),
			sendEmail: async () => ({ id: "x" }) as never,
		};
		await Promise.all([runDueRefills(deps), runDueRefills(deps)]);
		expect(charges).toBe(1);
	});

	test("an account topped up after the due list was read is not charged", async () => {
		const { id } = await makeDueAccount();
		await creditCredits(db, id, 10_000_000n);
		let charges = 0;
		await runDueRefills({
			stripe: stubStripe(async (params) => {
				if (params.metadata?.secondlayer_account_id === id) charges += 1;
				return { status: "succeeded" };
			}),
		});
		expect(charges).toBe(0);
		expect((await getCreditRefill(db, id)).lastAt).toBeNull();
	});

	test("a first decline keeps auto top-up on, sends no email, and retries once 15 minutes later", async () => {
		const { id, email } = await makeDueAccount();
		let calls = 0;
		const mails: { to: string; subject: string }[] = [];
		const at = (minutes: number) =>
			new Date(start.getTime() + minutes * 60_000);
		const start = new Date();
		const deps = (now: Date) => ({
			now,
			stripe: stubStripe(async (params) => {
				if (params.metadata?.secondlayer_account_id === id) calls += 1;
				throw Object.assign(new Error("Your card was declined."), {
					type: "StripeCardError",
					code: "card_declined",
				});
			}),
			sendEmail: async (m: { to: string; subject: string }) => {
				mails.push(m);
				return { id: "x" } as never;
			},
		});

		await runDueRefills(deps(at(0)));
		expect(calls).toBe(1);
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBe(5_000_000n);
		expect(mails.filter((m) => m.to === email)).toHaveLength(0);

		await runDueRefills(deps(at(11)));
		expect(calls).toBe(1);

		await runDueRefills(deps(at(16)));
		expect(calls).toBe(2);
		const refill = await getCreditRefill(db, id);
		expect(refill.belowUsdMicros).toBeNull();
		expect(refill.packUsd).toBeNull();
		expect(mails.filter((m) => m.to === email)).toHaveLength(1);
		expect(mails.find((m) => m.to === email)?.subject).toContain("declined");

		await runDueRefills(deps(at(60)));
		expect(calls).toBe(2);
		expect(mails.filter((m) => m.to === email)).toHaveLength(1);
	});

	test("a retry that goes through clears the decline, so the next decline gets its own retry", async () => {
		const { id } = await makeDueAccount();
		const start = new Date();
		const at = (minutes: number) =>
			new Date(start.getTime() + minutes * 60_000);
		const decline = stubStripe(async () => {
			throw Object.assign(new Error("declined"), { code: "card_declined" });
		});
		await runDueRefills({ now: at(0), stripe: decline });
		await runDueRefills({
			now: at(16),
			stripe: stubStripe(async () => ({ id: "pi_ok", status: "succeeded" })),
		});
		await db
			.updateTable("account_credits")
			.set({ refill_pending_intent_id: null })
			.where("account_id", "=", id)
			.execute();
		await runDueRefills({
			now: at(30),
			stripe: decline,
			sendEmail: async () => ({ id: "x" }) as never,
		});
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBe(5_000_000n);
	});

	test("an account at rest waits out the 10-minute cooldown, not an hour", async () => {
		const { id } = await makeDueAccount();
		const start = new Date();
		const at = (minutes: number) =>
			new Date(start.getTime() + minutes * 60_000);
		let charges = 0;
		const stripe = stubStripe(async (params) => {
			if (params.metadata?.secondlayer_account_id === id) charges += 1;
			return { status: "succeeded" };
		});
		await runDueRefills({ now: at(0), stripe });
		await runDueRefills({ now: at(9), stripe });
		expect(charges).toBe(1);
		await runDueRefills({ now: at(11), stripe });
		expect(charges).toBe(2);
	});

	test("authentication_required turns it off with the authentication email", async () => {
		const { id, email } = await makeDueAccount();
		const mails: { to: string; subject: string }[] = [];
		await runDueRefills({
			stripe: stubStripe(async () => {
				throw Object.assign(new Error("auth"), {
					type: "StripeCardError",
					code: "authentication_required",
				});
			}),
			sendEmail: async (m) => {
				mails.push(m as never);
				return { id: "x" } as never;
			},
		});
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBeNull();
		const mine = mails.filter((m) => m.to === email);
		expect(mine).toHaveLength(1);
		expect(mine[0]?.subject).toContain("authentication");
	});

	test("a requires_action intent counts as authentication_required", async () => {
		const { id } = await makeDueAccount();
		await runDueRefills({
			stripe: stubStripe(async () => ({ status: "requires_action" })),
			sendEmail: async () => ({ id: "x" }) as never,
		});
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBeNull();
	});

	test("a transient Stripe error keeps auto top-up on and sends no email", async () => {
		const { id } = await makeDueAccount();
		const mails: unknown[] = [];
		await runDueRefills({
			stripe: stubStripe(async () => {
				throw Object.assign(new Error("network"), {
					type: "StripeConnectionError",
				});
			}),
			sendEmail: async (m) => {
				mails.push(m);
				return { id: "x" } as never;
			},
		});
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBe(5_000_000n);
		expect(mails).toHaveLength(0);
	});

	test("a failed email doesn't undo turning auto top-up off", async () => {
		const { id } = await makeDueAccount();
		await runDueRefills({
			stripe: stubStripe(async () => {
				throw Object.assign(new Error("auth"), {
					code: "authentication_required",
				});
			}),
			sendEmail: async () => {
				throw new Error("smtp down");
			},
		});
		expect((await getCreditRefill(db, id)).belowUsdMicros).toBeNull();
	});

	test("persists refill_pending_intent_id and skips creating a second intent while active", async () => {
		const { id } = await makeDueAccount();
		let createCalls = 0;
		const retrieved: string[] = [];

		await runDueRefills({
			stripe: stubStripe(async (params) => {
				if (params.metadata?.secondlayer_account_id === id) {
					createCalls += 1;
					return { id: "pi_refill_1", status: "processing" };
				}
				return { status: "succeeded" };
			}),
		});
		expect(createCalls).toBe(1);

		const stored = await db
			.selectFrom("account_credits")
			.select("refill_pending_intent_id")
			.where("account_id", "=", id)
			.executeTakeFirstOrThrow();
		expect(stored.refill_pending_intent_id).toBe("pi_refill_1");

		await db
			.updateTable("account_credits")
			.set({ refill_last_at: new Date(Date.now() - 2 * 60 * 60 * 1000) })
			.where("account_id", "=", id)
			.execute();

		for (const activeStatus of ["processing", "succeeded"] as const) {
			await db
				.updateTable("account_credits")
				.set({ refill_last_at: new Date(Date.now() - 2 * 60 * 60 * 1000) })
				.where("account_id", "=", id)
				.execute();
			await runDueRefills({
				stripe: stubStripe(
					async (params) => {
						if (params.metadata?.secondlayer_account_id === id) {
							createCalls += 1;
						}
						return { id: "pi_should_not_run", status: "succeeded" };
					},
					async (intentId) => {
						retrieved.push(intentId);
						return { id: intentId, status: activeStatus };
					},
				),
			});
			expect(createCalls).toBe(1);
		}
		expect(retrieved).toEqual(["pi_refill_1", "pi_refill_1"]);
	});

	test("clears canceled pending intent and creates a fresh PaymentIntent", async () => {
		const { id } = await makeDueAccount();
		await setRefillPendingIntent(db, id, "pi_stale_canceled");

		let createCalls = 0;
		await runDueRefills({
			stripe: stubStripe(
				async (params) => {
					if (params.metadata?.secondlayer_account_id === id) {
						createCalls += 1;
						return { id: "pi_fresh_2", status: "succeeded" };
					}
					return { status: "succeeded" };
				},
				async (intentId) => ({ id: intentId, status: "canceled" }),
			),
		});

		expect(createCalls).toBe(1);
		const stored = await db
			.selectFrom("account_credits")
			.select("refill_pending_intent_id")
			.where("account_id", "=", id)
			.executeTakeFirstOrThrow();
		expect(stored.refill_pending_intent_id).toBe("pi_fresh_2");
	});
});
