/**
 * Index long-poll. A request that names `wait` (seconds) holds
 * the connection open instead of answering immediately when it has nothing
 * new to report, and is woken the moment ANY decoder checkpoint commits
 * (`index:tip` NOTIFY, emitted from `writeCheckpoint` in
 * `@secondlayer/shared/coverage/adapter.ts`) or `wait` elapses, whichever
 * comes first. The caller then re-reads the tip and answers normally either
 * way — this module owns only the "how long to hold" part.
 *
 * Waking on ANY decoder's commit (not just the ones a given request reads) is
 * a deliberate simplification: re-checking is cheap, and precise per-decoder
 * routing would need every waiter to declare its decoder set up front. A
 * request whose own decoders haven't moved just finds nothing new, races the
 * remaining budget again, and answers on timeout — never wrong, just an
 * occasional spurious wake.
 */

import { describeDbUrl } from "@secondlayer/shared/db";
import { ValidationError } from "@secondlayer/shared/errors";
import { MAX_INDEX_WAIT_SECONDS } from "@secondlayer/shared/index-http";
import { logger } from "@secondlayer/shared/logger";
import {
	type WakeBus,
	createWakeBus,
	sourceListenerUrl,
} from "@secondlayer/shared/queue/listener";
import { getSlotCounter } from "../lib/slot-counter.ts";

export { MAX_INDEX_WAIT_SECONDS };

export const INDEX_LONG_POLL_MAX_CONCURRENT = 8;
const INDEX_LONG_POLL_SLOT_TTL_MS = (MAX_INDEX_WAIT_SECONDS + 10) * 1000;
export const INDEX_LONG_POLL_BUSY_MESSAGE = `Too many concurrent long-poll requests (max ${INDEX_LONG_POLL_MAX_CONCURRENT}). Retry shortly.`;

export async function acquireLongPollSlot(
	key: string,
	limit = INDEX_LONG_POLL_MAX_CONCURRENT,
): Promise<(() => Promise<void>) | null> {
	return getSlotCounter().acquire(
		`index-wait:${key}`,
		limit,
		INDEX_LONG_POLL_SLOT_TTL_MS,
	);
}

/** Parse the `wait` query param (seconds). `undefined`/absent means "don't
 *  wait" — every existing caller that never sends it keeps today's behavior
 *  exactly. Out-of-range or non-integer values are refused loudly rather than
 *  silently clamped, so a caller misusing the param finds out immediately. */
export function parseWaitSeconds(
	value: string | undefined,
): number | undefined {
	if (value === undefined) return undefined;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 0) {
		throw new ValidationError("wait must be a non-negative integer (seconds)");
	}
	if (parsed > MAX_INDEX_WAIT_SECONDS) {
		throw new ValidationError(
			`wait must be at most ${MAX_INDEX_WAIT_SECONDS} seconds`,
		);
	}
	return parsed;
}

let wakeBus: WakeBus | null = null;
let starting: Promise<void> | null = null;

// A draining replica answers its long-polls with "nothing new yet" so the
// client re-polls the next replica instead of getting a 500 when the process
// closes the database under it. `drainWaiters` holds the wake function of every
// pending `waitForIndexTipAdvance` so shutdown can end them all at once.
let draining = false;
const drainWaiters = new Set<() => void>();

export function drainLongPolls(): void {
	draining = true;
	if (retryTimer) clearTimeout(retryTimer);
	retryTimer = null;
	for (const wake of [...drainWaiters]) wake();
}

export function resetDrainForTests(): void {
	draining = false;
	drainWaiters.clear();
}

const WAKE_RETRY_BASE_MS = 1000;
const WAKE_RETRY_MAX_MS = 30_000;

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

type WakeListenerOptions = {
	connectionString?: string;
	createBus?: typeof createWakeBus;
	retryBaseMs?: number;
};

function connectWakeListener(opts: WakeListenerOptions | undefined): void {
	const url = opts?.connectionString ?? sourceListenerUrl();
	const create = opts?.createBus ?? createWakeBus;
	starting = create("index:tip", { connectionString: url })
		.then((bus) => {
			wakeBus = bus;
			retryAttempt = 0;
			logger.info("Index tip wake listener connected", {
				channel: "index:tip",
				db: describeDbUrl(url),
			});
		})
		.catch((error) => {
			// Until it connects, long-polls wait out their full `wait` timeout
			// instead of waking early: still correct, just slower. Keep trying so
			// a database that was down at boot does not leave this replica slow
			// until the next restart.
			const delayMs = Math.min(
				(opts?.retryBaseMs ?? WAKE_RETRY_BASE_MS) * 2 ** retryAttempt,
				WAKE_RETRY_MAX_MS,
			);
			retryAttempt += 1;
			logger.warn(
				"Index tip wake listener failed to start; long-polls wait out their full `wait` timeout until it connects",
				{
					channel: "index:tip",
					db: describeDbUrl(url),
					error: error instanceof Error ? error.message : String(error),
					retryInMs: delayMs,
				},
			);
			if (draining) return;
			retryTimer = setTimeout(() => {
				retryTimer = null;
				connectWakeListener(opts);
			}, delayMs);
			retryTimer.unref?.();
		})
		.finally(() => {
			starting = null;
		});
}

