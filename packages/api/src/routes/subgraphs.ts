import { existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { bucketHourly, getErrorMessage, logger } from "@secondlayer/shared";
import { getDb } from "@secondlayer/shared/db";
import type { Subgraph, SubgraphOperation } from "@secondlayer/shared/db";
import {
	countSubgraphMissingBlocks,
	findSubgraphGaps,
	getGapSummaryBySubgraph,
} from "@secondlayer/shared/db/queries/subgraph-gaps";
import {
	cancelOrphanedSubgraphOperations,
	createSubgraphOperation,
	findActiveSubgraphOperation,
	getOperationQueuePosition,
	getRecentOperationMedianDuration,
	getSubgraphOperation,
	isActiveSubgraphOperationConflict,
	listSubgraphOperations,
	requestSubgraphOperationCancel,
	requestSubgraphOperationsCancelForDelete,
	waitForSubgraphOperationsClear,
} from "@secondlayer/shared/db/queries/subgraph-operations";
import {
	getSubgraph,
	listSubgraphs,
	pgRoleNameForAccount,
	pgSchemaName,
	pgSchemaNameForAccount,
	transitionSubgraph,
} from "@secondlayer/shared/db/queries/subgraphs";
import { ForbiddenError } from "@secondlayer/shared/errors";
import { isSharedSubgraphStack } from "@secondlayer/shared/mode";
import {
	type DeploySubgraphRequest,
	DeploySubgraphRequestSchema,
	SHARED_SUBGRAPH_LIMITS,
	type SubgraphDetail,
	syncState,
} from "@secondlayer/shared/schemas/subgraphs";
import type { SubgraphSpecOptions } from "@secondlayer/shared/subgraphs/spec";
import type { SubgraphDefinition } from "@secondlayer/subgraphs";
import { canSparseScan, sparseProbeTargets } from "@secondlayer/subgraphs";
import {
	BundleSizeError,
	bundleSubgraphCode,
	extractSubgraphDefinition,
	scanHandlerDeterminism,
} from "@secondlayer/subgraphs/bundler";
import {
	deriveVerification,
	isDeterminismViolation,
} from "@secondlayer/subgraphs/verification";
import { Hono } from "hono";
import type { Context } from "hono";
import { sql } from "kysely";
import {
	contractStatePlanRequiredBody,
	refuseCustomerRequest,
	refuseWithoutContractStatePlan,
} from "../billing/contract-state-plan.ts";
import {
	fetchHostedPrintSchema,
	getPrintSchemaBody,
} from "../index/print-schema.ts";
import { getChainTip } from "../lib/chain-tip.ts";
import { getApiKeyId } from "../lib/ownership.ts";
import { getTenantScopedAccountId } from "../lib/request-scope.ts";
import { InvalidJSONError } from "../middleware/error.ts";
import { clampLimit, clampOffset } from "../parse-query.ts";
import { parseBackfillRange } from "../subgraphs/backfill-range.ts";
import { SubgraphRegistryCache } from "../subgraphs/cache.ts";
import { hasNonReplayableWrites } from "../subgraphs/handler-replay-safety.ts";
import {
	findUnhostableSource,
	hasNoLocalChain,
	hasStateSource,
} from "../subgraphs/hosted-source.ts";
import { classifyOperationWeight } from "../subgraphs/operation-weight.ts";
import { lintPrintFields } from "../subgraphs/print-lint.ts";
import {
	isEmptyMappingHealth,
	probeEmptyMapping,
} from "../subgraphs/probeEmptyMapping.ts";
import {
	SubgraphNotFoundError,
	querySubgraph as query,
} from "../subgraphs/read-core.ts";
import {
	MAX_LIMIT,
	getSubgraphSchema,
	ident,
	subgraphSchemaName,
} from "./subgraph-query-helpers.ts";

const app = new Hono();

// Resource limits are enforced by Docker compute caps (memory/CPU/storage).
// No application-level count check — if a tenant hits their limits, PG
// simply runs out of resources and we surface it via monitoring.

export const cache = new SubgraphRegistryCache(async () => {
	const db = getDb();
	return listSubgraphs(db);
});

export async function startSubgraphCache(): Promise<void> {
	if (isSharedSubgraphStack()) return;
	await cache.start();
}

export async function stopSubgraphCache(): Promise<void> {
	await cache.stop();
}

const CLEAR_HALT = { last_error: null, last_error_at: null } as const;
const FRESH_REINDEX = {
	...CLEAR_HALT,
	reindex_from_block: null,
	reindex_to_block: null,
} as const;

type SubgraphSyncSource = {
	status: string;
	start_block: number | string | null;
	last_processed_block: number | string;
	reindex_from_block?: number | string | null;
	reindex_to_block?: number | string | null;
};

function toBlockNumber(
	value: number | string | null | undefined,
): number | null {
	if (value == null) return null;
	const n = Number(value);
	return Number.isFinite(n) ? n : null;
}

export function buildSyncInfo(
	live: SubgraphSyncSource,
	chainTip: number,
	gaps: {
		count: number;
		totalMissingBlocks: number;
		ranges: Array<{
			start: number;
			end: number;
			size: number;
			reason: string;
		}>;
	},
	integrity: "complete" | "gaps_detected" | "history_filling",
	opInfo?: {
		status: "queued" | "running";
		estimatedEvents: number | null;
		processedEvents: number | null;
		startedAt: Date | null;
		queuePosition: number | null;
		medianDurationSeconds?: number | null;
	},
) {
	const status = live.status;
	const lastProcessedBlock = toBlockNumber(live.last_processed_block) ?? 0;
	const reindexFromBlock = toBlockNumber(live.reindex_from_block);
	const reindexToBlock = toBlockNumber(live.reindex_to_block);
	const isReindexing = status === "reindexing" && reindexToBlock != null;
	const startBlock =
		(isReindexing ? reindexFromBlock : toBlockNumber(live.start_block)) ?? 0;
	const targetBlock = isReindexing ? reindexToBlock : chainTip;
	const totalBlocks = Math.max(0, targetBlock - startBlock + 1);
	const processedBlocks =
		totalBlocks > 0
			? Math.max(0, Math.min(totalBlocks, lastProcessedBlock - startBlock + 1))
			: 0;
	const blocksRemaining = Math.max(0, targetBlock - lastProcessedBlock);
	const progress =
		totalBlocks > 0
			? Number.parseFloat(Math.min(1, processedBlocks / totalBlocks).toFixed(4))
			: 1;
	const syncStatus = syncState({ status, lastProcessedBlock }, chainTip);

	// Honest event-based progress/ETA when the active op carries an
	// enqueue-time estimate (sparse syncs): the block fraction is meaningless
	// when most heights are skipped. ETA needs ≥30s of rate signal.
	let queue:
		| {
				position: number | null;
				estimatedEvents: number | null;
				estimatedStartSeconds: number | null;
		  }
		| undefined;
	let estimatedEvents: number | undefined;
	let processedEvents: number | undefined;
	let etaSeconds: number | null | undefined;
	if (opInfo?.status === "queued") {
		queue = {
			position: opInfo.queuePosition ?? null,
			estimatedEvents: opInfo.estimatedEvents ?? null,
			estimatedStartSeconds:
				opInfo.queuePosition != null && opInfo.medianDurationSeconds != null
					? Math.round(opInfo.queuePosition * opInfo.medianDurationSeconds)
					: null,
		};
	} else if (opInfo?.status === "running") {
		estimatedEvents = opInfo.estimatedEvents ?? undefined;
		processedEvents = opInfo.processedEvents ?? undefined;
		const elapsedMs = opInfo.startedAt
			? Date.now() - opInfo.startedAt.getTime()
			: 0;
		if (
			estimatedEvents != null &&
			processedEvents != null &&
			processedEvents > 0 &&
			elapsedMs >= 30_000
		) {
			const rate = processedEvents / (elapsedMs / 1000);
			etaSeconds = Math.round(
				Math.max(0, estimatedEvents - processedEvents) / rate,
			);
		} else if (processedBlocks > 0 && elapsedMs >= 30_000) {
			// No event-count estimate (heavy op, or the light-classification probe
			// didn't fire) — fall back to the observed block rate. Less precise
			// than the event denominator (density varies across a range), but far
			// better than no ETA at all.
			const blockRate = processedBlocks / (elapsedMs / 1000);
			etaSeconds = Math.round(blocksRemaining / blockRate);
		} else {
			etaSeconds = null;
		}
	}

	return {
		...(queue ? { queue } : {}),
		...(estimatedEvents != null ? { estimatedEvents } : {}),
		...(processedEvents != null ? { processedEvents } : {}),
		...(etaSeconds !== undefined ? { etaSeconds } : {}),
		status: syncStatus,
		mode: isReindexing ? "reindex" : "sync",
		startBlock,
		lastProcessedBlock,
		// Backward compatibility: older clients render lastProcessedBlock / chainTip.
		// During reindex, the useful denominator is the reindex target block.
		chainTip: targetBlock,
		sourceChainTip: chainTip,
		targetBlock,
		blocksRemaining,
		processedBlocks,
		totalBlocks,
		progress,
		gaps,
		integrity,
	};
}

function parseProbeTargets(
	raw: unknown,
): { eventType: string; contractId?: string }[] | null {
	if (raw == null) return null;
	const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
	return Array.isArray(parsed) ? parsed : null;
}

function requireSubgraph(subgraphName: string): Subgraph {
	const subgraph = cache.get(subgraphName);
	if (!subgraph) {
		throw new SubgraphNotFoundError(subgraphName);
	}
	return subgraph;
}

function requireSharedAccountId(c: Context): string {
	const accountId = getTenantScopedAccountId(c);
	if (!accountId) {
		throw new ForbiddenError("Missing account scope header");
	}
	return accountId;
}

async function resolveSubgraph(
	c: Context,
	subgraphName: string,
): Promise<Subgraph> {
	if (isSharedSubgraphStack()) {
		const accountId = requireSharedAccountId(c);
		const subgraph = await getSubgraph(getDb(), subgraphName, accountId);
		if (!subgraph) throw new SubgraphNotFoundError(subgraphName);
		return subgraph;
	}
	return requireSubgraph(subgraphName);
}

async function resolveAllSubgraphs(c: Context): Promise<Subgraph[]> {
	if (isSharedSubgraphStack()) {
		const accountId = requireSharedAccountId(c);
		return listSubgraphs(getDb(), accountId);
	}
	return cache.getAll();
}

async function ensureAccountReadRole(
	db: ReturnType<typeof getDb>,
	accountId: string,
	schemaName: string,
): Promise<void> {
	const role = pgRoleNameForAccount(accountId);
	const roleIdent = ident(role);
	const schemaIdent = ident(schemaName);
	await db.transaction().execute(async (trx) => {
		await sql`SELECT pg_advisory_xact_lock(hashtext(${`shared_role:${role}`}))`.execute(
			trx,
		);
		const exists = await sql<{ exists: boolean }>`
			SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${role}) AS "exists"
		`
			.execute(trx)
			.then((r) => r.rows[0]?.exists ?? false);
		if (!exists) {
			await sql.raw(`CREATE ROLE ${roleIdent} NOLOGIN`).execute(trx);
		}
		await sql.raw(`REVOKE ALL ON SCHEMA public FROM ${roleIdent}`).execute(trx);
		await sql
			.raw(`GRANT USAGE ON SCHEMA ${schemaIdent} TO ${roleIdent}`)
			.execute(trx);
		await sql
			.raw(
				`GRANT SELECT ON ALL TABLES IN SCHEMA ${schemaIdent} TO ${roleIdent}`,
			)
			.execute(trx);
		await sql
			.raw(
				`ALTER DEFAULT PRIVILEGES IN SCHEMA ${schemaIdent} GRANT SELECT ON TABLES TO ${roleIdent}`,
			)
			.execute(trx);
	});
}

const DATA_DIR = process.env.DATA_DIR ?? "./data";

// Tip-first deploys anchor live-follow + history-fill behind this margin so
// the backfill range is entirely final (its blocks are processed with the
// reorg journal off). Mirrors the streams tip reorg margin.
const TIP_FIRST_REORG_MARGIN = 2;

// Bun's import() ignores the ?query cache-buster for file: URLs (Node honors
// it), so reusing a stable per-name path re-runs the stale cached module on
// every redeploy — silently dropping schema/handler changes. Give each deploy
// a unique filename so import() always loads a genuinely new path.
export function subgraphHandlerPath(
	subgraphsDir: string,
	name: string,
	cacheBust: number = Date.now(),
): string {
	return join(subgraphsDir, `${name}.${cacheBust}.js`);
}

/** Remove prior handler files for this subgraph (legacy `${name}.js` and any
 * `${name}.<bust>.js`). Safe: the processor re-materializes from handler_code. */
export function pruneSubgraphHandlerFiles(
	subgraphsDir: string,
	name: string,
): void {
	if (!existsSync(subgraphsDir)) return;
	const legacy = `${name}.js`;
	const bustPattern = new RegExp(`^${escapeRegExp(name)}\\.\\d+\\.js$`);
	for (const file of readdirSync(subgraphsDir)) {
		if (file === legacy || bustPattern.test(file)) {
			try {
				unlinkSync(join(subgraphsDir, file));
			} catch {}
		}
	}
}

function escapeRegExp(s: string): string {
	return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function applyDeployStartBlockOverride(
	def: SubgraphDefinition,
	startBlock?: number,
): SubgraphDefinition {
	return startBlock === undefined ? def : { ...def, startBlock };
}

export function resolveDeployStartBlock(def: SubgraphDefinition): number {
	return def.startBlock ?? 1;
}

export function hasDeployStartBlockChanged(input: {
	existingStartBlock: number | string | null | undefined;
	definitionStartBlock: number | undefined;
}): boolean {
	return (
		input.definitionStartBlock !== undefined &&
		toBlockNumber(input.existingStartBlock) !== input.definitionStartBlock
	);
}

app.post("/", (c) => runSubgraphDeploy(c));

async function runSubgraphDeploy(c: Context): Promise<Response> {
	const body = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});

	const parsed = DeploySubgraphRequestSchema.safeParse(body);
	if (!parsed.success) {
		return c.json({ error: parsed.error.flatten().fieldErrors }, 400);
	}

	return executeSubgraphDeploy(c, parsed.data);
}

