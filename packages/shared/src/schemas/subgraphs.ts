import { z } from "zod";

/** The body for deploying a subgraph: sources, schema, and handler code. */
export interface DeploySubgraphRequest {
	name: string;
	description?: string;
	sources: Record<string, Record<string, unknown>>;
	schema: Record<string, unknown>;
	handlerCode: string;
	/** Override the definition's startBlock for this deploy only. */
	startBlock?: number;
	/** Original TypeScript source, persisted so chat can read/diff/edit later. */
	sourceCode?: string;
	/** Validate the definition + print the DDL plan without deploying. */
	dryRun?: boolean;
}

export const DeploySubgraphRequestSchema: z.ZodType<DeploySubgraphRequest> =
	z.object({
		name: z
			.string()
			.regex(/^[a-z0-9-]+$/, "lowercase alphanumeric + hyphens only")
			// `subgraph_<name>` must fit Postgres' 63-byte identifier limit.
			.max(54),
		description: z.string().optional(),
		sources: z
			.record(z.string(), z.record(z.string(), z.unknown()))
			.refine(
				(s) => Object.keys(s).length > 0,
				"Must have at least one source",
			),
		schema: z.record(z.string(), z.unknown()),
		handlerCode: z.string().max(1_048_576, "handler code exceeds 1MB limit"),
		startBlock: z.number().int().nonnegative().optional(),
		sourceCode: z
			.string()
			.max(1_048_576, "source code exceeds 1MB limit")
			.optional(),
		dryRun: z.boolean().optional(),
	});

/**
 * How far a subgraph's rows can be checked without trusting the server,
 * derived from its sources and a scan of its handler. Never configured.
 *
 * - `state`: every input is a named state write, provable from block headers.
 *   Handlers run in the deterministic realm. A deployed `state` subgraph is
 *   verifiable: one with any reason is refused at deploy.
 * - `events`: an input (events, prints, tx results, `ctx.client`) needs
 *   re-execution proofs, which are not served yet.
 * - `none`: a source can never be proven as written (trait scope, tip-first
 *   backfill).
 */
export interface SubgraphVerification {
	level: "state" | "events" | "none";
	/** What stands between the subgraph and checkable rows, e.g.
	 *  `print_event source "swaps" needs event proofs` or
	 *  `subgraph.ts:41:12 Date: wall-clock time differs per run`. */
	reasons: string[];
	/** What stays unproven even at this level, e.g. tx attribution of writes. */
	unproven: string[];
}

/** What a deploy did, the version, and where indexing starts. */
export interface DeploySubgraphResponse {
	action: "created" | "unchanged" | "handler_updated" | "updated" | "reindexed";
	subgraphId: string;
	version: string;
	message: string;
	/** Effective indexing start height. */
	start_block?: number;
	operationId?: string;
	reindexStarted?: boolean;
	/** Bounded candidate-event denominator for the reindex just started, when the
	 *  op was classifiable as sparse/light. Absent for heavy ops (no upfront estimate
	 *  possible) — check `sl subgraphs status` after ~30s for a rate-based ETA instead. */
	estimatedEvents?: number;
	/** Non-blocking deploy lints (e.g. handler reads a print field never observed on-chain). */
	warnings?: string[];
	/** sha256 identity of what was deployed; absent on unbundled deploys. */
	pin?: string;
	verification?: SubgraphVerification;
	diff?: {
		addedTables: string[];
		removedTables: string[];
		addedColumns: Record<string, string[]>;
		breakingChanges: string[];
	};
}

/** Every state `subgraphs.status` can hold; mirrored by the
 *  `subgraphs_status_check` CHECK (migration 0189). */
export const SUBGRAPH_STATES = ["active", "reindexing", "error"] as const;
export type SubgraphStatus = (typeof SUBGRAPH_STATES)[number];

/** What an operator sees: `synced` and `catching_up` are both `active` rows. */
export type SubgraphSyncState =
	| "synced"
	| "catching_up"
	| "reindexing"
	| "error";

