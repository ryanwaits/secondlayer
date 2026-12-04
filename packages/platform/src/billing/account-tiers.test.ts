import { describe, expect, test } from "bun:test";
import {
	ACCOUNT_PLANS,
	ACCOUNT_TIERS,
	type AccountPlan,
	type AccountTier,
} from "@secondlayer/shared/db";
import {
	effectiveAccountPlan,
	effectiveAccountTier,
	hasContractStatePlan,
	planForPriceLookupKey,
	planForSubscriptionStatus,
} from "./account-tiers.ts";

const expected = (tier: AccountTier, plan: AccountPlan): AccountTier => {
	if (tier === "production_xl") return "production_xl";
	if (tier === "production") return "production";
	return plan === "build" ? "standard" : "production";
};

describe("effectiveAccountTier", () => {
	for (const tier of ACCOUNT_TIERS) {
		for (const plan of ACCOUNT_PLANS) {
			test(`tier ${tier} with plan ${plan} is ${expected(tier, plan)}`, () => {
				expect(effectiveAccountTier({ account_tier: tier, plan })).toBe(
					expected(tier, plan),
				);
			});
		}
	}

	test("the xl override survives every plan", () => {
		for (const plan of ACCOUNT_PLANS) {
			expect(
				effectiveAccountTier({ account_tier: "production_xl", plan }),
			).toBe("production_xl");
		}
	});

	test("contract state implies the production tier", () => {
		expect(
			effectiveAccountTier({
				account_tier: "standard",
				plan: "contract_state",
			}),
		).toBe("production");
	});

	test("build on the standard tier stays standard", () => {
		expect(
			effectiveAccountTier({ account_tier: "standard", plan: "build" }),
		).toBe("standard");
	});
});

describe("hasContractStatePlan", () => {
	test("only the contract state plan has it", () => {
		expect(
			hasContractStatePlan({ plan: "contract_state", internal: false }),
		).toBe(true);
		expect(hasContractStatePlan({ plan: "production", internal: false })).toBe(
			false,
		);
		expect(hasContractStatePlan({ plan: "build", internal: false })).toBe(
			false,
		);
	});

	test("internal accounts have it on any plan", () => {
		for (const plan of ["build", "production", "contract_state"] as const) {
			expect(hasContractStatePlan({ plan, internal: true })).toBe(true);
		}
	});
});

describe("effectiveAccountPlan", () => {
	test("internal accounts act as contract state, others keep their plan", () => {
		expect(effectiveAccountPlan({ plan: "build", internal: true })).toBe(
			"contract_state",
		);
		for (const plan of ["build", "production", "contract_state"] as const) {
			expect(effectiveAccountPlan({ plan, internal: false })).toBe(plan);
		}
	});
});

describe("planForPriceLookupKey", () => {
	test("maps every plan price to its plan", () => {
		expect(planForPriceLookupKey("secondlayer_production_monthly")).toBe(
			"production",
		);
		expect(planForPriceLookupKey("secondlayer_production_yearly")).toBe(
			"production",
		);
		expect(planForPriceLookupKey("secondlayer_contract_state_monthly")).toBe(
			"contract_state",
		);
		expect(planForPriceLookupKey("secondlayer_contract_state_yearly")).toBe(
			"contract_state",
		);
	});

	test("unknown or missing keys map to nothing", () => {
		expect(planForPriceLookupKey("secondlayer_launch_monthly")).toBeNull();
		expect(planForPriceLookupKey(null)).toBeNull();
		expect(planForPriceLookupKey(undefined)).toBeNull();
	});
});

describe("planForSubscriptionStatus", () => {
	test("paying statuses keep the paid plan", () => {
		for (const status of ["active", "trialing", "past_due"]) {
			expect(planForSubscriptionStatus(status, "production")).toBe(
				"production",
			);
		}
	});

	test("ended statuses fall back to build", () => {
		for (const status of ["canceled", "unpaid", "incomplete_expired"]) {
			expect(planForSubscriptionStatus(status, "contract_state")).toBe("build");
		}
	});

	test("incomplete changes nothing", () => {
		expect(planForSubscriptionStatus("incomplete", "production")).toBeNull();
		expect(planForSubscriptionStatus("paused", "production")).toBeNull();
	});
});
