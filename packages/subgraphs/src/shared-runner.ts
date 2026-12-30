import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { getErrorMessage } from "@secondlayer/shared";
import {
	type Database,
	type Subgraph,
	type SubgraphOperation,
	assertDbSplit,
	getRawClient,
	getTargetDb,
} from "@secondlayer/shared/db";
import { recordGapBatch } from "@secondlayer/shared/db/queries/subgraph-gaps";
import {
	advanceOperationCursor,
	cancelSubgraphOperation,
	claimSubgraphOperation,
	completeSubgraphOperation,
	failSubgraphOperation,
	getSubgraphOperation,
} from "@secondlayer/shared/db/queries/subgraph-operations";
import {
	listSubgraphs,
	markSubgraphBillingPaused,
	pgSchemaName,
	recordLiveProgress,
	recordSubgraphProcessed,
	rewindLiveProgress,
	setReindexCursor,
	transitionSubgraph,
} from "@secondlayer/shared/db/queries/subgraphs";
import { createInternalIndexHttpClient } from "@secondlayer/shared/index-http";
import { logger } from "@secondlayer/shared/logger";
import {
	SHARED_SUBGRAPH_LIMITS,
	type SharedSubgraphLimits,
} from "@secondlayer/shared/schemas/subgraphs";
import { type Kysely, type Transaction, sql } from "kysely";
import { matchBlock } from "./runtime/apply-block.ts";
import type { BlockData } from "./runtime/batch-loader.ts";
import { clearBillingPause } from "./runtime/billing-pause.ts";
import {
	type BlockSource,
	PublicApiBlockSource,
	indexEventTypesForFilterTypes,
} from "./runtime/block-source.ts";
import { decodeEventData } from "./runtime/clarity.ts";
import {
	type BlockMeta,
	JOURNAL_RETENTION_BLOCKS,
	SubgraphContext,
	type TxMeta,
	type WriteOp,
	withBlockUtcFields,
} from "./runtime/context.ts";
import { validatePrintPayload } from "./runtime/print-validate.ts";
import { renewOperationLease } from "./runtime/processor.ts";
import { buildEventPayload } from "./runtime/runner.ts";
import {
	DEFAULT_SANDBOX_EVENT_TIMEOUT_MS,
	type SandboxBlockRequest,
	type SandboxBlockResponse,
	type SandboxEventInput,
	deserializeSandboxJson,
	serializeSandboxJson,
} from "./runtime/sandbox-protocol.ts";
import type { EventRecord, MatchedTx } from "./runtime/source-matcher.ts";
import { startStreamsReorgPoll } from "./runtime/streams-reorg-poll.ts";
import type {
	SubgraphDefinition,
	SubgraphFilter,
	SubgraphSchema,
} from "./types.ts";

export const SHARED_STORAGE_CAP_EXCEEDED_ERROR: string =
	"SHARED_STORAGE_CAP_EXCEEDED: subgraph exceeded 50 MB / 100,000 rows shared limit. Graduate to a dedicated stack with `secondlayer subgraphs deploy --dedicated`.";

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_METER_FLUSH_INTERVAL_MS = 60_000;
const DEFAULT_BATCH_SIZE = 25;
const CAP_CHECK_BLOCK_INTERVAL = 10;
const HEARTBEAT_INTERVAL_MS = 15_000;
const SMALL_SCHEMA_EXACT_BYTES = 256_000;
const APPROX_CAP_EXACT_THRESHOLD = 0.8;
const TX_SOURCE_TYPES = new Set(["contract_call", "contract_deploy"]);

export interface SandboxClient {
	evaluateBlock(request: SandboxBlockRequest): Promise<SandboxBlockResponse>;
}

export interface HttpSandboxClientOptions {
	url?: string;
	unix?: string;
	fetchImpl?: typeof fetch;
}

export function createHttpSandboxClient(
	opts: HttpSandboxClientOptions = {},
): SandboxClient {
	const baseUrl = (
		opts.url ??
		process.env.SANDBOX_WORKER_URL ??
		"http://sandbox-worker:3890"
	).replace(/\/+$/, "");
	const doFetch = opts.fetchImpl ?? fetch;

	return {
		async evaluateBlock(
			request: SandboxBlockRequest,
		): Promise<SandboxBlockResponse> {
			const init: RequestInit & { unix?: string } = {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: serializeSandboxJson(request),
				...(opts.unix ? { unix: opts.unix } : {}),
			};
			const res = await doFetch(`${baseUrl}/eval`, init);
			const text = await res.text();
			if (!res.ok) {
				throw new Error(
					`sandbox-worker eval failed (${res.status}): ${text.slice(0, 300)}`,
				);
			}
			return deserializeSandboxJson<SandboxBlockResponse>(text);
		},
	};
}

export interface SharedAccountBillingState {
	paused: boolean;
	pauseCode: "spend_cap_reached" | "insufficient_credits" | null;
}

export interface SharedMeterClient {
	recordRows(accountId: string, rows: number): void;
	billingState(accountId: string): SharedAccountBillingState;
	flush(activeAccountIds: readonly string[]): Promise<void>;
}

export interface SharedMeterSocketOptions {
	socketPath?: string;
	url?: string;
	fetchImpl?: typeof fetch;
}

