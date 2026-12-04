import { getErrorMessage, logger } from "@secondlayer/shared";
import { getDb } from "@secondlayer/shared/db";
import { sendEmail } from "@secondlayer/shared/email";
import { AuthenticationError } from "@secondlayer/shared/errors";
import { Hono } from "hono";
import { z } from "zod";
import { claimThenSend } from "../jobs/claim-then-send.ts";
import { buildPlanLapseEmail } from "../lib/plan-lapse-email.ts";
import { InvalidJSONError } from "../middleware/error.ts";
import { bearerToken, workloadHostKeyMatches } from "./internal-meters.ts";

const bodySchema = z.object({
	account_id: z.string().uuid(),
	pending_at: z.string().datetime(),
	paused: z
		.array(
			z.object({
				id: z.string().min(1).max(200),
				name: z.string().min(1).max(200),
			}),
		)
		.max(1000),
	stopped: z.array(z.string().min(1).max(200)).max(1000),
});

const app = new Hono();

app.post("/", async (c) => {
	const raw = bearerToken(c.req.header("authorization"));
	if (raw === null || !workloadHostKeyMatches(raw)) {
		throw new AuthenticationError("Missing or invalid Authorization header", {
			hint: "Send the workload host key as `Authorization: Bearer $WORKLOAD_HOST_KEY`.",
			env_var: "WORKLOAD_HOST_KEY",
		});
	}
	const json = await c.req.json().catch(() => {
		throw new InvalidJSONError();
	});
	const body = bodySchema.parse(json);
	const pendingAt = new Date(body.pending_at);
	const db = getDb();

	let email: string | null = null;
	const claim = async () => {
		const row = await db
			.updateTable("accounts")
			.set({ plan_lapse_pending_at: null })
			.where("id", "=", body.account_id)
			.where("plan_lapse_pending_at", "=", pendingAt)
			.returning("email")
			.executeTakeFirst();
		email = row?.email ?? null;
		return row !== undefined;
	};
	const release = async () => {
		await db
			.updateTable("accounts")
			.set({ plan_lapse_pending_at: pendingAt })
			.where("id", "=", body.account_id)
			.where("plan_lapse_pending_at", "is", null)
			.where("plan", "!=", "contract_state")
			.execute();
	};
	const hasItems = body.paused.length > 0 || body.stopped.length > 0;

	try {
		const cleared = await claimThenSend({
			claim,
			send: async () => {
				if (!email || !hasItems) return;
				await sendEmail({
					to: email,
					...buildPlanLapseEmail({
						paused: body.paused,
						stopped: body.stopped,
					}),
				});
			},
			release,
		});
		logger.info("plan_lapse.reported", {
			accountId: body.account_id,
			cleared,
			paused: body.paused.length,
			stopped: body.stopped.length,
		});
		return c.json({ cleared });
	} catch (err) {
		logger.warn("plan_lapse.email_failed", {
			accountId: body.account_id,
			error: getErrorMessage(err),
		});
		return c.json({ error: "plan lapse email not sent" }, 503);
	}
});

export default app;
