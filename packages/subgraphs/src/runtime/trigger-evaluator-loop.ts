import { getErrorMessage } from "@secondlayer/shared";
import type { Database, InsertWebhookOutbox } from "@secondlayer/shared/db";
import { getTargetDb } from "@secondlayer/shared/db";
import { listActiveChainWebhooks } from "@secondlayer/shared/db/queries/webhooks";
import type { IndexHttpClient } from "@secondlayer/shared/index-http";
import { logger } from "@secondlayer/shared/logger";
import { isTestnetWebhookStack } from "@secondlayer/shared/mode";
import { type Kysely, sql } from "kysely";
import {
	PublicApiBlockSource,
	buildChainBlockSource,
	buildHttpClient,
} from "./block-source.ts";
import { chainDataReader } from "./chain-data-reader.ts";
import { boundSourceTip } from "./decoder-bound.ts";
import { backfillOutboxGaps } from "./outbox-gap-backfill.ts";
import {
	blockTimeOf,
	buildSourcesMap,
	buildTraitContracts,
	capRowsPerWebhook,
	chainApplyRows,
	chainSubsNeedTransactions,
	emitSbtcSettlementOutbox,
	evaluateBlock,
	insertOutboxRows,
	loadSbtcEventsForRange,
	pendingOutboxCounts,
	referencedDecoderNames,
	referencedEventTypes,
	sbtcApplyRows,
	webhookMaxPendingOutbox,
	widenOutboxGap,
} from "./trigger-evaluator.ts";

const CHAIN_SUB_WARN_THRESHOLD = 5000; // observability only — not a cap.

/**
 * The chain-trigger evaluator: a single global loop that drives direct
 * chain-level webhooks. It reads canonical blocks off the public
 * Index/Streams clock (the same `PublicApiBlockSource` the re-pointed subgraph
 * runtime uses), runs the shared matcher against every active chain
 * webhook, and writes apply-envelope rows to `webhook_outbox` — which
 * the existing emitter then delivers, signed, unchanged.
 *
 * Forward-looking by design: a fresh cursor (or no chain webhooks) fast-
 * forwards to tip, so webhooks start at the chain head and never trigger a
 * historical backfill. Reorgs rewind the cursor via `handleChainReorg`.
 */

const POLL_MS = 5_000;
// Long-poll budget for a tick that finds nothing new — a
// caught-up evaluator holds its tip request open instead of sleeping POLL_MS
// and re-asking. Kept under `MAX_INDEX_WAIT_SECONDS` (25) with headroom.
const WAIT_SECONDS = 20;
const BATCH = 200;
const MAX_BLOCKS_PER_TICK = 2_000;

// Shared testnet stack rules (SHARED_WEBHOOK_STACK=true on testnet only). Testnet is
// free and has no backfill, so the loop protects itself and the host the
// paying tenants share.
const TESTNET_WIPE_GAP = 1_000;
/** Testnet ingest has no backfill: a missing height this far under tip is a
 *  permanent hole, not lag. */
const TESTNET_HOLE_DEPTH = 6;
const TESTNET_MAX_EVENT_AGE_MS = 3_600_000;
const TESTNET_OUTBOX_LIMIT = 100_000;

// A concurrent reorg rewind and the evaluator's forward advance target the same
// `trigger_evaluator_state` row. FOR UPDATE serializes the writes but not the
// *staleness* of a batch loaded before the rewind: its blocks may belong to the
// orphaned fork. `reorg_generation` on that row, bumped inside the rewind
// transaction, closes it. The evaluator reads the generation before it loads a
// batch, then re-checks it under the row lock in the transaction that inserts the
// batch's outbox rows and advances the cursor. A reorg that committed in between
// makes the batch roll back; one that commits after is classified by the reorg
// handler, which sees the rows because it takes the same lock first.

