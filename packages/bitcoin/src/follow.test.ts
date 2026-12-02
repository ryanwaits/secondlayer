// DB-backed follow.ts tests, with a fake RPC (a tiny in-memory chain, real
// enough to pass verifyBlockIntegrity/checkContinuity) and a fake notifier
// (manually fired — see rpc-wait-notifier.test.ts for the real notifier's own
// unit tests). Skipped when BITCOIN_TEST_DATABASE_URL isn't set (same
// convention as rewind.test.ts):
//
//   BITCOIN_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5440/bitcoin_follow_test \
//     bun test src/follow.test.ts
import { beforeEach, describe, expect, test } from "bun:test";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { Kysely, sql } from "kysely";
import { PostgresJSDialect } from "kysely-postgres-js";
import postgres from "postgres";
import { runBackfill } from "./backfill.ts";
import { migrateToLatest } from "./db/migrate.ts";
import { dropReadIndexes } from "./db/read-indexes.ts";
import {
	CheckpointConflictError,
	RunesWriterLockHeldError,
	loadState,
	openStore,
	withRunesWriterLock,
} from "./db/store.ts";
import type { Database } from "./db/types.ts";
import {
	type BlockNotifier,
	type FollowDeps,
	type ReorgInfo,
	createHeartbeatTracker,
	runFollow,
	syncOnce,
} from "./follow.ts";
import type { BitcoinRpcClient, BlockHeader } from "./rpc.ts";
import { Network } from "./runes/rune.ts";
import { UNDO_DEPTH } from "./runes/undo.ts";

const testUrl = process.env.BITCOIN_TEST_DATABASE_URL;

const TEN_MINUTES_MS = 10 * 60 * 1000;
const THIRTY_MINUTES_MS = 30 * 60 * 1000;

describe("createHeartbeatTracker", () => {
	function fakeClock(start = 0): {
		now: () => number;
		advance: (ms: number) => void;
	} {
		let t = start;
		return {
			now: () => t,
			advance: (ms: number) => {
				t += ms;
			},
		};
	}

	test("does not report before HEARTBEAT_INTERVAL_MS has elapsed", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		expect(tracker.record(840_000, 840_000)).toBeUndefined();
		advance(TEN_MINUTES_MS - 1);
		expect(tracker.record(840_000, 840_000)).toBeUndefined();
	});

	test("reports once HEARTBEAT_INTERVAL_MS has elapsed, with lag and stale=false", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		advance(TEN_MINUTES_MS);
		const info = tracker.record(840_000, 840_005);

		expect(info).toEqual({
			checkpointHeight: 840_000,
			tipHeight: 840_005,
			lag: 5,
			stale: false,
		});
	});

	test("resets the reporting clock after each report", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		advance(TEN_MINUTES_MS);
		expect(tracker.record(1, 1)).toBeDefined();
		advance(TEN_MINUTES_MS - 1);
		expect(tracker.record(1, 1)).toBeUndefined();
		advance(1);
		expect(tracker.record(1, 1)).toBeDefined();
	});

	test("a checkpoint with no height yet (fresh DB) reports lag 0, not NaN", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		advance(TEN_MINUTES_MS);
		const info = tracker.record(undefined, 840_000);

		expect(info?.checkpointHeight).toBeUndefined();
		expect(info?.lag).toBe(0);
	});

	test("lag above 12 for over 30 minutes reports stale=true", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		// Lag first exceeds 12 at t=0 (tracked on every record() call, not
		// just the ones that report).
		expect(tracker.record(100, 113)).toBeUndefined(); // lag=13, staleSince=0
		advance(TEN_MINUTES_MS);
		expect(tracker.record(100, 113)?.stale).toBe(false); // 10 min < 30 min stale threshold
		advance(TEN_MINUTES_MS);
		expect(tracker.record(100, 113)?.stale).toBe(false); // 20 min
		advance(TEN_MINUTES_MS + 1);
		expect(tracker.record(100, 113)?.stale).toBe(true); // 30 min + 1ms
	});

	test("lag dropping back to <=12 clears staleness, requiring a fresh 30 minutes", () => {
		const { now, advance } = fakeClock();
		const tracker = createHeartbeatTracker(now);

		expect(tracker.record(100, 113)).toBeUndefined(); // lag=13, staleSince=0
		advance(THIRTY_MINUTES_MS + 1);
		expect(tracker.record(100, 112)?.stale).toBe(false); // lag=12 (not > 12): staleness clears
		advance(THIRTY_MINUTES_MS + 1);
		expect(tracker.record(100, 113)?.stale).toBe(false); // lag=13 again, but staleSince just reset to "now"
	});
});