export function createSharedMeterClient(
	opts: SharedMeterSocketOptions = {},
): SharedMeterClient {
	const pendingRows = new Map<string, number>();
	const states = new Map<string, SharedAccountBillingState>();
	const doFetch = opts.fetchImpl ?? fetch;
	const socketPath =
		opts.socketPath ??
		process.env.SUBGRAPH_METER_SOCKET?.trim() ??
		process.env.WEBHOOK_METER_SOCKET?.trim() ??
		undefined;
	const targetUrl = opts.url ?? "http://localhost/";

	return {
		recordRows(accountId: string, rows: number): void {
			if (!accountId || !Number.isFinite(rows) || rows <= 0) return;
			const floored = Math.floor(rows);
			if (floored <= 0) return;
			pendingRows.set(accountId, (pendingRows.get(accountId) ?? 0) + floored);
		},

		billingState(accountId: string): SharedAccountBillingState {
			return (
				states.get(accountId) ?? {
					paused: false,
					pauseCode: null,
				}
			);
		},

		async flush(activeAccountIds: readonly string[]): Promise<void> {
			if (!socketPath && !opts.url) return;
			const snapshot = new Map(pendingRows);
			const accountIds = [
				...new Set([...activeAccountIds, ...snapshot.keys()]),
			].filter((id) => id.length > 0);
			if (accountIds.length === 0 && snapshot.size === 0) return;

			const init: RequestInit & { unix?: string } = {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					delivered_rows_by_account: Object.fromEntries(snapshot),
					account_ids: accountIds,
				}),
				...(socketPath ? { unix: socketPath } : {}),
			};

			const res = await doFetch(targetUrl, init);
			const body = (await res.json().catch(() => null)) as {
				accepted?: unknown;
				accounts?: Record<string, { paused?: unknown; pause_code?: unknown }>;
			} | null;

			if (!res.ok || body?.accepted !== "rows_by_account") {
				logger.warn("shared_runner.meter_socket.unacknowledged", {
					status: res.status,
					accounts: snapshot.size,
				});
				return;
			}

			for (const [accountId, count] of snapshot) {
				const left = (pendingRows.get(accountId) ?? 0) - count;
				if (left > 0) pendingRows.set(accountId, left);
				else pendingRows.delete(accountId);
			}

			if (body.accounts && typeof body.accounts === "object") {
				for (const [accountId, wire] of Object.entries(body.accounts)) {
					const paused = wire?.paused === true;
					const pauseCode =
						wire?.pause_code === "spend_cap_reached" ||
						wire?.pause_code === "insufficient_credits"
							? wire.pause_code
							: null;
					states.set(accountId, { paused, pauseCode });
				}
			}
		},
	};
}

class SharedCapExceededError extends Error {
	override name = "SharedCapExceededError";
	readonly bytes: number;
	readonly rows: number;

	constructor(bytes: number, rows: number) {
		super(SHARED_STORAGE_CAP_EXCEEDED_ERROR);
		this.bytes = bytes;
		this.rows = rows;
	}
}

class SharedCursorRaceLostError extends Error {
	override name = "SharedCursorRaceLostError";
}

function validateIdentifier(name: string): void {
	if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
		throw new Error(`Invalid SQL identifier: ${name}`);
	}
}

export interface SchemaUsage {
	bytes: number;
	rows: number;
}

export interface MeasureSchemaUsageOptions {
	exact?: boolean;
	rowCap?: number;
	pendingRows?: number;
}

async function countExactRows(
	db: Kysely<Database> | Transaction<Database>,
	schemaName: string,
	tableNames: readonly string[],
): Promise<number> {
	if (tableNames.length === 0) return 0;
	const union = tableNames
		.map(
			(table) =>
				`SELECT COUNT(*)::bigint AS cnt FROM "${schemaName}"."${table}"`,
		)
		.join(" UNION ALL ");
	const countRes = await sql<{ count: string }>`
		SELECT COALESCE(SUM(cnt), 0)::bigint AS count
		FROM (${sql.raw(union)}) AS _counts
	`.execute(db);
	return Number(countRes.rows[0]?.count ?? 0);
}

export async function measureSchemaUsage(
	db: Kysely<Database> | Transaction<Database>,
	schemaName: string,
	tableNames: readonly string[],
	opts?: MeasureSchemaUsageOptions,
): Promise<SchemaUsage> {
	validateIdentifier(schemaName);
	for (const table of tableNames) {
		validateIdentifier(table);
	}
	const sizeRes = await sql<{ bytes: string }>`
		SELECT COALESCE(SUM(pg_total_relation_size(c.oid)), 0)::bigint AS bytes
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = ${schemaName}
	`.execute(db);
	const bytes = Number(sizeRes.rows[0]?.bytes ?? 0);

	if (tableNames.length === 0) {
		return { bytes, rows: 0 };
	}

	if (opts?.exact || bytes <= SMALL_SCHEMA_EXACT_BYTES) {
		const rows = await countExactRows(db, schemaName, tableNames);
		return { bytes, rows };
	}

	const statRes = await sql<{ rows: string }>`
		SELECT COALESCE(SUM(n_live_tup), 0)::bigint AS rows
		FROM pg_stat_user_tables
		WHERE schemaname = ${schemaName}
			AND relname IN (${sql.join(tableNames.map((t) => sql.val(t)))})
	`.execute(db);
	const approxRows = Number(statRes.rows[0]?.rows ?? 0);
	const pendingRows = opts?.pendingRows ?? 0;
	const estimatedRows = approxRows + pendingRows;

	const nearCap =
		opts?.rowCap !== undefined &&
		estimatedRows >= opts.rowCap * APPROX_CAP_EXACT_THRESHOLD;

	if (approxRows === 0 || nearCap) {
		const rows = await countExactRows(db, schemaName, tableNames);
		return { bytes, rows };
	}

	return { bytes, rows: estimatedRows };
}

