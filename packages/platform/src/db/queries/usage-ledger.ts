import type { Database, UsageLedgerRow } from "@secondlayer/shared/db";
import { type Kysely, sql } from "kysely";
import { monthKey } from "./account-credits.ts";
import { type ServiceState, getServiceState } from "./hosted-stack-state.ts";

export class IdempotencyConflictError extends Error {
	readonly idempotencyKey: string;

	constructor(idempotencyKey: string, detail: string) {
		super(`meter: idempotency conflict for ${idempotencyKey}: ${detail}`);
		this.name = "IdempotencyConflictError";
		this.idempotencyKey = idempotencyKey;
	}
}

export type LedgerEntry = {
	accountId: string;
	unit: string;
	quantity: number;
	observedQuantity: number | null;
	usdMicros: bigint;
	debitedUsdMicros: bigint;
	source: string;
	idempotencyKey: string;
	occurredAt: Date;
	apiKeyId?: string | null;
};

export async function claimLedgerEntry(
	db: Kysely<Database>,
	entry: LedgerEntry,
): Promise<{ row: UsageLedgerRow; claimed: boolean }> {
	const inserted = await db
		.insertInto("usage_ledger")
		.values({
			account_id: entry.accountId,
			unit: entry.unit,
			quantity: entry.quantity,
			observed_quantity: entry.observedQuantity,
			usd_micros: entry.usdMicros.toString(),
			debited: entry.debitedUsdMicros === entry.usdMicros,
			debited_usd_micros: entry.debitedUsdMicros.toString(),
			source: entry.source,
			api_key_id: entry.apiKeyId ?? null,
			idempotency_key: entry.idempotencyKey,
			occurred_at: entry.occurredAt,
		})
		.onConflict((oc) => oc.column("idempotency_key").doNothing())
		.returningAll()
		.executeTakeFirst();
	if (inserted) {
		await db
			.insertInto("usage_monthly_totals")
			.values({
				account_id: entry.accountId,
				unit: entry.unit,
				month: monthKey(entry.occurredAt),
				quantity: entry.quantity,
			})
			.onConflict((oc) =>
				oc.columns(["account_id", "unit", "month"]).doUpdateSet({
					quantity: sql`usage_monthly_totals.quantity + ${entry.quantity}`,
				}),
			)
			.execute();
		return { row: inserted, claimed: true };
	}
	const existing = await db
		.selectFrom("usage_ledger")
		.selectAll()
		.where("idempotency_key", "=", entry.idempotencyKey)
		.executeTakeFirstOrThrow();
	if (existing.account_id !== entry.accountId || existing.unit !== entry.unit) {
		throw new IdempotencyConflictError(
			entry.idempotencyKey,
			`claimed for (${existing.account_id}, ${existing.unit}), got (${entry.accountId}, ${entry.unit})`,
		);
	}
	return { row: existing, claimed: false };
}

/** Record how much a claimed row's debit actually took. The row is inserted
 *  optimistic (the whole price) before the debit runs so the idempotency
 *  claim and the charge share one statement each; `debited` stays true only
 *  when the whole price was taken. */
export async function recordLedgerDebit(
	db: Kysely<Database>,
	id: string,
	debitedUsdMicros: bigint,
): Promise<void> {
	await db
		.updateTable("usage_ledger")
		.set({
			debited_usd_micros: debitedUsdMicros.toString(),
			debited: sql<boolean>`${debitedUsdMicros.toString()}::bigint = usd_micros`,
		})
		.where("id", "=", id)
		.execute();
}

export async function accountForLedgerKey(
	db: Kysely<Database>,
	idempotencyKey: string,
): Promise<string | null> {
	const row = await db
		.selectFrom("usage_ledger")
		.select("account_id")
		.where("idempotency_key", "=", idempotencyKey)
		.executeTakeFirst();
	return row?.account_id ?? null;
}