/** The persisted reorg generation, 0 when the state row is missing. */
export async function readReorgGeneration(
	db: Kysely<Database>,
): Promise<number> {
	const row = await db
		.selectFrom("trigger_evaluator_state")
		.select("reorg_generation")
		.where("id", "=", true)
		.executeTakeFirst();
	return row ? Number(row.reorg_generation) : 0;
}

async function readCursor(db: Kysely<Database>): Promise<number> {
	const row = await db
		.selectFrom("trigger_evaluator_state")
		.select("last_processed_block")
		.where("id", "=", true)
		.executeTakeFirst();
	return row ? Number(row.last_processed_block) : 0;
}

type CursorCommit = {
	advanced: boolean;
	reorged: boolean;
	/** Whatever `emit` returned; 0 when the commit was rejected. */
	emitted: number;
};

/**
 * Lock the evaluator row, reject the commit if a reorg moved the generation
 * since `generation` was read, run `emit` (outbox inserts) on the same
 * transaction, then move the cursor to `to`, never backwards. Emit and advance
 * land together or not at all. `dedup_key` stays the duplicate-delivery
 * backstop for anything that still re-runs.
 */
async function commitBatch(
	db: Kysely<Database>,
	to: number,
	generation: number,
	emit?: (trx: Kysely<Database>) => Promise<number>,
): Promise<CursorCommit> {
	return db.transaction().execute(async (trx) => {
		const cur = await trx
			.selectFrom("trigger_evaluator_state")
			.select(["last_processed_block", "reorg_generation"])
			.where("id", "=", true)
			.forUpdate()
			.executeTakeFirst();
		if (Number(cur?.reorg_generation ?? 0) !== generation) {
			return { advanced: false, reorged: true, emitted: 0 };
		}
		const emitted = emit ? await emit(trx) : 0;
		if (cur && Number(cur.last_processed_block) < to) {
			await trx
				.updateTable("trigger_evaluator_state")
				.set({ last_processed_block: to, updated_at: new Date() })
				.where("id", "=", true)
				.execute();
			return { advanced: true, reorged: false, emitted };
		}
		return { advanced: false, reorged: false, emitted };
	});
}

/**
 * Advance the global cursor to `to`, never backwards. The `FOR UPDATE` +
 * `< to` guard serializes concurrent evaluators; the generation re-check
 * rejects an advance whose `to` was computed before a reorg rewound the cursor.
 */
export async function advanceCursor(
	db: Kysely<Database>,
	to: number,
	generation: number,
): Promise<{ advanced: boolean; reorged: boolean }> {
	const { advanced, reorged } = await commitBatch(db, to, generation);
	return { advanced, reorged };
}

/**
 * One catch-up pass: process new canonical blocks for all active chain
 * webhooks and emit matches. Returns the number of outbox rows written.
 * Extracted from the timer loop for testing.
 */
export type EvaluatorTickResult = {
	emitted: number;
	/** True when this tick advanced the cursor at least once — a caller can
	 *  use this to re-run immediately instead of waiting out the poll
	 *  interval, so a backlog drains without idle gaps between ticks. */
	advanced: boolean;
	/** Raw (pre-decoder-bound) source tip observed this tick, or `null` when
	 *  the tick bailed before fetching one (no chain webhooks matter here —
	 *  it still fetches to feed sBTC settlement scanning's early returns).
	 *  Fed back as the next tick's `knownTip` so a long-poll has a baseline
	 *  to compare against. */
	rawTip: number | null;
	/** True exactly when this tick found the cursor already at (or past) the
	 *  bound tip — caught up, nothing to process. The next tick can safely
	 *  long-poll instead of sleeping `POLL_MS` blind. False on every other
	 *  return path (no chain data yet, a decoder stall, or a batch that still
	 *  advanced the cursor) so a genuinely stuck evaluator keeps falling back
	 *  to the plain timer instead of long-polling a condition `wait` cannot
	 *  fix. */
	idleAtTip: boolean;
};

