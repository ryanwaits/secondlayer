import { rowsByKeyDaily } from "@secondlayer/platform/db/queries/usage-ledger";
import { getDb } from "@secondlayer/shared/db";
import {
	KEY_SCOPE_PRESETS,
	KEY_SCOPE_PRESET_NAMES,
	type KeyScopePreset,
	revokeApiKey,
} from "@secondlayer/shared/db/queries/api-keys";
import {
	AuthorizationError,
	RateLimitError,
	ValidationError,
} from "@secondlayer/shared/errors";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { trackProductEvent } from "../lib/product-events.ts";
import { claimGhostKey } from "./claim-ghost.ts";
import { getClientIp } from "./http.ts";
import { notExpiredWhere } from "./key-state.ts";
import { requireAuth } from "./middleware.ts";
import {
	DOCS_KEY_DAILY_LIMIT,
	assertCanMint,
	assertUnderKeyCeiling,
	lockAccountForKeyMint,
	mintApiKey,
	mintCaller,
	mintDocsKey,
	resolveMintProduct,
	rotateApiKey,
} from "./mint.ts";
import { getRateLimitStore } from "./rate-limit-store.ts";

const KEY_CAP_MAX_CENTS = 2_147_483_647;

export const CreateKeySchema = z.object({
	name: z.string().max(255).optional(),
	product: z.enum(["account"]).default("account"),
	scope: z
		.enum(KEY_SCOPE_PRESET_NAMES as [KeyScopePreset, ...KeyScopePreset[]])
		.default("admin"),
	monthlyCapCents: z
		.number()
		.int("monthlyCapCents must be a whole number of cents")
		.min(1, "monthlyCapCents must be at least 1")
		.max(KEY_CAP_MAX_CENTS)
		.nullable()
		.default(null),
	allowedSubgraph: z
		.string()
		.regex(
			/^[a-z0-9][a-z0-9_-]{0,53}$/,
			"allowedSubgraph must be a lowercase subgraph name",
		)
		.nullable()
		.optional()
		.default(null),
});

const KEY_CREATE_LIMIT = 20;
const KEY_CREATE_WINDOW_MS = 60 * 60 * 1000;

async function assertKeyCreateLimit(
	c: Context,
	accountId: string,
): Promise<void> {
	const limit = await getRateLimitStore().check(
		`key-create:${accountId}`,
		KEY_CREATE_LIMIT,
		KEY_CREATE_WINDOW_MS,
		{ failClosed: true },
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		throw new RateLimitError("Too many new keys. Try again later.");
	}
}

const app = new Hono();

app.post("/", requireAuth(), async (c) => {
	const body = await c.req.json().catch(() => ({}));
	const parsed = CreateKeySchema.parse(body);
	if (parsed.allowedSubgraph !== null && parsed.scope !== "read-only") {
		throw new ValidationError('allowedSubgraph requires scope "read-only"');
	}
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const ctx = c as any;
	const accountId = ctx.get("accountId");
	const caller = mintCaller(ctx);
	assertCanMint(caller);

	const db = getDb();
	await assertUnderKeyCeiling(db, accountId);
	await assertKeyCreateLimit(c, accountId);

	const product = resolveMintProduct(caller, parsed.product);
	const minted = await db.transaction().execute(async (trx) => {
		await lockAccountForKeyMint(trx, accountId);
		await assertUnderKeyCeiling(trx, accountId);
		return mintApiKey(trx, {
			accountId,
			name: parsed.name,
			product,
			ip: getClientIp(c),
			scopes: KEY_SCOPE_PRESETS[parsed.scope],
			monthlyCapCents: parsed.monthlyCapCents,
			allowedSubgraph: parsed.allowedSubgraph,
		});
	});
	trackProductEvent(
		{ distinctId: accountId },
		{ event: "api_key_created", properties: { product: minted.product } },
	);

	return c.json(minted, 201);
});

// Docs key: a read-only (Streams + Index), 24h key for code samples. Dashboard
// session only: an API key (any product) can never mint one, so a leaked key
// can't be turned into a fresh credential. The plaintext is in this response
// once and is never logged or stored (only the hash is).
app.post("/docs", requireAuth(), async (c) => {
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const ctx = c as any;
	c.header("Cache-Control", "no-store");
	if (!ctx.get("session")) {
		throw new AuthorizationError(
			"A docs key is minted from a signed-in session, not an API key.",
		);
	}
	const accountId = ctx.get("accountId") as string;
	const limit = await getRateLimitStore().check(
		`docs-key:${accountId}`,
		DOCS_KEY_DAILY_LIMIT,
		24 * 60 * 60 * 1000,
		{ failClosed: true },
	);
	if (!limit.allowed) {
		c.header("Retry-After", String(limit.retryAfter));
		throw new RateLimitError("Docs key limit reached for today");
	}
	const minted = await mintDocsKey(getDb(), {
		accountId,
		ip: getClientIp(c),
	});
	trackProductEvent(
		{ distinctId: accountId },
		{ event: "docs_key_minted", properties: { signed_in: true } },
	);
	return c.json(
		{ key: minted.key, prefix: minted.prefix, expiresAt: minted.expiresAt },
		201,
	);
});

