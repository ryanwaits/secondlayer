import { logger } from "@secondlayer/shared";
import { type TenantRow, getTenant } from "./control-db.ts";
import type { FetchLike } from "./fetch-like.ts";
import {
	type TenantEndpoint,
	tenantEndpoint as realTenantEndpoint,
} from "./processor-watch.ts";
import { type ProvisionerConfig, isSharedStackAccount } from "./provisioner.ts";

const STACK_TIMEOUT_MS = 30_000;
const ACCOUNT_SCOPE_HEADER = "x-secondlayer-account-id";

export interface PlanLapseSweepDeps {
	fetchImpl?: FetchLike;
	tenantFor?: (accountId: string) => Promise<TenantRow | undefined>;
	endpointFor?: (tenant: TenantRow) => TenantEndpoint | null;
}

type StackTarget = { endpoint: TenantEndpoint; scope?: string } | "none";

export function createPlanLapseSweep(
	cfg: ProvisionerConfig,
	platform: { appServerUrl: string; workloadHostKey: string },
	deps: PlanLapseSweepDeps = {},
): (lapses: Map<string, string>) => Promise<void> {
	const doFetch: FetchLike = deps.fetchImpl ?? fetch;
	const tenantFor = deps.tenantFor ?? ((id) => getTenant(cfg.db, id));
	const endpointFor =
		deps.endpointFor ?? ((tenant) => realTenantEndpoint(cfg, tenant));
	const reportUrl = `${platform.appServerUrl.replace(/\/+$/, "")}/internal/accounts/plan-lapse`;

	async function stackOf(accountId: string): Promise<StackTarget> {
		const tenant = await tenantFor(accountId);
		if (!tenant || tenant.state === "destroyed") return "none";
		if (tenant.state !== "running") {
			throw new Error(`stack ${tenant.state}`);
		}
		const endpoint = endpointFor(tenant);
		if (!endpoint) throw new Error("stack endpoint unknown");
		return { endpoint };
	}

	async function webhookStackOf(accountId: string): Promise<StackTarget> {
		const shared = cfg.mainnetWebhookStackAccountId;
		if (!shared) return stackOf(accountId);
		const target = await stackOf(shared);
		if (target === "none") throw new Error("shared stack missing");
		return { ...target, scope: accountId };
	}

	async function sharedSubgraphStackOf(
		accountId: string,
	): Promise<StackTarget> {
		const shared = cfg.sharedSubgraphStackAccountId;
		if (!shared) return "none";
		const target = await stackOf(shared);
		if (target === "none") throw new Error("shared subgraph stack missing");
		return { ...target, scope: accountId };
	}

	async function callStack<T>(
		target: StackTarget,
		path: string,
		empty: T,
	): Promise<T> {
		if (target === "none") return empty;
		const res = await doFetch(`${target.endpoint.baseUrl}${path}`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${target.endpoint.instanceToken}`,
				...(target.scope ? { [ACCOUNT_SCOPE_HEADER]: target.scope } : {}),
			},
			signal: AbortSignal.timeout(STACK_TIMEOUT_MS),
		});
		if (!res.ok) throw new Error(`${path} ${res.status}`);
		return (await res.json()) as T;
	}

	async function sweepAccount(
		accountId: string,
		pendingAt: string,
	): Promise<void> {
		const { paused } = await callStack(
			await webhookStackOf(accountId),
			"/api/webhooks/plan-lapse",
			{ paused: [] as { id: string; name: string }[] },
		);
		const { stopped: sharedStopped } = await callStack(
			await sharedSubgraphStackOf(accountId),
			"/api/subgraphs/plan-lapse",
			{ stopped: [] as string[] },
		);
		const { stopped: dedicatedStopped } = await callStack(
			await stackOf(accountId),
			"/api/subgraphs/plan-lapse",
			{ stopped: [] as string[] },
		);
		const stopped = [...new Set([...sharedStopped, ...dedicatedStopped])];
		const res = await doFetch(reportUrl, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${platform.workloadHostKey}`,
			},
			body: JSON.stringify({
				account_id: accountId,
				pending_at: pendingAt,
				paused,
				stopped,
			}),
			signal: AbortSignal.timeout(STACK_TIMEOUT_MS),
		});
		if (!res.ok) throw new Error(`plan lapse report ${res.status}`);
		logger.info("workload.plan_lapse.swept", {
			accountId,
			paused: paused.length,
			stopped: stopped.length,
		});
	}

	return async (lapses) => {
		for (const [accountId, pendingAt] of lapses) {
			if (isSharedStackAccount(cfg, accountId)) continue;
			try {
				await sweepAccount(accountId, pendingAt);
			} catch (err) {
				logger.warn("workload.plan_lapse.sweep_failed", {
					accountId,
					error: err instanceof Error ? err.message : String(err),
				});
			}
		}
	};
}
