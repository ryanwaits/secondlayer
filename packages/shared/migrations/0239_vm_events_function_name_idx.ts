import type { Kysely } from "kysely";
import { sql } from "kysely";
import { onChainPlane } from "../src/db/migration-role.ts";

/**
 * `vm_events (function_name, block_height, ordinal)` partial (chain plane / SOURCE).
 *
 * A chain-wide `function_name` filter on `nested_contract_call` reads
 * (`/v1/index/events` with no `contract_id`) has no index to lead with, so the
 * planner walks every inner call in height order and filters each JSON value.
 * Leading with the function name gives an ordered seek in both directions.
 *
 * The index is partial on `data->>'function_name' IS NOT NULL`, not on
 * `type`: `vm.type` is a bound parameter that a generic plan cannot prove,
 * while the `IS NOT NULL` text is emitted literally from `requiredNonNull`.
 * Only inner calls carry `function_name`, so the predicate already restricts
 * the index to them.
 *
 * An inline build over the full mainnet table holds a blocking lock, and
 * migrations run in a transaction so `CONCURRENTLY` cannot run here. So this
 * NEVER builds inline on a large table: it skips with a NOTICE and the
 * operator builds it, off-peak:
 * `SET statement_timeout = 0; CREATE INDEX CONCURRENTLY vm_events_function_height_idx
 * ON vm_events ((data->>'function_name'), block_height, ordinal)
 * WHERE (data->>'function_name') IS NOT NULL;`
 * If it fails, `DROP INDEX CONCURRENTLY` the invalid index and rerun. Once the
 * index exists this migration no-ops on every later deploy. A small table
 * (dev/test) gets it inline.
 */

const INLINE_BUILD_MAX_ROWS = 1_000_000;
const INDEX = "vm_events_function_height_idx";

export async function up(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		const existing = await sql<{ one: number }>`
			SELECT 1 AS one FROM pg_indexes WHERE indexname = ${INDEX}
		`.execute(db);
		if (existing.rows.length > 0) return;

		const est = await sql<{ rows: number }>`
			SELECT COALESCE(reltuples, -1)::bigint AS rows
			FROM pg_class WHERE oid = to_regclass('public.vm_events')
		`.execute(db);
		const rowEstimate = Number(est.rows[0]?.rows ?? -1);
		if (rowEstimate > INLINE_BUILD_MAX_ROWS) {
			await sql`DO $$ BEGIN RAISE NOTICE ${sql.lit(`${INDEX} SKIPPED: vm_events ~${rowEstimate} rows — build CONCURRENTLY, see migration 0239 header.`)}; END $$`.execute(
				db,
			);
			return;
		}

		await sql`SET LOCAL statement_timeout = 0`.execute(db);
		await sql`
			CREATE INDEX IF NOT EXISTS vm_events_function_height_idx
			ON vm_events ((data->>'function_name'), block_height, ordinal)
			WHERE (data->>'function_name') IS NOT NULL
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`DROP INDEX IF EXISTS vm_events_function_height_idx`.execute(db);
	});
}
