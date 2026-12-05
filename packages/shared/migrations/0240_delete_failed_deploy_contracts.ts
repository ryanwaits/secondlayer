import type { Kysely } from "kysely";
import { sql } from "kysely";
import { onChainPlane } from "../src/db/migration-role.ts";

/**
 * Drop `contracts` rows whose deploy never succeeded (chain plane / SOURCE).
 *
 * Deploy discovery registered `smart_contract` transactions without checking
 * their status until 0d9870049. Aborted deploys left rows with
 * `abi_status = 'failed'` for contracts that never existed on chain (13,055 on
 * mainnet, 2026-12-04). They still listed as canonical in `/v1/contracts`.
 *
 * Safety predicate: delete only `failed` rows with no successful
 * `smart_contract` transaction for that `contract_id`. A later successful
 * deploy of the same id is registered again by discovery. `down` is a no-op:
 * the rows describe nothing on chain.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`
			DELETE FROM contracts c
			WHERE c.abi_status = 'failed'
			  AND NOT EXISTS (
			    SELECT 1 FROM transactions t
			    WHERE t.contract_id = c.contract_id
			      AND t.type = 'smart_contract'
			      AND t.status = 'success'
			  )
		`.execute(db);
	});
}

export async function down(): Promise<void> {}