// --- A minimal, real (wire-format-valid) fake chain ---------------------
// Coinbase-only blocks with no runestones: `verifyBlockIntegrity` (merkle
// root + witness commitment) and `checkContinuity` (prevHash chaining) both
// validate real bytes, so a fake block still has to be a real one — just
// Runes-inert, since these tests are about the catch-up/reorg orchestration,
// not Runes decoding (covered elsewhere: updater.test.ts, digest.test.ts).

function doubleSha256(data: Uint8Array): Uint8Array {
	return sha256(sha256(data));
}
function reversed(bytes: Uint8Array): Uint8Array {
	return Uint8Array.from(bytes).reverse();
}
function u32le(n: number): Uint8Array {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n, true);
	return b;
}
function u64le(n: bigint): Uint8Array {
	const b = new Uint8Array(8);
	new DataView(b.buffer).setBigUint64(0, n, true);
	return b;
}
function buildCoinbaseTx(nonce: number): Uint8Array {
	const scriptSig = u32le(nonce); // arbitrary bytes, just makes the txid unique per block
	return concatBytes(
		u32le(1), // version
		Uint8Array.of(1), // input count
		new Uint8Array(32), // prevTxid = 0 (coinbase)
		u32le(0xffffffff), // prevVout
		Uint8Array.of(scriptSig.length),
		scriptSig,
		u32le(0xffffffff), // sequence
		Uint8Array.of(1), // output count
		u64le(0n), // value
		Uint8Array.of(0), // empty scriptPubKey
		u32le(0), // locktime
	);
}

/** A coinbase-only block chained from `prevHashDisplay` — real enough to satisfy `verifyBlockIntegrity`/`checkContinuity`, with zero Runes activity. */
function buildBlock(
	prevHashDisplay: string,
	time: number,
	nonce: number,
): { hex: string; hash: string } {
	const coinbase = buildCoinbaseTx(nonce);
	const merkleRoot = doubleSha256(coinbase); // single-tx block: root == that tx's own internal-order hash
	const header = concatBytes(
		u32le(1), // version
		reversed(hexToBytes(prevHashDisplay)),
		merkleRoot,
		u32le(time),
		u32le(0), // bits
		u32le(0), // nonce
	);
	const hash = bytesToHex(reversed(doubleSha256(header)));
	const hex = bytesToHex(concatBytes(header, Uint8Array.of(1), coinbase));
	return { hex, hash };
}

const GENESIS_ANCHOR_HASH = "0".repeat(64); // never itself checked (the first-ever applied block skips checkContinuity)

class FakeChain implements BitcoinRpcClient {
	private blocksByHash = new Map<
		string,
		{ height: number; hex: string; prevHash: string }
	>();
	private activeHashAtHeight = new Map<number, string>();
	private nonceCounter = 0;

	/** Mines one block on top of `prevHash` at `height`, making it the active chain's block at that height (overwriting any prior one there — how a reorg is simulated). */
	mine(height: number, prevHash: string): string {
		this.nonceCounter += 1;
		const { hex, hash } = buildBlock(
			prevHash,
			1_700_000_000 + height,
			this.nonceCounter,
		);
		this.blocksByHash.set(hash, { height, hex, prevHash });
		this.activeHashAtHeight.set(height, hash);
		return hash;
	}