async function testnetOutboxFull(db: Kysely<Database>): Promise<boolean> {
	const { rows } = await sql<{ n: string }>`
		SELECT count(*) AS n FROM (
			SELECT 1 FROM webhook_outbox WHERE status = 'pending' LIMIT ${TESTNET_OUTBOX_LIMIT + 1}
		) pending
	`.execute(db);
	return Number(rows[0]?.n ?? 0) > TESTNET_OUTBOX_LIMIT;
}

export async function runEvaluatorOnce(
	db: Kysely<Database> = getTargetDb(),
	opts?: {
		/** Long-poll the tip fetch this many seconds (clamped server-side to
		 *  `MAX_INDEX_WAIT_SECONDS`) instead of returning immediately. Only
		 *  useful together with `knownTip` — see `BlockSource.getTip`. */
		waitSeconds?: number;
		/** The raw tip THIS evaluator last observed — the baseline `waitSeconds`
		 *  needs to know whether anything has changed. */
		knownTip?: number;
		/** Reused across ticks so `IndexHttpClient.waitIsSupported()`
		 *  reflects this server's real capability instead of resetting on
		 *  every call. Defaults to a fresh client (unchanged behavior) when
		 *  omitted — tests and one-off callers don't need to care. */
		httpClient?: IndexHttpClient;
	},
): Promise<EvaluatorTickResult> {
	const tickStart = Date.now();
	let emitted = 0;
	let advanced = false;
	let idleAtTip = false;
	let rawTip: number | null = null;
	let boundTip: number | null = null;
	let cursorBefore: number | null = null;
	let cursorAfter: number | null = null;
	const waitRequested = (opts?.waitSeconds ?? 0) > 0;
	let waitMs = 0;
	try {
		// Snapshot BEFORE reading the cursor: a rewind between this read and the
		// cursor read below still trips the guard when the batch commits
		// (conservative — one wasted tick, never a clobber).
		const generation = await readReorgGeneration(db);
		const activeSubs = await listActiveChainWebhooks(db);
		const outboxCap = webhookMaxPendingOutbox();
		const pendingCounts = await pendingOutboxCounts(
			db,
			activeSubs.map((sub) => sub.id),
			outboxCap,
		);
		const cappedIds = new Set(
			[...pendingCounts].filter(([, n]) => n >= outboxCap).map(([id]) => id),
		);
		if (cappedIds.size > 0) {
			logger.warn("Webhook pending outbox at cap, skipping enqueue", {
				event: "webhook_outbox_cap_reached",
				webhookIds: [...cappedIds],
				cap: outboxCap,
			});
		}
		const chainSubs =
			cappedIds.size > 0
				? activeSubs.filter((sub) => !cappedIds.has(sub.id))
				: activeSubs;
		const outboxBudget = new Map(
			chainSubs.map((sub) => [
				sub.id,
				outboxCap - (pendingCounts.get(sub.id) ?? 0),
			]),
		);
		if (activeSubs.length >= CHAIN_SUB_WARN_THRESHOLD) {
			logger.warn("Active chain webhook count is high", {
				event: "chain_sub_load_high",
				count: activeSubs.length,
				threshold: CHAIN_SUB_WARN_THRESHOLD,
			});
		}

		const testnet = isTestnetWebhookStack();
		if (testnet && (await testnetOutboxFull(db))) {
			logger.error("Testnet outbox is full, evaluation paused", {
				event: "testnet_outbox_full",
				limit: TESTNET_OUTBOX_LIMIT,
			});
			return { emitted, advanced, rawTip, idleAtTip };
		}

		// Testnet reads only the API: the Postgres fallback is this stack's empty
		// local tap, which would pass an API failure off as a hole.
		const source = testnet
			? new PublicApiBlockSource(
					opts?.httpClient ?? buildHttpClient(),
					referencedEventTypes(chainSubs),
					undefined,
					chainSubsNeedTransactions(chainSubs),
				)
			: buildChainBlockSource(
					referencedEventTypes(chainSubs),
					chainSubsNeedTransactions(chainSubs),
					opts?.httpClient,
				);
		const reader = chainDataReader({ httpClient: opts?.httpClient });
		// sBTC settlement webhooks fire on Bitcoin confirmations, async to Stacks
		// blocks — scan every tick on their own cursor, independent of (and before)
		// the block-cursor early returns below. It doesn't depend on the tip's
		// round trip — run them concurrently instead of stacking the scan in
		// front of the network hop.
		// `getTip` timed on its own (not the whole Promise.all) so `waitMs` is
		// the wait round trip itself, not inflated or hidden by the concurrent
		// settlement scan racing alongside it.
		const getTipStart = Date.now();
		const [settlementEmitted, tip0] = await Promise.all([
			emitSbtcSettlementOutbox(db, chainSubs, { reader, generation }),
			source
				.getTip({ wait: opts?.waitSeconds, knownHeight: opts?.knownTip })
				.finally(() => {
					waitMs = Date.now() - getTipStart;
				}),
		]);
		emitted = settlementEmitted;
		rawTip = tip0;
		if (rawTip <= 0) return { emitted, advanced, rawTip, idleAtTip };

		const bound = await boundSourceTip(
			rawTip,
			referencedDecoderNames(chainSubs),
			{
				// Reads the SAME tip envelope the `source.getTip()` call above just
				// fetched (remote mode only) — no second request. Lets the bound
				// narrow to the decoders these webhooks actually reference instead of
				// `rawTip`'s conservative cross-decoder floor, without reintroducing
				// the old per-tick `/public/status` poll.
				remoteDecodedHeights: source.getDecodedHeights?.(),
			},
		);
		if (!bound.ok) {
			logger.warn("Chain evaluator stalled: missing decoder checkpoint", {
				event: "chain_evaluator_decoder_stall",
				missing: bound.missing,
			});
			return { emitted, advanced, rawTip, idleAtTip };
		}
		if (bound.floor !== null && bound.floor < rawTip) {
			logger.debug("Chain evaluator tip bounded by decoder progress", {
				event: "chain_evaluator_decoder_floor",
				rawTip,
				floor: bound.floor,
				tip: bound.tip,
			});
		}
		const tip = bound.tip;
		boundTip = tip;

		const cursor = await readCursor(db);
		cursorBefore = cursor;
		cursorAfter = cursor;
		// The testnet chain was reset under us: restart from the new tip. Dedup
		// covers any re-walked block, and the age rule skips old ones.
		if (testnet && rawTip < cursor - TESTNET_WIPE_GAP) {
			await db
				.updateTable("trigger_evaluator_state")
				.set({
					last_processed_block: rawTip,
					reorg_generation: sql`reorg_generation + 1`,
					updated_at: new Date(),
				})
				.where("id", "=", true)
				.execute();
			cursorAfter = rawTip;
			logger.error("Testnet chain reset, evaluator cursor rewound", {
				event: "testnet_cursor_reset",
				rawTip,
				cursor,
			});
			return { emitted, advanced: true, rawTip, idleAtTip: false };
		}
		if (cursor === 0 || chainSubs.length === 0) {
			if (cursor > 0 && cappedIds.size > 0 && tip > cursor) {
				await widenOutboxGap(db, [...cappedIds], cursor + 1, tip);
			}
			const res = await advanceCursor(db, tip, generation);
			if (res.advanced) {
				cursorAfter = tip;
				advanced = true;
			}
			return { emitted, advanced, rawTip, idleAtTip };
		}
		if (cursor >= tip) {
			idleAtTip = true;
			await backfillOutboxGaps(db, activeSubs, {
				httpClient: opts?.httpClient,
			});
			return { emitted, advanced, rawTip, idleAtTip };
		}

		const { sources, keyMeta } = buildSourcesMap(chainSubs);
		const target = Math.min(tip, cursor + MAX_BLOCKS_PER_TICK);
		for (let from = cursor + 1; from <= target; from = from + BATCH) {
			const to = Math.min(from + BATCH - 1, target);
			const blocks = await source.loadBlockRange(from, to);
			const traitContracts = await buildTraitContracts(chainSubs, to, {
				reader,
			});
			// One sBTC read per batch. A failed read throws out of the tick
			// before anything in this batch is emitted, so the cursor stays
			// before it — never "no rows".
			const sbtcByHeight = await loadSbtcEventsForRange(chainSubs, from, to, {
				reader,
			});
			let lastDone = to;
			let stopped = false;
			let staleSkipped = 0;
			// Every network read happens here, before the commit transaction below
			// opens: the evaluator row lock is held only for matching and inserts.
			const resolved: {
				height: number;
				bd: NonNullable<ReturnType<typeof blocks.get>>;
				blockTime: Date | undefined;
			}[] = [];
			for (let h = from; h <= to; h++) {
				let bd = blocks.get(h);
				if (!bd) {
					bd = (await source.loadBlockRange(h, h)).get(h);
				}
				if (!bd && testnet && h <= tip - TESTNET_HOLE_DEPTH) {
					logger.warn("Testnet block missing below the tip, skipping", {
						event: "testnet_block_skipped",
						blockHeight: h,
					});
					continue;
				}
				if (!bd) {
					// Every source returns an entry for every canonical height (empty
					// blocks included), so a missing one means its data is not available
					// yet. Skipping it would drop that block's deliveries for good — a
					// tenant stack even falls back to an empty local tap when hosted
					// Index errors. Stop with the cursor BEFORE it; the next tick
					// re-attempts it.
					logger.warn(
						"Chain evaluator: block missing, deferring to next tick",
						{
							blockHeight: h,
						},
					);
					lastDone = h - 1;
					stopped = true;
					break;
				}
				const blockTime = blockTimeOf(bd.block);
				if (
					testnet &&
					blockTime &&
					Date.now() - blockTime.getTime() > TESTNET_MAX_EVENT_AGE_MS
				) {
					staleSkipped++;
					continue;
				}
				resolved.push({ height: h, bd, blockTime });
			}
			if (staleSkipped > 0) {
				logger.warn("Testnet blocks older than an hour were not delivered", {
					event: "testnet_blocks_stale",
					count: staleSkipped,
					from,
					to,
				});
			}
			if (lastDone >= from) {
				const res = await commitBatch(db, lastDone, generation, async (trx) => {
					const outboxRows: InsertWebhookOutbox[] = [];
					for (const { height, bd, blockTime } of resolved) {
						const matches = evaluateBlock(bd, sources, traitContracts);
						if (matches.length > 0) {
							const built = chainApplyRows(
								matches,
								keyMeta,
								height,
								bd.block.hash,
								blockTime,
							);
							for (const row of capRowsPerWebhook(built, outboxBudget)) {
								outboxRows.push(row);
							}
						}
						const sbtcRows = sbtcByHeight.get(height);
						if (sbtcRows && sbtcRows.length > 0) {
							const builtSbtc = sbtcApplyRows(
								chainSubs,
								height,
								bd.block.hash,
								sbtcRows,
								blockTime,
							);
							for (const row of capRowsPerWebhook(builtSbtc, outboxBudget)) {
								outboxRows.push(row);
							}
						}
					}
					const count = await insertOutboxRows(trx, outboxRows);
					const first = resolved[0]?.height;
					const last = resolved[resolved.length - 1]?.height;
					if (first !== undefined && last !== undefined) {
						const gapIds = new Set(cappedIds);
						for (const [id, left] of outboxBudget) {
							if (left <= 0) gapIds.add(id);
						}
						await widenOutboxGap(trx, [...gapIds], first, last);
					}
					return count;
				});
				emitted += res.emitted;
				if (res.advanced) {
					cursorAfter = lastDone;
					advanced = true;
				}
				if (res.reorged) break;
			}
			if (stopped) break;
		}
		await backfillOutboxGaps(db, activeSubs, { httpClient: opts?.httpClient });
		return { emitted, advanced, rawTip, idleAtTip };
	} finally {
		logger.info("Chain evaluator tick", {
			event: "chain_evaluator_tick",
			raw_tip: rawTip,
			bound_tip: boundTip,
			cursor_before: cursorBefore,
			cursor_after: cursorAfter,
			emitted,
			tick_ms: Date.now() - tickStart,
			wait_requested: waitRequested,
			known_height: opts?.knownTip ?? null,
			wait_ms: waitMs,
			wait_outcome: classifyWaitOutcome({
				waitRequested,
				waitSupported: opts?.httpClient?.waitIsSupported() ?? true,
				knownHeight: opts?.knownTip,
				rawTip,
			}),
		});
	}
}

