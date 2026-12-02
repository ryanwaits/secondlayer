import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

const KIND_CHECK = "sessions_kind_check";

async function tableExists(db: Kysely<unknown>, table: string) {
	const { rows } = await sql<{ exists: boolean }>`
		SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS exists
	`.execute(db);
	return rows[0]?.exists === true;
}

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		if (!(await tableExists(db, "sessions"))) return;
		await sql`
			ALTER TABLE sessions ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'web'
		`.execute(db);
		await sql`
			ALTER TABLE sessions DROP CONSTRAINT IF EXISTS ${sql.id(KIND_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE sessions
				ADD CONSTRAINT ${sql.id(KIND_CHECK)}
				CHECK (kind IN ('web', 'cli'))
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		if (!(await tableExists(db, "sessions"))) return;
		await sql`
			ALTER TABLE sessions DROP CONSTRAINT IF EXISTS ${sql.id(KIND_CHECK)}
		`.execute(db);
		await sql`ALTER TABLE sessions DROP COLUMN IF EXISTS kind`.execute(db);
	});
}
