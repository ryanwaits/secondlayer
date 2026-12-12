"use client";

import { ButtonLink } from "@/components/site";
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
	SHARED_SUBGRAPH_LIMITS,
	SHARED_SUBGRAPH_STORAGE_MB,
} from "@/lib/prices";
import { signInThen } from "@/lib/safe-next";
import { useState } from "react";

export const PRICING_LEDE =
	"Know what changed in any Stacks contract, when, and who changed it. From block 1.";

type Interval = PlanChoice["interval"];
type PaidPlan = PlanChoice["plan"];

const count = new Intl.NumberFormat("en-US");
const dollars = (n: number) => `$${count.format(n)}`;
const perMonthOnYearly = (yearly: number) => dollars(Math.round(yearly / 12));

const PLAN_CREDIT = dollars(CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH);

function megabytes(mb: number): string {
	return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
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

type Spec = {
	freeRows: string;
	reads: number;
	stack: string;
};

function SpecCells({ spec }: { spec: Spec }) {
	return (
		<>
			<td data-label="Free rows">{spec.freeRows}</td>
			<td data-label="Reads a minute">{count.format(spec.reads)}</td>
			<td data-label="Stack Postgres">{spec.stack}</td>
		</>
	);
}

function Price({ amount, bill }: { amount: string; bill?: string }) {
	return (
		<td className="cost">
			<div className="price">
				<span className="amt">{amount}</span>
				{bill ? <span className="per">/ mo</span> : null}
			</div>
			{bill ? <div className="bill">{bill}</div> : null}
		</td>
	);
}

export function PlanLadder() {
	const [interval, setPeriod] = useState<Interval>("month");
	const yearly = interval === "year";

	return (
		<div className="shell">
			<div className="hero">
				<div className="hero-copy">
					<h1>Free to build. One plan to ship on contract state.</h1>
					<p className="lede">{PRICING_LEDE}</p>
				</div>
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
			</div>

			<div className="plans" id="plans">
				<table>
					<thead>
						<tr>
							<th scope="col">Plan</th>
							<th scope="col">Price</th>
							<th scope="col">Free rows</th>
							<th scope="col">Reads / min</th>
							<th scope="col">Stack</th>
							<th scope="col">
								<span className="sr-only">Choose</span>
							</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">
								<h3>Build</h3>
								<p className="who">Prototypes, agents and side projects.</p>
							</th>
							<Price amount="$0" />
							<SpecCells
								spec={{
									freeRows: `${FREE_ROWS_SHORT} / month`,
									reads: BUILD_TIER_LIMITS.readsPerMinute,
									stack: `Shared (${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} up to ${megabytes(SHARED_SUBGRAPH_STORAGE_MB)}), or ${megabytes(BUILD_TIER_LIMITS.stackPostgresMb)} dedicated`,
								}}
							/>
							<td className="act">
								<ButtonLink href="/signin" variant="secondary">
									Start free
								</ButtonLink>
							</td>
						</tr>
						<tr>
							<th scope="row">
								<h3>Production</h3>
								<p className="who">A live app reading hosted data all day.</p>
							</th>
							<Price
								amount={
									yearly
										? perMonthOnYearly(PRODUCTION_PLAN_USD_PER_YEAR)
										: dollars(PRODUCTION_PLAN_USD_PER_MONTH)
								}
								bill={
									yearly
										? `${dollars(PRODUCTION_PLAN_USD_PER_YEAR)} billed yearly`
										: "Usage on top"
								}
							/>
							<SpecCells
								spec={{
									freeRows: `${FREE_ROWS_SHORT} / month`,
									reads: PRODUCTION_TIER_LIMITS.readsPerMinute,
									stack: megabytes(PRODUCTION_TIER_LIMITS.stackPostgresMb),
								}}
							/>
							<td className="act">
								<UpgradeButton plan="production" interval={interval} />
							</td>
						</tr>
						<tr className="lead" id="contract-state">
							<th scope="row">
								<h3>Contract state</h3>
								<p className="who">
									Wallets, explorers and protocols holding over{" "}
									{dollars(CONTRACT_STATE_PLAN_MONEY_LINE_USD)}.
								</p>
							</th>
							<Price
								amount={
									yearly
										? perMonthOnYearly(CONTRACT_STATE_PLAN_USD_PER_YEAR)
										: dollars(CONTRACT_STATE_PLAN_USD_PER_MONTH)
								}
								bill={
									yearly
										? `${dollars(CONTRACT_STATE_PLAN_USD_PER_YEAR)} billed yearly`
										: `${PLAN_CREDIT} usage included`
								}
							/>
							<SpecCells
								spec={{
									freeRows: `${FREE_ROWS_SHORT} + ${PLAN_CREDIT} usage`,
									reads: PRODUCTION_TIER_LIMITS.readsPerMinute,
									stack: `${megabytes(PRODUCTION_TIER_LIMITS.stackPostgresMb)}, ${megabytes(LARGEST_STACK_POSTGRES_MB)} on request`,
								}}
							/>
							<td className="act">
								<UpgradeButton
									plan="contract_state"
									interval={interval}
									primary
								/>
							</td>
						</tr>
					</tbody>
				</table>
			</div>

			<div className="custom">
				<p>
					<b>Custom</b>
					Coverage for an ecosystem, a wholesale feed, or terms on paper.
				</p>
				<ButtonLink href="/contact?from=/pricing" variant="secondary">
					Contact sales
				</ButtonLink>
			</div>
		</div>
	);
}