	async getblockcount(): Promise<number> {
		return Math.max(...this.activeHashAtHeight.keys());
	}
	async getblockhash(height: number): Promise<string> {
		const hash = this.activeHashAtHeight.get(height);
		if (!hash)
			throw new Error(`FakeChain: no active block at height ${height}`);
		return hash;
	}
	async getblock(hash: string): Promise<string> {
		const block = this.blocksByHash.get(hash);
		if (!block) throw new Error(`FakeChain: unknown block hash ${hash}`);
		return block.hex;
	}
	async getblockheader(hash: string): Promise<BlockHeader> {
		const block = this.blocksByHash.get(hash);
		if (!block) throw new Error(`FakeChain: unknown block hash ${hash}`);
		return {
			hash,
			height: block.height,
			previousblockhash:
				block.prevHash === GENESIS_ANCHOR_HASH ? undefined : block.prevHash,
			time: 1_700_000_000 + block.height,
		};
	}
	getrawtransaction: BitcoinRpcClient["getrawtransaction"] = (() => {
		throw new Error("FakeChain: getrawtransaction not needed by these tests");
	}) as BitcoinRpcClient["getrawtransaction"];
	async waitfornewblock(): Promise<{ hash: string; height: number }> {
		throw new Error("FakeChain: waitfornewblock not needed by these tests");
	}
	async getbestblockhash(): Promise<string> {
		throw new Error("FakeChain: getbestblockhash not needed by these tests");
	}
}

class FakeNotifier implements BlockNotifier {
	private waiters: Array<() => void> = [];
	/** How many times `notified()` has been called — used to assert `runFollow`
	 *  with `deps.until` never waits on the notifier once it's reached the
	 *  target height. */
	callCount = 0;
	notified(): Promise<void> {
		this.callCount += 1;
		return new Promise((resolve) => {
			this.waiters.push(resolve);
		});
	}
	/** True while a follower is parked on `notified()`. */
	get waiting(): boolean {
		return this.waiters.length > 0;
	}
	fire(): void {
		const waiters = this.waiters;
		this.waiters = [];
		for (const resolve of waiters) resolve();
	}
	close(): void {}
}

const GENESIS_HEIGHT = 840_000;

async function readIndexNames(db: Kysely<Database>): Promise<Set<string>> {
	const result = await sql<{ indexname: string }>`
		select indexname from pg_indexes
		where tablename = 'rune_events'
			and indexname in ('rune_events_address_height_event_index_idx', 'rune_events_txid_idx')
	`.execute(db);
	return new Set(result.rows.map((r) => r.indexname));
}