async function executeSubgraphDeploy(
	c: Context,
	data: DeploySubgraphRequest,
): Promise<Response> {
	const { name, handlerCode } = data;
	const sharedStack = isSharedSubgraphStack();
	const sharedAccountId = sharedStack ? requireSharedAccountId(c) : null;
	const accountId = sharedAccountId ?? getTenantScopedAccountId(c) ?? undefined;
	const planSchemaName =
		sharedAccountId !== null
			? pgSchemaNameForAccount(sharedAccountId, name)
			: pgSchemaName(name);
	const chainTip = await getChainTip();
	if (
		data.startBlock !== undefined &&
		chainTip > 0 &&
		data.startBlock > chainTip
	) {
		return c.json(
			{
				error: `startBlock past chain tip: ${data.startBlock} > ${chainTip}`,
				code: "START_BLOCK_PAST_TIP",
				startBlock: data.startBlock,
				chainTip,
			},
			400,
		);
	}

	const subgraphsDir = join(DATA_DIR, "subgraphs");

	// Derive the definition WITHOUT executing user code — parse the metadata
	// out of the AST.
	let def: SubgraphDefinition;
	try {
		const extracted = extractSubgraphDefinition(handlerCode);
		def = applyDeployStartBlockOverride(
			{
				...extracted,
				handlers: extracted.handlerSources,
			} as unknown as SubgraphDefinition,
			data.startBlock,
		);
	} catch (err) {
		return c.json(
			{
				error: `Failed to load handler: ${getErrorMessage(err)}`,
			},
			400,
		);
	}

	try {
		const { validateSubgraphDefinition } = await import(
			"@secondlayer/subgraphs/validate"
		);
		validateSubgraphDefinition(def);
	} catch (err) {
		return c.json(
			{
				error: `Invalid subgraph definition: ${getErrorMessage(err)}`,
			},
			400,
		);
	}

	if (sharedStack && def.startBlock === undefined) {
		def = { ...def, startBlock: Math.max(1, chainTip - 100) };
	}

	if (hasStateSource(def)) {
		if (sharedStack) {
			return c.json(
				contractStatePlanRequiredBody(
					"Contract state subgraphs require a dedicated stack and",
					"Deploy with --dedicated on the Contract state plan",
				),
				402,
			);
		}
		const refusal = refuseWithoutContractStatePlan(c);
		if (refusal) return refusal;
	}

	// Derived, never configured. Provable (state-level) sources put the handler under
	// the determinism contract, so a scan finding refuses the deploy; every
	// other subgraph carries the same findings as advice.
	const determinismFindings = scanHandlerDeterminism(handlerCode);
	const verification = deriveVerification(def, determinismFindings);
	if (sharedStack && determinismFindings.length > 0) {
		return c.json(
			{
				error: `Shared subgraphs require deterministic pure handlers: ${determinismFindings.map((f) => `${f.name} (${f.reason})`).join("; ")}`,
				code: "SHARED_PURE_HANDLER_REQUIRED",
				hint: "Shared subgraphs run pure deterministic handlers without ctx.client or host globals. Deploy on a dedicated stack (--dedicated) for unrestricted handlers.",
				findings: determinismFindings,
			},
			422,
		);
	}
	if (isDeterminismViolation(verification)) {
		return c.json(
			{
				error: `Nondeterministic handler: ${verification.reasons.join("; ")}`,
				code: "NONDETERMINISTIC_HANDLER",
				hint: "This subgraph's sources are provable, so its handlers must give the same rows on every run. Derive values from event, ctx.block and ctx.tx only.",
				verification,
			},
			422,
		);
	}

	// A stack with no local chain can only feed sources the hosted Index/Streams
	// plane serves; anything else would sit at height 0 on an empty local tap.
	const noLocalChain = await hasNoLocalChain();
	if (noLocalChain) {
		const unhostable = findUnhostableSource(def);
		if (unhostable) {
			return c.json(
				{
					error: `Source "${unhostable}" can't run on a hosted stack: only event, contract_call and contract_deploy sources are served.`,
					code: "SOURCE_NOT_HOSTABLE",
					source: unhostable,
				},
				422,
			);
		}
	}
	const printSchemaLookup = (contractId: string) =>
		noLocalChain
			? fetchHostedPrintSchema(contractId)
			: getPrintSchemaBody({ contractId });

	// Best-effort print-field lint: flag `.data.<field>` reads in pinned
	// print_event handlers that were never observed on-chain for that
	// contract/topic. Advisory only — lookup failures skip the lint entirely.
	// (Runs before the dryRun returns so dry-run plans carry the warnings too.)
	let printFieldWarnings: string[] = [];
	let printFieldErrors: string[] = [];
	try {
		const lint = await lintPrintFields(def, printSchemaLookup);
		printFieldWarnings = lint.warnings;
		printFieldErrors = lint.errors;
	} catch {}
	// Findings against a DECLARED `prints` map are refusals: the developer
	// stated the payload shape, so a field no observed event carries is a
	// defect that would otherwise write nulls for an entire deploy.
	if (printFieldErrors.length > 0) {
		return c.json(
			{
				error: `Print field mismatch: ${printFieldErrors.join("; ")}`,
				code: "PRINT_FIELD_MISMATCH",
			},
			422,
		);
	}

	// Bound sample replay against print-schema dummy fields. Matched events
	// that write 0 rows are EMPTY_MAPPING — same fail-closed shape as
	// subgraphs_test. Runs before dryRun/DDL so a dead mapping never looks
	// like a successful plan. Skips when there are no pinned print sources.
	if (!sharedStack) {
		if (!existsSync(subgraphsDir)) {
			mkdirSync(subgraphsDir, { recursive: true });
		}
		const probePath = join(subgraphsDir, `.probe-${crypto.randomUUID()}.js`);
		let emptyProbe: Awaited<ReturnType<typeof probeEmptyMapping>>;
		try {
			await Bun.write(probePath, handlerCode);
			emptyProbe = await probeEmptyMapping({
				def,
				handlerPath: probePath,
				schemaLookup: printSchemaLookup,
			});
		} finally {
			try {
				unlinkSync(probePath);
			} catch {}
		}
		if (!emptyProbe.ok && emptyProbe.code === "EMPTY_MAPPING") {
			return c.json(
				{
					error: "Handlers ran against observed print fields and wrote 0 rows",
					code: "EMPTY_MAPPING",
					...(emptyProbe.firstEventKeys
						? { firstEventKeys: emptyProbe.firstEventKeys }
						: {}),
					hint: "Field names on event.data must match the print schema. Run subgraphs_test.",
				},
				422,
			);
		}
		if (!emptyProbe.ok && emptyProbe.code === "HANDLER_IMPORT_FAILED") {
			// Same import path the processor uses — a bundle that cannot load
			// here will not process either.
			return c.json(
				{
					error: `Failed to load handler for empty-mapping probe: ${emptyProbe.error}`,
					code: "HANDLER_IMPORT_FAILED",
				},
				400,
			);
		}
	}

	const apiKeyId = getApiKeyId(c);

	const { deploySchema, renderDeployPlan } = await import(
		"@secondlayer/subgraphs"
	);
	const db = getDb();

	if (data.dryRun) {
		const plan = renderDeployPlan(def, planSchemaName);
		return c.json({
			dryRun: true,
			schemaName: plan.schemaName,
			statements: plan.statements,
			verification,
			...(printFieldWarnings.length > 0
				? { warnings: printFieldWarnings }
				: {}),
		});
	}

	const existing = await getSubgraph(db, name, accountId);
	const schemaName = existing?.schema_name ?? planSchemaName;

	const deployStartBlock = resolveDeployStartBlock(def);
	if (chainTip > 0 && deployStartBlock > chainTip) {
		return c.json(
			{
				error: `startBlock past chain tip: ${deployStartBlock} > ${chainTip}`,
				code: "START_BLOCK_PAST_TIP",
				startBlock: deployStartBlock,
				chainTip,
			},
			400,
		);
	}
	if (
		sharedStack &&
		chainTip > 0 &&
		chainTip - deployStartBlock > SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks
	) {
		return c.json(
			{
				error: `Shared subgraphs can backfill at most ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks} blocks from chain tip (requested ${chainTip - deployStartBlock} blocks from tip ${chainTip})`,
				code: "SHARED_BACKFILL_LIMIT",
				maxBackfillBlocks: SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks,
				startBlock: deployStartBlock,
				chainTip,
				hint: `Set startBlock within ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks} blocks of tip (${Math.max(1, chainTip - SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks)}+), or deploy on a dedicated stack (--dedicated) for full-history backfills.`,
			},
			422,
		);
	}
	const existingStartBlock = toBlockNumber(existing?.start_block);
	const startBlockChanged =
		existing != null &&
		hasDeployStartBlockChanged({
			existingStartBlock,
			definitionStartBlock: def.startBlock,
		});
	// Tip-first redeploys must refuse breaking changes BEFORE any DDL runs —
	// deploySchema applies the new schema as a side effect of detecting it.
	const tipFirst = def.backfillMode === "concurrent";
	// Tip-first history fills are backfill walks over already-live heights —
	// delta handlers would double-apply (no op-scoped cursor yet). Covers new
	// deploys, redeploys adding deltas, and blocking→concurrent flips.
	if (tipFirst && hasNonReplayableWrites(handlerCode, data.sourceCode)) {
		return c.json(
			{
				error:
					"Tip-first (backfillMode: concurrent) requires replay-safe handlers: ctx.update / ctx.increment apply deltas and findOne/findMany read-modify-writes depend on block order, both wrong when the history fill revisits blocks. Deploy with the default blocking mode instead.",
				code: "TIP_FIRST_NON_REPLAYABLE_HANDLER",
			},
			422,
		);
	}
	if (tipFirst && existing) {
		const { diffSchema, hasBreakingChanges } = await import(
			"@secondlayer/subgraphs"
		);
		const existingSchema = (existing.definition as { schema?: unknown })
			?.schema;
		const verdict = hasBreakingChanges(
			diffSchema(
				(existingSchema ?? {}) as Parameters<typeof diffSchema>[0],
				def.schema as Parameters<typeof diffSchema>[1],
			),
		);
		if (verdict.breaking) {
			return c.json(
				{
					error: `Tip-first deploy refused: breaking schema change (${verdict.reasons.join("; ")}). Redeploy without --tip-first for a destructive rebuild.`,
					code: "TIP_FIRST_BREAKING_CHANGE",
				},
				422,
			);
		}
	}
	const forceReindex = data.startBlock !== undefined || startBlockChanged;
	// A redeploy that will drop and rebuild the schema needs a free operation
	// slot. Refuse BEFORE `deploySchema` drops anything: the post-deploy op
	// insert can only report the conflict after the schema is already gone.
	if (existing) {
		const existingSchema = (existing.definition as { schema?: unknown })
			?.schema;
		const { diffSchema, hasBreakingChanges } = await import(
			"@secondlayer/subgraphs"
		);
		const willRebuild =
			forceReindex ||
			(existingSchema != null &&
				hasBreakingChanges(
					diffSchema(
						existingSchema as Parameters<typeof diffSchema>[0],
						def.schema as Parameters<typeof diffSchema>[1],
					),
				).breaking);
		if (willRebuild && (await findActiveSubgraphOperation(db, existing.id))) {
			return c.json(
				{
					error: `A reindex or backfill is already running for "${name}". Wait for it to complete.`,
					code: "OPERATION_IN_PROGRESS",
				},
				409,
			);
		}
	}
	let handlerPath: string;
	if (sharedStack) {
		handlerPath = `shared://${schemaName}`;
	} else {
		if (!existsSync(subgraphsDir)) {
			mkdirSync(subgraphsDir, { recursive: true });
		}
		pruneSubgraphHandlerFiles(subgraphsDir, name);
		handlerPath = subgraphHandlerPath(subgraphsDir, name);
		await Bun.write(handlerPath, handlerCode);
	}

	let result: Awaited<ReturnType<typeof deploySchema>>;
	if (sharedStack) {
		const locked = await db.transaction().execute(async (trx) => {
			await sql`SELECT pg_advisory_xact_lock(hashtext(${`shared_subgraph:${accountId}`}))`.execute(
				trx,
			);
			const current = await getSubgraph(trx, name, accountId);
			if (current) return { kind: "existing" as const, existing: current };
			const countRow = await trx
				.selectFrom("subgraphs")
				.select(trx.fn.countAll<string>().as("count"))
				.where("account_id", "=", accountId as string)
				.executeTakeFirst();
			const count = Number(countRow?.count ?? 0);
			if (count >= SHARED_SUBGRAPH_LIMITS.maxSubgraphs) {
				return { kind: "limit" as const, count };
			}
			const created = await deploySchema(trx, def, handlerPath, {
				apiKeyId,
				accountId,
				schemaName,
				handlerCode: data.handlerCode,
				sourceCode: data.sourceCode,
				forceReindex,
				verification,
			});
			return { kind: "created" as const, result: created };
		});
		if (locked.kind === "limit") {
			return c.json(
				{
					error: `Shared tier allows at most ${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} subgraphs per account`,
					code: "SHARED_SUBGRAPH_LIMIT",
					limit: SHARED_SUBGRAPH_LIMITS.maxSubgraphs,
					hint: "Delete an existing subgraph or deploy on a dedicated stack (--dedicated) for unlimited subgraphs.",
				},
				409,
			);
		}
		result =
			locked.kind === "created"
				? locked.result
				: await deploySchema(db, def, handlerPath, {
						apiKeyId,
						accountId,
						schemaName,
						handlerCode: data.handlerCode,
						sourceCode: data.sourceCode,
						forceReindex,
						verification,
					});
		await ensureAccountReadRole(db, accountId as string, schemaName);
	} else {
		result = await deploySchema(db, def, handlerPath, {
			apiKeyId,
			accountId,
			schemaName,
			handlerCode: data.handlerCode,
			sourceCode: data.sourceCode,
			forceReindex,
			verification,
		});
		await cache.refresh();
	}

	let operationId: string | undefined;
	let reindexEstimatedEvents: number | undefined;
	const needsPopulation =
		result.action === "created" || result.action === "reindexed";
	// Persist the sparse probe pairs so reindex/backfill routes and the
	// boot-resume sweep can classify op weight without re-importing handlers.
	const probeTargets = canSparseScan(def) ? sparseProbeTargets(def) : null;
	await db
		.updateTable("subgraphs")
		.set({ sparse_probe_targets: JSON.stringify(probeTargets) })
		.where("id", "=", result.subgraphId)
		.execute();
	// Tip-first: go live at tip NOW; history fills via a non-destructive
	// backfill op. The load-bearing write is the cursor — catch-up advances
	// from last_processed_block + 1, so without it the follower would walk
	// all of history forward and double-process against the backfill.
	let tipFirstHistory:
		| { from: number; to: number; operationId: string }
		| undefined;
	// Anchor at a FINALIZED tip: the history fill runs with journaling off
	// (backfill ranges are assumed reorg-proof), so its top must sit behind
	// the reorg margin; the live plane owns the unsafe head.
	const tipFirstAnchor = Math.max(0, chainTip - TIP_FIRST_REORG_MARGIN);
	if (
		tipFirst &&
		needsPopulation &&
		tipFirstAnchor > 0 &&
		(deployStartBlock ?? 1) < tipFirstAnchor
	) {
		try {
			const historyWeight = await classifyOperationWeight(
				probeTargets,
				deployStartBlock ?? 1,
				tipFirstAnchor,
			);
			const op = await createSubgraphOperation(db, {
				subgraphId: result.subgraphId,
				subgraphName: name,
				accountId: accountId ?? null,
				kind: "backfill",
				fromBlock: deployStartBlock ?? 1,
				toBlock: tipFirstAnchor,
				weight: historyWeight.weight,
				estimatedEvents: historyWeight.estimatedEvents,
			});
			operationId = op.id;
			// Go live at the anchor only once the history op is secured: a
			// refused insert must leave the subgraph's status and cursor alone.
			await transitionSubgraph(
				db,
				result.subgraphId,
				["active", "reindexing", "error"],
				"active",
				{
					last_processed_block: tipFirstAnchor,
					...CLEAR_HALT,
				},
			);
			reindexEstimatedEvents = historyWeight.estimatedEvents ?? undefined;
			tipFirstHistory = {
				from: deployStartBlock ?? 1,
				to: tipFirstAnchor,
				operationId: op.id,
			};
		} catch (err) {
			if (isActiveSubgraphOperationConflict(err)) {
				return c.json(
					{
						error: `A reindex or backfill is already running for "${name}". Wait for it to complete.`,
						code: "OPERATION_IN_PROGRESS",
					},
					409,
				);
			}
			throw err;
		}
	} else if (needsPopulation) {
		try {
			const populationWeight = await classifyOperationWeight(
				probeTargets,
				deployStartBlock ?? 1,
				chainTip > 0 ? chainTip : Number.MAX_SAFE_INTEGER,
			);
			const operation = await createSubgraphOperation(db, {
				subgraphId: result.subgraphId,
				subgraphName: name,
				accountId: accountId ?? null,
				kind: "reindex",
				fromBlock: deployStartBlock,
				toBlock: chainTip > 0 ? chainTip : undefined,
				weight: populationWeight.weight,
				estimatedEvents: populationWeight.estimatedEvents,
			});
			operationId = operation.id;
			reindexEstimatedEvents = populationWeight.estimatedEvents ?? undefined;
			await transitionSubgraph(
				db,
				result.subgraphId,
				["active", "reindexing", "error"],
				"reindexing",
				FRESH_REINDEX,
			);
		} catch (err) {
			if (isActiveSubgraphOperationConflict(err)) {
				return c.json(
					{
						error: `A reindex or backfill is already running for "${name}". Wait for it to complete.`,
						code: "OPERATION_IN_PROGRESS",
					},
					409,
				);
			}
			throw err;
		}
	}

	// A redeploy is how a halted subgraph resumes when it needs no rebuild:
	// back to `active`, and catch-up picks up from its cursor.
	if (existing?.status === "error" && !needsPopulation) {
		await transitionSubgraph(
			db,
			result.subgraphId,
			["error"],
			"active",
			CLEAR_HALT,
		);
	}

	const status = result.action === "created" ? 201 : 200;
	return c.json(
		{
			action: result.action,
			subgraphId: result.subgraphId,
			version: result.version,
			...(result.pin ? { pin: result.pin } : {}),
			verification,
			start_block: deployStartBlock,
			...(tipFirstHistory
				? { live_from: tipFirstAnchor, history: tipFirstHistory }
				: {}),
			message: `Subgraph "${name}" ${result.action}`,
			...(printFieldWarnings.length > 0 || (result.warnings?.length ?? 0) > 0
				? { warnings: [...printFieldWarnings, ...(result.warnings ?? [])] }
				: {}),
			...(result.diff ? { diff: result.diff } : {}),
			...(result.action === "created" || result.action === "reindexed"
				? {
						reindexStarted: true,
						operationId,
						...(reindexEstimatedEvents != null
							? { estimatedEvents: reindexEstimatedEvents }
							: {}),
					}
				: {}),
		},
		status,
	);
}

