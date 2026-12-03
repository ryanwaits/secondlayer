"use client";

import { ButtonLink, Eyebrow, Highlight } from "@/components/site";
import { type PlanChoice, startPlan } from "@/lib/account-data";
import { useAuth } from "@/lib/auth";
import {
	BUILD_TIER_LIMITS,
	CONTRACT_STATE_PLAN_MONEY_LINE_USD,
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_YEAR,
	FREE_ROWS_SHORT,
	LARGEST_STACK_POSTGRES_MB,
	PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_YEAR,
	PRODUCTION_TIER_LIMITS,
	STACK_FLOOR_USD_PER_MONTH,
	usd,
} from "@/lib/prices";
import { signInThen } from "@/lib/safe-next";
import { type ReactNode, useState } from "react";

export const PRICING_LEDE =
	"Know what changed in any Stacks contract, when, and who changed it. From block 1. Nowhere else on Stacks.";

type Interval = PlanChoice["interval"];
type PaidPlan = PlanChoice["plan"];

const count = new Intl.NumberFormat("en-US");
const dollars = (n: number) => `$${count.format(n)}`;
const perMonthOnYearly = (yearly: number) => dollars(Math.round(yearly / 12));

const CONTRACT_STATE_YEARLY_CREDIT = dollars(
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH * 12,
);

function megabytes(mb: number): string {
	return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
}

