import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

const SCOPES_CHECK = "api_keys_scopes_check";
const CAP_CHECK = "api_keys_monthly_cap_cents_check";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE api_keys
				ADD COLUMN IF NOT EXISTS scopes text[] NOT NULL
					DEFAULT ARRAY['read', 'write', 'keys']::text[],
				ADD COLUMN IF NOT EXISTS monthly_cap_cents integer
		`.execute(db);
		await sql`
			ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS ${sql.id(SCOPES_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE api_keys
				ADD CONSTRAINT ${sql.id(SCOPES_CHECK)}
				CHECK (
					scopes = ARRAY['read']::text[]
					OR scopes = ARRAY['read', 'write']::text[]
					OR scopes = ARRAY['read', 'write', 'keys']::text[]
				)
		`.execute(db);
		await sql`
			ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS ${sql.id(CAP_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE api_keys
				ADD CONSTRAINT ${sql.id(CAP_CHECK)}
				CHECK (monthly_cap_cents IS NULL OR monthly_cap_cents >= 0)
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE api_keys
				DROP CONSTRAINT IF EXISTS ${sql.id(CAP_CHECK)},
				DROP CONSTRAINT IF EXISTS ${sql.id(SCOPES_CHECK)},
				DROP COLUMN IF EXISTS monthly_cap_cents,
				DROP COLUMN IF EXISTS scopes
		`.execute(db);
	});
}