export async function grantForLedgerKey(
	db: Kysely<Database>,
	idempotencyKey: string,
): Promise<{ accountId: string; usdMicros: bigint } | null> {
	const row = await db
		.selectFrom("usage_ledger")
		.select(["account_id", "usd_micros"])
		.where("idempotency_key", "=", idempotencyKey)
		.where("unit", "=", "grant")
		.executeTakeFirst();
	if (!row) return null;
	const micros = BigInt(row.usd_micros);
	return {
		accountId: row.account_id,
		usdMicros: micros < 0n ? -micros : micros,
	};
}

export async function clawedBackUsdMicros(
	db: Kysely<Database>,
	accountId: string,
	prefixes: readonly string[],
): Promise<bigint> {
	const row = await db
		.selectFrom("usage_ledger")
		.select((eb) => eb.fn.sum<string>("usd_micros").as("total"))
		.where("account_id", "=", accountId)
		.where("unit", "=", "refund")
		.where((eb) =>
			eb.or(
				prefixes.map(
					(prefix) => sql<boolean>`starts_with(idempotency_key, ${prefix})`,
				),
			),
		)
		.executeTakeFirst();
	return row?.total ? BigInt(row.total) : 0n;
}

export async function lastCumulativeCents(
	db: Kysely<Database>,
	accountId: string,
	prefix: string,
): Promise<number> {
	const { rows } = await sql<{ cents: string | null }>`
		SELECT max(substr(idempotency_key, ${prefix.length + 1})::bigint) AS cents
		FROM usage_ledger
		WHERE account_id = ${accountId} AND unit = 'refund' AND starts_with(idempotency_key, ${prefix})
	`.execute(db);
	return Number(rows[0]?.cents ?? 0);
}

export function monthBounds(now: Date): { start: Date; end: Date } {
	const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
	const end = new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
	);
	return { start, end };
}

export async function monthlyQuantity(
	db: Kysely<Database>,
	accountId: string,
	unit: string,
	now: Date = new Date(),
): Promise<number> {
	const row = await db
		.selectFrom("usage_monthly_totals")
		.select("quantity")
		.where("account_id", "=", accountId)
		.where("unit", "=", unit)
		.where("month", "=", monthKey(now))
		.executeTakeFirst();
	return row ? Number(row.quantity) : 0;
}

/** Sum of `quantity` for `unit` over the account's whole ledger. Only for
 *  short-lived accounts (a ghost's ledger is one day of reads). */
export async function lifetimeQuantity(
	db: Kysely<Database>,
	accountId: string,
	unit: string,
): Promise<number> {
	const row = await db
		.selectFrom("usage_ledger")
		.select((eb) => eb.fn.sum<string>("quantity").as("total"))
		.where("account_id", "=", accountId)
		.where("unit", "=", unit)
		.executeTakeFirst();
	return row?.total ? Number(row.total) : 0;
}

export type UsageByUnit = {
	unit: string;
	quantity: string;
	usdMicros: string;
	/** Sum of `usd_micros - debited_usd_micros` over this unit's rows this
	 *  month — the part of each charge the balance (or a cap) never covered,
	 *  still on the ledger. Additive to `usdMicros` (which sums every row's
	 *  full price), never subtracted from it. "0" when nothing went unpaid. */
	unpaidUsdMicros: string;
};

export async function usageForMonth(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<UsageByUnit[]> {
	const { start, end } = monthBounds(now);
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			"unit",
			eb.fn.sum<string>("quantity").as("quantity"),
			eb.fn.sum<string>("usd_micros").as("usd_micros"),
			sql<string>`sum(usd_micros - debited_usd_micros)`.as("unpaid_usd_micros"),
		])
		.where("account_id", "=", accountId)
		.where("occurred_at", ">=", start)
		.where("occurred_at", "<", end)
		.groupBy("unit")
		.orderBy("unit")
		.execute();
	return rows.map((row) => ({
		unit: row.unit,
		quantity: row.quantity ?? "0",
		usdMicros: row.usd_micros ?? "0",
		unpaidUsdMicros: row.unpaid_usd_micros ?? "0",
	}));
}

