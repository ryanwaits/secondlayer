import type { InstanceMode } from "@secondlayer/shared/mode";
import { getInstanceMode } from "@secondlayer/shared/mode";
import { WEBHOOK_STATUSES } from "@secondlayer/shared/schemas/webhooks";
import { Hono } from "hono";
import { issuerOrigin } from "../auth/oauth/config.ts";
import {
	HOSTED_OPENAPI_PATHS,
	WORKLOAD_OPENAPI_PREFIXES,
} from "../route-manifest.ts";
import { CREDIT_PACKS_USD } from "./billing.ts";
import { FEEDBACK_KINDS } from "./feedback.ts";
import { bitcoinPaths, bitcoinSchemas } from "./openapi/bitcoin.ts";
import { corePaths, coreSchemas } from "./openapi/core.ts";
import { deploymentsPaths, deploymentsSchemas } from "./openapi/deployments.ts";
import { indexPaths, indexSchemas } from "./openapi/index.ts";
import { nodePaths, nodeSchemas } from "./openapi/node.ts";
import { proofsPaths, proofsSchemas } from "./openapi/proofs.ts";
import { protocolsPaths, protocolsSchemas } from "./openapi/protocols.ts";
import {
	AUTH_DESCRIPTION,
	ERROR_400,
	ERROR_401,
	ERROR_404,
	ERROR_429,
	READ_SECURITY,
	WRITE_SECURITY,
	json200,
	jsonBody,
	jsonError,
	ok,
	pp,
} from "./openapi/shared.ts";
import { streamsPaths, streamsSchemas } from "./openapi/streams.ts";
import { subgraphsPaths, subgraphsSchemas } from "./openapi/subgraphs.ts";
import { webhooksPaths, webhooksSchemas } from "./openapi/webhooks.ts";

/**
 * Stable operationIds, keyed `METHOD path`. The docs reference turns each into
 * its `#` anchor (`listPox5Events` → `#list-pox5-events`), so renaming one
 * breaks every link anyone has shared. `openapi.test.ts` fails on an operation
 * missing here, a stale key, or a duplicate id.
 */
export const OPERATION_IDS: Record<string, string> = {
	"GET /v1": "discoverSurfaces",
	"POST /v1/batch": "batchRead",
	"GET /v1/openapi.json": "getOpenApiSpec",
	"POST /v1/archive/verify": "verifyArchive",
	"GET /v1/index": "discoverIndex",
	"GET /v1/index/events": "listEvents",
	"GET /v1/index/ft-transfers": "listFtTransfers",
	"GET /v1/index/nft-transfers": "listNftTransfers",
	"GET /v1/index/contract-calls": "listContractCalls",
	"GET /v1/index/canonical": "listCanonicalBlocks",
	"GET /v1/index/state-writes": "listStateWrites",
	"GET /v1/index/state": "listContractState",
	"GET /v1/index/principals/{principal}/contracts": "listPrincipalContracts",
	"GET /v1/index/blocks": "listBlocks",
	"GET /v1/index/blocks/{height_or_hash}": "getBlock",
	"GET /v1/index/transactions": "listTransactions",
	"GET /v1/index/transactions/{tx_id}": "getTransaction",
	"GET /v1/index/transactions/{tx_id}/proof": "getTransactionProof",
	"GET /v1/contracts": "listContractsByTrait",
	"GET /v1/contracts/{contract_id}": "getContract",
	"GET /v1/index/pox/cycles": "listPox4Cycles",
	"GET /v1/index/pox/cycles/{reward_cycle}": "getPox4Cycle",
	"GET /v1/index/pox5/events": "listPox5Events",
	"GET /v1/index/runes": "listRunes",
	"GET /v1/index/runes/{rune}": "getRune",
	"GET /v1/index/runes/activity": "listRuneActivity",
	"GET /v1/index/runes/balances": "listRuneBalances",
	"GET /v1/index/sbtc/events": "listSbtcEvents",
	"GET /v1/index/sbtc/deposits": "listSbtcDeposits",
	"GET /v1/index/sbtc/deposits/{bitcoin_txid}": "getSbtcDeposit",
	"GET /v1/index/sbtc/withdrawals": "listSbtcWithdrawals",
	"GET /v1/index/sbtc/withdrawals/{request_id}": "getSbtcWithdrawal",
	"GET /v1/index/sbtc/summary": "getSbtcSummary",
	"GET /v1/index/mempool": "listMempoolTransactions",
	"GET /v1/index/mempool/{tx_id}": "getMempoolTransaction",
	"GET /v1/index/contracts/{contract_id}/print-schema": "getPrintSchema",
	"GET /v1/proofs/tip": "getProofsTip",
	"GET /v1/proofs/transactions/{tx_id}": "getProofsTransaction",
	"GET /v1/proofs/witness/{index_block_hash}": "getStateWitness",
	"GET /v1/proofs/burn/{consensus_hash}": "getBurnBlockProof",
	"GET /v1/proofs/bitcoin-headers": "listBitcoinHeaders",
	"GET /v1/proofs/bitcoin-tx/{txid}": "getBitcoinTxProof",
	"GET /v1/proofs/block/{index_block_hash}": "getSignedBlock",
	"GET /v1/proofs/block/height/{height}": "getSignedBlockByHeight",
	"GET /v1/proofs/epoch2-header/{index_block_hash}": "getEpoch2Header",
	"GET /v1/proofs/writes/{height}": "getBlockStateWrites",
	"GET /v1/proofs/marf/{path}": "getMarfProof",
	"GET /v1/bitcoin/outspend/{txid}/{vout}": "getBitcoinOutspend",
	"GET /v1/streams": "discoverStreams",
	"GET /v1/streams/events": "listStreamEvents",
	"GET /v1/streams/events/stream": "tailStreamEvents",
	"GET /v1/streams/events/{tx_id}": "getStreamEventsByTx",
	"GET /v1/streams/blocks/{heightOrHash}/events": "getStreamEventsByBlock",
	"GET /v1/streams/reorgs": "listReorgs",
	"GET /v1/streams/canonical/{height}": "getStreamsCanonicalBlock",
	"GET /v1/streams/tip": "getTip",
	"GET /v1/subgraphs": "listSubgraphs",
	"GET /v1/subgraphs/{name}": "getSubgraph",
	"GET /v1/subgraphs/{name}/openapi.json": "getSubgraphOpenApiSpec",
	"GET /v1/subgraphs/{name}/schema.json": "getSubgraphSchema",
	"GET /v1/subgraphs/{name}/docs.md": "getSubgraphDocs",
	"GET /v1/subgraphs/{name}/{table}": "listSubgraphRows",
	"GET /v1/subgraphs/{name}/{table}/count": "countSubgraphRows",
	"GET /v1/subgraphs/{name}/{table}/aggregate": "aggregateSubgraphRows",
	"GET /v1/subgraphs/{name}/{table}/stream": "tailSubgraphRows",
	"GET /v1/subgraphs/{name}/{table}/{id}": "getSubgraphRow",
	"GET /v1/instance": "getInstance",
	"GET /v1/instance/features": "getInstanceFeatures",
	"GET /v1/instance/metrics": "getInstanceMetrics",
	"GET /api/subgraphs": "listDeployments",
	"POST /api/subgraphs": "deploySubgraph",
	"POST /api/subgraphs/bundle": "bundleSubgraph",
	"GET /api/subgraphs/{name}": "getDeployment",
	"DELETE /api/subgraphs/{name}": "deleteDeployment",
	"POST /api/subgraphs/{name}/reindex": "reindexDeployment",
	"POST /api/subgraphs/{name}/backfill": "backfillDeployment",
	"POST /api/subgraphs/{name}/stop": "stopDeployment",
	"GET /api/subgraphs/{name}/operations": "listDeploymentOperations",
	"GET /api/subgraphs/{name}/operations/{operation_id}":
		"getDeploymentOperation",
	"GET /api/subgraphs/{name}/gaps": "listDeploymentGaps",
	"GET /api/subgraphs/{name}/health": "getDeploymentHealth",
	"GET /api/subgraphs/{name}/errors": "listDeploymentErrors",
	"GET /api/subgraphs/{name}/recent": "listDeploymentRecentRows",
	"GET /api/subgraphs/{name}/violations": "listDeploymentViolations",
	"GET /api/webhooks": "listWebhooks",
	"POST /api/webhooks": "createWebhook",
	"GET /api/webhooks/activity": "getWebhooksActivity",
	"GET /api/webhooks/{id}": "getWebhook",
	"PATCH /api/webhooks/{id}": "updateWebhook",
	"DELETE /api/webhooks/{id}": "deleteWebhook",
	"POST /api/webhooks/{id}/pause": "pauseWebhook",
	"POST /api/webhooks/{id}/resume": "resumeWebhook",
	"POST /api/webhooks/{id}/rotate-secret": "rotateWebhookSecret",
	"POST /api/webhooks/{id}/test": "testWebhook",
	"GET /api/webhooks/{id}/activity": "getWebhookActivity",
	"GET /api/webhooks/{id}/deliveries": "listWebhookDeliveries",
	"GET /api/webhooks/{id}/deliveries/{deliveryId}": "getWebhookDelivery",
	"GET /api/webhooks/{id}/dead": "listDeadWebhookEvents",
	"POST /api/webhooks/{id}/dead/{outbox_id}/requeue": "requeueDeadWebhookEvent",
	"POST /api/webhooks/{id}/replay": "replayWebhook",
	"POST /v1/webhooks/simulate": "simulateWebhook",
	"GET /api/webhooks/replays": "listRecentWebhookReplays",
	"GET /api/webhooks/signing-key": "getWebhookSigningKey",
	"GET /api/webhooks/{id}/replays": "listWebhookReplays",
	"GET /api/webhooks/{id}/replays/{replay_id}": "getWebhookReplay",
	"POST /api/webhooks/{id}/dead/requeue": "requeueDeadWebhookEvents",
	"GET /api/node/contracts/{contract_id}/abi": "getContractAbi",
	"POST /api/archive/quote": "quoteArchiveFetch",
	"POST /api/archive/fetch": "fetchArchivePartitions",
	"POST /api/billing/refill": "refillCredits",
	"POST /api/billing/plan": "startPlanSubscription",
	"GET /api/billing/status": "getBillingStatus",
	"POST /api/public/credits/checkout": "createCreditsCheckout",
	"POST /v1/feedback": "submitFeedback",
	"GET /public/data/sbtc": "getPublicSbtcData",
	"GET /public/data/pox": "getPublicPoxData",
	"GET /public/data/runes": "getPublicRunesData",
	"GET /public/contracts/{contract_id}/print-schema":
		"getPublicContractPrintSchema",
	"POST /mcp": "callHostedMcp",
	"GET /api/oauth/grants": "listConnectedApps",
	"DELETE /api/oauth/grants/{id}": "revokeConnectedApp",
	"GET /api/keys": "listApiKeys",
	"POST /api/keys": "createApiKey",
	"POST /api/keys/docs": "createDocsKey",
	"POST /api/public/trial-key": "createTrialKey",
	"DELETE /api/keys/{id}": "revokeApiKey",
	"POST /api/keys/{id}/rotate": "rotateApiKey",
	"POST /api/keys/claim": "claimDocsKey",
};