// Declared before any `/:subgraphName/...` route so Hono doesn't treat
// "bundle" as a subgraph name.

const VALID_ORIGINS = new Set(["cli", "mcp", "session"]);
function readSubgraphOrigin(c: {
	req: { header(name: string): string | undefined };
}): string {
	const raw = c.req.header("x-sl-origin")?.toLowerCase() ?? "unknown";
	return VALID_ORIGINS.has(raw) ? raw : "unknown";
}

app.post("/bundle", async (c) => {
	const origin = readSubgraphOrigin(c);

	let body: { code?: unknown };
	try {
		body = (await c.req.json()) as { code?: unknown };
	} catch {
		throw new InvalidJSONError();
	}
	if (typeof body.code !== "string" || body.code.length === 0) {
		return c.json({ error: "Missing `code` string in body" }, 400);
	}

	try {
		const bundled = await bundleSubgraphCode(body.code);
		const bundleSize = Buffer.byteLength(bundled.handlerCode, "utf8");
		logger.info("Subgraph bundled", {
			origin,
			name: bundled.name,
			bundleSize,
			ok: true,
		});
		return c.json({
			ok: true,
			name: bundled.name,
			description: bundled.description ?? null,
			sources: bundled.sources,
			schema: bundled.schema,
			handlerCode: bundled.handlerCode,
			sourceCode: body.code,
			bundleSize,
		});
	} catch (err) {
		if (err instanceof BundleSizeError) {
			logger.warn("Subgraph bundle rejected: too large", {
				origin,
				actualBytes: err.actualBytes,
				maxBytes: err.maxBytes,
			});
			return c.json(
				{
					ok: false,
					error: err.message,
					code: "BUNDLE_TOO_LARGE",
					actualBytes: err.actualBytes,
					maxBytes: err.maxBytes,
				},
				413,
			);
		}
		const message = err instanceof Error ? err.message : String(err);
		logger.warn("Subgraph bundle failed", { origin, error: message });
		return c.json({ ok: false, error: message, code: "BUNDLE_FAILED" }, 400);
	}
});