export function startIndexTipWakeListener(opts?: WakeListenerOptions): void {
	if (wakeBus || starting || retryTimer) return;
	connectWakeListener(opts);
}

export async function resetWakeListenerForTests(): Promise<void> {
	if (retryTimer) clearTimeout(retryTimer);
	retryTimer = null;
	retryAttempt = 0;
	await starting;
	await wakeBus?.stop();
	wakeBus = null;
}

export async function wakeListenerReadyForTests(): Promise<boolean> {
	await starting;
	return wakeBus !== null;
}

export function currentIndexTipGeneration(): number {
	return wakeBus?.generation() ?? 0;
}

/** Wait for the next decoder-checkpoint commit, or `seconds` elapsing —
 *  whichever comes first. `undefined`/`0` resolves immediately (no wait
 *  requested). Never rejects: a wake bus that failed to start (or hasn't
 *  finished starting yet) just falls back to the plain timeout.
 *
 *  `sinceGeneration`, when given, closes the check-then-wait race: if the
 *  wake bus's generation has already advanced past it, a commit happened
 *  since the caller last checked (most likely while it was inside `build()`,
 *  reading now-stale state), and a freshly registered `wait()` would only
 *  resolve on a FUTURE notify — so this returns immediately instead of
 *  waiting out the remaining budget or a second commit that may never come
 *  before the next block. */
export async function waitForIndexTipAdvance(
	seconds: number | undefined,
	sinceGeneration?: number,
	signal?: AbortSignal,
): Promise<void> {
	if (!seconds || seconds <= 0 || draining || signal?.aborted) return;
	if (
		sinceGeneration !== undefined &&
		wakeBus &&
		wakeBus.generation() !== sinceGeneration
	) {
		return;
	}
	const ms = Math.min(MAX_INDEX_WAIT_SECONDS, seconds) * 1000;
	await new Promise<void>((resolve) => {
		let done = false;
		const finish = () => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			drainWaiters.delete(finish);
			signal?.removeEventListener("abort", finish);
			resolve();
		};
		const timer = setTimeout(finish, ms);
		drainWaiters.add(finish);
		signal?.addEventListener("abort", finish, { once: true });
		if (signal?.aborted) {
			finish();
			return;
		}
		(wakeBus?.wait() ?? new Promise<void>(() => {})).then(finish);
	});
}

/**
 * Long-poll wrapper: run `build` (which must re-fetch the tip fresh — a
 * stale one would just report "still empty" forever) and, while `isEmpty`
 * says there's nothing new, wait for a wake or the remaining budget, then
 * retry, until `waitSeconds` (clamped) has elapsed or the caller stops
 * looking empty. Immediate (no wait) when `waitSeconds` is unset or 0.
 *
 * The generation is recorded BEFORE each `build()`, not after — a commit can
 * land while `build()` itself is running (e.g. reading a tip cache moments
 * before its invalidation), and that must count as "already advanced" too.
 */
export async function longPollIndex<T>(opts: {
	waitSeconds: number | undefined;
	isEmpty: (result: T) => boolean;
	build: () => Promise<T>;
	canWait?: (result: T) => boolean;
	signal?: AbortSignal;
}): Promise<T> {
	const totalMs =
		Math.min(MAX_INDEX_WAIT_SECONDS, Math.max(0, opts.waitSeconds ?? 0)) * 1000;
	let generation = currentIndexTipGeneration();
	let result = await opts.build();
	if (totalMs <= 0 || opts.signal?.aborted) return result;
	if (opts.canWait && !opts.canWait(result)) return result;

	const deadline = Date.now() + totalMs;
	while (
		!draining &&
		!opts.signal?.aborted &&
		opts.isEmpty(result) &&
		(!opts.canWait || opts.canWait(result)) &&
		Date.now() < deadline
	) {
		const remainingSeconds = (deadline - Date.now()) / 1000;
		await waitForIndexTipAdvance(remainingSeconds, generation, opts.signal);
		if (draining || opts.signal?.aborted) break;
		generation = currentIndexTipGeneration();
		result = await opts.build();
	}
	return result;
}