export type DailySpend = {
	date: string;
	unit: string;
	usdMicros: string;
};

/** One row per UTC day × unit for `now`'s calendar month, positive charges
 *  only (a top-up's negative `usd_micros` would otherwise show as a bar
 *  under the axis) — the credits page's stacked daily-spend chart. */
export async function dailySpendForMonth(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<DailySpend[]> {
	const { start, end } = monthBounds(now);
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			// `AT TIME ZONE 'UTC'` on both sides makes the truncation a UTC day
			// boundary regardless of the session's timezone setting.
			sql<Date>`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
				"day",
			),
			"unit",
			eb.fn.sum<string>("usd_micros").as("usd_micros"),
		])
		.where("account_id", "=", accountId)
		.where("occurred_at", ">=", start)
		.where("occurred_at", "<", end)
		.where("usd_micros", ">", "0")
		.where("unit", "<>", "refund")
		.groupBy(
			sql`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
		)
		.groupBy("unit")
		.orderBy("day")
		.execute();
	return rows.map((row) => ({
		date: new Date(row.day).toISOString().slice(0, 10),
		unit: row.unit,
		usdMicros: row.usd_micros ?? "0",
	}));
}

export type CreditAdded = {
	occurredAt: string;
	kind: "topup" | "grant";
	source: string;
	usdMicros: string;
};

export async function creditsAdded(
	db: Kysely<Database>,
	accountId: string,
	limit = 20,
): Promise<CreditAdded[]> {
	const rows = await db
		.selectFrom("usage_ledger")
		.select(["occurred_at", "unit", "source", "usd_micros"])
		.where("account_id", "=", accountId)
		.where("unit", "in", ["topup", "grant"])
		.orderBy("occurred_at", "desc")
		.limit(limit)
		.execute();
	return rows.map((row) => {
		const micros = BigInt(row.usd_micros);
		return {
			occurredAt: new Date(row.occurred_at).toISOString(),
			kind: row.unit === "grant" ? "grant" : "topup",
			source: row.source,
			usdMicros: (micros < 0n ? -micros : micros).toString(),
		};
	});
}

export async function burnRateUsdMicros(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<bigint> {
	const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
	const row = await db
		.selectFrom("usage_ledger")
		.select((eb) => eb.fn.sum<string>("usd_micros").as("total"))
		.where("account_id", "=", accountId)
		.where("occurred_at", ">=", since)
		.where("occurred_at", "<=", now)
		.where("usd_micros", ">", "0")
		.where("unit", "<>", "refund")
		.executeTakeFirst();
	return row?.total ? BigInt(row.total) : 0n;
}

export async function accountsToCheckForBalanceAlerts(
	db: Kysely<Database>,
	now: Date = new Date(),
): Promise<string[]> {
	const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);
	const since35d = new Date(now.getTime() - 35 * 24 * 60 * 60 * 1000);
	const rows = await db
		.selectFrom("usage_ledger")
		.select("account_id")
		.distinct()
		.where((eb) =>
			eb.or([
				eb.and([
					eb("usd_micros", ">", "0"),
					eb("unit", "<>", "refund"),
					eb("occurred_at", ">=", since24h),
				]),
				eb.and([
					eb("unit", "=", "memory.gb_hour"),
					eb("occurred_at", ">=", since35d),
				]),
			]),
		)
		.execute();
	return rows.map((r) => r.account_id);
}

export type MemoryHourRow = {
	hour: string;
	billedGb: number;
	observedGb: number | null;
};

export type HostedStackSnapshot = {
	state: ServiceState;
	lastChargedAt: string | null;
	memory24h: MemoryHourRow[];
};

