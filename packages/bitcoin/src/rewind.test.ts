// DB-backed rewindTo tests. Skipped when BITCOIN_TEST_DATABASE_URL isn't set
// (the same convention as packages/stacks's nonceStores.test.ts) — run
// locally against a scratch database with:
//
//   BITCOIN_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5440/bitcoin_rewind_test \
//     bun test src/rewind.test.ts
//
// (create the scratch database first; this file migrates it and truncates
// between tests, but never creates/drops the database itself).
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sql } from "kysely";
import type { Kysely } from "kysely";
import { migrateToLatest } from "./db/migrate.ts";
import {
	CheckpointConflictError,
	POSTGRES_MAX_PARAMETERS,
	flush,
	loadState,
	openStore,
} from "./db/store.ts";
import type { Database } from "./db/types.ts";
import { computeStateHash } from "./integrity/digest.ts";
import {
	DeepReorgError,
	MissingUndoDataError,
	UndoBlockMismatchError,
	rewindTo,
} from "./rewind.ts";
import { checkInvariant } from "./runes/invariant.ts";
import {
	type RuneState,
	addBurned,
	addMints,
	beginUndoCapture,
	createRuneState,
	endUndoCapture,
	getBalance,
	insertEntry,
	seedGenesis,
	setBalance,
} from "./runes/state.ts";

const testUrl = process.env.BITCOIN_TEST_DATABASE_URL;

function stateHash(state: RuneState): string {
	return bytesToHex(computeStateHash(state));
}

/** Applies one synthetic block (a mint, matching the invariant) and flushes it with undo tracking — the "at tip" pattern (flush.ts step 4). */
async function applyAndFlushBlock(
	db: Kysely<Database>,
	state: RuneState,
	height: number,
	runeId: string,
	mintAmount: bigint,
): Promise<void> {
	const before = beginUndoCapture(state);
	if (!state.entries.has(runeId)) throw new Error(`no entry for ${runeId}`);
	addMints(state, runeId, 1n);
	state.dirtyRuneIds.add(runeId);
	const outpoint = `${height.toString(16).padStart(64, "0")}:0`;
	setBalance(
		state,
		outpoint,
		runeId,
		getBalance(state, outpoint, runeId) + mintAmount,
		"bc1qay6jxstdwyma44ak8qfu52njqy9ujnfm37hllg",
	);
	state.events.push({
		kind: "mint",
		height,
		txIndex: 0,
		txid: height.toString(16).padStart(64, "0"),
		runeId,
		amount: mintAmount,
	});
	await flush(
		db,
		state,
		[
			{
				height,
				hash: `${height.toString(16).padStart(63, "0")}f`,
				time: 1_700_000_000,
			},
		],
		checkInvariant,
		{ undoRecorder: before },
	);
	endUndoCapture(state);
}

