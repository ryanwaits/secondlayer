import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

const PLAN_CHECK = "accounts_plan_check";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE accounts
				ADD COLUMN IF NOT EXISTS plan text NOT NULL DEFAULT 'build',
				ADD COLUMN IF NOT EXISTS plan_subscription_id text,
				ADD COLUMN IF NOT EXISTS plan_updated_at timestamptz
		`.execute(db);
		await sql`
			ALTER TABLE accounts DROP CONSTRAINT IF EXISTS ${sql.id(PLAN_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE accounts
				ADD CONSTRAINT ${sql.id(PLAN_CHECK)}
				CHECK (plan IN ('build', 'production', 'contract_state'))
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE accounts
				DROP CONSTRAINT IF EXISTS ${sql.id(PLAN_CHECK)},
				DROP COLUMN IF EXISTS plan_updated_at,
				DROP COLUMN IF EXISTS plan_subscription_id,
				DROP COLUMN IF EXISTS plan
		`.execute(db);
	});
}
