import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

const ALLOWED_SUBGRAPH_CHECK = "api_keys_allowed_subgraph_check";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE api_keys
				ADD COLUMN IF NOT EXISTS allowed_subgraph text
		`.execute(db);
		await sql`
			ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS ${sql.id(ALLOWED_SUBGRAPH_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE api_keys
				ADD CONSTRAINT ${sql.id(ALLOWED_SUBGRAPH_CHECK)}
				CHECK (
					allowed_subgraph IS NULL
					OR (
						scopes = ARRAY['read']::text[]
						AND allowed_subgraph ~ '^[a-z0-9][a-z0-9_-]{0,53}$'
					)
				)
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE api_keys
				DROP CONSTRAINT IF EXISTS ${sql.id(ALLOWED_SUBGRAPH_CHECK)},
				DROP COLUMN IF EXISTS allowed_subgraph
		`.execute(db);
	});
}