const HTTP_METHODS = ["get", "post", "put", "patch", "delete"] as const;

function withOperationIds(
	paths: Record<string, unknown>,
): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [path, item] of Object.entries(paths)) {
		const ops = { ...(item as Record<string, unknown>) };
		for (const method of HTTP_METHODS) {
			const op = ops[method];
			const id = OPERATION_IDS[`${method.toUpperCase()} ${path}`];
			if (op && id) ops[method] = { operationId: id, ...(op as object) };
		}
		out[path] = ops;
	}
	return out;
}

/**
 * Each tag file's resource schemas, by file. `openapi.test.ts` fails if two
 * files define the same name, since the spread below would silently keep one.
 */
export const SCHEMAS_BY_FILE = {
	core: coreSchemas,
	subgraphs: subgraphsSchemas,
	index: indexSchemas,
	protocols: protocolsSchemas,
	streams: streamsSchemas,
	deployments: deploymentsSchemas,
	webhooks: webhooksSchemas,
	node: nodeSchemas,
	proofs: proofsSchemas,
	bitcoin: bitcoinSchemas,
} as const;

const TAG_SCHEMAS = Object.assign({}, ...Object.values(SCHEMAS_BY_FILE));

const SCHEMA_TITLES: Record<string, string> = {
	V1Discovery: "API discovery",
	Contract: "Contract",
	BatchResponse: "Batch response",
	ArchiveVerifyResult: "Archive verification",
	IndexDiscovery: "Index discovery",
	IndexEvent: "Index event",
	FtTransfer: "FT transfer",
	NftTransfer: "NFT transfer",
	ContractCall: "Contract call",
	CanonicalBlock: "Canonical block",
	StateWrite: "State write",
	ContractStateRow: "Contract state row",
	PrincipalContract: "Principal contract",
	Block: "Block",
	Transaction: "Transaction",
	TransactionProof: "Transaction proof",
	MempoolTransaction: "Mempool transaction",
	PrintSchema: "Print schema",
	Pox5Cycle: "PoX-5 reward cycle",
	Pox5CycleSigner: "PoX-5 cycle signer",
	Pox5Event: "PoX-5 event",
	BitcoinTip: "Bitcoin tip",
	BtcReorg: "Bitcoin reorg",
	RuneEntry: "Rune entry",
	RuneEvent: "Rune event",
	RuneBalance: "Rune balance",
	RuneRefSummary: "Rune identity",
	SbtcEvent: "sBTC event",
	SbtcDeposit: "sBTC deposit",
	SbtcDepositDetail: "sBTC deposit detail",
	SbtcWithdrawal: "sBTC withdrawal",
	SbtcWithdrawalLifecycle: "sBTC withdrawal lifecycle",
	SbtcSummary: "sBTC summary",
	StreamsDiscovery: "Streams discovery",
	StreamsEvent: "Streams event",
	StreamsCanonicalBlock: "Streams canonical block",
	StreamsTip: "Streams tip",
	Reorg: "Reorg",
	Tip: "Index tip",
	SubgraphDirectory: "Subgraph directory",
	Subgraph: "Subgraph",
	SubgraphOpenApiDocument: "Subgraph OpenAPI document",
	SubgraphAgentSchema: "Subgraph agent schema",
	SubgraphRowsPage: "Subgraph rows page",
	SubgraphRow: "Subgraph row",
	SubgraphRowCount: "Subgraph row count",
	SubgraphAggregates: "Subgraph aggregates",
	DeployedSubgraph: "Deployed subgraph",
	DeployedSubgraphDetail: "Deployed subgraph detail",
	SubgraphBundle: "Subgraph bundle",
	SubgraphOperationQueued: "Queued operation",
	SubgraphOperation: "Subgraph operation",
	SubgraphGap: "Subgraph gap",
	SubgraphHealth: "Subgraph health",
	SubgraphViolation: "Print validation skip",
	WebhookSummary: "Webhook summary",
	Webhook: "Webhook",
	WebhookWithSecret: "Webhook with its signing secret",
	WebhookTestResult: "Webhook test result",
	WebhookActivity: "Webhook activity",
	WebhookDelivery: "Webhook delivery",
	WebhookDeliveryDetail: "Webhook delivery detail",
	WebhookDeadEvent: "Dead-lettered webhook event",
	WebhookReplayResult: "Webhook replay",
	WebhookSimulation: "Webhook simulation",
	SimulateWebhookRequest: "Simulate webhook request",
	WebhookReplayProgress: "Webhook replay progress",
	WebhookReplayRanges: "Webhook replay ranges",
	RequeueDeadRequest: "Requeue dead events request",
	ContractAbi: "Contract ABI",
	ProofsTip: "Chain tip",
	ProofBurnBlock: "Burn block proof",
	BitcoinHeaders: "Bitcoin headers",
	BitcoinTxProof: "Bitcoin transaction proof",
	MarfProof: "MARF proof",
	BlockStateWrites: "Block state writes",
	BitcoinOutspend: "Bitcoin output spend",
	InstanceCatalog: "Instance catalog",
	InstanceFeatures: "Instance feature manifest",
	InstanceMetrics: "Instance metrics",
};

function withTitles<T extends Record<string, object>>(schemas: T): T {
	return Object.fromEntries(
		Object.entries(schemas).map(([name, schema]) => [
			name,
			SCHEMA_TITLES[name] && !("title" in schema)
				? { title: SCHEMA_TITLES[name], ...schema }
				: schema,
		]),
	) as T;
}

