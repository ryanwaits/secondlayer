import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

const TIER_CHECK = "accounts_account_tier_check";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE accounts
				ADD COLUMN IF NOT EXISTS account_tier text NOT NULL DEFAULT 'standard'
		`.execute(db);
		await sql`
			ALTER TABLE accounts DROP CONSTRAINT IF EXISTS ${sql.id(TIER_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE accounts
				ADD CONSTRAINT ${sql.id(TIER_CHECK)}
				CHECK (account_tier IN ('standard', 'production', 'production_xl'))
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE accounts
				DROP CONSTRAINT IF EXISTS ${sql.id(TIER_CHECK)},
				DROP COLUMN IF EXISTS account_tier
		`.execute(db);
	});
}
