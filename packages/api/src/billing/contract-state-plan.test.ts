import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { ACCOUNT_PLAN_HEADER as GATEWAY_PLAN_HEADER } from "../../../workload/src/gateway.ts";
import {
	ACCOUNT_PLAN_HEADER,
	PRICING_URL,
	refuseWithoutContractStatePlan,
} from "./contract-state-plan.ts";

const app = new Hono().get(
	"/",
	(c) => refuseWithoutContractStatePlan(c) ?? c.text("ok"),
);

const call = (plan?: string) =>
	app.request("/", { headers: plan ? { [ACCOUNT_PLAN_HEADER]: plan } : {} });

describe("refuseWithoutContractStatePlan", () => {
	test("the gateway and the api read the same header", () => {
		expect(ACCOUNT_PLAN_HEADER).toBe(GATEWAY_PLAN_HEADER);
	});

	for (const plan of ["build", "production"]) {
		test(`the ${plan} plan is refused with the upgrade body`, async () => {
			const res = await call(plan);
			expect(res.status).toBe(402);
			expect(await res.json()).toEqual({
				error: "contract_state_plan_required",
				message: `Contract state webhooks and subgraphs need the Contract state plan: ${PRICING_URL}`,
				upgrade_url: PRICING_URL,
			});
		});
	}

	test("the Contract state plan passes", async () => {
		expect((await call("contract_state")).status).toBe(200);
	});

	test("no plan header (self-host) passes", async () => {
		expect((await call()).status).toBe(200);
	});
});
