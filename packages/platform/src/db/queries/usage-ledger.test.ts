import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import {
	grantCredits,
	meter,
	recordRefund,
	recordTopup,
} from "../../billing/meter.ts";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "../../billing/prices.ts";
import { upsertStackStates } from "./hosted-stack-state.ts";
import {
	clawedBackUsdMicros,
	creditsAdded,
	grantForLedgerKey,
	hostedStackSnapshot,
	lastCumulativeCents,
	monthlyQuantity,
	rowsByKeyDaily,
	rowsDaily,
	rowsHourlyToday,
	rowsPerCallHistogram,
} from "./usage-ledger.ts";

const HAS_DB = !!process.env.DATABASE_URL;

const db = HAS_DB ? getDb() : (null as never);

const accountIds: string[] = [];

async function makeAccount(): Promise<string> {
	const row = await db
		.insertInto("accounts")
		.values({ email: null, ghost: true })
		.returning("id")
		.executeTakeFirstOrThrow();
	accountIds.push(row.id);
	return row.id;
}

let accountId: string;

beforeEach(async () => {
	if (!HAS_DB) return;
	accountId = await makeAccount();
});

afterEach(async () => {
	if (!HAS_DB) return;
	await db
		.deleteFrom("usage_ledger")
		.where("account_id", "=", accountId)
		.execute();
});

afterAll(async () => {
	if (!HAS_DB) return;
	if (accountIds.length > 0) {
		await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
	}
});

describe.skipIf(!HAS_DB)(
	"hostedStackSnapshot — memory24h hour bucketing",
	() => {
		test("two rows landing in the same hour (e.g. a retried flush re-dated at insert time) sum into one bucket, not two", async () => {
			const now = new Date("2026-09-28T12:00:00.000Z");
			// Both fall in the 10:00 UTC hour, minutes apart — the exact shape a
			// retry-dated-at-flush-time bug produces (several samples pinned to
			// one instant), which the aggregate must collapse to one point.
			await meter(db, {
				accountId,
				unit: "memory.gb_hour",
				quantity: 0.5,
				observedQuantity: 0.3,
				source: "test",
				idempotencyKey: `bucket-a-${accountId}`,
				occurredAt: new Date("2026-09-28T10:05:00.000Z"),
			});
			await meter(db, {
				accountId,
				unit: "memory.gb_hour",
				quantity: 0.5,
				observedQuantity: 0.35,
				source: "test",
				idempotencyKey: `bucket-b-${accountId}`,
				occurredAt: new Date("2026-09-28T10:40:00.000Z"),
			});

			const snapshot = await hostedStackSnapshot(db, accountId, now);
			expect(snapshot.memory24h).toHaveLength(1);
			expect(snapshot.memory24h[0]?.hour).toBe("2026-09-28T10:00:00.000Z");
			expect(snapshot.memory24h[0]?.billedGb).toBeCloseTo(1.0, 6);
			expect(snapshot.memory24h[0]?.observedGb).toBeCloseTo(0.65, 6);
		});

		test("many same-hour duplicates across the window still collapse to one bucket per distinct hour", async () => {
			const now = new Date("2026-09-28T12:00:00.000Z");
			// 3 rows each for 24 distinct hours (0..23h ago) — 72 rows total, all
			// within the 24h window, clustered so several land in the same UTC
			// hour together. Bucketing must report exactly 24 points, never 72.
			let i = 0;
			for (let h = 0; h < 24; h++) {
				for (let s = 0; s < 3; s++) {
					i++;
					// Offset by seconds, never minutes — stays inside hour `h`'s own
					// bucket instead of spilling into the adjacent one.
					await meter(db, {
						accountId,
						unit: "memory.gb_hour",
						quantity: 0.5,
						observedQuantity: 0.4,
						source: "test",
						idempotencyKey: `bucket-many-${accountId}-${i}`,
						occurredAt: new Date(now.getTime() - h * 60 * 60 * 1000 + s * 1000),
					});
				}
			}

			const snapshot = await hostedStackSnapshot(db, accountId, now);
			expect(snapshot.memory24h).toHaveLength(24);
		});

		test("ordinary one-row-per-hour data still reports one point per hour, oldest first", async () => {
			const now = new Date("2026-09-28T12:00:00.000Z");
			await meter(db, {
				accountId,
				unit: "memory.gb_hour",
				quantity: 0.5,
				observedQuantity: 0.3,
				source: "test",
				idempotencyKey: `bucket-hour1-${accountId}`,
				occurredAt: new Date("2026-09-28T10:00:00.000Z"),
			});
			await meter(db, {
				accountId,
				unit: "memory.gb_hour",
				quantity: 0.5,
				observedQuantity: 0.32,
				source: "test",
				idempotencyKey: `bucket-hour2-${accountId}`,
				occurredAt: new Date("2026-09-28T11:00:00.000Z"),
			});

			const snapshot = await hostedStackSnapshot(db, accountId, now);
			expect(snapshot.memory24h).toHaveLength(2);
			expect(snapshot.memory24h[0]?.hour).toBe("2026-09-28T10:00:00.000Z");
			expect(snapshot.memory24h[1]?.hour).toBe("2026-09-28T11:00:00.000Z");
		});

		test("state comes from the reported stack, never from ledger rows", async () => {
			const now = new Date("2026-09-28T12:00:00.000Z");
			const charge = (key: string, occurredAt: Date) =>
				meter(db, {
					accountId,
					unit: "memory.gb_hour",
					quantity: 0.5,
					observedQuantity: 0.3,
					source: "test",
					idempotencyKey: `${key}-${accountId}`,
					occurredAt,
				});

			const none = await hostedStackSnapshot(db, accountId, now);
			expect(none.state).toBe("none");
			expect(none.lastChargedAt).toBeNull();

			// A fresh heartbeat with nothing reported is still no stack.
			const chargedAt = new Date("2026-09-28T11:50:00.000Z");
			await charge("state-new", chargedAt);
			const unreported = await hostedStackSnapshot(db, accountId, now);
			expect(unreported.state).toBe("none");
			expect(unreported.lastChargedAt).toBe(chargedAt.toISOString());

			await upsertStackStates(db, [
				{
					accountId,
					state: "stopped",
					stopReason: "idle",
					observedAt: now,
				},
			]);
			const stopped = await hostedStackSnapshot(db, accountId, now);
			expect(stopped.state).toBe("stopped_idle");
		});
	},
);

