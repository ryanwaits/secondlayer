import { describe, expect, test } from "bun:test";
import {
	type LeaderBackend,
	createPostgresLeaderBackend,
	withLeaderLock,
} from "./leader.ts";

const HAS_DB = !!process.env.DATABASE_URL;
const PG_LOCK_KEY = 770_2099; // dedicated test key, distinct from prod's

/** Poll until `cond` holds; real Postgres round-trips have no fixed latency. */
async function waitFor(cond: () => boolean, timeoutMs = 5_000) {
	const deadline = Date.now() + timeoutMs;
	while (!cond() && Date.now() < deadline) {
		await new Promise((r) => setTimeout(r, 20));
	}
}

/** A single shared lock across "instances", simulating one Postgres lock. */
function lockRegistry() {
	const held = new Set<number>();
	let releases = 0;
	function backend(): LeaderBackend {
		let mine: number | null = null;
		return {
			async tryAcquire(key) {
				if (held.has(key)) return false;
				held.add(key);
				mine = key;
				return true;
			},
			async ping() {},
			async close() {
				if (mine !== null) {
					held.delete(mine);
					releases++;
				}
				mine = null;
			},
		};
	}
	return { held, backend, releases: () => releases };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("withLeaderLock", () => {
	test("only one instance acquires the lock and runs work", async () => {
		const { backend } = lockRegistry();
		let aStarted = 0;
		let bStarted = 0;

		const stopA = withLeaderLock(
			1,
			() => {
				aStarted++;
				return () => {};
			},
			{ createBackend: backend, pollMs: 10_000 },
		);
		const stopB = withLeaderLock(
			1,
			() => {
				bStarted++;
				return () => {};
			},
			{ createBackend: backend, pollMs: 10_000 },
		);

		await tick();
		expect(aStarted).toBe(1);
		expect(bStarted).toBe(0);

		await stopA();
		await stopB();
	});

	test("releasing the leader frees the lock for the standby", async () => {
		const { held, backend } = lockRegistry();
		let started = 0;

		const stopA = withLeaderLock(
			1,
			() => {
				started++;
				return () => {};
			},
			{ createBackend: backend, pollMs: 10_000 },
		);
		await tick();
		expect(started).toBe(1);
		expect(held.has(1)).toBe(true);

		// Leader releases → lock is free.
		await stopA();
		expect(held.has(1)).toBe(false);

		// A fresh standby can now acquire immediately.
		const stopB = withLeaderLock(
			1,
			() => {
				started++;
				return () => {};
			},
			{ createBackend: backend, pollMs: 10_000 },
		);
		await tick();
		expect(started).toBe(2);
		expect(held.has(1)).toBe(true);
		await stopB();
	});

	test("startWork throwing releases the lock and allows retry", async () => {
		const { held, backend, releases } = lockRegistry();
		let attempts = 0;
		let releasesBeforeRetry = -1;

		const stopA = withLeaderLock(
			1,
			async () => {
				attempts++;
				if (attempts === 1) throw new Error("boom");
				releasesBeforeRetry = releases();
				return () => {};
			},
			{ createBackend: backend, pollMs: 25 },
		);

		await waitFor(() => attempts === 2 && held.has(1));
		expect(attempts).toBe(2);
		expect(releasesBeforeRetry).toBe(1);
		expect(held.has(1)).toBe(true);

		await stopA();
		expect(held.has(1)).toBe(false);
	});

	test("stop called while startWork is pending stops work and releases lock", async () => {
		const { held, backend } = lockRegistry();
		let releaseStart!: () => void;
		const startGate = new Promise<void>((r) => {
			releaseStart = r;
		});
		let workStarted = false;
		let workStopped = false;

		const stop = withLeaderLock(
			1,
			async () => {
				workStarted = true;
				await startGate;
				return () => {
					workStopped = true;
				};
			},
			{ createBackend: backend, pollMs: 10 },
		);

		await waitFor(() => workStarted);
		expect(held.has(1)).toBe(true);

		const stopPromise = stop();
		releaseStart();
		await stopPromise;

		expect(workStopped).toBe(true);
		expect(held.has(1)).toBe(false);
	});

	test("stop called while tryAcquire is pending releases lock without starting work", async () => {
		const held = new Set<number>();
		let releaseAcquire!: () => void;
		const acquireGate = new Promise<void>((r) => {
			releaseAcquire = r;
		});
		let acquireCalls = 0;
		let workStarted = false;

		const backend = (): LeaderBackend => {
			let mine: number | null = null;
			return {
				async tryAcquire(key) {
					acquireCalls++;
					await acquireGate;
					held.add(key);
					mine = key;
					return true;
				},
				async ping() {},
				async close() {
					if (mine !== null) held.delete(mine);
					mine = null;
				},
			};
		};

		const stop = withLeaderLock(
			1,
			() => {
				workStarted = true;
				return () => {};
			},
			{ createBackend: backend, pollMs: 10 },
		);

		await new Promise((r) => setTimeout(r, 35));
		expect(acquireCalls).toBe(1);

		const stopPromise = stop();
		releaseAcquire();
		await stopPromise;

		expect(workStarted).toBe(false);
		expect(held.has(1)).toBe(false);
	});
});

describe.skipIf(!HAS_DB)("withLeaderLock (real Postgres advisory lock)", () => {
	test("real backend: second acquirer is blocked until the first releases", async () => {
		let aLeader = false;
		let bLeader = false;

		const stopA = withLeaderLock(
			PG_LOCK_KEY,
			() => {
				aLeader = true;
				return () => {
					aLeader = false;
				};
			},
			{ createBackend: createPostgresLeaderBackend, pollMs: 10_000 },
		);

		// Let A acquire (real round-trip to Postgres).
		await waitFor(() => aLeader);
		expect(aLeader).toBe(true);

		const stopB = withLeaderLock(
			PG_LOCK_KEY,
			() => {
				bLeader = true;
				return () => {
					bLeader = false;
				};
			},
			{ createBackend: createPostgresLeaderBackend, pollMs: 200 },
		);

		await new Promise((r) => setTimeout(r, 200));
		expect(bLeader).toBe(false); // A holds the lock

		// A releases (closes its connection) → B's poll acquires.
		await stopA();
		await waitFor(() => bLeader);
		expect(bLeader).toBe(true);

		await stopB();
	});
});
