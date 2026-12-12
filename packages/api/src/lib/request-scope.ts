import {
	isPlatformMode,
	isSharedSubgraphStack,
	isSharedWebhookStack,
} from "@secondlayer/shared/mode";
import type { Context } from "hono";
import { ACCOUNT_SCOPE_HEADER } from "../middleware/shared-webhook-stack.ts";
import { getAccountId } from "./ownership.ts";

export function getTenantScopedAccountId(c: Context): string | null {
	if (isSharedWebhookStack() || isSharedSubgraphStack()) {
		return c.req.header(ACCOUNT_SCOPE_HEADER)?.trim() || null;
	}
	const accountId = getAccountId(c);
	if (isPlatformMode()) return accountId ?? null;
	return "";
}