function parseDefinitionParts(sg: Subgraph): {
	sources: Record<string, SubgraphFilter>;
	schema: SubgraphSchema;
} | null {
	const def = sg.definition as
		| {
				sources?: Record<string, SubgraphFilter>;
				schema?: SubgraphSchema;
		  }
		| undefined;
	if (!def?.sources || !def?.schema || Array.isArray(def.sources)) return null;
	return { sources: def.sources, schema: def.schema };
}

export function buildSandboxEventsForBlock(
	sources: Record<string, SubgraphFilter>,
	matched: MatchedTx[],
): SandboxEventInput[] {
	type DispatchUnit = {
		tx: MatchedTx["tx"];
		sourceName: string;
		event: EventRecord | null;
	};
	const units: DispatchUnit[] = [];
	for (const { tx, events, sourceName } of matched) {
		if (events.length === 0) {
			units.push({ tx, sourceName, event: null });
		} else {
			for (const event of events) units.push({ tx, sourceName, event });
		}
	}

	const clockRank = (e: EventRecord | null) => (e?.clock === "vm" ? 1 : 0);
	units.sort(
		(a, b) =>
			(a.tx.tx_index ?? 0) - (b.tx.tx_index ?? 0) ||
			clockRank(a.event) - clockRank(b.event) ||
			(a.event?.event_index ?? -1) - (b.event?.event_index ?? -1),
	);

	const out: SandboxEventInput[] = [];
	for (const { tx, event, sourceName } of units) {
		const filter = sources[sourceName];
		const txMeta: TxMeta = {
			txId: tx.tx_id,
			sender: tx.sender,
			type: tx.type,
			status: tx.status,
			contractId: tx.contract_id ?? null,
			functionName: tx.function_name ?? null,
		};

		let payload: Record<string, unknown>;
		if (event === null) {
			payload = filter ? buildEventPayload(filter, tx, null) : { tx: txMeta };
		} else if (filter) {
			payload = buildEventPayload(filter, tx, event);
		} else {
			const decoded = decodeEventData(event.data) as Record<string, unknown>;
			payload = {
				...decoded,
				_eventId: event.id,
				_eventType: event.type,
				_eventIndex: event.event_index,
				tx: txMeta,
			};
		}

		if (
			event !== null &&
			filter?.type === "print_event" &&
			filter.topic &&
			payload.topic !== filter.topic
		) {
			continue;
		}

		if (event !== null && filter?.type === "print_event" && filter.prints) {
			const printPayload = payload as {
				topic?: string;
				data?: Record<string, unknown>;
			};
			const verdict = validatePrintPayload(
				filter.prints,
				printPayload.topic ?? "",
				printPayload.data ?? {},
			);
			if (!verdict.ok) {
				continue;
			}
		}

		out.push({ sourceName, event: payload, tx: txMeta });
	}

	return out;
}

export interface ProcessSharedBlockOptions {
	db: Kysely<Database>;
	sandbox: SandboxClient;
	meter?: SharedMeterClient;
	limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
	timeoutMs?: number;
	journal?: boolean;
	reorgRewind?: boolean;
	mode?:
		| { kind: "live" }
		| { kind: "reindex" }
		| { kind: "backfill"; operationId: string };
}

export interface ProcessSharedBlockResult {
	subgraphId: string;
	blockHeight: number;
	delivered: number;
	processed: number;
	errors: number;
	writtenOps: number;
	skipped: boolean;
	halted?: boolean;
	haltReason?: string;
}

