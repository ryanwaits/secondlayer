import {
	accountTierLimits,
	effectiveAccountTier,
	hasContractStatePlan,
} from "@secondlayer/platform/billing/account-tiers";
import { ROWS_DELIVERED_MONTHLY_ALLOWANCE } from "@secondlayer/platform/billing/prices";
import {
	type CreditsStopReason,
	accountSpendState,
	refillStackGraceUntil,
} from "@secondlayer/platform/db/queries/account-credits";
import { monthlyQuantity } from "@secondlayer/platform/db/queries/usage-ledger";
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
	const rows = await db
		.selectFrom("accounts")
		.select(["id", "account_tier", "plan", "internal", "plan_lapse_pending_at"])
		.where("id", "in", ids)
		.execute();
	const tiers = new Map(rows.map((row) => [row.id, effectiveAccountTier(row)]));
	const lapses = new Map(
		rows.flatMap((row) =>
			row.plan_lapse_pending_at && !hasContractStatePlan(row)
				? [[row.id, row.plan_lapse_pending_at.toISOString()] as const]
				: [],
		),
	);
	const results = await Promise.all(
		ids.map(async (id) => {
			const spend = await accountSpendState(db, id);
			const status = { ok: spend.canRunStack, reason: spend.stackBlock };
			let readStopReason: CreditsStopReason | null = null;
			if (spend.overCap) {
				readStopReason = "cap";
			} else if (spend.readBlock === "credits") {
				const usedThisMonth = await monthlyQuantity(db, id, "rows.delivered");
				if (usedThisMonth >= ROWS_DELIVERED_MONTHLY_ALLOWANCE) {
					readStopReason = "credits";
				}
			}
			const graceUntil =
				!status.ok && status.reason === "credits"
					? await refillStackGraceUntil(db, id)
					: null;
			return [
				id,
				{
					...status,
					read_ok: readStopReason === null,
					read_stop_reason: readStopReason,
					memory_profile: accountTierLimits(tiers.get(id)).stackMemory,
					account_tier: tiers.get(id) ?? "standard",
					...(graceUntil ? { grace_until: graceUntil.toISOString() } : {}),
					...(lapses.has(id) ? { plan_lapse_pending_at: lapses.get(id) } : {}),
				},
			] as const;
		}),
	);

	return c.json(Object.fromEntries(results));
});

export default app;