export const OPENAPI_SPEC = {
	openapi: "3.1.0",
	info: {
		title: "Secondlayer Public API",
		version: "1.0.0",
		description: `Public surfaces: Index (decoded chain events — stx/ft/nft transfers, mints, burns, prints, stacking locks), Streams (raw firehose, chain tip, reorg history), Subgraphs (reads over the schemas this instance has deployed; \`{ rows, next_cursor, tip }\` envelope with an \`_id\` keyset cursor, or a composite keyset cursor when \`_sort\` is used), and the workload plane under \`/api\` that deploys and drives them. Cursor format is \`<block_height>:<event_index>\` on Index and classic Streams; the Bitcoin feed (\`chain=bitcoin\`) and the vm clock (\`clock=vm\`) prefix it \`btc:\` and \`vm:\`, and a cursor from another feed is a 400. Opaque on Subgraphs. ${AUTH_DESCRIPTION}`,
	},
	servers: [{ url: "http://127.0.0.1:3800", description: "Local instance" }],
	tags: [
		{
			name: "general",
			description:
				"Discover what this API serves, batch several reads into one request, and fetch this description.",
		},
		{
			name: "index",
			description:
				"Decoded chain events (transfers, mints/burns, prints, stacking locks)",
		},
		{
			name: "streams",
			description: "Raw event firehose, chain tip, and reorg history",
		},
		{
			name: "proofs",
			description:
				"Chain proofs to check Index rows without trusting this API: state witnesses, signed blocks, MARF proofs, burn-block preimages, Bitcoin headers. Free.",
		},
		{
			name: "bitcoin",
			description:
				"Reads answered live from this instance's own Bitcoin node: whether an output is spent, and by what.",
		},
		{
			name: "subgraphs",
			description:
				"Reads over deployed subgraphs — rows, counts, aggregates, generated schema and docs",
		},
		{
			name: "archive",
			description:
				"Compare this instance against a signed archive. Read-only; nothing is uploaded but the manifest URL. Identity digests only.",
		},
		{
			name: "deployments",
			description:
				"Deploy, reindex, backfill, stop, and delete subgraphs on this instance (write plane, `/api`)",
		},
		{
			name: "webhooks",
			description:
				"Webhooks: register a URL, we match, sign, retry and POST (write plane, `/api`)",
		},
		{
			name: "node",
			description: "Proxy to the Stacks node this instance follows",
		},
	],
	components: {
		securitySchemes: {
			bearerAuth: {
				type: "http",
				scheme: "bearer",
				bearerFormat: "hex",
				description:
					"The instance token from `secondlayer init`: 32 random bytes, hex-encoded, read from `INSTANCE_TOKEN`. Optional on `/v1` reads served over a loopback bind, required on every request once the instance is reachable past loopback, and required on every `/api` write whenever a token is set. Hosted `api.secondlayer.tools` uses an account key; see https://www.secondlayer.tools/docs/authentication.",
			},
		},
		schemas: withTitles({
			Tip: {
				type: "object",
				description:
					"The chain tip an Index read was served against (`IndexTip`, `src/index/tip.ts`).",
				properties: {
					block_height: {
						type: "integer",
						description:
							"Highest block the decoders have reached. Index rows stop here.",
					},
					finalized_height: {
						type: "integer",
						description:
							"Highest block past the finality boundary. Rows at or below it won't be reorged away.",
					},
					lag_seconds: {
						type: "integer",
						description: "Seconds since that block was produced.",
					},
					source_block_height: {
						type: "integer",
						description:
							"Highest block ingested from the node. Runs ahead of `block_height` while decoders catch up.",
					},
					registry_classified_through: {
						type: ["integer", "null"],
						description:
							"Highest block whose contract deploys are all classified by the contract registry. Trait-scoped subgraphs wait here. `null` when unknown.",
					},
				},
				example: {
					block_height: 9048690,
					finalized_height: 9048457,
					lag_seconds: 4,
					source_block_height: 9048692,
				},
			},
			Reorg: {
				type: "object",
				description:
					"A fork the indexer rolled back. Rows inside `orphaned_range` were replaced; undo anything you committed from them.",
				properties: {
					id: { type: "string", description: "Reorg id." },
					detected_at: {
						type: "string",
						format: "date-time",
						description: "When the indexer saw the fork.",
					},
					fork_point_height: {
						type: "integer",
						description:
							"First block height the new fork replaced. Undo rows at or above it.",
					},
					old_index_block_hash: {
						type: ["string", "null"],
						description: "Index block hash of the abandoned tip.",
					},
					old_block_hash: {
						type: ["string", "null"],
						description: "Header block hash of the abandoned tip.",
					},
					new_index_block_hash: {
						type: ["string", "null"],
						description: "Index block hash of the winning tip.",
					},
					orphaned_range: {
						type: "object",
						description:
							"First and last cursor of the rows that were replaced.",
						properties: {
							from: { type: "string", example: "7959998:0" },
							to: { type: "string", example: "7960000:41" },
						},
					},
					new_canonical_tip: {
						type: "string",
						description: "Cursor of the new canonical tip.",
						example: "7960000:42",
					},
				},
				example: {
					id: "3f16c2c5-9551-4ae9-adb0-923668e5c65e",
					detected_at: "2026-09-15T15:39:38.129Z",
					fork_point_height: 8996511,
					old_index_block_hash:
						"0x45ba0195071488eda13afa66d8ce8612558a739f781be5a032d96332797c4174",
					new_index_block_hash:
						"0xa686ff58e7c5ccb26c850a7eaffa7e7274fcbc081c706344eb6f1e1446023df0",
					orphaned_range: { from: "8996511:0", to: "8996512:2701" },
					new_canonical_tip: "8996511:0",
				},
			},
			...TAG_SCHEMAS,
			InstanceFeatures: {
				type: "object",
				description: "The instance mode and the modules this instance runs.",
				properties: {
					mode: {
						type: "string",
						enum: ["oss", "platform"],
						description:
							"The instance mode from `INSTANCE_MODE`. Unknown values resolve to `oss`.",
					},
					features: {
						type: "object",
						description:
							"Module flags. `protocolDatasets` says which protocol decoders are on; `signup`, `pricing` and `publicDirectory` are always false here.",
					},
				},
				example: {
					mode: "oss",
					features: {
						rawRest: true,
						rawSse: true,
						index: true,
						subgraphs: true,
						webhooks: true,
						contractDiscovery: true,
						verification: true,
						protocolDatasets: { sbtc: true, pox: true, bns: false },
						signup: false,
						pricing: false,
						publicDirectory: false,
						unsignedWebhooks: false,
					},
				},
			},
			InstanceCatalog: {
				type: "object",
				description: "What this instance is and holds.",
				properties: {
					mode: {
						type: "string",
						enum: ["oss", "platform"],
						description:
							"The instance mode from `INSTANCE_MODE`. Unknown values resolve to `oss`.",
					},
					network: {
						type: "string",
						description: "`mainnet`, `testnet` or `devnet`.",
					},
					instance_id: {
						type: ["string", "null"],
						description: "This instance's id, or `null` before first boot.",
					},
					features: {
						type: "object",
						description: "Same manifest as `/v1/instance/features`.",
					},
					scope: {
						type: ["object", "null"],
						description:
							"The history this instance claims: `start_height`, optional `target_height`, and how it was acquired (`bootstrap.source` is `archive`, `genesis` or `import`, with the archive manifest digest when restored). `null` on an instance older than the scope table.",
					},
					subgraphs: {
						type: "array",
						description:
							"Deployed subgraphs: `name`, `status`, `start_block`, `last_processed_block`.",
						items: { type: "object" },
					},
					webhooks: {
						type: "array",
						description: "Webhooks: `name`, `status`, `kind` (`chain`).",
						items: {
							type: "object",
							properties: {
								name: { type: "string" },
								status: { type: "string", enum: [...WEBHOOK_STATUSES] },
								kind: { type: "string", enum: ["chain"] },
							},
						},
					},
					console: {
						type: "object",
						description:
							"Console flags. Always false on a self-hosted instance.",
					},
				},
				example: {
					mode: "oss",
					network: "mainnet",
					instance_id: "0b6f1c9e-4a52-4f0e-9d8a-2c1e7b3d5a90",
					features: { index: true, subgraphs: true, webhooks: true },
					scope: {
						network: "mainnet",
						start_height: 8650000,
						target_height: null,
						bootstrap: {
							source: "archive",
							manifest_digest:
								"d1db4af398e9a0418095a48beef1c6c595070df3398f92ef16ef0fdb10daed1b",
							genesis_hash: null,
						},
					},
					subgraphs: [
						{
							name: "fastpool-signers",
							status: "active",
							start_block: 8665568,
							last_processed_block: 9048707,
						},
					],
					webhooks: [{ name: "pox5-stakes", status: "active", kind: "chain" }],
					console: { signup: false, pricing: false, publicDirectory: false },
				},
			},
			InstanceMetrics: {
				type: "object",
				description: "Operational vitals.",
				properties: {
					uptime_s: {
						type: "integer",
						description: "Seconds since the API process started.",
					},
					db_size_bytes: {
						type: ["integer", "null"],
						description:
							"Postgres database size, or `null` if it can't be read.",
					},
					deliveries_24h: {
						type: ["object", "null"],
						description:
							"Webhook deliveries in the last 24 hours: `total`, `failed` (no status or 400+), and `dlq` (events currently dead-lettered).",
					},
					rows_series: {
						type: "array",
						description:
							"Rows processed across all subgraphs, per hour over the last 24 hours: `{ t, rows }`.",
						items: { type: "object" },
					},
				},
				example: {
					uptime_s: 86400,
					db_size_bytes: 61203865600,
					deliveries_24h: { total: 460, failed: 2, dlq: 0 },
					rows_series: [{ t: "2026-09-23 13:00:00+00", rows: 3202 }],
				},
			},
			Error: {
				type: "object",
				properties: {
					error: {
						type: "string",
						description: "What went wrong, for a person.",
					},
					code: {
						type: "string",
						description: "Stable machine-readable code to branch on.",
						example: "VALIDATION_ERROR",
					},
					request_id: {
						type: "string",
						description:
							"Id of this request, also sent as the X-Request-Id header. Quote it when reporting a problem.",
						example: "req_3f9a1c0b7d2e4a6f8b1c2d3e",
					},
					details: {
						type: "object",
						description:
							"Structured hints for some codes (the field that failed validation, the env var to set). Shape varies by code.",
						additionalProperties: true,
					},
					feedback: {
						type: "object",
						description:
							"Where to report a missing capability or a wrong answer. Hosted: POST /v1/feedback with the request_id. Self-hosted: the GitHub issue tracker.",
						properties: {
							url: {
								type: "string",
								description:
									"Report destination: a path on this API or an absolute URL.",
							},
						},
					},
				},
			},
		}),
		parameters: {
			Limit: {
				name: "limit",
				in: "query",
				schema: { type: "integer", minimum: 1, maximum: 1000 },
				description: "Page size; capped at 1000.",
			},
		},
	},
	paths: {
		...corePaths,
		...subgraphsPaths,
		...indexPaths,
		...protocolsPaths,
		...streamsPaths,
		...proofsPaths,
		...bitcoinPaths,
		...deploymentsPaths,
		...webhooksPaths,
		...nodePaths,
	},
};

