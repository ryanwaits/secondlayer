import {
	afterAll,
	afterEach,
	beforeEach,
	describe,
	expect,
	test,
} from "bun:test";
import { randomUUID } from "node:crypto";
import { getDb } from "@secondlayer/shared/db";
import {
	creditCredits,
	getCredits,
	getMonthlyCreditsSpend,
} from "../db/queries/account-credits.ts";
import { upsertCaps } from "../db/queries/account-spend-caps.ts";
import { usageForMonth } from "../db/queries/usage-ledger.ts";
import { grantCredits, meter } from "./meter.ts";
import {
	CREDIT_USD_MICROS_PER_ROW,
	CREDIT_USD_MICROS_PER_ROW_VOLUME,
	MONTHLY_ALLOWANCE,
	PRICES,
	RETIRED_METER_UNITS,
	ROWS_DELIVERED_MONTHLY_ALLOWANCE,
	ROWS_VOLUME_BREAK_BILLABLE_ROWS,
} from "./prices.ts";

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
	await db
		.deleteFrom("account_credits")
		.where("account_id", "=", accountId)
		.execute();
	await db
		.deleteFrom("account_spend_caps")
		.where("account_id", "=", accountId)
		.execute();
});

afterAll(async () => {
	if (!HAS_DB) return;
	if (accountIds.length > 0) {
		await db.deleteFrom("accounts").where("id", "in", accountIds).execute();
	}
});

describe.skipIf(!HAS_DB)("meter — rows.delivered characterization", () => {
	// Pins the exact $ amounts `debitCreditedRows` charged before plan-049
	// (packages/api/src/lib/read-credits.test.ts, pre-refactor): 5µ$/row
	// standard, 2µ$/row past the $50/mo commit tier. Allowance replaces the
	// old free-height-window, but once past the allowance these amounts must
	// not change.
	test("standard rate: 10 rows past the allowance cost 10 x 5µ$", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		const result = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 10,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		const expectedCost = 10n * CREDIT_USD_MICROS_PER_ROW;
		expect(result.usdMicros).toBe(expectedCost);
		expect(result.debited).toBe(true);
		expect(await getCredits(db, accountId)).toBe(1_000_000n - expectedCost);
		expect(await getMonthlyCreditsSpend(db, accountId)).toBe(expectedCost);
	});

	async function rowsCost(
		billedBefore: number,
		quantity: number,
		now = new Date(),
	): Promise<bigint> {
		await creditCredits(db, accountId, 1_000_000_000n);
		if (billedBefore > 0) {
			await meter(db, {
				accountId,
				unit: "rows.delivered",
				quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE + billedBefore,
				source: "test",
				idempotencyKey: randomUUID(),
				occurredAt: now,
			});
		}
		const result = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		return result.usdMicros;
	}

	test("the volume break is $250 of row spend: 50M billable rows", () => {
		expect(ROWS_VOLUME_BREAK_BILLABLE_ROWS).toBe(50_000_000);
	});

	test("at $249.99 of row spend the next row still bills at the base rate", async () => {
		const at24999 = ROWS_VOLUME_BREAK_BILLABLE_ROWS - 2_000;
		expect(BigInt(at24999) * CREDIT_USD_MICROS_PER_ROW).toBe(249_990_000n);
		expect(await rowsCost(at24999, 10)).toBe(10n * CREDIT_USD_MICROS_PER_ROW);
	});

	test("at $250 of row spend the next row bills at the volume rate", async () => {
		expect(await rowsCost(ROWS_VOLUME_BREAK_BILLABLE_ROWS, 10)).toBe(
			10n * CREDIT_USD_MICROS_PER_ROW_VOLUME,
		);
	});

	test("a charge that crosses the break splits at the break", async () => {
		expect(await rowsCost(ROWS_VOLUME_BREAK_BILLABLE_ROWS - 4, 10)).toBe(
			4n * CREDIT_USD_MICROS_PER_ROW + 6n * CREDIT_USD_MICROS_PER_ROW_VOLUME,
		);
	});

	test("allowance boundary: row 1,000,000 free, 1,000,001st charged", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		const atBoundary = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(atBoundary.usdMicros).toBe(0n);
		expect(atBoundary.viaAllowance).toBe(true);

		const pastBoundary = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 1,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(pastBoundary.usdMicros).toBe(CREDIT_USD_MICROS_PER_ROW);
		expect(pastBoundary.viaAllowance).toBe(false);
	});

	test("a batch straddling the allowance boundary is charged only for the excess", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		// Use up all but 5 rows of the allowance.
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE - 5,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		// A batch of 20 rows: 5 free, 15 billable.
		const result = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 20,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(result.usdMicros).toBe(15n * CREDIT_USD_MICROS_PER_ROW);
	});

	test("rows.delivered still refuses a charge the balance can't cover", async () => {
		// No credits — balance is 0, and the allowance is already exhausted.
		const now = new Date();
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		const result = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: 10,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(result.debited).toBe(false);
		expect(result.usdMicros).toBe(10n * CREDIT_USD_MICROS_PER_ROW);
		expect(await getCredits(db, accountId)).toBe(0n);

		const row = await db
			.selectFrom("usage_ledger")
			.selectAll()
			.where("id", "=", result.ledgerId)
			.executeTakeFirstOrThrow();
		expect(row.debited).toBe(false);
	});

	test("spend cap refuses the debit even with balance available", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		await upsertCaps(db, accountId, { monthly_cap_cents: 0 });
		const now = new Date();
		const result = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE + 10,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(result.debited).toBe(false);
		expect(await getCredits(db, accountId)).toBe(1_000_000n);
	});

	test("idempotent replay: the same key never charges twice", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		const key = randomUUID();
		const first = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE + 10,
			source: "test",
			idempotencyKey: key,
			occurredAt: now,
		});
		const balanceAfterFirst = await getCredits(db, accountId);
		expect(first.usdMicros).toBe(10n * CREDIT_USD_MICROS_PER_ROW);

		const replay = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE + 10,
			source: "test",
			idempotencyKey: key,
			occurredAt: now,
		});
		expect(replay.ledgerId).toBe(first.ledgerId);
		expect(replay.usdMicros).toBe(first.usdMicros);
		expect(await getCredits(db, accountId)).toBe(balanceAfterFirst);

		const rows = await db
			.selectFrom("usage_ledger")
			.select("id")
			.where("idempotency_key", "=", key)
			.execute();
		expect(rows).toHaveLength(1);
	});
});

