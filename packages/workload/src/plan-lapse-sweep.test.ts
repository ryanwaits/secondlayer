import { describe, expect, test } from "bun:test";
import type { TenantRow, TenantState } from "./control-db.ts";
import { createPlanLapseSweep } from "./plan-lapse-sweep.ts";
import type { ProvisionerConfig } from "./provisioner.ts";

const SHARED = "00000000-0000-4000-8000-0000000000aa";
const SHARED_SUBGRAPHS = "00000000-0000-4000-8000-0000000000cc";
const CUSTOMER = "00000000-0000-4000-8000-0000000000bb";
const PENDING_AT = "2026-12-01T00:00:00.000Z";
const PLATFORM = { appServerUrl: "http://platform", workloadHostKey: "hk" };

function tenant(
	accountId: string,
	state: TenantState,
	port: number,
): TenantRow {
	return {
		account_id: accountId,
		acct8: accountId.slice(-8),
		state,
		api_port: port,
		subnet_idx: 1,
		created_at: new Date(0),
		stopped_at: null,
		storage_cap_bytes: null,
		image_sha: null,
		image_sequence: null,
		template_sha: null,
		stop_reason: null,
		started_at: null,
		has_subgraphs: true,
		memory_profile: "standard",
		last_storage_sample_day: null,
		last_backup_at: null,
	};
}

interface Call {
	url: string;
	headers: Record<string, string>;
	body: unknown;
}

function harness(tenants: TenantRow[], cfg: Partial<ProvisionerConfig> = {}) {
	const calls: Call[] = [];
	const sweep = createPlanLapseSweep(cfg as ProvisionerConfig, PLATFORM, {
		tenantFor: async (id) => tenants.find((t) => t.account_id === id),
		endpointFor: (t) => ({
			baseUrl: `http://127.0.0.1:${t.api_port}`,
			instanceToken: `token-${t.api_port}`,
		}),
		fetchImpl: (async (url: string, init?: RequestInit) => {
			calls.push({
				url,
				headers: Object.fromEntries(new Headers(init?.headers).entries()),
				body: init?.body ? JSON.parse(String(init.body)) : null,
			});
			if (url.endsWith("/api/webhooks/plan-lapse")) {
				return Response.json({ paused: [{ id: "wh-1", name: "state-hook" }] });
			}
			if (url.endsWith("/api/subgraphs/plan-lapse")) {
				return Response.json({
					stopped: url.includes(":3000/")
						? ["shared-state-subgraph"]
						: ["state-subgraph"],
				});
			}
			return Response.json({ cleared: true });
		}) as never,
	});
	return { calls, sweep };
}