function readsState(subgraph: Subgraph): boolean {
	return hasStateSource(
		subgraph.definition as Pick<SubgraphDefinition, "sources">,
	);
}

function refuseStateSubgraphWithoutPlan(
	c: Context,
	subgraph: Subgraph,
): Response | null {
	return readsState(subgraph) ? refuseWithoutContractStatePlan(c) : null;
}

export const PLAN_LAPSE_HALT_REASON =
	"The Contract state plan ended. Resubscribe, then redeploy.";

app.post("/plan-lapse", async (c) => {
	const refusal = refuseCustomerRequest(c);
	if (refusal) return refusal;
	const db = getDb();
	const accountId = isSharedSubgraphStack()
		? requireSharedAccountId(c)
		: undefined;
	const stateSubgraphs = (await listSubgraphs(db, accountId)).filter(
		readsState,
	);
	for (const subgraph of stateSubgraphs) {
		const halted = await transitionSubgraph(
			db,
			subgraph.id,
			["active", "reindexing"],
			"error",
			{ last_error: PLAN_LAPSE_HALT_REASON, last_error_at: new Date() },
		);
		if (halted) await requestSubgraphOperationsCancelForDelete(db, subgraph.id);
	}
	const stopped = (await listSubgraphs(db, accountId))
		.filter(
			(s) =>
				readsState(s) &&
				s.status === "error" &&
				s.last_error === PLAN_LAPSE_HALT_REASON,
		)
		.map((s) => s.name);
	return c.json({ stopped });
});

app.post("/:subgraphName/reindex", async (c) => {
	const { subgraphName } = c.req.param();
	const body = await c.req.json().catch(() => ({}));

	// Reindex drops the whole schema, so the walk range is also the only data
	// that survives it — a narrower walk destroys everything outside the range
	// instead of scoping the work to it (f079). Reject the range loudly rather
	// than ignoring it; silently ignoring a supplied range is how the
	// destructive version shipped looking safe. Checked before the subgraph is
	// resolved: it is a request-shape rule, true of every subgraph.
	if (body.fromBlock !== undefined || body.toBlock !== undefined) {
		return c.json(
			{
				error:
					"Ranged reindex is not supported — reindex always drops and rebuilds the whole subgraph. Use `backfill` to process a specific block range.",
				code: "REINDEX_RANGE_NOT_SUPPORTED",
			},
			400,
		);
	}

	const subgraph = await resolveSubgraph(c, subgraphName);
	const refusal = refuseStateSubgraphWithoutPlan(c, subgraph);
	if (refusal) return refusal;
	const db = getDb();
	const chainTip = await getChainTip();
	const reindexFromBlock = toBlockNumber(subgraph.start_block) ?? 1;
	if (
		isSharedSubgraphStack() &&
		chainTip > 0 &&
		chainTip - reindexFromBlock > SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks
	) {
		return c.json(
			{
				error: `Shared subgraphs can reindex at most ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks} blocks (requested ${chainTip - reindexFromBlock} blocks from ${reindexFromBlock} to ${chainTip})`,
				code: "SHARED_BACKFILL_LIMIT",
				maxBackfillBlocks: SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks,
				fromBlock: reindexFromBlock,
				toBlock: chainTip,
				hint: "Redeploy with a newer startBlock or upgrade to a dedicated stack (--dedicated) for full-history reindexes.",
			},
			422,
		);
	}

	try {
		const reindexWeight = await classifyOperationWeight(
			parseProbeTargets(subgraph.sparse_probe_targets),
			1,
			chainTip,
		);
		const operation = await createSubgraphOperation(db, {
			subgraphId: subgraph.id,
			subgraphName,
			accountId: subgraph.account_id,
			kind: "reindex",
			weight: reindexWeight.weight,
			estimatedEvents: reindexWeight.estimatedEvents,
		});
		await transitionSubgraph(
			db,
			subgraph.id,
			["active", "reindexing", "error"],
			"reindexing",
			FRESH_REINDEX,
		);

		return c.json({
			message: `Reindex queued for subgraph "${subgraphName}"`,
			fromBlock: reindexFromBlock,
			toBlock: "chain tip",
			operationId: operation.id,
			status: "queued",
		});
	} catch (err) {
		if (isActiveSubgraphOperationConflict(err)) {
			return c.json(
				{
					error: `A reindex or backfill is already running for "${subgraphName}". Wait for it to complete.`,
					code: "OPERATION_IN_PROGRESS",
				},
				409,
			);
		}
		throw err;
	}
});