describe.skipIf(!HAS_DB)("meter — flat-priced units (archive)", () => {
	test("archive.partition prices at $0.05 per partition, unaffected by allowance", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const result = await meter(db, {
			accountId,
			unit: "archive.partition",
			quantity: 1,
			source: "archive",
			idempotencyKey: randomUUID(),
		});
		expect(result.usdMicros).toBe(50_000n);
		expect(result.debited).toBe(true);
	});

	test("archive.partition.events prices at $0.15 per partition", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const result = await meter(db, {
			accountId,
			unit: "archive.partition.events",
			quantity: 1,
			source: "archive",
			idempotencyKey: randomUUID(),
		});
		expect(result.usdMicros).toBe(150_000n);
	});
});

describe.skipIf(!HAS_DB)("meter — fractional hosted-stack units", () => {
	test("memory.gb_hour prices a fractional GB-hour and stores the exact quantity", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const idempotencyKey = randomUUID();
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.375,
			source: "internal:provisioner",
			idempotencyKey,
		});
		expect(result.usdMicros).toBe(10_500n);
		expect(result.debited).toBe(true);
		const row = await db
			.selectFrom("usage_ledger")
			.select("quantity")
			.where("idempotency_key", "=", idempotencyKey)
			.executeTakeFirstOrThrow();
		expect(Number(row.quantity)).toBe(0.375);
	});

	test("storage.gb_day rounds a sub-µ$ charge to the nearest µ$", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const result = await meter(db, {
			accountId,
			unit: "storage.gb_day",
			quantity: 0.0001,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.usdMicros).toBe(1n);
	});

	test("a stack charge larger than the balance drains it to zero and records the row as owed", async () => {
		await creditCredits(db, accountId, 5_000n);
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.usdMicros).toBe(14_000n);
		expect(result.debited).toBe(false);
		expect(result.balanceAfter).toBe(0n);
		expect(await getMonthlyCreditsSpend(db, accountId)).toBe(5_000n);
		const row = await db
			.selectFrom("usage_ledger")
			.select(["debited", "usd_micros", "debited_usd_micros"])
			.where("id", "=", result.ledgerId)
			.executeTakeFirstOrThrow();
		expect(row.debited).toBe(false);
		expect(BigInt(row.usd_micros)).toBe(14_000n);
		// The 5,000 µ$ the balance held was taken; only the 9,000 µ$ remainder is owed.
		expect(BigInt(row.debited_usd_micros)).toBe(5_000n);
		expect(result.debitedUsdMicros).toBe(5_000n);
		const usage = await usageForMonth(db, accountId);
		const memory = usage.find((u) => u.unit === "memory.gb_hour");
		expect(memory?.usdMicros).toBe("14000");
		expect(memory?.unpaidUsdMicros).toBe("9000");
	});

	test("a fully covered stack charge records the whole price as taken and nothing unpaid", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.debited).toBe(true);
		expect(result.debitedUsdMicros).toBe(14_000n);
		const row = await db
			.selectFrom("usage_ledger")
			.select(["debited", "debited_usd_micros"])
			.where("id", "=", result.ledgerId)
			.executeTakeFirstOrThrow();
		expect(row.debited).toBe(true);
		expect(BigInt(row.debited_usd_micros)).toBe(14_000n);
		const usage = await usageForMonth(db, accountId);
		expect(
			usage.find((u) => u.unit === "memory.gb_hour")?.unpaidUsdMicros,
		).toBe("0");
	});

	test("a replay of a partially taken charge returns the recorded taken amount and never debits again", async () => {
		await creditCredits(db, accountId, 5_000n);
		const idempotencyKey = randomUUID();
		const input = {
			accountId,
			unit: "memory.gb_hour" as const,
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey,
		};
		await meter(db, input);
		await creditCredits(db, accountId, 50_000n);
		const replay = await meter(db, input);
		expect(replay.debitedUsdMicros).toBe(5_000n);
		expect(replay.debited).toBe(false);
		expect(await getCredits(db, accountId)).toBe(50_000n);
	});

	test("a charge refused by the cap records zero taken and the whole price unpaid", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		await upsertCaps(db, accountId, { monthly_cap_cents: 0 });
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.debitedUsdMicros).toBe(0n);
		const usage = await usageForMonth(db, accountId);
		expect(
			usage.find((u) => u.unit === "memory.gb_hour")?.unpaidUsdMicros,
		).toBe("14000");
	});

	test("a negative-price top-up row records its whole amount as taken and is never unpaid", async () => {
		await grantCredits(db, {
			accountId,
			usdMicros: 2_000_000n,
			source: "test",
			idempotencyKey: randomUUID(),
		});
		const row = await db
			.selectFrom("usage_ledger")
			.select(["usd_micros", "debited_usd_micros", "debited"])
			.where("account_id", "=", accountId)
			.where("unit", "=", "grant")
			.executeTakeFirstOrThrow();
		expect(BigInt(row.usd_micros)).toBe(-2_000_000n);
		expect(BigInt(row.debited_usd_micros)).toBe(-2_000_000n);
		expect(row.debited).toBe(true);
	});

	test("the ledger refuses a taken amount above the price", async () => {
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		await expect(
			db
				.updateTable("usage_ledger")
				.set({ debited_usd_micros: "14001" })
				.where("id", "=", result.ledgerId)
				.execute(),
		).rejects.toThrow();
	});

	test("a stack charge on an empty balance stays at zero", async () => {
		const result = await meter(db, {
			accountId,
			unit: "webhook.event",
			quantity: 100,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.debited).toBe(false);
		expect(await getCredits(db, accountId)).toBe(0n);
	});

	test("a stack charge past the cap is recorded but not debited", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		await upsertCaps(db, accountId, { monthly_cap_cents: 0 });
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			source: "internal:provisioner",
			idempotencyKey: randomUUID(),
		});
		expect(result.usdMicros).toBe(14_000n);
		expect(result.debited).toBe(false);
		expect(await getCredits(db, accountId)).toBe(1_000_000n);
	});

	test("memory.gb_hour stores observedQuantity alongside the floored quantity, priced off quantity only", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const idempotencyKey = randomUUID();
		const result = await meter(db, {
			accountId,
			unit: "memory.gb_hour",
			quantity: 0.5,
			observedQuantity: 0.098,
			source: "internal:provisioner",
			idempotencyKey,
		});
		// Priced off the floored quantity (0.5 GB-h), never the raw sample.
		expect(result.usdMicros).toBe(14_000n);
		const row = await db
			.selectFrom("usage_ledger")
			.select(["quantity", "observed_quantity"])
			.where("idempotency_key", "=", idempotencyKey)
			.executeTakeFirstOrThrow();
		expect(Number(row.quantity)).toBe(0.5);
		expect(Number(row.observed_quantity)).toBeCloseTo(0.098, 6);
	});

	test("a unit with no observedQuantity stores NULL", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const idempotencyKey = randomUUID();
		await meter(db, {
			accountId,
			unit: "storage.gb_day",
			quantity: 1,
			source: "internal:provisioner",
			idempotencyKey,
		});
		const row = await db
			.selectFrom("usage_ledger")
			.select("observed_quantity")
			.where("idempotency_key", "=", idempotencyKey)
			.executeTakeFirstOrThrow();
		expect(row.observed_quantity).toBeNull();
	});
});