describe.skipIf(!HAS_DB)("rowsByKeyDaily", () => {
	test("gives each key 30 oldest-first days, zero-filled, ignoring old and unattributed rows", async () => {
		const now = new Date("2026-10-15T12:00:00.000Z");
		const keyA = crypto.randomUUID();
		const keyB = crypto.randomUUID();
		const keyC = crypto.randomUUID();
		const read = (
			suffix: string,
			quantity: number,
			occurredAt: Date,
			apiKeyId: string | null,
		) =>
			meter(db, {
				accountId,
				unit: "rows.delivered",
				quantity,
				source: "test",
				idempotencyKey: `by-key-daily-${suffix}-${accountId}`,
				occurredAt,
				apiKeyId,
			});
		await read("a1", 10, new Date("2026-10-10T03:00:00.000Z"), keyA);
		await read("a1b", 4, new Date("2026-10-10T20:00:00.000Z"), keyA);
		await read("a2", 5, new Date("2026-10-15T01:00:00.000Z"), keyA);
		// First day of the window: 2026-09-16.
		await read("b1", 3, new Date("2026-09-16T00:30:00.000Z"), keyB);
		// Outside the window.
		await read("a-old", 100, new Date("2026-09-15T23:00:00.000Z"), keyA);
		await read("c-old", 100, new Date("2026-09-01T00:00:00.000Z"), keyC);
		// Unattributed: counted for no key.
		await read("none", 7, new Date("2026-10-12T00:00:00.000Z"), null);

		const series = await rowsByKeyDaily(db, accountId, now);
		const a = series.get(keyA);
		expect(a).toHaveLength(30);
		// 2026-10-10 is day 24 of the window, today (10-15) is day 29.
		expect(a?.[24]).toBe(14);
		expect(a?.[29]).toBe(5);
		expect(a?.reduce((x, y) => x + y, 0)).toBe(19);
		expect(a?.[0]).toBe(0);
		expect(series.get(keyB)?.[0]).toBe(3);
		expect(series.has(keyC)).toBe(false);
		expect(series.size).toBe(2);
	});
});

