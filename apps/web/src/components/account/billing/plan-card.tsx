"use client";

import { type PlanChoice, startPlan } from "@/lib/account-data";
import {
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR,
	PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR,
} from "@/lib/prices";
import type { PlanName } from "@/lib/refill";
import { useState } from "react";

const PLAN_LABELS: Record<PlanName, string> = {
	build: "Build",
	production: "Production",
	contract_state: "Contract state",
};

const OFFERS: ReadonlyArray<{
	plan: PlanChoice["plan"];
	name: string;
	detail: string;
	monthly: number;
	yearly: number;
}> = [
	{
		plan: "production",
		name: "Production",
		detail: "Higher read and stream limits, a larger hosted stack.",
		monthly: PRODUCTION_PLAN_USD_PER_MONTH,
		yearly: PRODUCTION_PLAN_USD_PER_YEAR,
	},
	{
		plan: "contract_state",
		name: "Contract state",
		detail: `Everything in Production, plus $${CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH} of usage credit each month.`,
		monthly: CONTRACT_STATE_PLAN_USD_PER_MONTH,
		yearly: CONTRACT_STATE_PLAN_USD_PER_YEAR,
	},
];

function usd(n: number): string {
	return `$${n.toLocaleString("en-US")}`;
}

export function PlanCard({ plan }: { plan: PlanName }) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	async function go(choice?: PlanChoice) {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			await startPlan(choice);
		} catch (e) {
			setError(e instanceof Error ? e.message : "Couldn't open the plan page");
			setBusy(false);
		}
	}

	return (
		<section className="dash-panel bl-panel" aria-label="Plan" id="plan">
			<div className="dash-panel-h">
				<span className="dash-label">Plan</span>
				<span className="bl-plan-current">{PLAN_LABELS[plan]}</span>
			</div>
			{plan === "build" ? (
				<div className="bl-plan-list">
					{OFFERS.map((offer) => (
						<div className="bl-plan-row" key={offer.plan}>
							<div className="bl-plan-copy">
								<b>{offer.name}</b>
								<span>{offer.detail}</span>
							</div>
							<div className="bl-plan-actions">
								<button
									type="button"
									className="acct-btn line small"
									disabled={busy}
									onClick={() => go({ plan: offer.plan, interval: "month" })}
								>
									{usd(offer.monthly)} a month
								</button>
								<button
									type="button"
									className="acct-btn line small"
									disabled={busy}
									onClick={() => go({ plan: offer.plan, interval: "year" })}
								>
									{usd(offer.yearly)} a year
								</button>
							</div>
						</div>
					))}
				</div>
			) : (
				<div className="bl-plan-row">
					<div className="bl-plan-copy">
						<span>
							Switch plan, change interval, update your card or cancel in
							Stripe.
						</span>
					</div>
					<div className="bl-plan-actions">
						<button
							type="button"
							className="acct-btn solid small"
							disabled={busy}
							onClick={() => go()}
						>
							{busy ? "Opening..." : "Manage plan"}
						</button>
					</div>
				</div>
			)}
			{error ? <p className="acct-error">{error}</p> : null}
		</section>
	);
}
