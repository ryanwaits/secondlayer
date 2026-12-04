import { timingSafeEqual } from "node:crypto";
import type {
	Account,
	Database,
	SentinelLinkRequest,
} from "@secondlayer/shared/db";
import { type Kysely, sql } from "kysely";

export async function isInternalAccount(
	db: Kysely<Database>,
	accountId: string,
): Promise<boolean> {
	const row = await db
		.selectFrom("accounts")
		.select("internal")
		.where("id", "=", accountId)
		.executeTakeFirst();
	return row?.internal === true;
}

export function normalizeEmail(email: string): string {
	return email.trim().toLowerCase();
}

/**
 * Find-or-create the account for an email, case-insensitively. `created` is
 * true only for the call that inserted the row (a concurrent loser sees
 * `created: false`), so it is safe to key first-time actions off it.
 */
export async function findOrCreateAccountByEmail(
	db: Kysely<Database>,
	email: string,
): Promise<{ account: Account; created: boolean }> {
	const normalized = normalizeEmail(email);
	const existing = await db
		.selectFrom("accounts")
		.selectAll()
		.where(sql<boolean>`lower(email) = ${normalized}`)
		.executeTakeFirst();
	if (existing) return { account: existing, created: false };
	const inserted = await db
		.insertInto("accounts")
		.values({ email: normalized })
		.onConflict((oc) => oc.doNothing())
		.returningAll()
		.executeTakeFirst();
	if (inserted) return { account: inserted, created: true };
	const raced = await db
		.selectFrom("accounts")
		.selectAll()
		.where(sql<boolean>`lower(email) = ${normalized}`)
		.executeTakeFirstOrThrow();
	return { account: raced, created: false };
}

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function linkSentinelAccount(
	db: Kysely<Database>,
	accountId: string,
	via: "created" | "consent",
): Promise<void> {
	await db
		.insertInto("sentinel_accounts")
		.values({ account_id: accountId, via })
		.onConflict((oc) => oc.column("account_id").doNothing())
		.execute();
}

export async function isSentinelLinked(
	db: Kysely<Database>,
	accountId: string,
): Promise<boolean> {
	const row = await db
		.selectFrom("sentinel_accounts")
		.select("account_id")
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return row !== undefined;
}

export async function sentinelLinkedAt(
	db: Kysely<Database>,
	accountId: string,
): Promise<Date | null> {
	const row = await db
		.selectFrom("sentinel_accounts")
		.select("linked_at")
		.where("account_id", "=", accountId)
		.executeTakeFirst();
	return row?.linked_at ?? null;
}

export type SentinelLinkRequestState =
	| "pending"
	| "confirmed"
	| "declined"
	| "expired";

export function sentinelLinkRequestState(
	row: Pick<SentinelLinkRequest, "confirmed_at" | "declined_at" | "expires_at">,
	now: Date,
): SentinelLinkRequestState {
	if (row.confirmed_at) return "confirmed";
	if (row.declined_at) return "declined";
	if (row.expires_at.getTime() <= now.getTime()) return "expired";
	return "pending";
}

export async function createSentinelLinkRequest(
	db: Kysely<Database>,
	input: {
		accountId: string;
		tokenHash: string;
		requesterIp: string | null;
		ttlMs: number;
	},
): Promise<SentinelLinkRequest> {
	return db.transaction().execute(async (trx) => {
		const now = new Date();
		await trx
			.updateTable("sentinel_link_requests")
			.set({ expires_at: now })
			.where("account_id", "=", input.accountId)
			.where("confirmed_at", "is", null)
			.where("declined_at", "is", null)
			.where("expires_at", ">", now)
			.execute();
		return trx
			.insertInto("sentinel_link_requests")
			.values({
				account_id: input.accountId,
				token_hash: input.tokenHash,
				requester_ip: input.requesterIp,
				expires_at: new Date(now.getTime() + input.ttlMs),
			})
			.returningAll()
			.executeTakeFirstOrThrow();
	});
}

