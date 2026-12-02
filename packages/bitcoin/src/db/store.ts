import { hexToBytes } from "@noble/hashes/utils.js";
import { Kysely, sql } from "kysely";
import { PostgresJSDialect } from "kysely-postgres-js";
import postgres from "postgres";
import {
	GENESIS_DIGEST,
	compareEvents,
	computeBlockDigests,
} from "../integrity/digest.ts";
import type { RuneEntry } from "../runes/entry.ts";
import { checkInvariant } from "../runes/invariant.ts";
import { runeIdFromString } from "../runes/rune_id.ts";
import { spacedRuneToString } from "../runes/spaced_rune.ts";
import {
	type RuneEvent,
	type RuneState,
	type UndoRecorder,
	createRuneState,
	getBalance,
	seedBalance,
} from "../runes/state.ts";
import {
	UNDO_DEPTH,
	buildUndoPayload,
	undoPayloadToJson,
} from "../runes/undo.ts";
import {
	CHECKPOINT_NAME,
	type Database,
	type RuneEntriesTable,
} from "./types.ts";

function n(value: string): bigint {
	return BigInt(value);
}
function nOpt(value: string | null): bigint | undefined {
	return value === null ? undefined : BigInt(value);
}
function s(value: bigint): string {
	return value.toString();
}
function sOpt(value: bigint | undefined): string | null {
	return value === undefined ? null : value.toString();
}

/**
 * `entry.symbol` is a single Unicode scalar value straight off the chain
 * (a Runestone etching's `Symbol` tag accepts any u32 codepoint, including
 * 0) — but Postgres's `text` type rejects a raw NUL byte outright
 * (`22021 invalid byte sequence for encoding "UTF8": 0x00`), a Postgres
 * limitation, not a UTF-8 one. Storing `null` for that one degenerate value
 * is indistinguishable, on reload, from "no symbol" — an accepted, narrow
 * loss of fidelity in the SQL row only; the in-memory `RuneEntry.symbol` this
 * was read from (and everything derived from it before this write, including
 * the digest chain, which already turns it into a codepoint number) is
 * unaffected. Caught live during plan 039 step 7 (backfill 841,000→900,000).
 */
export function symbolForDb(symbol: string | undefined): string | null {
	if (symbol === undefined || symbol === "\u0000") return null;
	return symbol;
}

export function entryToRow(runeId: string, entry: RuneEntry): RuneEntriesTable {
	const { block, tx } = runeIdFromString(runeId);
	return {
		rune_id: runeId,
		block: s(block),
		tx: s(tx),
		number: s(entry.number),
		rune: s(entry.rune),
		spaced_rune: spacedRuneToString({
			rune: { n: entry.rune },
			spacers: entry.spacers,
		}),
		spacers: entry.spacers,
		divisibility: entry.divisibility,
		symbol: symbolForDb(entry.symbol),
		// The raw Unicode scalar, unlike `symbol` (text): survives U+0000, which
		// Postgres `text` can't store at all. Source of truth for `loadState`.
		symbol_codepoint: entry.symbol?.codePointAt(0) ?? null,
		premine: s(entry.premine),
		terms_amount: sOpt(entry.terms?.amount),
		terms_cap: sOpt(entry.terms?.cap),
		terms_height_start: sOpt(entry.terms?.height[0]),
		terms_height_end: sOpt(entry.terms?.height[1]),
		terms_offset_start: sOpt(entry.terms?.offset[0]),
		terms_offset_end: sOpt(entry.terms?.offset[1]),
		// Whether `entry.terms` was ever set, even with every field left unset
		// (ord's "terms present, all fields empty" case) — unlike checking the
		// `terms_*` columns for "any non-null", which can't tell that case apart
		// from "no terms". Source of truth for `loadState`.
		has_terms: entry.terms !== undefined,
		turbo: entry.turbo,
		etching_txid: entry.etching,
		timestamp: s(entry.timestamp),
		mints: s(entry.mints),
		burned: s(entry.burned),
		// A row written here (from the in-memory `RuneEntry`, the source of
		// truth) is correct by construction — never a candidate for
		// `cli.ts repair-entries`, which only touches pre-migration-0003 rows
		// where this is NULL.
		repaired_at: new Date(),
	};
}