/**
 * Delay before the next tick. No overlap: the next tick is armed only once
 * this one fully finishes — this just decides how long to wait first. A tick
 * that advanced the cursor means there was a backlog to drain — re-arm
 * immediately (0ms) instead of waiting out the poll interval, so catching up
 * after downtime (or just a slow block) doesn't pay a poll-interval gap
 * between every batch. A tick that made no progress (idle, or stalled on a
 * missing decoder) falls back to the poll timer as before.
 */
export function nextTickDelayMs(advanced: boolean, pollMs: number): number {
	return advanced ? 0 : pollMs;
}

/**
 * Should the tick about to run ask the server to hold its tip request
 * (long-poll) instead of returning immediately? True only when the PREVIOUS
 * tick found nothing to do at the tip (`idleAtTip`) AND the server is still
 * known to support `wait` — an older server already forced a plain answer
 * (see `IndexHttpClient.waitIsSupported`), so a stalled wait capability
 * degrades back to plain polling exactly like never having it.
 */
export function shouldWaitThisTick(
	previousIdleAtTip: boolean,
	waitSupported: boolean,
): boolean {
	return previousIdleAtTip && waitSupported;
}

/**
 * Delay before scheduling the NEXT tick. A tick that itself long-polled
 * already spent its waiting time inside the call — re-arm immediately (0ms)
 * so a caught-up evaluator keeps one continuous long-poll going instead of
 * ALSO sleeping `pollMs` on top of it. A tick that did NOT wait keeps the
 * original timer-based pacing (`nextTickDelayMs`).
 */