describe.skipIf(!testUrl)("rewindTo", () => {
	// biome-ignore lint/style/noNonNullAssertion: describe.skipIf(!testUrl) guards this whole block
	const db = openStore(testUrl!);

	beforeEach(async () => {
		process.env.BITCOIN_DATABASE_URL = testUrl;
		await migrateToLatest();
		// migrateToLatest only migrates up from whatever's already there; start
		// every test from a clean slate.
		await sql`truncate table rune_entries, rune_balances, rune_events, btc_blocks, runes_checkpoint, rune_block_digests, rune_undo, btc_reorgs`.execute(
			db,
		);
	});

	afterAll(async () => {
		await db.destroy();
	});

	test("rewinding 2 blocks matches a state that only ever saw the first block", async () => {
		const runeId = "1:0";

		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, runeId, 1n);
		// Captured now, before blocks 840,001/840,002 mutate `state` further —
		// this is exactly the state a rewind back to 840,000 should reproduce.
		const referenceHash = stateHash(state);

		await applyAndFlushBlock(db, state, 840_001, runeId, 1n);
		await applyAndFlushBlock(db, state, 840_002, runeId, 1n);

		expect(state.height).toBe(840_002);

		await rewindTo(db, state, 840_000);

		expect(state.height).toBe(840_000);
		expect(stateHash(state)).toBe(referenceHash);

		// The DB agrees: reloading from Postgres matches too.
		const reloaded = await loadState(db);
		expect(reloaded.height).toBe(840_000);
		expect(stateHash(reloaded)).toBe(referenceHash);
	});

	test("writes exactly one btc_reorgs row describing the rewind", async () => {
		const runeId = "1:0";
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, runeId, 1n);
		await applyAndFlushBlock(db, state, 840_001, runeId, 1n);

		await rewindTo(db, state, 840_000);

		const rows = await db.selectFrom("btc_reorgs").selectAll().execute();
		expect(rows).toHaveLength(1);
		expect(rows[0]?.fork_point_height).toBe(840_000);
		expect(rows[0]?.orphaned_from).toBe(840_001);
		expect(rows[0]?.orphaned_to).toBe(840_001);
		expect(rows[0]?.new_tip_height).toBe(840_000);
	});

	test("loadState refuses a balance table that no longer matches the supply it was minted from", async () => {
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, "1:0", 1n);
		await loadState(db);

		await db.updateTable("rune_balances").set({ amount: "9" }).execute();

		await expect(loadState(db)).rejects.toThrow(/supply invariant violated/);
	});

	test("loadState refuses rune numbers that are not dense", async () => {
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, "1:0", 1n);

		await db.updateTable("rune_entries").set({ number: "7" }).execute();

		await expect(loadState(db)).rejects.toThrow(/not dense/);
	});

	test("a rewind refuses an undo row that names a different block than btc_blocks and reverses nothing", async () => {
		const runeId = "1:0";
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, runeId, 1n);
		await applyAndFlushBlock(db, state, 840_001, runeId, 1n);

		await db
			.updateTable("rune_undo")
			.set({ block_hash: "f".repeat(64) })
			.where("height", "=", 840_001)
			.execute();

		await expect(rewindTo(db, state, 840_000)).rejects.toBeInstanceOf(
			UndoBlockMismatchError,
		);

		const checkpoint = await db
			.selectFrom("runes_checkpoint")
			.selectAll()
			.executeTakeFirst();
		expect(checkpoint?.height).toBe(840_001);
		expect(
			await db.selectFrom("btc_reorgs").selectAll().execute(),
		).toHaveLength(0);
	});

	test("a rewind deeper than UNDO_DEPTH throws DeepReorgError and writes nothing", async () => {
		const runeId = "1:0";
		const state = createRuneState();
		seedGenesis(state);
		for (let h = 840_000; h <= 840_012; h++) {
			await applyAndFlushBlock(db, state, h, runeId, 1n);
		}
		expect(state.height).toBe(840_012); // 13 blocks applied (840,000..840,012)

		// 840_012 - 839_999 = 13 > UNDO_DEPTH (12).
		await expect(rewindTo(db, state, 839_999)).rejects.toBeInstanceOf(
			DeepReorgError,
		);

		// Nothing was written: checkpoint is untouched, no reorg row.
		const checkpoint = await db
			.selectFrom("runes_checkpoint")
			.selectAll()
			.executeTakeFirst();
		expect(checkpoint?.height).toBe(840_012);
		const reorgRows = await db.selectFrom("btc_reorgs").selectAll().execute();
		expect(reorgRows).toHaveLength(0);
		// state itself is untouched too (rewindTo returned before mutating it).
		expect(state.height).toBe(840_012);
	});

	test("restores an etched rune's entry entirely when its etching block is undone", async () => {
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, "1:0", 1n);

		// Block 840,001 etches a brand-new rune with a premine.
		const before = beginUndoCapture(state);
		const newRuneId = "840001:0";
		insertEntry(state, newRuneId, {
			block: 840_001n,
			burned: 0n,
			divisibility: 0,
			etching: "e".repeat(64),
			mints: 0n,
			number: 1n,
			premine: 500n,
			rune: 999_999n,
			spacers: 0,
			symbol: undefined,
			terms: undefined,
			timestamp: 1_700_000_100n,
			turbo: false,
		});
		state.runeToId.set("999999", newRuneId);
		state.statisticRunes += 1n;
		state.dirtyRuneIds.add(newRuneId);
		const outpoint = `${"1".repeat(64)}:0`;
		setBalance(state, outpoint, newRuneId, 500n);
		state.events.push({
			kind: "etch",
			height: 840_001,
			txIndex: 0,
			txid: "e".repeat(64),
			runeId: newRuneId,
		});
		await flush(
			db,
			state,
			[{ height: 840_001, hash: "f".repeat(64), time: 1_700_000_000 }],
			checkInvariant,
			{ undoRecorder: before },
		);
		endUndoCapture(state);

		expect(state.entries.has(newRuneId)).toBe(true);

		await rewindTo(db, state, 840_000);

		expect(state.entries.has(newRuneId)).toBe(false);
		expect(state.runeToId.has("999999")).toBe(false);
		expect(state.balances.has(outpoint)).toBe(false);

		const dbEntry = await db
			.selectFrom("rune_entries")
			.selectAll()
			.where("rune_id", "=", newRuneId)
			.executeTakeFirst();
		expect(dbEntry).toBeUndefined();
	});

	function snapshotState(state: RuneState, runeId: string) {
		const entry = state.entries.get(runeId);
		return {
			height: state.height,
			hash: state.hash,
			mints: entry?.mints,
			burned: entry?.burned,
			liveSupply: state.liveSupply.get(runeId),
			balances: [...state.balances.entries()].map(([outpoint, held]) => [
				outpoint,
				held instanceof Map ? [...held.entries()] : [...held],
			]),
			runeToId: [...state.runeToId.entries()],
			stateHash: stateHash(state),
		};
	}

	async function snapshotDb() {
		return {
			checkpoint: await db
				.selectFrom("runes_checkpoint")
				.selectAll()
				.executeTakeFirst(),
			entries: await db
				.selectFrom("rune_entries")
				.select(["rune_id", "mints", "burned"])
				.orderBy("rune_id")
				.execute(),
			balances: await db
				.selectFrom("rune_balances")
				.selectAll()
				.orderBy("txid")
				.execute(),
			blocks: await db
				.selectFrom("btc_blocks")
				.select(["height", "hash"])
				.orderBy("height")
				.execute(),
			undo: await db
				.selectFrom("rune_undo")
				.select(["height", "block_hash"])
				.orderBy("height")
				.execute(),
			events: await db
				.selectFrom("rune_events")
				.select("height")
				.orderBy("height")
				.execute(),
			reorgs: await db.selectFrom("btc_reorgs").selectAll().execute(),
		};
	}

	async function threeBlockState(runeId: string): Promise<RuneState> {
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, runeId, 1n);
		await applyAndFlushBlock(db, state, 840_001, runeId, 1n);
		await applyAndFlushBlock(db, state, 840_002, runeId, 1n);
		return state;
	}

	test("a 2-block rewind missing the second height's undo row leaves state and DB untouched", async () => {
		const runeId = "1:0";
		const state = await threeBlockState(runeId);
		await db.deleteFrom("rune_undo").where("height", "=", 840_001).execute();
		const stateBefore = snapshotState(state, runeId);
		const dbBefore = await snapshotDb();

		await expect(rewindTo(db, state, 840_000)).rejects.toBeInstanceOf(
			MissingUndoDataError,
		);

		expect(snapshotState(state, runeId)).toEqual(stateBefore);
		expect(await snapshotDb()).toEqual(dbBefore);
	});

	test("a 2-block rewind whose second height names a different block leaves state and DB untouched", async () => {
		const runeId = "1:0";
		const state = await threeBlockState(runeId);
		await db
			.updateTable("rune_undo")
			.set({ block_hash: "f".repeat(64) })
			.where("height", "=", 840_001)
			.execute();
		const stateBefore = snapshotState(state, runeId);
		const dbBefore = await snapshotDb();

		await expect(rewindTo(db, state, 840_000)).rejects.toBeInstanceOf(
			UndoBlockMismatchError,
		);

		expect(snapshotState(state, runeId)).toEqual(stateBefore);
		expect(await snapshotDb()).toEqual(dbBefore);
	});

	test("rewinding with a checkpoint another writer moved throws and writes nothing", async () => {
		const runeId = "1:0";
		const state = await threeBlockState(runeId);
		await db
			.updateTable("runes_checkpoint")
			.set({ hash: "e".repeat(64) })
			.execute();
		const stateBefore = snapshotState(state, runeId);
		const dbBefore = await snapshotDb();

		await expect(rewindTo(db, state, 840_000)).rejects.toBeInstanceOf(
			CheckpointConflictError,
		);

		expect(snapshotState(state, runeId)).toEqual(stateBefore);
		expect(await snapshotDb()).toEqual(dbBefore);
	});

	test("flushing from a state whose checkpoint another writer moved throws and writes nothing", async () => {
		const runeId = "1:0";
		const state = createRuneState();
		seedGenesis(state);
		await applyAndFlushBlock(db, state, 840_000, runeId, 1n);
		await db.updateTable("runes_checkpoint").set({ height: 840_005 }).execute();
		const dbBefore = await snapshotDb();

		await expect(
			applyAndFlushBlock(db, state, 840_001, runeId, 1n),
		).rejects.toBeInstanceOf(CheckpointConflictError);

		expect(await snapshotDb()).toEqual(dbBefore);
	});

	test("a fresh state refuses to flush over an existing checkpoint", async () => {
		const runeId = "1:0";
		const first = createRuneState();
		seedGenesis(first);
		await applyAndFlushBlock(db, first, 840_000, runeId, 1n);

		const second = createRuneState();
		seedGenesis(second);
		await expect(
			applyAndFlushBlock(db, second, 840_000, runeId, 1n),
		).rejects.toBeInstanceOf(CheckpointConflictError);
	});

	test("rewinding a block that spent more balances than one insert can bind restores them all", async () => {
		const runeId = "1:0";
		const spent = Math.floor(POSTGRES_MAX_PARAMETERS / 5) + 500;
		const state = createRuneState();
		seedGenesis(state);

		const created = beginUndoCapture(state);
		addMints(state, runeId, BigInt(spent));
		const outpoints: string[] = [];
		for (let i = 0; i < spent; i++) {
			const outpoint = `${i.toString(16).padStart(64, "0")}:0`;
			outpoints.push(outpoint);
			setBalance(state, outpoint, runeId, 1n, "bc1qspent");
		}
		await flush(
			db,
			state,
			[{ height: 840_000, hash: `${"0".repeat(63)}a`, time: 1_700_000_000 }],
			checkInvariant,
			{ undoRecorder: created },
		);
		endUndoCapture(state);

		const spending = beginUndoCapture(state);
		for (const outpoint of outpoints) setBalance(state, outpoint, runeId, 0n);
		addBurned(state, runeId, BigInt(spent));
		state.dirtyRuneIds.add(runeId);
		await flush(
			db,
			state,
			[{ height: 840_001, hash: `${"0".repeat(63)}b`, time: 1_700_000_001 }],
			checkInvariant,
			{ undoRecorder: spending },
		);
		endUndoCapture(state);
		const balancesAfterSpend = await db
			.selectFrom("rune_balances")
			.select(sql<string>`count(*)`.as("n"))
			.executeTakeFirstOrThrow();
		expect(balancesAfterSpend.n).toBe("0");

		await rewindTo(db, state, 840_000);

		const restored = await db
			.selectFrom("rune_balances")
			.select(sql<string>`count(*)`.as("n"))
			.executeTakeFirstOrThrow();
		expect(restored.n).toBe(String(spent));
		expect((await loadState(db)).height).toBe(840_000);
	});
});