/** Postgres's hard limit on bind parameters in a single extended-protocol statement. */
export const POSTGRES_MAX_PARAMETERS = 65_534;

export function chunk<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size)
		out.push(items.slice(i, i + size));
	return out;
}

export const RUNES_WRITER_LOCK_KEY = 0x72756e6573n;

/** Another process holds the Runes writer advisory lock; two writers would mix fork branches in `rune_balances`. */
export class RunesWriterLockHeldError extends Error {
	constructor() {
		super(
			"another process holds the Runes writer lock (follow or backfill already running)",
		);
		this.name = "RunesWriterLockHeldError";
	}
}

/** `runes_checkpoint` no longer matches the in-memory `RuneState` this write was computed from; nothing is written. Discard the state and reload from Postgres. */
export class CheckpointConflictError extends Error {
	constructor(
		readonly expected: { height: number | undefined; hash: string | undefined },
		readonly actual: { height: number; hash: string } | undefined,
	) {
		super(
			`runes_checkpoint is ${
				actual ? `${actual.height}:${actual.hash}` : "absent"
			} but state is at ${
				expected.height === undefined
					? "no checkpoint"
					: `${expected.height}:${expected.hash}`
			}`,
		);
		this.name = "CheckpointConflictError";
	}
}

/**
 * Runs `fn` while holding the session-level Runes writer advisory lock on a
 * dedicated connection, released when `fn` settles. Throws
 * `RunesWriterLockHeldError` without running `fn` if another session holds it.
 */
export async function withRunesWriterLock<T>(
	db: Kysely<Database>,
	fn: () => Promise<T>,
): Promise<T> {
	return db.connection().execute(async (conn) => {
		const { rows } = await sql<{ locked: boolean }>`
			select pg_try_advisory_lock(${RUNES_WRITER_LOCK_KEY}) as locked
		`.execute(conn);
		if (!rows[0]?.locked) throw new RunesWriterLockHeldError();
		try {
			return await fn();
		} finally {
			await sql`select pg_advisory_unlock(${RUNES_WRITER_LOCK_KEY})`.execute(
				conn,
			);
		}
	});
}

/** Locks the checkpoint row and throws `CheckpointConflictError` unless it matches `state`'s `(height, hash)`. Must be the first statement of the writing transaction. */
export async function assertCheckpointMatches(
	trx: Kysely<Database>,
	state: Pick<RuneState, "height" | "hash">,
): Promise<void> {
	const row = await trx
		.selectFrom("runes_checkpoint")
		.select(["height", "hash"])
		.where("name", "=", CHECKPOINT_NAME)
		.forUpdate()
		.executeTakeFirst();
	const matches =
		state.height === undefined
			? row === undefined
			: row !== undefined &&
				row.height === state.height &&
				row.hash === state.hash;
	if (!matches) {
		throw new CheckpointConflictError(
			{ height: state.height, hash: state.hash },
			row,
		);
	}
}

export function openStore(databaseUrl: string): Kysely<Database> {
	const client = postgres(databaseUrl, { max: 4 });
	return new Kysely<Database>({
		dialect: new PostgresJSDialect({ postgres: client }),
	});
}

/**
 * Closes the pool, but never waits longer than `timeoutMs`. On a long-lived
 * host-networked connection `destroy()` has been seen to never settle, which
 * kept one-shot commands alive for hours after their work was done.
 */
export async function closeStore(
	db: Pick<Kysely<Database>, "destroy">,
	timeoutMs = 10_000,
): Promise<void> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timedOut = new Promise<boolean>((resolve) => {
		timer = setTimeout(() => resolve(true), timeoutMs);
	});
	const closed = db.destroy().then(() => false);
	try {
		if (await Promise.race([closed, timedOut])) {
			console.error(
				`db close timed out after ${timeoutMs / 1000}s; exiting anyway`,
			);
		}
	} finally {
		clearTimeout(timer);
	}
}

