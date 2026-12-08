import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function backfillApiKeyLastUsed(
	db: Kysely<unknown>,
): Promise<void> {
	await sql`
		UPDATE api_keys k
		SET last_used_at = u.last
		FROM (
			SELECT api_key_id, max(occurred_at) AS last
			FROM usage_ledger
			WHERE api_key_id IS NOT NULL
			GROUP BY 1
		) u
		WHERE u.api_key_id = k.id
			AND (k.last_used_at IS NULL OR k.last_used_at < u.last)
	`.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		await backfillApiKeyLastUsed(db);
	});
}

export async function down(_db: Kysely<unknown>): Promise<void> {}