/**
 * The document above describes a self-hosted instance, which is the product
 * every operator runs. The metered archive deployment is the specialization,
 * so it is derived here rather than the other way round:
 *
 *  - the workload plane, subgraph reads included, is not mounted there (it
 *    404s — `route-manifest.ts`), so those paths are dropped;
 *  - Index and Streams are keyed (discovery GET `/v1/index` and
 *    `/v1/streams` stay open), so their bearer becomes required rather than
 *    optional;
 *  - the credential there is a minted account key, not an instance token.
 */
function platformSpec(): typeof OPENAPI_SPEC {
	const KEYED_PREFIXES = [
		"/v1/streams",
		"/v1/index",
		"/v1/bitcoin",
		"/v1/webhooks",
	];
	const paths: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(OPENAPI_SPEC.paths)) {
		if (isWorkloadPath(key)) continue;
		const keyed =
			key !== "/v1/index" &&
			key !== "/v1/streams" &&
			KEYED_PREFIXES.some((p) => key === p || key.startsWith(`${p}/`));
		paths[key] = keyed ? keyedOperations(value) : value;
	}
	Object.assign(
		paths,
		platformMeterPaths(),
		platformPublicDataPaths(),
		platformFeedbackPaths(),
		platformConnectedAppsPaths(),
		platformKeysPaths(),
	);
	return {
		...OPENAPI_SPEC,
		info: {
			...OPENAPI_SPEC.info,
			description:
				"Hosted Secondlayer API. Index, Streams and Bitcoin are served here with an account API key (`sk-sl_*`) as `Authorization: Bearer`. Proofs are free and unkeyed. Discovery `GET /v1/index` and `/v1/streams` stay open. Hosted Subgraphs and Webhooks are routed by the gateway to each account's private tenant stack.",
		},
		servers: [{ url: issuerOrigin(), description: "Hosted" }],
		tags: [
			...OPENAPI_SPEC.tags.filter(
				(tag) =>
					(!WORKLOAD_TAGS.includes(
						tag.name as (typeof WORKLOAD_TAGS)[number],
					) ||
						usedTags(paths).has(tag.name)) &&
					tag.name !== "archive",
			),
			{
				name: "archive",
				description:
					"Signed canonical archive fetch. Free and keyless for blocks, transactions and events; state writes need the Contract state plan.",
			},
			{
				name: "credits",
				description: "Prepaid archive credits.",
			},
			{
				name: "public",
				description:
					"Keyless aggregates behind the public data pages. No key, cached for a minute.",
			},
			{
				name: "feedback",
				description: "Problem reports from API callers.",
			},
			{
				name: "mcp",
				description:
					"The hosted MCP endpoint and the apps signed in to it with OAuth.",
			},
			{
				name: "keys",
				description:
					"Account keys: list, create, revoke, rotate, and claim a signed-out docs key.",
			},
		],
		components: {
			...OPENAPI_SPEC.components,
			securitySchemes: {
				bearerAuth: {
					type: "http",
					scheme: "bearer",
					bearerFormat: "sk-sl_*",
					description:
						"Account API key minted by the archive. Required on Index, Streams, Bitcoin and Proofs.",
				},
			},
		},
		paths,
	} as typeof OPENAPI_SPEC;
}

function platformPublicDataPaths(): Record<string, unknown> {
	const read = (
		summary: string,
		description: string,
		ok200: string,
		example: Record<string, unknown>,
	) => ({
		get: {
			tags: ["public"],
			summary,
			"x-nav-title": summary,
			description,
			security: [],
			responses: {
				"200": json200({ type: "object", example }, ok200),
				"503": jsonError("The aggregate could not be read; try again"),
			},
		},
	});
	return {
		"/public/data/sbtc": read(
			"sBTC supply and peg flow",
			"No key. The sBTC scoreboard (supply, deposits, withdrawals) with the Stacks block it is as of. Read at most once a minute.",
			"The scoreboard and the tip it is as of.",
			{
				as_of_block: 9048928,
				supply_sats: "500000000000",
				deposits_24h: 12,
				withdrawals_24h: 4,
			},
		),
		"/public/data/pox": read(
			"PoX-5 cycle and signers",
			"No key. The current and next PoX-5 cycle totals and the current cycle's signers, largest delegation first, with the Stacks block they are as of. Read at most once a minute.",
			"Current cycle, next cycle, signers and the tip.",
			{
				as_of_block: 9048928,
				current_cycle: {
					reward_cycle: 108,
					total_stacked_ustx: "412000000000000",
				},
				signers: [],
			},
		),
		"/public/data/runes": read(
			"Most-minted runes",
			"No key. The ten most-minted runes (id, name, symbol, mints, supply) with the Bitcoin block they are as of. Read at most once a minute.",
			"The ten most-minted runes and the Bitcoin tip.",
			{
				as_of_block: 968925,
				runes: [
					{
						rune_id: "840000:3",
						spaced_name: "DOG•GO•TO•THE•MOON",
						symbol: "🐕",
						mints: "0",
						supply: "10000000000000000",
					},
				],
			},
		),
		"/public/contracts/{contract_id}/print-schema": {
			get: {
				tags: ["public"],
				summary: "Print payload schemas for a contract",
				"x-nav-title": "Public print schemas",
				description:
					"No key. Infers the shape of a contract's `print` payloads from its canonical print events, grouped by the tuple's `topic` field. Rate-limited per IP (60 requests/minute). Held in memory for 5 minutes per contract; an empty result isn't cached.",
				security: [],
				parameters: [
					{
						...pp(
							"contract_id",
							"Contract principal, `<address>.<name>`. Anything that does not look like one is refused.",
						),
						schema: {
							type: "string",
							example:
								"SP2BM6AQSMQ04CX8KDE62QBFVZTDZ2ZX80GZJSBZ4.zc-claim-helper-v2",
						},
					},
				],
				responses: {
					"200": json200(
						{ $ref: "#/components/schemas/PrintSchema" },
						"Inferred print schemas",
					),
					"400": jsonError(
						"`contract_id` is not a contract principal, or a query parameter was sent (`VALIDATION_ERROR`)",
					),
					"429": jsonError(ERROR_429),
				},
			},
		},
	};
}

