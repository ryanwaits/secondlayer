import {
	accountTierLimits,
	effectiveAccountTier,
} from "@secondlayer/platform/billing/account-tiers";
import {
	getCreditsStatus,
	refillStackGraceUntil,
} from "@secondlayer/platform/db/queries/account-credits";
import { getDb } from "@secondlayer/shared/db";
import {
	AuthenticationError,
	ValidationError,
} from "@secondlayer/shared/errors";
import { Hono } from "hono";
import { InvalidJSONError } from "../middleware/error.ts";
import { bearerToken, workloadHostKeyMatches } from "./internal-meters.ts";

export const MAX_ACCOUNTS_CREDITS_BATCH = 500;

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
	const accountIds =
		typeof body === "object" &&
		body !== null &&
		Array.isArray((body as { account_ids?: unknown }).account_ids)
			? (body as { account_ids: unknown[] }).account_ids
			: undefined;
	if (!accountIds) {
		throw new ValidationError("body must be { account_ids: string[] }");
	}
	if (accountIds.length === 0) {
		return c.json({});
	}
	if (accountIds.length > MAX_ACCOUNTS_CREDITS_BATCH) {
		return c.json(
			{
				error: `batch of ${accountIds.length} exceeds max ${MAX_ACCOUNTS_CREDITS_BATCH} account ids per call`,
			},
			413,
		);
	}
	for (const id of accountIds) {
		if (typeof id !== "string" || id.length === 0) {
			throw new ValidationError(
				"account_ids must be an array of non-empty strings",
			);
		}
	}

	const db = getDb();
	const ids = accountIds as string[];
	const tiers = new Map(
		(
			await db
				.selectFrom("accounts")
				.select(["id", "account_tier", "plan"])
				.where("id", "in", ids)
				.execute()
		).map((row) => [row.id, effectiveAccountTier(row)]),
	);
	const results = await Promise.all(
		ids.map(async (id) => {
			const status = await getCreditsStatus(db, id);
			const graceUntil =
				!status.ok && status.reason === "credits"
					? await refillStackGraceUntil(db, id)
					: null;
			return [
				id,
				{
					...status,
					memory_profile: accountTierLimits(tiers.get(id)).stackMemory,
					account_tier: tiers.get(id) ?? "standard",
					...(graceUntil ? { grace_until: graceUntil.toISOString() } : {}),
				},
			] as const;
		}),
	);

	return c.json(Object.fromEntries(results));
});

export default app;