export async function processSharedSubgraphBlock(
	sg: Subgraph,
	blockData: BlockData,
	opts: ProcessSharedBlockOptions,
): Promise<ProcessSharedBlockResult> {
	const blockHeight = blockData.block.height;
	const baseResult: ProcessSharedBlockResult = {
		subgraphId: sg.id,
		blockHeight,
		delivered: 0,
		processed: 0,
		errors: 0,
		writtenOps: 0,
		skipped: false,
	};

	const parts = parseDefinitionParts(sg);
	if (!parts || !sg.handler_code) {
		await transitionSubgraph(
			opts.db,
			sg.id,
			["active", "reindexing"],
			"error",
			{
				last_error:
					"Shared subgraph missing bundled handler_code or definition",
				last_error_at: new Date(),
			},
		);
		return {
			...baseResult,
			halted: true,
			haltReason: "missing_handler_code",
		};
	}

	const schemaName = sg.schema_name ?? pgSchemaName(sg.name);
	const mode = opts.mode ?? { kind: "live" };
	const limits = opts.limits ?? SHARED_SUBGRAPH_LIMITS;
	const journal = opts.journal ?? true;

	const matched = matchBlock(
		{ sources: parts.sources } as Pick<SubgraphDefinition, "sources">,
		{
			txs: blockData.txs,
			events: blockData.events,
			vmEvents: blockData.vmEvents,
		},
	);

	const sandboxEvents = buildSandboxEventsForBlock(parts.sources, matched);
	baseResult.delivered = sandboxEvents.length;

	if (sandboxEvents.length === 0) {
		if (opts.reorgRewind) {
			await rewindLiveProgress(
				opts.db,
				sg.id,
				blockHeight,
				blockData.block.hash,
			);
		} else if (mode.kind === "live") {
			await recordLiveProgress(
				opts.db,
				sg.id,
				blockHeight,
				blockData.block.hash,
			);
		} else if (mode.kind === "reindex") {
			await setReindexCursor(opts.db, sg.id, blockHeight, blockData.block.hash);
		} else {
			await advanceOperationCursor(opts.db, mode.operationId, blockHeight);
		}
		return baseResult;
	}

	const blockMeta: BlockMeta = withBlockUtcFields({
		height: blockData.block.height,
		hash: blockData.block.hash,
		timestamp: blockData.block.timestamp,
		burnBlockHeight: blockData.block.burn_block_height,
		indexBlockHash: blockData.block.index_block_hash,
	});

	const evalRes = await opts.sandbox.evaluateBlock({
		subgraphId: sg.id,
		handlerCode: sg.handler_code,
		schema: parts.schema,
		block: blockMeta,
		events: sandboxEvents,
		timeoutMs: opts.timeoutMs ?? DEFAULT_SANDBOX_EVENT_TIMEOUT_MS,
	});

	if (!evalRes.ok) {
		const errMsg = `${evalRes.code}: ${evalRes.error}`;
		await transitionSubgraph(
			opts.db,
			sg.id,
			["active", "reindexing"],
			"error",
			{
				last_error: errMsg,
				last_error_at: new Date(),
			},
		);
		return {
			...baseResult,
			errors: sandboxEvents.length,
			halted: true,
			haltReason: errMsg,
		};
	}

	const allOps: WriteOp[] = evalRes.ops.flatMap((entry) => entry.ops);
	const initialTx: TxMeta = sandboxEvents[0]?.tx ?? {
		txId: "",
		sender: "",
		type: "",
		status: "",
	};
	const tableNames = Object.keys(parts.schema);

	try {
		await opts.db.transaction().execute(async (tx) => {
			if (!opts.reorgRewind) {
				if (mode.kind === "backfill") {
					const opRow = await tx
						.selectFrom("subgraph_operations")
						.select("cursor_block")
						.where("id", "=", mode.operationId)
						.executeTakeFirst();
					if (
						opRow?.cursor_block != null &&
						Number(opRow.cursor_block) >= blockHeight
					) {
						baseResult.skipped = true;
						return;
					}
				} else {
					const curRow = await tx
						.selectFrom("subgraphs")
						.select("last_processed_block")
						.where("id", "=", sg.id)
						.executeTakeFirst();
					if (curRow && Number(curRow.last_processed_block) >= blockHeight) {
						baseResult.skipped = true;
						return;
					}
				}
			}

			let flushedCount = 0;
			if (allOps.length > 0) {
				const manifest = await SubgraphContext.flushWriteOps(
					tx,
					schemaName,
					parts.schema,
					blockMeta,
					initialTx,
					allOps,
					journal,
				);
				flushedCount = manifest.count;
			}

			if (flushedCount > 0 || blockHeight % CAP_CHECK_BLOCK_INTERVAL === 0) {
				const usage = await measureSchemaUsage(tx, schemaName, tableNames, {
					rowCap: limits.maxRows,
					pendingRows: flushedCount,
				});
				if (
					usage.bytes > limits.maxStorageBytes ||
					usage.rows > limits.maxRows
				) {
					throw new SharedCapExceededError(usage.bytes, usage.rows);
				}
			}

			if (opts.reorgRewind) {
				await rewindLiveProgress(tx, sg.id, blockHeight, blockData.block.hash);
			} else if (mode.kind === "live") {
				const advanced = await recordLiveProgress(
					tx,
					sg.id,
					blockHeight,
					blockData.block.hash,
				);
				if (!advanced && flushedCount > 0) {
					throw new SharedCursorRaceLostError(
						`live cursor race lost for ${sg.id} at block ${blockHeight}`,
					);
				}
			} else if (mode.kind === "reindex") {
				const advanced = await setReindexCursor(
					tx,
					sg.id,
					blockHeight,
					blockData.block.hash,
				);
				if (!advanced && flushedCount > 0) {
					throw new SharedCursorRaceLostError(
						`reindex cursor race lost for ${sg.id} at block ${blockHeight}`,
					);
				}
			} else {
				const advanced = await advanceOperationCursor(
					tx,
					mode.operationId,
					blockHeight,
				);
				if (!advanced && flushedCount > 0) {
					throw new SharedCursorRaceLostError(
						`operation cursor race lost for ${mode.operationId} at block ${blockHeight}`,
					);
				}
			}

			if (evalRes.errors > 0 && !opts.reorgRewind) {
				await recordGapBatch(tx, sg.id, sg.name, [
					{ start: blockHeight, end: blockHeight, reason: "processing_error" },
				]);
			}
			if (evalRes.processed > 0 || evalRes.errors > 0) {
				const lastError =
					evalRes.errors > 0
						? `${evalRes.errors} error(s) at block ${blockHeight}`
						: undefined;
				await recordSubgraphProcessed(
					tx,
					sg.id,
					evalRes.processed,
					evalRes.errors,
					lastError,
				);
			}

			baseResult.writtenOps = flushedCount;
		});
	} catch (err) {
		if (err instanceof SharedCapExceededError) {
			await transitionSubgraph(
				opts.db,
				sg.id,
				["active", "reindexing"],
				"error",
				{
					last_error: SHARED_STORAGE_CAP_EXCEEDED_ERROR,
					last_error_at: new Date(),
				},
			);
			logger.warn("shared_runner.storage_cap_exceeded", {
				subgraphId: sg.id,
				accountId: sg.account_id,
				schemaName,
				bytes: err.bytes,
				rows: err.rows,
			});
			return {
				...baseResult,
				halted: true,
				haltReason: SHARED_STORAGE_CAP_EXCEEDED_ERROR,
			};
		}
		if (err instanceof SharedCursorRaceLostError) {
			baseResult.skipped = true;
			return baseResult;
		}
		throw err;
	}

	if (!baseResult.skipped) {
		baseResult.processed = evalRes.processed;
		baseResult.errors = evalRes.errors;
		if (sg.account_id && sandboxEvents.length > 0) {
			opts.meter?.recordRows(sg.account_id, sandboxEvents.length);
		}
		if (blockHeight % 1000 === 0 && journal) {
			await sql
				.raw(
					`DELETE FROM "${schemaName}"."_journal" WHERE "block_height" < ${blockHeight - JOURNAL_RETENTION_BLOCKS}`,
				)
				.execute(opts.db)
				.catch(() => {});
		}
	}

	return baseResult;
}

