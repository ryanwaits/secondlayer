import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getClient } from "../lib/client.ts";
import { jsonResponse } from "../lib/format.ts";
import { webhookIdSchema } from "../lib/ids.ts";
import { defineTool } from "../lib/tool.ts";

type WebhookClientProvider = typeof getClient;

export function registerWebhookTools(
	server: McpServer,
	clientProvider: WebhookClientProvider = getClient,
) {
	defineTool<Record<string, never>>(
		server,
		"webhooks_list",
		"List all webhooks for the current account. Returns summary fields (no secrets).",
		{},
		async () => {
			const { data } = await clientProvider().webhooks.list();
			return jsonResponse(data);
		},
	);
	defineTool<{ id: string }>(
		server,
		"webhooks_deliveries",
		"List recent delivery attempts for a webhook — status code, attempt count, error, duration, timestamps. Read it to confirm a webhook landed and to see the receiver's response when it didn't.",
		{ id: webhookIdSchema },
		async ({ id }) =>
			jsonResponse(await clientProvider().webhooks.deliveries(id)),
	);
}
