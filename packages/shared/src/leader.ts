import postgres from "postgres";
import { resolveSourceUrl } from "./db/index.ts";
import { tlsOptions } from "./db/tls.ts";
import { logger } from "./logger.ts";

/**
 * Single-leader election via a Postgres session advisory lock.
 *
 * Exactly one process across the fleet holds `lockKey` and runs the leader-only
 * work. Others poll and take over if the leader exits or its connection dies.
 * The lock lives on a dedicated long-lived connection — a pooled connection
 * would silently drop a session lock — and is released by closing it.
 *
 * Lock keys are centralized here so the fleet-wide set stays distinct: a
 * collision would let two unrelated singletons exclude each other.
 */

/** Advisory lock key for the indexer's singleton loops. */
export const INDEXER_LEADER_LOCK_KEY = 770_2026;
/** Advisory lock key for the chain-webhook trigger evaluator (+ its
 *  chain-reorg cursor rewind — they mutate the same `trigger_evaluator_state`
 *  row and so must share one lock). */
export const WEBHOOK_EVALUATOR_LOCK_KEY = 770_2027;
/** Advisory lock key for the subgraph catch-up driver. */
export const SUBGRAPH_CATCHUP_LOCK_KEY = 770_2028;
/** Advisory lock key for the indexer's observer-journal applier: one
 *  instance applies journaled blocks at a time, in sequence order. */
export const OBSERVER_APPLY_LOCK_KEY = 770_2029;
/** Transaction-scoped advisory lock key for observer-journal appends: one
 *  receipt commits at a time, so `sequence` order is commit order. */
export const OBSERVER_APPEND_LOCK_KEY = 770_2031;
/** Advisory lock key for the hosted api's background jobs (billing ticks and
 *  retention purges): one api replica runs them at a time. */
export const PLATFORM_JOBS_LOCK_KEY = 770_2032;

export type StopFn = () => void | Promise<void>;

/**
 * Backend for the advisory lock. Abstracted so the election logic is testable
 * without a database; the default is Postgres-backed.
 */
export type LeaderBackend = {
	/** Try to grab the lock without blocking. */
	tryAcquire(lockKey: number): Promise<boolean>;
	/** Liveness check; throws if the lock-holding connection is gone. */
	ping(): Promise<void>;
	/** Release the lock (closes the dedicated connection). */
	close(): Promise<void>;
};

/**
 * Postgres-backed advisory lock on a dedicated connection.
 *
 * Pass an explicit `url` to pin the lock to the DB that holds the serialized
 * row — after the source/target split, control-plane state (webhooks,
 * subgraphs) lives on the target DB, so a lock on the default source DB would
 * guard nothing.
 */
export function createPostgresLeaderBackend(url?: string): LeaderBackend {
	const resolvedUrl = url ?? resolveSourceUrl();
	// max:1 + idle_timeout:0 keeps one connection open so the session lock holds.
	const sql = postgres(resolvedUrl, {
		max: 1,
		idle_timeout: 0,
		...tlsOptions(resolvedUrl),
	});
	return {
		async tryAcquire(lockKey) {
			const rows = await sql<{ locked: boolean }[]>`
				SELECT pg_try_advisory_lock(${lockKey}) AS locked
			`;
			return rows[0]?.locked === true;
		},
		async ping() {
			// Verify we STILL hold the advisory lock — not just that the connection
			// is alive. The driver auto-reconnects transparently; a reconnect starts
			// a new backend session, which silently drops the session-scoped lock. A
			// plain `SELECT 1` would succeed on the new session and never notice, so
			// two instances could both believe they're leader. The lock is held on
			// this (max:1) connection, so count advisory locks on the current
			// backend; 0 means we lost it (reconnect) → relinquish + re-elect.
			const rows = await sql<{ held: number }[]>`
				SELECT count(*)::int AS held
				FROM pg_locks
				WHERE locktype = 'advisory' AND pid = pg_backend_pid()
			`;
			if ((rows[0]?.held ?? 0) === 0) {
				throw new Error("advisory lock no longer held (connection reset?)");
			}
		},
		async close() {
			await sql.end({ timeout: 5 });
		},
	};
}

export type WithLeaderLockOptions = {
	pollMs?: number;
	heartbeatMs?: number;
	/** Injectable for tests; defaults to the Postgres backend. */
	createBackend?: () => LeaderBackend;
};

/**
 * Run `startWork` only while this process is leader. Returns a stop function
 * that ends election, stops the work, and releases the lock.
 */
export function withLeaderLock(
	lockKey: number,
	startWork: () => StopFn | Promise<StopFn>,
	opts: WithLeaderLockOptions = {},
): () => Promise<void> {
	const pollMs = opts.pollMs ?? 15_000;
	const heartbeatMs = opts.heartbeatMs ?? 10_000;
	const createBackend = opts.createBackend ?? createPostgresLeaderBackend;

	let backend: LeaderBackend | null = createBackend();
	let stopped = false;
	let isLeader = false;
	let acquiring = false;
	let inFlightAcquire: Promise<void> | null = null;
	let stopWork: StopFn | null = null;
	let pollTimer: ReturnType<typeof setInterval> | null = null;
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

	async function relinquish() {
		isLeader = false;
		if (heartbeatTimer) {
			clearInterval(heartbeatTimer);
			heartbeatTimer = null;
		}
		const currentStopWork = stopWork;
		stopWork = null;
		if (currentStopWork) {
			try {
				await currentStopWork();
			} catch (err) {
				logger.warn("Leader work stop failed", { error: String(err) });
			}
		}
		const currentBackend = backend;
		backend = null;
		if (currentBackend) {
			await currentBackend.close().catch(() => {});
		}
	}

	function startHeartbeat() {
		heartbeatTimer = setInterval(async () => {
			if (stopped || !isLeader || !backend) return;
			try {
				await backend.ping();
			} catch (err) {
				logger.warn("Leader heartbeat failed; relinquishing", {
					lockKey,
					error: String(err),
				});
				await relinquish();
			}
		}, heartbeatMs);
	}

	function tryAcquire(): Promise<void> {
		if (stopped || isLeader || acquiring) return Promise.resolve();
		acquiring = true;
		const run = (async () => {
			try {
				if (!backend) backend = createBackend();
				const currentBackend = backend;
				const acquired = await currentBackend.tryAcquire(lockKey);
				if (!acquired) return;
				if (stopped) {
					await relinquish();
					return;
				}
				isLeader = true;
				logger.info("Acquired leader lock", { lockKey });
				const sw = await startWork();
				if (stopped) {
					stopWork = sw;
					await relinquish();
					return;
				}
				stopWork = sw;
				startHeartbeat();
			} catch (err) {
				logger.warn("Leader lock acquire failed", {
					lockKey,
					error: String(err),
				});
				await relinquish();
			} finally {
				acquiring = false;
				inFlightAcquire = null;
			}
		})();
		inFlightAcquire = run;
		return run;
	}

	pollTimer = setInterval(tryAcquire, pollMs);
	void tryAcquire();

	return async () => {
		stopped = true;
		if (pollTimer) clearInterval(pollTimer);
		if (inFlightAcquire) {
			await inFlightAcquire;
		}
		await relinquish();
	};
}
