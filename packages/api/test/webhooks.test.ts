import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { getDb } from "@secondlayer/shared/db";
import type { InsertWebhookOutbox } from "@secondlayer/shared/db";
import { createWebhook } from "@secondlayer/shared/db/queries/webhooks";
import { Hono } from "hono";
import webhooksRouter, {
	percentileNearestRank,
	usualBand,
} from "../src/routes/webhooks.ts";

const SKIP = !process.env.DATABASE_URL;
const ACCOUNT_ID = "a5e10000-0000-4000-8000-000000000009";
const TX_A = `0x${"a".repeat(64)}`;
const TX_B = `0x${"b".repeat(64)}`;
type TestEnv = {
	Variables: {
		accountId: string;
		tenantRole: string;
	};
};

describe.skipIf(SKIP)("Webhooks API validation", () => {
	const app = new Hono<TestEnv>();
	const originalInstanceMode = process.env.INSTANCE_MODE;
	app.use("*", async (c, next) => {
		c.set("accountId", ACCOUNT_ID);
		await next();
	});
	app.route("/webhooks", webhooksRouter);

	beforeAll(async () => {
		process.env.INSTANCE_MODE = "platform";
		process.env.SECONDLAYER_SECRETS_KEY =
			process.env.SECONDLAYER_SECRETS_KEY ??
			"0000000000000000000000000000000000000000000000000000000000000000";

		const db = getDb();
		await db.deleteFrom("webhook_deliveries").execute();
		await db.deleteFrom("webhook_outbox").execute();
		await db.deleteFrom("webhooks").execute();
		await db
			.insertInto("accounts")
			.values({
				id: ACCOUNT_ID,
				email: `${ACCOUNT_ID}@test.local`,
			})
			.onConflict((oc) => oc.column("id").doNothing())
			.execute();
	});

	afterAll(async () => {
		if (originalInstanceMode === undefined) {
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		} else {
			if (originalInstanceMode === undefined) delete process.env.INSTANCE_MODE;
			else process.env.INSTANCE_MODE = originalInstanceMode;
		}
		const db = getDb();
		await db.deleteFrom("webhook_deliveries").execute();
		await db.deleteFrom("webhook_outbox").execute();
		await db.deleteFrom("webhooks").execute();
		await db.deleteFrom("accounts").where("id", "=", ACCOUNT_ID).execute();
	});

	test("create answers SUBGRAPH_WEBHOOKS_REMOVED for a body naming a subgraph table", async () => {
		const res = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "removed-subgraph-webhook",
				subgraphName: "sbtc-flows",
				tableName: "transfers",
				url: "https://example.com/webhook",
			}),
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			code: "SUBGRAPH_WEBHOOKS_REMOVED",
			error: expect.stringContaining("/docs/subgraphs#react-to-your-rows"),
		});
	});

	test("create answers SUBGRAPH_WEBHOOKS_REMOVED even when triggers are also sent", async () => {
		const res = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "removed-filter",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
				filter: { amount: { gte: "1000" } },
			}),
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			code: "SUBGRAPH_WEBHOOKS_REMOVED",
		});
	});

	test("create without triggers is rejected", async () => {
		const res = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "no-triggers",
				url: "https://example.com/webhook",
			}),
		});
		expect(res.status).toBe(400);
		const body = (await res.json()) as { error: string; code?: string };
		expect(body.error).toContain("triggers");
		expect(body.code).toBeUndefined();
	});

	const PLAN_HEADER = "x-secondlayer-account-plan";

	function createWithPlan(
		name: string,
		type: string,
		plan: string | undefined,
	) {
		return app.request("/webhooks", {
			method: "POST",
			headers: plan ? { [PLAN_HEADER]: plan } : {},
			body: JSON.stringify({
				name,
				triggers: [{ type }],
				url: "https://example.com/webhook",
			}),
		});
	}

	test("create refuses a contract state trigger on the build plan", async () => {
		const res = await createWithPlan("state-build", "map_set", "build");
		expect(res.status).toBe(402);
		expect(await res.json()).toMatchObject({
			error: "contract_state_plan_required",
			upgrade_url: "https://www.secondlayer.tools/pricing#plans",
		});
	});

	test("create refuses a contract state trigger on the production plan", async () => {
		const res = await createWithPlan("state-prod", "var_set", "production");
		expect(res.status).toBe(402);
	});

	test("create accepts a print_event trigger on the build plan", async () => {
		const res = await createWithPlan("print-build", "print_event", "build");
		expect(res.status).toBe(201);
	});

	test("create accepts a contract state trigger on the Contract state plan", async () => {
		const res = await createWithPlan("state-paid", "map_set", "contract_state");
		expect(res.status).toBe(201);
	});

	test("create accepts a contract state trigger with no plan header", async () => {
		const res = await createWithPlan("state-selfhost", "map_set", undefined);
		expect(res.status).toBe(201);
	});

	test("resume refuses a paused contract state webhook on the build plan", async () => {
		const created = await createWithPlan(
			"state-resume",
			"map_insert",
			undefined,
		);
		const { webhook } = (await created.json()) as { webhook: { id: string } };
		await app.request(`/webhooks/${webhook.id}/pause`, { method: "POST" });
		const refused = await app.request(`/webhooks/${webhook.id}/resume`, {
			method: "POST",
			headers: { [PLAN_HEADER]: "build" },
		});
		expect(refused.status).toBe(402);
		const allowed = await app.request(`/webhooks/${webhook.id}/resume`, {
			method: "POST",
			headers: { [PLAN_HEADER]: "contract_state" },
		});
		expect(allowed.status).toBe(200);
	});

	test("resume of a webhook without state triggers ignores the plan", async () => {
		const id = await createTestWebhook("resume-plain");
		await app.request(`/webhooks/${id}/pause`, { method: "POST" });
		const res = await app.request(`/webhooks/${id}/resume`, {
			method: "POST",
			headers: { [PLAN_HEADER]: "build" },
		});
		expect(res.status).toBe(200);
	});

	test("update answers SUBGRAPH_WEBHOOKS_REMOVED for a body carrying filter", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "update-with-filter",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };

		const updated = await app.request(`/webhooks/${body.webhook.id}`, {
			method: "PATCH",
			body: JSON.stringify({ filter: { sender: "SP1" } }),
		});
		expect(updated.status).toBe(400);
		expect(await updated.json()).toMatchObject({
			code: "SUBGRAPH_WEBHOOKS_REMOVED",
		});
	});

	async function withPrivateEgress<T>(
		value: string | undefined,
		run: () => Promise<T>,
	): Promise<T> {
		const original = process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS;
		if (value === undefined)
			Reflect.deleteProperty(process.env, "SECONDLAYER_ALLOW_PRIVATE_EGRESS");
		else process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS = value;
		try {
			return await run();
		} finally {
			if (original === undefined)
				Reflect.deleteProperty(process.env, "SECONDLAYER_ALLOW_PRIVATE_EGRESS");
			else process.env.SECONDLAYER_ALLOW_PRIVATE_EGRESS = original;
		}
	}

	for (const url of [
		"http://0:3800/hook",
		"http://127.0.0.1:3800/hook",
		"http://169.254.169.254/latest",
		"http://api:3800/hook",
		"http://[64:ff9b::0.0.0.0]:3800/hook",
	]) {
		test(`create refuses private webhook url ${url}`, async () => {
			await withPrivateEgress(undefined, async () => {
				const res = await app.request("/webhooks", {
					method: "POST",
					body: JSON.stringify({
						name: "private-egress",
						triggers: [{ type: "stx_transfer" }],
						url,
					}),
				});
				expect(res.status).toBe(400);
				expect(await res.json()).toMatchObject({
					code: "PRIVATE_EGRESS_REFUSED",
				});
			});
		});
	}

	test("update refuses a private webhook url", async () => {
		const id = await createTestWebhook("update-private-url");
		await withPrivateEgress(undefined, async () => {
			const res = await app.request(`/webhooks/${id}`, {
				method: "PATCH",
				body: JSON.stringify({ url: "http://0:3800/hook" }),
			});
			expect(res.status).toBe(400);
			expect(await res.json()).toMatchObject({
				code: "PRIVATE_EGRESS_REFUSED",
			});
		});
	});

	test("create accepts a localhost url when private egress is allowed", async () => {
		await withPrivateEgress("true", async () => {
			const res = await app.request("/webhooks", {
				method: "POST",
				body: JSON.stringify({
					name: "private-egress-allowed",
					triggers: [{ type: "stx_transfer" }],
					url: "http://localhost:9999/hook",
				}),
			});
			expect(res.status).toBe(201);
		});
	});

	test("a webhook's receiver credentials never come back in the response", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "auth-redaction",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
				authConfig: {
					authType: "bearer",
					token: "s3cret",
					headers: { "x-team": "a" },
				},
			}),
		});
		expect(created.status).toBe(201);
		const createdText = await created.text();
		expect(createdText).not.toContain("s3cret");
		// "a" alone is too common to grep for; check the header's own value
		// isn't echoed back next to its name instead.
		expect(createdText).not.toContain('"x-team":"a"');
		const createdBody = JSON.parse(createdText) as {
			webhook: { id: string; auth: unknown };
		};
		expect(createdBody.webhook.auth).toEqual({
			type: "bearer",
			headerNames: ["x-team"],
			hasSecret: true,
		});
		expect(createdBody.webhook).not.toHaveProperty("authConfig");

		const got = await app.request(`/webhooks/${createdBody.webhook.id}`);
		expect(got.status).toBe(200);
		const gotText = await got.text();
		expect(gotText).not.toContain("s3cret");
		expect(JSON.parse(gotText)).toMatchObject({
			auth: { type: "bearer", headerNames: ["x-team"], hasSecret: true },
		});

		// The list response never carried auth at all, but it's a cheap
		// regression guard against that ever changing.
		const list = await app.request("/webhooks");
		const listText = await list.text();
		expect(listText).not.toContain("s3cret");
	});

	test("auth type falls back to bearer when a token is set without an explicit authType", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "auth-implicit-bearer",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
				authConfig: { token: "implicit-token" },
			}),
		});
		const body = (await created.json()) as { webhook: { auth: unknown } };
		expect(body.webhook.auth).toEqual({
			type: "bearer",
			headerNames: [],
			hasSecret: true,
		});
	});

	test("no auth config at all reads back as type none with no secret", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "auth-none",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { auth: unknown } };
		expect(body.webhook.auth).toEqual({
			type: "none",
			headerNames: [],
			hasSecret: false,
		});
	});

	test("replay validates block ranges before enqueue", async () => {
		const res = await app.request("/webhooks/sub-1/replay", {
			method: "POST",
			body: JSON.stringify({ fromBlock: 10, toBlock: 5 }),
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			error: expect.stringContaining(
				"fromBlock must be less than or equal to toBlock",
			),
		});
	});

	test("replay over a >100k block range returns the known validation message", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "replay-range-too-large",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };

		const res = await app.request(`/webhooks/${body.webhook.id}/replay`, {
			method: "POST",
			body: JSON.stringify({ fromBlock: 0, toBlock: 200_000 }),
		});
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({
			error: "replay range exceeds 100k blocks",
		});
	});

	test("create warns on a chain webhook when the chain-trigger evaluator isn't running", async () => {
		const originalSubgraphSource = process.env.SUBGRAPH_SOURCE;
		Reflect.deleteProperty(process.env, "SUBGRAPH_SOURCE");
		try {
			const res = await app.request("/webhooks", {
				method: "POST",
				body: JSON.stringify({
					name: "chain-evaluator-idle",
					triggers: [{ type: "contract_call" }],
					url: "https://example.com/webhook",
				}),
			});
			expect(res.status).toBe(201);
			const body = (await res.json()) as {
				webhook: { warning: string | null };
			};
			expect(body.webhook.warning).toContain(
				"chain-trigger evaluator is not running",
			);
		} finally {
			if (originalSubgraphSource === undefined) {
				Reflect.deleteProperty(process.env, "SUBGRAPH_SOURCE");
			} else {
				process.env.SUBGRAPH_SOURCE = originalSubgraphSource;
			}
		}
	});

	test("replay returns 409 when a replay is already in progress for the webhook", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "replay-concurrency",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };

		const db = getDb();
		await db
			.insertInto("webhook_replays")
			.values({
				id: "0123456789abcdef",
				webhook_id: body.webhook.id,
				from_block: 0,
				to_block: 10,
				status: "scanning",
			})
			.execute();
		try {
			const res = await app.request(`/webhooks/${body.webhook.id}/replay`, {
				method: "POST",
				body: JSON.stringify({ fromBlock: 0, toBlock: 10 }),
			});
			expect(res.status).toBe(409);
			expect(await res.json()).toMatchObject({
				error: "replay already in progress for this webhook",
			});
		} finally {
			await db
				.deleteFrom("webhook_replays")
				.where("webhook_id", "=", body.webhook.id)
				.execute();
		}
	});

	test("replay returns 429 when the webhook's pending outbox is at the cap", async () => {
		const webhookId = await createTestWebhook("replay-outbox-cap");
		const db = getDb();
		const previousCap = process.env.WEBHOOK_MAX_PENDING_OUTBOX;
		process.env.WEBHOOK_MAX_PENDING_OUTBOX = "2";
		await db
			.insertInto("webhook_outbox")
			.values(
				[0, 1].map((i) => ({
					webhook_id: webhookId,
					kind: "chain" as const,
					block_height: 1,
					tx_id: `0xcap-${i}`,
					row_pk: { tx_id: `0xcap-${i}`, event_index: 0 },
					event_type: "chain.stx_transfer.apply",
					payload: {},
					dedup_key: `cap:${webhookId}:${i}`,
				})),
			)
			.execute();
		try {
			const res = await app.request(`/webhooks/${webhookId}/replay`, {
				method: "POST",
				body: JSON.stringify({ fromBlock: 0, toBlock: 10 }),
			});
			expect(res.status).toBe(429);
			expect(await res.json()).toEqual({
				error: "webhook pending outbox reached cap (2)",
				code: "WEBHOOK_OUTBOX_CAP",
				limit: 2,
			});
		} finally {
			if (previousCap === undefined) {
				delete process.env.WEBHOOK_MAX_PENDING_OUTBOX;
			} else {
				process.env.WEBHOOK_MAX_PENDING_OUTBOX = previousCap;
			}
			await db
				.deleteFrom("webhook_outbox")
				.where("webhook_id", "=", webhookId)
				.execute();
		}
	});

	// Replay loads canonical blocks over HTTP from the Index API. When that
	// fetch fails the raw network error must not leak to the client — it
	// collapses to the same generic 500 shape as the global handler.
	test("replay swallows an unexpected block-source error into a generic 500, not the raw error", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "replay-unexpected-error",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };

		// No Index API is reachable from the test process, so loading the block
		// range throws a raw connection error. Point the client at a closed local
		// port: the default host `api` is a DNS lookup that can take ~1s per
		// attempt on a CI runner, and the client retries, which outruns the test
		// timeout.
		const previousIndexUrl = process.env.SUBGRAPH_INDEX_API_URL;
		process.env.SUBGRAPH_INDEX_API_URL = "http://127.0.0.1:9";
		try {
			const res = await app.request(`/webhooks/${body.webhook.id}/replay`, {
				method: "POST",
				body: JSON.stringify({ fromBlock: 0, toBlock: 10 }),
			});
			expect(res.status).toBe(500);
			const responseBody = await res.json();
			expect(responseBody).toEqual({
				error: "Internal Server Error",
				code: "INTERNAL_ERROR",
			});
			expect(JSON.stringify(responseBody)).not.toContain("ECONNREFUSED");
			expect(JSON.stringify(responseBody)).not.toContain("fetch");
			const record = await getDb()
				.selectFrom("webhook_replays")
				.select(["status", "error"])
				.where("webhook_id", "=", body.webhook.id)
				.executeTakeFirstOrThrow();
			expect(record.status).toBe("failed");
			expect(record.error).toBeTruthy();
		} finally {
			if (previousIndexUrl === undefined) {
				delete process.env.SUBGRAPH_INDEX_API_URL;
			} else {
				process.env.SUBGRAPH_INDEX_API_URL = previousIndexUrl;
			}
		}
	});

	test("a replay's progress reads running while rows wait, then done with delivered and gave-up counts", async () => {
		const webhookId = await createTestWebhook("replay-progress");
		const db = getDb();
		const replayId = "1111111111111111";
		await db
			.insertInto("webhook_replays")
			.values({
				id: replayId,
				webhook_id: webhookId,
				from_block: 10,
				to_block: 20,
				status: "running",
				scanned_count: 3,
				enqueued_count: 3,
			})
			.execute();
		await db
			.insertInto("webhook_outbox")
			.values(
				["a", "b", "c"].map((k) =>
					outboxRow({
						webhook_id: webhookId,
						dedup_key: `replay-progress-${k}`,
						replay_id: replayId,
						is_replay: true,
					}),
				),
			)
			.execute();

		const running = await app.request(
			`/webhooks/${webhookId}/replays/${replayId}`,
		);
		expect(running.status).toBe(200);
		expect(await running.json()).toMatchObject({
			replayId,
			status: "running",
			total: 3,
			processed: 0,
			pending: 3,
			delivered: null,
			gaveUp: null,
		});

		await db
			.updateTable("webhook_outbox")
			.set({ status: "delivered", delivered_at: new Date() })
			.where("webhook_id", "=", webhookId)
			.where("dedup_key", "in", ["replay-progress-a", "replay-progress-b"])
			.execute();
		await db
			.updateTable("webhook_outbox")
			.set({ status: "dead", dead_reason: "exhausted", failed_at: new Date() })
			.where("webhook_id", "=", webhookId)
			.where("dedup_key", "=", "replay-progress-c")
			.execute();

		const done = await app.request(
			`/webhooks/${webhookId}/replays/${replayId}`,
		);
		expect(await done.json()).toMatchObject({
			status: "done",
			total: 3,
			processed: 3,
			pending: 0,
			delivered: 2,
			gaveUp: 1,
		});

		const missing = await app.request(
			`/webhooks/${webhookId}/replays/2222222222222222`,
		);
		expect(missing.status).toBe(404);
	});

	test("GET /webhooks/replays lists only this account's webhooks' replays", async () => {
		const mine = await createTestWebhook("replays-mine");
		const otherAccount = "a5e10000-0000-4000-8000-00000000000a";
		const db = getDb();
		await db
			.insertInto("accounts")
			.values({ id: otherAccount, email: `${otherAccount}@test.local` })
			.onConflict((oc) => oc.column("id").doNothing())
			.execute();
		const { webhook: theirs } = await createWebhook(db, {
			accountId: otherAccount,
			name: "replays-theirs",
			triggers: [{ type: "stx_transfer" }],
			url: "https://example.com/webhook",
		});
		try {
			await db
				.insertInto("webhook_replays")
				.values([
					{
						id: "3333333333333333",
						webhook_id: mine,
						from_block: 1,
						to_block: 2,
						status: "failed",
					},
					{
						id: "4444444444444444",
						webhook_id: theirs.id,
						from_block: 1,
						to_block: 2,
						status: "failed",
					},
				])
				.execute();

			const res = await app.request("/webhooks/replays");
			expect(res.status).toBe(200);
			const body = (await res.json()) as { data: { replayId: string }[] };
			const ids = body.data.map((r) => r.replayId);
			expect(ids).toContain("3333333333333333");
			expect(ids).not.toContain("4444444444444444");
		} finally {
			await db.deleteFrom("webhooks").where("id", "=", theirs.id).execute();
			await db.deleteFrom("accounts").where("id", "=", otherAccount).execute();
		}
	});

	test("bulk requeue puts dead rows back, narrowed by replay, and re-opens that replay", async () => {
		const webhookId = await createTestWebhook("bulk-requeue");
		const db = getDb();
		const replayId = "5555555555555555";
		await db
			.insertInto("webhook_replays")
			.values({
				id: replayId,
				webhook_id: webhookId,
				from_block: 1,
				to_block: 2,
				status: "done",
				enqueued_count: 2,
				total: 2,
				delivered: 1,
				gave_up: 1,
				finished_at: new Date(),
			})
			.execute();
		const failedAt = new Date();
		await db
			.insertInto("webhook_outbox")
			.values([
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "bulk-replay-dead",
					status: "dead",
					failed_at: failedAt,
					attempt: 7,
					is_replay: true,
					replay_id: replayId,
				}),
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "bulk-live-dead",
					status: "dead",
					failed_at: failedAt,
					attempt: 7,
				}),
			])
			.execute();

		const byReplay = await app.request(`/webhooks/${webhookId}/dead/requeue`, {
			method: "POST",
			body: JSON.stringify({ replayId }),
		});
		expect(byReplay.status).toBe(200);
		expect(await byReplay.json()).toEqual({ requeued: 1 });

		const statuses = async () =>
			Object.fromEntries(
				(
					await db
						.selectFrom("webhook_outbox")
						.select(["dedup_key", "status", "attempt", "is_replay"])
						.where("webhook_id", "=", webhookId)
						.execute()
				).map((r) => [r.dedup_key, r]),
			);
		let rows = await statuses();
		expect(rows["bulk-replay-dead"]).toMatchObject({
			status: "pending",
			attempt: 0,
			is_replay: false,
		});
		expect(rows["bulk-live-dead"]?.status).toBe("dead");

		const record = await db
			.selectFrom("webhook_replays")
			.selectAll()
			.where("id", "=", replayId)
			.executeTakeFirstOrThrow();
		expect(record).toMatchObject({
			status: "running",
			total: 2,
			delivered: null,
			gave_up: null,
			finished_at: null,
		});

		const all = await app.request(`/webhooks/${webhookId}/dead/requeue`, {
			method: "POST",
			body: JSON.stringify({}),
		});
		expect(await all.json()).toEqual({ requeued: 1 });
		rows = await statuses();
		expect(rows["bulk-live-dead"]?.status).toBe("pending");

		const bad = await app.request(`/webhooks/${webhookId}/dead/requeue`, {
			method: "POST",
			body: JSON.stringify({ replayId: "not-hex" }),
		});
		expect(bad.status).toBe(400);
	});

	test("a webhook's replays come with range presets off the evaluated tip and its dead count", async () => {
		const webhookId = await createTestWebhook("replay-ranges");
		const db = getDb();
		const previous = await db
			.selectFrom("trigger_evaluator_state")
			.select("last_processed_block")
			.executeTakeFirst();
		await db
			.insertInto("trigger_evaluator_state")
			.values({ last_processed_block: 5_000 })
			.onConflict((oc) =>
				oc.column("id").doUpdateSet({ last_processed_block: 5_000 }),
			)
			.execute();
		try {
			await db
				.insertInto("webhook_outbox")
				.values([
					outboxRow({
						webhook_id: webhookId,
						dedup_key: "ranges-recent",
						block_height: 4_990,
						status: "dead",
						failed_at: new Date(),
					}),
					outboxRow({
						webhook_id: webhookId,
						dedup_key: "ranges-old",
						block_height: 100,
					}),
				])
				.execute();

			const res = await app.request(`/webhooks/${webhookId}/replays`);
			expect(res.status).toBe(200);
			const body = (await res.json()) as {
				data: unknown[];
				ranges: {
					tip: number;
					presets: {
						blocks: number;
						fromBlock: number;
						toBlock: number;
						knownEvents: number;
					}[];
					deadSinceFailing: { since: string | null; count: number };
				};
			};
			expect(body.data).toEqual([]);
			expect(body.ranges.tip).toBe(5_000);
			expect(body.ranges.presets).toEqual([
				{ blocks: 100, fromBlock: 4_901, toBlock: 5_000, knownEvents: 1 },
				{ blocks: 1000, fromBlock: 4_001, toBlock: 5_000, knownEvents: 1 },
				{ blocks: 10000, fromBlock: 0, toBlock: 5_000, knownEvents: 2 },
			]);
			expect(body.ranges.deadSinceFailing).toEqual({ since: null, count: 1 });
		} finally {
			if (previous) {
				await db
					.updateTable("trigger_evaluator_state")
					.set({ last_processed_block: previous.last_processed_block })
					.execute();
			} else {
				await db.deleteFrom("trigger_evaluator_state").execute();
			}
		}
	});

	test("deliveries report the delivered event's block time, or null without one", async () => {
		const webhookId = await createTestWebhook("deliveries-block-time");
		const blockTime = new Date("2026-04-23T00:00:00.000Z");
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				{
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_A,
					block_height: 42,
					block_time: blockTime,
					event_index: 0,
				},
				{ webhook_id: webhookId, attempt: 1, status_code: 200 },
			])
			.execute();

		const res = await app.request(`/webhooks/${webhookId}/deliveries`);
		expect(res.status).toBe(200);
		const { data } = (await res.json()) as {
			data: Array<{ blockTime: string | null }>;
		};
		expect(data).toHaveLength(2);
		expect(data.map((d) => d.blockTime).sort()).toEqual([
			blockTime.toISOString(),
			null,
		]);
	});

	test("deliveries list returns the newest _limit attempts, and up to 100 without it", async () => {
		const webhookId = await createTestWebhook("deliveries-limit");
		const db = getDb();
		const base = Date.parse("2026-04-23T00:00:00.000Z");
		await db
			.insertInto("webhook_deliveries")
			.values(
				Array.from({ length: 120 }, (_, i) => ({
					webhook_id: webhookId,
					outbox_id: null,
					attempt: 1,
					status_code: 200,
					dispatched_at: new Date(base + i * 1000),
				})),
			)
			.execute();
		type Page = { total: number; data: Array<{ seq: number }> };

		const five = (await (
			await app.request(`/webhooks/${webhookId}/deliveries?_limit=5`)
		).json()) as Page;
		expect(five.data).toHaveLength(5);
		// The same newest rows and numbering as the unlimited read's head.
		expect(five.total).toBe(120);
		expect(five.data.map((d) => d.seq)).toEqual([120, 119, 118, 117, 116]);

		const all = (await (
			await app.request(`/webhooks/${webhookId}/deliveries`)
		).json()) as Page;
		expect(all.data).toHaveLength(100);
		expect(all.data.slice(0, 5)).toEqual(five.data);

		const over = (await (
			await app.request(`/webhooks/${webhookId}/deliveries?_limit=500`)
		).json()) as Page;
		expect(over.data).toHaveLength(100);
	});

	test("deliveries list previews the response body at 512 characters while the single read returns it whole", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "deliveries-body-preview",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };
		const webhookId = body.webhook.id;

		const fullBody = "x".repeat(4096);
		const inserted = await getDb()
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: null,
				attempt: 1,
				status_code: 500,
				response_body: fullBody,
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const listRes = await app.request(`/webhooks/${webhookId}/deliveries`);
		expect(listRes.status).toBe(200);
		const { data } = (await listRes.json()) as {
			data: Array<{ responseBody: string | null }>;
		};
		expect(data).toHaveLength(1);
		expect(data[0]?.responseBody).toHaveLength(512);

		const oneRes = await app.request(
			`/webhooks/${webhookId}/deliveries/${inserted.id}`,
		);
		expect(oneRes.status).toBe(200);
		const one = (await oneRes.json()) as { responseBody: string };
		expect(one.responseBody).toHaveLength(4096);
	});

	test("deliveries keep their tx id, height and event index after the outbox row is pruned", async () => {
		const webhookId = await createTestWebhook("deliveries-event-index");
		const db = getDb();
		const outbox = await db
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "deliveries-event-index-outbox",
					tx_id: TX_A,
					block_height: 42,
					row_pk: { tx_id: TX_A, event_index: 3 },
				}),
			)
			.returning("id")
			.executeTakeFirstOrThrow();
		const delivery = await db
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: outbox.id,
				attempt: 1,
				status_code: 200,
				tx_id: TX_A,
				block_height: 42,
				event_index: 3,
			})
			.returning("id")
			.executeTakeFirstOrThrow();
		await db.deleteFrom("webhook_outbox").where("id", "=", outbox.id).execute();

		const list = (await (
			await app.request(`/webhooks/${webhookId}/deliveries`)
		).json()) as { data: Array<Record<string, unknown>> };
		expect(list.data[0]).toMatchObject({
			txId: TX_A,
			blockHeight: 42,
			eventIndex: 3,
		});
		const one = (await (
			await app.request(`/webhooks/${webhookId}/deliveries/${delivery.id}`)
		).json()) as Record<string, unknown>;
		expect(one).toMatchObject({ txId: TX_A, blockHeight: 42, eventIndex: 3 });
	});

	test("deliveries page newest first through next_cursor without gaps or repeats", async () => {
		const webhookId = await createTestWebhook("deliveries-cursor");
		const sameInstant = new Date("2026-04-23T00:00:00.000Z");
		await getDb()
			.insertInto("webhook_deliveries")
			.values(
				Array.from({ length: 250 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_A,
					event_index: i,
					dispatched_at: sameInstant,
				})),
			)
			.execute();
		type Page = {
			total: number;
			next_cursor: string | null;
			data: Array<{ id: string; seq: number }>;
		};

		const seen: Page["data"] = [];
		let cursor: string | null = null;
		let pages = 0;
		do {
			const query: string = cursor ? `?cursor=${cursor}` : "";
			const page = (await (
				await app.request(`/webhooks/${webhookId}/deliveries${query}`)
			).json()) as Page;
			expect(page.total).toBe(250);
			seen.push(...page.data);
			cursor = page.next_cursor;
			pages++;
		} while (cursor);

		expect(pages).toBe(3);
		expect(new Set(seen.map((d) => d.id)).size).toBe(250);
		expect(seen.map((d) => d.seq)).toEqual(
			Array.from({ length: 250 }, (_, i) => 250 - i),
		);
	});

	test("deliveries filter by tx id and block height, and total counts the filtered set", async () => {
		const webhookId = await createTestWebhook("deliveries-filters");
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				...Array.from({ length: 140 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_A,
					block_height: 100,
					event_index: i,
				})),
				...Array.from({ length: 6 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_B,
					block_height: 200,
					event_index: i,
				})),
			])
			.execute();
		type Page = {
			total: number;
			next_cursor: string | null;
			data: Array<{ txId: string }>;
		};
		const read = async (query: string) =>
			(await (
				await app.request(`/webhooks/${webhookId}/deliveries?${query}`)
			).json()) as Page;

		const byTx = await read(`tx_id=${TX_B.toUpperCase().replace("0X", "0x")}`);
		expect(byTx.total).toBe(6);
		expect(byTx.next_cursor).toBeNull();
		expect(byTx.data.every((d) => d.txId === TX_B)).toBe(true);

		const byHeight = await read("from_height=100&to_height=150");
		expect(byHeight.total).toBe(140);
		expect(byHeight.data).toHaveLength(100);
		expect(byHeight.next_cursor).not.toBeNull();
		expect(byHeight.data.every((d) => d.txId === TX_A)).toBe(true);
	});

	test("deliveries filter finds Runes txids without a 0x prefix and Stacks ids in any case", async () => {
		const webhookId = await createTestWebhook("deliveries-runes-tx");
		const runesTx = "c".repeat(64);
		const stacksTx = `0x${"d".repeat(64)}`;
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				{ webhook_id: webhookId, attempt: 1, status_code: 200, tx_id: runesTx },
				{
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: stacksTx,
				},
			])
			.execute();
		const totalFor = async (txId: string) =>
			(
				(await (
					await app.request(`/webhooks/${webhookId}/deliveries?tx_id=${txId}`)
				).json()) as { total: number }
			).total;

		expect(await totalFor(runesTx)).toBe(1);
		expect(await totalFor(`0x${runesTx}`)).toBe(1);
		expect(await totalFor(stacksTx)).toBe(1);
		expect(await totalFor(stacksTx.slice(2).toUpperCase())).toBe(1);
		expect(await totalFor(`0x${stacksTx.slice(2).toUpperCase()}`)).toBe(1);
	});

	test("deliveries cursor survives deletion of the row it was taken from", async () => {
		const webhookId = await createTestWebhook("deliveries-expired-cursor");
		const base = Date.parse("2026-04-23T00:00:00.000Z");
		await getDb()
			.insertInto("webhook_deliveries")
			.values(
				Array.from({ length: 5 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					event_index: i,
					dispatched_at: new Date(base - i * 1000),
				})),
			)
			.execute();
		type Page = {
			next_cursor: string | null;
			data: Array<{ id: string; eventIndex: number }>;
		};
		const read = async (query: string) =>
			(await (
				await app.request(`/webhooks/${webhookId}/deliveries?${query}`)
			).json()) as Page;

		const first = await read("_limit=2");
		expect(first.data.map((d) => d.eventIndex)).toEqual([0, 1]);
		await getDb()
			.deleteFrom("webhook_deliveries")
			.where("id", "=", first.data[1].id)
			.execute();
		const res = await app.request(
			`/webhooks/${webhookId}/deliveries?_limit=2&cursor=${first.next_cursor}`,
		);
		expect(res.status).toBe(200);
		const second = (await res.json()) as Page;
		expect(second.data.map((d) => d.eventIndex)).toEqual([2, 3]);
	});

	test("deliveries reject heights beyond the safe integer range", async () => {
		const webhookId = await createTestWebhook("deliveries-huge-height");
		const res = await app.request(
			`/webhooks/${webhookId}/deliveries?from_height=123456789012345678901`,
		);
		expect(res.status).toBe(400);
		expect(((await res.json()) as { code: string }).code).toBe(
			"INVALID_HEIGHT_RANGE",
		);
	});

	test("deliveries page a tx filter across cursors with continuous seq", async () => {
		const webhookId = await createTestWebhook("deliveries-filter-cursor");
		const base = Date.parse("2026-04-23T00:00:00.000Z");
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				...Array.from({ length: 6 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_A,
					event_index: i,
					dispatched_at: new Date(base - i * 1000),
				})),
				...Array.from({ length: 2 }, (_, i) => ({
					webhook_id: webhookId,
					attempt: 1,
					status_code: 200,
					tx_id: TX_B,
					event_index: i,
					dispatched_at: new Date(base - i * 1000),
				})),
			])
			.execute();
		type Page = {
			total: number;
			next_cursor: string | null;
			data: Array<{ seq: number }>;
		};
		const read = async (query: string) =>
			(await (
				await app.request(`/webhooks/${webhookId}/deliveries?${query}`)
			).json()) as Page;

		const first = await read(`tx_id=${TX_A}&_limit=4`);
		expect(first.total).toBe(6);
		expect(first.next_cursor).not.toBeNull();
		const second = await read(
			`tx_id=${TX_A}&_limit=4&cursor=${first.next_cursor}`,
		);
		expect(second.data).toHaveLength(2);
		expect(second.next_cursor).toBeNull();
		expect([...first.data, ...second.data].map((d) => d.seq)).toEqual([
			6, 5, 4, 3, 2, 1,
		]);
	});

	test("deliveries reject a malformed cursor, tx id or height range", async () => {
		const webhookId = await createTestWebhook("deliveries-invalid");
		const other = await createTestWebhook("deliveries-invalid-other");
		const bareRowId = await getDb()
			.insertInto("webhook_deliveries")
			.values({ webhook_id: other, attempt: 1, status_code: 200 })
			.returning("id")
			.executeTakeFirstOrThrow();
		const codeOf = async (query: string) => {
			const res = await app.request(
				`/webhooks/${webhookId}/deliveries?${query}`,
			);
			expect(res.status).toBe(400);
			return ((await res.json()) as { code: string }).code;
		};

		expect(await codeOf("cursor=nope")).toBe("INVALID_CURSOR");
		expect(await codeOf(`cursor=${bareRowId.id}`)).toBe("INVALID_CURSOR");
		expect(await codeOf("tx_id=0xabc")).toBe("INVALID_TX_ID");
		expect(await codeOf("from_height=-1")).toBe("INVALID_HEIGHT_RANGE");
		expect(await codeOf("from_height=9&to_height=3")).toBe(
			"INVALID_HEIGHT_RANGE",
		);
	});

	async function createTestWebhook(name: string): Promise<string> {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name,
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		const body = (await created.json()) as { webhook: { id: string } };
		return body.webhook.id;
	}

	function outboxRow(
		overrides: Partial<InsertWebhookOutbox> &
			Pick<InsertWebhookOutbox, "webhook_id" | "dedup_key">,
	): InsertWebhookOutbox {
		return {
			block_height: 1,
			tx_id: "0xactivity",
			row_pk: { tx_id: "0xactivity", event_index: 0 },
			event_type: "chain.stx_transfer.apply",
			payload: { amount: "1" },
			...(overrides.status === "dead" ? { dead_reason: "exhausted" } : {}),
			...overrides,
		};
	}

	test("activity zero-fills 168 hours and counts one row per status in its hour", async () => {
		const webhookId = await createTestWebhook("activity-basic");
		const db = getDb();
		const now = new Date();
		const currentHour = new Date(
			Math.floor(now.getTime() / 3_600_000) * 3_600_000,
		);
		const outsideWindow = new Date(currentHour.getTime() - 200 * 3_600_000);

		await db
			.insertInto("webhook_outbox")
			.values([
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "activity-basic-delivered",
					status: "delivered",
					created_at: currentHour,
				}),
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "activity-basic-pending",
					status: "pending",
					created_at: currentHour,
				}),
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "activity-basic-dead",
					status: "dead",
					created_at: currentHour,
				}),
				// Older than the 168-hour window — must not be counted.
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "activity-basic-outside-window",
					status: "delivered",
					created_at: outsideWindow,
				}),
			])
			.execute();

		const res = await app.request(`/webhooks/${webhookId}/activity`);
		expect(res.status).toBe(200);
		const activity = (await res.json()) as {
			hours: {
				hour: string;
				delivered: number;
				waiting: number;
				gaveUp: number;
			}[];
			waiting: number;
		};
		expect(activity.hours).toHaveLength(168);
		expect(activity.hours[0]?.hour).toBe(
			new Date(currentHour.getTime() - 167 * 3_600_000).toISOString(),
		);
		expect(activity.hours[167]?.hour).toBe(currentHour.toISOString());
		expect(activity.hours[167]).toMatchObject({
			delivered: 1,
			waiting: 1,
			gaveUp: 1,
		});
		const otherHours = activity.hours.slice(0, 167);
		for (const bucket of otherHours) {
			expect(bucket.delivered + bucket.waiting + bucket.gaveUp).toBe(0);
		}
	});

	test("activity's byEventType counts per event type in the 168-hour window, excluding older rows", async () => {
		const webhookId = await createTestWebhook("activity-by-event-type");
		const db = getDb();
		const now = new Date();
		const currentHour = new Date(
			Math.floor(now.getTime() / 3_600_000) * 3_600_000,
		);
		const outsideWindow = new Date(currentHour.getTime() - 200 * 3_600_000);

		await db
			.insertInto("webhook_outbox")
			.values([
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "by-event-type-transfer-1",
					event_type: "chain.stx_transfer.apply",
					created_at: currentHour,
				}),
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "by-event-type-transfer-2",
					event_type: "chain.stx_transfer.apply",
					created_at: currentHour,
				}),
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "by-event-type-print",
					event_type: "chain.print_event.apply",
					created_at: currentHour,
				}),
				// Older than the 168-hour window — must not be counted.
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "by-event-type-outside-window",
					event_type: "chain.stx_transfer.apply",
					created_at: outsideWindow,
				}),
			])
			.execute();

		const res = await app.request(`/webhooks/${webhookId}/activity`);
		expect(res.status).toBe(200);
		const activity = (await res.json()) as {
			byEventType: Record<string, number>;
		};
		expect(activity.byEventType).toEqual({
			"chain.stx_transfer.apply": 2,
			"chain.print_event.apply": 1,
		});
	});

	test("activity reports waiting count and next retry with no time bound, and the latest success", async () => {
		const webhookId = await createTestWebhook("activity-waiting-lastsuccess");
		const db = getDb();
		const farPast = new Date(Date.now() - 300 * 3_600_000);
		const nextAttemptAt = new Date("2026-05-01T12:00:00.000Z");

		// Outside the 168-hour chart window, but `waiting` has no time bound —
		// it must still be counted here.
		await db
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "activity-waiting-old-pending",
					status: "pending",
					created_at: farPast,
					next_attempt_at: nextAttemptAt,
				}),
			)
			.execute();

		// The emitter stamps `last_success_at` when a delivery settles.
		const lastSuccessAt = new Date("2026-04-01T00:00:00.000Z");
		await db
			.updateTable("webhooks")
			.set({ last_success_at: lastSuccessAt })
			.where("id", "=", webhookId)
			.execute();

		const res = await app.request(`/webhooks/${webhookId}/activity`);
		expect(res.status).toBe(200);
		const activity = (await res.json()) as {
			waiting: number;
			nextAttemptAt: string | null;
			lastSuccessAt: string | null;
		};
		expect(activity.waiting).toBe(1);
		expect(activity.nextAttemptAt).toBe(nextAttemptAt.toISOString());
		expect(activity.lastSuccessAt).toBe(lastSuccessAt.toISOString());
	});

	test("activity 404s for a webhook owned by a different account", async () => {
		const webhookId = await createTestWebhook("activity-cross-account");
		await getDb()
			.updateTable("webhooks")
			.set({ account_id: "a5e10000-0000-4000-8000-0000000000ff" })
			.where("id", "=", webhookId)
			.execute();

		const res = await app.request(`/webhooks/${webhookId}/activity`);
		expect(res.status).toBe(404);
	});

	test("the list carries each webhook's consecutive failure count", async () => {
		const webhookId = await createTestWebhook("list-circuit-failures");
		await getDb()
			.updateTable("webhooks")
			.set({ circuit_failures: 6 })
			.where("id", "=", webhookId)
			.execute();

		const res = await app.request("/webhooks");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			data: { id: string; circuitFailures: number }[];
		};
		expect(body.data.find((w) => w.id === webhookId)?.circuitFailures).toBe(6);
	});

	test("delivery detail returns the outbox context for a live delivery", async () => {
		const webhookId = await createTestWebhook("delivery-detail-live");
		const db = getDb();
		const blockTime = new Date("2026-04-23T00:00:00.000Z");
		const outbox = await db
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "delivery-detail-live-outbox",
					block_time: blockTime,
					status: "delivered",
				}),
			)
			.returning("id")
			.executeTakeFirstOrThrow();
		const delivery = await db
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: outbox.id,
				attempt: 1,
				status_code: 200,
				duration_ms: 61,
				response_body: '{"ok":true}',
				tx_id: "0xactivity",
				block_height: 1,
				block_time: blockTime,
				event_index: 0,
				response_headers: { "content-type": "application/json" },
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/${delivery.id}`,
		);
		expect(res.status).toBe(200);
		const detail = (await res.json()) as {
			outboxId: string | null;
			outboxStatus: string | null;
			payload: unknown;
			blockTime: string | null;
			responseHeaders: Record<string, string> | null;
			eventIndex: number | null;
		};
		expect(detail.outboxId).toBe(outbox.id);
		expect(detail.outboxStatus).toBe("delivered");
		expect(detail.payload).toEqual({ amount: "1" });
		expect(detail.blockTime).toBe(blockTime.toISOString());
		expect(detail.responseHeaders).toEqual({
			"content-type": "application/json",
		});
		expect(detail.eventIndex).toBe(0);
	});

	test("delivery detail's outboxStatus is dead only when the outbox row exhausted retries", async () => {
		const webhookId = await createTestWebhook("delivery-detail-dead-outbox");
		const db = getDb();
		const outbox = await db
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "delivery-detail-dead-outbox-outbox",
					status: "dead",
				}),
			)
			.returning("id")
			.executeTakeFirstOrThrow();
		const delivery = await db
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: outbox.id,
				attempt: 5,
				status_code: 502,
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/${delivery.id}`,
		);
		const detail = (await res.json()) as { outboxStatus: string | null };
		expect(detail.outboxStatus).toBe("dead");
	});

	test("delivery detail's event index is null when row_pk carries neither shape", async () => {
		const webhookId = await createTestWebhook("delivery-detail-no-index");
		const db = getDb();
		const outbox = await db
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: webhookId,
					dedup_key: "delivery-detail-no-index-outbox",
					row_pk: { sweep_txid: "0xsweep" },
				}),
			)
			.returning("id")
			.executeTakeFirstOrThrow();
		const delivery = await db
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: outbox.id,
				attempt: 1,
				status_code: 200,
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/${delivery.id}`,
		);
		const detail = (await res.json()) as { eventIndex: number | null };
		expect(detail.eventIndex).toBeNull();
	});

	test("delivery detail reports a null payload once the outbox row is gone", async () => {
		const webhookId = await createTestWebhook("delivery-detail-compacted");
		const delivery = await getDb()
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: null,
				attempt: 1,
				status_code: 200,
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/${delivery.id}`,
		);
		expect(res.status).toBe(200);
		const detail = (await res.json()) as {
			outboxId: string | null;
			outboxStatus: string | null;
			payload: unknown;
		};
		expect(detail.outboxId).toBeNull();
		expect(detail.outboxStatus).toBeNull();
		expect(detail.payload).toBeNull();
	});

	test("delivery detail 400s on a non-UUID deliveryId", async () => {
		const webhookId = await createTestWebhook("delivery-detail-bad-id");
		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/not-a-uuid`,
		);
		expect(res.status).toBe(400);
	});

	test("delivery detail 404s for a delivery that belongs to a different webhook", async () => {
		const webhookIdA = await createTestWebhook("delivery-detail-owner-a");
		const webhookIdB = await createTestWebhook("delivery-detail-owner-b");
		const delivery = await getDb()
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookIdA,
				outbox_id: null,
				attempt: 1,
				status_code: 200,
			})
			.returning("id")
			.executeTakeFirstOrThrow();

		const res = await app.request(
			`/webhooks/${webhookIdB}/deliveries/${delivery.id}`,
		);
		expect(res.status).toBe(404);
	});

	test("delivery detail 404s for a webhook owned by a different account", async () => {
		const webhookId = await createTestWebhook("delivery-detail-cross-account");
		const delivery = await getDb()
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: webhookId,
				outbox_id: null,
				attempt: 1,
				status_code: 200,
			})
			.returning("id")
			.executeTakeFirstOrThrow();
		await getDb()
			.updateTable("webhooks")
			.set({ account_id: "a5e10000-0000-4000-8000-0000000000ff" })
			.where("id", "=", webhookId)
			.execute();

		const res = await app.request(
			`/webhooks/${webhookId}/deliveries/${delivery.id}`,
		);
		expect(res.status).toBe(404);
	});

	// ── managed names ────────────────────────────────────────────────

	function patchName(id: string, name: string) {
		return app.request(`/webhooks/${id}`, {
			method: "PATCH",
			body: JSON.stringify({ name }),
		});
	}

	test("renaming a plain webhook returns the new name", async () => {
		const id = await createTestWebhook("rename-plain");
		const res = await patchName(id, "rename-plain-2");
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			name: "rename-plain-2",
			managedBy: null,
		});
	});

	test("renaming a sentinel-owned webhook is refused", async () => {
		const id = await createTestWebhook("sentinel:SP1.vault:set-admin");
		const res = await patchName(id, "my-own-name");
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "WEBHOOK_NAME_MANAGED" });
	});

	test("renaming a plain webhook into the sentinel prefix is refused", async () => {
		const id = await createTestWebhook("rename-into-sentinel");
		const res = await patchName(id, "sentinel:x");
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({ code: "WEBHOOK_NAME_MANAGED" });
	});

	test("renaming onto an existing name is refused", async () => {
		await createTestWebhook("rename-taken");
		const id = await createTestWebhook("rename-wants-taken");
		const res = await patchName(id, "rename-taken");
		expect(res.status).toBe(409);
		expect(await res.json()).toMatchObject({
			error: 'Webhook "rename-taken" already exists',
		});
	});

	test("patching only the url of a sentinel-owned webhook still works", async () => {
		const id = await createTestWebhook("sentinel:SP2.vault:url-only");
		const res = await app.request(`/webhooks/${id}`, {
			method: "PATCH",
			body: JSON.stringify({ url: "https://example.com/moved" }),
		});
		expect(res.status).toBe(200);
		expect(await res.json()).toMatchObject({
			url: "https://example.com/moved",
			managedBy: "Sentinel",
		});
	});

	test("list and detail carry managedBy", async () => {
		const id = await createTestWebhook("sentinel:SP3.vault:listed");
		const list = (await (await app.request("/webhooks")).json()) as {
			data: { id: string; managedBy: string | null }[];
		};
		expect(list.data.find((w) => w.id === id)?.managedBy).toBe("Sentinel");
		const detail = (await (await app.request(`/webhooks/${id}`)).json()) as {
			managedBy: string | null;
		};
		expect(detail.managedBy).toBe("Sentinel");
	});

	test("detail reports the receiver certificate expiry once probed", async () => {
		const id = await createTestWebhook("cert-expiry");
		const before = (await (await app.request(`/webhooks/${id}`)).json()) as {
			receiverCertExpiresAt: string | null;
		};
		expect(before.receiverCertExpiresAt).toBeNull();
		const expires = new Date("2027-01-02T03:04:05.000Z");
		await getDb()
			.updateTable("webhooks")
			.set({ receiver_cert_expires_at: expires })
			.where("id", "=", id)
			.execute();
		const after = (await (await app.request(`/webhooks/${id}`)).json()) as {
			receiverCertExpiresAt: string | null;
		};
		expect(after.receiverCertExpiresAt).toBe(expires.toISOString());
	});

	// ── delivery windows ─────────────────────────────────────────────

	function currentHourStart(): Date {
		return new Date(Math.floor(Date.now() / 3_600_000) * 3_600_000);
	}

	test("deliveries with a window return only attempts dispatched inside it", async () => {
		const id = await createTestWebhook("deliveries-window");
		const h = currentHourStart().getTime() - 5 * 3_600_000;
		await getDb()
			.insertInto("webhook_deliveries")
			.values(
				[2, 1, 0].map((back) => ({
					webhook_id: id,
					outbox_id: null,
					attempt: 1,
					status_code: 200,
					dispatched_at: new Date(h - back * 3_600_000 + 60_000),
				})),
			)
			.execute();
		const from = new Date(h - 3_600_000).toISOString();
		const to = new Date(h).toISOString();
		const res = await app.request(
			`/webhooks/${id}/deliveries?from=${from}&to=${to}`,
		);
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			total: number;
			data: { dispatchedAt: string }[];
		};
		expect(body.total).toBe(1);
		expect(body.data).toHaveLength(1);
		expect(body.data[0]?.dispatchedAt).toBe(
			new Date(h - 3_600_000 + 60_000).toISOString(),
		);

		const all = (await (
			await app.request(`/webhooks/${id}/deliveries`)
		).json()) as { total: number };
		expect(all.total).toBe(3);
	});

	test("deliveries reject a malformed, reversed, half-open or oversized window", async () => {
		const id = await createTestWebhook("deliveries-bad-window");
		const t = "2026-10-01T00:00:00.000Z";
		const cases = [
			"from=nope&to=nope",
			`from=${t}`,
			`from=${t}&to=2026-09-30T00:00:00.000Z`,
			`from=${t}&to=2026-11-15T00:00:00.000Z`,
		];
		for (const qs of cases) {
			const res = await app.request(`/webhooks/${id}/deliveries?${qs}`);
			expect(res.status).toBe(400);
			expect(await res.json()).toMatchObject({ code: "INVALID_WINDOW" });
		}
	});

	// ── activity: failed attempts, band, 30 days ─────────────────────

	type ActivityBody = {
		hours: { hour: string; delivered: number; failed: number }[];
		usualByHourOfDay: { lo: number; hi: number }[] | null;
		days: { day: string; delivered: number; failed: number }[];
		lastSuccessAt: string | null;
	};

	test("activity counts failed attempts per hour next to outbox-based delivered", async () => {
		const id = await createTestWebhook("activity-failed");
		const hour = new Date(currentHourStart().getTime() - 2 * 3_600_000);
		const at = new Date(hour.getTime() + 60_000);
		await getDb()
			.insertInto("webhook_outbox")
			.values(
				outboxRow({
					webhook_id: id,
					dedup_key: "activity-failed-delivered",
					status: "delivered",
					created_at: hour,
				}),
			)
			.execute();
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				{
					webhook_id: id,
					outbox_id: null,
					attempt: 1,
					status_code: 503,
					dispatched_at: at,
				},
				{
					webhook_id: id,
					outbox_id: null,
					attempt: 2,
					status_code: null,
					dispatched_at: at,
				},
				{
					webhook_id: id,
					outbox_id: null,
					attempt: 3,
					status_code: 200,
					dispatched_at: at,
				},
			])
			.execute();
		const activity = (await (
			await app.request(`/webhooks/${id}/activity`)
		).json()) as ActivityBody;
		const bucket = activity.hours.find((h) => h.hour === hour.toISOString());
		expect(bucket).toMatchObject({ delivered: 1, failed: 2 });
		expect(activity.days).toHaveLength(30);
	});

	test("activity hides the usual band at low volume", async () => {
		const id = await createTestWebhook("activity-band-low");
		await getDb()
			.insertInto("webhook_deliveries")
			.values({
				webhook_id: id,
				outbox_id: null,
				attempt: 1,
				status_code: 200,
				dispatched_at: new Date(currentHourStart().getTime() - 3_600_000),
			})
			.execute();
		const activity = (await (
			await app.request(`/webhooks/${id}/activity`)
		).json()) as ActivityBody;
		expect(activity.usualByHourOfDay).toBeNull();
	});

	test("activity reports a steady 2-per-hour history as lo=hi=2 at every hour of day", async () => {
		const id = await createTestWebhook("activity-band-steady");
		const end = currentHourStart().getTime();
		const rows = [];
		for (let back = 1; back <= 28 * 24; back++) {
			for (const offset of [60_000, 120_000]) {
				rows.push({
					webhook_id: id,
					outbox_id: null,
					attempt: 1,
					status_code: 200,
					dispatched_at: new Date(end - back * 3_600_000 + offset),
				});
			}
		}
		await getDb().insertInto("webhook_deliveries").values(rows).execute();
		const started = performance.now();
		const res = await app.request(`/webhooks/${id}/activity`);
		const elapsedMs = performance.now() - started;
		console.log(
			`[plan-244] activity (with 28d band) took ${elapsedMs.toFixed(0)} ms`,
		);
		const activity = (await res.json()) as ActivityBody;
		expect(activity.usualByHourOfDay).toHaveLength(24);
		for (const band of activity.usualByHourOfDay ?? []) {
			expect(band).toEqual({ lo: 2, hi: 2 });
		}
	});

	test("activity returns 30 zero-filled UTC days with attempts bucketed, with or without days=30", async () => {
		const id = await createTestWebhook("activity-days");
		const empty = (await (
			await app.request(`/webhooks/${id}/activity?days=30`)
		).json()) as ActivityBody;
		expect(empty.days).toHaveLength(30);
		expect(empty.days?.every((d) => d.delivered === 0 && d.failed === 0)).toBe(
			true,
		);
		const todayKey = new Date().toISOString().slice(0, 10);
		expect(empty.days?.[29]?.day).toBe(todayKey);

		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				{ webhook_id: id, outbox_id: null, attempt: 1, status_code: 200 },
				{ webhook_id: id, outbox_id: null, attempt: 1, status_code: 500 },
			])
			.execute();
		const filled = (await (
			await app.request(`/webhooks/${id}/activity?days=30`)
		).json()) as ActivityBody;
		expect(filled.days?.[29]).toEqual({
			day: todayKey,
			delivered: 1,
			failed: 1,
		});
		const legacy = (await (
			await app.request(`/webhooks/${id}/activity?days=30`)
		).json()) as ActivityBody;
		expect(legacy.days).toEqual(filled.days);
	});

	test("activity folds the hourly counts into failed, band, days and last delivery", async () => {
		const id = await createTestWebhook("activity-hourly-counts");
		const end = currentHourStart().getTime();
		const at = (hoursBack: number, offsetMs: number) =>
			new Date(end - hoursBack * 3_600_000 + offsetMs);
		const attempt = (code: number | null, dispatchedAt: Date) => ({
			webhook_id: id,
			outbox_id: null,
			attempt: 1,
			status_code: code,
			dispatched_at: dispatchedAt,
		});
		const rows = [
			// 3 hours back: 2 delivered, 3 failed (503, 404, no response).
			attempt(200, at(3, 60_000)),
			attempt(204, at(3, 120_000)),
			attempt(503, at(3, 180_000)),
			attempt(404, at(3, 240_000)),
			attempt(null, at(3, 300_000)),
			// 199 and 300 are not 2xx.
			attempt(199, at(5, 60_000)),
			attempt(300, at(5, 120_000)),
			// 10 days back, inside the 30 days and the band, outside the 168 hours.
			attempt(200, at(10 * 24, 60_000)),
			attempt(500, at(10 * 24, 120_000)),
			// 40 days back: in no window.
			attempt(200, at(40 * 24, 60_000)),
		];
		await getDb().insertInto("webhook_deliveries").values(rows).execute();

		const activity = (await (
			await app.request(`/webhooks/${id}/activity`)
		).json()) as ActivityBody;

		const hourAt = (hoursBack: number) =>
			activity.hours.find(
				(h) => h.hour === new Date(end - hoursBack * 3_600_000).toISOString(),
			);
		expect(hourAt(3)).toMatchObject({ failed: 3 });
		expect(hourAt(5)).toMatchObject({ failed: 2 });
		expect(activity.hours.reduce((n, h) => n + h.failed, 0)).toBe(5);

		const totals = activity.days.reduce(
			(sum, d) => ({
				delivered: sum.delivered + d.delivered,
				failed: sum.failed + d.failed,
			}),
			{ delivered: 0, failed: 0 },
		);
		// 40-day-old attempt is outside the 30 days.
		expect(totals).toEqual({ delivered: 3, failed: 6 });
		const dayOf = (hoursBack: number) =>
			new Date(end - hoursBack * 3_600_000).toISOString().slice(0, 10);
		expect(activity.days.find((d) => d.day === dayOf(10 * 24))).toEqual({
			day: dayOf(10 * 24),
			delivered: 1,
			failed: 1,
		});

		// Last success is the settle stamp on the webhook, not derived from attempts.
		expect(activity.lastSuccessAt).toBeNull();
		// Too sparse for a band (median attempts per hour is 0).
		expect(activity.usualByHourOfDay).toBeNull();

		// Deleting attempts, as retention does, leaves the counts alone.
		await getDb()
			.deleteFrom("webhook_deliveries")
			.where("webhook_id", "=", id)
			.execute();
		const afterDelete = (await (
			await app.request(`/webhooks/${id}/activity`)
		).json()) as ActivityBody;
		expect(afterDelete.hours).toEqual(activity.hours);
		expect(afterDelete.days).toEqual(activity.days);
		expect(afterDelete.lastSuccessAt).toBe(activity.lastSuccessAt);
	});

	test("activity rejects a days value other than 30", async () => {
		const id = await createTestWebhook("activity-days-bad");
		const res = await app.request(`/webhooks/${id}/activity?days=7`);
		expect(res.status).toBe(400);
		expect(await res.json()).toMatchObject({ code: "INVALID_DAYS" });
	});

	// ── list-wide heat data ──────────────────────────────────────────

	type HeatBody = {
		hours: string[];
		webhooks: { id: string; delivered: number[]; failed: number[] }[];
	};

	test("list activity aligns each webhook's counts to the 168 hours and zero-fills the rest", async () => {
		const busy = await createTestWebhook("heat-busy");
		const quiet = await createTestWebhook("heat-quiet");
		const hour = new Date(currentHourStart().getTime() - 3 * 3_600_000);
		const at = new Date(hour.getTime() + 60_000);
		await getDb()
			.insertInto("webhook_deliveries")
			.values([
				{
					webhook_id: busy,
					outbox_id: null,
					attempt: 1,
					status_code: 200,
					dispatched_at: at,
				},
				{
					webhook_id: busy,
					outbox_id: null,
					attempt: 1,
					status_code: 200,
					dispatched_at: at,
				},
				{
					webhook_id: busy,
					outbox_id: null,
					attempt: 1,
					status_code: 502,
					dispatched_at: at,
				},
				{
					webhook_id: busy,
					outbox_id: null,
					attempt: 2,
					status_code: null,
					dispatched_at: at,
				},
			])
			.execute();
		const res = await app.request("/webhooks/activity");
		expect(res.status).toBe(200);
		const body = (await res.json()) as HeatBody;
		expect(body.hours).toHaveLength(168);
		const index = body.hours.indexOf(hour.toISOString());
		expect(index).toBe(164);
		const busyRow = body.webhooks.find((w) => w.id === busy);
		expect(busyRow?.delivered).toHaveLength(168);
		expect(busyRow?.delivered[index]).toBe(2);
		expect(busyRow?.failed[index]).toBe(2);
		const quietRow = body.webhooks.find((w) => w.id === quiet);
		expect(quietRow?.delivered.every((n) => n === 0)).toBe(true);
		expect(quietRow?.failed.every((n) => n === 0)).toBe(true);
	});

	test("list activity leaves out another account's webhooks", async () => {
		const mine = await createTestWebhook("heat-mine");
		const theirs = await createTestWebhook("heat-theirs");
		await getDb()
			.updateTable("webhooks")
			.set({ account_id: "a5e10000-0000-4000-8000-0000000000ff" })
			.where("id", "=", theirs)
			.execute();
		const body = (await (
			await app.request("/webhooks/activity")
		).json()) as HeatBody;
		expect(body.webhooks.some((w) => w.id === mine)).toBe(true);
		expect(body.webhooks.some((w) => w.id === theirs)).toBe(false);
	});
});

describe.skipIf(SKIP)("Webhooks API pagination", () => {
	const PAGINATION_ACCOUNT_ID = "a5e10000-0000-4000-8000-000000000010";
	const app = new Hono<TestEnv>();
	const originalInstanceMode = process.env.INSTANCE_MODE;
	app.use("*", async (c, next) => {
		c.set("accountId", PAGINATION_ACCOUNT_ID);
		await next();
	});
	app.route("/webhooks", webhooksRouter);

	beforeAll(async () => {
		process.env.INSTANCE_MODE = "platform";
		process.env.SECONDLAYER_SECRETS_KEY =
			process.env.SECONDLAYER_SECRETS_KEY ??
			"0000000000000000000000000000000000000000000000000000000000000000";

		const db = getDb();
		// Clean up any leftover data for this account
		await db
			.deleteFrom("webhooks")
			.where("account_id", "=", PAGINATION_ACCOUNT_ID)
			.execute();
		await db
			.insertInto("accounts")
			.values({
				id: PAGINATION_ACCOUNT_ID,
				email: `${PAGINATION_ACCOUNT_ID}@test.local`,
			})
			.onConflict((oc) => oc.column("id").doNothing())
			.execute();

		// Seed 3 webhooks
		for (let i = 1; i <= 3; i++) {
			await app.request("/webhooks", {
				method: "POST",
				body: JSON.stringify({
					name: `page-sub-${i}`,
					triggers: [{ type: "stx_transfer" }],
					url: `https://example.com/webhook/${i}`,
				}),
			});
		}
	});

	afterAll(async () => {
		if (originalInstanceMode === undefined) {
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		} else {
			if (originalInstanceMode === undefined) delete process.env.INSTANCE_MODE;
			else process.env.INSTANCE_MODE = originalInstanceMode;
		}
		const db = getDb();
		await db
			.deleteFrom("webhooks")
			.where("account_id", "=", PAGINATION_ACCOUNT_ID)
			.execute();
		await db
			.deleteFrom("accounts")
			.where("id", "=", PAGINATION_ACCOUNT_ID)
			.execute();
	});

	test("_limit=2 returns exactly 2 rows", async () => {
		const res = await app.request("/webhooks?_limit=2");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: unknown[] };
		expect(body.data).toHaveLength(2);
	});

	test("_limit=2&_offset=2 returns the remaining 1 row", async () => {
		const res = await app.request("/webhooks?_limit=2&_offset=2");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: unknown[] };
		expect(body.data).toHaveLength(1);
	});

	test("no params returns all 3 rows (< default 50)", async () => {
		const res = await app.request("/webhooks");
		expect(res.status).toBe(200);
		const body = (await res.json()) as { data: unknown[] };
		expect(body.data).toHaveLength(3);
	});
});