const LAST_CHARGE_WINDOW_MS = 35 * 24 * 60 * 60 * 1000;
const MEMORY_24H_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function hostedStackSnapshot(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<HostedStackSnapshot> {
	const sinceLastCharge = new Date(now.getTime() - LAST_CHARGE_WINDOW_MS);
	const since24h = new Date(now.getTime() - MEMORY_24H_WINDOW_MS);

	const last = await db
		.selectFrom("usage_ledger")
		.select("occurred_at")
		.where("account_id", "=", accountId)
		.where("unit", "=", "memory.gb_hour")
		.where("occurred_at", ">=", sinceLastCharge)
		.where("occurred_at", "<=", now)
		.orderBy("occurred_at", "desc")
		.limit(1)
		.executeTakeFirst();
	const state = await getServiceState(db, accountId);

	// Bucketed by UTC hour, not one point per row: a retried flush that lands
	// several samples under the same (or a nearby) `occurred_at` must never
	// blow the chart past 24 points — sum whatever landed in each hour
	// instead of trusting the ledger to have exactly one row per hour.
	const buckets = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			sql<Date>`date_trunc('hour', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
				"hour",
			),
			eb.fn.sum<string>("quantity").as("billed_gb"),
			sql<string | null>`sum(observed_quantity)`.as("observed_gb"),
		])
		.where("account_id", "=", accountId)
		.where("unit", "=", "memory.gb_hour")
		.where("occurred_at", ">=", since24h)
		.where("occurred_at", "<=", now)
		.groupBy(
			sql`date_trunc('hour', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
		)
		.orderBy("hour", "asc")
		.execute();

	return {
		state,
		lastChargedAt: last ? last.occurred_at.toISOString() : null,
		memory24h: buckets.map((b) => ({
			hour: b.hour.toISOString(),
			billedGb: Number(b.billed_gb),
			observedGb: b.observed_gb != null ? Number(b.observed_gb) : null,
		})),
	};
}

const ROWS_UNIT = "rows.delivered";

function windowStart(now: Date, days: number): Date {
	return new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) -
			(days - 1) * 24 * 60 * 60 * 1000,
	);
}

export async function rowsByKeyDaily(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
	days = 30,
): Promise<Map<string, number[]>> {
	const start = windowStart(now, days);
	const dayExpr = sql`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			"api_key_id",
			sql<Date>`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
				"day",
			),
			eb.fn.sum<string>("quantity").as("total"),
		])
		.where("account_id", "=", accountId)
		.where("unit", "=", ROWS_UNIT)
		.where("api_key_id", "is not", null)
		.where("occurred_at", ">=", start)
		.where("occurred_at", "<=", now)
		.groupBy("api_key_id")
		.groupBy(dayExpr)
		.execute();
	const series = new Map<string, number[]>();
	for (const row of rows) {
		if (!row.api_key_id) continue;
		let values = series.get(row.api_key_id);
		if (!values) {
			values = new Array<number>(days).fill(0);
			series.set(row.api_key_id, values);
		}
		const index = Math.round(
			(new Date(row.day).getTime() - start.getTime()) / 86_400_000,
		);
		if (index >= 0 && index < days) values[index] = Number(row.total ?? 0);
	}
	return series;
}

export type RowsDay = {
	date: string;
	source: string;
	rows: number;
	freeRows: number;
	paidRows: number;
	calls: number;
	paidUsdMicros: string;
};

/** Rows delivered per UTC day × source over the trailing `days` days. The
 *  free/paid split is per metered page: a page that crossed the allowance
 *  carries a charge, so all of its rows count as paid (approximate by design). */
export async function rowsDaily(
	db: Kysely<Database>,
	accountId: string,
	days = 30,
	now: Date = new Date(),
): Promise<RowsDay[]> {
	const dayExpr = sql`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			sql<Date>`date_trunc('day', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
				"day",
			),
			"source",
			eb.fn.sum<string>("quantity").as("rows"),
			sql<string>`coalesce(sum(quantity) filter (where usd_micros = 0), 0)`.as(
				"free_rows",
			),
			eb.fn.countAll<string>().as("calls"),
			eb.fn.sum<string>("usd_micros").as("paid_usd_micros"),
		])
		.where("account_id", "=", accountId)
		.where("unit", "=", ROWS_UNIT)
		.where("occurred_at", ">=", windowStart(now, days))
		.where("occurred_at", "<=", now)
		.groupBy(dayExpr)
		.groupBy("source")
		.orderBy("day")
		.orderBy("source")
		.execute();
	return rows.map((row) => {
		const total = Number(row.rows ?? 0);
		const free = Number(row.free_rows ?? 0);
		return {
			date: new Date(row.day).toISOString().slice(0, 10),
			source: row.source,
			rows: total,
			freeRows: free,
			paidRows: total - free,
			calls: Number(row.calls),
			paidUsdMicros: row.paid_usd_micros ?? "0",
		};
	});
}