export function delayAfterTick(
	usedWait: boolean,
	advanced: boolean,
	pollMs: number,
): number {
	return usedWait ? 0 : nextTickDelayMs(advanced, pollMs);
}

/** Floor (ms) a genuine `wait` round trip must clear before `delayAfterTick`
 *  trusts it enough to re-arm at 0. Deliberately generous relative to any
 *  real network hop (~100ms) but small relative to `WAIT_SECONDS` (20_000ms),
 *  so it only trips on a wait that plainly never held. */
export const MIN_REAL_WAIT_MS = 2_000;

/** Why this tick's tip fetch returned — `chain_evaluator_tick` instrumentation
 *  for classifying a miss (a tick that took far longer than the p50) after the
 *  fact instead of guessing from `tick_ms` alone. */
export type WaitOutcome =
	| "not_requested"
	| "not_supported"
	| "tip_moved"
	| "timeout";

/**
 * Classify why `source.getTip()` returned when it did, from the same signals
 * the tick already has on hand: did it ask to wait at all, did the client
 * still believe the server supports `wait` (a 400 on an earlier call — an
 * older server, or one mid-rollout — flips this false for the rest of the
 * client's life, see `IndexHttpClient.waitIsSupported`), and did the returned
 * tip actually move past the baseline this tick sent.
 *
 * `not_supported` and a fast `timeout` both explain a tick that skipped or
 * cut short a long-poll without new data — the difference matters for tracing
 * a miss: `not_supported` points at the HTTP client/server version skew,
 * `timeout` is the server legitimately reporting nothing new for the full
 * window. `tip_moved` is a genuine wake, whether via NOTIFY or a fresh poll.
 */
