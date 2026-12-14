import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { SecondLayer } from "@secondlayer/sdk";
import { type ApiRequest, apiRequest, getClient } from "./lib/client.ts";
import { registerAccountTools } from "./tools/account.ts";
import { registerContractTools } from "./tools/contracts.ts";
import { registerIndexTools } from "./tools/index.ts";
import { registerProofTools } from "./tools/proofs.ts";
import { registerStreamsTools } from "./tools/streams.ts";
import { registerSubgraphTools } from "./tools/subgraphs.ts";
import { registerWebhookTools } from "./tools/webhooks.ts";

/** Where tools get their credentials. Omitted, each reads the environment
 *  (the stdio and self-host servers). */
export interface ToolDeps {
	clientProvider: () => SecondLayer;
	apiRequest: ApiRequest;
}

export const ENV_TOOL_DEPS: ToolDeps = {
	clientProvider: getClient,
	apiRequest,
};

export interface ToolGroup {
	group: string;
	register: (server: McpServer, deps?: ToolDeps) => void;
	/** Registered only when the base URL is the hosted archive. */
	hostedOnly?: true;
	/**
	 * Served by the hosted MCP endpoint (`api.secondlayer.tools/mcp`): `true`
	 * for every tool in the group, `false` for none, or the exact tools that
	 * are. A hosted tool only calls the API and returns text: nothing that
	 * writes files, spawns a process, needs a self-host-only route, or mints a
	 * credential. Every group must choose.
	 */
	hosted: boolean | readonly string[];
}

/**
 * Every tool group, in registration order. The one list `createServer()`, the
 * docs tool table generator (scripts/sync-tools.ts) and the parity extractor
 * all read, so a new group cannot reach the server without reaching the docs.
 */
export const TOOL_GROUPS: readonly ToolGroup[] = [
	{
		group: "subgraphs",
		register: (s, d = ENV_TOOL_DEPS) =>
			registerSubgraphTools(s, d.clientProvider),
		hosted: [
			"subgraphs_list",
			"subgraphs_status",
			"subgraphs_query",
			"subgraphs_deploy",
			"subgraphs_delete",
		],
	},
	{
		group: "webhooks",
		register: (s, d = ENV_TOOL_DEPS) =>
			registerWebhookTools(s, d.clientProvider),
		hosted: ["webhooks_list", "webhooks_deliveries"],
	},
	{
		group: "index",
		register: (s, d = ENV_TOOL_DEPS) => registerIndexTools(s, d.clientProvider),
		hosted: true,
	},
	{
		group: "streams",
		register: (s, d = ENV_TOOL_DEPS) =>
			registerStreamsTools(s, d.clientProvider),
		hosted: true,
	},
	{
		group: "contracts",
		register: (s, d = ENV_TOOL_DEPS) =>
			registerContractTools(s, d.clientProvider),
		hosted: true,
	},
	{
		group: "proofs",
		register: (s, d = ENV_TOOL_DEPS) => registerProofTools(s, d.apiRequest),
		hosted: true,
	},
	{
		group: "account",
		register: (s, d = ENV_TOOL_DEPS) => registerAccountTools(s, d.apiRequest),
		hostedOnly: true,
		hosted: ["account_whoami", "billing_status"],
	},
];

/** Whether the hosted MCP endpoint serves `tool` from `group`. */
export function isHostedTool(group: ToolGroup, tool: string): boolean {
	return (
		group.hosted === true ||
		(Array.isArray(group.hosted) && group.hosted.includes(tool))
	);
}
