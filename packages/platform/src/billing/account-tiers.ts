import type { AccountTier } from "@secondlayer/shared/db";

export const STACK_MEMORY_PROFILES = ["standard", "large", "xl"] as const;
export type StackMemoryProfile = (typeof STACK_MEMORY_PROFILES)[number];

export type AccountTierLimits = {
	gatewayReadsPerMin: number;
	streamConnections: number;
	stackMemory: StackMemoryProfile;
	webhooks: number;
	webhookDeliveriesPerSecond: number;
	webhookDeliveriesInFlight: number;
};

export const ACCOUNT_TIER_LIMITS: Record<AccountTier, AccountTierLimits> = {
	standard: {
		gatewayReadsPerMin: 600,
		streamConnections: 3,
		stackMemory: "standard",
		webhooks: 100,
		webhookDeliveriesPerSecond: 50,
		webhookDeliveriesInFlight: 10,
	},
	production: {
		gatewayReadsPerMin: 3_000,
		streamConnections: 25,
		stackMemory: "large",
		webhooks: 1_000,
		webhookDeliveriesPerSecond: 200,
		webhookDeliveriesInFlight: 40,
	},
	production_xl: {
		gatewayReadsPerMin: 3_000,
		streamConnections: 25,
		stackMemory: "xl",
		webhooks: 1_000,
		webhookDeliveriesPerSecond: 200,
		webhookDeliveriesInFlight: 40,
	},
};

export const STACK_MEMORY_LIMITS: Record<
	StackMemoryProfile,
	{ postgres: string; app: string }
> = {
	standard: { postgres: "192m", app: "512m" },
	large: { postgres: "1g", app: "1g" },
	xl: { postgres: "4g", app: "2g" },
};

export function accountTierLimits(
	tier: string | null | undefined,
): AccountTierLimits {
	return (
		ACCOUNT_TIER_LIMITS[tier as AccountTier] ?? ACCOUNT_TIER_LIMITS.standard
	);
}

export function isStackMemoryProfile(
	value: unknown,
): value is StackMemoryProfile {
	return (STACK_MEMORY_PROFILES as readonly unknown[]).includes(value);
}