app.post("/:subgraphName/stop", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const db = getDb();
	const operation = await requestSubgraphOperationCancel(db, subgraph.id);
	if (!operation) {
		return c.json(
			{
				error: `No active operation found for "${subgraphName}"`,
				code: "NO_OPERATION",
			},
			404,
		);
	}

	return c.json({
		message: `Stop requested for "${subgraphName}"`,
		operationId: operation.id,
		status: "cancel_requested",
	});
});

/** Mark a subgraph `error` with a reason. The workload host calls this (with
 *  the stack's instance token, over loopback) for a subgraph whose handler
 *  keeps stalling or OOM-killing the processor: customer code does not get to
 *  report its own health, and the processor skips non-`active` subgraphs, so
 *  this ends the restart loop. Its queued/running operations are cancelled
 *  too: a halted reindex would otherwise resume on the next processor start and
 *  wedge it again. A redeploy or reindex brings the subgraph back. */
app.post("/:subgraphName/halt", async (c) => {
	const refusal = refuseCustomerRequest(c);
	if (refusal) return refusal;
	const { subgraphName } = c.req.param();
	const body = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});
	const reason =
		typeof body?.reason === "string" ? body.reason.trim().slice(0, 500) : "";
	if (!reason) {
		return c.json({ error: "body must be { reason: string }" }, 400);
	}

	const db = getDb();
	const accountId = isSharedSubgraphStack()
		? requireSharedAccountId(c)
		: undefined;
	const subgraph = await getSubgraph(db, subgraphName, accountId);
	if (!subgraph) throw new SubgraphNotFoundError(subgraphName);

	await transitionSubgraph(
		db,
		subgraph.id,
		["active", "reindexing", "error"],
		"error",
		{ last_error: reason, last_error_at: new Date() },
	);
	await requestSubgraphOperationsCancelForDelete(db, subgraph.id);

	return c.json({ message: `Subgraph "${subgraphName}" halted`, reason });
});

app.post("/:subgraphName/backfill", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);
	const refusal = refuseStateSubgraphWithoutPlan(c, subgraph);
	if (refusal) return refusal;

	const body = await c.req.json().catch(() => ({}));
	const { fromBlock, toBlock } = parseBackfillRange(body, await getChainTip());
	if (
		isSharedSubgraphStack() &&
		toBlock - fromBlock > SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks
	) {
		return c.json(
			{
				error: `Shared subgraphs can backfill at most ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks} blocks per operation (requested ${toBlock - fromBlock} blocks from ${fromBlock} to ${toBlock})`,
				code: "SHARED_BACKFILL_LIMIT",
				maxBackfillBlocks: SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks,
				fromBlock,
				toBlock,
				hint: `Narrow the range to at most ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks} blocks or upgrade to a dedicated stack (--dedicated).`,
			},
			422,
		);
	}
	const db = getDb();

	// Backfill re-runs blocks the live walk already processed; delta handlers
	// (ctx.increment / update, findOne read-modify-writes) double-apply on those heights.
	if (hasNonReplayableWrites(subgraph.handler_code)) {
		return c.json(
			{
				error:
					"This subgraph's handlers apply deltas (ctx.increment / ctx.update) or read-modify-write rows (ctx.findOne / ctx.findMany); a backfill would re-run processed blocks and double-count. Use reindex for a clean rebuild instead.",
				code: "BACKFILL_NON_REPLAYABLE_HANDLER",
			},
			422,
		);
	}

	try {
		const backfillWeight = await classifyOperationWeight(
			parseProbeTargets(subgraph.sparse_probe_targets),
			fromBlock,
			toBlock,
		);
		const operation = await createSubgraphOperation(db, {
			subgraphId: subgraph.id,
			subgraphName,
			accountId: subgraph.account_id,
			kind: "backfill",
			fromBlock,
			toBlock,
			weight: backfillWeight.weight,
			estimatedEvents: backfillWeight.estimatedEvents,
		});

		return c.json({
			message: `Backfill queued for subgraph "${subgraphName}"`,
			fromBlock,
			toBlock,
			operationId: operation.id,
			status: "queued",
		});
	} catch (err) {
		if (isActiveSubgraphOperationConflict(err)) {
			return c.json(
				{
					error: `A reindex or backfill is already running for "${subgraphName}". Wait for it to complete.`,
					code: "OPERATION_IN_PROGRESS",
				},
				409,
			);
		}
		throw err;
	}
});

export const DELETE_OPERATION_WAIT_MS = 5_000;

app.delete("/:subgraphName", async (c) => {
	const { subgraphName } = c.req.param();
	const sharedStack = isSharedSubgraphStack();
	const accountId = sharedStack ? requireSharedAccountId(c) : undefined;
	const subgraph = await resolveSubgraph(c, subgraphName);
	const force = c.req.query("force") === "true";

	const db = getDb();
	const cancelledOperations = await requestSubgraphOperationsCancelForDelete(
		db,
		subgraph.id,
	);
	if (cancelledOperations.length > 0) {
		logger.info("Cancelled subgraph operations before delete", {
			subgraph: subgraphName,
			count: cancelledOperations.length,
			force,
		});
		// Settle operations nobody is running (a queued one, or one whose runner
		// died and let its lock lapse) so a dead runner never costs a wait.
		await cancelOrphanedSubgraphOperations(db, subgraph.id);
		// Give a LIVE runner a short window to observe `cancel_requested` and
		// release its row + advisory locks. Without it, `DROP SCHEMA ... CASCADE`
		// can block behind the runner's open block transaction and the socket
		// times out into a 500 (the bug `sl subgraphs delete <name>` hit during
		// a reindex). The window stays under the idle timeout of every hop on the
		// way here: a hosted account's DELETE crosses the workload gateway, whose
		// Bun server closes idle sockets at 10s.
		const cleared = await waitForSubgraphOperationsClear(db, subgraph.id, {
			timeoutMs: DELETE_OPERATION_WAIT_MS,
			pollMs: 500,
		});
		if (!cleared) {
			// The lock may have lapsed while we waited; a still-live one is left
			// alone and the drop proceeds (it blocks only until that runner exits).
			await cancelOrphanedSubgraphOperations(db, subgraph.id);
			logger.warn(
				"Active operations did not clear within timeout; proceeding with DROP SCHEMA may block",
				{
					subgraph: subgraphName,
					force,
				},
			);
		}
	}

	const { deleteSubgraph } = await import(
		"@secondlayer/shared/db/queries/subgraphs"
	);
	await deleteSubgraph(db, subgraphName, accountId);

	if (!sharedStack) {
		if (subgraph.handler_path) {
			try {
				unlinkSync(subgraph.handler_path);
			} catch {}
		}
		await cache.refresh();
	}

	return c.json({ message: `Subgraph "${subgraphName}" deleted` });
});

const HEALTH_MAX_HOURS = 168;

const HEALTH_SNAPSHOT_COLUMNS = [
	"captured_at",
	"chain_tip",
	"last_processed_block",
	"rows_written_total",
	"total_errors",
	"total_processed",
] as const;

function parseHealthHours(
	raw: string | undefined,
	param: string,
	fallback = 24,
):
	| { ok: true; hours: number }
	| { ok: false; body: { error: string; code: string } } {
	const hours = raw === undefined ? fallback : Number(raw);
	if (!Number.isInteger(hours) || hours < 1 || hours > HEALTH_MAX_HOURS) {
		return {
			ok: false,
			body: {
				error: `${param} must be an integer from 1 to ${HEALTH_MAX_HOURS}`,
				code: "VALIDATION_ERROR",
			},
		};
	}
	return { ok: true, hours };
}

/** One extra hour back so the first bucket's delta has a baseline row. */
const healthSince = (hours: number, now: number): Date =>
	new Date(now - (hours + 1) * 3_600_000);

function summarizeHealth(
	snapshots: Parameters<typeof bucketHourly>[0],
	hours: number,
	now: number,
) {
	const buckets = bucketHourly(snapshots, hours, now);
	return {
		hours: buckets,
		errors24h: buckets.slice(-24).reduce((sum, b) => sum + b.errors, 0),
	};
}

