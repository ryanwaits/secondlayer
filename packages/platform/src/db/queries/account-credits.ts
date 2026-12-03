import type { Database } from "@secondlayer/shared/db";
import {
	type Expression,
	type ExpressionBuilder,
	type Kysely,
	type SqlBool,
	sql,
} from "kysely";
import {
	MIN_CREDITED_USD_MICROS,
	isOverMonthlyCreditCap,
} from "../../billing/prices.ts";

export function usdToMicros(usd: number): bigint {
	return BigInt(Math.round(usd * 1_000_000));
}

export async function creditCredits(
	db: Kysely<Database>,
	accountId: string,
	usdMicros: bigint,
): Promise<bigint> {
	const row = await db
		.insertInto("account_credits")
		.values({
			account_id: accountId,
			balance_usd_micros: usdMicros.toString(),
			updated_at: new Date(),
		})
		.onConflict((oc) =>
			oc.column("account_id").doUpdateSet({
				balance_usd_micros: sql`account_credits.balance_usd_micros + ${usdMicros.toString()}`,
				updated_at: new Date(),
			}),
		)
		.returning("balance_usd_micros")
		.executeTakeFirstOrThrow();
	return BigInt(row.balance_usd_micros);
}

export async function debitCredits(
	db: Kysely<Database>,
	accountId: string,
	usdMicros: bigint,
): Promise<{ ok: boolean; remaining: bigint | null }> {
	const row = await db
		.updateTable("account_credits")
		.set({
			balance_usd_micros: sql`balance_usd_micros - ${usdMicros.toString()}`,
			updated_at: new Date(),
		})
		.where("account_id", "=", accountId)
		.where("balance_usd_micros", ">=", usdMicros.toString())
		.returning("balance_usd_micros")
		.executeTakeFirst();
	if (!row) return { ok: false, remaining: null };
	return { ok: true, remaining: BigInt(row.balance_usd_micros) };
}

/**
 * Clamped debit for hosted-stack units: takes `LEAST(balance, price)`, so a
 * balance smaller than one charge drains to exactly 0 instead of refusing
 * and leaving a positive balance that keeps the stack running unbilled
 * (the 5-minute poll stops a stack at 0). Returns what was actually taken;
 * an account with no credits row debits 0.
 */
export async function debitCreditsUpTo(
	db: Kysely<Database>,
	accountId: string,
	usdMicros: bigint,
): Promise<{ debited: bigint; remaining: bigint }> {
	const { rows } = await sql<{ before: string; after: string }>`
		WITH prev AS (
			SELECT account_id, balance_usd_micros AS before
			FROM account_credits
			WHERE account_id = ${accountId}
			FOR UPDATE
		)
		UPDATE account_credits AS c
		SET balance_usd_micros = c.balance_usd_micros
				- LEAST(GREATEST(c.balance_usd_micros, 0), ${usdMicros.toString()}),
			updated_at = now()
		FROM prev
		WHERE c.account_id = prev.account_id
		RETURNING prev.before, c.balance_usd_micros AS after
	`.execute(db);
	const row = rows[0];
	if (!row) return { debited: 0n, remaining: 0n };
	const after = BigInt(row.after);
	return { debited: BigInt(row.before) - after, remaining: after };
}

/**
 * Serialize every charge for one account. Takes the account's `account_credits`
 * row lock (creating the row first when the account has none) so the sum-then-
 * price and read-cap-then-debit steps of `meter()` cannot interleave with a
 * concurrent charge. The lock lasts until the caller's transaction ends; call
 * it only inside one.
 */
export async function lockAccountCredits(
	trx: Kysely<Database>,
	accountId: string,
): Promise<void> {
	await trx
		.insertInto("account_credits")
		.values({ account_id: accountId, balance_usd_micros: "0" })
		.onConflict((oc) => oc.column("account_id").doNothing())
		.execute();
	await sql`SELECT 1 FROM account_credits WHERE account_id = ${accountId} FOR UPDATE`.execute(
		trx,
	);
}