export async function rewindSharedSubgraphToFork(
	db: Kysely<Database>,
	sg: Subgraph,
	forkHeight: number,
	opts?: {
		replacementBlock?: BlockData;
		sandbox?: SandboxClient;
		meter?: SharedMeterClient;
		limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
	},
): Promise<boolean> {
	const parts = parseDefinitionParts(sg);
	if (!parts) return false;

	const current = await db
		.selectFrom("subgraphs")
		.selectAll()
		.where("id", "=", sg.id)
		.executeTakeFirst();
	if (!current) return false;
	if (!["active", "reindexing", "error"].includes(current.status)) return false;
	if (Number(current.last_processed_block) < forkHeight) return false;

	const schemaName = current.schema_name ?? pgSchemaName(current.name);
	validateIdentifier(schemaName);
	const tableNames = Object.keys(parts.schema);
	for (const tableName of tableNames) validateIdentifier(tableName);

	const raw = getRawClient("target");
	const hasJournal = (
		await raw.unsafe<{ r: unknown }[]>(
			`SELECT to_regclass('"${schemaName}"."_journal"') AS r`,
		)
	)[0]?.r;

	await raw.begin(async (tx) => {
		await tx.unsafe("SELECT pg_advisory_xact_lock(hashtext($1))", [
			`subgraph-reorg:${current.id}`,
		]);
		await tx.unsafe(
			`DO $$ BEGIN
				IF to_regclass('"${schemaName}"."_factory_addresses"') IS NOT NULL THEN
					DELETE FROM "${schemaName}"."_factory_addresses" WHERE block_height >= ${Number(forkHeight)};
				END IF;
			END $$`,
		);
		await tx.unsafe(
			"DELETE FROM subgraph_violations WHERE subgraph_id = $1 AND block_height >= $2",
			[current.id, forkHeight],
		);

		if (hasJournal) {
			for (const tableName of tableNames) {
				const earliest = `
					SELECT DISTINCT ON (row_key) row_key
					FROM "${schemaName}"."_journal"
					WHERE block_height >= $1 AND table_name = $2
					ORDER BY row_key, _jid ASC`;
				await tx.unsafe(
					`DELETE FROM "${schemaName}"."${tableName}" t USING (${earliest}) e WHERE to_jsonb(t.*) @> e.row_key`,
					[forkHeight, tableName],
				);
				await tx.unsafe(
					`DELETE FROM "${schemaName}"."${tableName}" WHERE "_block_height" >= $1`,
					[forkHeight],
				);
				await tx.unsafe(
					`INSERT INTO "${schemaName}"."${tableName}"
					 SELECT r.* FROM (
						SELECT DISTINCT ON ((prev_row->>'_id')::bigint) prev_row
						FROM "${schemaName}"."_journal"
						WHERE block_height >= $1 AND table_name = $2
							AND prev_row IS NOT NULL
							AND (prev_row->>'_block_height')::bigint < $1
						ORDER BY (prev_row->>'_id')::bigint, _jid ASC
					 ) e
					 CROSS JOIN LATERAL jsonb_populate_record(NULL::"${schemaName}"."${tableName}", e.prev_row) r`,
					[forkHeight, tableName],
				);
			}
			await tx.unsafe(
				`DELETE FROM "${schemaName}"."_journal" WHERE block_height >= $1`,
				[forkHeight],
			);
		} else {
			for (const tableName of tableNames) {
				await tx.unsafe(
					`DELETE FROM "${schemaName}"."${tableName}" WHERE "_block_height" >= $1`,
					[forkHeight],
				);
			}
		}

		await tx.unsafe(
			`UPDATE subgraphs SET last_processed_block = $1, updated_at = now()
			 WHERE id = $2 AND status IN ('active', 'reindexing', 'error') AND last_processed_block > $1`,
			[Math.max(0, forkHeight - 1), current.id],
		);
	});

	if (current.status === "active" && opts?.replacementBlock && opts.sandbox) {
		await processSharedSubgraphBlock(current, opts.replacementBlock, {
			db,
			sandbox: opts.sandbox,
			meter: opts.meter,
			limits: opts.limits,
			reorgRewind: true,
			journal: true,
		});
	}

	return true;
}

