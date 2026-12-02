// Reverses a shallow reorg (D10, `docs/internal/bitcoin-runtime.md`) against
// both Postgres and the in-memory `RuneState`, using the per-block undo
// journal (`runes/undo.ts`) `../db/store.ts`'s `flush` wrote while following
// the tip. Not a port of any ord file — ord re-indexes from scratch on a
// reorg it notices at all; this exists so a reorg no deeper than
// `UNDO_DEPTH` never needs a full rebuild.

import { hexToBytes } from "@noble/hashes/utils.js";
import type { Kysely } from "kysely";
import { sql } from "kysely";
import {
	UPSERT_CHUNK_SIZE,
	assertCheckpointMatches,
	chunk,
} from "./db/store.ts";
import { CHECKPOINT_NAME, type Database } from "./db/types.ts";
import { GENESIS_DIGEST } from "./integrity/digest.ts";
import { checkInvariant } from "./runes/invariant.ts";
import type { RuneState } from "./runes/state.ts";
import {
	UNDO_DEPTH,
	type UndoPayload,
	applyUndoPayload,
	undoPayloadFromJson,
} from "./runes/undo.ts";

/**
 * A reorg deeper than `UNDO_DEPTH` (D10: fail closed) — `rewindTo` writes
 * nothing when this is thrown. The caller must halt ingest (and pages), not
 * retry and never raise `UNDO_DEPTH` to route around it.
 */
export class DeepReorgError extends Error {
	constructor(
		readonly checkpointHeight: number,
		readonly forkHeight: number,
	) {
		super(
			`reorg is ${checkpointHeight - forkHeight} blocks deep, deeper than UNDO_DEPTH=${UNDO_DEPTH}: halting ingest (D10, fail closed)`,
		);
		this.name = "DeepReorgError";
	}
}

/** The undo journal doesn't reach far enough to cover this rewind even though its depth is within `UNDO_DEPTH` — a bug or an unexpectedly short-lived process, not a normal reorg. Fails closed the same as `DeepReorgError`. */
export class MissingUndoDataError extends Error {
	constructor(readonly height: number) {
		super(
			`rewindTo: no rune_undo row at height ${height} — can't reverse this block`,
		);
		this.name = "MissingUndoDataError";
	}
}

/** A `rune_undo` row names a different block than `btc_blocks` holds at that height. Fails closed: nothing is reversed. */
export class UndoBlockMismatchError extends Error {
	constructor(
		readonly height: number,
		readonly undoHash: string,
		readonly storedHash: string,
	) {
		super(
			`rewindTo: rune_undo at height ${height} is for block ${undoHash} but btc_blocks holds ${storedHash}`,
		);
		this.name = "UndoBlockMismatchError";
	}
}

function outpointTxid(outpoint: string): string {
	return outpoint.slice(0, outpoint.lastIndexOf(":"));
}
function outpointVout(outpoint: string): number {
	return Number(outpoint.slice(outpoint.lastIndexOf(":") + 1));
}

/** The SQL mirror of `runes/undo.ts`'s `applyUndoPayload`, for one height, against Postgres. */
async function reversePayloadInDb(
	trx: Kysely<Database>,
	payload: UndoPayload,
): Promise<void> {
	const touched = [...payload.balancesSpent, ...payload.balancesCreated];
	if (touched.length > 0) {
		const txids = touched.map((r) => outpointTxid(r.outpoint));
		const vouts = touched.map((r) => outpointVout(r.outpoint));
		const runeIds = touched.map((r) => r.runeId);
		await sql`
			delete from rune_balances b
			using unnest(${sql.val(txids)}::text[], ${sql.val(vouts)}::int[], ${sql.val(runeIds)}::text[])
				as d(txid, vout, rune_id)
			where b.txid = d.txid and b.vout = d.vout and b.rune_id = d.rune_id
		`.execute(trx);
	}

	if (payload.balancesSpent.length > 0) {
		for (const batch of chunk(payload.balancesSpent, UPSERT_CHUNK_SIZE)) {
			await trx
				.insertInto("rune_balances")
				.values(
					batch.map((row) => ({
						txid: outpointTxid(row.outpoint),
						vout: outpointVout(row.outpoint),
						rune_id: row.runeId,
						amount: row.amount.toString(),
						address: row.address ?? null,
					})),
				)
				.execute();
		}
	}

	for (const batch of chunk(payload.entriesEtched, UPSERT_CHUNK_SIZE)) {
		await trx
			.deleteFrom("rune_entries")
			.where("rune_id", "in", batch)
			.execute();
	}

	for (const delta of payload.entryDeltas) {
		await trx
			.updateTable("rune_entries")
			.set({ mints: delta.mints.toString(), burned: delta.burned.toString() })
			.where("rune_id", "=", delta.runeId)
			.execute();
	}

	await trx
		.deleteFrom("rune_events")
		.where("height", "=", payload.height)
		.execute();
	await trx
		.deleteFrom("rune_block_digests")
		.where("height", "=", payload.height)
		.execute();
	await trx
		.deleteFrom("btc_blocks")
		.where("height", "=", payload.height)
		.execute();
	await trx
		.deleteFrom("rune_undo")
		.where("height", "=", payload.height)
		.execute();
}