describe.skipIf(SKIP)("Webhooks API dedicated scope", () => {
	const app = new Hono<TestEnv>();
	const originalInstanceMode = process.env.INSTANCE_MODE;
	app.use("*", async (c, next) => {
		c.set("tenantRole", "service");
		await next();
	});
	app.route("/webhooks", webhooksRouter);

	beforeAll(async () => {
		process.env.INSTANCE_MODE = "dedicated";
		process.env.SECONDLAYER_SECRETS_KEY =
			process.env.SECONDLAYER_SECRETS_KEY ??
			"0000000000000000000000000000000000000000000000000000000000000000";

		const db = getDb();
		await db.deleteFrom("webhook_deliveries").execute();
		await db.deleteFrom("webhook_outbox").execute();
		await db.deleteFrom("webhooks").execute();
	});

	afterAll(async () => {
		if (originalInstanceMode === undefined) {
			Reflect.deleteProperty(process.env, "INSTANCE_MODE");
		} else {
			if (originalInstanceMode === undefined) delete process.env.INSTANCE_MODE;
			else process.env.INSTANCE_MODE = originalInstanceMode;
		}
		const db = getDb();
		await db.deleteFrom("webhook_deliveries").execute();
		await db.deleteFrom("webhook_outbox").execute();
		await db.deleteFrom("webhooks").execute();
	});

	test("create uses the tenant-local empty account scope", async () => {
		const created = await app.request("/webhooks", {
			method: "POST",
			body: JSON.stringify({
				name: "dedicated-valid",
				triggers: [{ type: "stx_transfer" }],
				url: "https://example.com/webhook",
			}),
		});
		expect(created.status).toBe(201);
		const body = (await created.json()) as {
			webhook: { id: string; name: string };
		};
		expect(body.webhook.name).toBe("dedicated-valid");

		const row = await getDb()
			.selectFrom("webhooks")
			.select(["id", "account_id"])
			.where("id", "=", body.webhook.id)
			.executeTakeFirstOrThrow();
		expect(row.account_id).toBe("");
	});
});