export async function handleSharedReorg(
	db: Kysely<Database>,
	forkHeight: number,
	opts?: {
		replacementBlock?: BlockData;
		sandbox?: SandboxClient;
		meter?: SharedMeterClient;
		limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
	},
): Promise<number> {
	const subgraphs = (await listSubgraphs(db)).filter(
		(sg) =>
			sg.status === "active" ||
			sg.status === "reindexing" ||
			sg.status === "error",
	);
	let rewound = 0;
	for (const sg of subgraphs) {
		try {
			const didRewind = await rewindSharedSubgraphToFork(
				db,
				sg,
				forkHeight,
				opts,
			);
			if (didRewind) rewound++;
		} catch (err) {
			logger.error("shared_runner.reorg_failed", {
				subgraphId: sg.id,
				subgraph: sg.name,
				forkHeight,
				error: getErrorMessage(err),
			});
		}
	}
	return rewound;
}

export function unionEventTypesForSubgraphs(subgraphs: readonly Subgraph[]): {
	eventTypes: string[];
	needsTransactions: boolean;
} {
	const filterTypes = new Set<string>();
	let needsTransactions = false;
	for (const sg of subgraphs) {
		const parts = parseDefinitionParts(sg);
		if (!parts) continue;
		for (const filter of Object.values(parts.sources)) {
			filterTypes.add(filter.type);
			if (TX_SOURCE_TYPES.has(filter.type)) needsTransactions = true;
		}
	}
	return {
		eventTypes: indexEventTypesForFilterTypes([...filterTypes]),
		needsTransactions,
	};
}

export async function syncAccountBillingPauses(
	db: Kysely<Database>,
	subgraphs: readonly Subgraph[],
	meter: SharedMeterClient,
): Promise<Subgraph[]> {
	const runnable: Subgraph[] = [];
	for (const sg of subgraphs) {
		const billing = meter.billingState(sg.account_id);
		if (billing.paused) {
			const code = billing.pauseCode ?? "insufficient_credits";
			if (sg.billing_paused_code !== code) {
				await markSubgraphBillingPaused(db, sg.id, code);
			}
			continue;
		}
		if (sg.billing_paused_code != null) {
			await clearBillingPause(db, { id: sg.id, name: sg.name });
		}
		runnable.push(sg);
	}
	return runnable;
}

export interface SharedFanOutOptions {
	db: Kysely<Database>;
	blockSource: BlockSource;
	sandbox: SandboxClient;
	meter: SharedMeterClient;
	limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
	batchSize?: number;
	timeoutMs?: number;
	idlePauseDays?: number;
}

