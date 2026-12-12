import {
	ApiKeyRevokedError,
	AuthenticationError,
	AuthorizationError,
} from "@secondlayer/shared/errors";
import { INDEX_INTERNAL_TENANT_ID } from "@secondlayer/shared/index-internal-auth";
import { isPlatformMode } from "@secondlayer/shared/mode";
import type { MiddlewareHandler } from "hono";
import {
	type RevokedAccountKey,
	createApiKeyTokenStore,
	findRevokedAccountKey,
} from "../auth/api-key-store.ts";
import {
	allowsAnonymousRead,
	bearerToken,
	invalidCredentialError,
	missingCredentialError,
} from "../auth/read-plane.ts";
import type { IndexTier } from "./tiers.ts";
import type { IndexTip } from "./tip.ts";

export const INDEX_READ_SCOPE = "index:read";

export type IndexTenant = {
	tenant_id: string;
	account_id?: string;
	tier: IndexTier;
	api_key_id?: string;
	key_monthly_cap_cents?: number | null;
	scopes: readonly string[];
};

export type IndexEnv = {
	Variables: {
		indexTenant?: IndexTenant;
		indexTip: IndexTip;
		/** Set only so the error envelope can attribute a revoked-key failure.
		 *  Never authorizes anything. */
		revokedApiKey?: RevokedAccountKey;
		rowsServed?: number;
		credited?: { accountId: string; balance: bigint };
	};
};

export type IndexTokenStore = {
	get(
		rawToken: string,
		req?: Request,
	): IndexTenant | undefined | Promise<IndexTenant | undefined>;
};

export const DEFAULT_INDEX_TOKENS: IndexTokenStore = new Map([
	[
		"sk-sl_index_free_test",
		{
			tenant_id: "tenant_index_free",
			tier: "free",
			scopes: [INDEX_READ_SCOPE],
		},
	],
	[
		"sk-sl_index_wrong_scope_test",
		{
			tenant_id: "tenant_index_wrong_scope",
			tier: "free",
			scopes: [],
		},
	],
]);

// First-party internal consumer (subgraph processor PublicApiBlockSource).
// Internal tier → reads are unmetered and unthrottled (the credits gate skips
// the internal tier, with or without an account_id). Seeded only when INDEX_INTERNAL_API_KEY is non-empty;
// INSTANCE_TOKEN stays on the instanceTokenMatches path.
const indexInternalKey = process.env.INDEX_INTERNAL_API_KEY?.trim();
if (indexInternalKey) {
	(DEFAULT_INDEX_TOKENS as unknown as Map<string, IndexTenant>).set(
		indexInternalKey,
		{
			tenant_id: INDEX_INTERNAL_TENANT_ID,
			tier: "internal",
			scopes: [INDEX_READ_SCOPE],
		},
	);
}

export const DEFAULT_INDEX_TOKEN_STORE: IndexTokenStore =
	createApiKeyTokenStore({
		staticTokens: DEFAULT_INDEX_TOKENS,
		requiredScope: INDEX_READ_SCOPE,
		product: "index",
	});

export function indexBearerAuth(opts?: {
	tokens?: IndexTokenStore;
	requiredScope?: string;
	allowAnon?: boolean;
	findRevoked?: (rawToken: string) => Promise<RevokedAccountKey | null>;
}): MiddlewareHandler<IndexEnv> {
	const tokens = opts?.tokens ?? DEFAULT_INDEX_TOKEN_STORE;
	const requiredScope = opts?.requiredScope ?? INDEX_READ_SCOPE;

	return async (c, next) => {
		const allowAnon = opts?.allowAnon ?? allowsAnonymousRead();
		const apiKeyHeader = c.req.header("x-api-key");
		const rawToken = bearerToken(c);

		if (rawToken === null) {
			if (allowAnon) {
				await next();
				return;
			}
			throw apiKeyHeader
				? new AuthenticationError(
						"Use Authorization: Bearer <key>, not X-API-Key",
						isPlatformMode()
							? {
									hint: "Send your API key as `Authorization: Bearer $SECONDLAYER_API_KEY`.",
									env_var: "SECONDLAYER_API_KEY",
								}
							: {
									hint: "Send the instance token as `Authorization: Bearer $INSTANCE_TOKEN`.",
									env_var: "INSTANCE_TOKEN",
								},
					)
				: missingCredentialError();
		}

		const tenant = await tokens.get(rawToken, c.req.raw);
		if (!tenant) {
			// A credential we don't recognize is never fatal where anonymous
			// access already works — presenting a key must not turn a 200 into
			// a 401. It just buys nothing.
			if (allowAnon) {
				await next();
				return;
			}
			const revoked = await (opts?.findRevoked ?? findRevokedAccountKey)(
				rawToken,
			);
			if (revoked) {
				c.set("revokedApiKey", revoked);
				throw new ApiKeyRevokedError();
			}
			throw invalidCredentialError();
		}

		if (!tenant.scopes.includes(requiredScope)) {
			throw new AuthorizationError(`Missing required scope: ${requiredScope}`);
		}

		// Free keyed reads are allowed at the free-tier rate limit — a minted
		// key must never be slower than anonymous access.
		c.set("indexTenant", tenant);
		await next();
	};
}