/** Metered archive + credits routes. Mounted only in platformSpec so the OSS
 *  document never advertises endpoints a self-hosted instance 404s. */
function platformFeedbackPaths(): Record<string, unknown> {
	return {
		"/v1/feedback": {
			post: {
				tags: ["feedback"],
				summary: "Report a problem",
				"x-nav-title": "Report a problem",
				description:
					"File a problem report: one line on what you were trying to do. When a call failed, add the `request_id` from its error body and the server attaches its own record of that call (kept 24 hours). `expected` takes any JSON value, a sentence or a shape. `evidence` takes only the listed keys; any other key, or top-level field, is a 400. Optional `Idempotency-Key` header: a repeat returns the first report's id with status `duplicate`.",
				security: WRITE_SECURITY,
				parameters: [
					{
						name: "Idempotency-Key",
						in: "header",
						required: false,
						description:
							'Optional deduplication key. A repeat with the same key returns the original report id with `status: "duplicate"`.',
						schema: { type: "string", maxLength: 128 },
					},
				],
				requestBody: jsonBody({
					type: "object",
					required: ["intent"],
					additionalProperties: false,
					properties: {
						intent: {
							type: "string",
							maxLength: 2000,
							description: "One-line summary of what you were trying to do.",
						},
						request_id: {
							type: "string",
							pattern: "^[A-Za-z0-9._-]{8,64}$",
							description:
								"The `request_id` from a failed API response from the last 24 hours.",
						},
						kind_hint: {
							type: "string",
							enum: [...FEEDBACK_KINDS],
							description: "Optional category for the report.",
						},
						expected: {
							description: "Any JSON value: a sentence or a shape.",
						},
						evidence: {
							type: "object",
							additionalProperties: false,
							description:
								"Optional identifiers pointing to the affected chain or subgraph entity.",
							properties: {
								tx_id: { type: "string", maxLength: 128 },
								block_height: { type: "integer", minimum: 0 },
								contract_id: { type: "string", maxLength: 160 },
								event_type: { type: "string", maxLength: 64 },
								subgraph: { type: "string", maxLength: 64 },
								table: { type: "string", maxLength: 64 },
							},
						},
					},
					example: {
						intent: "Fetch FT transfers for sBTC at height 9048876",
						request_id: "req_3f9a1c0b7d2e4a6f8b1c2d3e",
					},
				}),
				responses: {
					"202": json200(
						{
							type: "object",
							properties: {
								id: {
									type: "string",
									format: "uuid",
									description: "Stored report id.",
								},
								status: {
									type: "string",
									enum: ["accepted", "duplicate"],
									description:
										"`accepted` for a new report, or `duplicate` when `Idempotency-Key` matched an earlier submission.",
								},
								request_matched: {
									type: "boolean",
									description:
										"True when request_id matched one of your failed requests from the last 24h.",
								},
							},
							required: ["id", "status", "request_matched"],
							example: {
								id: "4c8e2b1a-7d3f-4e9a-b2c1-5a6f8d9e0c1b",
								status: "accepted",
								request_matched: true,
							},
						},
						"Report stored.",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"429": jsonError(ERROR_429),
				},
			},
		},
	};
}

const SESSION_ONLY =
	"A signed-in browser session only (`ss-sl_*`). An API key or an app's own OAuth token gets 403, so no key and no app can list or revoke apps.";

const CONNECTED_APP = {
	type: "object",
	required: ["id", "clientName", "createdAt", "lastUsedAt"],
	properties: {
		id: { type: "string", format: "uuid", description: "The grant id." },
		clientName: {
			type: "string",
			description:
				"The name the app registered itself with. Its own claim, unverified.",
		},
		createdAt: {
			type: "string",
			format: "date-time",
			description: "When the account allowed it.",
		},
		lastUsedAt: {
			type: ["string", "null"],
			format: "date-time",
			description: "Its last token use, to the minute.",
		},
	},
	example: {
		id: "6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
		clientName: "Claude Code",
		createdAt: "2026-10-18T12:00:00.000Z",
		lastUsedAt: "2026-10-18T12:05:00.000Z",
	},
};

function platformConnectedAppsPaths(): Record<string, unknown> {
	return {
		"/mcp": {
			post: {
				tags: ["mcp"],
				summary: "Hosted MCP endpoint",
				"x-nav-title": "Hosted MCP",
				description:
					"Model Context Protocol over Streamable HTTP, stateless: send one JSON-RPC message per POST and read a JSON reply, with no session header. The bearer is an OAuth access token from the browser sign-in (`oat-sl_*`) or an account key (`sk-sl_*`). Without one, the 401 carries `WWW-Authenticate` naming `/.well-known/oauth-protected-resource/mcp`, which MCP clients use to start the sign-in. Tool calls read Index, Streams and proofs, plus the account's identity and credits, and are metered like any read. Body up to 1 MB.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					required: ["jsonrpc", "method"],
					properties: {
						jsonrpc: {
							type: "string",
							enum: ["2.0"],
							description: "Always 2.0.",
						},
						id: {
							type: ["string", "integer"],
							description: "Echoed in the reply; omit for a notification.",
						},
						method: {
							type: "string",
							description:
								"An MCP method, such as `initialize`, `tools/list` or `tools/call`.",
						},
						params: { type: "object", description: "The method's parameters." },
					},
					example: { jsonrpc: "2.0", id: 1, method: "tools/list" },
				}),
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								jsonrpc: { type: "string", description: "Always 2.0." },
								id: {
									type: ["string", "integer"],
									description: "The request's id.",
								},
								result: { type: "object", description: "The method's result." },
								error: {
									type: "object",
									description: "A JSON-RPC error, instead of a result.",
								},
							},
							example: { jsonrpc: "2.0", id: 1, result: { tools: [] } },
						},
						"The JSON-RPC reply.",
					),
					"202": { description: "A notification was accepted; no body." },
					"401": jsonError("No credential, or one that is unknown or expired"),
					"405": jsonError("Only POST: there is no stream or session"),
					"413": jsonError("Body over 1 MB"),
				},
			},
		},
		"/api/oauth/grants": {
			get: {
				tags: ["mcp"],
				summary: "List connected apps",
				"x-nav-title": "Connected apps",
				description: `Apps the account allowed to use the hosted MCP. ${SESSION_ONLY}`,
				security: WRITE_SECURITY,
				responses: {
					"200": json200(
						{
							type: "object",
							required: ["grants"],
							properties: {
								grants: {
									type: "array",
									items: CONNECTED_APP,
									description: "Active OAuth grants for this account.",
								},
							},
							example: { grants: [CONNECTED_APP.example] },
						},
						"The account's live grants, newest first.",
					),
					"401": jsonError("No session"),
					"403": jsonError("Not a browser session"),
				},
			},
		},
		"/api/oauth/grants/{id}": {
			delete: {
				tags: ["mcp"],
				summary: "Revoke a connected app",
				"x-nav-title": "Revoke an app",
				description: `Ends the grant: its access tokens stop working at once and its refresh token is refused. ${SESSION_ONLY}`,
				security: WRITE_SECURITY,
				parameters: [
					{
						name: "id",
						in: "path",
						required: true,
						description: "The grant id from the list.",
						schema: { type: "string", format: "uuid" },
					},
				],
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								revoked: {
									type: "string",
									format: "uuid",
									description: "The grant that was revoked.",
								},
							},
							example: { revoked: "6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b" },
						},
						"Revoked.",
					),
					"401": jsonError("No session"),
					"403": jsonError("Not a browser session"),
					"404": jsonError("No such app on this account"),
				},
			},
		},
	};
}

