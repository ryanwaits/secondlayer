/**
 * Marketing mirror of `packages/platform/src/billing/prices.ts` (USD-micros,
 * bigint). Web cannot depend on the private platform package, so the numbers
 * are copied as plain dollars and `prices.test.ts` fails when they drift.
 * Changing a price = edit both files.
 */

export const ROW_USD_PER_M = 1;
export const ROW_USD_PER_M_VOLUME = 0.5;
export const ROWS_VOLUME_BREAK_USD = 50;
export const FREE_ROWS_PER_MONTH = 2_000_000;

export const MEMORY_USD_PER_GB_HOUR = 0.028;
export const STORAGE_USD_PER_GB_MONTH = 0.25;
export const WEBHOOK_USD_PER_M = 2;
export const FREE_WEBHOOK_EVENTS_PER_MONTH = 100_000;
export const SUBGRAPH_READ_USD_PER_M = 2;
export const FREE_SUBGRAPH_READS_PER_MONTH = 500_000;

export const SENTINEL_CHECK_USD = 0.25;
export const SENTINEL_RUN_USD = 1.5;
export const SENTINEL_AUDIT_USD = 3;
export const SENTINEL_MONITORED_EVENT_USD_PER_M = 15;

export const CREDIT_PACKS_USD = [10, 25, 50, 100, 250, 500] as const;

export const TOPUP_MIN_USD = 5;
export const TOPUP_MAX_USD = 1000;

export const HOURS_PER_MONTH = 730;

export const STACK_FLOOR_USD_PER_MONTH = 10;

export const PRODUCTION_PLAN_USD_PER_MONTH = 49;
export const PRODUCTION_PLAN_USD_PER_YEAR = 490;
export const CONTRACT_STATE_PLAN_USD_PER_MONTH = 299;
export const CONTRACT_STATE_PLAN_USD_PER_YEAR = 2_990;
export const CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH = 50;
export const CONTRACT_STATE_PLAN_MONEY_LINE_USD = 1_000_000;

export interface TierLimits {
	readsPerMinute: number;
	streamConnections: number;
	stackPostgresMb: number;
}

export const BUILD_TIER_LIMITS: TierLimits = {
	readsPerMinute: 600,
	streamConnections: 3,
	stackPostgresMb: 192,
};

export const PRODUCTION_TIER_LIMITS: TierLimits = {
	readsPerMinute: 3_000,
	streamConnections: 25,
	stackPostgresMb: 1_024,
};

export const LARGEST_STACK_POSTGRES_MB = 4_096;

export const REFILL_STACK_GRACE_HOURS = 24;

export interface SharedSubgraphLimits {
	readonly maxSubgraphs: number;
	readonly maxBackfillBlocks: number;
	readonly maxStorageBytes: number;
	readonly maxRows: number;
	readonly queryStatementTimeoutMs: number;
	readonly queryLockTimeoutMs: number;
}

export const SHARED_SUBGRAPH_LIMITS: Readonly<SharedSubgraphLimits> = {
	maxSubgraphs: 3,
	maxBackfillBlocks: 10_000,
	maxStorageBytes: 50 * 1024 * 1024,
	maxRows: 100_000,
	queryStatementTimeoutMs: 5_000,
	queryLockTimeoutMs: 2_000,
};

export const SHARED_SUBGRAPH_STORAGE_MB =
	SHARED_SUBGRAPH_LIMITS.maxStorageBytes / (1024 * 1024);

export const FREE_ROWS_SHORT = `${FREE_ROWS_PER_MONTH / 1_000_000}M`;

export const ROWS_RATE_LINE = `${usd(ROW_USD_PER_M)} per 1M, then ${usd(ROW_USD_PER_M_VOLUME)} per 1M past ${usd(ROWS_VOLUME_BREAK_USD)} of rows in a month`;

export function usd(n: number): string {
	if (Number.isInteger(n)) return `$${n}`;
	const cents = n * 100;
	const wholeCents = Math.abs(cents - Math.round(cents)) < 1e-9;
	return `$${n.toFixed(wholeCents ? 2 : 3)}`;
}

export function usdExact(n: number): string {
	return n.toLocaleString("en-US", {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: 2,
		maximumFractionDigits: 2,
	});
}