app.get("/", async (c) => {
	const sharedStack = isSharedSubgraphStack();
	const accountId = sharedStack ? requireSharedAccountId(c) : undefined;
	const allSubgraphs = await resolveAllSubgraphs(c);

	const healthParam = c.req.query("health");
	let healthHours: number | null = null;
	if (healthParam !== undefined) {
		const parsed = parseHealthHours(healthParam, "health");
		if (!parsed.ok) return c.json(parsed.body, 400);
		healthHours = parsed.hours;
	}
	const now = Date.now();

	const db = getDb();
	let liveQuery = db
		.selectFrom("subgraphs")
		.select([
			"id",
			"start_block",
			"last_processed_block",
			"total_processed",
			"total_errors",
			"status",
			"reindex_from_block",
			"reindex_to_block",
			"last_error",
			"last_error_at",
			"billing_paused_code",
			"updated_at",
		]);
	if (sharedStack && accountId !== undefined) {
		liveQuery = liveQuery.where("account_id", "=", accountId);
	}
	const subgraphIds = allSubgraphs.map((v) => v.id);
	const [liveResult, chainTip, gapSummaries, sharedGapRows, healthSnapshots] =
		await Promise.all([
			liveQuery
				.execute()
				// biome-ignore lint/suspicious/noExplicitAny: fallback empty array
				.catch(() => [] as any[]),
			getChainTip(),
			sharedStack
				? Promise.resolve([])
				: getGapSummaryBySubgraph(db).catch(() => []),
			sharedStack && subgraphIds.length > 0
				? sql<{
						subgraph_id: string;
						gap_count: string;
						total_missing: string;
					}>`
					SELECT subgraph_id, COUNT(*) AS gap_count, COALESCE(SUM(gap_end - gap_start + 1), 0) AS total_missing
					FROM subgraph_gaps
					WHERE resolved_at IS NULL AND subgraph_id IN (${sql.join(subgraphIds)})
					GROUP BY subgraph_id
				`
						.execute(db)
						.then((r) => r.rows)
						.catch(() => [])
				: Promise.resolve([]),
			healthHours === null || allSubgraphs.length === 0
				? Promise.resolve([])
				: db
						.selectFrom("subgraph_health_snapshots")
						.select(["subgraph_id", ...HEALTH_SNAPSHOT_COLUMNS])
						.where("subgraph_id", "in", subgraphIds)
						.where("captured_at", ">=", healthSince(healthHours, now))
						.orderBy("subgraph_id")
						.orderBy("captured_at", "asc")
						.execute(),
		]);

	const snapshotsById = new Map<string, typeof healthSnapshots>();
	for (const snap of healthSnapshots) {
		const group = snapshotsById.get(snap.subgraph_id);
		if (group) group.push(snap);
		else snapshotsById.set(snap.subgraph_id, [snap]);
	}

	const liveStats = new Map<string, (typeof liveResult)[0]>();
	for (const r of liveResult) liveStats.set(r.id, r);

	const gapMap = new Map<
		string,
		{ gapCount: number; totalMissingBlocks: number }
	>();
	if (sharedStack) {
		for (const g of sharedGapRows) {
			gapMap.set(g.subgraph_id, {
				gapCount: Number(g.gap_count),
				totalMissingBlocks: Number(g.total_missing),
			});
		}
	} else {
		for (const g of gapSummaries) gapMap.set(g.subgraphName, g);
	}

	const rowCountMap = new Map<string, number>();
	try {
		const { rows } = await sql
			.raw(
				`SELECT schemaname, SUM(n_live_tup)::bigint AS total_rows FROM pg_stat_user_tables WHERE schemaname LIKE 'subgraph_%' GROUP BY schemaname`,
			)
			.execute(db);
		for (const r of rows as { schemaname: string; total_rows: string }[]) {
			rowCountMap.set(r.schemaname, Number(r.total_rows));
		}
	} catch {}

	return c.json({
		data: allSubgraphs.map((v) => {
			const live = liveStats.get(v.id);
			const gaps = gapMap.get(sharedStack ? v.id : v.name);
			const sync = buildSyncInfo(
				live ?? v,
				chainTip,
				{
					count: gaps?.gapCount ?? 0,
					totalMissingBlocks: gaps?.totalMissingBlocks ?? 0,
					ranges: [],
				},
				(gaps?.gapCount ?? 0) > 0 ? "gaps_detected" : "complete",
			);

			return {
				name: v.name,
				version: v.version,
				status: live?.status ?? v.status,
				lastProcessedBlock: sync.lastProcessedBlock,
				totalProcessed: live?.total_processed ?? v.total_processed,
				totalRows: rowCountMap.get(subgraphSchemaName(v)) ?? 0,
				totalErrors: live?.total_errors ?? v.total_errors,
				tables: Object.keys(getSubgraphSchema(v)),
				chainTip: sync.chainTip,
				sourceChainTip: sync.sourceChainTip,
				targetBlock: sync.targetBlock,
				progress: sync.progress,
				blocksRemaining: sync.blocksRemaining,
				syncMode: sync.mode,
				gapCount: gaps?.gapCount ?? 0,
				integrity: (gaps?.gapCount ?? 0) > 0 ? "gaps_detected" : "complete",
				lastError: live?.last_error ?? null,
				lastErrorAt: live?.last_error_at?.toISOString() ?? null,
				billingPausedCode: live?.billing_paused_code ?? null,
				updatedAt: (live?.updated_at ?? v.updated_at)?.toISOString() ?? null,
				createdAt: v.created_at.toISOString(),
				...(healthHours === null
					? {}
					: {
							health: summarizeHealth(
								snapshotsById.get(v.id) ?? [],
								healthHours,
								now,
							),
						}),
			};
		}),
	});
});

/**
 * The subgraph's active (queued/running) operation, mapped to the `opInfo`
 * shape `buildSyncInfo` consumes, plus the op's kind (drives the
 * `history_filling` integrity state). ONE shared implementation on purpose:
 * this logic was previously inlined only in `buildSubgraphDetailFromRow`, so
 * the authed `GET /:subgraphName` route (the one the CLI + dashboard hit)
 * never fetched ops at all — every ETA/queue/progress field silently vanished
 * from the surfaces customers actually watch during a reindex.
 */
export async function resolveActiveOpInfo(
	db: ReturnType<typeof getDb>,
	subgraphId: string,
): Promise<{
	opInfo?: {
		status: "queued" | "running";
		estimatedEvents: number | null;
		processedEvents: number | null;
		startedAt: Date | null;
		queuePosition: number | null;
		medianDurationSeconds?: number | null;
	};
	activeOpKind?: string;
}> {
	const recentOps = await listSubgraphOperations(db, subgraphId);
	const activeOp = recentOps.find(
		(o) => o.status === "queued" || o.status === "running",
	);
	if (!activeOp) return {};
	return {
		opInfo: {
			status: activeOp.status as "queued" | "running",
			estimatedEvents:
				activeOp.estimated_events == null
					? null
					: Number(activeOp.estimated_events),
			processedEvents:
				activeOp.processed_events == null
					? null
					: Number(activeOp.processed_events),
			startedAt: activeOp.started_at,
			queuePosition:
				activeOp.status === "queued"
					? await getOperationQueuePosition(db, activeOp.id)
					: null,
			medianDurationSeconds:
				activeOp.status === "queued"
					? await getRecentOperationMedianDuration(
							db,
							(activeOp.weight as "light" | "heavy") ?? "heavy",
						)
					: null,
		},
		activeOpKind: activeOp.kind,
	};
}

async function buildSubgraphDetailPayload(
	c: Context,
	subgraphName: string,
): Promise<SubgraphDetail> {
	return buildSubgraphDetailFromRow(await resolveSubgraph(c, subgraphName));
}

/**
 * Per-table row estimates and on-disk bytes from ONE catalog query, so a
 * detail read costs the same at 100 rows and 100M rows. `n_live_tup` is the
 * planner's estimate (autovacuum keeps it close); exact counts stay on the
 * `/count` endpoints. A table the catalog reports as 0 gets a bounded exact
 * probe, because a fresh table that autovacuum hasn't visited yet would
 * otherwise read as empty and trip the empty-mapping health flag.
 */
const EMPTY_ESTIMATE_PROBE_LIMIT = 1000;

async function readTableStats(
	subgraph: Subgraph,
	tableNames: string[],
): Promise<{
	rowCounts: Map<string, number>;
	storageBytes: Map<string, number> | null;
}> {
	const sn = subgraphSchemaName(subgraph);
	const rowCounts = new Map<string, number>();
	let storageBytes: Map<string, number> | null = null;
	try {
		const rows = await query(
			subgraph,
			"SELECT relname, GREATEST(n_live_tup, 0)::bigint AS rows, pg_total_relation_size(relid)::bigint AS bytes FROM pg_stat_user_tables WHERE schemaname = $1",
			[sn],
		);
		storageBytes = new Map();
		for (const r of rows) {
			const name = String(r.relname);
			rowCounts.set(name, Number(r.rows));
			storageBytes.set(name, Number(r.bytes));
		}
	} catch {}
	await Promise.all(
		tableNames
			.filter((name) => !rowCounts.get(name))
			.map(async (name) => {
				try {
					const r = await query(
						subgraph,
						`SELECT COUNT(*) AS count FROM (SELECT 1 FROM ${ident(sn)}.${ident(name)} LIMIT ${EMPTY_ESTIMATE_PROBE_LIMIT}) probe`,
					);
					rowCounts.set(name, Number.parseInt(String(r[0]?.count ?? 0), 10));
				} catch {
					rowCounts.set(name, 0);
				}
			}),
	);
	return { rowCounts, storageBytes };
}

