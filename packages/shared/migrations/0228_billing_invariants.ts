import { type Kysely, sql } from "kysely";
import { onControlPlane } from "../src/db/migration-role.ts";

interface CheckSpec {
	table: string;
	name: string;
	expression: string;
}

const CHECKS: CheckSpec[] = [
	{
		table: "usage_ledger",
		name: "usage_ledger_debited_matches_amount_check",
		expression: "debited = (debited_usd_micros = usd_micros)",
	},
	{
		table: "usage_monthly_totals",
		name: "usage_monthly_totals_quantity_nonnegative_check",
		expression: "quantity >= 0",
	},
	{
		table: "usage_monthly_totals",
		name: "usage_monthly_totals_month_format_check",
		expression: "month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'",
	},
	{
		table: "account_credits",
		name: "account_credits_spent_month_usd_micros_nonnegative_check",
		expression: "spent_month_usd_micros >= 0",
	},
	{
		table: "account_credits",
		name: "account_credits_refill_pair_check",
		expression: "(refill_below_usd_micros IS NULL) = (refill_pack_usd IS NULL)",
	},
	{
		table: "account_spend_caps",
		name: "account_spend_caps_alert_threshold_pct_check",
		expression: "alert_threshold_pct BETWEEN 1 AND 100",
	},
	{
		table: "account_spend_caps",
		name: "account_spend_caps_compute_cap_nonnegative_check",
		expression: "compute_cap_cents IS NULL OR compute_cap_cents >= 0",
	},
	{
		table: "account_spend_caps",
		name: "account_spend_caps_storage_cap_nonnegative_check",
		expression: "storage_cap_cents IS NULL OR storage_cap_cents >= 0",
	},
];

const EXISTING_LEDGER_CHECKS = [
	"usage_ledger_unit_check",
	"usage_ledger_quantity_nonnegative_check",
	"usage_ledger_usd_micros_sign_check",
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

export async function up(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		if (await tableExists(db, "account_credits")) {
			await sql`
				ALTER TABLE account_credits
					ADD COLUMN IF NOT EXISTS refill_pending_intent_id text
			`.execute(db);
		}

		if (await tableExists(db, "usage_ledger")) {
			await sql`
				UPDATE usage_ledger
				SET debited = true
				WHERE usd_micros = 0 AND debited_usd_micros = 0 AND debited = false
			`.execute(db);
		}

		for (const { table, name, expression } of CHECKS) {
			if (!(await tableExists(db, table))) continue;
			await sql`ALTER TABLE ${sql.table(table)} DROP CONSTRAINT IF EXISTS ${sql.id(name)}`.execute(
				db,
			);
			await sql`
				ALTER TABLE ${sql.table(table)}
					ADD CONSTRAINT ${sql.id(name)} CHECK (${sql.raw(expression)}) NOT VALID
			`.execute(db);
			await sql`ALTER TABLE ${sql.table(table)} VALIDATE CONSTRAINT ${sql.id(name)}`.execute(
				db,
			);
		}

		if (await tableExists(db, "usage_ledger")) {
			for (const name of EXISTING_LEDGER_CHECKS) {
				if (!(await constraintExists(db, "usage_ledger", name))) continue;
				await sql`ALTER TABLE usage_ledger VALIDATE CONSTRAINT ${sql.id(name)}`.execute(
					db,
				);
			}
		}
	});
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await sql`SET lock_timeout = '30s'`.execute(db);
	await onControlPlane(async () => {
		for (const { table, name } of CHECKS) {
			if (!(await tableExists(db, table))) continue;
			await sql`ALTER TABLE ${sql.table(table)} DROP CONSTRAINT IF EXISTS ${sql.id(name)}`.execute(
				db,
			);
		}
		if (await tableExists(db, "account_credits")) {
			await sql`
				ALTER TABLE account_credits
					DROP COLUMN IF EXISTS refill_pending_intent_id
			`.execute(db);
		}
	});
}