export function classifyWaitOutcome(opts: {
	waitRequested: boolean;
	waitSupported: boolean;
	knownHeight: number | undefined;
	rawTip: number | null;
}): WaitOutcome {
	if (!opts.waitRequested) return "not_requested";
	if (!opts.waitSupported) return "not_supported";
	if (
		opts.knownHeight !== undefined &&
		opts.rawTip !== null &&
		opts.rawTip > opts.knownHeight
	) {
		return "tip_moved";
	}
	return "timeout";
}

/**
 * Defense in depth (this is what a real prod regression slipped past): even
 * when the client asked the server to hold the response, NEVER trust that it
 * actually did just because the request "succeeded". A server that answers
 * `wait` requests instantly — a bug, a proxy that strips the param, anything —
 * must never turn `delayAfterTick`'s 0ms re-arm into a busy loop.
 *
 * A wait attempt only counts as real when EITHER it found something new
 * (`!idleAtTipAfter` — an early wake is legitimate, not a sign of breakage)
 * OR it actually consumed close to the time it asked for. Both false means
 * the round trip came back fast AND reported nothing new, which no correct
 * `wait` implementation can do.
 */
export function wasRealWait(
	usedWait: boolean,
	idleAtTipAfter: boolean,
	elapsedMs: number,
	minRealWaitMs: number = MIN_REAL_WAIT_MS,
): boolean {
	if (!usedWait) return false;
	return !idleAtTipAfter || elapsedMs >= minRealWaitMs;
}