export function rowToEntry(row: RuneEntriesTable): RuneEntry {
	return {
		block: n(row.block),
		burned: n(row.burned),
		divisibility: row.divisibility,
		etching: row.etching_txid,
		mints: n(row.mints),
		number: n(row.number),
		premine: n(row.premine),
		rune: n(row.rune),
		spacers: row.spacers,
		// `symbol_codepoint`, not the `symbol` text column: the latter can't
		// represent an etched U+0000 symbol (Postgres text rejects the raw NUL
		// byte, see `symbolForDb`), which reads back indistinguishable from
		// "no symbol". `symbol_codepoint` survives it.
		symbol:
			row.symbol_codepoint !== null
				? String.fromCodePoint(row.symbol_codepoint)
				: undefined,
		// `has_terms`, not "any terms_* column is non-null": a Terms with every
		// field unset (ord: all-null terms object) is a real "terms present"
		// case the column-non-null check can't tell apart from "no terms at
		// all" — caught in the C1 comparison at 841,000 (840257:557).
		terms: row.has_terms
			? {
					amount: nOpt(row.terms_amount),
					cap: nOpt(row.terms_cap),
					height: [nOpt(row.terms_height_start), nOpt(row.terms_height_end)],
					offset: [nOpt(row.terms_offset_start), nOpt(row.terms_offset_end)],
				}
			: undefined,
		timestamp: n(row.timestamp),
		turbo: row.turbo,
	};
}

/**
 * Rebuilds `RuneState` from Postgres. Returns a fresh state (no checkpoint)
 * when `runes_checkpoint` has no row — the caller then calls `seedGenesis`
 * and starts the backfill from 840,000.
 */
export async function loadState(db: Kysely<Database>): Promise<RuneState> {
	const state = createRuneState();

	const entries = await db.selectFrom("rune_entries").selectAll().execute();
	for (const row of entries) {
		const entry = rowToEntry(row);
		state.entries.set(row.rune_id, entry);
		state.runeToId.set(entry.rune.toString(), row.rune_id);
	}
	// `RuneEntry.number` is assigned sequentially from 0 with no gaps
	// (genesis seed = 0, every subsequent etching = previous count), so the
	// next number to hand out is simply the count of entries loaded.
	state.statisticRunes = BigInt(entries.length);
	// The count above is only the next number if numbers really are dense:
	// a missing or duplicated entry would hand the next etching a number that
	// is already taken. Refuse to resume from a table that breaks it.
	let maxNumber = -1n;
	for (const entry of state.entries.values()) {
		if (entry.number > maxNumber) maxNumber = entry.number;
	}
	if (entries.length > 0 && maxNumber + 1n !== BigInt(entries.length)) {
		throw new Error(
			`loadState: rune numbers are not dense: max(number)+1=${maxNumber + 1n} but ${entries.length} entries`,
		);
	}

	const balances = await db.selectFrom("rune_balances").selectAll().execute();
	for (const row of balances) {
		const outpoint = `${row.txid}:${row.vout}`;
		seedBalance(state, outpoint, row.rune_id, n(row.amount), row.address);
	}
	// Flush checks the supply invariant on the runes it touched; a restart
	// checks every rune once, so a table edited or restored out of band fails
	// here and not on some later block.
	checkInvariant(state, state.entries.keys());

	const checkpoint = await db
		.selectFrom("runes_checkpoint")
		.selectAll()
		.where("name", "=", CHECKPOINT_NAME)
		.executeTakeFirst();
	if (checkpoint) {
		state.height = checkpoint.height;
		state.hash = checkpoint.hash;

		const digestRow = await db
			.selectFrom("rune_block_digests")
			.select("digest")
			.where("height", "=", checkpoint.height)
			.executeTakeFirst();
		// A checkpoint with no matching digest row means a run predating the
		// digest chain (plan 039) reached this height; resuming it starts a
		// fresh chain from GENESIS_DIGEST rather than failing closed, since the
		// chain only ever needs to prove agreement between two runs made AFTER
		// it existed.
		state.digest = digestRow
			? Uint8Array.from(hexToBytes(digestRow.digest))
			: GENESIS_DIGEST;
	}

	return state;
}

