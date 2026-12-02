import { type Kysely, sql } from "kysely";
import { onChainPlane, onControlPlane } from "../src/db/migration-role.ts";

const SCHEMA_NAME_CHECK = "subgraphs_schema_name_check";

async function tableExists(db: Kysely<unknown>, table: string) {
	const { rows } = await sql<{ exists: boolean }>`
		SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS exists
	`.execute(db);
	return rows[0]?.exists === true;
}

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);

	await onChainPlane(async () => {
		if (!(await tableExists(db, "chain_reorgs"))) return;
		await sql`
			ALTER TABLE chain_reorgs ADD COLUMN IF NOT EXISTS old_block_hash text
		`.execute(db);
	});

	await onControlPlane(async () => {
		if (!(await tableExists(db, "subgraphs"))) return;
		await sql`
			ALTER TABLE subgraphs DROP CONSTRAINT IF EXISTS ${sql.id(SCHEMA_NAME_CHECK)}
		`.execute(db);
		await sql`
			ALTER TABLE subgraphs
				ADD CONSTRAINT ${sql.id(SCHEMA_NAME_CHECK)}
				CHECK (schema_name ~ '^subgraph_[a-z0-9_]+$') NOT VALID
		`.execute(db);
		await sql`
			ALTER TABLE subgraphs VALIDATE CONSTRAINT ${sql.id(SCHEMA_NAME_CHECK)}
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);

	await onControlPlane(async () => {
		if (!(await tableExists(db, "subgraphs"))) return;
		await sql`
			ALTER TABLE subgraphs DROP CONSTRAINT IF EXISTS ${sql.id(SCHEMA_NAME_CHECK)}
		`.execute(db);
	});

	await onChainPlane(async () => {
		if (!(await tableExists(db, "chain_reorgs"))) return;
		await sql`
			ALTER TABLE chain_reorgs DROP COLUMN IF EXISTS old_block_hash
		`.execute(db);
	});
}