export async function runSharedFanOutPass(opts: SharedFanOutOptions): Promise<{
	tip: number;
	blocksLoaded: number;
	results: ProcessSharedBlockResult[];
}> {
	const allSubgraphs = await listSubgraphs(opts.db);
	const activeSubgraphs = allSubgraphs.filter((sg) => sg.status === "active");
	const results: ProcessSharedBlockResult[] = [];
	if (activeSubgraphs.length === 0) {
		return { tip: 0, blocksLoaded: 0, results };
	}

	const runnable = await syncAccountBillingPauses(
		opts.db,
		activeSubgraphs,
		opts.meter,
	);
	if (runnable.length === 0) {
		return { tip: 0, blocksLoaded: 0, results };
	}

	if (opts.idlePauseDays && opts.idlePauseDays > 0) {
		const cutoffMs = Date.now() - opts.idlePauseDays * 24 * 60 * 60 * 1000;
		for (const sg of runnable) {
			const updatedMs = sg.updated_at ? new Date(sg.updated_at).getTime() : 0;
			if (updatedMs > 0 && updatedMs < cutoffMs) {
				logger.info("shared_runner.subgraph_idle", {
					subgraphId: sg.id,
					accountId: sg.account_id,
					idleDays: opts.idlePauseDays,
				});
			}
		}
	}

	const tip = await opts.blockSource.getTip();
	const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE;

	const behind = runnable.filter((sg) => Number(sg.last_processed_block) < tip);
	if (behind.length === 0) {
		return { tip, blocksLoaded: 0, results };
	}

	const startHeights = behind.map((sg) =>
		Math.max(Number(sg.start_block), Number(sg.last_processed_block) + 1),
	);
	const fromHeight = Math.min(...startHeights);
	const toHeight = Math.min(tip, fromHeight + batchSize - 1);
	if (fromHeight > toHeight) {
		return { tip, blocksLoaded: 0, results };
	}

	const blocks = await opts.blockSource.loadBlockRange(fromHeight, toHeight);
	const sortedHeights = [...blocks.keys()].sort((a, b) => a - b);

	const haltedIds = new Set<string>();
	for (const height of sortedHeights) {
		const blockData = blocks.get(height);
		if (!blockData) continue;

		for (const sg of behind) {
			if (haltedIds.has(sg.id)) continue;
			const startBlock = Number(sg.start_block);
			const cursor = Number(sg.last_processed_block);
			if (height < startBlock || height <= cursor) continue;

			try {
				const res = await processSharedSubgraphBlock(sg, blockData, {
					db: opts.db,
					sandbox: opts.sandbox,
					meter: opts.meter,
					limits: opts.limits,
					timeoutMs: opts.timeoutMs,
					journal: true,
					mode: { kind: "live" },
				});
				results.push(res);
				if (res.halted) {
					haltedIds.add(sg.id);
				} else if (!res.skipped) {
					sg.last_processed_block = height;
				}
			} catch (err) {
				logger.error("shared_runner.block_failed", {
					subgraphId: sg.id,
					accountId: sg.account_id,
					height,
					error: getErrorMessage(err),
				});
				haltedIds.add(sg.id);
			}
		}
	}

	return { tip, blocksLoaded: blocks.size, results };
}

export async function runOneSharedOperation(
	db: Kysely<Database>,
	operation: SubgraphOperation,
	opts: {
		blockSource: BlockSource;
		sandbox: SandboxClient;
		meter: SharedMeterClient;
		limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
		lockedBy: string;
		batchSize?: number;
		signal?: AbortSignal;
	},
): Promise<{
	outcome: "completed" | "cancelled" | "paused" | "aborted";
	processed: number;
}> {
	const sg = await db
		.selectFrom("subgraphs")
		.selectAll()
		.where("id", "=", operation.subgraph_id)
		.executeTakeFirst();
	if (!sg) throw new Error(`Subgraph not found: ${operation.subgraph_id}`);

	const billing = opts.meter.billingState(sg.account_id);
	if (billing.paused) {
		await markSubgraphBillingPaused(
			db,
			sg.id,
			billing.pauseCode ?? "insufficient_credits",
		);
		return { outcome: "paused", processed: 0 };
	}

	const tip = await opts.blockSource.getTip();
	const fromBlock =
		operation.cursor_block != null
			? Number(operation.cursor_block) + 1
			: Number(operation.from_block ?? sg.start_block);
	const toBlock = Math.min(
		tip,
		operation.to_block != null ? Number(operation.to_block) : tip,
	);
	const batchSize = opts.batchSize ?? DEFAULT_BATCH_SIZE;
	let processedTotal = 0;

	for (let start = fromBlock; start <= toBlock; start += batchSize) {
		if (opts.signal?.aborted) {
			return { outcome: "aborted", processed: processedTotal };
		}
		const opRow = await getSubgraphOperation(db, operation.id);
		if (!opRow || opRow.cancel_requested) {
			await cancelSubgraphOperation(
				db,
				operation.id,
				opts.lockedBy,
				processedTotal,
			);
			return { outcome: "cancelled", processed: processedTotal };
		}
		const end = Math.min(toBlock, start + batchSize - 1);
		const blocks = await opts.blockSource.loadBlockRange(start, end);
		for (let h = start; h <= end; h++) {
			const blockData = blocks.get(h);
			if (!blockData) continue;
			const res = await processSharedSubgraphBlock(sg, blockData, {
				db,
				sandbox: opts.sandbox,
				meter: opts.meter,
				limits: opts.limits,
				journal: h >= tip - JOURNAL_RETENTION_BLOCKS,
				mode:
					operation.kind === "backfill"
						? { kind: "backfill", operationId: operation.id }
						: { kind: "reindex" },
			});
			processedTotal += res.processed;
			if (res.halted) {
				throw new Error(res.haltReason ?? "Subgraph halted during operation");
			}
		}
	}

	if (operation.kind === "reindex") {
		await transitionSubgraph(db, sg.id, ["reindexing"], "active", {
			reindex_from_block: null,
			reindex_to_block: null,
		});
	}
	return { outcome: "completed", processed: processedTotal };
}

export interface SharedRunnerConfig {
	db?: Kysely<Database>;
	sandbox?: SandboxClient;
	meter?: SharedMeterClient;
	blockSourceFactory?: (subgraphs: readonly Subgraph[]) => BlockSource;
	pollIntervalMs?: number;
	meterFlushIntervalMs?: number;
	batchSize?: number;
	idlePauseDays?: number;
	limits?: Pick<SharedSubgraphLimits, "maxStorageBytes" | "maxRows">;
}

