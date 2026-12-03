import { lifetimeQuantity } from "@secondlayer/platform/db/queries/usage-ledger";
import type { getDb } from "@secondlayer/shared/db";
import {
	KEY_SCOPE_PRESETS,
	revokeApiKey,
} from "@secondlayer/shared/db/queries/api-keys";
import { hashToken } from "./keys.ts";
import {
	type MintedKey,
	assertUnderKeyCeiling,
	lockAccountForKeyMint,
	mintApiKey,
} from "./mint.ts";

export const CLAIMED_KEY_NAME = "Claimed docs key";

export type ClaimedKey = MintedKey & {
	name: string;
	claimedFrom: { prefix: string; rowsRead: number };
};

export type ClaimGhostResult =
	| { ok: true; claimed: ClaimedKey }
	| { ok: false; status: 403 | 404 | 409; error: string };

export async function claimGhostKey(
	db: ReturnType<typeof getDb>,
	input: { accountId: string; ghostKey: string; ip: string },
): Promise<ClaimGhostResult> {
	return db.transaction().execute(async (trx) => {
		const ghostKey = await trx
			.selectFrom("api_keys")
			.innerJoin("accounts", "accounts.id", "api_keys.account_id")
			.select([
				"api_keys.id",
				"api_keys.account_id",
				"api_keys.key_prefix",
				"api_keys.product",
				"api_keys.status",
				"accounts.ghost",
			])
			.where("api_keys.key_hash", "=", hashToken(input.ghostKey))
			.forUpdate("api_keys")
			.executeTakeFirst();
		if (!ghostKey) return { ok: false, status: 404, error: "Unknown docs key" };
		if (ghostKey.product !== "docs" || !ghostKey.ghost) {
			return {
				ok: false,
				status: 403,
				error: "Only a docs key made while signed out can be claimed.",
			};
		}
		if (ghostKey.status !== "active") {
			return {
				ok: false,
				status: 409,
				error: "This docs key was already claimed or revoked.",
			};
		}
		await lockAccountForKeyMint(trx, input.accountId);
		await assertUnderKeyCeiling(trx, input.accountId);
		if ((await revokeApiKey(trx, ghostKey.id)) === null) {
			return {
				ok: false,
				status: 409,
				error: "This docs key was already claimed or revoked.",
			};
		}
		const rowsRead = await lifetimeQuantity(
			trx,
			ghostKey.account_id,
			"rows.delivered",
		);
		const minted = await mintApiKey(trx, {
			accountId: input.accountId,
			name: CLAIMED_KEY_NAME,
			product: "account",
			ip: input.ip,
			scopes: KEY_SCOPE_PRESETS["read-only"],
		});
		return {
			ok: true,
			claimed: {
				...minted,
				name: CLAIMED_KEY_NAME,
				claimedFrom: { prefix: ghostKey.key_prefix, rowsRead },
			},
		};
	});
}