export async function buildSubgraphDetailFromRow(
	subgraph: Subgraph,
): Promise<SubgraphDetail> {
	const subgraphName = subgraph.name;
	const subgraphSchema = getSubgraphSchema(subgraph);
	const tables: SubgraphDetail["tables"] = {};

	const schemaEntries = Object.entries(subgraphSchema);
	const db = getDb();
	const [{ rowCounts }, liveRow, chainTip, gapResult] = await Promise.all([
		readTableStats(
			subgraph,
			schemaEntries.map(([tableName]) => tableName),
		),
		db
			.selectFrom("subgraphs")
			.select([
				"start_block",
				"last_processed_block",
				"total_processed",
				"total_errors",
				"status",
				"last_error",
				"last_error_at",
				"billing_paused_code",
				"updated_at",
				"reindex_from_block",
				"reindex_to_block",
			])
			.where("id", "=", subgraph.id)
			.executeTakeFirst()
			.catch(() => null),
		getChainTip(),
		findSubgraphGaps(db, subgraph.id, {
			limit: 10,
			unresolvedOnly: true,
		}).catch(() => ({ gaps: [], total: 0 })),
	]);

	for (let i = 0; i < schemaEntries.length; i++) {
		const [tableName, tableDef] = schemaEntries[i];
		const rowCount = rowCounts.get(tableName) ?? 0;
		const columns: SubgraphDetail["tables"][string]["columns"] = {};
		for (const [colName, col] of Object.entries(tableDef.columns)) {
			columns[colName] = {
				type: col.type,
				...(col.nullable && { nullable: true }),
				...(col.indexed && { indexed: true }),
				...(col.search && { searchable: true }),
				...(col.default !== undefined && { default: col.default }),
			};
		}
		columns._id = { type: "serial" };
		columns._block_height = { type: "bigint" };
		columns._tx_id = { type: "text" };
		columns._created_at = { type: "timestamp" };

		tables[tableName] = {
			endpoint: `/v1/subgraphs/${subgraphName}/${tableName}`,
			columns,
			rowCount,
			example: `/v1/subgraphs/${subgraphName}/${tableName}?_sort=_block_height&_order=desc&_limit=10`,
			...(tableDef.indexes && { indexes: tableDef.indexes }),
			...(tableDef.uniqueKeys && { uniqueKeys: tableDef.uniqueKeys }),
		};
	}

	const live = liveRow ?? subgraph;
	const totalProcessed = live.total_processed;
	const totalErrors = live.total_errors;
	const errorRate = totalProcessed > 0 ? totalErrors / totalProcessed : 0;
	const totalRows = Object.values(tables).reduce(
		(sum, t) => sum + (t.rowCount ?? 0),
		0,
	);
	const totalMissingBlocks = gapResult.gaps.reduce((sum, g) => sum + g.size, 0);
	const hasGaps = gapResult.total > 0;
	const { opInfo, activeOpKind } = await resolveActiveOpInfo(db, subgraph.id);
	const sync = buildSyncInfo(
		live,
		chainTip,
		{
			count: gapResult.total,
			totalMissingBlocks,
			ranges: gapResult.gaps.map((g) => ({
				start: g.gapStart,
				end: g.gapEnd,
				size: g.size,
				reason: g.reason,
			})),
		},
		// An active history fill ALWAYS reads as history_filling — a clean
		// tip-first fill records no gap rows, but the history is still absent.
		activeOpKind === "backfill"
			? "history_filling"
			: hasGaps
				? "gaps_detected"
				: "complete",
		opInfo,
	) as SubgraphDetail["sync"];

	const def = subgraph.definition as Record<string, unknown> | null;
	const sources = def?.sources as Record<string, unknown> | undefined;
	const description =
		typeof def?.description === "string" ? def.description : undefined;

	return {
		name: subgraph.name,
		version: subgraph.version,
		schemaHash: subgraph.schema_hash,
		pin: subgraph.pin ?? null,
		verification: subgraph.verification ?? null,
		status: live.status,
		lastProcessedBlock: sync.lastProcessedBlock,
		...(description && { description }),
		...(sources && { sources }),
		...(def && { definition: def }),
		health: {
			totalProcessed,
			totalErrors,
			errorRate: Number.parseFloat(errorRate.toFixed(4)),
			lastError: live.last_error ?? null,
			lastErrorAt: live.last_error_at?.toISOString() ?? null,
			billingPausedCode: live.billing_paused_code ?? null,
			emptyMapping: isEmptyMappingHealth({ totalProcessed, totalRows }),
		},
		sync,
		tables,
		createdAt: subgraph.created_at.toISOString(),
		updatedAt:
			live.updated_at?.toISOString() ?? subgraph.updated_at.toISOString(),
	};
}

export function readSpecOptions(c: {
	req: {
		url: string;
		query(name: string): string | undefined;
		header(name: string): string | undefined;
	};
}): SubgraphSpecOptions {
	const server = c.req.query("server");
	if (server) return { serverUrl: server };
	const url = new URL(c.req.url);
	const proto =
		c.req.header("x-forwarded-proto") ?? url.protocol.replace(":", "");
	return { serverUrl: `${proto}://${url.host}` };
}

app.get("/:subgraphName/openapi.json", async (c) => {
	const { subgraphName } = c.req.param();
	const detail = await buildSubgraphDetailPayload(c, subgraphName);
	const { generateSubgraphOpenApi } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	return c.json(generateSubgraphOpenApi(detail, readSpecOptions(c)));
});

app.get("/:subgraphName/schema.json", async (c) => {
	const { subgraphName } = c.req.param();
	const detail = await buildSubgraphDetailPayload(c, subgraphName);
	const { generateSubgraphAgentSchema } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	return c.json(generateSubgraphAgentSchema(detail, readSpecOptions(c)));
});

app.get("/:subgraphName/docs.md", async (c) => {
	const { subgraphName } = c.req.param();
	const detail = await buildSubgraphDetailPayload(c, subgraphName);
	const { generateSubgraphMarkdown } = await import(
		"@secondlayer/shared/subgraphs/spec"
	);
	const markdown = generateSubgraphMarkdown(detail, readSpecOptions(c));
	return c.text(markdown, 200, {
		"Content-Type": "text/markdown; charset=utf-8",
	});
});

app.get("/:subgraphName", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const subgraphSchema = getSubgraphSchema(subgraph);
	// biome-ignore lint/suspicious/noExplicitAny: dynamic schema shape
	const tables: Record<string, any> = {};

	const schemaEntries = Object.entries(subgraphSchema);

	const db = getDb();
	const [
		{ rowCounts, storageBytes: storageByTable },
		liveRow,
		chainTip,
		gapResult,
		activeOpResult,
		violationCount,
	] = await Promise.all([
		readTableStats(
			subgraph,
			schemaEntries.map(([tableName]) => tableName),
		),
		db
			.selectFrom("subgraphs")
			.select([
				"start_block",
				"last_processed_block",
				"total_processed",
				"total_errors",
				"status",
				"last_error",
				"last_error_at",
				"billing_paused_code",
				"updated_at",
				"reindex_from_block",
				"reindex_to_block",
			])
			.where("id", "=", subgraph.id)
			.executeTakeFirst()
			.catch(() => null),
		getChainTip(),
		findSubgraphGaps(db, subgraph.id, {
			limit: 10,
			unresolvedOnly: true,
		}).catch(() => ({ gaps: [], total: 0 })),
		resolveActiveOpInfo(db, subgraph.id).catch(
			() => ({}) as Awaited<ReturnType<typeof resolveActiveOpInfo>>,
		),
		db
			.selectFrom("subgraph_violations")
			.select(db.fn.countAll<string>().as("count"))
			.where("subgraph_id", "=", subgraph.id)
			.executeTakeFirst()
			.then((r) => Number(r?.count ?? 0))
			.catch(() => 0),
	]);
	const totalStorageBytes = [...(storageByTable?.values() ?? [])].reduce(
		(a, b) => a + b,
		0,
	);

	for (let i = 0; i < schemaEntries.length; i++) {
		const [tableName, tableDef] = schemaEntries[i];
		const rowCount = rowCounts.get(tableName) ?? 0;

		// biome-ignore lint/suspicious/noExplicitAny: dynamic column shape
		const columns: Record<string, any> = {};
		for (const [colName, col] of Object.entries(tableDef.columns)) {
			columns[colName] = {
				type: col.type,
				...(col.nullable && { nullable: true }),
				...(col.indexed && { indexed: true }),
				...(col.search && { searchable: true }),
				...(col.default !== undefined && { default: col.default }),
			};
		}
		columns._id = { type: "serial" };
		columns._block_height = { type: "bigint" };
		columns._tx_id = { type: "text" };
		columns._created_at = { type: "timestamp" };

		tables[tableName] = {
			endpoint: `/v1/subgraphs/${subgraphName}/${tableName}`,
			columns,
			rowCount,
			...(storageByTable?.has(tableName) && {
				storageBytes: storageByTable.get(tableName),
			}),
			example: `/v1/subgraphs/${subgraphName}/${tableName}?_sort=_block_height&_order=desc&_limit=10`,
			...(tableDef.indexes && { indexes: tableDef.indexes }),
			...(tableDef.uniqueKeys && { uniqueKeys: tableDef.uniqueKeys }),
		};
	}

	const live = liveRow ?? subgraph;
	const totalProcessed = live.total_processed;
	const totalErrors = live.total_errors;
	const errorRate = totalProcessed > 0 ? totalErrors / totalProcessed : 0;
	const totalRows = Object.values(tables).reduce(
		(sum, t) => sum + (t.rowCount ?? 0),
		0,
	);

	const totalMissingBlocks = gapResult.gaps.reduce((sum, g) => sum + g.size, 0);
	const hasGaps = gapResult.total > 0;
	const sync = buildSyncInfo(
		live,
		chainTip,
		{
			count: gapResult.total,
			totalMissingBlocks,
			ranges: gapResult.gaps.map((g) => ({
				start: g.gapStart,
				end: g.gapEnd,
				size: g.size,
				reason: g.reason,
			})),
		},
		activeOpResult.activeOpKind === "backfill"
			? "history_filling"
			: hasGaps
				? "gaps_detected"
				: "complete",
		activeOpResult.opInfo,
	);

	const def = subgraph.definition as Record<string, unknown> | null;
	const sources = def?.sources ?? null;
	const description = def?.description ?? null;

	return c.json({
		name: subgraph.name,
		version: subgraph.version,
		schemaHash: subgraph.schema_hash,
		pin: subgraph.pin ?? null,
		verification: subgraph.verification ?? null,
		status: live.status,
		lastProcessedBlock: sync.lastProcessedBlock,
		...(description && { description }),
		...(sources && { sources }),
		definition: def,
		health: {
			totalProcessed,
			totalErrors,
			errorRate: Number.parseFloat(errorRate.toFixed(4)),
			lastError: live.last_error ?? null,
			lastErrorAt: live.last_error_at?.toISOString() ?? null,
			billingPausedCode: live.billing_paused_code ?? null,
			emptyMapping: isEmptyMappingHealth({ totalProcessed, totalRows }),
			violationCount,
		},
		sync,
		tables,
		...(storageByTable && { storageBytes: totalStorageBytes }),
		createdAt: subgraph.created_at.toISOString(),
		updatedAt:
			live.updated_at?.toISOString() ?? subgraph.updated_at.toISOString(),
	});
});

app.get("/:subgraphName/source", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const db = getDb();
	const row = await db
		.selectFrom("subgraphs")
		.select([
			"source_code",
			"handler_code",
			"pin",
			"pin_preimage",
			"updated_at",
		])
		.where("id", "=", subgraph.id)
		.executeTakeFirst();
	const replayInputs = {
		handlerCode: row?.handler_code ?? null,
		pin: row?.pin ?? null,
		pinPreimage: row?.pin_preimage ?? null,
	};

	if (!row || row.source_code === null) {
		return c.json({
			name: subgraph.name,
			version: subgraph.version,
			sourceCode: null,
			...replayInputs,
			readOnly: true,
			reason: "deployed before source-capture — redeploy to enable chat edits",
			updatedAt: (row?.updated_at ?? subgraph.updated_at).toISOString(),
		});
	}

	return c.json({
		name: subgraph.name,
		version: subgraph.version,
		sourceCode: row.source_code,
		...replayInputs,
		readOnly: false,
		updatedAt: row.updated_at.toISOString(),
	});
});

