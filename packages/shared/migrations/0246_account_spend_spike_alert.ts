import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function up(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE account_balance_alerts
			ADD COLUMN IF NOT EXISTS sent_spike_at timestamptz
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`
			ALTER TABLE account_balance_alerts
			DROP COLUMN IF EXISTS sent_spike_at
		`.execute(db);
	});
}
