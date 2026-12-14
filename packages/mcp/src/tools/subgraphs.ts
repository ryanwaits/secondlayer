import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { bundleSubgraphCode } from "@secondlayer/subgraphs/bundler";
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
import { formatSubgraphSummary, jsonResponse, withCap } from "../lib/format.ts";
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

	defineTool<{
		code: string;
		startBlock?: number;
		dryRun?: boolean;
		placement?: "shared" | "dedicated";
	}>(
		server,
		"subgraphs_deploy",
		"Deploy a subgraph from TypeScript code. Pass the full defineSubgraph() source — it will be bundled, validated, and deployed. Optional startBlock overrides the source definition for this deploy. dryRun validates schema/DDL only and does not run handlers — call subgraphs_test first and deploy only when it returns ok: true with written >= 1.",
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
			placement: z
				.enum(["shared", "dedicated"])
				.optional()
				.describe("Hosted placement: shared (default) or dedicated"),
		},
		async ({ code, startBlock, dryRun, placement }) => {
			const bundled = await bundleSubgraphCode(code);
			const result = await clientProvider().subgraphs.deploy(
				{
					name: bundled.name,
					description: bundled.description,
					sources: bundled.sources,
					schema: bundled.schema,
					handlerCode: bundled.handlerCode,
					sourceCode: code,
					...(startBlock !== undefined ? { startBlock } : {}),
					...(dryRun !== undefined ? { dryRun } : {}),
				},
				placement ? { placement } : undefined,
			);
			return jsonResponse(result);
		},
	);

	defineTool<{ name: string; force?: boolean }>(
		server,
		"subgraphs_delete",
		"Delete a deployed subgraph and drop its tables permanently. Pass force: true to cancel any active reindex or backfill operation before deleting.",
		{
			name: subgraphNameSchema,
			force: z
				.boolean()
				.optional()
				.describe("Cancel any active reindex or backfill before deleting"),
		},
		async ({ name, force }) => {
			const result = await clientProvider().subgraphs.delete(name, { force });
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