app.get("/:subgraphName/gaps", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const db = getDb();
	const params = c.req.query();
	const limit = clampLimit(params._limit, 50, MAX_LIMIT);
	const offset = clampOffset(params._offset);
	const resolvedParam = params.resolved;
	const unresolvedOnly =
		resolvedParam === "true" ? false : resolvedParam !== "all";

	const [result, totalMissing] = await Promise.all([
		findSubgraphGaps(db, subgraph.id, {
			limit,
			offset,
			unresolvedOnly: resolvedParam === "all" ? false : unresolvedOnly,
		}),
		countSubgraphMissingBlocks(db, subgraph.id),
	]);

	return c.json({
		data: result.gaps.map((g) => ({
			start: g.gapStart,
			end: g.gapEnd,
			size: g.size,
			reason: g.reason,
			detectedAt: g.detectedAt.toISOString(),
			resolvedAt: g.resolvedAt?.toISOString() ?? null,
		})),
		meta: {
			total: result.total,
			totalMissingBlocks: totalMissing,
			limit,
			offset,
		},
	});
});

// Declared before `/:subgraphName/:tableName` so neither word is captured
// as a table name.

app.get("/:subgraphName/health", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const parsed = parseHealthHours(c.req.query("hours"), "hours");
	if (!parsed.ok) return c.json(parsed.body, 400);
	const hours = parsed.hours;

	const now = Date.now();
	const db = getDb();
	const snapshots = await db
		.selectFrom("subgraph_health_snapshots")
		.select(HEALTH_SNAPSHOT_COLUMNS)
		.where("subgraph_id", "=", subgraph.id)
		.where("captured_at", ">=", healthSince(hours, now))
		.orderBy("captured_at", "asc")
		.execute();

	return c.json(summarizeHealth(snapshots, hours, now));
});

app.get("/:subgraphName/errors", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const limit = clampLimit(c.req.query("limit"), 20, 50);

	const rows = await getDb()
		.selectFrom("subgraph_error_groups")
		.selectAll()
		.where("subgraph_id", "=", subgraph.id)
		.orderBy("count", "desc")
		.limit(limit)
		.execute();

	return c.json({
		data: rows.map((r) => ({
			message: r.message,
			frame: r.frame,
			eventType: r.event_type,
			sourceName: r.source_name,
			count: Number(r.count),
			sampleTxId: r.sample_tx_id,
			sampleBlockHeight:
				r.sample_block_height === null ? null : Number(r.sample_block_height),
			firstSeen: r.first_seen.toISOString(),
			lastSeen: r.last_seen.toISOString(),
		})),
	});
});

// One call for the dashboard's "Recent rows". Declared before
// `/:subgraphName/:tableName` so "recent" is never captured as a table name.

const RECENT_ROWS = 20;

app.get("/:subgraphName/recent", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const tables = Object.keys(getSubgraphSchema(subgraph));
	if (tables.length === 0) return c.json({ data: [] });
	const schema = ident(subgraphSchemaName(subgraph));

	const params: unknown[] = [];
	const perTable = tables.map((table) => {
		params.push(table);
		return `(SELECT $${params.length}::text AS "t", "_id", "_block_height" FROM ${schema}.${ident(table)} ORDER BY "_block_height" DESC, "_id" DESC LIMIT ${RECENT_ROWS})`;
	});
	const newest = await query(
		subgraph,
		`SELECT "t", "_id" FROM (${perTable.join(" UNION ALL ")}) AS u ORDER BY "_block_height" DESC, "_id" DESC LIMIT ${RECENT_ROWS}`,
		params,
	);

	// The rows come from `SELECT *` through the same driver as the /v1 row
	// read, so every column serializes exactly as it does there.
	const idsByTable = new Map<string, string[]>();
	for (const { t, _id } of newest) {
		const ids = idsByTable.get(t) ?? [];
		ids.push(String(_id));
		idsByTable.set(t, ids);
	}
	const rowsByKey = new Map<string, Record<string, unknown>>();
	await Promise.all(
		[...idsByTable].map(async ([table, ids]) => {
			const rows = await query(
				subgraph,
				`SELECT * FROM ${schema}.${ident(table)} WHERE "_id" = ANY($1::bigint[])`,
				[ids],
			);
			for (const row of rows) rowsByKey.set(`${table}:${row._id}`, row);
		}),
	);

	return c.json({
		data: newest.flatMap(({ t, _id }) => {
			const row = rowsByKey.get(`${t}:${_id}`);
			return row ? [{ table: t as string, row }] : [];
		}),
	});
});

// Declared before `/:subgraphName/:tableName` so "violations" is never
// captured as a table name.

app.get("/:subgraphName/violations", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);

	const db = getDb();
	const limit = clampLimit(c.req.query("limit"), 50, 100);

	const rows = await db
		.selectFrom("subgraph_violations")
		.select([
			"id",
			"subgraph_name",
			"source_name",
			"block_height",
			"tx_id",
			"reason",
			"sample_payload",
			"seen_at",
		])
		.where("subgraph_id", "=", subgraph.id)
		.orderBy("seen_at", "desc")
		.limit(limit)
		.execute();

	const countRow = await db
		.selectFrom("subgraph_violations")
		.select(db.fn.countAll<string>().as("count"))
		.where("subgraph_id", "=", subgraph.id)
		.executeTakeFirst();

	return c.json({
		data: rows.map((r) => ({
			id: r.id,
			sourceName: r.source_name,
			blockHeight: Number(r.block_height),
			txId: r.tx_id,
			reason: r.reason,
			samplePayload: r.sample_payload,
			seenAt:
				r.seen_at instanceof Date ? r.seen_at.toISOString() : String(r.seen_at),
		})),
		meta: {
			total: Number(countRow?.count ?? 0),
			limit,
		},
	});
});

/**
 * Fraction complete for a tracked operation, or null when nothing has been
 * reported yet. Ordered most- to least-precise:
 *
 *  1. Event counts, when the enqueue-time estimate exists (sparse ops) — the
 *     block fraction is meaningless when most heights are skipped.
 *  2. `processed_blocks`, which only the terminal writers set.
 *  3. `cursor_block`, the per-block commit checkpoint. This is the ONLY live
 *     signal a running backfill produces: it never writes `processed_events`
 *     (that flush is on the reindex path) and `processed_blocks` lands at
 *     completion, so without this fallback every in-flight backfill reports
 *     `progress: null` for its whole duration.
 */
export function deriveOperationProgress(
	op: SubgraphOperation,
	fromBlock: number,
	totalBlocks: number,
): number | null {
	if (op.status === "completed") return 1;

	const estimated =
		op.estimated_events == null ? null : Number(op.estimated_events);
	const processedEvents =
		op.processed_events == null ? null : Number(op.processed_events);
	if (estimated != null && estimated > 0 && processedEvents != null) {
		return Math.min(1, processedEvents / estimated);
	}
	if (totalBlocks <= 0) return null;
	if (op.processed_blocks != null) {
		return Math.min(1, Math.max(0, op.processed_blocks / totalBlocks));
	}
	if (op.cursor_block != null) {
		// The cursor is the last *committed* height, so it counts inclusively.
		// It can sit below `fromBlock` on a resumed op whose checkpoint predates
		// the range — clamp rather than report negative progress.
		const covered = Number(op.cursor_block) - fromBlock + 1;
		return Math.min(1, Math.max(0, covered / totalBlocks));
	}
	return null;
}

function toOperationResponse(
	op: SubgraphOperation,
	chainTip: number,
	queuePosition?: number | null,
) {
	const from = op.from_block ?? 1;
	const to = op.to_block ?? chainTip;
	const total = to - from + 1;
	const estimated =
		op.estimated_events == null ? null : Number(op.estimated_events);
	const processedEvents =
		op.processed_events == null ? null : Number(op.processed_events);
	const progress = deriveOperationProgress(op, from, total);
	return {
		id: op.id,
		subgraphName: op.subgraph_name,
		kind: op.kind,
		status: op.status,
		weight: op.weight,
		fromBlock: op.from_block,
		toBlock: op.to_block,
		processedBlocks: op.processed_blocks,
		cursorBlock: op.cursor_block == null ? null : Number(op.cursor_block),
		estimatedEvents: estimated,
		processedEvents,
		progress,
		...(queuePosition != null ? { queuePosition } : {}),
		error: op.error,
		startedAt: op.started_at?.toISOString() ?? null,
		finishedAt: op.finished_at?.toISOString() ?? null,
		createdAt: op.created_at.toISOString(),
		updatedAt: op.updated_at.toISOString(),
	};
}

app.get("/:subgraphName/operations", async (c) => {
	const { subgraphName } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);
	const db = getDb();
	const [ops, chainTip] = await Promise.all([
		listSubgraphOperations(db, subgraph.id),
		getChainTip(),
	]);
	const positions = new Map<string, number | null>();
	for (const op of ops) {
		if (op.status === "queued") {
			positions.set(op.id, await getOperationQueuePosition(db, op.id));
		}
	}
	return c.json({
		operations: ops.map((op) =>
			toOperationResponse(op, chainTip, positions.get(op.id)),
		),
	});
});

app.get("/:subgraphName/operations/:operationId", async (c) => {
	const { subgraphName, operationId } = c.req.param();
	const subgraph = await resolveSubgraph(c, subgraphName);
	const db = getDb();
	const op = await getSubgraphOperation(db, operationId);
	// Scope to the named subgraph so one account can't read another's op by id.
	if (!op || op.subgraph_id !== subgraph.id) {
		return c.json(
			{
				error: `Operation "${operationId}" not found for "${subgraphName}"`,
				code: "OPERATION_NOT_FOUND",
			},
			404,
		);
	}
	const chainTip = await getChainTip();
	const position =
		op.status === "queued" ? await getOperationQueuePosition(db, op.id) : null;
	return c.json(toOperationResponse(op, chainTip, position));
});

export default app;
