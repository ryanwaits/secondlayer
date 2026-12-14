/**
 * Because the gateway's cache is positive for 60s, a session revoked (e.g.
 * the user logs out) right after a successful introspect can keep working
 * against the gateway for up to that long. Same tradeoff the `sk-sl_*` path
 * already accepts for a revoked key; no invalidation hook exists for either.
 *
 * Key lookup mirrors `requireAuth()`'s `sk-sl_*` branch
 * (`../auth/middleware.ts`): same hash, same `api_keys` table, same
 * revoked/ghost checks. Session lookup shares `lookupSession()`
 * (`../auth/session.ts`) with `requireAuth()`'s `ss-sl_*` branch: same hash,
 * same `sessions` table, same revoked/expired checks — introspection can
 * never say a credential is good when `/api/*` would refuse it.
 */

import {
	effectiveAccountPlan,
	effectiveAccountTier,
} from "@secondlayer/platform/billing/account-tiers";
import { getCreditsStatus } from "@secondlayer/platform/db/queries/account-credits";
import {
	OAUTH_ACCESS_PREFIX,
	resolveOauthAccessToken,
} from "@secondlayer/platform/db/queries/oauth";
import { type ApiKeyScope, getDb } from "@secondlayer/shared/db";
import {
	KEY_SCOPE_PRESETS,
	keyCapReached,
	keyMonthSpendUsdMicros,
} from "@secondlayer/shared/db/queries/api-keys";
import {
	AuthenticationError,
	ValidationError,
} from "@secondlayer/shared/errors";
import { Hono } from "hono";
import { liveKeyWhere } from "../auth/key-state.ts";
import { hashToken } from "../auth/keys.ts";
import { verifyMcpProof } from "../auth/mcp-proof.ts";
import { lookupSession } from "../auth/session.ts";
import { InvalidJSONError } from "../middleware/error.ts";
import { bearerToken, workloadHostKeyMatches } from "./internal-meters.ts";

const app = new Hono();

app.post("/", async (c) => {
	const hostKey = bearerToken(c.req.header("authorization"));
	if (!hostKey || !workloadHostKeyMatches(hostKey)) {
		throw new AuthenticationError("Missing or invalid Authorization header", {
			hint: "Send the workload host key as `Authorization: Bearer $WORKLOAD_HOST_KEY`.",
			env_var: "WORKLOAD_HOST_KEY",
		});
	}

	const body = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});
	const fields =
		typeof body === "object" && body !== null
			? (body as Record<string, unknown>)
			: {};
	const presented = fields.key;
	if (
		typeof presented !== "string" ||
		!(
			presented.startsWith("sk-sl_") ||
			presented.startsWith("ss-sl_") ||
			presented.startsWith(OAUTH_ACCESS_PREFIX)
		)
	) {
		throw new ValidationError(
			'body must be { key: "sk-sl_..." or "ss-sl_..." } or { key: "oat-sl_...", mcp_proof: "..." }',
		);
	}

	const db = getDb();
	let accountId: string;
	let apiKeyId: string | null = null;
	let meterReads: boolean;
	let scopes: readonly ApiKeyScope[] = KEY_SCOPE_PRESETS.admin;
	let keyCapCents: number | null = null;
	let allowedSubgraph: string | null = null;
	let readOnly = false;

	if (presented.startsWith(OAUTH_ACCESS_PREFIX)) {
		if (!verifyMcpProof(presented, fields.mcp_proof)) {
			return c.json({ error: "invalid_key" }, 401);
		}
		const grant = await resolveOauthAccessToken(db, presented);
		if (!grant) {
			return c.json({ error: "invalid_key" }, 401);
		}
		accountId = grant.accountId;
		meterReads = true;
		scopes = KEY_SCOPE_PRESETS["read-only"];
		readOnly = true;
	} else if (presented.startsWith("ss-sl_")) {
		const lookup = await lookupSession(db, hashToken(presented));
		if (lookup.status !== "ok") {
			return c.json({ error: "invalid_key" }, 401);
		}
		accountId = lookup.session.account_id;
		meterReads = lookup.session.kind === "cli";
	} else {
		const keyRecord = await db
			.selectFrom("api_keys")
			.select([
				"id",
				"account_id",
				"product",
				"scopes",
				"monthly_cap_cents",
				"allowed_subgraph",
			])
			.where("key_hash", "=", hashToken(presented))
			.where("product", "in", ["account", "docs"])
			.where(liveKeyWhere())
			.executeTakeFirst();

		if (!keyRecord) {
			return c.json({ error: "invalid_key" }, 401);
		}
		// A real key on the wrong surface: refused like `requireAuth()`, and said
		// apart from a bad key so the gateway can tell the caller what to use.
		if (keyRecord.product === "docs") {
			return c.json({ error: "docs_key" }, 403);
		}
		accountId = keyRecord.account_id;
		apiKeyId = keyRecord.id;
		meterReads = true;
		scopes = keyRecord.scopes;
		keyCapCents = keyRecord.monthly_cap_cents;
		allowedSubgraph = keyRecord.allowed_subgraph ?? null;
		if (verifyMcpProof(presented, fields.mcp_proof)) {
			readOnly = true;
		}
	}

	// No anonymous path: an unclaimed ghost account never gets a tenant
	// stack, same as the ghost write-guard in requireAuth().
	const owner = await db
		.selectFrom("accounts")
		.select(["ghost", "account_tier", "plan", "internal"])
		.where("id", "=", accountId)
		.executeTakeFirst();
	if (owner?.ghost) {
		return c.json({ error: "invalid_key" }, 401);
	}

	const plan = owner ? effectiveAccountPlan(owner) : "build";
	const status = await getCreditsStatus(db, accountId);
	const keyCapped =
		apiKeyId !== null &&
		keyCapCents !== null &&
		keyCapReached(
			await keyMonthSpendUsdMicros(db, accountId, apiKeyId),
			keyCapCents,
		);
	return c.json({
		account_id: accountId,
		credits_ok: status.ok && !keyCapped,
		api_key_id: apiKeyId,
		meter_reads: meterReads,
		credits_stop_reason: !status.ok
			? status.reason
			: keyCapped
				? "key_cap"
				: null,
		scopes,
		allowed_subgraph: allowedSubgraph,
		read_only: readOnly,
		account_tier: owner
			? effectiveAccountTier({ account_tier: owner.account_tier, plan })
			: "standard",
		plan,
	});
});

export default app;
