import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
	IndexRuneEventKind,
	RuneBalancesListParams,
} from "@secondlayer/sdk";
import { DECODED_EVENT_TYPES, VM_EVENT_TYPES } from "@secondlayer/shared";
import { z } from "zod";
import { getClient } from "../lib/client.ts";
import { jsonResponse } from "../lib/format.ts";
import { contractIdSchema, runeIdSchema } from "../lib/ids.ts";
import { defineTool } from "../lib/tool.ts";

type ClientProvider = typeof getClient;

const INDEX_EVENT_TYPES = [...DECODED_EVENT_TYPES, ...VM_EVENT_TYPES] as const;

const rangeFilters = {
	contractId: z.string().optional().describe("Filter by contract id"),
	fromHeight: z.number().optional().describe("Start block height (inclusive)"),
	toHeight: z.number().optional().describe("End block height (inclusive)"),
	cursor: z
		.string()
		.optional()
		.describe("Opaque cursor from a prior response's next_cursor"),
	limit: z.number().optional().describe("Max rows for this page"),
};

const orderFilter = {
	order: z
		.enum(["asc", "desc"])
		.optional()
		.describe(
			"asc (default) reads oldest first; desc reads newest first. A cursor only resumes under the order that issued it.",
		),
};

const RUNE_EVENT_KINDS = [
	"rune_etch",
	"rune_mint",
	"rune_transfer",
	"rune_burn",
] as const satisfies readonly IndexRuneEventKind[];

const RUNES_AUTH =
	"Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted). Self-host needs the bitcoin compose profile.";

const RUNES_NOTE = `${RUNES_AUTH} \`notes\` says when Runes is not configured.`;

const heightFilters = {
	fromHeight: rangeFilters.fromHeight,
	toHeight: rangeFilters.toHeight,
	cursor: rangeFilters.cursor,
	limit: rangeFilters.limit,
};

