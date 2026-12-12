import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function up(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE subgraphs
			DROP CONSTRAINT IF EXISTS subgraphs_name_unique
		`.execute(db);
		await sql`
			CREATE UNIQUE INDEX IF NOT EXISTS subgraphs_name_account_id_unique
			ON subgraphs (name, account_id)
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`
			DO $$
			BEGIN
				IF NOT EXISTS (
					SELECT 1 FROM subgraphs GROUP BY name HAVING COUNT(*) > 1
				) AND NOT EXISTS (
					SELECT 1 FROM pg_constraint
					WHERE conrelid = 'subgraphs'::regclass
						AND conname = 'subgraphs_name_unique'
				) THEN
					ALTER TABLE subgraphs
					ADD CONSTRAINT subgraphs_name_unique UNIQUE (name);
				END IF;
			END $$
		`.execute(db);
	});
}
