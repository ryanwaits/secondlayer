import { getSourceDb } from "@secondlayer/shared/db";
import type { Database, InsertEvent } from "@secondlayer/shared/db/schema";
import { logger } from "@secondlayer/shared/logger";
import { LocalClient } from "@secondlayer/shared/node/local-client";
import type { Kysely } from "kysely";
import {
	clearAdoptedContender,
	findSettledFork,
	stageForkContender,
} from "./fork-choice.ts";
import {
	parseBlock,
	parseEvent,
	parseStateWrites,
	parseTransaction,
	parseVmEvent,
	stripNullBytes,
	vmTxIndexById,
} from "./parser.ts";
import { persistBlock } from "./persist.ts";
import {
	RECONCILE_LOOKBACK_HEIGHTS,
	detectReorg,
	handleReorg,
	reconcileReorgedRange,
	withApplyLock,
} from "./reorg.ts";
import { validateStreamsEventPayload } from "./streams-payload-schema.ts";
import type {
	NewBlockPayload,
	TransactionPayload,
} from "./types/node-events.ts";

// Opt-in (default off): validate decoded event payloads and dead-letter the
// malformed ones for observability. The event is still persisted regardless, so
// this never drops chain data. Off by default to keep the ingest hot path lean.
const STREAMS_PAYLOAD_VALIDATION_ENABLED =
	process.env.STREAMS_PAYLOAD_VALIDATION === "true";

export async function recordDeadLetterEvents(
	db: Kysely<Database>,
	evts: InsertEvent[],
): Promise<void> {
	const rows = evts
		.map((evt) => {
			const reason = validateStreamsEventPayload(evt.type, evt.data);
			return reason
				? {
						block_height: evt.block_height,
						tx_id: evt.tx_id,
						event_index: evt.event_index,
						event_type: evt.type,
						data: evt.data,
						reason,
					}
				: null;
		})
		.filter((row): row is NonNullable<typeof row> => row !== null);

	if (rows.length === 0) return;

	// Best-effort: a dead-letter write must never fail ingestion.
	try {
		await db.insertInto("dead_letter_events").values(rows).execute();
		logger.warn("Dead-lettered malformed event payloads", {
			count: rows.length,
			blockHeight: evts[0]?.block_height,
		});
	} catch (err) {
		logger.error("Failed to record dead-letter events", { error: err });
	}
}

/**
 * In-process block ingestion — the single path for indexing a block, whether it
 * arrives over HTTP (`POST /new_block` from the node event observer) or from an
 * internal producer (tip-follower, auto-backfill). Internal producers call this
 * directly rather than self-POSTing to localhost, which is wrong behind a load
 * balancer and the reason this was extracted.
 */

let lastSeenHeight = 0;
let blocksReceivedOutOfOrder = 0;
let parentHashMismatches = 0;

export function initIngestState(highestSeenBlock: number): void {
	lastSeenHeight = highestSeenBlock;
}

export function getIngestTelemetry(): {
	lastSeenHeight: number;
	blocksReceivedOutOfOrder: number;
	parentHashMismatches: number;
} {
	return { lastSeenHeight, blocksReceivedOutOfOrder, parentHashMismatches };
}

export type IngestResult = {
	status: "ok" | "duplicate" | "staged";
	block_height: number;
	transactions: number;
	events: number;
};

/**
 * Apply one block. Takes the cluster-wide apply lock itself, so every caller
 * (HTTP, spool drain, tip-follower, integrity backfill) is serialized with the
 * journal applier. The applier already holds the lock for its whole batch and
 * passes `applyLockHeld`.
 */
export async function ingestNewBlock(
	payload: NewBlockPayload,
	options?: { network?: string; applyLockHeld?: boolean },
): Promise<IngestResult> {
	if (options?.applyLockHeld) return ingestLocked(payload, options);
	return withApplyLock(getSourceDb(), () =>
		ingestLocked(payload, { ...options, applyLockHeld: true }),
	);
}

