import {
	blockEndCursor,
	decodeTaggedStreamsCursor,
	encodeFeedCursor,
} from "@secondlayer/shared";
import { ValidationError } from "./errors.ts";

/**
 * Helpers for Streams cursors. A cursor is the opaque `<block>:<index>` string
 * (prefixed `btc:` on the Bitcoin feed and `vm:` on the vm clock) that marks a
 * position in the event stream; treat the format as an
 * implementation detail and go through these helpers instead of string-building
 * it at call sites. Encode/decode and the rewind sentinel come from the
 * canonical codec in `@secondlayer/shared` so the SDK cannot accept a spelling
 * the server would 400, or rewind to a different foot than Index/Streams.
 */
export const Cursor = {
	/**
	 * Cursor at the foot of `height` — a position that sorts strictly below the
	 * first event of block `height` (`height:0`) and strictly above every event
	 * of block `height - 1`. Cursors are exclusive (`(bh,ei) > after`), so
	 * resuming from it re-reads the entire canonical run starting at `height:0`
	 * inclusive. This is the position to rewind to after a reorg whose fork point
	 * is `height`: the new canonical block at `height` carries a fresh first
	 * event at `(height, 0)` that the consumer MUST re-read.
	 *
	 * Encoded as `blockEndCursor(height - 1)` rather than the seemingly-natural
	 * `${height}:0` — that earlier form was an off-by-one: being exclusive, it
	 * skipped `(height, 0)`, silently dropping the fork block's first row on
	 * every reorg. The sentinel is int4 max (the `event_index`/`tx_index` column
	 * type), larger than any real index, so nothing at `height - 1` survives the
	 * keyset and the next returned row is exactly `(height, 0)`.
	 *
	 * `atHeight(0)` is `null`: the pre-genesis position both consume loops
	 * accept as "read everything from the first event". There is no string
	 * cursor below `0:0`, and `0:0` itself is exclusive, so returning it here
	 * skipped the genesis event.
	 */
	atHeight(height: number, feed: "btc" | "vm" | null = null): string | null {
		if (height <= 0) return null;
		return encodeFeedCursor(feed ?? "stacks", blockEndCursor(height - 1));
	},

	/** The feed tag (`btc` / `vm`) a cursor carries; `null` when untagged. */
	feedOf(cursor: string): "btc" | "vm" | null {
		try {
			return decodeTaggedStreamsCursor(cursor).feed;
		} catch {
			throw new ValidationError(
				`Invalid stream cursor "${cursor}"; expected "<block>:<index>", optionally prefixed "btc:" or "vm:" (e.g. "951475:3").`,
				400,
			);
		}
	},

	/**
	 * Parse a `<block>:<index>` cursor, with or without its feed tag
	 * (`btc:` / `vm:`). Throws `ValidationError` if malformed.
	 */
	parse(cursor: string): { blockHeight: number; eventIndex: number } {
		try {
			const decoded = decodeTaggedStreamsCursor(cursor).cursor;
			return {
				blockHeight: decoded.block_height,
				eventIndex: decoded.event_index,
			};
		} catch {
			throw new ValidationError(
				`Invalid stream cursor "${cursor}"; expected "<block>:<index>", optionally prefixed "btc:" or "vm:" (e.g. "951475:3").`,
				400,
			);
		}
	},
};
