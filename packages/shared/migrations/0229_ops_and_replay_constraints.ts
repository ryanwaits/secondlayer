import { type Kysely, sql } from "kysely";
import { onChainPlane, onControlPlane } from "../src/db/migration-role.ts";

interface CheckSpec {
	table: string;
	name: string;
	expression: string;
}

const CHAIN_CHECKS: CheckSpec[] = [
	{
		table: "observer_journal_cold_ranges",
		name: "observer_journal_cold_ranges_height_order_check",
		expression: "from_height <= to_height",
	},
	{
		table: "observer_journal_cold_ranges",
		name: "observer_journal_cold_ranges_sequence_order_check",
		expression: "min_sequence <= max_sequence",
	},
	{
		table: "observer_journal_cold_ranges",
		name: "observer_journal_cold_ranges_rows_nonnegative_check",
		expression: "rows >= 0",
	},
	{
		table: "events_total_baseline",
		name: "events_total_baseline_through_nonnegative_check",
		expression: "through IS NULL OR through >= 0",
	},
	{
		table: "events_total_baseline",
		name: "events_total_baseline_count_nonnegative_check",
		expression: "count IS NULL OR count >= 0",
	},
	{
		table: "events_total_baseline",
		name: "events_total_baseline_pair_check",
		expression: "(through IS NULL) = (count IS NULL)",
	},
];

const CONTROL_CHECKS: CheckSpec[] = [
	{
		table: "webhook_replays",
		name: "webhook_replays_block_range_check",
		expression: "from_block <= to_block",
	},
	{
		table: "webhook_replays",
		name: "webhook_replays_enqueued_nonnegative_check",
		expression: "enqueued_count >= 0",
	},
	{
		table: "webhook_replays",
		name: "webhook_replays_scanned_nonnegative_check",
		expression: "scanned_count >= 0",
	},
	{
		table: "webhook_replays",
		name: "webhook_replays_delivered_nonnegative_check",
		expression: "delivered IS NULL OR delivered >= 0",
	},
];

const COLD_NO_OVERLAP_CONSTRAINT = "observer_journal_cold_ranges_no_overlap";

const ACCOUNT_FKS: { table: string; name: string }[] = [
	{ table: "insights", name: "insights_account_id_fkey" },
	{ table: "insight_mutes", name: "insight_mutes_account_id_fkey" },
];

async function tableExists(db: Kysely<unknown>, table: string) {
	const { rows } = await sql<{ exists: boolean }>`
		SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS exists
	`.execute(db);
	return rows[0]?.exists === true;
}

async function constraintExists(
	db: Kysely<unknown>,
	table: string,
	name: string,
) {
	const { rows } = await sql<{ exists: boolean }>`
		SELECT EXISTS (
			SELECT 1
			FROM pg_constraint c
			JOIN pg_class t ON t.oid = c.conrelid
			JOIN pg_namespace n ON n.oid = t.relnamespace
			WHERE n.nspname = 'public'
				AND t.relname = ${table}
				AND c.conname = ${name}
		) AS exists
	`.execute(db);
	return rows[0]?.exists === true;
}

async function applyChecks(db: Kysely<unknown>, specs: CheckSpec[]) {
	for (const { table, name, expression } of specs) {
		if (!(await tableExists(db, table))) continue;
		await sql`
			ALTER TABLE ${sql.table(table)}
				DROP CONSTRAINT IF EXISTS ${sql.id(name)}
		`.execute(db);
		await sql`
			ALTER TABLE ${sql.table(table)}
				ADD CONSTRAINT ${sql.id(name)} CHECK (${sql.raw(expression)}) NOT VALID
		`.execute(db);
		await sql`
			ALTER TABLE ${sql.table(table)}
				VALIDATE CONSTRAINT ${sql.id(name)}
		`.execute(db);
	}
}

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);

	await onChainPlane(async () => {
		await applyChecks(db, CHAIN_CHECKS);

		if (await tableExists(db, "observer_journal_cold_ranges")) {
			await sql`CREATE EXTENSION IF NOT EXISTS btree_gist`.execute(db);
			if (
				!(await constraintExists(
					db,
					"observer_journal_cold_ranges",
					COLD_NO_OVERLAP_CONSTRAINT,
				))
			) {
				await sql`
					ALTER TABLE observer_journal_cold_ranges
						ADD CONSTRAINT ${sql.id(COLD_NO_OVERLAP_CONSTRAINT)}
						EXCLUDE USING gist (
							network WITH =,
							kind WITH =,
							int8range(from_height, to_height, '[]') WITH &&
						)
				`.execute(db);
			}
		}
	});

	await onControlPlane(async () => {
		await applyChecks(db, CONTROL_CHECKS);

		if (await tableExists(db, "accounts")) {
			for (const { table, name } of ACCOUNT_FKS) {
				if (!(await tableExists(db, table))) continue;
				await sql`
					DELETE FROM ${sql.table(table)}
					WHERE account_id IS NOT NULL
						AND NOT EXISTS (
							SELECT 1 FROM accounts a WHERE a.id = ${sql.table(table)}.account_id
						)
				`.execute(db);
				if (!(await constraintExists(db, table, name))) {
					await sql`
						ALTER TABLE ${sql.table(table)}
							ADD CONSTRAINT ${sql.id(name)}
							FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
							NOT VALID
					`.execute(db);
				}
				await sql`
					ALTER TABLE ${sql.table(table)}
						VALIDATE CONSTRAINT ${sql.id(name)}
				`.execute(db);
			}
		}
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);

	await onControlPlane(async () => {
		for (const { table, name } of ACCOUNT_FKS) {
			if (!(await tableExists(db, table))) continue;
			await sql`
				ALTER TABLE ${sql.table(table)}
					DROP CONSTRAINT IF EXISTS ${sql.id(name)}
			`.execute(db);
		}
		for (const { table, name } of CONTROL_CHECKS) {
			if (!(await tableExists(db, table))) continue;
			await sql`
				ALTER TABLE ${sql.table(table)}
					DROP CONSTRAINT IF EXISTS ${sql.id(name)}
			`.execute(db);
		}
	});

	await onChainPlane(async () => {
		if (await tableExists(db, "observer_journal_cold_ranges")) {
			await sql`
				ALTER TABLE observer_journal_cold_ranges
					DROP CONSTRAINT IF EXISTS ${sql.id(COLD_NO_OVERLAP_CONSTRAINT)}
			`.execute(db);
		}
		for (const { table, name } of CHAIN_CHECKS) {
			if (!(await tableExists(db, table))) continue;
			await sql`
				ALTER TABLE ${sql.table(table)}
					DROP CONSTRAINT IF EXISTS ${sql.id(name)}
			`.execute(db);
		}
	});
}