/**
 * The one answer to "is this subgraph caught up?". `tip` is the chain tip the
 * subgraph is measured against (its reindex target while reindexing is the
 * caller's concern: a reindexing subgraph is `reindexing` whatever its cursor).
 */
export function syncState(
	subgraph: {
		status: string;
		lastProcessedBlock: number | string;
	},
	tip: number,
): SubgraphSyncState {
	if (subgraph.status === "reindexing") return "reindexing";
	if (subgraph.status === "error") return "error";
	return Number(subgraph.lastProcessedBlock) < tip ? "catching_up" : "synced";
}

/** A subgraph's name, status, and indexing progress. */
export interface SubgraphSummary {
	name: string;
	version: string;
	status: string;
	lastProcessedBlock: number;
	totalProcessed: number;
	totalRows?: number;
	totalErrors: number;
	tables: string[];
	chainTip: number;
	sourceChainTip?: number;
	targetBlock?: number;
	progress: number;
	blocksRemaining?: number;
	syncMode?: "sync" | "reindex";
	gapCount: number;
	/** history_filling = expected gaps while a tip-first backfill op runs. */
	integrity: "complete" | "gaps_detected" | "history_filling";
	/** Most recent indexing error reason + when it occurred, if any. */
	lastError?: string | null;
	lastErrorAt?: string | null;
	/** Billing code (`spend_cap_reached`, `insufficient_credits`) while reads
	 *  are refused for the account; null otherwise. */
	billingPausedCode?: string | null;
	/** Last row mutation timestamp; powers per-card freshness. */
	updatedAt?: string | null;
	createdAt: string;
}

export interface SubgraphGapRange {
	start: number;
	end: number;
	size: number;
	reason: string;
}

export interface SubgraphSyncInfo {
	status: SubgraphSyncState;
	mode?: "sync" | "reindex";
	startBlock: number;
	lastProcessedBlock: number;
	/**
	 * Backward-compatible denominator for progress displays. During reindexing,
	 * this is the reindex target block rather than the live source chain tip.
	 */
	chainTip: number;
	sourceChainTip?: number;
	targetBlock?: number;
	blocksRemaining: number;
	processedBlocks?: number;
	totalBlocks?: number;
	progress: number;
	/** Present while the populating operation is queued: approximate claim
	 *  position + honest event denominator + naive start estimate. */
	queue?: {
		position: number | null;
		estimatedEvents: number | null;
		estimatedStartSeconds: number | null;
	};
	/** Event-based progress for sparse syncs (block pct is meaningless when
	 *  most heights are skipped). */
	estimatedEvents?: number;
	processedEvents?: number;
	etaSeconds?: number | null;
	gaps: {
		count: number;
		totalMissingBlocks: number;
		ranges: SubgraphGapRange[];
	};
	/** history_filling = expected gaps while a tip-first backfill op runs. */
	integrity: "complete" | "gaps_detected" | "history_filling";
}

/** A subgraph's version, pin, status, tables, and sources. */
export interface SubgraphDetail {
	name: string;
	version: string;
	schemaHash?: string;
	/** sha256 over schema, handler bundle, startBlock, network and runtime.
	 *  Null for subgraphs deployed before pins existed. */
	pin?: string | null;
	/** Null for subgraphs deployed before levels were derived. */
	verification?: SubgraphVerification | null;
	status: string;
	lastProcessedBlock: number;
	description?: string;
	sources?: Record<string, unknown>;
	definition?: Record<string, unknown>;
	health: {
		totalProcessed: number;
		totalErrors: number;
		errorRate: number;
		lastError: string | null;
		lastErrorAt: string | null;
		/** Billing code while the account's reads are refused; null otherwise. */
		billingPausedCode?: string | null;
		/** True after the processor matched work but user tables still have 0 rows. */
		emptyMapping: boolean;
	};
	sync: SubgraphSyncInfo;
	tables: Record<
		string,
		{
			endpoint: string;
			columns: Record<
				string,
				{
					type: string;
					nullable?: boolean;
					indexed?: boolean;
					searchable?: boolean;
					default?: string | number | boolean;
				}
			>;
			rowCount: number;
			example: string;
			indexes?: readonly (readonly string[])[];
			uniqueKeys?: readonly (readonly string[])[];
		}
	>;
	createdAt: string;
	updatedAt: string;
}

