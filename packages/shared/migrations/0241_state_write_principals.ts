import { type Kysely, sql } from "kysely";
import { onChainPlane } from "../src/db/migration-role.ts";

/**
 * `state_write_principals` (chain plane / SOURCE): one row per principal named
 * by a `state_writes` key, for data map keys (`vm::<contract>::0::…`) and
 * fungible token balances (`vm::<contract>::2::…`). Values are not read.
 *
 * The primary key `(principal, contract_id, block_height, ordinal)` serves
 * `GET /v1/index/state-writes?contract_id=…&principal=…` as one range, and
 * "which contracts hold state for this principal". The height index serves the
 * per-height replace in `persistBlock` and the `blocks` cascade, which removes
 * rows with their block like `state_writes` (0154).
 *
 * Creates an empty table: no rows are derived here. History is filled by the
 * indexer's `backfill-state-write-principals` tool, run by the operator.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`SET LOCAL lock_timeout = '30s'`.execute(db);

		await sql`
			CREATE TABLE IF NOT EXISTS state_write_principals (
				principal TEXT NOT NULL,
				contract_id TEXT NOT NULL,
				block_height BIGINT NOT NULL
					REFERENCES blocks (height) ON DELETE CASCADE,
				ordinal INTEGER NOT NULL,
				PRIMARY KEY (principal, contract_id, block_height, ordinal)
			)
		`.execute(db);

		await sql`
			CREATE INDEX IF NOT EXISTS state_write_principals_height_idx
			ON state_write_principals (block_height)
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`DROP TABLE IF EXISTS state_write_principals`.execute(db);
	});
}
