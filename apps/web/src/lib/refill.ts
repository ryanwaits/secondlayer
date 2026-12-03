export type Refill = {
	belowUsd: number | null;
	packUsd: number | null;
	lastAt: string | null;
};

export type RefillSetting = { belowUsd: number; packUsd: number };

export const REFILL_DEFAULT: RefillSetting = { belowUsd: 5, packUsd: 25 };

const REFILL_BELOW_MAX_USD = 1000;

export function refillSetting(
	refill: Refill | null | undefined,
): RefillSetting | null {
	if (refill?.belowUsd == null || refill.packUsd == null) return null;
	return { belowUsd: refill.belowUsd, packUsd: refill.packUsd };
}

export function withRefillPack(
	current: RefillSetting,
	packUsd: number,
): RefillSetting {
	return { packUsd, belowUsd: Math.min(current.belowUsd, packUsd) };
}

export function parseRefillBelow(text: string): number | null {
	const trimmed = text.trim().replace(/^\$/, "");
	if (!/^\d+$/.test(trimmed)) return null;
	const value = Number(trimmed);
	return value >= 1 && value <= REFILL_BELOW_MAX_USD ? value : null;
}

export function refillBelowError(
	belowUsd: number | null,
	packUsd: number,
): string | null {
	if (belowUsd === null) return "Set a whole-dollar amount from $1";
	if (belowUsd > packUsd) return `Refill below at most the $${packUsd} pack`;
	return null;
}

export function refillSummary(
	setting: RefillSetting | null,
	cardOnFile: boolean,
): string {
	if (!setting) {
		return cardOnFile
			? "Off. Charges the card from your last top-up when the balance runs low."
			: "Add credits once to save a card, then turn this on.";
	}
	return `Buys $${setting.packUsd} when the balance drops under $${setting.belowUsd}. Checked every 2 minutes.`;
}

export type PlanName = "build" | "production" | "contract_state";

export type BillingStatusResponse = {
	stripeCustomerId: string | null;
	plan?: PlanName;
	creditsUsdMicros: string;
	creditsSpentThisMonthUsdMicros: string;
	refill?: Refill;
};

export function billingFromStatus(status: BillingStatusResponse): {
	creditsUsdMicros: string;
	spentThisMonthUsdMicros: string;
	refill: Refill | null;
	cardOnFile: boolean;
	plan: PlanName;
} {
	return {
		plan: status.plan ?? "build",
		creditsUsdMicros: status.creditsUsdMicros,
		spentThisMonthUsdMicros: status.creditsSpentThisMonthUsdMicros,
		refill: status.refill ?? null,
		cardOnFile: status.stripeCustomerId != null,
	};
}
