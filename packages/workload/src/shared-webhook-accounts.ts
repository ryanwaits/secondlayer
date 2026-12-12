import {
	accountTierLimits,
	isStackMemoryProfile,
} from "@secondlayer/platform/billing/account-tiers";
import { logger } from "@secondlayer/shared";
import type { FetchLike } from "./fetch-like.ts";
import type {
	DeliveryLimitWire,
	SharedStackSockets,
	SubgraphAccountLimitWire,
} from "./meters.ts";
import {
	type CreditsStatus,
	type SharedStackConfig,
	inRefillGrace,
	isMainnetWebhookStackAccount,
	isSharedSubgraphStackAccount,
	isTestnetStackAccount,
} from "./provisioner.ts";

export interface SharedAccountStatus extends CreditsStatus {
	readOk?: boolean;
	readStopReason?: "credits" | "cap" | null;
}

export type CheckSharedAccountCredits = (
	accountIds: string[],
) => Promise<Record<string, SharedAccountStatus>>;

export function parseSharedAccountStatus(value: unknown): SharedAccountStatus {
	if (typeof value === "boolean") {
		return {
			ok: value,
			reason: value ? null : "credits",
			readOk: value,
			readStopReason: value ? null : "credits",
		};
	}
	const entry = value as {
		ok?: unknown;
		reason?: unknown;
		read_ok?: unknown;
		read_stop_reason?: unknown;
		grace_until?: unknown;
		memory_profile?: unknown;
		account_tier?: unknown;
		plan_lapse_pending_at?: unknown;
	} | null;
	const ok = entry?.ok === true;
	const reason = ok ? null : entry?.reason === "cap" ? "cap" : "credits";
	const readOk = typeof entry?.read_ok === "boolean" ? entry.read_ok : ok;
	const readStopReason = readOk
		? null
		: entry?.read_stop_reason === "cap"
			? "cap"
			: entry?.read_stop_reason === "credits"
				? "credits"
				: reason;
	const graceUntil =
		!ok && reason === "credits" && typeof entry?.grace_until === "string"
			? new Date(entry.grace_until)
			: null;
	return {
		ok,
		reason,
		readOk,
		readStopReason,
		...(isStackMemoryProfile(entry?.memory_profile)
			? { memoryProfile: entry.memory_profile }
			: {}),
		...(typeof entry?.account_tier === "string"
			? { accountTier: entry.account_tier }
			: {}),
		...(typeof entry?.plan_lapse_pending_at === "string"
			? { planLapsePendingAt: entry.plan_lapse_pending_at }
			: {}),
		...(graceUntil && !Number.isNaN(graceUntil.getTime())
			? { graceUntil }
			: {}),
	};
}

export function makeCheckSharedAccountCredits(
	hostedApiUrl: string,
	workloadHostKey: string,
	fetchImpl: FetchLike = fetch,
	batchSize = 500,
): CheckSharedAccountCredits {
	return async (
		accountIds: string[],
	): Promise<Record<string, SharedAccountStatus>> => {
		const out: Record<string, SharedAccountStatus> = {};
		for (let i = 0; i < accountIds.length; i += batchSize) {
			const chunk = accountIds.slice(i, i + batchSize);
			const res = await fetchImpl(
				`${hostedApiUrl.replace(/\/+$/, "")}/internal/accounts/credits`,
				{
					method: "POST",
					headers: {
						"content-type": "application/json",
						authorization: `Bearer ${workloadHostKey}`,
					},
					body: JSON.stringify({ account_ids: chunk }),
				},
			);
			if (!res.ok) {
				throw new Error(`check credits failed: ${res.status}`);
			}
			const body = (await res.json()) as Record<string, unknown>;
			for (const [id, value] of Object.entries(body)) {
				out[id] = parseSharedAccountStatus(value);
			}
		}
		return out;
	};
}

export function subgraphLimitFor(
	status: SharedAccountStatus | undefined,
): SubgraphAccountLimitWire {
	if (!status) {
		return { paused: false, pause_code: null };
	}
	const readOk = status.readOk ?? status.ok;
	if (readOk) {
		return { paused: false, pause_code: null };
	}
	const stopReason = status.readStopReason ?? status.reason;
	return {
		paused: true,
		pause_code:
			stopReason === "cap" ? "spend_cap_reached" : "insufficient_credits",
	};
}