async function ingestLocked(
	payload: NewBlockPayload,
	options?: { network?: string; applyLockHeld?: boolean },
): Promise<IngestResult> {
	const db = getSourceDb();

	logger.info("Received new block", {
		height: payload.block_height,
		hash: payload.block_hash,
	});

	const settled = await findSettledFork(
		db,
		payload.block_height,
		payload.parent_block_hash,
	);
	if (settled) {
		logger.warn("Chain settled a staged fork — adopting the contender", {
			height: settled.height,
			winner: settled.blockHash,
			loser: settled.incumbentHash,
			decidedBy: payload.block_hash,
		});
		// Capture the incumbent before the sweep hides it: once the contender
		// overwrites this height the deposed block's payload is unrecoverable (the
		// node never re-sends it), so a chain that settles BACK onto the incumbent's
		// branch could never restore this row. Five fork points sat corrupted for
		// months exactly this way under the pre-staging code. Staging the deposed
		// block as a contender gives the flip-back the same one-block settlement
		// path a normal fork gets.
		const localClient = new LocalClient();
		const sweptRows = await db
			.selectFrom("blocks")
			.select(["height", "hash"])
			.where("canonical", "=", true)
			.where("height", ">=", settled.height)
			.orderBy("height", "asc")
			.limit(64)
			.execute();
		const deposedEntries: Array<{
			height: number;
			expectedHash: string;
			payload: Awaited<ReturnType<LocalClient["getBlockForReplay"]>>;
		}> = [];
		for (const row of sweptRows) {
			const height = Number(row.height);
			const expectedHash =
				height === settled.height ? settled.incumbentHash : row.hash;
			const replayPayload = await localClient.getBlockForReplay(db, height);
			deposedEntries.push({
				height,
				expectedHash,
				payload: replayPayload,
			});
		}
		await handleReorg(
			settled.height,
			settled.incumbentHash,
			settled.blockHash,
			(settled.payload as NewBlockPayload).index_block_hash,
		);
		let settledHeightSeen = false;
		for (const entry of deposedEntries) {
			if (entry.height === settled.height) {
				settledHeightSeen = true;
			}
			if (entry.payload && entry.payload.block_hash === entry.expectedHash) {
				await stageForkContender(db, {
					height: entry.height,
					blockHash: entry.payload.block_hash,
					parentHash: entry.payload.parent_block_hash,
					incumbentHash:
						entry.height === settled.height
							? settled.blockHash
							: entry.expectedHash,
					payload: entry.payload,
				});
			} else {
				logger.warn("Deposed incumbent could not be staged for flip-back", {
					height: entry.height,
					incumbent: entry.expectedHash,
					reconstructed: entry.payload?.block_hash ?? null,
				});
			}
		}
		if (!settledHeightSeen) {
			logger.warn("Deposed incumbent could not be staged for flip-back", {
				height: settled.height,
				incumbent: settled.incumbentHash,
				reconstructed: null,
			});
		}
		// Replays through this same path, so a fork several blocks deep unwinds
		// one height at a time. Each step is strictly lower, so this terminates.
		await ingestLocked(settled.payload as NewBlockPayload, options);
		await clearAdoptedContender(db, settled.height, settled.blockHash);

		// The settle above only re-establishes settled.height itself. A tx a
		// same-height collision (or the old doNothing re-mine bug) moved off a
		// LOWER height never shows up as a hash mismatch there — that height's
		// block never changed — so self-heal a trailing window against the
		// journal every time a reorg resettles. See reconcileReorgedRange.
		//
		// Caught, not propagated: the settle above already landed correctly (its
		// own fail-loud assertion inside persistBlock covers that), and this is
		// an additional backward-looking safety net, not a requirement for THIS
		// block to count as ingested. It throws when a height in range has no
		// journal payload — expected for internal producers that never journal
		// (tests, auto-backfill replaying from local rows, pre-journal heights)
		// — which must not crash a settle that otherwise succeeded.
		try {
			const tipRow = await db
				.selectFrom("blocks")
				.select("height")
				.where("canonical", "=", true)
				.orderBy("height", "desc")
				.limit(1)
				.executeTakeFirst();
			const currentTip = tipRow ? Number(tipRow.height) : settled.height;
			const reconciled = await reconcileReorgedRange(
				db,
				Math.max(1, settled.height - RECONCILE_LOOKBACK_HEIGHTS),
				currentTip,
				{ lockHeld: true },
			);
			if (reconciled.repaired > 0) {
				logger.warn("Post-reorg reconcile repaired heights the settle missed", {
					settledHeight: settled.height,
					...reconciled,
				});
			}
		} catch (err) {
			logger.error("Post-reorg reconcile could not verify its window", {
				settledHeight: settled.height,
				error: err instanceof Error ? err.message : String(err),
			});
		}
	}

	const reorgCheck = await detectReorg(
		payload.block_height,
		payload.block_hash,
	);
	if (reorgCheck.isReorg && reorgCheck.oldHash) {
		await stageForkContender(db, {
			height: payload.block_height,
			blockHash: payload.block_hash,
			parentHash: payload.parent_block_hash,
			incumbentHash: reorgCheck.oldHash,
			payload,
		});
		return {
			status: "staged",
			block_height: payload.block_height,
			transactions: 0,
			events: 0,
		};
	}
	{
		const existing = await db
			.selectFrom("blocks")
			.selectAll()
			.where("height", "=", payload.block_height)
			.where("hash", "=", payload.block_hash)
			.where("canonical", "=", true)
			.limit(1)
			.execute();

		if (existing.length > 0) {
			logger.debug("Duplicate block, skipping", {
				height: payload.block_height,
			});
			return {
				status: "duplicate",
				block_height: payload.block_height,
				transactions: 0,
				events: 0,
			};
		}
	}

	if (lastSeenHeight > 0 && payload.block_height < lastSeenHeight) {
		blocksReceivedOutOfOrder++;
		logger.debug("Block received out of order", {
			height: payload.block_height,
			lastSeen: lastSeenHeight,
			outOfOrderCount: blocksReceivedOutOfOrder,
		});
	}
	if (payload.block_height > lastSeenHeight) {
		lastSeenHeight = payload.block_height;
	}

	if (payload.block_height > 1) {
		const parentRow = await db
			.selectFrom("blocks")
			.select("hash")
			.where("height", "=", payload.block_height - 1)
			.where("canonical", "=", true)
			.limit(1)
			.executeTakeFirst();

		if (!parentRow) {
			logger.warn("Missing parent block", {
				height: payload.block_height,
				parentHeight: payload.block_height - 1,
			});
		} else if (parentRow.hash !== payload.parent_block_hash) {
			// The block is still persisted (availability over strictness), but a
			// mismatch here means the row below is off the chain this block extends —
			// every fork-point corruption to date announced itself in this log line.
			parentHashMismatches++;
			logger.error("Parent hash mismatch — fork-point row likely wrong", {
				height: payload.block_height,
				expectedParent: payload.parent_block_hash,
				storedParent: parentRow.hash,
				repair: `repair-fork-block.ts --height ${payload.block_height - 1}`,
			});
		}
	}

	const block = parseBlock(payload);
	const txs = payload.transactions
		.map((tx: TransactionPayload) => parseTransaction(tx, payload.block_height))
		.filter((tx): tx is NonNullable<typeof tx> => tx !== null)
		.map((tx) => stripNullBytes(tx) as typeof tx);

	const evts = payload.events
		.map((evt) => parseEvent(evt, payload.block_height))
		.filter((evt): evt is NonNullable<typeof evt> => evt !== null)
		.map((evt) => stripNullBytes(evt) as typeof evt);

	const txIndexById = vmTxIndexById(payload.transactions);
	const vmEvts = Array.isArray(payload.vm_events)
		? payload.vm_events
				.map((evt, i) =>
					parseVmEvent(evt, payload.block_height, i, txIndexById),
				)
				.filter((evt): evt is NonNullable<typeof evt> => evt !== null)
				.map((evt) => stripNullBytes(evt) as typeof evt)
		: [];
	const stateWrites = parseStateWrites(
		payload.state_writes,
		payload.block_height,
	);

	await persistBlock(db, {
		block,
		txs,
		evts,
		vmEvts,
		stateWrites,
		blockHeight: payload.block_height,
		network: options?.network,
	});

	if (STREAMS_PAYLOAD_VALIDATION_ENABLED) {
		await recordDeadLetterEvents(db, evts);
	}

	logger.info("Block indexed successfully", {
		height: payload.block_height,
		transactions: txs.length,
		events: evts.length,
		vmEvents: vmEvts.length,
		stateWrites: stateWrites.length,
	});

	return {
		status: "ok",
		block_height: payload.block_height,
		transactions: txs.length,
		events: evts.length,
	};
}
