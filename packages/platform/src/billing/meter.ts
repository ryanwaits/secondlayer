import type { Database } from "@secondlayer/shared/db";
import type { Kysely } from "kysely";
import {
	creditCredits,
	debitCredits,
	debitCreditsUpTo,
	getCredits,
	getMonthlyCreditsSpend,
	lockAccountCredits,
	recordCreditsSpend,
} from "../db/queries/account-credits.ts";
import { getCaps } from "../db/queries/account-spend-caps.ts";
import { isInternalAccount } from "../db/queries/accounts.ts";
import {
	claimLedgerEntry,
	monthlyQuantity,
	recordLedgerDebit,
} from "../db/queries/usage-ledger.ts";
import {
	CREDIT_USD_MICROS_PER_ROW_VOLUME,
	MONTHLY_ALLOWANCE,
	type MeterUnit,
	PRICES,
	ROWS_VOLUME_BREAK_BILLABLE_ROWS,
	isOverMonthlyCreditCap,
} from "./prices.ts";

/**
 * The one function every billable path calls. One transaction: claim the
 * idempotency key, price the unit (allowance, then the volume rate past
 * `ROWS_VOLUME_BREAK_USD_MICROS` of the month's row spend, for
 * `rows.delivered`; a flat `PRICES[unit] * quantity` for everything else),
 * debit `account_credits`, and write the ledger row. A short balance (or a
 * tripped spend cap, which applies to every unit) does not throw — the row is
 * written with `debited: false` so the gap is visible, never silently served
 * free. Hosted-stack units (`CLAMPED_UNITS`) take what the balance has left
 * on a short charge, so the balance reaches 0 and the stack stops. An
 * internal account's usage is written at $0 and never debited.
 *
 * `db` may be a plain `Kysely<Database>` or an existing `Transaction<Database>`
 * (Postgres SAVEPOINT) — the archive fetch gate calls `meter()` once per
 * priced partition inside its own aggregate-charge transaction.
 */
export type MeterInput = {
	accountId: string;
	unit: MeterUnit;
	quantity: number;
	observedQuantity?: number;
	source: string;
	idempotencyKey: string;
	occurredAt?: Date;
	apiKeyId?: string | null;
};

export type MeterResult = {
	ledgerId: string;
	usdMicros: bigint;
	debited: boolean;
	debitedUsdMicros: bigint;
	balanceAfter: bigint;
	viaAllowance: boolean;
};

async function priceUnit(
	trx: Kysely<Database>,
	input: MeterInput,
	occurredAt: Date,
): Promise<{ usdMicros: bigint; viaAllowance: boolean }> {
	const allowance = MONTHLY_ALLOWANCE[input.unit];
	let billableQty = input.quantity;
	let billedBefore = 0;
	if (allowance !== undefined) {
		if (input.quantity <= 0) return { usdMicros: 0n, viaAllowance: false };
		const usedThisMonth = await monthlyQuantity(
			trx,
			input.accountId,
			input.unit,
			occurredAt,
		);
		const freeRemaining = Math.max(0, allowance - usedThisMonth);
		billableQty = Math.max(0, input.quantity - freeRemaining);
		billedBefore = Math.max(0, usedThisMonth - allowance);
		if (billableQty === 0) return { usdMicros: 0n, viaAllowance: true };
	}

	if (input.unit !== "rows.delivered") {
		// Fractional units (GB-hours, GB-days) price in floating point and
		// round to the nearest µ$. Prices are ≤ 150k µ$, so the product stays
		// well inside Number's exact-integer range.
		return {
			usdMicros: BigInt(Math.round(Number(PRICES[input.unit]) * billableQty)),
			viaAllowance: false,
		};
	}

	const baseRows = Math.min(
		billableQty,
		Math.max(0, ROWS_VOLUME_BREAK_BILLABLE_ROWS - billedBefore),
	);
	return {
		usdMicros:
			BigInt(baseRows) * PRICES["rows.delivered"] +
			BigInt(billableQty - baseRows) * CREDIT_USD_MICROS_PER_ROW_VOLUME,
		viaAllowance: false,
	};
}

const CLAMPED_UNITS: ReadonlySet<MeterUnit> = new Set<MeterUnit>([
	"memory.gb_hour",
	"storage.gb_day",
	"webhook.event",
	"subgraph.read",
]);

/**
 * Run `fn` inside a transaction, unless `db` already IS one — Kysely's
 * `Transaction` has no `.transaction()` of its own (no nested transactions /
 * savepoints), so a caller that hands `meter()` its own open transaction
 * (the archive fetch gate, one `meter()` call per priced partition) gets its
 * queries run directly against it instead.
 */