export type RowsHour = {
	hour: string;
	source: string;
	rows: number;
	calls: number;
};

export async function rowsHourlyToday(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<RowsHour[]> {
	const hourExpr = sql`date_trunc('hour', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`;
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			sql<Date>`date_trunc('hour', occurred_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`.as(
				"hour",
			),
			"source",
			eb.fn.sum<string>("quantity").as("rows"),
			eb.fn.countAll<string>().as("calls"),
		])
		.where("account_id", "=", accountId)
		.where("unit", "=", ROWS_UNIT)
		.where("occurred_at", ">=", windowStart(now, 1))
		.where("occurred_at", "<=", now)
		.groupBy(hourExpr)
		.groupBy("source")
		.orderBy("hour")
		.orderBy("source")
		.execute();
	return rows.map((row) => ({
		hour: new Date(row.hour).toISOString(),
		source: row.source,
		rows: Number(row.rows ?? 0),
		calls: Number(row.calls),
	}));
}

export const ROWS_PER_CALL_BUCKETS = [
	"1-9",
	"10-99",
	"100-499",
	"500-999",
	"1000+",
] as const;
export type RowsPerCallBucket = (typeof ROWS_PER_CALL_BUCKETS)[number];

export type RowsPerCallBin = {
	bucket: RowsPerCallBucket;
	calls: number;
	rows: number;
};

export async function rowsPerCallHistogram(
	db: Kysely<Database>,
	accountId: string,
	days = 30,
	now: Date = new Date(),
): Promise<RowsPerCallBin[]> {
	const bucketExpr = sql<number>`width_bucket(quantity, ARRAY[10, 100, 500, 1000]::numeric[])`;
	const rows = await db
		.selectFrom("usage_ledger")
		.select((eb) => [
			bucketExpr.as("bucket"),
			eb.fn.countAll<string>().as("calls"),
			eb.fn.sum<string>("quantity").as("rows"),
		])
		.where("account_id", "=", accountId)
		.where("unit", "=", ROWS_UNIT)
		.where("quantity", ">", 0)
		.where("occurred_at", ">=", windowStart(now, days))
		.where("occurred_at", "<=", now)
		.groupBy(bucketExpr)
		.execute();
	const byIndex = new Map(rows.map((row) => [Number(row.bucket), row]));
	return ROWS_PER_CALL_BUCKETS.map((bucket, index) => {
		const row = byIndex.get(index);
		return {
			bucket,
			calls: row ? Number(row.calls) : 0,
			rows: row ? Number(row.rows ?? 0) : 0,
		};
	});
}

const NON_SPEND_UNITS = [
	"refund",
	"topup",
	"grant",
	"sentinel.run",
	"sentinel.deep_audit",
];

export async function spendByUnit(
	db: Kysely<Database>,
	accountId: string,
	from: Date,
	to: Date,
): Promise<Map<string, bigint>> {
	const rows = await db
		.selectFrom("usage_ledger")
		.select(["unit", (eb) => eb.fn.sum<string>("usd_micros").as("total")])
		.where("account_id", "=", accountId)
		.where("occurred_at", ">=", from)
		.where("occurred_at", "<=", to)
		.where("usd_micros", ">", "0")
		.where("unit", "not in", NON_SPEND_UNITS)
		.groupBy("unit")
		.execute();
	return new Map(rows.map((row) => [row.unit, BigInt(row.total)]));
}