function platformKeysPaths(): Record<string, unknown> {
	const KEY_ID_EXAMPLE = "3b1f8c52-6d0e-4a7b-9c14-2e5a7d8f9b01";
	const NEW_KEY_ID_EXAMPLE = "9a2e4d71-5c3b-4f68-8e0d-1b7c6a5f4e32";
	const idParam = {
		name: "id",
		in: "path",
		required: true,
		description: "The key's id, from the list.",
		schema: { type: "string", format: "uuid" },
	};
	const SCOPE_PROPERTIES = {
		scopes: {
			type: "array",
			items: { type: "string", enum: ["read", "write", "keys"] },
			description:
				"What the key may do: `read` (Index, Streams, Bitcoin, subgraph reads, billing status), `write` (deploy and change subgraphs and webhooks) and `keys` (create, rotate and revoke keys).",
		},
		monthlyCapCents: {
			type: ["integer", "null"],
			description:
				"Most the key may spend in a UTC month, in cents. Past it, its metered reads get 402 `key_spend_cap_reached`; other keys keep working. `null`: no key cap.",
		},
		allowedSubgraph: {
			type: ["string", "null"],
			description:
				"When set, pins a `read-only` key to `GET`/`HEAD` requests on `/v1/subgraphs/{allowedSubgraph}/*`. Every other surface returns 403.",
		},
	};
	const KEY_ROW = {
		type: "object",
		properties: {
			id: { type: "string", format: "uuid", description: "The key's id." },
			prefix: {
				type: "string",
				description: "The first characters of the key, to recognize it.",
			},
			name: { type: ["string", "null"], description: "The key's name." },
			status: {
				type: "string",
				enum: ["active", "revoked"],
				description: "`revoked` keys get 401 `KEY_REVOKED`.",
			},
			product: {
				type: "string",
				description: "`account` for a key you made; `docs` for a docs key.",
			},
			tier: {
				type: ["string", "null"],
				description: "The key's metering tier.",
			},
			createdAt: {
				type: "string",
				format: "date-time",
				description: "When the key was made.",
			},
			lastUsedAt: {
				type: ["string", "null"],
				format: "date-time",
				description: "Its last use, or null if never used.",
			},
			expiresAt: {
				type: ["string", "null"],
				format: "date-time",
				description: "When it stops working. Only docs keys expire.",
			},
			...SCOPE_PROPERTIES,
			rowsDaily: {
				type: "array",
				items: { type: "integer" },
				description: "Rows delivered per day over the last 30 days.",
			},
			rows30d: {
				type: "integer",
				description: "Rows delivered over the last 30 days.",
			},
		},
		example: {
			id: KEY_ID_EXAMPLE,
			prefix: "sk-sl_a1b2c3d4",
			name: "Production",
			status: "active",
			product: "account",
			tier: "free",
			createdAt: "2026-10-18T12:00:00.000Z",
			lastUsedAt: "2026-11-02T09:30:00.000Z",
			expiresAt: null,
			scopes: ["read", "write", "keys"],
			monthlyCapCents: null,
			allowedSubgraph: null,
			rowsDaily: new Array<number>(30).fill(0),
			rows30d: 0,
		},
	};
	const MINTED_PROPERTIES = {
		key: {
			type: "string",
			description: "The full key. Returned once; store it now.",
		},
		prefix: {
			type: "string",
			description: "The first characters of the key, to recognize it.",
		},
		id: { type: "string", format: "uuid", description: "The new key's id." },
		product: { type: "string", description: "Always `account`." },
		tier: { type: ["string", "null"], description: "The key's metering tier." },
		...SCOPE_PROPERTIES,
		createdAt: {
			type: "string",
			format: "date-time",
			description: "When the key was made.",
		},
	};
	const MINTED_EXAMPLE = {
		key: "sk-sl_a1b2c3d4e5f60718293a4b5c6d7e8f90",
		prefix: "sk-sl_a1b2c3d4",
		id: NEW_KEY_ID_EXAMPLE,
		product: "account",
		tier: "free",
		scopes: ["read"],
		monthlyCapCents: 2500,
		allowedSubgraph: null,
		createdAt: "2026-11-02T12:00:00.000Z",
	};
	return {
		"/api/keys": {
			get: {
				tags: ["keys"],
				summary: "List keys",
				"x-nav-title": "List keys",
				description:
					"Every key on the account, newest first, with rows delivered over the last 30 days. Revoked keys stay listed. An expired docs key is left out.",
				security: WRITE_SECURITY,
				responses: {
					"200": json200(
						{
							type: "object",
							required: ["keys"],
							properties: {
								keys: {
									type: "array",
									items: KEY_ROW,
									description: "The account's keys, newest first.",
								},
							},
							example: { keys: [KEY_ROW.example] },
						},
						"The account's keys",
					),
					"401": jsonError(ERROR_401),
				},
			},
			post: {
				tags: ["keys"],
				summary: "Create a key",
				"x-nav-title": "Create a key",
				description:
					"Makes an account key. The full key is in the response once. Only a signed-in session or an admin key without a spend cap can call it. An account holds at most 50 active keys, and new keys (create and rotate) share one rate limit. Give an agent a `read-only` or `builder` key with a `monthlyCapCents` so it can neither manage keys nor spend past its budget.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					properties: {
						name: {
							type: "string",
							maxLength: 255,
							description: "A name for the key. Optional.",
						},
						scope: {
							type: "string",
							enum: ["read-only", "builder", "admin"],
							default: "admin",
							description:
								"`read-only`: reads only. `builder`: reads, and deploys and changes subgraphs and webhooks. `admin`: everything, including keys.",
						},
						monthlyCapCents: {
							type: ["integer", "null"],
							minimum: 1,
							description:
								"Most the key may spend in a UTC month, in cents. Omit or `null` for no key cap. The account's own spend cap still applies.",
						},
						allowedSubgraph: {
							type: ["string", "null"],
							pattern: "^[a-z0-9][a-z0-9_-]{0,53}$",
							description:
								'Pin a `read-only` key to `GET`/`HEAD` requests on `/v1/subgraphs/{allowedSubgraph}/*`. Requires `scope: "read-only"`.',
						},
					},
					example: { name: "Agent", scope: "read-only", monthlyCapCents: 2500 },
				}),
				responses: {
					"201": json200(
						{
							type: "object",
							properties: {
								...MINTED_PROPERTIES,
							},
							example: MINTED_EXAMPLE,
						},
						"Created. The body carries the full key, once",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"403": jsonError(
						"Not an admin credential, a capped key, or 50 active keys",
					),
					"429": jsonError("Too many new keys; retry after `Retry-After`"),
				},
			},
		},
		"/api/keys/claim": {
			post: {
				tags: ["keys"],
				summary: "Claim a signed-out docs key",
				"x-nav-title": "Claim a docs key",
				description:
					"A signed-in session only: an API key gets 403. Revokes a docs key made while signed out and returns a `read-only` account key in its place, once. Its rows read so far come back as `claimedFrom.rowsRead`.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					required: ["ghostKey"],
					properties: {
						ghostKey: {
							type: "string",
							description: "The signed-out docs key (`sk-sl_*`).",
						},
					},
					example: { ghostKey: "sk-sl_9f8e7d6c5b4a39281706f5e4d3c2b1a0" },
				}),
				responses: {
					"201": json200(
						{
							type: "object",
							properties: {
								...MINTED_PROPERTIES,
								name: { type: "string", description: "`Claimed docs key`." },
								claimedFrom: {
									type: "object",
									description: "The docs key this one replaces.",
									properties: {
										prefix: {
											type: "string",
											description: "The docs key's prefix.",
										},
										rowsRead: {
											type: "integer",
											description: "Rows the docs key read.",
										},
									},
								},
							},
							example: {
								...MINTED_EXAMPLE,
								scopes: ["read"],
								monthlyCapCents: null,
								name: "Claimed docs key",
								claimedFrom: { prefix: "sk-sl_9f8e7d6c", rowsRead: 1200 },
							},
						},
						"Created. The body carries the full key, once",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"403": jsonError(
						"Not a session, or not a docs key made while signed out",
					),
					"404": jsonError("Unknown docs key"),
					"409": jsonError("Already claimed or revoked"),
					"429": jsonError("Too many new keys; retry after `Retry-After`"),
				},
			},
		},
		"/api/keys/docs": {
			post: {
				tags: ["keys"],
				summary: "Create a docs key",
				"x-nav-title": "Create a docs key",
				description:
					"A dashboard session only: an API key gets 403. The key is read-only (Streams and Index) and expires in 24 hours. Making a new one revokes the previous docs key.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					properties: {},
					example: {},
				}),
				responses: {
					"201": json200(
						{
							type: "object",
							properties: {
								key: {
									type: "string",
									description: "The full key. Returned once.",
								},
								prefix: {
									type: "string",
									description: "The first characters of the key.",
								},
								expiresAt: {
									type: "string",
									format: "date-time",
									description: "When the key stops working.",
								},
							},
							example: {
								key: MINTED_EXAMPLE.key,
								prefix: MINTED_EXAMPLE.prefix,
								expiresAt: "2026-11-03T12:00:00.000Z",
							},
						},
						"Created. The body carries the full key, once",
					),
					"401": jsonError(ERROR_401),
					"403": jsonError("Not a browser session"),
					"429": jsonError("Docs key limit reached for today"),
				},
			},
		},
		"/api/public/trial-key": {
			post: {
				tags: ["keys"],
				summary: "Create a trial key",
				"x-nav-title": "Create a trial key",
				description:
					"No account and no bearer. Returns a read-only key (Streams and Index) that expires in 24 hours and reads at most 100,000 rows. One key per IP a day, shared with the docs key.",
				security: [],
				requestBody: jsonBody({
					type: "object",
					properties: {},
					example: {},
				}),
				responses: {
					"201": json200(
						{
							type: "object",
							properties: {
								key: {
									type: "string",
									description: "The full key. Returned once.",
								},
								prefix: {
									type: "string",
									description: "The first characters of the key.",
								},
								expiresAt: {
									type: "string",
									format: "date-time",
									description: "When the key stops working.",
								},
							},
							example: {
								key: MINTED_EXAMPLE.key,
								prefix: MINTED_EXAMPLE.prefix,
								expiresAt: "2026-11-03T12:00:00.000Z",
							},
						},
						"Created. The body carries the full key, once",
					),
					"429": jsonError(
						"One key a day without an account; retry after `Retry-After`",
					),
				},
			},
		},
		"/api/keys/{id}": {
			delete: {
				tags: ["keys"],
				summary: "Revoke a key",
				"x-nav-title": "Revoke a key",
				description:
					"Stops the key at once: its secret gets 401 `KEY_REVOKED`. To replace a key without a gap, rotate it instead.",
				security: WRITE_SECURITY,
				parameters: [idParam],
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								revoked: {
									type: "boolean",
									description: "Always true.",
								},
								id: {
									type: "string",
									format: "uuid",
									description: "The key that was revoked.",
								},
							},
							example: { revoked: true, id: KEY_ID_EXAMPLE },
						},
						"Revoked",
					),
					"401": jsonError(ERROR_401),
					"403": jsonError("The key belongs to a different account"),
					"404": jsonError("No such key"),
				},
			},
		},
		"/api/keys/{id}/rotate": {
			post: {
				tags: ["keys"],
				summary: "Rotate a key",
				"x-nav-title": "Rotate a key",
				description:
					"Replaces the key's secret and keeps its name, product and tier, in one transaction. The old secret stops at once and gets 401 `KEY_REVOKED`; there is no grace period. The new key is returned once. Send `Content-Type: application/json` and no body. New keys share one rate limit with create.",
				security: WRITE_SECURITY,
				parameters: [idParam],
				responses: {
					"201": json200(
						{
							type: "object",
							properties: {
								...MINTED_PROPERTIES,
								name: {
									type: ["string", "null"],
									description: "The name, carried over from the old key.",
								},
								rotatedFrom: {
									type: "string",
									format: "uuid",
									description: "The id of the key this one replaced.",
								},
							},
							example: {
								...MINTED_EXAMPLE,
								name: "Production",
								rotatedFrom: KEY_ID_EXAMPLE,
							},
						},
						"Rotated. The body carries the new key, once",
					),
					"401": jsonError(ERROR_401),
					"403": jsonError(
						"Not an account credential, or the key belongs to a different account",
					),
					"404": jsonError("No such key"),
					"409": jsonError(
						"The key is already revoked, or is not an account key",
					),
					"429": jsonError("Too many new keys; retry after `Retry-After`"),
				},
			},
		},
	};
}

