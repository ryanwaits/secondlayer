import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { bundleSubgraphCode } from "@secondlayer/bundler";
import {
	SourceReadError,
	type SubgraphTestSource,
	type TestIndexClient,
	fetchSubgraphTestEvents,
	runSubgraphTest,
} from "@secondlayer/subgraphs/testing";
import { deriveVerification } from "@secondlayer/subgraphs/verification";
import { z } from "zod";
import { getClient } from "../lib/client.ts";
import {
	formatSubgraphSummary,
	jsonResponse,
	textResponse,
	withCap,
} from "../lib/format.ts";
import { subgraphNameSchema, tableNameSchema } from "../lib/ids.ts";
import { defineTool } from "../lib/tool.ts";

type SubgraphClientProvider = typeof getClient;

async function loadBundledDefinition(handlerCode: string): Promise<{
	handlers?: Record<string, unknown>;
	schema?: unknown;
	sources?: Record<string, SubgraphTestSource>;
	backfillMode?: "blocking" | "concurrent";
}> {
	const url = `data:text/javascript;base64,${Buffer.from(handlerCode, "utf8").toString("base64")}`;
	const mod = (await import(url)) as {
		default?: Awaited<ReturnType<typeof loadBundledDefinition>>;
	};
	return mod.default ?? {};
}