export function registerIndexTools(
	server: McpServer,
	clientProvider: ClientProvider = getClient,
) {
	defineTool<{
		contractId?: string;
		sender?: string;
		recipient?: string;
		assetIdentifier?: string;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
		order?: "asc" | "desc";
	}>(
		server,
		"index_ft_transfers",
		"List decoded SIP-010 fungible-token transfers from Index. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{
			...rangeFilters,
			...orderFilter,
			sender: z.string().optional().describe("Filter by sender principal"),
			recipient: z
				.string()
				.optional()
				.describe("Filter by recipient principal"),
			assetIdentifier: z
				.string()
				.optional()
				.describe(
					"Filter by asset identifier (contract::asset), e.g. SP…sbtc-token::sbtc-token",
				),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.ftTransfers.list(params)),
	);

	defineTool<{
		contractId?: string;
		sender?: string;
		recipient?: string;
		assetIdentifier?: string;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
		order?: "asc" | "desc";
	}>(
		server,
		"index_nft_transfers",
		"List decoded SIP-009 non-fungible-token transfers from Index. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{
			...rangeFilters,
			...orderFilter,
			sender: z.string().optional().describe("Filter by sender principal"),
			recipient: z
				.string()
				.optional()
				.describe("Filter by recipient principal"),
			assetIdentifier: z
				.string()
				.optional()
				.describe("Filter by asset identifier (contract::asset)"),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.nftTransfers.list(params)),
	);

	defineTool<{
		eventType: (typeof INDEX_EVENT_TYPES)[number];
		contractId?: string;
		sender?: string;
		recipient?: string;
		assetIdentifier?: string;
		trait?: string;
		functionName?: string;
		caller?: string;
		map?: string;
		varName?: string;
		txId?: string;
		txContext?: boolean;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
		order?: "asc" | "desc";
	}>(
		server,
		"index_events",
		"List chain events from the Index by event type. Use this for event types without a dedicated tool (stx_*, ft_mint/burn, nft_mint/burn, print), and for trait-scoped queries: set `trait` (e.g. sip-010) to match all contracts conforming to a standard — pair with contracts_find to discover traits. For ft/nft transfers without a trait prefer index_ft_transfers / index_nft_transfers. Contract state types (nested_contract_call, var_set, map_set, map_insert, map_delete) show what a transaction did inside contracts: every inner contract-call? and every data-var and map write, from genesis on hosted mainnet.",
		{
			eventType: z
				.enum(INDEX_EVENT_TYPES)
				.describe(
					"Required. Event type to list: a decoded type or a contract state type.",
				),
			...rangeFilters,
			...orderFilter,
			sender: z.string().optional().describe("Filter by sender principal"),
			recipient: z
				.string()
				.optional()
				.describe("Filter by recipient principal"),
			assetIdentifier: z
				.string()
				.optional()
				.describe("Filter by asset identifier where applicable"),
			trait: z
				.string()
				.optional()
				.describe(
					"Match contracts conforming to a trait/standard (e.g. sip-010). Mutually exclusive with contractId; contract-keyed event types only.",
				),
			functionName: z
				.string()
				.optional()
				.describe("nested_contract_call only: the called function"),
			caller: z
				.string()
				.optional()
				.describe(
					"nested_contract_call only: the calling contract or principal",
				),
			map: z
				.string()
				.optional()
				.describe("map_set / map_insert / map_delete only: the map name"),
			varName: z
				.string()
				.optional()
				.describe("var_set only: the data-var name"),
			txId: z.string().optional().describe("Restrict to one transaction"),
			txContext: z
				.boolean()
				.optional()
				.describe(
					"Join the submitting transaction into each event (tx_sender, tx_type, tx_status, tx_contract_id, tx_function_name). For print events it's the only source of the submitting sender.",
				),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.events.list(params)),
	);

	defineTool<{
		blockHeight?: number;
		contractId?: string;
		txContext?: boolean;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_state_writes",
		"List the exact contract-state writes each block committed, in node order: {block_height, ordinal, tx_index, key, value_hex}. Shows which storage key a transaction changed when its events don't. Read one block with blockHeight, or a contract's writes over a height range.",
		{
			...rangeFilters,
			blockHeight: z
				.number()
				.optional()
				.describe("Read one block (excludes fromHeight/toHeight)"),
			txContext: z
				.boolean()
				.optional()
				.describe("Join the writing transaction onto each row"),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.stateWrites.list(params)),
	);

	defineTool<{
		contractId?: string;
		functionName?: string;
		sender?: string;
		trait?: string;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_contract_calls",
		"List decoded contract calls from the Index (function name, args, result). Set `trait` (e.g. sip-010) to match calls to all contracts conforming to a standard. Note: contract-call cursors are a SEPARATE keyspace from event cursors — they are not interchangeable.",
		{
			...rangeFilters,
			functionName: z
				.string()
				.optional()
				.describe("Filter by called function name"),
			sender: z.string().optional().describe("Filter by caller principal"),
			trait: z
				.string()
				.optional()
				.describe(
					"Match contracts conforming to a trait/standard (e.g. sip-010). Mutually exclusive with contractId.",
				),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.contractCalls.list(params)),
	);

	defineTool<{
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_blocks",
		"List decoded blocks from Index. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{ ...heightFilters },
		async (params) =>
			jsonResponse(await clientProvider().index.blocks.list(params)),
	);

	defineTool<{
		type?: string;
		sender?: string;
		contractId?: string;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_transactions",
		"List decoded transactions from Index. Filter by type, sender, or contract. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{
			...rangeFilters,
			type: z.string().optional().describe("Filter by transaction type"),
			sender: z.string().optional().describe("Filter by sender principal"),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.transactions.list(params)),
	);

	defineTool<{ contractId: string }>(
		server,
		"index_print_schema",
		"Empirical per-topic print payload schemas for a contract, inferred from sampled on-chain events: each topic's fields with observed Clarity types, decoded TS types, subgraph column types, and presence rates. Use before writing print_event subgraph handlers to learn what's on e.data. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{
			contractId: contractIdSchema.describe(
				"Contract id (SP….name) whose print events to profile",
			),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.printSchema(params.contractId)),
	);

	defineTool<Record<string, never>>(
		server,
		"index_discover",
		"Discover the Index vocabulary: every event type and its columns, allowed/equality filters, and required-non-null fields (and which types accept `trait`). Read this before building Index queries instead of guessing filters. Keyless on OSS loopback; otherwise needs INSTANCE_TOKEN (OSS) or SECONDLAYER_API_KEY (hosted).",
		{},
		async () => jsonResponse(await clientProvider().index.discover()),
	);

	defineTool<{
		search?: string;
		sort?: "number" | "mints";
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_runes",
		`List the Bitcoin Runes catalog: identity, supply, mints, and mint terms. ${RUNES_NOTE}`,
		{
			search: z
				.string()
				.optional()
				.describe(
					"Name prefix, spacers and case ignored (dog matches DOG•GO•TO•THE•MOON)",
				),
			sort: z
				.enum(["number", "mints"])
				.optional()
				.describe("number (etch order, default) or mints (busiest first)"),
			cursor: rangeFilters.cursor,
			limit: rangeFilters.limit,
		},
		async (params) =>
			jsonResponse(await clientProvider().index.runes.list(params)),
	);

	defineTool<{ rune: string }>(
		server,
		"index_rune",
		`Get one Bitcoin Rune by id or name. Returns null when not found or Runes is not configured. ${RUNES_AUTH}`,
		{
			rune: runeIdSchema.describe(
				"Rune id (840000:3) or name, any case, with or without spacers",
			),
		},
		async (params) =>
			jsonResponse(await clientProvider().index.runes.get(params.rune)),
	);

	defineTool<{
		address?: string;
		outpoint?: string;
		rune?: string;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_rune_balances",
		`List current Bitcoin Runes balances per unspent output. Pass exactly one of address or outpoint. ${RUNES_NOTE}`,
		{
			address: z
				.string()
				.optional()
				.describe("Bitcoin address. Exclusive with outpoint."),
			outpoint: z
				.string()
				.optional()
				.describe("Output as txid:vout. Exclusive with address."),
			rune: z.string().optional().describe("Narrow to one rune (id or name)"),
			cursor: rangeFilters.cursor,
			limit: rangeFilters.limit,
		},
		async (params) =>
			jsonResponse(
				await clientProvider().index.runes.balances(
					params as RuneBalancesListParams,
				),
			),
	);

	defineTool<{
		rune?: string;
		address?: string;
		kind?: IndexRuneEventKind[];
		txid?: string;
		fromHeight?: number;
		toHeight?: number;
		cursor?: string;
		limit?: number;
	}>(
		server,
		"index_rune_activity",
		`List Bitcoin Runes etch, mint, transfer, and burn events. Heights are Bitcoin block heights. ${RUNES_NOTE}`,
		{
			rune: z.string().optional().describe("Filter by rune (id or name)"),
			address: z
				.string()
				.optional()
				.describe("Filter by Bitcoin address (transfers only carry one)"),
			kind: z
				.array(z.enum(RUNE_EVENT_KINDS))
				.optional()
				.describe("Event kinds to include"),
			txid: z.string().optional().describe("Restrict to one Bitcoin txid"),
			fromHeight: z
				.number()
				.optional()
				.describe("Start Bitcoin block height (inclusive)"),
			toHeight: z
				.number()
				.optional()
				.describe("End Bitcoin block height (inclusive)"),
			cursor: rangeFilters.cursor,
			limit: rangeFilters.limit,
		},
		async (params) =>
			jsonResponse(await clientProvider().index.runes.activity.list(params)),
	);

	defineTool<{
		requests: Array<{ path: string; params?: Record<string, string> }>;
	}>(
		server,
		"batch_query",
		"Run up to 10 public /v1 reads in one round trip (POST /v1/batch). Each item keeps its own auth/quota/pay-per-call semantics; results return in order with per-item status. Paths must start with /v1/index, /v1/subgraphs, /v1/streams, or /v1/contracts.",
		{
			requests: z
				.array(
					z.object({
						path: z.string().describe("Public /v1 read path"),
						params: z.record(z.string(), z.string()).optional(),
					}),
				)
				.min(1)
				.max(10)
				.describe("Read descriptors, executed concurrently"),
		},
		async (params) =>
			jsonResponse(await clientProvider().batch(params.requests)),
	);
}
