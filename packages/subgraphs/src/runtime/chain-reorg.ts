import type {
	ChainReorgOrphanedEntry,
	ChainReorgRollbackEnvelope,
} from "@secondlayer/shared";
import { decodeTaggedStreamsCursor } from "@secondlayer/shared";
import type { Database, InsertWebhookOutbox } from "@secondlayer/shared/db";
import { getTargetDb } from "@secondlayer/shared/db";
import { REORG_ORPHANED_ERROR_PREFIX } from "@secondlayer/shared/db/queries/webhooks";
import type { StreamsReorgRow } from "@secondlayer/shared/index-http";
import { logger } from "@secondlayer/shared/logger";
import { type Kysely, sql } from "kysely";
import { tipCursor } from "./bitcoin-trigger-evaluator.ts";

/**
 * Reorg handling for direct chain-level webhooks.
 *
 * `forkHeight` is the shallowest height where the chain diverged. With a
 * `scope` (the Streams reorg row), only the blocks that reorg orphaned are
 * rolled back: heights `forkHeight..orphanedToHeight`, and at `forkHeight`
 * itself only the named `orphanedBlockHash`. The evaluator follows the new
 * canonical chain, so by the time the 15s reorg poll lands it may already have
 * applied canonical blocks above the orphaned range (or a replacement at the
 * fork height); rolling those back would recall events that are still true,
 * and their re-apply is suppressed by dedup (same block hash, same key).
 * Without a scope (callers that know only the height) every block
 * `>= forkHeight` is treated as orphaned. Orphaned blocks are
 * NOT re-fetchable from Index (it serves canonical only), so the chain
 * `webhook_outbox` rows we already wrote are the sole record of what we
 * delivered. We therefore:
 *
 *   1. classify every apply row `>= forkHeight` under `FOR UPDATE` (so the
 *      emitter's `SKIP LOCKED` claim can't touch one mid-classification):
 *      a row that was ever claimed or attempted MAY have reached the
 *      receiver — `attempt > 0` (a prior try, even if its lock has since
 *      expired) or `locked_until >= NOW()` (claimed, POST possibly still
 *      in flight). Only a row that is `attempt = 0` AND never claimed (or
 *      whose claim lock already expired) is genuinely never-sent and safe
 *      to drop outright.
 *   2. mark every "maybe delivered" pending row `dead` with
 *      `last_error` recording the fork, so it never retries into an
 *      orphaned chain, and fold it into the same rollback snapshot as the
 *      already-`delivered` rows — the receiver may have gotten either;
 *   3. emit one `chain.reorg.rollback` per affected webhook carrying that
 *      snapshot so the consumer can undo precisely, and stamp each rolled-back
 *      `delivered` row with `rolled_back_at` so a deep reorg that the indexer
 *      writes as one `chain_reorgs` row per height recalls each event once;
 *   4. rewind the evaluator cursor to `forkHeight - 1` so apply re-fires for the
 *      new canonical blocks. Surviving txs re-deliver under their new block_hash
 *      (the dedup key includes it); genuinely-orphaned txs do not.
 *
 * All four steps are one transaction, opened by bumping `reorg_generation` on
 * the evaluator row (which also takes its lock) — see `commitBatch` in
 * `trigger-evaluator-loop.ts` for the evaluator's side of that handshake.
 */

const MAX_ORPHANED_PER_SUB = 500;

/**
 * Which chain this reorg is for. Heights are NOT a reliable discriminator on
 * their own (Stacks ~9.06M, Bitcoin ~968k on mainnet, but they can overlap on
 * regtest/devnet) — the `event_type` filter below is what actually scopes a
 * reorg to its own rows, so a Bitcoin reorg can never sweep up Stacks rows at
 * a numerically-greater height (and vice versa). Defaults to `"stacks"`,
 * preserving every existing caller's behavior unchanged.
 */
export type ChainReorgChain = "stacks" | "bitcoin";

/** What one Streams reorg row orphaned, beyond its fork height. */
export type ChainReorgScope = {
	/** Highest orphaned height (inclusive). */
	orphanedToHeight: number;
	/** Hash of the block orphaned at `forkHeight`; null when the feed omits it. */
	orphanedBlockHash: string | null;
};

function rangeHeight(cursor: string | undefined): number {
	return Number(cursor?.split(":")[0]);
}

/** Height the evaluator rolls back from. Bitcoin's `fork_point_height` is the
 *  last common block, so its first orphaned block is `orphaned_range.from`. */
export function reorgForkHeight(
	reorg: StreamsReorgRow,
	chain: ChainReorgChain = "stacks",
): number {
	if (chain !== "bitcoin") return reorg.fork_point_height;
	const from = rangeHeight(reorg.orphaned_range?.from);
	return Number.isFinite(from) ? from : reorg.fork_point_height + 1;
}

