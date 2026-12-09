import type {
	AccountBalanceAlerts,
	Database,
	InsertAccountBalanceAlerts,
	UpdateAccountBalanceAlerts,
} from "@secondlayer/shared/db";
import type { Kysely } from "kysely";

export async function getBalanceAlerts(
	db: Kysely<Database>,
	accountId: string,
): Promise<AccountBalanceAlerts | null> {
	const row = await db
		.selectFrom("account_balance_alerts")
		.selectAll()
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return row ?? null;
}

export async function upsertBalanceAlerts(
	db: Kysely<Database>,
	accountId: string,
	patch: Omit<UpdateAccountBalanceAlerts, "account_id">,
): Promise<AccountBalanceAlerts> {
	const insert: InsertAccountBalanceAlerts = {
		account_id: accountId,
		notify_7d: patch.notify_7d ?? true,
		notify_2d: patch.notify_2d ?? true,
		sent_7d_at: patch.sent_7d_at ?? null,
		sent_2d_at: patch.sent_2d_at ?? null,
		sent_stopped_at: patch.sent_stopped_at ?? null,
		sent_spike_at: patch.sent_spike_at ?? null,
	};
	return db
		.insertInto("account_balance_alerts")
		.values(insert)
		.onConflict((oc) => oc.column("account_id").doUpdateSet(patch))
		.returningAll()
		.executeTakeFirstOrThrow();
}

export async function clearSentBalanceAlerts(
	db: Kysely<Database>,
	accountId: string,
): Promise<void> {
	await upsertBalanceAlerts(db, accountId, {
		sent_7d_at: null,
		sent_2d_at: null,
		sent_stopped_at: null,
	});
}

export type BalanceAlertMark =
	| "sent_7d_at"
	| "sent_2d_at"
	| "sent_stopped_at"
	| "sent_spike_at";

/**
 * Claim a balance alert before sending it: stamp `mark` only if it is unset
 * (creating the row if the account has none). Of two runners, one gets
 * `true`.
 */
export async function claimBalanceAlert(
	db: Kysely<Database>,
	accountId: string,
	mark: BalanceAlertMark,
	now: Date,
): Promise<boolean> {
	const row = await db
		.insertInto("account_balance_alerts")
		.values({ account_id: accountId, [mark]: now })
		.onConflict((oc) =>
			oc
				.column("account_id")
				.doUpdateSet({ [mark]: now })
				.where(`account_balance_alerts.${mark}`, "is", null),
		)
		.returning("account_id")
		.executeTakeFirst();
	return row !== undefined;
}

export async function releaseBalanceAlert(
	db: Kysely<Database>,
	accountId: string,
	mark: BalanceAlertMark,
	claimedAt: Date,
): Promise<void> {
	await db
		.updateTable("account_balance_alerts")
		.set({ [mark]: null })
		.where("account_id", "=", accountId)
		.where(mark, "=", claimedAt)
		.execute();
}
