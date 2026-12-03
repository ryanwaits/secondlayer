import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type ApiRequest, apiRequest } from "../lib/client.ts";
import { jsonResponse } from "../lib/format.ts";
import { defineTool } from "../lib/tool.ts";

interface BillingStatus {
	creditsUsdMicros: string;
	creditsSpentThisMonthUsdMicros: string;
	refill: unknown;
}

interface BillingUsage {
	month: string;
	usage: unknown;
	burn: unknown;
}

export function registerAccountTools(
	server: McpServer,
	request: ApiRequest = apiRequest,
) {
	defineTool<Record<string, never>>(
		server,
		"account_whoami",
		"Show the archive account email at api.secondlayer.tools, not the self-host instance.",
		{},
		async () => {
			const result = await request<{ email: string | null }>(
				"GET",
				"/api/accounts/me",
			);
			return jsonResponse(result);
		},
	);

	defineTool<Record<string, never>>(
		server,
		"billing_status",
		"Read-only credits state for the account at api.secondlayer.tools: prepaid balance, this month's spend, auto-refill config, this month's usage and the 24h burn rate. Amounts are USD micros (1,000,000 = $1).",
		{},
		async () => {
			const [status, usage] = await Promise.all([
				request<BillingStatus>("GET", "/api/billing/status"),
				request<BillingUsage>("GET", "/api/billing/usage"),
			]);
			return jsonResponse({
				creditsUsdMicros: status.creditsUsdMicros,
				creditsSpentThisMonthUsdMicros: status.creditsSpentThisMonthUsdMicros,
				refill: status.refill,
				month: usage.month,
				usage: usage.usage,
				burn: usage.burn,
			});
		},
	);
}