export async function getCredits(
	db: Kysely<Database>,
	accountId: string,
): Promise<bigint> {
	const row = await db
		.selectFrom("account_credits")
		.select("balance_usd_micros")
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return row ? BigInt(row.balance_usd_micros) : 0n;
}

export function monthKey(now: Date = new Date()): string {
	return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function recordCreditsSpend(
	db: Kysely<Database>,
	accountId: string,
	usdMicros: bigint,
	now?: Date,
): Promise<void> {
	const monthExpr =
		now === undefined
			? sql<string>`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')`
			: sql<string>`${monthKey(now)}`;
	const updatedAtExpr = now === undefined ? sql<Date>`now()` : now;
	await db
		.insertInto("account_credits")
		.values({
			account_id: accountId,
			balance_usd_micros: "0",
			spent_month: monthExpr,
			spent_month_usd_micros: usdMicros.toString(),
			updated_at: updatedAtExpr,
		})
		.onConflict((oc) =>
			oc.column("account_id").doUpdateSet({
				spent_month: sql<string>`GREATEST(account_credits.spent_month, ${monthExpr})`,
				spent_month_usd_micros: sql`CASE
					WHEN account_credits.spent_month IS NOT NULL AND account_credits.spent_month >= ${monthExpr}
					THEN account_credits.spent_month_usd_micros + ${usdMicros.toString()}
					ELSE ${usdMicros.toString()}
				END`,
				updated_at: updatedAtExpr,
			}),
		)
		.execute();
}

export async function getMonthlyCreditsSpend(
	db: Kysely<Database>,
	accountId: string,
	now?: Date,
): Promise<bigint> {
	const monthExpr =
		now === undefined
			? sql<string>`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')`
			: sql<string>`${monthKey(now)}`;
	const row = await db
		.selectFrom("account_credits")
		.select("spent_month_usd_micros")
		.where("account_id", "=", accountId)
		.where("spent_month", "=", monthExpr)
		.executeTakeFirst();
	return row ? BigInt(row.spent_month_usd_micros) : 0n;
}

export type CreditsStopReason = "credits" | "cap";

export type AccountSpendState = {
	balance: bigint;
	overCap: boolean;
	canRead: boolean;
	readBlock: CreditsStopReason | null;
	canRunStack: boolean;
	stackBlock: CreditsStopReason | null;
};

export async function accountSpendState(
	db: Kysely<Database>,
	accountId: string,
	now?: Date,
): Promise<AccountSpendState> {
	const row = await db
		.selectFrom("accounts")
		.leftJoin("account_credits", "account_credits.account_id", "accounts.id")
		.leftJoin(
			"account_spend_caps",
			"account_spend_caps.account_id",
			"accounts.id",
		)
		.select([
			"accounts.internal",
			"account_credits.balance_usd_micros",
			"account_credits.spent_month",
			"account_credits.spent_month_usd_micros",
			"account_spend_caps.monthly_cap_cents",
			sql<string>`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM')`.as("db_month"),
		])
		.where("accounts.id", "=", accountId)
		.executeTakeFirst();
	const balance =
		row?.balance_usd_micros != null ? BigInt(row.balance_usd_micros) : 0n;
	if (row?.internal === true) {
		return {
			balance,
			overCap: false,
			canRead: true,
			readBlock: null,
			canRunStack: true,
			stackBlock: null,
		};
	}
	const expectedMonth = now === undefined ? row?.db_month : monthKey(now);
	const spent =
		row != null &&
		row.spent_month != null &&
		row.spent_month === expectedMonth &&
		row.spent_month_usd_micros != null
			? BigInt(row.spent_month_usd_micros)
			: 0n;
	const overCap = isOverMonthlyCreditCap(spent, row?.monthly_cap_cents ?? null);
	const readBlock: CreditsStopReason | null = overCap
		? "cap"
		: balance < MIN_CREDITED_USD_MICROS
			? "credits"
			: null;
	const stackBlock: CreditsStopReason | null =
		balance <= 0n ? "credits" : overCap ? "cap" : null;
	return {
		balance,
		overCap,
		canRead: readBlock === null,
		readBlock,
		canRunStack: stackBlock === null,
		stackBlock,
	};
}

export async function getCreditsStatus(
	db: Kysely<Database>,
	accountId: string,
	now?: Date,
): Promise<{ ok: boolean; reason: CreditsStopReason | null }> {
	const state = await accountSpendState(db, accountId, now);
	return { ok: state.canRunStack, reason: state.stackBlock };
}

export const REFILL_STACK_GRACE_MS: number = 24 * 60 * 60_000;

export async function refillStackGraceUntil(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<Date | null> {
	const row = await db
		.selectFrom("account_credits")
		.select([
			"refill_below_usd_micros",
			"refill_pack_usd",
			"refill_last_at",
			"refill_pending_intent_id",
			"refill_declined_at",
		])
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	const retrying =
		row?.refill_below_usd_micros != null &&
		row.refill_pack_usd != null &&
		row.refill_last_at != null &&
		(row.refill_pending_intent_id != null || row.refill_declined_at != null);
	if (!retrying || !row?.refill_last_at) return null;
	const until = new Date(row.refill_last_at.getTime() + REFILL_STACK_GRACE_MS);
	return until > now ? until : null;
}

export type CreditRefill = {
	belowUsdMicros: bigint | null;
	packUsd: number | null;
	lastAt: Date | null;
};

export async function getCreditRefill(
	db: Kysely<Database>,
	accountId: string,
): Promise<CreditRefill> {
	const row = await db
		.selectFrom("account_credits")
		.select(["refill_below_usd_micros", "refill_pack_usd", "refill_last_at"])
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return {
		belowUsdMicros:
			row?.refill_below_usd_micros != null
				? BigInt(row.refill_below_usd_micros)
				: null,
		packUsd: row?.refill_pack_usd ?? null,
		lastAt: row?.refill_last_at ?? null,
	};
}

export async function setCreditRefill(
	db: Kysely<Database>,
	accountId: string,
	patch: { belowUsdMicros: bigint | null; packUsd: number | null },
): Promise<CreditRefill> {
	const row = await db
		.insertInto("account_credits")
		.values({
			account_id: accountId,
			balance_usd_micros: "0",
			refill_below_usd_micros: patch.belowUsdMicros?.toString() ?? null,
			refill_pack_usd: patch.packUsd,
			refill_declined_at: null,
			updated_at: new Date(),
		})
		.onConflict((oc) =>
			oc.column("account_id").doUpdateSet({
				refill_below_usd_micros: patch.belowUsdMicros?.toString() ?? null,
				refill_pack_usd: patch.packUsd,
				refill_declined_at: null,
				updated_at: new Date(),
			}),
		)
		.returning(["refill_below_usd_micros", "refill_pack_usd", "refill_last_at"])
		.executeTakeFirstOrThrow();
	return {
		belowUsdMicros:
			row.refill_below_usd_micros != null
				? BigInt(row.refill_below_usd_micros)
				: null,
		packUsd: row.refill_pack_usd,
		lastAt: row.refill_last_at,
	};
}

export type DueRefill = {
	accountId: string;
	stripeCustomerId: string;
	balanceUsdMicros: bigint;
	belowUsdMicros: bigint;
	packUsd: number;
	refillPendingIntentId: string | null;
	declinedAt: Date | null;
};

export const REFILL_COOLDOWN_MS: number = 10 * 60 * 1000;
export const REFILL_RETRY_AFTER_DECLINE_MS: number = 15 * 60 * 1000;

function refillCooledDown(
	// biome-ignore lint/suspicious/noExplicitAny: used against account_credits from any query shape
	eb: ExpressionBuilder<any, any>,
	now: Date,
): Expression<SqlBool> {
	const cooldown = new Date(now.getTime() - REFILL_COOLDOWN_MS);
	const retry = new Date(now.getTime() - REFILL_RETRY_AFTER_DECLINE_MS);
	return eb.or([
		eb("refill_last_at", "is", null),
		eb.and([
			eb("refill_declined_at", "is", null),
			eb("refill_last_at", "<", cooldown),
		]),
		eb("refill_last_at", "<", retry),
	]);
}

export async function listDueRefills(
	db: Kysely<Database>,
	now: Date = new Date(),
): Promise<DueRefill[]> {
	const rows = await db
		.selectFrom("account_credits")
		.innerJoin("accounts", "accounts.id", "account_credits.account_id")
		.select([
			"accounts.id as account_id",
			"accounts.stripe_customer_id",
			"account_credits.balance_usd_micros",
			"account_credits.refill_below_usd_micros",
			"account_credits.refill_pack_usd",
			"account_credits.refill_pending_intent_id",
			"account_credits.refill_declined_at",
		])
		.where("account_credits.refill_below_usd_micros", "is not", null)
		.where("account_credits.refill_pack_usd", "is not", null)
		.where("accounts.stripe_customer_id", "is not", null)
		.where((eb) => refillCooledDown(eb, now))
		.where(
			sql<boolean>`account_credits.balance_usd_micros < account_credits.refill_below_usd_micros`,
		)
		.execute();

	return rows.flatMap((row) => {
		if (!row.stripe_customer_id || row.refill_pack_usd == null) return [];
		if (row.refill_below_usd_micros == null) return [];
		return [
			{
				accountId: row.account_id,
				stripeCustomerId: row.stripe_customer_id,
				balanceUsdMicros: BigInt(row.balance_usd_micros),
				belowUsdMicros: BigInt(row.refill_below_usd_micros),
				packUsd: Number(row.refill_pack_usd),
				refillPendingIntentId: row.refill_pending_intent_id ?? null,
				declinedAt: row.refill_declined_at ?? null,
			},
		];
	});
}

export async function setRefillPendingIntent(
	db: Kysely<Database>,
	accountId: string,
	intentId: string,
): Promise<void> {
	await db
		.updateTable("account_credits")
		.set({
			refill_pending_intent_id: intentId,
			updated_at: sql<Date>`now()`,
		})
		.where("account_id", "=", accountId)
		.execute();
}

export async function clearRefillPendingIntent(
	db: Kysely<Database>,
	accountId: string,
	intentId?: string,
): Promise<void> {
	let query = db
		.updateTable("account_credits")
		.set({
			refill_pending_intent_id: null,
			updated_at: sql<Date>`now()`,
		})
		.where("account_id", "=", accountId);
	if (intentId !== undefined) {
		query = query.where("refill_pending_intent_id", "=", intentId);
	}
	await query.execute();
}

/**
 * Claim one refill attempt: stamp `refill_last_at` only if the refill is
 * still due (enabled, balance under the threshold, cooldown elapsed) at the
 * moment of the write. Of two runners racing on the same account, exactly one
 * gets a timestamp back; the other gets `null` and must not charge. The
 * returned timestamp is the one stored, so the caller's Stripe idempotency
 * key is derived from the row, never from a fresh clock read.
 */
export async function claimRefill(
	db: Kysely<Database>,
	accountId: string,
	now: Date = new Date(),
): Promise<Date | null> {
	const row = await db
		.updateTable("account_credits")
		.set({ refill_last_at: now, updated_at: now })
		.where("account_id", "=", accountId)
		.where("refill_below_usd_micros", "is not", null)
		.where("refill_pack_usd", "is not", null)
		.where(sql<boolean>`balance_usd_micros < refill_below_usd_micros`)
		.where((eb) => refillCooledDown(eb, now))
		.returning("refill_last_at")
		.executeTakeFirst();
	return row?.refill_last_at ?? null;
}

export async function setRefillDeclined(
	db: Kysely<Database>,
	accountId: string,
	declinedAt: Date | null,
): Promise<void> {
	await db
		.updateTable("account_credits")
		.set({ refill_declined_at: declinedAt, updated_at: sql<Date>`now()` })
		.where("account_id", "=", accountId)
		.execute();
}