function platformMeterPaths(): Record<string, unknown> {
	const archiveBody = jsonBody({
		type: "object",
		required: ["paths", "flow"],
		properties: {
			paths: {
				type: "array",
				items: { type: "string" },
				description:
					"Manifest partition paths. Dataset is derived from each path; do not send a dataset field.",
			},
			flow: {
				type: "string",
				enum: ["bootstrap", "repair"],
				description:
					"Whether the fetch is an initial `bootstrap` or a targeted `repair`.",
			},
		},
		example: {
			paths: ["blocks/0-99999-0123456789abcdef.parquet"],
			flow: "bootstrap",
		},
	});
	return {
		"/api/archive/quote": {
			post: {
				tags: ["archive"],
				summary: "Quote an archive fetch",
				"x-nav-title": "Quote a fetch",
				description:
					"Compatibility route for CLI 24.4 and earlier. Archive data is free, so every price is 0 and `sufficient` is true. Paths that name `state_writes` need the Contract state plan.",
				security: READ_SECURITY,
				requestBody: archiveBody,
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								partitions: {
									type: "integer",
									description: "Number of requested partitions.",
								},
								bundles: {
									type: "number",
									description: "Equivalent bundle count.",
								},
								usd_micros: { type: "integer", description: "Always 0." },
								usd: { type: "string", description: "Always `0.00`." },
								free_allowance_applied_micros: {
									type: "integer",
									description: "Always 0.",
								},
								allowance_remaining_bundles: {
									type: "integer",
									description: "Always 0.",
								},
								balance_usd_micros: {
									type: "integer",
									description: "Always 0.",
								},
								sufficient: {
									type: "boolean",
									description: "Always true.",
								},
							},
							example: {
								partitions: 1,
								bundles: 0.25,
								usd_micros: 0,
								usd: "0.00",
								free_allowance_applied_micros: 0,
								allowance_remaining_bundles: 0,
								balance_usd_micros: 0,
								sufficient: true,
							},
						},
						"Zero-price quote for the requested partitions",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"402": jsonError("State writes need the Contract state plan"),
					"503": jsonError("Archive gate is not configured"),
				},
			},
		},
		"/api/archive/fetch": {
			post: {
				tags: ["archive"],
				summary: "Presign archive partitions",
				"x-nav-title": "Fetch partitions",
				description:
					"Returns presigned GET URLs. Blocks, transactions and events need no key and cost nothing, limited per IP. Partitions of `state_writes` need an account key on the Contract state plan, else the request answers 402 `contract_state_plan_required`. Max 64 paths per call; the SDK pages internally.",
				security: READ_SECURITY,
				requestBody: archiveBody,
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								urls: {
									type: "array",
									description: "Presigned download URLs for each partition.",
									items: {
										type: "object",
										properties: {
											path: { type: "string" },
											url: { type: "string" },
											expires_at: { type: "string", format: "date-time" },
										},
									},
								},
							},
							example: {
								urls: [
									{
										path: "blocks/0-99999-0123456789abcdef.parquet",
										url: "https://archive.secondlayer.tools/presigned",
										expires_at: "2026-11-02T13:00:00.000Z",
									},
								],
							},
						},
						"Presigned partition URLs",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"402": jsonError("State writes need the Contract state plan"),
					"413": jsonError("Batch exceeds 64 paths"),
					"429": jsonError(ERROR_429),
					"503": jsonError("Archive gate is not configured"),
				},
			},
		},
		"/api/billing/status": {
			get: {
				tags: ["credits"],
				summary: "Prepaid credits balance and refill config",
				"x-nav-title": "Credits balance",
				description:
					"Current prepaid credit balance, month-to-date spend, and auto-refill settings for the authenticated account.",
				security: WRITE_SECURITY,
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								stripeCustomerId: {
									type: ["string", "null"],
									description:
										"Linked Stripe customer id, or `null` if none yet.",
								},
								plan: {
									type: "string",
									enum: ["build", "production", "contract_state"],
									description:
										"The account's plan. `build` is the free plan; the paid plans come from a subscription.",
								},
								creditsUsdMicros: {
									type: "string",
									description: "Current prepaid balance in USD micros.",
								},
								creditsSpentThisMonthUsdMicros: {
									type: "string",
									description:
										"Credits spent in the current calendar month, in USD micros.",
								},
								refill: {
									type: "object",
									description: "Auto-refill threshold and pack configuration.",
									properties: {
										belowUsd: { type: ["number", "null"] },
										packUsd: { type: ["integer", "null"] },
										lastAt: { type: ["string", "null"], format: "date-time" },
									},
								},
								webhook: {
									type: "null",
									description: "Reserved field; always `null`.",
								},
							},
							example: {
								stripeCustomerId: "cus_example123",
								plan: "build",
								creditsUsdMicros: "10000000",
								creditsSpentThisMonthUsdMicros: "250000",
								refill: {
									belowUsd: 5,
									packUsd: 25,
									lastAt: null,
								},
								webhook: null,
							},
						},
						"Current credit balance and auto-refill settings",
					),
					"401": jsonError(ERROR_401),
					"404": jsonError(ERROR_404),
				},
			},
		},
		"/api/billing/plan": {
			post: {
				tags: ["credits"],
				summary: "Start or manage a plan subscription",
				"x-nav-title": "Plan",
				description:
					"Needs a signed-in session, not an account API key (403): a plan renews on the account's card. Returns a Stripe Checkout URL for a new subscription, or a Billing Portal URL when the account already has one, where it switches plan, changes interval or cancels. The plan changes when Stripe confirms the subscription, not on this call. Production is $299 a month or $2,990 a year; Contract state is $999 a month or $9,990 a year and includes everything in Production.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					required: ["plan", "interval"],
					properties: {
						plan: {
							type: "string",
							enum: ["production", "contract_state"],
							description: "The plan to subscribe to.",
						},
						interval: {
							type: "string",
							enum: ["month", "year"],
							description: "Billing interval. A year costs ten months.",
						},
					},
					example: { plan: "production", interval: "month" },
				}),
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								url: {
									type: ["string", "null"],
									description:
										"Stripe Checkout or Billing Portal URL to send the user to.",
								},
							},
							example: { url: "https://checkout.stripe.com/c/pay/cs_live_..." },
						},
						"Stripe session URL",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
					"503": jsonError(
						"Billing is not configured, or the plan price is missing in Stripe",
					),
				},
			},
		},
		"/api/billing/refill": {
			post: {
				tags: ["credits"],
				summary: "Set auto-refill threshold",
				"x-nav-title": "Auto-refill",
				description:
					"Needs a signed-in session, not an account API key (403): changing auto-refill moves money. `belowUsd` is at most `packUsd`, which is one of the credit packs.",
				security: WRITE_SECURITY,
				requestBody: jsonBody({
					type: "object",
					required: ["belowUsd"],
					properties: {
						belowUsd: {
							type: ["number", "null"],
							description: "Trigger USD; `null` turns auto-refill off.",
						},
						packUsd: {
							type: "integer",
							enum: [...CREDIT_PACKS_USD],
							description: "Credit pack size in USD to purchase on refill.",
						},
					},
					example: { belowUsd: 5, packUsd: 25 },
				}),
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								belowUsd: {
									type: ["number", "null"],
									description:
										"Configured trigger threshold in USD, or `null` when disabled.",
								},
								packUsd: {
									type: ["integer", "null"],
									description:
										"Configured refill pack size in USD, or `null` when disabled.",
								},
								lastAt: {
									type: ["string", "null"],
									format: "date-time",
									description:
										"Timestamp of the last automatic refill, or `null`.",
								},
							},
							example: { belowUsd: 5, packUsd: 25, lastAt: null },
						},
						"Updated auto-refill configuration",
					),
					"400": jsonError(ERROR_400),
					"401": jsonError(ERROR_401),
				},
			},
		},
		"/api/public/credits/checkout": {
			post: {
				tags: ["credits"],
				summary: "Guest credits checkout",
				"x-nav-title": "Guest checkout",
				description:
					"No bearer. Email is the identity; returns a Stripe Checkout URL.",
				security: [],
				requestBody: jsonBody({
					type: "object",
					required: ["email", "amount"],
					properties: {
						email: {
							type: "string",
							description: "Account email address to credit after payment.",
						},
						amount: {
							type: "integer",
							enum: [...CREDIT_PACKS_USD],
							description: "Credit pack size in USD.",
						},
					},
					example: { email: "dev@example.com", amount: 25 },
				}),
				responses: {
					"200": json200(
						{
							type: "object",
							properties: {
								url: {
									type: "string",
									description: "Stripe Checkout session URL.",
								},
							},
							example: {
								url: "https://checkout.stripe.com/c/pay/cs_test_example",
							},
						},
						"Stripe Checkout URL for the requested credit pack",
					),
					"400": jsonError(ERROR_400),
					"503": jsonError("Billing is not configured"),
				},
			},
		},
	};
}