export function deliveryLimitFor(
	status: CreditsStatus | undefined,
	billed: boolean,
	now: number,
): DeliveryLimitWire {
	const tier = accountTierLimits(status?.accountTier);
	return {
		held:
			billed &&
			status !== undefined &&
			!status.ok &&
			!inRefillGrace(status, now),
		in_flight: tier.webhookDeliveriesInFlight,
		per_second: tier.webhookDeliveriesPerSecond,
	};
}

/**
 * The accounts whose webhooks live on the shared mainnet stack, as its
 * emitter reports them, and their credit standing. Refreshed with the 5-minute
 * credits poll, and at once for an account seen for the first time, so an
 * account out of credits or at its spend cap is held on the stack the way its
 * own stack used to be stopped.
 */
export class SharedWebhookAccounts implements SharedStackSockets {
	private readonly statuses = new Map<string, SharedAccountStatus>();
	private webhookSeen = new Set<string>();
	private subgraphSeen = new Set<string>();
	private refreshing: Promise<void> | null = null;
	private refreshAgain = false;

	constructor(
		private readonly cfg: SharedStackConfig,
		private readonly checkCreditsOk: CheckSharedAccountCredits,
		private readonly now: () => number = Date.now,
	) {}

	attributionFor(stackAccountId: string): "per_account" | "stack" | null {
		if (isMainnetWebhookStackAccount(this.cfg, stackAccountId)) {
			return "per_account";
		}
		if (isTestnetStackAccount(this.cfg, stackAccountId)) return "stack";
		return null;
	}

	subgraphAttributionFor(stackAccountId: string): "per_account" | null {
		if (isSharedSubgraphStackAccount(this.cfg, stackAccountId)) {
			return "per_account";
		}
		return null;
	}

	limitsFor(
		accountIds: string[],
		billed: boolean,
	): Record<string, DeliveryLimitWire> {
		const at = this.now();
		return Object.fromEntries(
			accountIds.map((accountId) => [
				accountId,
				deliveryLimitFor(this.statuses.get(accountId), billed, at),
			]),
		);
	}

	subgraphLimitsFor(
		accountIds: string[],
	): Record<string, SubgraphAccountLimitWire> {
		return Object.fromEntries(
			accountIds.map((accountId) => [
				accountId,
				subgraphLimitFor(this.statuses.get(accountId)),
			]),
		);
	}

	planLapses(): Map<string, string> {
		const out = new Map<string, string>();
		for (const [accountId, status] of this.statuses) {
			if (status.planLapsePendingAt) {
				out.set(accountId, status.planLapsePendingAt);
			}
		}
		return out;
	}

	private pruneUnseen(): void {
		for (const accountId of this.statuses.keys()) {
			if (
				!this.webhookSeen.has(accountId) &&
				!this.subgraphSeen.has(accountId)
			) {
				this.statuses.delete(accountId);
			}
		}
	}

	observe = (accountIds: string[]): void => {
		const fresh = accountIds.some(
			(accountId) =>
				!this.webhookSeen.has(accountId) && !this.subgraphSeen.has(accountId),
		);
		this.webhookSeen = new Set(accountIds);
		this.pruneUnseen();
		if (fresh) void this.refresh();
	};

	observeSubgraphAccounts = (accountIds: string[]): void => {
		const fresh = accountIds.some(
			(accountId) =>
				!this.webhookSeen.has(accountId) && !this.subgraphSeen.has(accountId),
		);
		this.subgraphSeen = new Set(accountIds);
		this.pruneUnseen();
		if (fresh) void this.refresh();
	};

	async refresh(): Promise<void> {
		if (this.refreshing) {
			this.refreshAgain = true;
			return this.refreshing;
		}
		const accountIds = [
			...new Set([...this.webhookSeen, ...this.subgraphSeen]),
		];
		if (accountIds.length === 0) return;
		this.refreshing = this.checkCreditsOk(accountIds)
			.then((statuses) => {
				for (const accountId of accountIds) {
					const status = statuses[accountId];
					if (status) this.statuses.set(accountId, status);
				}
			})
			.catch((err) => {
				logger.error("workload.shared_webhooks.refresh_failed", {
					accounts: accountIds.length,
					error: err instanceof Error ? err.message : String(err),
				});
			})
			.finally(() => {
				this.refreshing = null;
				if (this.refreshAgain) {
					this.refreshAgain = false;
					void this.refresh();
				}
			});
		return this.refreshing;
	}
}