describe("webhook mount paths", () => {
	test("GET /api/subscriptions is 404; /api/webhooks keeps auth shape", async () => {
		const { createApiApp } = await import("../src/create-app.ts");
		const app = createApiApp("oss");
		const legacy = await app.request("/api/subscriptions");
		const current = await app.request("/api/webhooks");
		expect(legacy.status).toBe(404);
		expect([200, 401]).toContain(current.status);
	});
});

describe("usual band maths", () => {
	test("nearest-rank percentile picks the ranked sample", () => {
		const values = [5, 1, 9, 3, 7, 2, 8, 4, 10, 6];
		expect(percentileNearestRank(values, 0.1)).toBe(1);
		expect(percentileNearestRank(values, 0.5)).toBe(5);
		expect(percentileNearestRank(values, 0.9)).toBe(9);
		expect(percentileNearestRank([], 0.9)).toBe(0);
	});

	test("the band ignores the current partial hour and hides when the median is below one", () => {
		const now = new Date("2026-10-15T12:34:00.000Z");
		const counts = new Map<string, number>();
		// Only the partial current hour has traffic: still no band.
		counts.set("2026-10-15T12:00:00.000Z", 50);
		expect(usualBand(counts, now)).toBeNull();
	});
});

describe.skipIf(SKIP)("webhook dead requeue UUID validation", () => {
	test("POST /:id/dead/:outboxId/requeue returns 404 on malformed outboxId instead of PG 500", async () => {
		const app = new Hono<TestEnv>();
		app.use("*", async (c, next) => {
			c.set("accountId", ACCOUNT_ID);
			await next();
		});
		app.route("/webhooks", webhooksRouter);

		const res = await app.request(
			`/webhooks/${ACCOUNT_ID}/dead/not-a-uuid/requeue`,
			{ method: "POST" },
		);
		expect(res.status).toBe(404);
	});
});