describe.skipIf(!HAS_DB)("meter — retired units and grants", () => {
	test("every sentinel unit is retired and still prices history rows at its old rate", () => {
		expect(PRICES["sentinel.run"]).toBe(1_500_000n);
		expect(PRICES["sentinel.deep_audit"]).toBe(3_000_000n);
		expect(PRICES["sentinel.check_run"]).toBe(250_000n);
		expect(PRICES["sentinel.monitored_event"]).toBe(15n);
		for (const unit of [
			"sentinel.run",
			"sentinel.deep_audit",
			"sentinel.check_run",
			"sentinel.monitored_event",
		] as const) {
			expect(RETIRED_METER_UNITS.has(unit)).toBe(true);
		}
	});

	test("archive partition units are retired and still price history rows at their old rate", () => {
		expect(PRICES["archive.partition"]).toBe(50_000n);
		expect(PRICES["archive.partition.events"]).toBe(150_000n);
		for (const unit of [
			"archive.partition",
			"archive.partition.events",
		] as const) {
			expect(RETIRED_METER_UNITS.has(unit)).toBe(true);
		}
	});

	test("grantCredits credits once; the same key never credits twice", async () => {
		const key = `sentinel:starter:${accountId}`;
		const first = await grantCredits(db, {
			accountId,
			usdMicros: 5_000_000n,
			source: "sentinel:starter",
			idempotencyKey: key,
		});
		expect(first).toEqual({ granted: true, balance: 5_000_000n });

		const second = await grantCredits(db, {
			accountId,
			usdMicros: 5_000_000n,
			source: "sentinel:starter",
			idempotencyKey: key,
		});
		expect(second).toEqual({ granted: false, balance: 5_000_000n });
		expect(await getCredits(db, accountId)).toBe(5_000_000n);

		const rows = await db
			.selectFrom("usage_ledger")
			.select(["unit", "usd_micros", "source"])
			.where("idempotency_key", "=", key)
			.execute();
		expect(rows).toEqual([
			{ unit: "grant", usd_micros: "-5000000", source: "sentinel:starter" },
		]);
		// A grant is money in, not spend.
		expect(await getMonthlyCreditsSpend(db, accountId)).toBe(0n);
	});
});