/**
 * Rewinds both Postgres and `state` from `state.height` (the checkpoint) down
 * to `forkHeight` (left in place as the new checkpoint), one undone block at
 * a time, all in a single transaction. Throws `DeepReorgError` and writes
 * nothing if the reorg is more than `UNDO_DEPTH` blocks deep (D10, fail
 * closed) — the caller must halt, not retry or raise the depth.
 *
 * Every `rune_undo` row in `(forkHeight, checkpoint]`, its `btc_blocks`
 * hash, and the fork block are loaded and validated before anything is
 * written or `state` is touched: `MissingUndoDataError`,
 * `UndoBlockMismatchError`, or a missing fork block leave both `state` and
 * Postgres untouched.
 *
 * After validation, `state` is mutated in place (via `runes/undo.ts`'s
 * `applyUndoPayload`) so `checkInvariant` can run against it before the
 * transaction commits — a violation rolls the DB back, same as
 * `db/store.ts`'s `flush`. Any throw after validation (a DB error, an
 * invariant violation) rolls back Postgres but leaves `state` partially
 * rewound: the caller must discard it and reload from Postgres
 * (`db/store.ts`'s `loadState`). The caller should reload after a successful
 * rewind too, before re-applying the new branch (`follow.ts` does both).
 */
export async function rewindTo(
	db: Kysely<Database>,
	state: RuneState,
	forkHeight: number,
	/** Hash of the first block of the branch that replaces the rewound one (the live chain at `forkHeight + 1`), recorded as `btc_reorgs.new_hash`. Falls back to the fork block's hash, which is only the common ancestor. */
	newBranchHash?: string,
): Promise<void> {
	const checkpoint = state.height;
	if (checkpoint === undefined) {
		throw new Error("rewindTo: state has no checkpoint to rewind from");
	}
	if (forkHeight >= checkpoint) {
		throw new Error(
			`rewindTo: forkHeight ${forkHeight} must be below the current checkpoint ${checkpoint}`,
		);
	}
	if (checkpoint - forkHeight > UNDO_DEPTH) {
		throw new DeepReorgError(checkpoint, forkHeight);
	}

	const oldTipHash = state.hash;
	const affectedRuneIds = new Set<string>();

	await db.transaction().execute(async (trx) => {
		await assertCheckpointMatches(trx, state);

		const payloads: UndoPayload[] = [];
		for (let height = checkpoint; height > forkHeight; height--) {
			const row = await trx
				.selectFrom("rune_undo")
				.selectAll()
				.where("height", "=", height)
				.executeTakeFirst();
			if (!row) throw new MissingUndoDataError(height);
			const stored = await trx
				.selectFrom("btc_blocks")
				.select("hash")
				.where("height", "=", height)
				.executeTakeFirst();
			if (stored && stored.hash !== row.block_hash) {
				throw new UndoBlockMismatchError(height, row.block_hash, stored.hash);
			}
			payloads.push(undoPayloadFromJson(height, row.payload));
		}

		const forkBlock = await trx
			.selectFrom("btc_blocks")
			.select("hash")
			.where("height", "=", forkHeight)
			.executeTakeFirst();
		if (!forkBlock) {
			throw new Error(
				`rewindTo: no btc_blocks row at fork height ${forkHeight}`,
			);
		}

		for (const payload of payloads) {
			for (const b of payload.balancesSpent) affectedRuneIds.add(b.runeId);
			for (const b of payload.balancesCreated) affectedRuneIds.add(b.runeId);
			for (const id of payload.entriesEtched) affectedRuneIds.add(id);
			for (const d of payload.entryDeltas) affectedRuneIds.add(d.runeId);

			await reversePayloadInDb(trx, payload);
			applyUndoPayload(state, payload);
		}

		const forkDigestRow = await trx
			.selectFrom("rune_block_digests")
			.select("digest")
			.where("height", "=", forkHeight)
			.executeTakeFirst();

		await trx
			.updateTable("runes_checkpoint")
			.set({ height: forkHeight, hash: forkBlock.hash, updated_at: new Date() })
			.where("name", "=", CHECKPOINT_NAME)
			.execute();

		await trx
			.insertInto("btc_reorgs")
			.values({
				fork_point_height: forkHeight,
				old_hash: oldTipHash ?? forkBlock.hash,
				new_hash: newBranchHash ?? forkBlock.hash,
				orphaned_from: forkHeight + 1,
				orphaned_to: checkpoint,
				new_tip_height: forkHeight,
			})
			.execute();

		// Fail-closed, same as flush(): a violation rolls the whole rewind back.
		// Excludes any rune whose entry no longer exists after the reversal
		// (etched, then undone, within this same rewind) — checkInvariant's
		// contract assumes every ID it's given still has a live entry.
		const checkableRuneIds = [...affectedRuneIds].filter((id) =>
			state.entries.has(id),
		);
		checkInvariant(state, checkableRuneIds);

		state.height = forkHeight;
		state.hash = forkBlock.hash;
		state.digest = forkDigestRow
			? Uint8Array.from(hexToBytes(forkDigestRow.digest))
			: GENESIS_DIGEST;
	});
}