export async function countSentinelLinkRequestsSince(
	db: Kysely<Database>,
	accountId: string,
	since: Date,
): Promise<number> {
	const row = await db
		.selectFrom("sentinel_link_requests")
		.select((eb) => eb.fn.countAll<string>().as("n"))
		.where("account_id", "=", accountId)
		.where("created_at", ">=", since)
		.executeTakeFirstOrThrow();
	return Number(row.n);
}

export async function openSentinelLinkRequest(
	db: Kysely<Database>,
	accountId: string,
	now: Date,
): Promise<SentinelLinkRequest | null> {
	return (
		(await db
			.selectFrom("sentinel_link_requests")
			.selectAll()
			.where("account_id", "=", accountId)
			.where("confirmed_at", "is", null)
			.where("declined_at", "is", null)
			.where("expires_at", ">", now)
			.orderBy("created_at", "desc")
			.executeTakeFirst()) ?? null
	);
}

export async function findSentinelLinkRequestByHash(
	db: Kysely<Database>,
	tokenHash: string,
): Promise<SentinelLinkRequest | null> {
	return (
		(await db
			.selectFrom("sentinel_link_requests")
			.selectAll()
			.where("token_hash", "=", tokenHash)
			.executeTakeFirst()) ?? null
	);
}

export async function claimSentinelLinkRequest(
	trx: Kysely<Database>,
	tokenHash: string,
	decision: "allow" | "decline",
	now: Date,
): Promise<string | null> {
	const row = await trx
		.updateTable("sentinel_link_requests")
		.set(decision === "allow" ? { confirmed_at: now } : { declined_at: now })
		.where("token_hash", "=", tokenHash)
		.where("confirmed_at", "is", null)
		.where("declined_at", "is", null)
		.where("expires_at", ">", now)
		.returning("account_id")
		.executeTakeFirst();
	return row?.account_id ?? null;
}

export async function sentinelLinkedIds(
	db: Kysely<Database>,
	accountIds: string[],
): Promise<Set<string>> {
	const valid = accountIds.filter((id) => UUID_RE.test(id));
	if (valid.length === 0) return new Set();
	const rows = await db
		.selectFrom("sentinel_accounts")
		.select("account_id")
		.where("account_id", "in", valid)
		.execute();
	return new Set(rows.map((r) => r.account_id));
}

export async function getAccountById(
	db: Kysely<Database>,
	id: string,
): Promise<Account | null> {
	return (
		(await db
			.selectFrom("accounts")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirst()) ?? null
	);
}

export async function updateAccountProfile(
	db: Kysely<Database>,
	id: string,
	data: {
		display_name?: string;
		bio?: string;
		notify_reindex_complete?: boolean;
	},
): Promise<Account> {
	const set: Record<string, unknown> = {};
	if (data.display_name !== undefined) set.display_name = data.display_name;
	if (data.bio !== undefined) set.bio = data.bio;
	if (data.notify_reindex_complete !== undefined)
		set.notify_reindex_complete = data.notify_reindex_complete;

	return db
		.updateTable("accounts")
		.set(set)
		.where("id", "=", id)
		.returningAll()
		.executeTakeFirstOrThrow();
}

/**
 * Persist the Stripe customer id, but only over the value the caller saw
 * (`null` on first use, the stale id when healing). Returns the id the
 * account ends up with: the caller's when it won, the concurrent winner's
 * when it lost the race.
 */
export async function setStripeCustomerId(
	db: Kysely<Database>,
	accountId: string,
	stripeCustomerId: string,
	replacing: string | null,
): Promise<string> {
	const won = await db
		.updateTable("accounts")
		.set({ stripe_customer_id: stripeCustomerId })
		.where("id", "=", accountId)
		.where(
			replacing === null
				? sql<boolean>`stripe_customer_id IS NULL`
				: sql<boolean>`stripe_customer_id = ${replacing}`,
		)
		.returning("stripe_customer_id")
		.executeTakeFirst();
	if (won?.stripe_customer_id) return won.stripe_customer_id;
	const current = await db
		.selectFrom("accounts")
		.select("stripe_customer_id")
		.where("id", "=", accountId)
		.executeTakeFirstOrThrow();
	return current.stripe_customer_id ?? stripeCustomerId;
}

