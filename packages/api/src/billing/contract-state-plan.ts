import type { Context } from "hono";

export const ACCOUNT_PLAN_HEADER = "x-secondlayer-account-plan";

export const PRICING_URL = "https://www.secondlayer.tools/pricing#plans";

export const CONTRACT_STATE_PLAN_REQUIRED = "contract_state_plan_required";

export function contractStatePlanRequiredBody(subject: string, hint?: string) {
	return {
		error: CONTRACT_STATE_PLAN_REQUIRED,
		message: `${subject} need the Contract state plan: ${PRICING_URL}${hint ? `. ${hint}` : ""}`,
		upgrade_url: PRICING_URL,
	};
}

export function refuseWithoutContractStatePlan(c: Context): Response | null {
	const plan = c.req.header(ACCOUNT_PLAN_HEADER);
	if (plan === undefined || plan === "contract_state") return null;
	return c.json(
		contractStatePlanRequiredBody("Contract state webhooks and subgraphs"),
		402,
	);
}

export function refuseCustomerRequest(c: Context): Response | null {
	if (c.req.header(ACCOUNT_PLAN_HEADER) === undefined) return null;
	return c.json({ error: "Not found" }, 404);
}
