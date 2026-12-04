import {
	claimSentinelLinkRequest,
	findSentinelLinkRequestByHash,
	getAccountById,
	linkSentinelAccount,
	sentinelLinkRequestState,
} from "@secondlayer/platform/db/queries/accounts";
import { getDb } from "@secondlayer/shared/db";
import { ValidationError } from "@secondlayer/shared/errors";
import { Hono } from "hono";
import { InvalidJSONError } from "../middleware/error.ts";
import { hashConsentToken } from "./internal-sentinel.ts";

const TOKEN_MAX = 256;
const DEFAULT_RETURN_URL = "https://runsentinel.app/account";

export function sentinelConsentReturnUrl(
	env: NodeJS.ProcessEnv = process.env,
): string {
	return env.SENTINEL_CONSENT_RETURN_URL?.trim() || DEFAULT_RETURN_URL;
}

function requireToken(value: unknown): string {
	if (
		typeof value !== "string" ||
		value.length === 0 ||
		value.length > TOKEN_MAX
	) {
		throw new ValidationError("token is required");
	}
	return value;
}

const goneBody = {
	error: "This link expired or was already used",
	code: "consent_link_gone",
} as const;

export function createSentinelConsentRouter() {
	const app = new Hono();

	app.get("/", async (c) => {
		const token = requireToken(c.req.query("token"));
		const db = getDb();
		const request = await findSentinelLinkRequestByHash(
			db,
			hashConsentToken(token),
		);
		if (
			!request ||
			sentinelLinkRequestState(request, new Date()) !== "pending"
		) {
			return c.json(goneBody, 410);
		}
		const account = await getAccountById(db, request.account_id);
		if (!account?.email) return c.json(goneBody, 410);
		c.header("Cache-Control", "no-store");
		return c.json({
			email: account.email,
			requestedAt: request.created_at.toISOString(),
			expiresAt: request.expires_at.toISOString(),
			requesterIp: request.requester_ip,
		});
	});

	app.post("/", async (c) => {
		const body = await c.req.json().catch(() => {
			throw new InvalidJSONError();
		});
		if (typeof body !== "object" || body === null || Array.isArray(body)) {
			throw new ValidationError("body must be a JSON object");
		}
		const { token: rawToken, decision } = body as Record<string, unknown>;
		const token = requireToken(rawToken);
		if (decision !== "allow" && decision !== "decline") {
			throw new ValidationError("decision must be allow or decline");
		}
		const claimed = await getDb()
			.transaction()
			.execute(async (trx) => {
				const accountId = await claimSentinelLinkRequest(
					trx,
					hashConsentToken(token),
					decision,
					new Date(),
				);
				if (accountId && decision === "allow") {
					await linkSentinelAccount(trx, accountId, "consent");
				}
				return accountId !== null;
			});
		if (!claimed) return c.json(goneBody, 410);
		c.header("Cache-Control", "no-store");
		return c.json({
			redirect: decision === "allow" ? sentinelConsentReturnUrl() : null,
		});
	});

	return app;
}

export default createSentinelConsentRouter();