export function registerSubgraphTools(
	server: McpServer,
	clientProvider: SubgraphClientProvider = getClient,
) {
	defineTool<Record<string, never>>(
		server,
		"subgraphs_list",
		"List all deployed subgraphs. Returns summary fields only; read rows with subgraphs_query.",
		{},
		async () => {
			const { data } = await clientProvider().subgraphs.list();
			return jsonResponse(data.map(formatSubgraphSummary));
		},
	);

	defineTool<{ name: string }>(
		server,
		"subgraphs_status",
		"Get full details of a subgraph including schema, health (incl. health.emptyMapping when processed events wrote 0 rows), and table columns.",
		{ name: subgraphNameSchema },
		async ({ name }) => {
			const detail = await clientProvider().subgraphs.status(name);
			return jsonResponse(detail);
		},
	);

	defineTool<{ name: string; format?: "agent" | "openapi" | "markdown" }>(
		server,
		"subgraphs_spec",
		"Fetch a subgraph's self-describing spec — the tables, columns, filters, and read URLs a consumer needs, without guessing. `agent` (default) returns the compact JSON schema built for tool use, `openapi` the OpenAPI document for the subgraph's read routes, `markdown` human-readable docs. Read it before writing queries against an unfamiliar subgraph.",
		{
			name: subgraphNameSchema,
			format: z
				.enum(["agent", "openapi", "markdown"])
				.optional()
				.describe(
					"agent = JSON schema for tool use (default), openapi = OpenAPI JSON, markdown = docs.md",
				),
		},
		async ({ name, format }) => {
			const client = clientProvider();
			if (format === "openapi")
				return jsonResponse(await client.subgraphs.openapi(name));
			if (format === "markdown")
				return textResponse(await client.subgraphs.markdown(name));
			return jsonResponse(await client.subgraphs.schema(name));
		},
	);

	defineTool<{
		name: string;
		table: string;
		filters?: Record<string, string>;
		sort?: string;
		order?: string;
		limit?: number;
		cursor?: string;
		fields?: string;
		count?: boolean;
	}>(
		server,
		"subgraphs_query",
		'Query rows from a subgraph table (max 200 rows), reading the open /v1 surface — { rows, next_cursor, tip } envelope, cursor-paginated (no offset). Filters support operators: "amount.gte": "1000", "sender.neq": "SP...", "name.like": "%token%". Available operators: eq, neq, gt, gte, lt, lte, like. Every page with rows returns next_cursor (null only when empty): pass it back as `cursor` to read the next page. To TAIL new rows (no streaming over MCP), poll with cursor = next_cursor ?? the cursor you sent. Fetch one row by id with {"_id": "<id>"}. The same rows are readable over HTTP at GET /v1/subgraphs/<name>/<table>; hand that URL to third parties.',
		{
			name: subgraphNameSchema,
			table: tableNameSchema,
			filters: z
				.record(z.string(), z.string())
				.optional()
				.describe(
					'Column filters — plain values or with operators (e.g. {"amount.gte": "1000", "sender": "SP..."})',
				),
			sort: z.string().optional().describe("Column to sort by"),
			order: z.enum(["asc", "desc"]).optional().describe("Sort order"),
			limit: z
				.number()
				.max(200)
				.optional()
				.describe("Max rows (default 50, max 200)"),
			cursor: z
				.string()
				.optional()
				.describe("Resume from a previous response's nextCursor"),
			fields: z
				.string()
				.optional()
				.describe(
					'Comma-separated column list to return (e.g. "sender,amount")',
				),
			count: z
				.boolean()
				.optional()
				.describe("If true, return row count instead of rows"),
		},
		async ({
			name,
			table,
			filters,
			sort,
			order,
			limit,
			cursor,
			fields,
			count,
		}) => {
			if (count) {
				const result = await clientProvider().subgraphs.count(name, table, {
					filters,
				});
				return jsonResponse(result);
			}
			const { rows, next_cursor, tip } = await clientProvider().subgraphs.rows(
				name,
				table,
				{
					filters,
					sort,
					order,
					limit: limit ?? 50,
					fields,
					cursor,
				},
			);
			const capped = withCap(
				rows as Record<string, unknown>[],
				Math.min(limit ?? 50, 200),
			);
			return jsonResponse({ ...capped, nextCursor: next_cursor, tip });
		},
	);

	defineTool<{ name: string }>(
		server,
		"subgraphs_reindex",
		"Reindex a subgraph: drops and rebuilds the whole subgraph from its start block to chain tip. Takes no block range — use subgraphs_backfill to process a specific range. Returns an operationId — check subgraphs_status (health) or the REST operations endpoint to track progress to completion.",
		{
			name: subgraphNameSchema,
		},
		async ({ name }) => {
			const result = await clientProvider().subgraphs.reindex(name);
			return jsonResponse(result);
		},
	);

	defineTool<{ name: string; fromBlock: number; toBlock: number }>(
		server,
		"subgraphs_backfill",
		"Backfill a subgraph over a block range. Non-destructive forward fill (does not drop existing data) — unlike subgraphs_reindex, and the only data-fill path for BYO subgraphs (reindex is blocked there). Both blocks required. Returns an operationId — check subgraphs_status (health) or the REST operations endpoint to track progress.",
		{
			name: subgraphNameSchema,
			fromBlock: z
				.number()
				.int()
				.nonnegative()
				.describe("Start block (inclusive)"),
			toBlock: z.number().int().nonnegative().describe("End block (inclusive)"),
		},
		async ({ name, fromBlock, toBlock }) => {
			const result = await clientProvider().subgraphs.backfill(name, {
				fromBlock,
				toBlock,
			});
			return jsonResponse(result);
		},
	);

	defineTool<{ name: string }>(
		server,
		"subgraphs_stop",
		"Cancel an in-flight reindex or backfill operation for a subgraph. Returns the stop request status; check subgraphs_status (health) or the REST operations endpoint to confirm it reaches a terminal state.",
		{ name: subgraphNameSchema },
		async ({ name }) => {
			const result = await clientProvider().subgraphs.stop(name);
			return jsonResponse(result);
		},
	);

	defineTool<{
		name: string;
		limit?: number;
		offset?: number;
		resolved?: boolean;
	}>(
		server,
		"subgraphs_gaps",
		"List indexing gaps (missing block ranges) for a subgraph. Each gap reports start/end/size, reason, and detected/resolved timestamps. Feed an unresolved gap's range into subgraphs_backfill to fill it. Defaults to unresolved gaps.",
		{
			name: subgraphNameSchema,
			limit: z
				.number()
				.int()
				.positive()
				.optional()
				.describe("Max gaps to return"),
			offset: z
				.number()
				.int()
				.nonnegative()
				.optional()
				.describe("Pagination offset"),
			resolved: z
				.boolean()
				.optional()
				.describe("Filter by resolved state (omit for unresolved only)"),
		},
		async ({ name, limit, offset, resolved }) => {
			const result = await clientProvider().subgraphs.gaps(name, {
				limit,
				offset,
				resolved,
			});
			return jsonResponse(result);
		},
	);

	defineTool<{ name: string; operationId?: string }>(
		server,
		"subgraphs_operations",
		"Operation history for a subgraph (deploy/reindex/backfill/stop), newest first — status, block range, progress, and error. THIS IS THE VERIFY CALL: after subgraphs_deploy, subgraphs_reindex, subgraphs_backfill, or subgraphs_stop, poll it with the returned operationId until `status` is terminal (completed/failed/cancelled) before reporting success. Omit operationId for the recent history.",
		{
			name: subgraphNameSchema,
			operationId: z
				.string()
				.optional()
				.describe(
					"Fetch one operation by id (the operationId returned by reindex/backfill/stop); omit for recent history",
				),
		},
		async ({ name, operationId }) => {
			const client = clientProvider();
			return jsonResponse(
				operationId
					? await client.subgraphs.getOperation(name, operationId)
					: await client.subgraphs.operations(name),
			);
		},
	);

	defineTool<{ name: string }>(
		server,
		"subgraphs_delete",
		"Delete a subgraph permanently.",
		{ name: subgraphNameSchema },
		async ({ name }) => {
			const result = await clientProvider().subgraphs.delete(name);
			return textResponse(result.message);
		},
	);

	defineTool<{
		code: string;
		startBlock?: number;
		dryRun?: boolean;
	}>(
		server,
		"subgraphs_deploy",
		"Deploy a subgraph from TypeScript code. Pass the full defineSubgraph() source — it will be bundled, validated, and deployed. Optional startBlock overrides the source definition for this deploy. dryRun validates schema/DDL only and does not run handlers — call subgraphs_test first and deploy only when it returns ok: true with written >= 1. Call subgraphs_reindex separately if you need a forced reindex.",
		{
			code: z
				.string()
				.describe("TypeScript source code containing a defineSubgraph() call"),
			startBlock: z
				.number()
				.int()
				.nonnegative()
				.optional()
				.describe("Override the definition startBlock for this deploy"),
			dryRun: z
				.boolean()
				.optional()
				.describe(
					"Validate schema/DDL only — does not run handlers. Use subgraphs_test to prove a mapping writes rows.",
				),
		},
		async ({ code, startBlock, dryRun }) => {
			const bundled = await bundleSubgraphCode(code);
			const result = await clientProvider().subgraphs.deploy({
				name: bundled.name,
				description: bundled.description,
				sources: bundled.sources,
				schema: bundled.schema,
				handlerCode: bundled.handlerCode,
				sourceCode: code,
				...(startBlock !== undefined ? { startBlock } : {}),
				...(dryRun !== undefined ? { dryRun } : {}),
			});
			return jsonResponse(result);
		},
	);

	defineTool<{
		code: string;
		fromHeight?: number;
		toHeight?: number;
		limit?: number;
		recent?: number;
	}>(
		server,
		"subgraphs_test",
		"Prove a subgraph mapping writes rows against Index data before deploy. Pass full defineSubgraph() source plus a height range, or recent to test the newest rows. Returns ok/written/tables/errors/determinism; EMPTY_MAPPING means events matched but 0 rows were written — read hint for observed event.data keys and do not invent fields; HANDLER_ERROR means a handler threw — read errors. subgraphs_deploy dryRun is DDL only; do not deploy until ok: true with written >= 1.",
		{
			code: z
				.string()
				.describe("TypeScript source containing a defineSubgraph() call"),
			fromHeight: z
				.number()
				.int()
				.nonnegative()
				.optional()
				.describe("Start block height (inclusive); required without recent"),
			toHeight: z
				.number()
				.int()
				.nonnegative()
				.optional()
				.describe("End block height (inclusive); default fromHeight+100"),
			limit: z
				.number()
				.int()
				.positive()
				.max(200)
				.optional()
				.describe("Max Index rows per source (default 50, max 200)"),
			recent: z
				.number()
				.int()
				.positive()
				.max(200)
				.optional()
				.describe(
					"Test the newest N rows per source instead of a height range",
				),
		},
		async ({ code, fromHeight, toHeight, limit, recent }) => {
			const bundled = await bundleSubgraphCode(code);
			const def = await loadBundledDefinition(bundled.handlerCode);
			if (!def.handlers || !def.schema) {
				return jsonResponse(
					{
						ok: false,
						code: "NO_SOURCES",
						matched: 0,
						written: 0,
						tables: [],
						hint: "Bundled module must default-export defineSubgraph() with handlers and schema.",
					},
					true,
				);
			}

			const sources = (bundled.sources ?? {}) as unknown as Record<
				string,
				SubgraphTestSource
			>;
			if (recent === undefined && fromHeight === undefined) {
				return jsonResponse(
					{
						ok: false,
						code: "NO_RANGE",
						matched: 0,
						written: 0,
						tables: [],
						hint: "Pass fromHeight, or recent to test the newest rows.",
					},
					true,
				);
			}
			const to = toHeight ?? (fromHeight ?? 0) + 100;
			let fetched: Awaited<ReturnType<typeof fetchSubgraphTestEvents>>;
			try {
				fetched = await fetchSubgraphTestEvents({
					index: clientProvider().index as unknown as TestIndexClient,
					sources,
					...(recent === undefined ? { fromHeight, toHeight: to } : {}),
					limit: Math.min(limit ?? 50, 200),
					recent,
				});
			} catch (err) {
				if (err instanceof SourceReadError) {
					throw new Error(
						`Index read failed for source "${err.source}": ${err.message}`,
					);
				}
				throw err;
			}
			const { events, skipped, sourcesTested } = fetched;

			if (sourcesTested === 0) {
				return jsonResponse(
					{
						ok: false,
						code: "NO_SOURCES",
						matched: 0,
						written: 0,
						tables: [],
						hint: "No sources were tested — every source is unreadable from Index.",
						skipped,
					},
					true,
				);
			}

			const result = await runSubgraphTest({
				schema: def.schema as Parameters<typeof runSubgraphTest>[0]["schema"],
				handlers: def.handlers,
				sources,
				events: events as Parameters<typeof runSubgraphTest>[0]["events"],
			});
			const determinism = deriveVerification(
				{
					sources: bundled.sources as never,
					backfillMode: def.backfillMode,
				},
				bundled.findings,
			);
			const body: Record<string, unknown> = {
				...result,
				skipped,
				determinism,
			};
			if (skipped.length > 0) {
				const skipHints = skipped.map((s) => s.reason).join(" ");
				body.hint = result.hint ? `${result.hint} ${skipHints}` : skipHints;
			}
			return jsonResponse(body, !result.ok);
		},
	);
}