function Check() {
	return (
		<svg
			className="ck"
			viewBox="0 0 16 16"
			aria-hidden="true"
			focusable="false"
		>
			<path
				d="M3 8.5l3.2 3L13 4.5"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.7"
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

function Feature({ children }: { children: ReactNode }) {
	return (
		<li>
			<Check />
			<span>{children}</span>
		</li>
	);
}

function UpgradeButton({
	plan,
	interval,
	primary,
	label = "Upgrade",
}: {
	plan: PaidPlan;
	interval: Interval;
	primary?: boolean;
	label?: string;
}) {
	const { account } = useAuth();
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const variant = primary ? "primary" : "secondary";

	if (!account) {
		return (
			<ButtonLink href={signInThen("/account/credits")} variant={variant}>
				{label}
			</ButtonLink>
		);
	}

	async function go() {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			await startPlan({ plan, interval });
		} catch (e) {
			setError(e instanceof Error ? e.message : "Couldn't open the plan page");
			setBusy(false);
		}
	}

	return (
		<>
			<button
				type="button"
				className={`btn ${primary ? "btn-pri" : "btn-sec"}`}
				disabled={busy}
				onClick={go}
			>
				{busy ? "Opening..." : label}
			</button>
			{error ? (
				<p className="plan-error" role="alert">
					{error}
				</p>
			) : null}
		</>
	);
}

export function PlanLadder() {
	const [interval, setPeriod] = useState<Interval>("month");
	const yearly = interval === "year";

	return (
		<div className="shell">
			<div className="hero">
				<div className="hero-copy">
					<Eyebrow noun="Pricing" />
					<h1>
						Free to build. <Highlight>One plan</Highlight> to ship on contract
						state.
					</h1>
					<p className="lede">{PRICING_LEDE}</p>
				</div>
				<div className="hero-side">
					<fieldset className="seg" aria-label="Billing period">
						<button
							type="button"
							aria-pressed={!yearly}
							onClick={() => setPeriod("month")}
						>
							Monthly
						</button>
						<button
							type="button"
							aria-pressed={yearly}
							onClick={() => setPeriod("year")}
						>
							Yearly
						</button>
					</fieldset>
					<span className="save">
						Yearly: <b>two months free</b>
					</span>
				</div>
			</div>

			<div className="plans" id="plans">
				<section className="plan" aria-labelledby="plan-build">
					<div>
						<h3 id="plan-build">Build</h3>
						<p className="who">
							Prototypes, tests, side projects and agents trying things.
						</p>
					</div>
					<div>
						<div className="price">
							<span className="amt">$0</span>
							<span className="per">to start</span>
						</div>
						<div className="bill">Prepaid usage past the free allowance</div>
					</div>
					<hr className="rule" />
					<ul>
						<Feature>
							<b>{FREE_ROWS_SHORT} rows</b> free every month
						</Feature>
						<Feature>Index, Streams, Runes and decoded datasets</Feature>
						<Feature>
							Hosted Webhooks per event; Subgraphs from{" "}
							{usd(STACK_FLOOR_USD_PER_MONTH)} a month while running
						</Feature>
						<Feature>
							Proofs and <code>verify</code>, always free
						</Feature>
						<Feature>Scoped, budget-capped keys</Feature>
					</ul>
					<ButtonLink href="/signin" variant="secondary">
						Start free
					</ButtonLink>
				</section>

				<section className="plan" aria-labelledby="plan-production">
					<div>
						<h3 id="plan-production">Production</h3>
						<p className="who">
							A live app or agent fleet reading hosted data all day.
						</p>
					</div>
					<div>
						<div className="price">
							<span className="amt">
								{yearly
									? perMonthOnYearly(PRODUCTION_PLAN_USD_PER_YEAR)
									: dollars(PRODUCTION_PLAN_USD_PER_MONTH)}
							</span>
							<span className="per">/ month</span>
						</div>
						<div className="bill">
							{yearly
								? `${dollars(PRODUCTION_PLAN_USD_PER_YEAR)} billed yearly, usage on top`
								: "Usage billed on top"}
						</div>
					</div>
					<hr className="rule" />
					<ul>
						<Feature>Everything in Build</Feature>
						<Feature>
							<b>
								{count.format(PRODUCTION_TIER_LIMITS.readsPerMinute)} reads a
								minute
							</b>
							, up from {count.format(BUILD_TIER_LIMITS.readsPerMinute)}
						</Feature>
						<Feature>
							<b>
								{PRODUCTION_TIER_LIMITS.streamConnections} Streams connections
							</b>
							, up from {BUILD_TIER_LIMITS.streamConnections}
						</Feature>
						<Feature>
							Larger stack: {megabytes(PRODUCTION_TIER_LIMITS.stackPostgresMb)}{" "}
							Postgres, {megabytes(LARGEST_STACK_POSTGRES_MB)} on request
						</Feature>
						<Feature>Priority support</Feature>
					</ul>
					<UpgradeButton plan="production" interval={interval} />
				</section>

				<section
					className="plan lead"
					id="contract-state"
					aria-labelledby="plan-contract-state"
				>
					<div>
						<div className="top">
							<h3 id="plan-contract-state">Contract state</h3>
							<span className="chip">Only on Secondlayer</span>
						</div>
						<p className="who">
							Wallets, explorers and data products, and protocols holding more
							than {dollars(CONTRACT_STATE_PLAN_MONEY_LINE_USD)}.
						</p>
					</div>
					<div>
						<div className="price">
							<span className="amt">
								{yearly
									? perMonthOnYearly(CONTRACT_STATE_PLAN_USD_PER_YEAR)
									: dollars(CONTRACT_STATE_PLAN_USD_PER_MONTH)}
							</span>
							<span className="per">/ month</span>
						</div>
						<div className="bill">
							{yearly
								? `${dollars(CONTRACT_STATE_PLAN_USD_PER_YEAR)} billed yearly, ${CONTRACT_STATE_YEARLY_CREDIT} usage up front`
								: `${dollars(CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH)} of usage included each month`}
						</div>
					</div>
					<hr className="rule" />
					<ul>
						<Feature>Everything in Production</Feature>
						<Feature>
							<b>What changed in any contract, when, and who changed it</b>,
							from block 1
						</Feature>
						<Feature>On Index, Streams, Subgraphs and Webhooks</Feature>
						<Feature>State writes in the Archive</Feature>
						<Feature>State changes checkable against the state root</Feature>
						<Feature>A named contact</Feature>
					</ul>
					<UpgradeButton plan="contract_state" interval={interval} primary />
				</section>
			</div>

			<div className="custom">
				<div>
					<h3>Custom</h3>
					<p>Coverage for an ecosystem, a wholesale feed, or terms on paper.</p>
				</div>
				<ButtonLink href="/contact?from=/pricing" variant="secondary">
					Contact sales
				</ButtonLink>
			</div>
		</div>
	);
}
