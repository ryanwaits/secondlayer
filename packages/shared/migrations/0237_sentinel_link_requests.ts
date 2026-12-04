import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

export async function up(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`
			CREATE TABLE sentinel_link_requests (
				id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
				account_id   uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
				token_hash   text NOT NULL UNIQUE,
				requester_ip text,
				created_at   timestamptz NOT NULL DEFAULT now(),
				expires_at   timestamptz NOT NULL,
				confirmed_at timestamptz,
				declined_at  timestamptz,
				CHECK (confirmed_at IS NULL OR declined_at IS NULL)
			)
		`.execute(db);
		await sql`
			CREATE INDEX sentinel_link_requests_account_created_idx
				ON sentinel_link_requests (account_id, created_at DESC)
		`.execute(db);
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await onControlPlane(async () => {
		await sql`DROP TABLE IF EXISTS sentinel_link_requests`.execute(db);
	});
}