describe.skipIf(!HAS_DB)("creditsAdded", () => {
	test("returns top-ups and grants newest first with positive amounts", async () => {
		await recordTopup(db, {
			accountId,
			usdMicros: 25_000_000n,
			source: "stripe",
			idempotencyKey: `credits-topup-${accountId}`,
			occurredAt: new Date("2026-10-02T10:00:00.000Z"),
		});
		await grantCredits(db, {
			accountId,
			usdMicros: 5_000_000n,
			source: "sentinel:starter",
			idempotencyKey: `credits-grant-${accountId}`,
			occurredAt: new Date("2026-10-09T10:00:00.000Z"),
		});

		const credits = await creditsAdded(db, accountId);
		expect(credits).toEqual([
			{
				occurredAt: "2026-10-09T10:00:00.000Z",
				kind: "grant",
				source: "sentinel:starter",
				usdMicros: "5000000",
			},
			{
				occurredAt: "2026-10-02T10:00:00.000Z",
				kind: "topup",
				source: "stripe",
				usdMicros: "25000000",
			},
		]);
	});

	test("never returns a regular charge", async () => {
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 10,
			source: "test",
			idempotencyKey: `credits-charge-${accountId}`,
			occurredAt: new Date("2026-10-03T10:00:00.000Z"),
		});
		expect(await creditsAdded(db, accountId)).toEqual([]);
	});

	test("honors the limit", async () => {
		for (let i = 0; i < 3; i++) {
			await grantCredits(db, {
				accountId,
				usdMicros: 1_000_000n,
				source: "test",
				idempotencyKey: `credits-limit-${i}-${accountId}`,
				occurredAt: new Date(`2026-10-0${i + 1}T10:00:00.000Z`),
			});
		}
		const credits = await creditsAdded(db, accountId, 2);
		expect(credits).toHaveLength(2);
		expect(credits[0]?.occurredAt).toBe("2026-10-03T10:00:00.000Z");
	});
});

describe.skipIf(!HAS_DB)("rows screen queries", () => {
	const now = new Date("2026-10-15T12:00:00.000Z");

	async function page(
		suffix: string,
		quantity: number,
		occurredAt: Date,
		source = "index",
		forAccount?: string,
	) {
		const id = forAccount ?? accountId;
		await meter(db, {
			accountId: id,
			unit: "rows.delivered",
			quantity,
			source,
			idempotencyKey: `rows-q-${suffix}-${id}`,
			occurredAt,
		});
	}

	test("rowsDaily groups by UTC day and source and splits free from paid per page", async () => {
		// Exhaust the allowance with one page, then read two more.
		await page(
			"exhaust",
			ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			new Date("2026-10-06T08:00:00.000Z"),
		);
		await page("paid-a", 40, new Date("2026-10-06T23:59:00.000Z"));
		await page("paid-b", 60, new Date("2026-10-07T00:01:00.000Z"), "streams");

		const days = await rowsDaily(db, accountId, 30, now);
		expect(days.map((d) => [d.date, d.source])).toEqual([
			["2026-10-06", "index"],
			["2026-10-07", "streams"],
		]);
		const first = days[0];
		expect(first?.rows).toBe(ROWS_DELIVERED_MONTHLY_ALLOWANCE + 40);
		expect(first?.freeRows).toBe(ROWS_DELIVERED_MONTHLY_ALLOWANCE);
		expect(first?.paidRows).toBe(40);
		expect(first?.calls).toBe(2);
		expect(Number(first?.paidUsdMicros)).toBeGreaterThan(0);
		expect(days[1]?.paidRows).toBe(60);
		expect(days[1]?.freeRows).toBe(0);
	});

	test("rowsDaily excludes rows older than the window and other accounts", async () => {
		const other = await makeAccount();
		await page("in", 5, new Date("2026-10-14T10:00:00.000Z"));
		// The 30-day window opens 2026-09-16 00:00 UTC.
		await page("old", 9, new Date("2026-09-15T23:59:00.000Z"));
		await page(
			"other",
			99,
			new Date("2026-10-14T10:00:00.000Z"),
			"index",
			other,
		);
		const days = await rowsDaily(db, accountId, 30, now);
		expect(days.map((d) => d.rows)).toEqual([5]);
		await db
			.deleteFrom("usage_ledger")
			.where("account_id", "=", other)
			.execute();
	});

	test("rowsHourlyToday buckets by UTC hour since midnight only", async () => {
		await page("h1", 3, new Date("2026-10-15T01:10:00.000Z"));
		await page("h2", 4, new Date("2026-10-15T01:50:00.000Z"));
		await page("yesterday", 8, new Date("2026-10-14T23:50:00.000Z"));
		const hours = await rowsHourlyToday(db, accountId, now);
		expect(hours).toEqual([
			{ hour: "2026-10-15T01:00:00.000Z", source: "index", rows: 7, calls: 2 },
		]);
	});

	test("rowsPerCallHistogram returns all five buckets, zero-filled", async () => {
		await page("b1", 1, new Date("2026-10-10T00:00:00.000Z"));
		await page("b2", 9, new Date("2026-10-10T00:01:00.000Z"));
		await page("b3", 10, new Date("2026-10-10T00:02:00.000Z"));
		await page("b4", 499, new Date("2026-10-10T00:03:00.000Z"));
		await page("b5", 1000, new Date("2026-10-10T00:04:00.000Z"));
		const bins = await rowsPerCallHistogram(db, accountId, 30, now);
		expect(bins.map((b) => [b.bucket, b.calls])).toEqual([
			["1-9", 2],
			["10-99", 1],
			["100-499", 1],
			["500-999", 0],
			["1000+", 1],
		]);
		expect(bins[0]?.rows).toBe(10);
	});

	test("rowsPerCallHistogram is all zeros for an account with no reads", async () => {
		const bins = await rowsPerCallHistogram(db, accountId, 30, now);
		expect(bins).toHaveLength(5);
		expect(bins.every((b) => b.calls === 0 && b.rows === 0)).toBe(true);
	});
});

