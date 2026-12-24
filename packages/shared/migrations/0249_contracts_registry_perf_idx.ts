import type { Kysely } from "kysely";
import { sql } from "kysely";
import { onChainPlane } from "../src/db/migration-role.ts";

/**
 * Partial indexes for contract registry discovery and classification (chain
 * plane / SOURCE):
 *
 * 1. `contracts_pending_abi_height_idx` on `contracts (block_height)` for
 *    canonical rows awaiting ABI fetch or retry (`abi_attempts < 5`, matching
 *    `ABI_MAX_ATTEMPTS`). Serves `listContractsPendingAbi` and the `contracts`
 *    branch of `registryClassifiedThrough`. Built inline (~150k rows).
 *
 * 2. `transactions_smart_contract_success_height_idx` on
 *    `transactions (block_height DESC, contract_id)` for successful contract
 *    deploys. Eliminates backward scans over `transactions_height_tx_index_uniq`
 *    in `discoverDeploys` and `registryClassifiedThrough`.
 *
 * An inline build over the full mainnet `transactions` table holds a blocking
 * lock, and migrations run in a transaction so `CONCURRENTLY` cannot run here.
 * On large tables (> 1,000,000 estimated rows) this skips with a NOTICE and the
 * operator builds it off-peak:
 * `SET statement_timeout = 0; CREATE INDEX CONCURRENTLY transactions_smart_contract_success_height_idx ON transactions (block_height DESC, contract_id) WHERE type = 'smart_contract' AND status = 'success' AND contract_id IS NOT NULL;`
 * If it fails, `DROP INDEX CONCURRENTLY` the invalid index and rerun. Once the
 * index exists this migration no-ops on every later deploy. Small tables
 * (dev/test) build it inline.
 */

const INLINE_BUILD_MAX_ROWS = 1_000_000;
const TX_INDEX = "transactions_smart_contract_success_height_idx";

export async function up(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`
			CREATE INDEX IF NOT EXISTS contracts_pending_abi_height_idx
			ON contracts (block_height)
			WHERE canonical = true
			  AND (abi_status = 'pending' OR (abi_status = 'failed' AND abi_attempts < 5))
		`.execute(db);

		const existing = await sql<{ one: number }>`
			SELECT 1 AS one FROM pg_indexes WHERE indexname = ${TX_INDEX}
		`.execute(db);
		if (existing.rows.length > 0) return;

		const est = await sql<{ rows: number }>`
			SELECT COALESCE(reltuples, -1)::bigint AS rows
			FROM pg_class WHERE oid = to_regclass('public.transactions')
		`.execute(db);
		const rowEstimate = Number(est.rows[0]?.rows ?? -1);
		if (rowEstimate > INLINE_BUILD_MAX_ROWS) {
			await sql`DO $$ BEGIN RAISE NOTICE ${sql.lit(`${TX_INDEX} SKIPPED: transactions ~${rowEstimate} rows — build CONCURRENTLY, see migration 0249 header.`)}; END $$`.execute(
				db,
			);
			return;
		}

		await sql`SET LOCAL statement_timeout = 0`.execute(db);
		await sql`
			CREATE INDEX IF NOT EXISTS transactions_smart_contract_success_height_idx
			ON transactions (block_height DESC, contract_id)
			WHERE type = 'smart_contract' AND status = 'success' AND contract_id IS NOT NULL
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`DROP INDEX IF EXISTS transactions_smart_contract_success_height_idx`.execute(
			db,
		);
		await sql`DROP INDEX IF EXISTS contracts_pending_abi_height_idx`.execute(
			db,
		);
	});
}
