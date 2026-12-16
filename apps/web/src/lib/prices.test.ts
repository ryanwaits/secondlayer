import { describe, expect, test } from "bun:test";
import {
	ACCOUNT_TIER_LIMITS,
	STACK_MEMORY_LIMITS,
} from "../../../../packages/platform/src/billing/account-tiers";
import {
	CONTRACT_STATE_PLAN_CREDIT_USD_MICROS_PER_MONTH,
	CREDIT_USD_MICROS_PER_M_ROWS_VOLUME,
	MONTHLY_ALLOWANCE,
	CONTRACT_STATE_PLAN_USD_PER_MONTH as PLATFORM_CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR as PLATFORM_CONTRACT_STATE_PLAN_USD_PER_YEAR,
	PRODUCTION_PLAN_USD_PER_MONTH as PLATFORM_PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR as PLATFORM_PRODUCTION_PLAN_USD_PER_YEAR,
	PRICES,
	ROWS_VOLUME_BREAK_USD_MICROS,
	STACK_FLOOR_USD_MICROS_PER_MONTH,
} from "../../../../packages/platform/src/billing/prices";
import { REFILL_STACK_GRACE_MS } from "../../../../packages/platform/src/db/queries/account-credits";
import { SHARED_SUBGRAPH_LIMITS as SHARED_SCHEMA_SUBGRAPH_LIMITS } from "../../../../packages/shared/src/schemas/subgraphs";
import {
	BUILD_TIER_LIMITS,
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR,
	FREE_ROWS_PER_MONTH,
	FREE_SUBGRAPH_READS_PER_MONTH,
	FREE_WEBHOOK_EVENTS_PER_MONTH,
	LARGEST_STACK_POSTGRES_MB,
	PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR,
	PRODUCTION_TIER_LIMITS,
	REFILL_STACK_GRACE_HOURS,
	ROWS_VOLUME_BREAK_USD,
	ROW_USD_PER_M,
	ROW_USD_PER_M_VOLUME,
	SHARED_SUBGRAPH_LIMITS,
	SHARED_SUBGRAPH_STORAGE_MB,
	STACK_FLOOR_USD_PER_MONTH,
	SUBGRAPH_READ_USD_PER_M,
	WEBHOOK_USD_PER_M,
} from "./prices";

function postgresMb(limit: string): number {
	const amount = Number.parseInt(limit, 10);
	return limit.endsWith("g") ? amount * 1024 : amount;
}

describe("stack floor", () => {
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

describe("plan limits", () => {
	test("the Build limits match the standard tier", () => {
		const tier = ACCOUNT_TIER_LIMITS.standard;
		expect(BUILD_TIER_LIMITS).toEqual({
			readsPerMinute: tier.gatewayReadsPerMin,
			streamConnections: tier.streamConnections,
			stackPostgresMb: postgresMb(
				STACK_MEMORY_LIMITS[tier.stackMemory].postgres,
			),
		});
	});

	test("the Production limits match the production tier", () => {
		const tier = ACCOUNT_TIER_LIMITS.production;
		expect(PRODUCTION_TIER_LIMITS).toEqual({
			readsPerMinute: tier.gatewayReadsPerMin,
			streamConnections: tier.streamConnections,
			stackPostgresMb: postgresMb(
				STACK_MEMORY_LIMITS[tier.stackMemory].postgres,
			),
		});
	});

	test("the largest stack matches the xl tier", () => {
		expect(LARGEST_STACK_POSTGRES_MB).toBe(
			postgresMb(
				STACK_MEMORY_LIMITS[ACCOUNT_TIER_LIMITS.production_xl.stackMemory]
					.postgres,
			),
		);
	});

	test("the refill grace matches the platform", () => {
		expect(REFILL_STACK_GRACE_HOURS * 3_600_000).toBe(REFILL_STACK_GRACE_MS);
	});
});

describe("the row volume break", () => {
	test("matches the platform break", () => {
		expect(ROWS_VOLUME_BREAK_USD * 1_000_000).toBe(
			Number(ROWS_VOLUME_BREAK_USD_MICROS),
		);
	});
});

describe("meter rates and monthly allowances", () => {
	test("match the platform", () => {
		expect(ROW_USD_PER_M).toBe(Number(PRICES["rows.delivered"]));
		expect(ROW_USD_PER_M_VOLUME * 1_000_000).toBe(
			Number(CREDIT_USD_MICROS_PER_M_ROWS_VOLUME),
		);
		expect(WEBHOOK_USD_PER_M).toBe(Number(PRICES["webhook.event"]));
		expect(SUBGRAPH_READ_USD_PER_M).toBe(Number(PRICES["subgraph.read"]));
		expect(MONTHLY_ALLOWANCE["rows.delivered"]).toBe(FREE_ROWS_PER_MONTH);
		expect(MONTHLY_ALLOWANCE["subgraph.read"]).toBe(
			FREE_SUBGRAPH_READS_PER_MONTH,
		);
		expect(MONTHLY_ALLOWANCE["webhook.event"]).toBe(
			FREE_WEBHOOK_EVENTS_PER_MONTH,
		);
	});
});

describe("shared subgraph limits", () => {
	test("match @secondlayer/shared", () => {
		expect(SHARED_SUBGRAPH_LIMITS).toEqual(SHARED_SCHEMA_SUBGRAPH_LIMITS);
		expect(SHARED_SUBGRAPH_STORAGE_MB * 1024 * 1024).toBe(
			SHARED_SCHEMA_SUBGRAPH_LIMITS.maxStorageBytes,
		);
	});
});