const ClaimGhostSchema = z.object({
	ghostKey: z.string().startsWith("sk-sl_").max(128),
});

app.post("/claim", requireAuth(), async (c) => {
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const ctx = c as any;
	c.header("Cache-Control", "no-store");
	if (!ctx.get("session")) {
		throw new AuthorizationError(
			"Claiming a docs key needs a signed-in session, not an API key.",
		);
	}
	const accountId = ctx.get("accountId") as string;
	const { ghostKey } = ClaimGhostSchema.parse(
		await c.req.json().catch(() => ({})),
	);
	await assertKeyCreateLimit(c, accountId);
	const result = await claimGhostKey(getDb(), {
		accountId,
		ghostKey,
		ip: getClientIp(c),
	});
	if (!result.ok) return c.json({ error: result.error }, result.status);
	return c.json(result.claimed, 201);
});

// Rotate: revoke and re-mint in one transaction, keeping the name. Same
// authority as create. The rate limit runs first, so a refusal leaves the old
// key working, and the ceiling is skipped since the active count doesn't change.
app.post("/:id/rotate", requireAuth(), async (c) => {
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const ctx = c as any;
	c.header("Cache-Control", "no-store");
	const accountId = ctx.get("accountId") as string;
	assertCanMint(mintCaller(ctx));
	const { id } = c.req.param();
	if (!z.string().uuid().safeParse(id).success) {
		return c.json({ error: "Key not found" }, 404);
	}
	await assertKeyCreateLimit(c, accountId);
	const result = await rotateApiKey(getDb(), {
		accountId,
		id,
		ip: getClientIp(c),
	});
	if (!result.ok) return c.json({ error: result.error }, result.status);
	return c.json(result.minted, 201);
});

app.get("/", requireAuth(), async (c) => {
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const accountId = (c as any).get("accountId");
	const db = getDb();

	const [keys, daily] = await Promise.all([
		db
			.selectFrom("api_keys")
			.select([
				"id",
				"key_prefix",
				"name",
				"status",
				"product",
				"tier",
				"created_at",
				"last_used_at",
				"expires_at",
				"scopes",
				"monthly_cap_cents",
				"allowed_subgraph",
			])
			.where("account_id", "=", accountId)
			.where(notExpiredWhere())
			.orderBy("created_at", "desc")
			.execute(),
		rowsByKeyDaily(db, accountId),
	]);

	return c.json({
		keys: keys.map((k: (typeof keys)[number]) => {
			const rowsDaily = daily.get(k.id) ?? new Array<number>(30).fill(0);
			return {
				id: k.id,
				prefix: k.key_prefix,
				name: k.name,
				status: k.status,
				product: k.product,
				tier: k.tier,
				createdAt: k.created_at.toISOString(),
				lastUsedAt: k.last_used_at?.toISOString() ?? null,
				expiresAt: k.expires_at?.toISOString() ?? null,
				scopes: k.scopes,
				monthlyCapCents: k.monthly_cap_cents,
				allowedSubgraph: k.allowed_subgraph,
				rowsDaily,
				rows30d: rowsDaily.reduce((sum, n) => sum + n, 0),
			};
		}),
	});
});

app.delete("/:id", requireAuth(), async (c) => {
	const { id } = c.req.param();
	if (!z.string().uuid().safeParse(id).success) {
		return c.json({ error: "Key not found" }, 404);
	}
	// biome-ignore lint/suspicious/noExplicitAny: interop boundary or dynamic-shape value where typing adds friction without runtime safety
	const accountId = (c as any).get("accountId");
	const db = getDb();

	const target = await db
		.selectFrom("api_keys")
		.selectAll()
		.where("id", "=", id)
		.executeTakeFirst();

	if (!target) {
		return c.json({ error: "Key not found" }, 404);
	}

	if (target.account_id !== accountId) {
		return c.json(
			{ error: "Cannot revoke keys from a different account" },
			403,
		);
	}

	// Tenant, sentinel and docs keys are first-party/managed: a customer DELETE
	// must not revoke them (same rule as rotate).
	if (target.product !== "account") {
		return c.json({ error: "Only account keys can be revoked." }, 409);
	}

	// Already-revoked stays a no-op success: `revoked_at` keeps its first value.
	await revokeApiKey(db, id);

	return c.json({ revoked: true, id });
});

export default app;