export async function startSharedSubgraphRunner(
	cfg: SharedRunnerConfig = {},
): Promise<() => Promise<void>> {
	const db = cfg.db ?? getTargetDb();
	const sandbox = cfg.sandbox ?? createHttpSandboxClient();
	const meter = cfg.meter ?? createSharedMeterClient();
	const httpClient = createInternalIndexHttpClient();
	const blockSourceFactory =
		cfg.blockSourceFactory ??
		((subgraphs: readonly Subgraph[]) => {
			const { eventTypes, needsTransactions } =
				unionEventTypesForSubgraphs(subgraphs);
			return new PublicApiBlockSource(
				httpClient,
				eventTypes,
				undefined,
				needsTransactions,
			);
		});

	const pollIntervalMs = cfg.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
	const meterFlushIntervalMs =
		cfg.meterFlushIntervalMs ?? DEFAULT_METER_FLUSH_INTERVAL_MS;
	const idlePauseDays =
		cfg.idlePauseDays ??
		(Number(process.env.SHARED_IDLE_PAUSE_DAYS) || undefined);
	const lockedBy = `shared-runner:${hostname()}:${process.pid}:${randomUUID()}`;

	let running = true;
	let ticking = false;
	let flushingMeter = false;
	let activeOpController: AbortController | null = null;

	const flushMeter = async () => {
		if (flushingMeter) return;
		flushingMeter = true;
		try {
			const all = await listSubgraphs(db);
			const accountIds = [
				...new Set(
					all
						.filter(
							(sg) => sg.status === "active" || sg.status === "reindexing",
						)
						.map((sg) => sg.account_id)
						.filter((id) => id.length > 0),
				),
			];
			await meter.flush(accountIds);
		} catch (err) {
			logger.warn("shared_runner.meter_flush_failed", {
				error: getErrorMessage(err),
			});
		} finally {
			flushingMeter = false;
		}
	};

	const tick = async () => {
		if (!running || ticking) return;
		ticking = true;
		try {
			const all = await listSubgraphs(db);
			const active = all.filter((sg) => sg.status === "active");
			if (active.length > 0) {
				const blockSource = blockSourceFactory(active);
				await runSharedFanOutPass({
					db,
					blockSource,
					sandbox,
					meter,
					limits: cfg.limits,
					batchSize: cfg.batchSize,
					idlePauseDays,
				});
			}

			const op = await claimSubgraphOperation(db, lockedBy);
			if (op) {
				const controller = new AbortController();
				activeOpController = controller;
				const heartbeat = setInterval(() => {
					if (!running) return;
					renewOperationLease(db, op.id, lockedBy, controller).catch((err) => {
						logger.warn("shared_runner.heartbeat_failed", {
							operationId: op.id,
							error: getErrorMessage(err),
						});
					});
				}, HEARTBEAT_INTERVAL_MS);
				try {
					const sgRow = await db
						.selectFrom("subgraphs")
						.selectAll()
						.where("id", "=", op.subgraph_id)
						.executeTakeFirst();
					const opSource = blockSourceFactory(sgRow ? [sgRow] : []);
					const result = await runOneSharedOperation(db, op, {
						blockSource: opSource,
						sandbox,
						meter,
						limits: cfg.limits,
						lockedBy,
						batchSize: cfg.batchSize,
						signal: controller.signal,
					});
					if (result.outcome === "completed") {
						await completeSubgraphOperation(
							db,
							op.id,
							lockedBy,
							result.processed,
						);
					} else if (result.outcome === "paused") {
						await failSubgraphOperation(
							db,
							op.id,
							lockedBy,
							"Subgraph paused due to billing state",
							result.processed,
						);
					}
				} catch (err) {
					await failSubgraphOperation(
						db,
						op.id,
						lockedBy,
						getErrorMessage(err),
						0,
					);
				} finally {
					clearInterval(heartbeat);
					activeOpController = null;
				}
			}
		} catch (err) {
			logger.error("shared_runner.tick_failed", {
				error: getErrorMessage(err),
			});
		} finally {
			ticking = false;
		}
	};

	await flushMeter();
	await tick();

	const pollTimer = setInterval(() => {
		void tick();
	}, pollIntervalMs);

	const meterTimer = setInterval(() => {
		void flushMeter();
	}, meterFlushIntervalMs);

	const stopReorgPoll =
		process.env.SUBGRAPH_SOURCE === "streams-index"
			? startStreamsReorgPoll(async (forkHeight) => {
					const all = await listSubgraphs(db);
					const source = blockSourceFactory(all);
					const range = await source.loadBlockRange(forkHeight, forkHeight);
					await handleSharedReorg(db, forkHeight, {
						replacementBlock: range.get(forkHeight),
						sandbox,
						meter,
						limits: cfg.limits,
					});
				})
			: undefined;

	logger.info("Shared subgraph runner ready", { lockedBy });

	return async () => {
		running = false;
		activeOpController?.abort("shutdown");
		clearInterval(pollTimer);
		clearInterval(meterTimer);
		stopReorgPoll?.();
		await flushMeter();
		logger.info("Shared subgraph runner stopped");
	};
}

if (import.meta.main) {
	assertDbSplit();
	const stop = await startSharedSubgraphRunner();
	const shutdown = async () => {
		await stop();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}