/** Start the evaluator timer loop. Returns a stop function. */
export function startTriggerEvaluator(): () => void {
	let running = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	// One client for the whole loop's life (not per tick) so
	// `IndexHttpClient.waitIsSupported()` reflects a real, sticky answer —
	// see `waitOnNextCall` below.
	const httpClient = buildHttpClient();
	// Set once the PREVIOUS tick found nothing to do at the tip: the NEXT tick
	// long-polls instead of sleeping POLL_MS blind and re-asking.
	let waitOnNextCall = false;
	let knownTip: number | undefined;

	const tick = async (): Promise<void> => {
		if (!running) return;
		let advanced = false;
		// Defense in depth against exactly the regression this guards: only
		// re-arm at 0ms when the wait this tick asked for actually held (see
		// `wasRealWait`). Starts false so a thrown/failed tick — no result to
		// judge — always falls back to the plain poll timer.
		let realWait = false;
		const usedWait = shouldWaitThisTick(
			waitOnNextCall,
			httpClient.waitIsSupported(),
		);
		const tickStart = Date.now();
		try {
			const result = await runEvaluatorOnce(undefined, {
				httpClient,
				waitSeconds: usedWait ? WAIT_SECONDS : undefined,
				knownTip: usedWait ? knownTip : undefined,
			});
			advanced = result.advanced;
			if (result.rawTip !== null) knownTip = result.rawTip;
			waitOnNextCall = result.idleAtTip;
			realWait = wasRealWait(
				usedWait,
				result.idleAtTip,
				Date.now() - tickStart,
			);
			if (result.emitted > 0) {
				logger.info("Trigger evaluator emitted chain deliveries", {
					count: result.emitted,
				});
			}
		} catch (err) {
			logger.error("Trigger evaluator tick failed", {
				error: getErrorMessage(err),
			});
		}
		if (running)
			timer = setTimeout(tick, delayAfterTick(realWait, advanced, POLL_MS));
	};

	timer = setTimeout(tick, POLL_MS);
	logger.info("Trigger evaluator started", {
		pollMs: POLL_MS,
		waitSeconds: WAIT_SECONDS,
	});
	return () => {
		running = false;
		if (timer) clearTimeout(timer);
	};
}