export interface BalanceRow {
	txid: string;
	vout: number;
	runeId: string;
	amount: bigint;
	address: string | null;
}
export interface BalanceRowKey {
	txid: string;
	vout: number;
	runeId: string;
}

function splitOutpoint(outpoint: string): { txid: string; vout: number } {
	const sep = outpoint.lastIndexOf(":");
	return {
		txid: outpoint.slice(0, sep),
		vout: Number(outpoint.slice(sep + 1)),
	};
}

/**
 * Pure (no DB access) — computes which `rune_balances` rows need a write for
 * this flush from `state.dirtyBalanceKeys`: a pair with a live amount is
 * upserted, a pair at zero is deleted. Whether the row was ever persisted is
 * not tracked (that shadow set cost ~1 GB at 7M rows); deleting a row that
 * isn't there is a no-op, so a pair created and spent inside one window
 * costs one batched delete and is never inserted.
 */
export function computeBalanceChanges(state: RuneState): {
	toUpsert: BalanceRow[];
	toDelete: BalanceRowKey[];
} {
	const toUpsert: BalanceRow[] = [];
	const toDelete: BalanceRowKey[] = [];

	for (const key of state.dirtyBalanceKeys) {
		const sep = key.lastIndexOf("|");
		const outpoint = key.slice(0, sep);
		const runeId = key.slice(sep + 1);
		const { txid, vout } = splitOutpoint(outpoint);

		const amount = getBalance(state, outpoint, runeId);

		if (amount > 0n) {
			toUpsert.push({
				txid,
				vout,
				runeId,
				amount,
				address: state.balanceAddresses.get(outpoint) ?? null,
			});
		} else {
			toDelete.push({ txid, vout, runeId });
		}
	}

	return { toUpsert, toDelete };
}

/**
 * Pure (no DB access) — assigns each event its `event_index` (position within
 * its own block, in the digest chain's canonical order: `compareEvents`,
 * `../integrity/digest.ts`). Grouping by height first matters because one
 * flush window can span many blocks (batch backfill); the index resets per
 * block. Keyed by object identity, since `state.events` never contains the
 * same event object twice.
 */
export function assignEventIndices(
	events: readonly RuneEvent[],
): Map<RuneEvent, number> {
	const byHeight = new Map<number, RuneEvent[]>();
	for (const event of events) {
		let bucket = byHeight.get(event.height);
		if (!bucket) {
			bucket = [];
			byHeight.set(event.height, bucket);
		}
		bucket.push(event);
	}

	const indices = new Map<RuneEvent, number>();
	for (const bucket of byHeight.values()) {
		const sorted = [...bucket].sort(compareEvents);
		sorted.forEach((event, i) => indices.set(event, i));
	}
	return indices;
}

// Postgres's bind-parameter limit (POSTGRES_MAX_PARAMETERS) is per statement.
// Chunk sizes below are sized per-statement's own column count, with
// headroom — sizing this wrong crashed a real backfill run (`rune_entries`
// has 21 columns; 5,000 rows/chunk sent 105,000 params and hit
// MAX_PARAMETERS_EXCEEDED). See the `chunk sizes stay under the parameter
// limit` test in store.test.ts, which asserts these constants against their
// table's real column count so a future column addition fails loudly.
export const RUNE_BALANCES_PARAMS_PER_ROW = 5; // txid, vout, rune_id, amount, address (migration 0004)
export const RUNE_EVENTS_PARAMS_PER_ROW = 9; // height, tx_index, txid, kind, rune_id, amount, vout, event_index, address (migration 0004)
// 21 original columns + symbol_codepoint, has_terms, repaired_at (migration 0003).
export const RUNE_ENTRIES_PARAMS_PER_ROW = 24;