function withTransaction<T>(
	db: Kysely<Database>,
	fn: (trx: Kysely<Database>) => Promise<T>,
): Promise<T> {
	return db.isTransaction ? fn(db) : db.transaction().execute(fn);
}

export const MAX_METER_QUANTITY: number = 1_000_000_000;

function assertChargeInput(input: MeterInput): void {
	if (!Object.prototype.hasOwnProperty.call(PRICES, input.unit)) {
		throw new Error(`meter: unknown unit ${String(input.unit)}`);
	}
	if (
		!Number.isFinite(input.quantity) ||
		input.quantity < 0 ||
		input.quantity > MAX_METER_QUANTITY ||
		Number(PRICES[input.unit]) * input.quantity > Number.MAX_SAFE_INTEGER
	) {
		throw new Error(
			`meter: quantity must be a finite number in [0, ${MAX_METER_QUANTITY}], got ${input.quantity}`,
		);
	}
}

export async function meter(
	db: Kysely<Database>,
	input: MeterInput,
): Promise<MeterResult> {
	assertChargeInput(input);
	const occurredAt = input.occurredAt ?? new Date();

	return withTransaction(db, async (trx) => {
		// One charge at a time per account: pricing reads the month's usage and
		// spend, the debit reads the cap; concurrent charges must not interleave.
		await lockAccountCredits(trx, input.accountId);
		const priced = (await isInternalAccount(trx, input.accountId))
			? { usdMicros: 0n, viaAllowance: false }
			: await priceUnit(trx, input, occurredAt);
		if (priced.usdMicros < 0n) {
			throw new Error(`meter: negative price ${priced.usdMicros} µ$`);
		}

		const { row, claimed } = await claimLedgerEntry(trx, {
			accountId: input.accountId,
			unit: input.unit,
			quantity: input.quantity,
			observedQuantity: input.observedQuantity ?? null,
			usdMicros: priced.usdMicros,
			debitedUsdMicros: priced.usdMicros,
			source: input.source,
			idempotencyKey: input.idempotencyKey,
			occurredAt,
			apiKeyId: input.apiKeyId ?? null,
		});

		if (!claimed) {
			// Replay: the original charge already happened (or didn't). Never
			// debit again — return exactly what was recorded the first time.
			const balanceAfter = await getCredits(trx, input.accountId);
			return {
				ledgerId: row.id,
				usdMicros: BigInt(row.usd_micros),
				debited: row.debited,
				debitedUsdMicros: BigInt(row.debited_usd_micros),
				balanceAfter,
				viaAllowance: row.usd_micros === "0" || Number(row.usd_micros) === 0,
			};
		}

		let taken = priced.usdMicros;
		if (priced.usdMicros > 0n) {
			const caps = await getCaps(trx, input.accountId);
			// Spend is counted in the month the charge is taken, never the item's
			// own `occurredAt`: a late item from last month must not rewrite the
			// current month's counter.
			const spent = await getMonthlyCreditsSpend(trx, input.accountId);
			if (
				caps?.monthly_cap_cents != null &&
				isOverMonthlyCreditCap(spent, caps.monthly_cap_cents)
			) {
				taken = 0n;
			} else {
				if (CLAMPED_UNITS.has(input.unit)) {
					// Stack units drain a short balance to 0 (so the poll stops the
					// stack) and record the row as owed; the shortfall is written off.
					const result = await debitCreditsUpTo(
						trx,
						input.accountId,
						priced.usdMicros,
					);
					taken = result.debited;
				} else {
					// Reads and archive stay all-or-nothing: the 402 path relies on
					// a refused debit leaving the balance untouched.
					const result = await debitCredits(
						trx,
						input.accountId,
						priced.usdMicros,
					);
					taken = result.ok ? priced.usdMicros : 0n;
				}
				if (taken > 0n) {
					await recordCreditsSpend(trx, input.accountId, taken);
				}
			}
			if (taken !== priced.usdMicros) {
				await recordLedgerDebit(trx, row.id, taken);
			}
		}

		const balanceAfter = await getCredits(trx, input.accountId);
		return {
			ledgerId: row.id,
			usdMicros: priced.usdMicros,
			debited: taken === priced.usdMicros,
			debitedUsdMicros: taken,
			balanceAfter,
			viaAllowance: priced.viaAllowance,
		};
	});
}

/** Ledger `quantity` for a top-up or grant: the amount in dollars, fractional
 *  (the column is `numeric`; integer division would drop the cents). */
function usdMicrosToDollars(usdMicros: bigint): number {
	return Number(usdMicros) / 1_000_000;
}

export type TopupInput = {
	accountId: string;
	/** The positive amount credited, in USD-micros. Stored in the ledger as a
	 *  negative `usd_micros` (money flowing IN, not a charge). */
	usdMicros: bigint;
	source: string;
	idempotencyKey: string;
	occurredAt?: Date;
};