describe.skipIf(!HAS_DB)("monthly usage totals", () => {
	async function ledgerSum(unit: string, from: Date, to: Date) {
		const row = await db
			.selectFrom("usage_ledger")
			.select((eb) => eb.fn.sum<string>("quantity").as("total"))
			.where("account_id", "=", accountId)
			.where("unit", "=", unit)
			.where("occurred_at", ">=", from)
			.where("occurred_at", "<", to)
			.executeTakeFirst();
		return Number(row?.total ?? 0);
	}

	test("two meter calls add up to the month's ledger sum", async () => {
		for (const [key, quantity] of [
			["a", 300],
			["b", 700],
		] as const) {
			await meter(db, {
				accountId,
				unit: "rows.delivered",
				quantity,
				source: "test",
				idempotencyKey: `total-${key}-${accountId}`,
			});
		}
		const now = new Date();
		const start = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
		);
		const end = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
		);
		expect(await monthlyQuantity(db, accountId, "rows.delivered")).toBe(1000);
		expect(await ledgerSum("rows.delivered", start, end)).toBe(1000);
	});

	test("a replayed idempotency key counts once", async () => {
		const input = {
			accountId,
			unit: "rows.delivered" as const,
			quantity: 250,
			source: "test",
			idempotencyKey: `replay-${accountId}`,
		};
		await meter(db, input);
		await meter(db, input);
		expect(await monthlyQuantity(db, accountId, "rows.delivered")).toBe(250);
	});

	test("an item dated in the previous UTC month lands in that month only", async () => {
		const now = new Date();
		const prev = new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15, 12),
		);
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 40,
			source: "test",
			idempotencyKey: `prev-${accountId}`,
			occurredAt: prev,
		});
		expect(await monthlyQuantity(db, accountId, "rows.delivered", prev)).toBe(
			40,
		);
		expect(await monthlyQuantity(db, accountId, "rows.delivered", now)).toBe(0);
	});

	test("fractional quantities total exactly", async () => {
		for (const key of ["a", "b"]) {
			await meter(db, {
				accountId,
				unit: "memory.gb_hour",
				quantity: 0.5,
				observedQuantity: 0.5,
				source: "test",
				idempotencyKey: `frac-${key}-${accountId}`,
			});
		}
		expect(await monthlyQuantity(db, accountId, "memory.gb_hour")).toBe(1);
	});

	test("deleting the account removes its totals", async () => {
		const id = await makeAccount();
		await meter(db, {
			accountId: id,
			unit: "rows.delivered",
			quantity: 5,
			source: "test",
			idempotencyKey: `cascade-${id}`,
		});
		await db.deleteFrom("accounts").where("id", "=", id).execute();
		const rows = await db
			.selectFrom("usage_monthly_totals")
			.select("account_id")
			.where("account_id", "=", id)
			.execute();
		expect(rows).toHaveLength(0);
	});
});