/** Scope for one Streams reorg row. `orphaned_range.to` is `<height>:<index>`.
 *  The orphaned hash is the header hash, the domain `webhook_outbox.block_hash`
 *  holds; rows written before `old_block_hash` existed carry none. Bitcoin names
 *  its old tip, which is the block at the fork height only for a one-block reorg. */
export function reorgScope(
	reorg: StreamsReorgRow,
	chain: ChainReorgChain = "stacks",
): ChainReorgScope | undefined {
	const to = rangeHeight(reorg.orphaned_range?.to);
	const forkHeight = reorgForkHeight(reorg, chain);
	if (!Number.isFinite(to) || to < forkHeight) return undefined;
	const namesForkBlock = chain !== "bitcoin" || to === forkHeight;
	return {
		orphanedToHeight: to,
		orphanedBlockHash: namesForkBlock ? (reorg.old_block_hash ?? null) : null,
	};
}

/** The hash a chain apply row was emitted for: the column, else the payload
 *  (rows written before the column existed). */
const OUTBOX_BLOCK_HASH = sql<
	string | null
>`coalesce(block_hash, payload->>'block_hash')`;

const RUNE_APPLY_EVENT_TYPE_PREFIX = "chain.rune";

export async function handleChainReorg(
	forkHeight: number,
	db: Kysely<Database> = getTargetDb(),
	chain: ChainReorgChain = "stacks",
	scope?: ChainReorgScope,
): Promise<void> {
	// Everything runs in ONE transaction: classification, rollback rows and the
	// cursor rewind commit together or not at all, so a crash can never leave
	// rows rolled back with the cursor still past the fork (or the reverse).
	// The `FOR UPDATE` select below locks every affected row before any of them
	// are deleted, marked dead, or rolled back, so a concurrent emitter claim
	// (`FOR UPDATE SKIP LOCKED`) simply skips them until this transaction
	// commits — it can never observe a row mid-reclassification.
	await db.transaction().execute(async (trx) => {
		// First statement: take the evaluator row lock and bump the generation.
		// An evaluator batch committed before this point is visible to the
		// classification below (it held this lock until it committed); one that
		// loads its generation earlier and commits later sees the bump and rolls
		// back instead of emitting rows for the orphaned fork.
		await trx
			.updateTable("trigger_evaluator_state")
			.set({
				reorg_generation: sql`reorg_generation + 1`,
				updated_at: new Date(),
			})
			.where("id", "=", true)
			.execute();

		const now = new Date();
		const affected = await trx
			.selectFrom("webhook_outbox")
			.select([
				"id",
				"webhook_id",
				"tx_id",
				"payload",
				"status",
				"attempt",
				"locked_until",
				"block_height",
				"block_hash",
			])
			.select(OUTBOX_BLOCK_HASH.as("payload_block_hash"))
			.where("kind", "=", "chain")
			.where("block_height", ">=", forkHeight)
			.where("rolled_back_at", "is", null)
			.$if(scope !== undefined, (qb) =>
				qb.where("block_height", "<=", scope?.orphanedToHeight ?? forkHeight),
			)
			.$if(scope?.orphanedBlockHash != null, (qb) =>
				// At the fork height only the named block is orphaned; a row for
				// the replacement block there is canonical and stays.
				qb.where((eb) =>
					eb.or([
						eb("block_height", ">", forkHeight),
						eb(OUTBOX_BLOCK_HASH, "=", scope?.orphanedBlockHash ?? ""),
					]),
				),
			)
			.where((eb) =>
				chain === "bitcoin"
					? // Bitcoin only ever reorgs its own rune_*.apply rows. Scoping on
						// event_type (not just block_height) matters: Stacks heights (~9.06M)
						// are always >= a Bitcoin fork height (~968k), so without this a
						// Bitcoin reorg would otherwise sweep up every Stacks apply row too.
						eb("event_type", "like", `${RUNE_APPLY_EVENT_TYPE_PREFIX}%.apply`)
					: // Stacks touches every chain apply row EXCEPT Bitcoin's rune_*
						// ones — heights can overlap on regtest/devnet, so height alone
						// isn't a safe discriminator there either.
						eb.and([
							eb("event_type", "like", "chain.%.apply"),
							eb("event_type", "not like", `${RUNE_APPLY_EVENT_TYPE_PREFIX}%`),
						]),
			)
			.where((eb) =>
				eb.or([eb("status", "=", "pending"), eb("status", "=", "delivered")]),
			)
			.orderBy("block_height")
			.orderBy("id")
			.forUpdate()
			.execute();

		const toDeleteIds: string[] = [];
		const toMarkDeadIds: string[] = [];
		const toMarkRolledBackIds: string[] = [];
		const rollbackRows: {
			webhook_id: string;
			tx_id: string | null;
			payload: unknown;
			block_height: number | bigint;
			block_hash: string | null;
		}[] = [];

		for (const row of affected) {
			const entry = {
				...row,
				block_hash: row.block_hash ?? row.payload_block_hash,
			};
			if (row.status === "delivered") {
				toMarkRolledBackIds.push(row.id);
				rollbackRows.push(entry);
				continue;
			}
			const maybeDelivered =
				row.attempt > 0 ||
				(row.locked_until !== null && row.locked_until >= now);
			if (maybeDelivered) {
				toMarkDeadIds.push(row.id);
				rollbackRows.push(entry);
			} else {
				toDeleteIds.push(row.id);
			}
		}

		if (toDeleteIds.length > 0) {
			await trx
				.deleteFrom("webhook_outbox")
				.where("id", "in", toDeleteIds)
				.execute();
		}
		if (toMarkDeadIds.length > 0) {
			await trx
				.updateTable("webhook_outbox")
				.set({
					status: "dead",
					dead_reason: "orphaned",
					failed_at: now,
					last_error: `${REORG_ORPHANED_ERROR_PREFIX}${forkHeight}`,
					locked_by: null,
					locked_until: null,
				})
				.where("id", "in", toMarkDeadIds)
				.execute();
		}

		if (toMarkRolledBackIds.length > 0) {
			await trx
				.updateTable("webhook_outbox")
				.set({ rolled_back_at: now })
				.where("id", "in", toMarkRolledBackIds)
				.execute();
		}

		const bySub = new Map<string, ChainReorgOrphanedEntry[]>();
		for (const row of rollbackRows) {
			const list = bySub.get(row.webhook_id) ?? [];
			const payload = row.payload as { event?: unknown };
			list.push({
				tx_id: row.tx_id,
				block_hash: row.block_hash,
				block_height: Number(row.block_height),
				event: payload?.event ?? null,
			});
			bySub.set(row.webhook_id, list);
		}

		if (bySub.size > 0) {
			const forkTag = scope?.orphanedBlockHash
				? `:${scope.orphanedBlockHash}`
				: "";
			const rows: InsertWebhookOutbox[] = [];
			for (const [webhookId, entries] of bySub) {
				const truncated = entries.length > MAX_ORPHANED_PER_SUB;
				const payload: ChainReorgRollbackEnvelope = {
					action: "rollback",
					...(chain === "bitcoin" ? { chain: "bitcoin" as const } : {}),
					fork_point_height: forkHeight,
					orphaned: truncated
						? entries.slice(0, MAX_ORPHANED_PER_SUB)
						: entries,
					truncated,
				};
				rows.push({
					webhook_id: webhookId,
					kind: "chain",
					block_height: forkHeight,
					tx_id: null,
					row_pk: { fork_point_height: forkHeight },
					event_type: "chain.reorg.rollback",
					payload,
					// One rollback per (webhook, fork) — re-applying the same reorg is a
					// no-op. Namespaced per chain so a Stacks and a Bitcoin fork at the
					// same numeric height can't dedup each other.
					dedup_key:
						chain === "bitcoin"
							? `btcreorg:${webhookId}:${forkHeight}${forkTag}`
							: `chainreorg:${webhookId}:${forkHeight}${forkTag}`,
				});
			}
			await trx
				.insertInto("webhook_outbox")
				.values(rows)
				.onConflict((oc) => oc.columns(["webhook_id", "dedup_key"]).doNothing())
				.execute();
			logger.info("Chain reorg — emitted rollbacks", {
				forkPointHeight: forkHeight,
				webhooks: bySub.size,
				orphanedPending: toMarkDeadIds.length,
			});
		}

		// 4. Rewind the evaluator cursor so the new canonical blocks re-fire
		// applies. Stacks and Bitcoin each rewind their OWN column only —
		// they're separate clocks (see `ChainReorgChain`'s doc) sharing one row.
		if (chain === "bitcoin") {
			const cur = await trx
				.selectFrom("trigger_evaluator_state")
				.select("bitcoin_last_cursor")
				.where("id", "=", true)
				.forUpdate()
				.executeTakeFirst();
			const curHeight = cur?.bitcoin_last_cursor
				? bitcoinCursorHeight(cur.bitcoin_last_cursor)
				: null;
			if (curHeight !== null && curHeight >= forkHeight) {
				await trx
					.updateTable("trigger_evaluator_state")
					.set({
						// Loads read strictly after the cursor: park at the end of the
						// block below the fork so event 0 at forkHeight is re-read.
						bitcoin_last_cursor: tipCursor(forkHeight - 1),
						updated_at: new Date(),
					})
					.where("id", "=", true)
					.execute();
			}
			return;
		}
		const cur = await trx
			.selectFrom("trigger_evaluator_state")
			.select("last_processed_block")
			.where("id", "=", true)
			.forUpdate()
			.executeTakeFirst();
		if (cur && Number(cur.last_processed_block) >= forkHeight) {
			await trx
				.updateTable("trigger_evaluator_state")
				.set({ last_processed_block: forkHeight - 1, updated_at: new Date() })
				.where("id", "=", true)
				.execute();
		}
	});
}

function bitcoinCursorHeight(cursor: string): number | null {
	try {
		return decodeTaggedStreamsCursor(cursor).cursor.block_height;
	} catch {
		return null;
	}
}