describe("plan lapse sweep", () => {
	test("pauses webhooks on the shared stack scoped to the account, stops subgraphs on its own stack, then reports both", async () => {
		const { calls, sweep } = harness(
			[tenant(SHARED, "running", 1000), tenant(CUSTOMER, "running", 2000)],
			{ mainnetWebhookStackAccountId: SHARED },
		);
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));

		expect(calls.map((c) => c.url)).toEqual([
			"http://127.0.0.1:1000/api/webhooks/plan-lapse",
			"http://127.0.0.1:2000/api/subgraphs/plan-lapse",
			"http://platform/internal/accounts/plan-lapse",
		]);
		expect(calls[0]?.headers).toMatchObject({
			authorization: "Bearer token-1000",
			"x-secondlayer-account-id": CUSTOMER,
		});
		expect(calls[0]?.headers["x-secondlayer-account-plan"]).toBeUndefined();
		expect(calls[1]?.headers["x-secondlayer-account-id"]).toBeUndefined();
		expect(calls[2]).toMatchObject({
			headers: { authorization: "Bearer hk" },
			body: {
				account_id: CUSTOMER,
				pending_at: PENDING_AT,
				paused: [{ id: "wh-1", name: "state-hook" }],
				stopped: ["state-subgraph"],
			},
		});
	});

	test("an account with no stack of its own reports only its shared-stack webhooks", async () => {
		const { calls, sweep } = harness([tenant(SHARED, "running", 1000)], {
			mainnetWebhookStackAccountId: SHARED,
		});
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));
		expect(calls.at(-1)?.body).toMatchObject({ stopped: [] });
		expect(calls).toHaveLength(2);
	});

	test("a stopped stack is skipped and nothing is reported, so the next tick retries", async () => {
		const { calls, sweep } = harness(
			[tenant(SHARED, "running", 1000), tenant(CUSTOMER, "stopped", 2000)],
			{ mainnetWebhookStackAccountId: SHARED },
		);
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));
		expect(calls.some((c) => c.url.startsWith("http://platform"))).toBe(false);
	});

	test("without a shared stack the account's own stack handles its webhooks too", async () => {
		const { calls, sweep } = harness([tenant(CUSTOMER, "running", 2000)]);
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));
		expect(calls.map((c) => c.url)).toEqual([
			"http://127.0.0.1:2000/api/webhooks/plan-lapse",
			"http://127.0.0.1:2000/api/subgraphs/plan-lapse",
			"http://platform/internal/accounts/plan-lapse",
		]);
		expect(calls[0]?.headers["x-secondlayer-account-id"]).toBeUndefined();
	});

	test("sweeps shared subgraph stack scoped to the account when no dedicated stack exists", async () => {
		const { calls, sweep } = harness(
			[
				tenant(SHARED, "running", 1000),
				tenant(SHARED_SUBGRAPHS, "running", 3000),
			],
			{
				mainnetWebhookStackAccountId: SHARED,
				sharedSubgraphStackAccountId: SHARED_SUBGRAPHS,
			},
		);
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));

		expect(calls.map((c) => c.url)).toEqual([
			"http://127.0.0.1:1000/api/webhooks/plan-lapse",
			"http://127.0.0.1:3000/api/subgraphs/plan-lapse",
			"http://platform/internal/accounts/plan-lapse",
		]);
		expect(calls[1]?.headers).toMatchObject({
			authorization: "Bearer token-3000",
			"x-secondlayer-account-id": CUSTOMER,
		});
		expect(calls[1]?.headers["x-secondlayer-account-plan"]).toBeUndefined();
		expect(calls[2]?.body).toMatchObject({
			account_id: CUSTOMER,
			pending_at: PENDING_AT,
			stopped: ["shared-state-subgraph"],
		});
	});

	test("sweeps both shared subgraph stack and dedicated stack when both exist", async () => {
		const { calls, sweep } = harness(
			[
				tenant(SHARED, "running", 1000),
				tenant(SHARED_SUBGRAPHS, "running", 3000),
				tenant(CUSTOMER, "running", 2000),
			],
			{
				mainnetWebhookStackAccountId: SHARED,
				sharedSubgraphStackAccountId: SHARED_SUBGRAPHS,
			},
		);
		await sweep(new Map([[CUSTOMER, PENDING_AT]]));

		expect(calls.map((c) => c.url)).toEqual([
			"http://127.0.0.1:1000/api/webhooks/plan-lapse",
			"http://127.0.0.1:3000/api/subgraphs/plan-lapse",
			"http://127.0.0.1:2000/api/subgraphs/plan-lapse",
			"http://platform/internal/accounts/plan-lapse",
		]);
		expect(calls[1]?.headers["x-secondlayer-account-id"]).toBe(CUSTOMER);
		expect(calls[2]?.headers["x-secondlayer-account-id"]).toBeUndefined();
		expect(calls[3]?.body).toMatchObject({
			stopped: ["shared-state-subgraph", "state-subgraph"],
		});
	});

	test("skips reporting when shared subgraph stack is stopped or missing so next tick retries", async () => {
		const stopped = harness(
			[
				tenant(SHARED, "running", 1000),
				tenant(SHARED_SUBGRAPHS, "stopped", 3000),
			],
			{
				mainnetWebhookStackAccountId: SHARED,
				sharedSubgraphStackAccountId: SHARED_SUBGRAPHS,
			},
		);
		await stopped.sweep(new Map([[CUSTOMER, PENDING_AT]]));
		expect(stopped.calls.some((c) => c.url.startsWith("http://platform"))).toBe(
			false,
		);

		const missing = harness([tenant(SHARED, "running", 1000)], {
			mainnetWebhookStackAccountId: SHARED,
			sharedSubgraphStackAccountId: SHARED_SUBGRAPHS,
		});
		await missing.sweep(new Map([[CUSTOMER, PENDING_AT]]));
		expect(missing.calls.some((c) => c.url.startsWith("http://platform"))).toBe(
			false,
		);
	});
});
