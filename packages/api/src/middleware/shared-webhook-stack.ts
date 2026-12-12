import { ForbiddenError } from "@secondlayer/shared/errors";
import {
	isSharedSubgraphStack,
	isSharedWebhookStack,
} from "@secondlayer/shared/mode";
import type { MiddlewareHandler } from "hono";

/** Header the workload gateway sets, from the introspected key, on requests to
 *  a shared webhook stack. Never set for any other stack. */
export const ACCOUNT_SCOPE_HEADER = "x-secondlayer-account-id";

/** The caller's account tier, set by the gateway next to the account header. */
export const ACCOUNT_TIER_HEADER = "x-secondlayer-account-tier";

function isSharedStackPath(path: string): boolean {
	return (
		path === "/health" ||
		path === "/api/webhooks" ||
		path.startsWith("/api/webhooks/")
	);
}

function isSharedSubgraphPath(path: string): boolean {
	return (
		path === "/health" ||
		path === "/api/subgraphs" ||
		path.startsWith("/api/subgraphs/") ||
		path === "/v1/subgraphs" ||
		path.startsWith("/v1/subgraphs/")
	);
}

/**
 * Keeps the per-account webhook scope from failing open.
 *
 * Scope exists only when `SHARED_WEBHOOK_STACK=true`. A request carrying the
 * account header on a stack without the flag would be read as an unscoped
 * single-tenant call and see every webhook, so it is refused outright; plain
 * tenant stacks never receive the header (the gateway strips it everywhere
 * but the shared stacks), so their traffic is unchanged. On a shared stack
 * itself only webhook routes answer: everything else would run against a
 * database holding many accounts' webhooks with no account to scope it by.
 */
export function sharedWebhookStackGuard(): MiddlewareHandler {
	return async (c, next) => {
		const webhookShared = isSharedWebhookStack();
		const subgraphShared = isSharedSubgraphStack();
		if (webhookShared && subgraphShared) {
			throw new ForbiddenError(
				"SHARED_WEBHOOK_STACK and SHARED_SUBGRAPH_STACK cannot both be enabled",
			);
		}
		if (webhookShared) {
			if (!isSharedStackPath(c.req.path)) {
				throw new ForbiddenError(
					"The shared webhook stack serves webhooks only",
				);
			}
		} else if (subgraphShared) {
			if (!isSharedSubgraphPath(c.req.path)) {
				throw new ForbiddenError(
					"The shared subgraph stack serves subgraphs only",
				);
			}
			if (
				c.req.path !== "/health" &&
				!c.req.header(ACCOUNT_SCOPE_HEADER)?.trim()
			) {
				throw new ForbiddenError("Missing account scope header");
			}
		} else if (c.req.header(ACCOUNT_SCOPE_HEADER) !== undefined) {
			throw new ForbiddenError(
				"Account-scoped requests are only served by a shared stack",
			);
		}
		await next();
	};
}
