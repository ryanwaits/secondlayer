import {
	type Expression,
	type ExpressionBuilder,
	type Kysely,
	type SqlBool,
	sql,
} from "kysely";
import { type Machine, casTransition, defineMachine } from "../transition.ts";
import type { ApiKeyScope, ApiKeyStatus, Database } from "../types.ts";

/** Stored states of `api_keys.status`, mirrored by `api_keys_status_check`. */
export const KEY_STATES = [
	"active",
	"revoked",
] as const satisfies readonly ApiKeyStatus[];

/** What a key is right now: `expired` is derived from `expires_at`, never stored. */
export type KeyLiveness = "live" | "revoked" | "expired";

type KeyRow = { status: ApiKeyStatus; expires_at?: Date | null };

/** The one definition of "this key may authenticate". Every reader goes
 *  through here (or `liveKeyWhere`, its SQL twin); no inline copies. */
export function keyLiveness(row: KeyRow, now: Date = new Date()): KeyLiveness {
	if (row.status !== "active") return "revoked";
	if (row.expires_at && row.expires_at.getTime() <= now.getTime()) {
		return "expired";
	}
	return "live";
}

export function isKeyLive(row: KeyRow, now: Date = new Date()): boolean {
	return keyLiveness(row, now) === "live";
}

/** Not past `expires_at`, whatever the status (a key list hides expired keys
 *  but still shows revoked ones). Without `now` the database clock decides. */
export function notExpiredWhere(now?: Date) {
	return (
		// biome-ignore lint/suspicious/noExplicitAny: used against api_keys from any query shape
		eb: ExpressionBuilder<any, any>,
	): Expression<SqlBool> => {
		const at = now ?? sql<Date>`now()`;
		return eb.or([eb("expires_at", "is", null), eb("expires_at", ">", at)]);
	};
}

/** SQL twin of `isKeyLive` for `api_keys`, as a `.where(...)` callback:
 *  active and not expired. */
export function liveKeyWhere(now?: Date) {
	return (
		// biome-ignore lint/suspicious/noExplicitAny: used against api_keys from any query shape
		eb: ExpressionBuilder<any, any>,
	): Expression<SqlBool> =>
		eb.and([eb("status", "=", "active"), notExpiredWhere(now)(eb)]);
}

/** Keys only ever move active -> revoked; revoked is final. */
export const apiKeyMachine: Machine<ApiKeyStatus> = defineMachine({
	states: KEY_STATES,
	transitions: { active: ["revoked"] },
});

/** Revoke one key if it is still active. `null` = already revoked or gone (a lost race). */
export function revokeApiKey(
	// biome-ignore lint/suspicious/noExplicitAny: accepts Kysely<Database> and Transaction<Database>
	db: Kysely<any>,
	id: string,
	now: Date = new Date(),
): Promise<{ id: string } | null> {
	return casTransition<ApiKeyStatus, { id: string }>(db, {
		table: "api_keys",
		id,
		from: ["active"],
		to: "revoked",
		set: { revoked_at: now },
		stampUpdatedAt: false,
		returning: ["id"],
	});
}

/** What a key may do, as the three shapes `api_keys_scopes_check` allows. */
export const KEY_SCOPE_PRESETS = {
	"read-only": ["read"],
	builder: ["read", "write"],
	admin: ["read", "write", "keys"],
} as const satisfies Record<string, readonly ApiKeyScope[]>;

export type KeyScopePreset = keyof typeof KEY_SCOPE_PRESETS;

export const KEY_SCOPE_PRESET_NAMES = Object.keys(
	KEY_SCOPE_PRESETS,
) as KeyScopePreset[];

export function keyScopePreset(scopes: readonly string[]): KeyScopePreset {
	if (scopes.includes("keys")) return "admin";
	if (scopes.includes("write")) return "builder";
	return "read-only";
}

export function hasKeyScope(
	scopes: readonly string[] | null | undefined,
	scope: ApiKeyScope,
): boolean {
	return (scopes ?? KEY_SCOPE_PRESETS.admin).includes(scope);
}

/** Usage charged to one key so far this UTC month (`usage_ledger.api_key_id`). */
export async function keyMonthSpendUsdMicros(
	db: Kysely<Database>,
	accountId: string,
	apiKeyId: string,
	now: Date = new Date(),
): Promise<bigint> {
	const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
	const row = await db
		.selectFrom("usage_ledger")
		.select((eb) => eb.fn.sum<string>("usd_micros").as("total"))
		.where("account_id", "=", accountId)
		.where("api_key_id", "=", apiKeyId)
		.where("occurred_at", ">=", start)
		.executeTakeFirst();
	return BigInt(row?.total ?? 0);
}

export function keyCapReached(
	spentUsdMicros: bigint,
	monthlyCapCents: number,
): boolean {
	return spentUsdMicros >= BigInt(monthlyCapCents) * 10_000n;
}
