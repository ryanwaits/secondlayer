import { describe, expect, test } from "bun:test";
import type { TenantRow } from "./control-db.ts";
import type { ProvisionerConfig } from "./provisioner.ts";
import {
	type WebhookSummaryLike,
	createWebhookIncidentWatch,
	downWebhooks,
} from "./webhook-incident-watch.ts";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");

function makeTenant(accountId: string): TenantRow {
	return {
		account_id: accountId,
		acct8: accountId.replace(/-/g, "").slice(0, 8),
		state: "running",
		api_port: 20001,
		subnet_idx: 1,
		created_at: new Date(NOW),
		stopped_at: null,
		storage_cap_bytes: null,
		image_sha: null,
		image_sequence: null,
		template_sha: null,
		stop_reason: null,
		started_at: new Date(NOW),
		has_subgraphs: false,
		memory_profile: "standard",
		last_storage_sample_day: null,
		last_backup_at: null,
	};
}

function makeWebhook(index: number, down = false): WebhookSummaryLike {
	return {
		id: `wh-${index}`,
		name: `webhook-${index}`,
		status: "active",
		url: `https://receiver-${index}.example.com/hook`,
		lastSuccessAt: down
			? new Date(NOW - 30 * 60_000).toISOString()
			: new Date(NOW - 60_000).toISOString(),
		circuitOpenedAt: down ? new Date(NOW - 20 * 60_000).toISOString() : null,
		circuitFailures: down ? 10 : 0,
		createdAt: new Date(NOW - 60 * 60_000).toISOString(),
		lastError: down ? "503" : null,
	};
}

describe("createWebhookIncidentWatch", () => {
	test("paginates past 200 webhooks before posting to app-server", async () => {
		const accountId = crypto.randomUUID();
		const allWebhooks = Array.from({ length: 250 }, (_, i) =>
			makeWebhook(i, i === 225),
		);
		const fetchedUrls: string[] = [];
		const postedBodies: Array<{
			accountId: string;
			webhookIds: string[];
			down: Array<{ id: string }>;
		}> = [];

		const run = createWebhookIncidentWatch(
			{} as ProvisionerConfig,
			{ appServerUrl: "https://api.secondlayer.tools", workloadHostKey: "key" },
			{
				listTenants: async () => [makeTenant(accountId)],
				endpointFor: () => ({
					baseUrl: "http://127.0.0.1:20001",
					instanceToken: "tok",
				}),
				now: () => NOW,
				fetchImpl: async (input, init) => {
					const url = String(input);
					if (url.startsWith("http://127.0.0.1:20001/api/webhooks")) {
						fetchedUrls.push(url);
						const parsed = new URL(url);
						const limit = Number(parsed.searchParams.get("_limit"));
						const offset = Number(parsed.searchParams.get("_offset") ?? "0");
						const page = allWebhooks.slice(offset, offset + limit);
						return new Response(JSON.stringify({ data: page }), {
							status: 200,
						});
					}
					if (
						url === "https://api.secondlayer.tools/internal/webhook-incidents"
					) {
						postedBodies.push(JSON.parse(String(init?.body)));
						return new Response("{}", { status: 200 });
					}
					return new Response("not found", { status: 404 });
				},
			},
		);

		await run();

		expect(fetchedUrls).toEqual([
			"http://127.0.0.1:20001/api/webhooks?_limit=200&_offset=0",
			"http://127.0.0.1:20001/api/webhooks?_limit=200&_offset=200",
		]);
		expect(postedBodies).toHaveLength(1);
		expect(postedBodies[0]?.accountId).toBe(accountId);
		expect(postedBodies[0]?.webhookIds).toHaveLength(250);
		expect(postedBodies[0]?.down.map((d) => d.id)).toEqual(["wh-225"]);
	});

	test("skips posting when page cap is reached without a short page", async () => {
		const accountId = crypto.randomUUID();
		const fullPage = Array.from({ length: 200 }, (_, i) => makeWebhook(i));
		let tenantCalls = 0;
		let posts = 0;

		const run = createWebhookIncidentWatch(
			{} as ProvisionerConfig,
			{ appServerUrl: "https://api.secondlayer.tools", workloadHostKey: "key" },
			{
				listTenants: async () => [makeTenant(accountId)],
				endpointFor: () => ({
					baseUrl: "http://127.0.0.1:20001",
					instanceToken: "tok",
				}),
				now: () => NOW,
				maxPages: 3,
				fetchImpl: async (input) => {
					const url = String(input);
					if (url.startsWith("http://127.0.0.1:20001/api/webhooks")) {
						tenantCalls++;
						return new Response(JSON.stringify({ data: fullPage }), {
							status: 200,
						});
					}
					posts++;
					return new Response("{}", { status: 200 });
				},
			},
		);

		await run();

		expect(tenantCalls).toBe(3);
		expect(posts).toBe(0);
	});
});

describe("downWebhooks", () => {
	test("a webhook paused because the plan ended is never down, while a circuit pause with the same history is", () => {
		const failing = makeWebhook(1, true);
		const plan = { ...failing, status: "paused", pauseReason: "plan" as const };
		const circuit = {
			...failing,
			id: "wh-2",
			status: "paused",
			pauseReason: "circuit" as const,
		};
		expect(downWebhooks([plan, circuit], NOW).map((d) => d.id)).toEqual([
			"wh-2",
		]);
	});
});