export const DELETE_CHUNK_SIZE = 10_000; // unnest arrays are 1 param each regardless of row count — not parameter-bound, just a sane batch size
export const UPSERT_CHUNK_SIZE = 5_000;
export const EVENT_CHUNK_SIZE = 5_000;
export const ENTRY_CHUNK_SIZE = 1_000;

export interface FlushStats {
	height: number;
	balancesUpserted: number;
	balancesDeleted: number;
	entriesUpserted: number;
	eventsInserted: number;
	ms: number;
}

export interface FlushOptions {
	/**
	 * The `beginUndoCapture(state)` recorder that was active while this block
	 * was applied — presence signals "write this block's `rune_undo` row" (D10, tip
	 * following, `../follow.ts`). Only valid for a single-block flush
	 * (`blocks.length === 1`): the undo journal reverses one block at a time,
	 * and a batch flush (backfill, far from the tip) never needs it — "batch
	 * as today with no undo rows" (plan 057 design).
	 */
	undoRecorder?: UndoRecorder;
}

/** One applied block as `flush` records it in `btc_blocks`; `time` is the header's unix seconds. */
export interface FlushBlock {
	height: number;
	hash: string;
	time: number;
}

/**
 * Flushes dirty entries/balances/events plus the block range's `btc_blocks`
 * rows and the checkpoint, in one transaction. Runs the supply invariant
 * (over `state.dirtyRuneIds`) inside the transaction before it commits —
 * throwing rolls the whole flush back (fail closed, per plan design). Clears
 * the dirty sets and event buffer only after a successful commit.
 */