const WORKLOAD_TAGS = ["subgraphs", "deployments", "webhooks", "node"] as const;

function isWorkloadPath(path: string): boolean {
	return WORKLOAD_OPENAPI_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function usedTags(paths: Record<string, unknown>): Set<string> {
	const tags = new Set<string>();
	for (const item of Object.values(paths)) {
		for (const op of Object.values(item as Record<string, { tags?: string[] }>))
			for (const tag of op.tags ?? []) tags.add(tag);
	}
	return tags;
}

function keyedOperations(item: unknown): unknown {
	const entries = Object.entries(
		item as Record<string, Record<string, unknown>>,
	);
	return Object.fromEntries(
		entries.map(([method, op]) => [
			method,
			{ ...op, security: WRITE_SECURITY },
		]),
	);
}

export function openapiSpec(
	mode: InstanceMode = getInstanceMode(),
): typeof OPENAPI_SPEC {
	if (mode === "platform") {
		const spec = platformSpec();
		return { ...spec, paths: withOperationIds(spec.paths) } as typeof spec;
	}
	const paths: Record<string, unknown> = { ...OPENAPI_SPEC.paths };
	for (const key of HOSTED_OPENAPI_PATHS) {
		delete paths[key];
	}
	paths["/v1/instance"] = {
		get: {
			tags: ["instance"],
			summary: "Local instance catalog",
			"x-nav-title": "Catalog",
			description:
				"What this instance is and holds: its mode and network, the feature manifest, the history it claims, and the subgraphs and webhooks deployed on it. No signup or pricing, ever.",
			security: READ_SECURITY,
			responses: ok(
				json200(
					{ $ref: "#/components/schemas/InstanceCatalog" },
					"The catalog. If the database is unreachable, lists come back empty rather than failing.",
				),
			),
		},
	};
	paths["/v1/instance/features"] = {
		get: {
			tags: ["instance"],
			summary: "Default feature manifest",
			"x-nav-title": "Features",
			description:
				"Which modules this instance runs, including which protocol decoders are on.",
			security: READ_SECURITY,
			responses: ok(
				json200(
					{ $ref: "#/components/schemas/InstanceFeatures" },
					"The declared mode and feature manifest.",
				),
			),
		},
	};
	paths["/v1/instance/metrics"] = {
		get: {
			tags: ["instance"],
			summary: "Operational vitals",
			"x-nav-title": "Vitals",
			description:
				"Process uptime, database size, the last 24 hours of webhook delivery outcomes, and rows processed per hour. A value that can't be measured comes back `null` instead of failing the request.",
			security: READ_SECURITY,
			responses: ok(
				json200(
					{ $ref: "#/components/schemas/InstanceMetrics" },
					"Current vitals.",
				),
			),
		},
	};
	return {
		openapi: OPENAPI_SPEC.openapi,
		info: {
			...OPENAPI_SPEC.info,
			description: `This instance: Index (decoded chain events), Streams (raw firehose), Subgraphs (the schemas you deployed), and the \`/api\` write plane that deploys and drives them. Cursor format is \`<block_height>:<event_index>\` on Index and classic Streams; the Bitcoin feed (\`chain=bitcoin\`) and the vm clock (\`clock=vm\`) prefix it \`btc:\` and \`vm:\`, and a cursor from another feed is a 400. Opaque on Subgraphs. ${AUTH_DESCRIPTION}`,
		},
		servers: [{ url: "/", description: "This instance" }],
		tags: [
			...OPENAPI_SPEC.tags,
			{
				name: "instance",
				description: "What this instance is, holds, and has enabled",
			},
		],
		components: OPENAPI_SPEC.components,
		paths: withOperationIds(paths),
	} as typeof OPENAPI_SPEC;
}

export function createOpenApiRouter() {
	const router = new Hono();
	router.get("/", (c) => c.json(openapiSpec()));
	return router;
}

export default createOpenApiRouter();