describe.skipIf(!HAS_DB)("lastCumulativeCents", () => {
	const refund = (id: string, key: string, cents: number) =>
		recordRefund(db, {
			accountId: id,
			usdMicros: BigInt(cents) * 10_000n,
			source: "stripe:refund",
			idempotencyKey: key,
		});

	test("returns the highest cumulative refund recorded under the prefix for the account", async () => {
		await refund(accountId, "stripe:refund:pi_A:500", 500);
		await refund(accountId, "stripe:refund:pi_A:1200", 1200);
		expect(
			await lastCumulativeCents(db, accountId, "stripe:refund:pi_A:"),
		).toBe(1200);
	});

	test("ignores another account's refund rows that share the prefix", async () => {
		const other = await makeAccount();
		await refund(accountId, "stripe:refund:pi_A:1200", 1200);
		await refund(other, "stripe:refund:pi_A:9000", 9000);
		expect(
			await lastCumulativeCents(db, accountId, "stripe:refund:pi_A:"),
		).toBe(1200);
		await db
			.deleteFrom("usage_ledger")
			.where("account_id", "=", other)
			.execute();
	});

	test("returns 0 when no refund matches the prefix", async () => {
		await refund(accountId, "stripe:refund:pi_A:500", 500);
		expect(
			await lastCumulativeCents(db, accountId, "stripe:refund:pi_B:"),
		).toBe(0);
	});
});

describe.skipIf(!HAS_DB)("grantForLedgerKey", () => {
	test("returns a grant's account and positive amount, and nothing for a top-up under the key", async () => {
		const grantKey = `stripe:plan:pi:grant-${accountId}`;
		const topupKey = `stripe:pi:topup-${accountId}`;
		await grantCredits(db, {
			accountId,
			usdMicros: 100_000_000n,
			source: "stripe:contract-state-plan",
			idempotencyKey: grantKey,
		});
		await recordTopup(db, {
			accountId,
			usdMicros: 25_000_000n,
			source: "stripe:checkout",
			idempotencyKey: topupKey,
		});
		expect(await grantForLedgerKey(db, grantKey)).toEqual({
			accountId,
			usdMicros: 100_000_000n,
		});
		expect(await grantForLedgerKey(db, topupKey)).toBeNull();
		expect(await grantForLedgerKey(db, `missing-${accountId}`)).toBeNull();
	});
});

describe.skipIf(!HAS_DB)("clawedBackUsdMicros", () => {
	test("sums the account's refund rows under any of the prefixes", async () => {
		const other = await makeAccount();
		const take = (id: string, key: string, usdMicros: bigint) =>
			recordRefund(db, {
				accountId: id,
				usdMicros,
				source: "stripe:refund",
				idempotencyKey: key,
			});
		await take(accountId, `stripe:refund:pi_${accountId}:500`, 30_000_000n);
		await take(accountId, `stripe:dispute:pi_${accountId}:dp_1`, 20_000_000n);
		await take(accountId, `stripe:refund:pi_x_${accountId}:500`, 7_000_000n);
		await take(other, `stripe:refund:pi_${accountId}:900`, 9_000_000n);
		expect(
			await clawedBackUsdMicros(db, accountId, [
				`stripe:refund:pi_${accountId}:`,
				`stripe:dispute:pi_${accountId}:`,
			]),
		).toBe(50_000_000n);
		await db
			.deleteFrom("usage_ledger")
			.where("account_id", "=", other)
			.execute();
	});
});
