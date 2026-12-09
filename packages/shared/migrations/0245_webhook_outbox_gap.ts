import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE webhooks
			ADD COLUMN IF NOT EXISTS outbox_gap_from bigint,
			ADD COLUMN IF NOT EXISTS outbox_gap_to bigint
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE webhooks
			DROP COLUMN IF EXISTS outbox_gap_from,
			DROP COLUMN IF EXISTS outbox_gap_to
		`.execute(db);
	});
}
