import { accountTierLimits } from "@secondlayer/platform/billing/account-tiers";
import { logger } from "@secondlayer/shared";
import type { DeliveryLimitWire, SharedStackSockets } from "./meters.ts";
import {
	type CheckCreditsOk,
	type CreditsStatus,
	type SharedStackConfig,
	inRefillGrace,
	isMainnetWebhookStackAccount,
	isTestnetStackAccount,
} from "./provisioner.ts";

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
	private readonly statuses = new Map<string, CreditsStatus>();
	private seen = new Set<string>();
	private refreshing: Promise<void> | null = null;
	private refreshAgain = false;

	constructor(
		private readonly cfg: SharedStackConfig,
		private readonly checkCreditsOk: CheckCreditsOk,
		private readonly now: () => number = Date.now,
	) {}

	attributionFor(stackAccountId: string): "per_account" | "stack" | null {
		if (isMainnetWebhookStackAccount(this.cfg, stackAccountId)) {
			return "per_account";
		}
		if (isTestnetStackAccount(this.cfg, stackAccountId)) return "stack";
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

	planLapses(): Map<string, string> {
		const out = new Map<string, string>();
		for (const [accountId, status] of this.statuses) {
			if (status.planLapsePendingAt) {
				out.set(accountId, status.planLapsePendingAt);
			}
		}
		return out;
	}

	observe = (accountIds: string[]): void => {
		const fresh = accountIds.some((accountId) => !this.seen.has(accountId));
		this.seen = new Set(accountIds);
		for (const accountId of this.statuses.keys()) {
			if (!this.seen.has(accountId)) this.statuses.delete(accountId);
		}
		if (fresh) void this.refresh();
	};

	async refresh(): Promise<void> {
		if (this.refreshing) {
			this.refreshAgain = true;
			return this.refreshing;
		}
		const accountIds = [...this.seen];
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