export async function getAccountByStripeCustomerId(
	db: Kysely<Database>,
	stripeCustomerId: string,
): Promise<{ id: string } | null> {
	const row = await db
		.selectFrom("accounts")
		.select("id")
		.where("stripe_customer_id", "=", stripeCustomerId)
		.executeTakeFirst();
	return row ?? null;
}

export async function createMagicLink(
	db: Kysely<Database>,
	email: string,
	token: string,
	code: string,
	expiresInMs: number = 15 * 60 * 1000,
): Promise<void> {
	const normalized = normalizeEmail(email);
	const issue = async (trx: Kysely<Database>) => {
		// A new code voids every older unused one for this address, so only the
		// latest email in the inbox can sign in.
		await trx
			.updateTable("magic_links")
			.set({ used_at: new Date() })
			.where("email", "=", normalized)
			.where("used_at", "is", null)
			.execute();
		await trx
			.insertInto("magic_links")
			.values({
				email: normalized,
				token,
				code,
				expires_at: new Date(Date.now() + expiresInMs),
			})
			.execute();
	};
	if (db.isTransaction) await issue(db);
	else await db.transaction().execute(issue);
}

export async function verifyMagicLink(
	db: Kysely<Database>,
	token: string,
): Promise<string | null> {
	const result = await db
		.updateTable("magic_links")
		.set({ used_at: new Date() })
		.where("token", "=", token)
		.where("used_at", "is", null)
		.where("expires_at", ">", new Date())
		.where("failed_attempts", "<", 3)
		.returning("email")
		.executeTakeFirst();

	if (result?.email) return result.email;

	await db
		.updateTable("magic_links")
		.set({ failed_attempts: sql`failed_attempts + 1` })
		.where("token", "=", token)
		.where("used_at", "is", null)
		.where("expires_at", ">", new Date())
		.execute();

	return null;
}

export const MAGIC_CODE_MAX_ATTEMPTS = 3;

/**
 * Verify by 6-digit code + email.
 *
 * Every attempt spends one try on every live code for the address, in ONE
 * statement that only touches rows still under the limit. The row lock makes
 * parallel guesses take turns: past `MAGIC_CODE_MAX_ATTEMPTS` the statement
 * returns nothing, so the code is never compared and a locked code can't be
 * opened even by its right value. Only after a try was granted is the code
 * compared, and a match is claimed (`used_at`) so it signs in once.
 */
export async function verifyMagicLinkByCode(
	db: Kysely<Database>,
	rawEmail: string,
	code: string,
): Promise<string | null> {
	const email = normalizeEmail(rawEmail);
	const granted = await db
		.updateTable("magic_links")
		.set({ failed_attempts: sql`failed_attempts + 1` })
		.where("email", "=", email)
		.where("used_at", "is", null)
		.where("expires_at", ">", new Date())
		.where("failed_attempts", "<", MAGIC_CODE_MAX_ATTEMPTS)
		.returning(["id", "code"])
		.execute();

	const match = granted.find((row) => sameCode(row.code, code));
	if (!match) return null;

	const claimed = await db
		.updateTable("magic_links")
		.set({ used_at: new Date() })
		.where("id", "=", match.id)
		.where("used_at", "is", null)
		.returning("email")
		.executeTakeFirst();
	return claimed?.email ?? null;
}

function sameCode(stored: string | null, given: string): boolean {
	if (stored === null) return false;
	const a = Buffer.from(stored);
	const b = Buffer.from(given);
	return a.length === b.length && timingSafeEqual(a, b);
}
