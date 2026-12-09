import type { Kysely } from "kysely";
import { sql } from "kysely";
import { onChainPlane } from "../src/db/migration-role.ts";

/**
 * No-op. The planned per-key index on `state_writes` cannot be built: some
 * keys exceed the btree row limit (8191 bytes). Kept so applied databases
 * still find this migration by name.
 */

export async function up(_db: Kysely<unknown>): Promise<void> {}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onChainPlane(async () => {
		await sql`DROP INDEX IF EXISTS state_writes_contract_key_idx`.execute(db);
	});
}
