/**
 * Guard: `SENTINEL_SERVICE_KEY` ONLY (constant-time, unset key authenticates
 * nobody). `WORKLOAD_HOST_KEY` does not open these routes. When
 * `SENTINEL_ALLOWED_IPS` is set, the caller's IP (via `getClientIp`) must be
 * listed or the route answers 403 `ip_not_allowed` before the key is checked.
 * Every route past resolve and link-requests also requires the account to be
 * in `sentinel_accounts` (created by Sentinel, or linked after the owner
 * clicked Allow on secondlayer.tools), else 403 `account_not_linked`: a leaked
 * key can't touch an arbitrary account. Linking an existing account goes
 * through `/accounts/link-requests`, which emails the owner a one-time consent
 * link; the legacy `/accounts/link` remains for the release window.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import {
	countSentinelLinkRequestsSince,
	createSentinelLinkRequest,
	findOrCreateAccountByEmail,
	getAccountById,
	isSentinelLinked,
	linkSentinelAccount,
	openSentinelLinkRequest,
	sentinelLinkedAt,
} from "@secondlayer/platform/db/queries/accounts";
import { getDb } from "@secondlayer/shared/db";
import { revokeApiKey } from "@secondlayer/shared/db/queries/api-keys";
import {
	AuthenticationError,
	ForbiddenError,
	NotFoundError,
	RateLimitError,
	ValidationError,
} from "@secondlayer/shared/errors";
import { Hono } from "hono";
import { sendSentinelConsentEmail } from "../auth/email.ts";
import { getClientIp } from "../auth/http.ts";
import { liveKeyWhere } from "../auth/key-state.ts";
import { assertUnderKeyCeiling, mintApiKey } from "../auth/mint.ts";
import { lookupSession } from "../auth/session.ts";
import { trackProductEvent } from "../lib/product-events.ts";
import { InvalidJSONError } from "../middleware/error.ts";
import { bearerToken } from "./internal-meters.ts";

/** Constant-time compare against `SENTINEL_SERVICE_KEY`. An unset key
 *  authenticates nobody. It also never matches when the configured value
 *  equals `WORKLOAD_HOST_KEY`, so the workload host key can't stand in for the
 *  Sentinel key on `/internal/sentinel/*`. */
export function sentinelServiceKeyMatches(
	provided: string,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const expected = env.SENTINEL_SERVICE_KEY?.trim();
	if (!expected || provided.length === 0) return false;
	if (expected === env.WORKLOAD_HOST_KEY?.trim()) return false;
	const a = Buffer.from(provided);
	const b = Buffer.from(expected);
	if (a.length !== b.length) return false;
	return timingSafeEqual(a, b);
}

export function sentinelIpAllowed(
	ip: string,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	const allowed = (env.SENTINEL_ALLOWED_IPS ?? "")
		.split(",")
		.map((entry) => entry.trim())
		.filter(Boolean);
	return allowed.length === 0 || allowed.includes(ip);
}

const LINK_REQUEST_TTL_MS = 60 * 60 * 1000;
const LINK_REQUEST_WINDOW_MS = 60 * 60 * 1000;
const LINK_REQUEST_MAX_PER_WINDOW = 3;
const REQUESTER_IP_MAX = 45;

export function hashConsentToken(token: string): string {
	return createHash("sha256").update(token).digest("hex");
}

function parseRequesterIp(body: Record<string, unknown>): string | null {
	const v = body.requesterIp;
	if (v === undefined || v === null) return null;
	if (typeof v !== "string" || v.length > REQUESTER_IP_MAX || isIP(v) === 0) {
		throw new ValidationError("requesterIp must be an IPv4 or IPv6 address");
	}
	return v;
}

async function readBody(req: {
	json: () => Promise<unknown>;
}): Promise<Record<string, unknown>> {
	const body = await req.json().catch(() => {
		throw new InvalidJSONError();
	});
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		throw new ValidationError("body must be a JSON object");
	}
	return body as Record<string, unknown>;
}

function requireString(
	body: Record<string, unknown>,
	field: string,
	max = 256,
): string {
	const v = body[field];
	if (typeof v !== "string" || v.trim().length === 0 || v.length > max) {
		throw new ValidationError(`${field} is required`);
	}
	return v;
}

const AREA_NAMES = ["plans", "monitoring", "alerts"] as const;
const AREA_LEVELS = ["none", "read", "write"] as const;
type AreaLevel = (typeof AREA_LEVELS)[number];
export type SentinelAreas = Record<(typeof AREA_NAMES)[number], AreaLevel>;

