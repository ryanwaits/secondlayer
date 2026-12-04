import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

/**
 * Contract state plan lapse.
 *
 * - `webhooks.pause_reason` gains `plan`: a state webhook paused because the
 *   account's Contract state plan ended. Must match `WebhookPauseReason`.
 * - `accounts.plan_lapse_pending_at`: set when the effective plan leaves
 *   `contract_state`, cleared once the workload host has paused and stopped
 *   that account's state webhooks and subgraphs, or when the plan comes back.
 */

const PAUSE_REASON_CHECK = "webhooks_pause_reason_check";

async function tableExists(db: Kysely<unknown>, table: string) {
	const { rows } = await sql<{ exists: boolean }>`
		SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS exists
	`.execute(db);
	return rows[0]?.exists === true;
}

async function setPauseReasonCheck(
	db: Kysely<unknown>,
	reasons: readonly string[],
) {
	const list = reasons.map((r) => `'${r}'`).join(", ");
	await sql`ALTER TABLE webhooks DROP CONSTRAINT IF EXISTS ${sql.id(PAUSE_REASON_CHECK)}`.execute(
		db,
	);
	await sql`
		ALTER TABLE webhooks
			ADD CONSTRAINT ${sql.id(PAUSE_REASON_CHECK)}
			CHECK (${sql.raw(`(status = 'paused') = (pause_reason IS NOT NULL) AND (pause_reason IS NULL OR pause_reason IN (${list}))`)}) NOT VALID
	`.execute(db);
	await sql`ALTER TABLE webhooks VALIDATE CONSTRAINT ${sql.id(PAUSE_REASON_CHECK)}`.execute(
		db,
	);
}

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		if (await tableExists(db, "webhooks")) {
			await setPauseReasonCheck(db, ["user", "circuit", "plan"]);
		}
		if (await tableExists(db, "accounts")) {
			await sql`
				ALTER TABLE accounts ADD COLUMN IF NOT EXISTS plan_lapse_pending_at timestamptz
			`.execute(db);
		}
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		if (await tableExists(db, "webhooks")) {
			await sql`
				UPDATE webhooks SET pause_reason = 'user' WHERE pause_reason = 'plan'
			`.execute(db);
			await setPauseReasonCheck(db, ["user", "circuit"]);
		}
		if (await tableExists(db, "accounts")) {
			await sql`ALTER TABLE accounts DROP COLUMN IF EXISTS plan_lapse_pending_at`.execute(
				db,
			);
		}
	});
}
