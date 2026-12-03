/**
 * Marketing mirror of `packages/platform/src/billing/prices.ts` (USD-micros,
 * bigint). Web cannot depend on the private platform package, so the numbers
 * are copied as plain dollars and `prices.test.ts` fails when they drift.
 * Changing a price = edit both files.
 */

export const ROW_USD_PER_M = 5;
export const ROW_USD_PER_M_VOLUME = 2;
export const ROWS_VOLUME_BREAK_USD = 250;
export const FREE_ROWS_PER_MONTH = 1_000_000;

export const MEMORY_USD_PER_GB_HOUR = 0.028;
export const STORAGE_USD_PER_GB_MONTH = 0.25;
export const WEBHOOK_USD_PER_M = 10;
export const SUBGRAPH_READ_USD_PER_M = 10;
export const FREE_SUBGRAPH_READS_PER_MONTH = 100_000;

export const SENTINEL_CHECK_USD = 0.25;
export const SENTINEL_RUN_USD = 1.5;
export const SENTINEL_AUDIT_USD = 3;
export const SENTINEL_MONITORED_EVENT_USD_PER_M = 15;

export const ARCHIVE_PARTITION_USD = 0.05;
export const ARCHIVE_EVENTS_PARTITION_USD = 0.15;
export const FREE_REPAIR_PARTITIONS_PER_MONTH = 24;

export const CREDIT_PACKS_USD = [10, 25, 50, 100, 250, 500] as const;

export const TOPUP_MIN_USD = 5;
export const TOPUP_MAX_USD = 1000;

export const HOURS_PER_MONTH = 730;

export const STACK_FLOOR_USD_PER_MONTH = 10;

export const PRODUCTION_PLAN_USD_PER_MONTH = 299;
export const PRODUCTION_PLAN_USD_PER_YEAR = 2_990;
export const CONTRACT_STATE_PLAN_USD_PER_MONTH = 999;
export const CONTRACT_STATE_PLAN_USD_PER_YEAR = 9_990;
export const CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH = 100;
export const CONTRACT_STATE_PLAN_MONEY_LINE_USD = 1_000_000;

export function stackMemoryFloorGb(): number {
	return STACK_FLOOR_USD_PER_MONTH / (HOURS_PER_MONTH * MEMORY_USD_PER_GB_HOUR);
}

/** What runs hosted: webhooks alone need no stack; subgraphs run on a stack
 *  that bills memory and storage while it runs, and storage while stopped. */
export type HostedSetup = "none" | "webhooks" | "subgraphs" | "stopped";

export interface MonthInput {
	rows: number;
	hosted: HostedSetup;
	memoryGb: number;
	storageGb: number;
	webhookEvents: number;
	subgraphReads: number;
}

export interface MonthEstimate {
	billableRows: number;
	volumeRows: number;
	rowsUsd: number;
	volumeUsd: number;
	memoryUsd: number;
	storageUsd: number;
	webhooksUsd: number;
	readsUsd: number;
	totalUsd: number;
}

/**
 * Mirrors `meter.ts`: rows past the free allowance bill at the base rate
 * until the month's row spend reaches `ROWS_VOLUME_BREAK_USD`, and at the
 * volume rate after it. Other meters never count toward the break.
 */
export function estimateMonth(input: MonthInput): MonthEstimate {
	const { rows, hosted, memoryGb, storageGb, webhookEvents, subgraphReads } =
		input;
	const running = hosted === "subgraphs";
	const delivering = hosted === "webhooks" || hosted === "subgraphs";

	const memoryUsd = running
		? Math.max(
				memoryGb * HOURS_PER_MONTH * MEMORY_USD_PER_GB_HOUR,
				STACK_FLOOR_USD_PER_MONTH,
			)
		: 0;
	const storageUsd =
		running || hosted === "stopped" ? storageGb * STORAGE_USD_PER_GB_MONTH : 0;
	const webhooksUsd = delivering
		? (webhookEvents / 1e6) * WEBHOOK_USD_PER_M
		: 0;
	const readsUsd = running
		? (Math.max(0, subgraphReads - FREE_SUBGRAPH_READS_PER_MONTH) / 1e6) *
			SUBGRAPH_READ_USD_PER_M
		: 0;
	const fixedUsd = memoryUsd + storageUsd + webhooksUsd + readsUsd;

	const billableRows = Math.max(0, rows - FREE_ROWS_PER_MONTH);
	const baseUsd = Math.min(
		(billableRows / 1e6) * ROW_USD_PER_M,
		ROWS_VOLUME_BREAK_USD,
	);
	const volumeRows = Math.max(
		0,
		billableRows - (baseUsd / ROW_USD_PER_M) * 1e6,
	);
	const volumeUsd = (volumeRows / 1e6) * ROW_USD_PER_M_VOLUME;
	const rowsUsd = baseUsd + volumeUsd;

	return {
		billableRows,
		volumeRows,
		rowsUsd,
		volumeUsd,
		memoryUsd,
		storageUsd,
		webhooksUsd,
		readsUsd,
		totalUsd: fixedUsd + rowsUsd,
	};
}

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
