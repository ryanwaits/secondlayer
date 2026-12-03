import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`DROP TABLE IF EXISTS archive_fetches`.execute(db);
	});
}

export async function down(_db: Kysely<unknown>): Promise<void> {}