export interface SubgraphGapEntry {
	start: number;
	end: number;
	size: number;
	reason: string;
	detectedAt: string;
	resolvedAt: string | null;
}

/** Missing block ranges in a subgraph, with totals. */
export interface SubgraphGapsResponse {
	data: SubgraphGapEntry[];
	meta: {
		total: number;
		totalMissingBlocks: number;
		limit: number;
		offset: number;
	};
}

/** A queued reindex and the block range it covers. */
export interface ReindexResponse {
	message: string;
	fromBlock: number;
	toBlock: number | string;
	operationId?: string;
	status?: "queued" | "running" | "cancel_requested";
}

export interface SubgraphQueryParams {
	sort?: string;
	order?: string;
	limit?: number;
	offset?: number;
	fields?: string;
	filters?: Record<string, string>;
}

/**
 * Request shape for `GET /v1/subgraphs/:subgraphName/:tableName/aggregate`.
 * `filters` reuses the list/count where-surface; the rest name the columns to
 * aggregate. SUM/MIN/MAX columns must be numeric (uint/int, plus `_block_height`).
 */
export interface SubgraphAggregateParams {
	filters?: Record<string, string>;
	count?: boolean;
	countDistinct?: string[];
	sum?: string[];
	min?: string[];
	max?: string[];
}

export const SHARED_MAX_SUBGRAPHS_PER_ACCOUNT: number = 3;
export const SHARED_MAX_BACKFILL_BLOCKS: number = 10_000;
export const SHARED_MAX_STORAGE_BYTES: number = 50 * 1024 * 1024;
export const SHARED_MAX_ROWS_PER_SUBGRAPH: number = 100_000;
export const SHARED_QUERY_STATEMENT_TIMEOUT_MS: number = 5_000;
export const SHARED_QUERY_LOCK_TIMEOUT_MS: number = 2_000;

export interface SharedSubgraphLimits {
	readonly maxSubgraphs: number;
	readonly maxBackfillBlocks: number;
	readonly maxStorageBytes: number;
	readonly maxRows: number;
	readonly queryStatementTimeoutMs: number;
	readonly queryLockTimeoutMs: number;
}

export const SHARED_SUBGRAPH_LIMITS: Readonly<SharedSubgraphLimits> = {
	maxSubgraphs: SHARED_MAX_SUBGRAPHS_PER_ACCOUNT,
	maxBackfillBlocks: SHARED_MAX_BACKFILL_BLOCKS,
	maxStorageBytes: SHARED_MAX_STORAGE_BYTES,
	maxRows: SHARED_MAX_ROWS_PER_SUBGRAPH,
	queryStatementTimeoutMs: SHARED_QUERY_STATEMENT_TIMEOUT_MS,
	queryLockTimeoutMs: SHARED_QUERY_LOCK_TIMEOUT_MS,
};

/**
 * Aggregate response. Keys are present only for requested aggregates.
 * `count`/`countDistinct` are JSON numbers (counts << 2^53); `sum`/`min`/`max`
 * are lossless strings (NUMERIC `::text`). `sum` of an empty set is `"0"`;
 * `min`/`max` are `null` when the filtered set is empty or all-null.
 */
export interface SubgraphAggregateResponse {
	count?: number;
	countDistinct?: Record<string, number>;
	sum?: Record<string, string>;
	min?: Record<string, string | null>;
	max?: Record<string, string | null>;
}
