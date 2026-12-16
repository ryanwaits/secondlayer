export type MeterUnit =
	| "archive.partition"
	| "archive.partition.events"
	| "rows.delivered"
	| "memory.gb_hour"
	| "storage.gb_day"
	| "webhook.event"
	| "subgraph.read"
	| "sentinel.run"
	| "sentinel.deep_audit"
	| "sentinel.check_run"
	| "sentinel.monitored_event";

/** Units that still price existing ledger rows but take no new charges: the
 *  `archive.partition*` units (archive data is free) and every `sentinel.*`
 *  unit (Sentinel bills on its own Stripe subscriptions). `/internal/meters`
 *  refuses them. */
export const RETIRED_METER_UNITS: ReadonlySet<MeterUnit> = new Set([
	"archive.partition",
	"archive.partition.events",
	"sentinel.run",
	"sentinel.deep_audit",
	"sentinel.check_run",
	"sentinel.monitored_event",
]);

export const PRICES: Record<MeterUnit, bigint> = {
	"archive.partition": 50_000n,
	"archive.partition.events": 150_000n,

	"rows.delivered": 1n,

	"memory.gb_hour": 28_000n,
	"storage.gb_day": 8_333n,
	"webhook.event": 2n,
	"subgraph.read": 2n,

	"sentinel.run": 1_500_000n,
	"sentinel.deep_audit": 3_000_000n,
	"sentinel.check_run": 250_000n,
	"sentinel.monitored_event": 15n,
};

export const HOURS_PER_MONTH = 730;

/** Monthly minimum for a running hosted stack, in USD-micros. Only accounts
 *  with subgraphs run a stack of their own: webhooks run on a shared stack and
 *  bill delivered events only (founder 2026-12-03). The workload host bills
 *  the minimum as a memory floor (`stackMemoryFloorGb`), so a rate change moves
 *  the GB floor, never the dollar floor. */
export const STACK_FLOOR_USD_MICROS_PER_MONTH = 10_000_000n;

export function stackMemoryFloorGb(): number {
	return (
		Number(STACK_FLOOR_USD_MICROS_PER_MONTH) /
		(HOURS_PER_MONTH * Number(PRICES["memory.gb_hour"]))
	);
}

export const CREDIT_USD_MICROS_PER_ROW: bigint = PRICES["rows.delivered"];

export const CREDIT_USD_MICROS_PER_M_ROWS_VOLUME = 500_000n;

export const ROWS_VOLUME_BREAK_USD_MICROS = 50_000_000n;

export const ROWS_VOLUME_BREAK_BILLABLE_ROWS: number = Number(
	ROWS_VOLUME_BREAK_USD_MICROS / CREDIT_USD_MICROS_PER_ROW,
);

export function priceVolumeRows(rows: number): bigint {
	return (BigInt(rows) * CREDIT_USD_MICROS_PER_M_ROWS_VOLUME) / 1_000_000n;
}

export const MONTHLY_ALLOWANCE: Partial<Record<MeterUnit, number>> = {
	"rows.delivered": 2_000_000,
	"subgraph.read": 500_000,
	"webhook.event": 100_000,
};

export const ROWS_DELIVERED_MONTHLY_ALLOWANCE = MONTHLY_ALLOWANCE[
	"rows.delivered"
] as number;

/** A hosted subgraph table stream (`handleTableStream`) polls every
 *  SUBGRAPH_STREAM_POLL_MS and sends at most SUBGRAPH_STREAM_BATCH_ROWS rows
 *  per poll. Each poll that delivers rows is one `subgraph.read`; the
 *  workload gateway infers polls from row timing. */
export const SUBGRAPH_STREAM_POLL_MS = 1500;
export const SUBGRAPH_STREAM_BATCH_ROWS = 500;

/** Rows a ghost account (a signed-out reader's docs key) reads in its whole
 *  life, not per month (founder 2026-11-07). Past it the read is refused with
 *  a pointer to signing up. */
export const GHOST_ACCOUNT_ROWS_LIMIT = 100_000;

export const MIN_CREDITED_USD_MICROS = 1_000n;

export const MAX_METER_BATCH = 500;

export const USD_MICROS_PER_CENT = 10_000n;

export const CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH = 50_000_000n;

export const PRODUCTION_PLAN_USD_PER_MONTH = 49;
export const PRODUCTION_PLAN_USD_PER_YEAR = 490;
export const CONTRACT_STATE_PLAN_USD_PER_MONTH = 299;
export const CONTRACT_STATE_PLAN_USD_PER_YEAR = 2_990;

export const PLAN_INTERVALS = ["month", "year"] as const;
export type PlanInterval = (typeof PLAN_INTERVALS)[number];

export const PLAN_PRICE_LOOKUP_KEYS = {
	production: {
		month: "secondlayer_production_monthly",
		year: "secondlayer_production_yearly",
	},
	contract_state: {
		month: "secondlayer_contract_state_monthly",
		year: "secondlayer_contract_state_yearly",
	},
} as const;

export function isOverMonthlyCreditCap(
	spentUsdMicros: bigint,
	monthlyCapCents: number | null,
): boolean {
	if (monthlyCapCents == null) return false;
	return spentUsdMicros >= BigInt(monthlyCapCents) * USD_MICROS_PER_CENT;
}

export function nextMonthResetLabel(now: Date = new Date()): string {
	const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
	return at.toLocaleDateString("en-US", {
		month: "short",
		day: "numeric",
		timeZone: "UTC",
	});
}
