/** One account's delivery limits on a shared webhook stack, as the workload
 *  host sends them back over the meter socket. */
export interface AccountDeliveryLimit {
	held: boolean;
	inFlight: number;
	perSecond: number;
}

export type AccountAdmission =
	| { kind: "go" }
	| { kind: "held" }
	| { kind: "full" }
	| { kind: "wait"; ms: number };

interface Bucket {
	tokens: number;
	at: number;
}

/**
 * Per-account fairness on a shared webhook stack: an account out of credits
 * (or at its spend cap) is held, and every other account gets at most its
 * tier's deliveries in flight and per second, so one slow or noisy account
 * can't starve the rest. An account the host has not sent limits for yet is
 * admitted freely; the first meter push answers for every active account.
 */
export class AccountGate {
	private limits = new Map<string, AccountDeliveryLimit>();
	private readonly inFlight = new Map<string, number>();
	private readonly buckets = new Map<string, Bucket>();

	constructor(private readonly now: () => number = Date.now) {}

	setLimits(limits: Record<string, AccountDeliveryLimit>): void {
		this.limits = new Map(Object.entries(limits));
		for (const accountId of this.buckets.keys()) {
			if (!this.limits.has(accountId)) this.buckets.delete(accountId);
		}
	}

	isHeld(accountId: string): boolean {
		return this.limits.get(accountId)?.held === true;
	}

	inFlightFor(accountId: string): number {
		return this.inFlight.get(accountId) ?? 0;
	}

	admit(accountId: string): AccountAdmission {
		const limit = this.limits.get(accountId);
		if (!limit) {
			this.inFlight.set(accountId, this.inFlightFor(accountId) + 1);
			return { kind: "go" };
		}
		if (limit.held) return { kind: "held" };
		if (this.inFlightFor(accountId) >= limit.inFlight) return { kind: "full" };

		const at = this.now();
		const bucket = this.buckets.get(accountId) ?? {
			tokens: limit.perSecond,
			at,
		};
		const refilled = Math.min(
			limit.perSecond,
			bucket.tokens + ((at - bucket.at) / 1000) * limit.perSecond,
		);
		if (refilled < 1) {
			this.buckets.set(accountId, { tokens: refilled, at });
			return {
				kind: "wait",
				ms: Math.ceil(((1 - refilled) / limit.perSecond) * 1000),
			};
		}
		this.buckets.set(accountId, { tokens: refilled - 1, at });
		this.inFlight.set(accountId, this.inFlightFor(accountId) + 1);
		return { kind: "go" };
	}

	release(accountId: string): void {
		const left = this.inFlightFor(accountId) - 1;
		if (left > 0) this.inFlight.set(accountId, left);
		else this.inFlight.delete(accountId);
	}
}

export const accountGate: AccountGate = new AccountGate();