describe.skipIf(!testUrl)("follow", () => {
	// biome-ignore lint/style/noNonNullAssertion: describe.skipIf(!testUrl) guards this whole block
	const db = openStore(testUrl!);

	beforeEach(async () => {
		process.env.BITCOIN_DATABASE_URL = testUrl;
		await migrateToLatest();
		await sql`truncate table rune_entries, rune_balances, rune_events, btc_blocks, runes_checkpoint, rune_block_digests, rune_undo, btc_reorgs`.execute(
			db,
		);
	});

	test("syncOnce extends the checkpoint by one when a new block lands", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);

		const deps: FollowDeps = { db, rpc: chain };
		const first = await syncOnce(deps);
		expect(first.state.height).toBe(GENESIS_HEIGHT);
		expect(first.state.hash).toBe(h0);
		expect(first.blocksApplied).toBe(1);

		const h1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const second = await syncOnce(deps);
		expect(second.state.height).toBe(GENESIS_HEIGHT + 1);
		expect(second.state.hash).toBe(h1);
		expect(second.blocksApplied).toBe(1);

		// A third pass with nothing new mined is a no-op.
		const third = await syncOnce(deps);
		expect(third.blocksApplied).toBe(0);
		expect(third.state.height).toBe(GENESIS_HEIGHT + 1);
	});

	test("a 2-block reorg rewinds to the fork point and re-applies the new branch", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const a1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const a2 = chain.mine(GENESIS_HEIGHT + 2, a1);

		const reorgs: ReorgInfo[] = [];
		const deps: FollowDeps = {
			db,
			rpc: chain,
			onReorg: (info) => reorgs.push(info),
		};
		const before = await syncOnce(deps);
		expect(before.state.height).toBe(GENESIS_HEIGHT + 2);
		expect(before.state.hash).toBe(a2);

		// Orphan a1/a2: mine a longer... no, an equal-length replacement branch
		// from h0 (FakeChain.mine overwrites whatever was active at that height).
		const b1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const b2 = chain.mine(GENESIS_HEIGHT + 2, b1);
		expect(b1).not.toBe(a1);
		expect(b2).not.toBe(a2);

		const after = await syncOnce(deps);
		expect(after.state.height).toBe(GENESIS_HEIGHT + 2);
		expect(after.state.hash).toBe(b2);
		expect(reorgs).toHaveLength(1);
		expect(reorgs[0]?.forkHeight).toBe(GENESIS_HEIGHT);
		expect(reorgs[0]?.oldCheckpointHeight).toBe(GENESIS_HEIGHT + 2);

		const reorgRows = await db.selectFrom("btc_reorgs").selectAll().execute();
		expect(reorgRows).toHaveLength(1);
		// The replaced tip and the new branch's first block — not the fork block.
		expect(reorgRows[0]?.old_hash).toBe(a2);
		expect(reorgRows[0]?.new_hash).toBe(b1);

		// btc_blocks now records the new branch, not the orphaned one.
		const b1Row = await db
			.selectFrom("btc_blocks")
			.select("hash")
			.where("height", "=", GENESIS_HEIGHT + 1)
			.executeTakeFirst();
		expect(b1Row?.hash).toBe(b1);
	});

	test("an orphaned checkpoint left over from a previous run is rewound on the next syncOnce", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const a1 = chain.mine(GENESIS_HEIGHT + 1, h0);

		const deps: FollowDeps = { db, rpc: chain };
		await syncOnce(deps); // checkpoint now at a1 (height 840,001)

		// Simulate the process having been down while the chain moved on: a1 is
		// replaced by b1, and the chain has already advanced further to b2/b3 by
		// the time we come back — a fresh run (fresh `loadState`, no in-memory
		// state carried over) must still detect and rewind the orphan.
		const b1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const b2 = chain.mine(GENESIS_HEIGHT + 2, b1);
		const b3 = chain.mine(GENESIS_HEIGHT + 3, b2);
		expect(b1).not.toBe(a1);

		const result = await syncOnce({ db, rpc: chain });
		expect(result.state.height).toBe(GENESIS_HEIGHT + 3);
		expect(result.state.hash).toBe(b3);
	});

	test("syncOnce given the previous state extends it in place instead of loading another copy", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const deps: FollowDeps = { db, rpc: chain };

		const first = await syncOnce(deps);
		const h1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const second = await syncOnce(deps, first.state);

		expect(second.state).toBe(first.state);
		expect(second.state.height).toBe(GENESIS_HEIGHT + 1);
		expect(second.state.hash).toBe(h1);
		expect(second.blocksApplied).toBe(1);
	});

	test("syncOnce records each block's header time in btc_blocks", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		chain.mine(GENESIS_HEIGHT + 1, h0);

		await syncOnce({ db, rpc: chain });

		const rows = await db
			.selectFrom("btc_blocks")
			.select(["height", "time"])
			.orderBy("height")
			.execute();
		expect(rows).toEqual([
			{ height: GENESIS_HEIGHT, time: 1_700_000_000 + GENESIS_HEIGHT },
			{ height: GENESIS_HEIGHT + 1, time: 1_700_000_000 + GENESIS_HEIGHT + 1 },
		]);
	});

	test("runFollow loads the balances once across passes and again only after a reorg rewinds", async () => {
		const balanceLoads: string[] = [];
		const countingDb = new Kysely<Database>({
			// biome-ignore lint/style/noNonNullAssertion: describe.skipIf(!testUrl) guards this whole block
			dialect: new PostgresJSDialect({ postgres: postgres(testUrl!) }),
			log: (event) => {
				if (/select .* from "rune_balances"/.test(event.query.sql)) {
					balanceLoads.push(event.query.sql);
				}
			},
		});
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const notifier = new FakeNotifier();
		const controller = new AbortController();
		const reorgs: ReorgInfo[] = [];
		const run = runFollow(
			{ db: countingDb, rpc: chain, onReorg: (info) => reorgs.push(info) },
			notifier,
			controller.signal,
		);
		const until = async (condition: () => boolean | Promise<boolean>) => {
			const deadline = Date.now() + 10_000;
			while (!(await condition())) {
				if (Date.now() > deadline) throw new Error("timed out waiting");
				await new Promise((resolve) => setTimeout(resolve, 5));
			}
		};
		// A fire only counts while the follower is parked on the notifier, so
		// wait for the parked state before firing and again for the pass to land.
		const fireAndReach = async (height: number) => {
			await until(() => notifier.waiting);
			notifier.fire();
			await until(async () => (await loadState(db)).height === height);
			await until(() => notifier.waiting);
		};

		await until(() => notifier.waiting);
		expect((await loadState(db)).height).toBe(GENESIS_HEIGHT);
		expect(balanceLoads).toHaveLength(1);

		const a1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		await fireAndReach(GENESIS_HEIGHT + 1);
		const a2 = chain.mine(GENESIS_HEIGHT + 2, a1);
		await fireAndReach(GENESIS_HEIGHT + 2);
		expect((await loadState(db)).height).toBe(GENESIS_HEIGHT + 2);
		expect(balanceLoads).toHaveLength(1); // two more blocks, no reload

		// A reorg is the one case that reloads (the rewind), and the follower
		// keeps going on the reloaded state afterwards.
		const b1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		const b2 = chain.mine(GENESIS_HEIGHT + 2, b1);
		chain.mine(GENESIS_HEIGHT + 3, b2);
		expect(b1).not.toBe(a1);
		expect(a2).not.toBe(b2);
		await fireAndReach(GENESIS_HEIGHT + 3);
		expect(reorgs).toHaveLength(1);
		expect(balanceLoads).toHaveLength(2);
		expect((await loadState(db)).height).toBe(GENESIS_HEIGHT + 3);

		controller.abort();
		notifier.fire();
		await run;
		await countingDb.destroy();
	});

	test("runFollow drives syncOnce off the notifier and stops on abort", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const deps: FollowDeps = { db, rpc: chain };
		const notifier = new FakeNotifier();
		const controller = new AbortController();

		const run = runFollow(deps, notifier, controller.signal);

		// runFollow's first pass runs immediately (before waiting on the
		// notifier) — give it a tick to land.
		await new Promise((resolve) => setTimeout(resolve, 20));
		let state = await import("./db/store.ts").then((m) => m.loadState(db));
		expect(state.height).toBe(GENESIS_HEIGHT);
		expect(state.hash).toBe(h0);

		const h1 = chain.mine(GENESIS_HEIGHT + 1, h0);
		notifier.fire();
		await new Promise((resolve) => setTimeout(resolve, 20));
		state = await import("./db/store.ts").then((m) => m.loadState(db));
		expect(state.height).toBe(GENESIS_HEIGHT + 1);
		expect(state.hash).toBe(h1);

		controller.abort();
		notifier.fire(); // unblock the pending notified() so runFollow can observe the abort and return
		await run;
	});

	test("a reorg deeper than UNDO_DEPTH surfaces as a thrown error, not a silent rewind", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		let prev = h0;
		for (
			let h = GENESIS_HEIGHT + 1;
			h <= GENESIS_HEIGHT + UNDO_DEPTH + 1;
			h++
		) {
			prev = chain.mine(h, prev);
		}
		const deps: FollowDeps = { db, rpc: chain };
		const result = await syncOnce(deps);
		expect(result.state.height).toBe(GENESIS_HEIGHT + UNDO_DEPTH + 1);

		// Replace every block from GENESIS_HEIGHT + 1 onward with a new branch
		// off the SAME h0 — the only common ancestor left is GENESIS_HEIGHT
		// itself, (UNDO_DEPTH + 1) blocks below the checkpoint.
		let newPrev = h0;
		for (
			let h = GENESIS_HEIGHT + 1;
			h <= GENESIS_HEIGHT + UNDO_DEPTH + 1;
			h++
		) {
			newPrev = chain.mine(h, newPrev);
		}

		await expect(syncOnce(deps)).rejects.toThrow();
	});

	test("syncOnce with `until` set caps at that height even though the live chain has moved past it", async () => {
		const chain = new FakeChain();
		let prev = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		for (let h = GENESIS_HEIGHT + 1; h <= GENESIS_HEIGHT + 5; h++) {
			prev = chain.mine(h, prev);
		}
		expect(await chain.getblockcount()).toBe(GENESIS_HEIGHT + 5);

		const deps: FollowDeps = { db, rpc: chain, until: GENESIS_HEIGHT + 2 };
		const result = await syncOnce(deps);
		expect(result.state.height).toBe(GENESIS_HEIGHT + 2);
		expect(result.blocksApplied).toBe(3); // GENESIS_HEIGHT, +1, +2

		// A second pass with the same cap is a no-op even though the live chain
		// is still 3 blocks further ahead.
		const second = await syncOnce(deps);
		expect(second.blocksApplied).toBe(0);
		expect(second.state.height).toBe(GENESIS_HEIGHT + 2);

		// Lifting the cap picks back up from where `until` left off.
		const uncapped = await syncOnce({ db, rpc: chain });
		expect(uncapped.state.height).toBe(GENESIS_HEIGHT + 5);
	});

	test("runFollow with `until` set stops cleanly on its own once reached, without waiting on the notifier", async () => {
		const chain = new FakeChain();
		chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const deps: FollowDeps = { db, rpc: chain, until: GENESIS_HEIGHT };
		const notifier = new FakeNotifier();

		// No controller.abort() and no notifier.fire() — the only way this
		// resolves is runFollow's own `until` check.
		await runFollow(deps, notifier);

		const state = await import("./db/store.ts").then((m) => m.loadState(db));
		expect(state.height).toBe(GENESIS_HEIGHT);
		expect(notifier.callCount).toBe(0);
	});

	test("runFollow rebuilds missing read indexes after its catch-up, never before it", async () => {
		await dropReadIndexes(db);
		const chain = new FakeChain();
		let prev = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		// Tip UNDO_DEPTH+8 ahead of the fresh checkpoint: the first pass
		// batch-backfills 8 blocks, flushing (and snapshotting) as it goes.
		for (let h = GENESIS_HEIGHT + 1; h <= GENESIS_HEIGHT + 19; h++) {
			prev = chain.mine(h, prev);
		}

		const duringCatchUp: Promise<Set<string>>[] = [];
		const deps: FollowDeps = {
			db,
			rpc: chain,
			until: GENESIS_HEIGHT + 19,
			flushInterval: 3,
			onFlush: () => {
				duringCatchUp.push(readIndexNames(db));
			},
		};
		await runFollow(deps, new FakeNotifier());

		expect(duringCatchUp.length).toBeGreaterThan(0);
		for (const names of await Promise.all(duringCatchUp)) {
			expect(names).toEqual(new Set());
		}
		expect(await readIndexNames(db)).toEqual(
			new Set([
				"rune_events_address_height_event_index_idx",
				"rune_events_txid_idx",
			]),
		);
	});

	test("syncOnce's batch catch-up honors flushInterval, not backfill.ts's DEFAULT_FLUSH_INTERVAL", async () => {
		const chain = new FakeChain();
		let prev = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		// 40 blocks total (GENESIS_HEIGHT..+39) puts the tip UNDO_DEPTH+28 ahead of
		// the fresh checkpoint (genesisHeight - 1), so syncOnce's batch catch-up
		// backfills 28 blocks (GENESIS_HEIGHT..+27) before switching to the
		// per-block loop for the last UNDO_DEPTH (12). The last UNDO_DEPTH blocks
		// of that batch are flushed one at a time (they carry undo rows), so only
		// the first 16 are windowed by `flushInterval`.
		for (let h = GENESIS_HEIGHT + 1; h <= GENESIS_HEIGHT + 39; h++) {
			prev = chain.mine(h, prev);
		}

		const flushes: number[] = [];
		const deps: FollowDeps = {
			db,
			rpc: chain,
			flushInterval: 3,
			onFlush: (stats) => flushes.push(stats.blocksInWindow),
		};

		const result = await syncOnce(deps);

		expect(result.state.height).toBe(GENESIS_HEIGHT + 39);
		// 16 windowed blocks at flushInterval=3: windows of 3, 3, 3, 3, 3, 1 —
		// never the unbatched default of 1000 (which would flush everything in one
		// shot) — then the batch's last UNDO_DEPTH blocks, one flush each.
		expect(flushes).toEqual([3, 3, 3, 3, 3, 1, ...Array(UNDO_DEPTH).fill(1)]);
	});

	test("runFollow with `until` set waits for a block that hasn't landed yet, then stops at it", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const deps: FollowDeps = { db, rpc: chain, until: GENESIS_HEIGHT + 1 };
		const notifier = new FakeNotifier();

		const run = runFollow(deps, notifier);

		// First pass lands at GENESIS_HEIGHT and is still short of `until` — it
		// must wait on the notifier rather than returning early.
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(notifier.callCount).toBe(1);

		chain.mine(GENESIS_HEIGHT + 1, h0);
		notifier.fire();
		await run;

		const state = await import("./db/store.ts").then((m) => m.loadState(db));
		expect(state.height).toBe(GENESIS_HEIGHT + 1);
	});

	test("runFollow refuses to start while another process holds the Runes writer lock", async () => {
		const chain = new FakeChain();
		chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);

		await withRunesWriterLock(db, async () => {
			await expect(
				runFollow({ db, rpc: chain }, new FakeNotifier()),
			).rejects.toBeInstanceOf(RunesWriterLockHeldError);
			await expect(
				runBackfill({
					db,
					rpc: chain,
					toHeight: GENESIS_HEIGHT,
					fetchConcurrency: 1,
					network: Network.Regtest,
					genesisHeight: GENESIS_HEIGHT,
				}),
			).rejects.toBeInstanceOf(RunesWriterLockHeldError);
		});

		expect(await db.selectFrom("btc_blocks").selectAll().execute()).toEqual([]);
	});

	test("runFollow releases the Runes writer lock when it stops", async () => {
		const chain = new FakeChain();
		chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);

		await runFollow(
			{ db, rpc: chain, until: GENESIS_HEIGHT },
			new FakeNotifier(),
		);

		await withRunesWriterLock(db, async () => {});
	});

	test("syncOnce on a carried state another writer has since advanced throws without writing", async () => {
		const chain = new FakeChain();
		const h0 = chain.mine(GENESIS_HEIGHT, GENESIS_ANCHOR_HASH);
		const deps: FollowDeps = { db, rpc: chain };
		const first = await syncOnce(deps);

		await db
			.updateTable("runes_checkpoint")
			.set({ height: GENESIS_HEIGHT + 3, hash: "d".repeat(64) })
			.execute();
		chain.mine(GENESIS_HEIGHT + 1, h0);

		await expect(syncOnce(deps, first.state)).rejects.toBeInstanceOf(
			CheckpointConflictError,
		);
		const blocks = await db.selectFrom("btc_blocks").select("height").execute();
		expect(blocks.map((b) => b.height)).toEqual([GENESIS_HEIGHT]);
	});
});