/**
 * Record a Stripe top-up: `creditCredits` + a `unit: "topup"` ledger row,
 * same transaction. Idempotent on `idempotencyKey` (the caller passes the
 * Stripe event id) — a Stripe redelivery of an already-processed event never
 * reaches here (`processed_stripe_events` catches it first), but the ledger
 * claim is a second, independent guard against crediting twice.
 */
export async function recordTopup(
	db: Kysely<Database>,
	input: TopupInput,
): Promise<{ balance: bigint }> {
	if (input.usdMicros <= 0n) {
		throw new Error(`meter: topup must be positive, got ${input.usdMicros}`);
	}
	const occurredAt = input.occurredAt ?? new Date();
	return withTransaction(db, async (trx) => {
		const { claimed } = await claimLedgerEntry(trx, {
			accountId: input.accountId,
			unit: "topup",
			quantity: usdMicrosToDollars(input.usdMicros),
			observedQuantity: null,
			usdMicros: -input.usdMicros,
			debitedUsdMicros: -input.usdMicros,
			source: input.source,
			idempotencyKey: input.idempotencyKey,
			occurredAt,
		});
		if (!claimed) {
			return { balance: await getCredits(trx, input.accountId) };
		}
		const balance = await creditCredits(trx, input.accountId, input.usdMicros);
		return { balance };
	});
}

export type GrantInput = {
	accountId: string;
	usdMicros: bigint;
	source: string;
	idempotencyKey: string;
	occurredAt?: Date;
};

export async function grantCredits(
	db: Kysely<Database>,
	input: GrantInput,
): Promise<{ granted: boolean; balance: bigint }> {
	if (input.usdMicros <= 0n) {
		throw new Error(`meter: grant must be positive, got ${input.usdMicros}`);
	}
	const occurredAt = input.occurredAt ?? new Date();
	return withTransaction(db, async (trx) => {
		const { claimed } = await claimLedgerEntry(trx, {
			accountId: input.accountId,
			unit: "grant",
			quantity: usdMicrosToDollars(input.usdMicros),
			observedQuantity: null,
			usdMicros: -input.usdMicros,
			debitedUsdMicros: -input.usdMicros,
			source: input.source,
			idempotencyKey: input.idempotencyKey,
			occurredAt,
		});
		if (!claimed) {
			return {
				granted: false,
				balance: await getCredits(trx, input.accountId),
			};
		}
		const balance = await creditCredits(trx, input.accountId, input.usdMicros);
		return { granted: true, balance };
	});
}

export type RefundInput = {
	accountId: string;
	/** The positive amount Stripe took back (a refund or a dispute), in
	 *  USD-micros. Stored in the ledger as a positive `usd_micros` (money
	 *  flowing OUT, like a charge). */
	usdMicros: bigint;
	source: string;
	idempotencyKey: string;
	occurredAt?: Date;
};

/**
 * Take back credit Stripe returned to the cardholder: a `unit: "refund"`
 * ledger row plus a clamped debit of the balance, same transaction. The debit
 * takes at most the balance (never negative); the row keeps the full amount
 * and records what was actually taken, so any shortfall (credit already spent)
 * stays visible as unpaid. Idempotent on `idempotencyKey`. Not spend: the
 * monthly counter and spend cap never see it.
 */
export async function recordRefund(
	db: Kysely<Database>,
	input: RefundInput,
): Promise<{ claimed: boolean; takenUsdMicros: bigint; balance: bigint }> {
	if (input.usdMicros <= 0n) {
		throw new Error(`meter: refund must be positive, got ${input.usdMicros}`);
	}
	const occurredAt = input.occurredAt ?? new Date();
	return withTransaction(db, async (trx) => {
		await lockAccountCredits(trx, input.accountId);
		const { row, claimed } = await claimLedgerEntry(trx, {
			accountId: input.accountId,
			unit: "refund",
			quantity: usdMicrosToDollars(input.usdMicros),
			observedQuantity: null,
			usdMicros: input.usdMicros,
			debitedUsdMicros: input.usdMicros,
			source: input.source,
			idempotencyKey: input.idempotencyKey,
			occurredAt,
		});
		if (!claimed) {
			return {
				claimed: false,
				takenUsdMicros: BigInt(row.debited_usd_micros),
				balance: await getCredits(trx, input.accountId),
			};
		}
		const { debited, remaining } = await debitCreditsUpTo(
			trx,
			input.accountId,
			input.usdMicros,
		);
		if (debited !== input.usdMicros) {
			await recordLedgerDebit(trx, row.id, debited);
		}
		return { claimed: true, takenUsdMicros: debited, balance: remaining };
	});
}
