import { getErrorMessage } from "@secondlayer/shared";
import type { Database, Webhook } from "@secondlayer/shared/db";
import type { IndexHttpClient } from "@secondlayer/shared/index-http";
import { logger } from "@secondlayer/shared/logger";
import { isTestnetWebhookStack } from "@secondlayer/shared/mode";
import type { Kysely } from "kysely";
import { buildChainBlockSource } from "./block-source.ts";
import { chainDataReader } from "./chain-data-reader.ts";
import {
	type OutboxGap,
	blockTimeOf,
	buildSourcesMap,
	buildTraitContracts,
	chainSubsNeedTransactions,
	emitChainOutbox,
	emitSbtcOutbox,
	evaluateBlock,
	listOutboxGaps,
	loadSbtcEventsForRange,
	pendingOutboxCounts,
	referencedEventTypes,
	webhookMaxPendingOutbox,
} from "./trigger-evaluator.ts";

export const GAP_BACKFILL_BLOCKS = 200;

async function backfillGap(
	db: Kysely<Database>,
	sub: Webhook,
	gap: OutboxGap,
	budgetLeft: number,
	httpClient?: IndexHttpClient,
): Promise<{ next: number; enqueued: number }> {
	const to = Math.min(gap.to, gap.from + GAP_BACKFILL_BLOCKS - 1);
	const { sources, keyMeta } = buildSourcesMap([sub]);
	const source = buildChainBlockSource(
		referencedEventTypes([sub]),
		chainSubsNeedTransactions([sub]),
		httpClient,
	);
	const reader = chainDataReader({ httpClient });
	const blocks = await source.loadBlockRange(gap.from, to);
	const traitContracts = await buildTraitContracts([sub], to, { reader });
	const sbtcByHeight = await loadSbtcEventsForRange([sub], gap.from, to, {
		reader,
	});
	let enqueued = 0;
	let remaining = budgetLeft;
	let next = to + 1;
	for (let h = gap.from; h <= to; h++) {
		const bd = blocks.get(h) ?? (await source.loadBlockRange(h, h)).get(h);
		if (!bd) {
			next = h;
			break;
		}
		const blockTime = blockTimeOf(bd.block);
		const matches = evaluateBlock(bd, sources, traitContracts);
		let added = 0;
		if (matches.length > 0) {
			added += await emitChainOutbox(
				db,
				matches,
				keyMeta,
				h,
				bd.block.hash,
				blockTime,
			);
		}
		added += await emitSbtcOutbox(db, [sub], h, bd.block.hash, blockTime, {
			rows: sbtcByHeight.get(h) ?? [],
		});
		enqueued += added;
		remaining -= added;
		if (remaining <= 0) {
			next = h + 1;
			break;
		}
	}
	return { next, enqueued };
}

async function settleGap(
	db: Kysely<Database>,
	gap: OutboxGap,
	next: number,
): Promise<void> {
	const done = next > gap.to;
	await db
		.updateTable("webhooks")
		.set(
			done
				? { outbox_gap_from: null, outbox_gap_to: null }
				: { outbox_gap_from: next },
		)
		.where("id", "=", gap.id)
		.where("outbox_gap_from", "=", gap.from)
		.where("outbox_gap_to", "=", gap.to)
		.execute();
}

/**
 * Delivers matches the live loop skipped while a webhook's pending outbox was
 * at its cap. Re-evaluates the recorded gap in bounded slices once the queue
 * has drained below half the cap. Rows use the live dedup keys, so blocks that
 * were partly enqueued only gain their missing rows. A slice stops after the
 * block that spends the remaining room, so one block can exceed it.
 */
export async function backfillOutboxGaps(
	db: Kysely<Database>,
	subs: Webhook[],
	opts?: { httpClient?: IndexHttpClient },
): Promise<void> {
	if (subs.length === 0 || isTestnetWebhookStack()) return;
	const ids = subs.map((sub) => sub.id);
	const gaps = await listOutboxGaps(db, ids);
	if (gaps.length === 0) return;
	const cap = webhookMaxPendingOutbox();
	const pending = await pendingOutboxCounts(
		db,
		gaps.map((gap) => gap.id),
		cap,
	);
	for (const gap of gaps) {
		const count = pending.get(gap.id) ?? cap;
		if (count >= cap / 2) continue;
		const sub = subs.find((s) => s.id === gap.id);
		if (!sub) continue;
		try {
			const { next, enqueued } = await backfillGap(
				db,
				sub,
				gap,
				cap - count,
				opts?.httpClient,
			);
			if (next === gap.from) continue;
			await settleGap(db, gap, next);
			logger.info("Outbox gap backfilled", {
				event: "webhook_outbox_gap_backfilled",
				webhookId: sub.id,
				from: gap.from,
				to: next - 1,
				enqueued,
			});
		} catch (error) {
			logger.warn("Outbox gap backfill failed", {
				event: "webhook_outbox_gap_backfill_failed",
				webhookId: gap.id,
				error: getErrorMessage(error),
			});
		}
	}
}