describe.skipIf(!HAS_DB)("meter — internal accounts", () => {
	test("usage is recorded at $0 and the balance is never touched", async () => {
		await db
			.updateTable("accounts")
			.set({ internal: true })
			.where("id", "=", accountId)
			.execute();
		const now = new Date();
		for (const [unit, quantity] of [
			["rows.delivered", ROWS_DELIVERED_MONTHLY_ALLOWANCE + 10],
			["memory.gb_hour", 0.25],
			["webhook.event", 1_000],
		] as const) {
			const result = await meter(db, {
				accountId,
				unit,
				quantity,
				source: "test",
				idempotencyKey: randomUUID(),
				occurredAt: now,
			});
			expect(result.usdMicros).toBe(0n);
			expect(result.debited).toBe(true);
		}
		const rows = await db
			.selectFrom("usage_ledger")
			.select(["unit", "usd_micros"])
			.where("account_id", "=", accountId)
			.execute();
		expect(rows.map((r) => [r.unit, Number(r.usd_micros)]).sort()).toEqual([
			["memory.gb_hour", 0],
			["rows.delivered", 0],
			["webhook.event", 0],
		]);
		expect(await getCredits(db, accountId)).toBe(0n);
		expect(await getMonthlyCreditsSpend(db, accountId)).toBe(0n);
	});
});

