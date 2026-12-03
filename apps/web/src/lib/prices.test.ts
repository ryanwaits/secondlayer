import { describe, expect, test } from "bun:test";
import {
	CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH as PLATFORM_CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR as PLATFORM_CONTRACT_STATE_PLAN_USD_PER_YEAR,
	PRODUCTION_PLAN_USD_PER_MONTH as PLATFORM_PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR as PLATFORM_PRODUCTION_PLAN_USD_PER_YEAR,
	ROWS_VOLUME_BREAK_USD_MICROS,
	STACK_FLOOR_USD_MICROS_PER_MONTH,
} from "../../../../packages/platform/src/billing/prices";
import {
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR,
	FREE_ROWS_PER_MONTH,
	type MonthInput,
	PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR,
	ROWS_VOLUME_BREAK_USD,
	STACK_FLOOR_USD_PER_MONTH,
	STORAGE_USD_PER_GB_MONTH,
	WEBHOOK_USD_PER_M,
	estimateMonth,
} from "./prices";

const stopped: MonthInput = {
	rows: 0,
	hosted: "stopped",
	memoryGb: 1,
	storageGb: 1,
	webhookEvents: 1e6,
	subgraphReads: 0,
};

describe("estimateMonth for a stopped stack", () => {
	test("bills storage and nothing else", () => {
		const e = estimateMonth(stopped);
		expect(e.storageUsd).toBe(STORAGE_USD_PER_GB_MONTH);
		expect(e.memoryUsd).toBe(0);
		expect(e.webhooksUsd).toBe(0);
		expect(e.totalUsd).toBe(STORAGE_USD_PER_GB_MONTH);
	});
});

describe("estimateMonth for webhooks without subgraphs", () => {
	test("bills delivered events only: no memory, no storage, no minimum", () => {
		const e = estimateMonth({ ...stopped, hosted: "webhooks" });
		expect(e.memoryUsd).toBe(0);
		expect(e.storageUsd).toBe(0);
		expect(e.webhooksUsd).toBe(WEBHOOK_USD_PER_M);
		expect(e.totalUsd).toBe(WEBHOOK_USD_PER_M);
	});

	test("an idle stack with subgraphs bills the minimum", () => {
		const e = estimateMonth({
			...stopped,
			hosted: "subgraphs",
			memoryGb: 0.1,
			storageGb: 0,
			webhookEvents: 0,
		});
		expect(e.memoryUsd).toBe(STACK_FLOOR_USD_PER_MONTH);
	});

	test("the stack minimum matches the platform", () => {
		expect(STACK_FLOOR_USD_PER_MONTH * 1_000_000).toBe(
			Number(STACK_FLOOR_USD_MICROS_PER_MONTH),
		);
	});
});

describe("Contract state plan", () => {
	test("the Contract state plan credit equals the platform grant", () => {
		expect(Number(CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH) / 1e6).toBe(
			CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
		);
	});
});

describe("plan subscription prices", () => {
	test("web plan prices match the platform", () => {
		expect(PRODUCTION_PLAN_USD_PER_MONTH).toBe(
			PLATFORM_PRODUCTION_PLAN_USD_PER_MONTH,
		);
		expect(PRODUCTION_PLAN_USD_PER_YEAR).toBe(
			PLATFORM_PRODUCTION_PLAN_USD_PER_YEAR,
		);
		expect(CONTRACT_STATE_PLAN_USD_PER_MONTH).toBe(
			PLATFORM_CONTRACT_STATE_PLAN_USD_PER_MONTH,
		);
		expect(CONTRACT_STATE_PLAN_USD_PER_YEAR).toBe(
			PLATFORM_CONTRACT_STATE_PLAN_USD_PER_YEAR,
		);
	});

	test("a yearly plan costs ten months", () => {
		expect(PLATFORM_PRODUCTION_PLAN_USD_PER_YEAR).toBe(
			PLATFORM_PRODUCTION_PLAN_USD_PER_MONTH * 10,
		);
		expect(PLATFORM_CONTRACT_STATE_PLAN_USD_PER_YEAR).toBe(
			PLATFORM_CONTRACT_STATE_PLAN_USD_PER_MONTH * 10,
		);
	});
});

describe("the row volume break", () => {
	const rowsOnly = (billable: number) =>
		estimateMonth({
			...stopped,
			storageGb: 0,
			rows: FREE_ROWS_PER_MONTH + billable,
		});

	test("matches the platform break", () => {
		expect(ROWS_VOLUME_BREAK_USD * 1_000_000).toBe(
			Number(ROWS_VOLUME_BREAK_USD_MICROS),
		);
	});

	test("$249.99 of rows bills every row at the base rate", () => {
		const e = rowsOnly(49_998_000);
		expect(e.volumeRows).toBe(0);
		expect(e.rowsUsd).toBeCloseTo(249.99, 6);
	});

	test("rows past $250 bill at the volume rate", () => {
		const e = rowsOnly(51_000_000);
		expect(e.volumeRows).toBe(1_000_000);
		expect(e.rowsUsd).toBeCloseTo(252, 6);
	});

	test("other meters do not move rows to the volume rate", () => {
		const e = estimateMonth({
			rows: FREE_ROWS_PER_MONTH + 10_000_000,
			hosted: "subgraphs",
			memoryGb: 8,
			storageGb: 100,
			webhookEvents: 20e6,
			subgraphReads: 20e6,
		});
		expect(e.totalUsd - e.rowsUsd).toBeGreaterThan(ROWS_VOLUME_BREAK_USD);
		expect(e.volumeRows).toBe(0);
		expect(e.rowsUsd).toBeCloseTo(50, 6);
	});
});