export function parseAreas(raw: unknown): SentinelAreas {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new ValidationError("areas must be an object");
	}
	const input = raw as Record<string, unknown>;
	for (const k of Object.keys(input)) {
		if (!(AREA_NAMES as readonly string[]).includes(k)) {
			throw new ValidationError(`unknown area "${k}"`);
		}
	}
	const out = {} as SentinelAreas;
	for (const name of AREA_NAMES) {
		const level = input[name];
		if (!(AREA_LEVELS as readonly unknown[]).includes(level)) {
			throw new ValidationError(
				`areas.${name} must be one of ${AREA_LEVELS.join(", ")}`,
			);
		}
		out[name] = level as AreaLevel;
	}
	return out;
}

const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireLinkedAccount(accountId: string) {
	const account = await requireAccount(accountId);
	if (!(await isSentinelLinked(getDb(), accountId))) {
		throw new ForbiddenError("account_not_linked");
	}
	return account;
}

async function requireAccount(accountId: string) {
	const account = UUID_RE.test(accountId)
		? await getAccountById(getDb(), accountId)
		: null;
	if (!account) throw new NotFoundError("Account not found");
	return account;
}

export function createInternalSentinelRouter() {
	const app = new Hono();

	app.use("*", async (c, next) => {
		const ip = getClientIp(c);
		if (!sentinelIpAllowed(ip)) {
			console.warn(`[sentinel] ip_not_allowed: ${ip}`);
			throw new ForbiddenError("ip_not_allowed");
		}
		await next();
	});

	app.use("*", async (c, next) => {
		const key = bearerToken(c.req.header("authorization"));
		if (!key || !sentinelServiceKeyMatches(key)) {
			throw new AuthenticationError("Missing or invalid Authorization header", {
				hint: "Send the Sentinel service key as `Authorization: Bearer $SENTINEL_SERVICE_KEY`.",
				env_var: "SENTINEL_SERVICE_KEY",
			});
		}
		await next();
	});

	app.post("/accounts/resolve", async (c) => {
		const body = await readBody(c.req);
		const email = requireString(body, "email", 320);
		if (!email.includes("@")) throw new ValidationError("email is invalid");
		const db = getDb();
		const { account, created, linked } = await db
			.transaction()
			.execute(async (trx) => {
				const found = await findOrCreateAccountByEmail(trx, email);
				// Only an account Sentinel itself created is linked here; an
				// existing account waits for /accounts/link (owner consent).
				if (found.created) {
					await linkSentinelAccount(trx, found.account.id, "created");
					return { ...found, linked: true };
				}
				return {
					...found,
					linked: await isSentinelLinked(trx, found.account.id),
				};
			});
		if (created) {
			trackProductEvent(
				{ distinctId: account.id },
				{ event: "account_created", properties: { via: "sentinel" } },
			);
		}
		return c.json({
			accountId: account.id,
			created,
			hadAccount: !created,
			linked,
		});
	});

	app.post("/accounts/link", async (c) => {
		const body = await readBody(c.req);
		const accountId = requireString(body, "accountId");
		await requireAccount(accountId);
		await linkSentinelAccount(getDb(), accountId, "consent");
		return c.json({ linked: true });
	});

	app.post("/accounts/link-requests", async (c) => {
		const body = await readBody(c.req);
		const accountId = requireString(body, "accountId");
		const requesterIp = parseRequesterIp(body);
		const account = await requireAccount(accountId);
		const db = getDb();
		const linkedAt = await sentinelLinkedAt(db, accountId);
		if (linkedAt) {
			return c.json({ state: "linked", linkedAt: linkedAt.toISOString() });
		}
		if (!account.email) {
			throw new ValidationError("account has no email to ask");
		}
		const now = new Date();
		const recent = await countSentinelLinkRequestsSince(
			db,
			accountId,
			new Date(now.getTime() - LINK_REQUEST_WINDOW_MS),
		);
		if (recent >= LINK_REQUEST_MAX_PER_WINDOW) {
			throw new RateLimitError("Too many link requests for this account");
		}
		const token = randomBytes(32).toString("base64url");
		const request = await createSentinelLinkRequest(db, {
			accountId,
			tokenHash: hashConsentToken(token),
			requesterIp,
			ttlMs: LINK_REQUEST_TTL_MS,
		});
		await sendSentinelConsentEmail(account.email, token, request.created_at);
		return c.json(
			{ state: "pending", expiresAt: request.expires_at.toISOString() },
			202,
		);
	});

	app.get("/accounts/:accountId/link", async (c) => {
		const accountId = c.req.param("accountId");
		await requireAccount(accountId);
		const db = getDb();
		const linkedAt = await sentinelLinkedAt(db, accountId);
		if (linkedAt) {
			return c.json({ state: "linked", linkedAt: linkedAt.toISOString() });
		}
		const open = await openSentinelLinkRequest(db, accountId, new Date());
		if (open) {
			return c.json({
				state: "pending",
				expiresAt: open.expires_at.toISOString(),
			});
		}
		return c.json({ state: "none" });
	});

	// Resolve a presented token (by hash, never the raw token) to the account it
	// belongs to. Sessions honor expiry/revocation exactly like requireAuth; keys
	// must be active and `sentinel`-product. An active key of another product
	// (an account key) is a 404 `other_product`, so Sentinel can say which key
	// to use; it never resolves. Anything else is a flat 404.
	app.post("/tokens/resolve", async (c) => {
		const body = await readBody(c.req);
		const tokenHash = requireString(body, "tokenHash", 64);
		if (!SHA256_HEX_RE.test(tokenHash)) {
			throw new ValidationError(
				"tokenHash must be a lowercase SHA-256 hex digest",
			);
		}
		const db = getDb();
		const lookup = await lookupSession(db, tokenHash);
		if (lookup.status === "ok") {
			const accountId = lookup.session.account_id;
			const [account, linked] = await Promise.all([
				getAccountById(db, accountId),
				isSentinelLinked(db, accountId),
			]);
			const email = account?.email?.trim().toLowerCase();
			return c.json({
				accountId,
				kind: "session",
				...(email ? { email } : {}),
				linked,
			});
		}
		const key = await db
			.selectFrom("api_keys")
			.select(["id", "account_id", "areas", "product"])
			.where("key_hash", "=", tokenHash)
			.where(liveKeyWhere())
			.executeTakeFirst();
		if (!key) throw new NotFoundError("Token not found");
		if (key.product !== "sentinel") {
			return c.json({ error: "other_product" }, 404);
		}
		return c.json({
			accountId: key.account_id,
			kind: "key",
			keyId: key.id,
			areas: key.areas,
		});
	});

	app.post("/keys", async (c) => {
		const body = await readBody(c.req);
		const accountId = requireString(body, "accountId");
		const name = requireString(body, "name", 64);
		const areas = parseAreas(body.areas);
		await requireLinkedAccount(accountId);
		const db = getDb();
		await assertUnderKeyCeiling(db, accountId);
		const minted = await mintApiKey(db, {
			accountId,
			name,
			product: "sentinel",
			areas,
			ip: "sentinel",
		});
		trackProductEvent(
			{ distinctId: accountId },
			{ event: "api_key_created", properties: { product: minted.product } },
		);
		return c.json(
			{
				id: minted.id,
				key: minted.key,
				prefix: minted.prefix,
				name,
				areas,
				createdAt: minted.createdAt,
			},
			201,
		);
	});

	app.get("/keys", async (c) => {
		const accountId = c.req.query("accountId") ?? "";
		if (!accountId) throw new ValidationError("accountId is required");
		await requireLinkedAccount(accountId);
		const rows = await getDb()
			.selectFrom("api_keys")
			.select([
				"id",
				"name",
				"key_prefix",
				"areas",
				"created_at",
				"last_used_at",
			])
			.where("account_id", "=", accountId)
			.where("product", "=", "sentinel")
			.where(liveKeyWhere())
			.orderBy("created_at", "desc")
			.execute();
		return c.json({
			keys: rows.map((r) => ({
				id: r.id,
				name: r.name,
				prefix: r.key_prefix,
				areas: r.areas,
				createdAt: r.created_at.toISOString(),
				lastUsedAt: r.last_used_at ? r.last_used_at.toISOString() : null,
			})),
		});
	});

	app.delete("/keys/:id", async (c) => {
		const accountId = c.req.query("accountId") ?? "";
		if (!accountId) throw new ValidationError("accountId is required");
		const id = c.req.param("id");
		await requireLinkedAccount(accountId);
		const db = getDb();
		const sentinelKey = UUID_RE.test(id)
			? await db
					.selectFrom("api_keys")
					.select("id")
					.where("id", "=", id)
					.where("account_id", "=", accountId)
					.where("product", "=", "sentinel")
					.where("status", "=", "active")
					.executeTakeFirst()
			: undefined;
		const revoked = sentinelKey ? await revokeApiKey(db, id) : null;
		if (!revoked) throw new NotFoundError("Key not found");
		return c.json({ revoked: true });
	});

	return app;
}

export default createInternalSentinelRouter();