export async function flush(
	db: Kysely<Database>,
	state: RuneState,
	blocks: FlushBlock[],
	checkInvariant: (state: RuneState, runeIds: Iterable<string>) => void,
	options?: FlushOptions,
): Promise<FlushStats> {
	if (blocks.length === 0) {
		throw new Error("flush: no blocks to flush");
	}
	if (options?.undoRecorder !== undefined && blocks.length !== 1) {
		throw new Error("flush: undoRecorder requires exactly one block per flush");
	}
	const last = blocks[blocks.length - 1] as FlushBlock;
	const start = performance.now();

	const { toUpsert, toDelete } = computeBalanceChanges(state);
	const dirtyEntryRows = [...state.dirtyRuneIds]
		.map((runeId) => ({ runeId, entry: state.entries.get(runeId) }))
		.filter(
			(r): r is { runeId: string; entry: RuneEntry } => r.entry !== undefined,
		);
	// Computed before the transaction (pure, no DB access) so a mid-transaction
	// failure never advances the chain — `state.digest` is only overwritten
	// after a successful commit, below.
	const startDigest = state.digest ?? GENESIS_DIGEST;
	const digestRows = computeBlockDigests(
		startDigest,
		blocks,
		state.events,
		state,
	);
	// Derived, not part of the digest chain (see migration 0004's docstring) —
	// computed from the same `state.events` the digest above was built from,
	// so it can never disagree with the canonical per-block order `d_H` proves.
	const eventIndices = assignEventIndices(state.events);
	// Pure (no DB access), like the digest above — built from the same
	// pre/post-block state the digest and event indices were, so all three
	// can never disagree about what this block did.
	const undoPayload = options?.undoRecorder
		? buildUndoPayload(last.height, options.undoRecorder, state)
		: undefined;

	await db.transaction().execute(async (trx) => {
		await assertCheckpointMatches(trx, state);

		for (const batch of chunk(dirtyEntryRows, ENTRY_CHUNK_SIZE)) {
			await trx
				.insertInto("rune_entries")
				.values(batch.map(({ runeId, entry }) => entryToRow(runeId, entry)))
				.onConflict((oc) =>
					oc.column("rune_id").doUpdateSet((eb) => ({
						mints: eb.ref("excluded.mints"),
						burned: eb.ref("excluded.burned"),
					})),
				)
				.execute();
		}

		// Batched deletes via `unnest` — one round trip per chunk instead of
		// one per row. postgres.js sends the three parallel arrays as native
		// Postgres arrays; row-wise equality on the unnested triple selects
		// exactly the rows to remove.
		for (const batch of chunk(toDelete, DELETE_CHUNK_SIZE)) {
			const txids = batch.map((r) => r.txid);
			const vouts = batch.map((r) => r.vout);
			const runeIds = batch.map((r) => r.runeId);
			await sql`
				delete from rune_balances b
				using unnest(${sql.val(txids)}::text[], ${sql.val(vouts)}::int[], ${sql.val(runeIds)}::text[])
					as d(txid, vout, rune_id)
				where b.txid = d.txid and b.vout = d.vout and b.rune_id = d.rune_id
			`.execute(trx);
		}

		for (const batch of chunk(toUpsert, UPSERT_CHUNK_SIZE)) {
			await trx
				.insertInto("rune_balances")
				.values(
					batch.map((r) => ({
						txid: r.txid,
						vout: r.vout,
						rune_id: r.runeId,
						amount: s(r.amount),
						address: r.address,
					})),
				)
				.onConflict((oc) =>
					oc.columns(["txid", "vout", "rune_id"]).doUpdateSet((eb) => ({
						amount: eb.ref("excluded.amount"),
						address: eb.ref("excluded.address"),
					})),
				)
				.execute();
		}

		for (const batch of chunk(state.events, EVENT_CHUNK_SIZE)) {
			await trx
				.insertInto("rune_events")
				.values(
					batch.map((event) => ({
						height: event.height,
						tx_index: event.txIndex,
						txid: event.txid,
						kind: event.kind,
						rune_id: event.runeId,
						amount: s("amount" in event ? event.amount : 0n),
						vout: "vout" in event ? event.vout : null,
						// biome-ignore lint/style/noNonNullAssertion: assignEventIndices covers every event in state.events by construction
						event_index: eventIndices.get(event)!,
						address: "address" in event ? (event.address ?? null) : null,
					})),
				)
				.execute();
		}

		if (blocks.length > 0) {
			await trx
				.insertInto("btc_blocks")
				.values(
					blocks.map((b) => ({ height: b.height, hash: b.hash, time: b.time })),
				)
				.execute();
		}

		await trx
			.insertInto("rune_block_digests")
			.values(
				digestRows.map((row) => ({
					height: row.height,
					block_hash: row.blockHash,
					digest: row.digest,
					event_count: row.eventCount,
				})),
			)
			.execute();

		if (undoPayload) {
			await trx
				.insertInto("rune_undo")
				.values({
					height: last.height,
					block_hash: last.hash,
					payload: undoPayloadToJson(undoPayload),
				})
				.execute();

			// Keep the journal UNDO_DEPTH blocks deep (D10) — prune in the same
			// transaction so a crash between the insert and the prune never leaves
			// the journal in a state a later prune has to reconcile.
			await trx
				.deleteFrom("rune_undo")
				.where("height", "<=", last.height - UNDO_DEPTH)
				.execute();
		}

		await trx
			.insertInto("runes_checkpoint")
			.values({
				name: CHECKPOINT_NAME,
				height: last.height,
				hash: last.hash,
				updated_at: new Date(),
			})
			.onConflict((oc) =>
				oc.column("name").doUpdateSet({
					height: last.height,
					hash: last.hash,
					updated_at: new Date(),
				}),
			)
			.execute();

		checkInvariant(state, state.dirtyRuneIds);
	});

	const eventsInserted = state.events.length;
	state.dirtyRuneIds.clear();
	state.dirtyBalanceKeys.clear();
	state.events = [];
	state.height = last.height;
	// biome-ignore lint/style/noNonNullAssertion: digestRows has one entry per block in `blocks`, and `flush` already threw above when `blocks` is empty
	state.digest = Uint8Array.from(hexToBytes(digestRows.at(-1)!.digest));
	state.hash = last.hash;

	return {
		height: last.height,
		balancesUpserted: toUpsert.length,
		balancesDeleted: toDelete.length,
		entriesUpserted: dirtyEntryRows.length,
		eventsInserted,
		ms: performance.now() - start,
	};
}