const SUBGRAPH_READ_ALLOWANCE = MONTHLY_ALLOWANCE["subgraph.read"] as number;

function readInput(accountId: string, quantity: number, occurredAt: Date) {
	return {
		accountId,
		unit: "subgraph.read" as const,
		quantity,
		source: "test",
		idempotencyKey: randomUUID(),
		occurredAt,
	};
}

describe.skipIf(!HAS_DB)("meter — subgraph reads", () => {
	test("the first 100,000 subgraph reads in a month cost nothing", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const result = await meter(
			db,
			readInput(accountId, SUBGRAPH_READ_ALLOWANCE, new Date()),
		);
		expect(result.usdMicros).toBe(0n);
		expect(result.viaAllowance).toBe(true);
		expect(await getCredits(db, accountId)).toBe(1_000_000n);
	});

	test("the subgraph read after the free 100,000 costs 10 µ$", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		await meter(db, readInput(accountId, SUBGRAPH_READ_ALLOWANCE, now));
		const result = await meter(db, readInput(accountId, 1, now));
		expect(result.usdMicros).toBe(PRICES["subgraph.read"]);
		expect(result.usdMicros).toBe(10n);
		expect(result.debited).toBe(true);
	});

	test("subgraph reads and rows have separate monthly allowances", async () => {
		await creditCredits(db, accountId, 1_000_000n);
		const now = new Date();
		await meter(db, readInput(accountId, SUBGRAPH_READ_ALLOWANCE, now));
		const rows = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(rows.usdMicros).toBe(0n);
		expect(rows.viaAllowance).toBe(true);
	});

	test("subgraph reads stay at 10 µ$ past the row volume break", async () => {
		await creditCredits(db, accountId, 1_000_000_000n);
		await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity:
				ROWS_DELIVERED_MONTHLY_ALLOWANCE + ROWS_VOLUME_BREAK_BILLABLE_ROWS,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: new Date(),
		});
		const result = await meter(
			db,
			readInput(accountId, SUBGRAPH_READ_ALLOWANCE + 1000, new Date()),
		);
		expect(result.usdMicros).toBe(10_000n);
	});

	test("other meters' spend does not move rows to the volume rate", async () => {
		await creditCredits(db, accountId, 1_000_000_000n);
		const now = new Date();
		await meter(
			db,
			readInput(accountId, SUBGRAPH_READ_ALLOWANCE + 30_000_000, now),
		);
		expect(await getMonthlyCreditsSpend(db, accountId)).toBeGreaterThanOrEqual(
			250_000_000n,
		);
		const rows = await meter(db, {
			accountId,
			unit: "rows.delivered",
			quantity: ROWS_DELIVERED_MONTHLY_ALLOWANCE + 10,
			source: "test",
			idempotencyKey: randomUUID(),
			occurredAt: now,
		});
		expect(rows.usdMicros).toBe(10n * CREDIT_USD_MICROS_PER_ROW);
	});

	test("a subgraph read charge on a short balance drains it to zero", async () => {
		await creditCredits(db, accountId, 5_000n);
		const result = await meter(
			db,
			readInput(accountId, SUBGRAPH_READ_ALLOWANCE + 1_000, new Date()),
		);
		expect(result.usdMicros).toBe(10_000n);
		expect(result.debited).toBe(false);
		expect(result.balanceAfter).toBe(0n);
		expect(await getCredits(db, accountId)).toBe(0n);
	});
});
