import { JsonLd } from "@/components/json-ld";
import {
	ButtonLink,
	CloseBand,
	Eyebrow,
	Faq,
	Highlight,
} from "@/components/site";
import { socialMeta } from "@/lib/og";
import {
	BUILD_TIER_LIMITS,
	CONTRACT_STATE_PLAN_MONEY_LINE_USD,
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	FREE_ROWS_SHORT,
	FREE_SUBGRAPH_READS_PER_MONTH,
	HOURS_PER_MONTH,
	LARGEST_STACK_POSTGRES_MB,
	MEMORY_USD_PER_GB_HOUR,
	PRODUCTION_PLAN_USD_PER_MONTH,
	PRODUCTION_TIER_LIMITS,
	REFILL_STACK_GRACE_HOURS,
	ROWS_VOLUME_BREAK_USD,
	ROW_USD_PER_M,
	ROW_USD_PER_M_VOLUME,
	STACK_FLOOR_USD_PER_MONTH,
	STORAGE_USD_PER_GB_MONTH,
	SUBGRAPH_READ_USD_PER_M,
	WEBHOOK_USD_PER_M,
	usd,
} from "@/lib/prices";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { PRICING_LEDE, PlanLadder } from "./plan-ladder";

export const metadata: Metadata = socialMeta({
	title: "Pricing: free to build, one plan for contract state",
	description: PRICING_LEDE,
	image: "/og/pricing.png",
	path: "/pricing",
});

const PRICING_JSON_LD = {
	"@context": "https://schema.org",
	"@type": "SoftwareApplication",
	name: "secondlayer",
	applicationCategory: "DeveloperApplication",
	operatingSystem: "Web",
	url: "https://www.secondlayer.tools/pricing",
	offers: [
		{
			"@type": "Offer",
			name: "Build",
			price: "0",
			priceCurrency: "USD",
		},
		{
			"@type": "Offer",
			name: "Production plan",
			price: String(PRODUCTION_PLAN_USD_PER_MONTH),
			priceCurrency: "USD",
		},
		{
			"@type": "Offer",
			name: "Contract state plan",
			price: String(CONTRACT_STATE_PLAN_USD_PER_MONTH),
			priceCurrency: "USD",
		},
	],
};

const count = new Intl.NumberFormat("en-US");
const dollars = (n: number) => `$${count.format(n)}`;
const MEMORY_USD_PER_GB_MONTH = Math.round(
	MEMORY_USD_PER_GB_HOUR * HOURS_PER_MONTH,
);
const STACK_FLOOR = usd(STACK_FLOOR_USD_PER_MONTH);
const FREE_ROWS_LABEL = `${FREE_ROWS_SHORT} rows`;
const MONEY_LINE = dollars(CONTRACT_STATE_PLAN_MONEY_LINE_USD);
const PLAN_CREDIT = dollars(CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH);

function megabytes(mb: number): string {
	return mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`;
}

function Mark() {
	return (
		<svg
			className="ck"
			viewBox="0 0 16 16"
			role="img"
			aria-label="Included"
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

function Absent() {
	return (
		<span className="no" role="img" aria-label="Not included">
			—
		</span>
	);
}

type Cell = ReactNode;
type CompareRow =
	| { group: string }
	| { label: string; cells: readonly [Cell, Cell, Cell] };

const COMPARE: readonly CompareRow[] = [
	{ group: "Data" },
	{
		label: "Rows free each month",
		cells: [
			FREE_ROWS_SHORT,
			FREE_ROWS_SHORT,
			`${FREE_ROWS_SHORT} + ${PLAN_CREDIT} usage`,
		],
	},
	{
		label: "Index, Streams, Runes, decoded datasets",
		cells: [<Mark key="a" />, <Mark key="b" />, <Mark key="c" />],
	},
	{
		label: "Contract state from block 1",
		cells: [<Absent key="a" />, <Absent key="b" />, <Mark key="c" />],
	},
	{
		label: "Proofs and verify",
		cells: [<Mark key="a" />, <Mark key="b" />, <Mark key="c" />],
	},
	{
		label: "Archive blocks, transactions, events",
		cells: [<Mark key="a" />, <Mark key="b" />, <Mark key="c" />],
	},
	{
		label: "Archive state writes",
		cells: [<Absent key="a" />, <Absent key="b" />, <Mark key="c" />],
	},
	{ group: "Hosting" },
	{
		label: "Hosted Subgraphs and Webhooks",
		cells: [<Mark key="a" />, <Mark key="b" />, <Mark key="c" />],
	},
	{
		label: "Stack Postgres",
		cells: [
			megabytes(BUILD_TIER_LIMITS.stackPostgresMb),
			megabytes(PRODUCTION_TIER_LIMITS.stackPostgresMb),
			`${megabytes(PRODUCTION_TIER_LIMITS.stackPostgresMb)}, ${megabytes(LARGEST_STACK_POSTGRES_MB)} on request`,
		],
	},
	{ group: "Limits" },
	{
		label: "Reads a minute",
		cells: [
			count.format(BUILD_TIER_LIMITS.readsPerMinute),
			count.format(PRODUCTION_TIER_LIMITS.readsPerMinute),
			count.format(PRODUCTION_TIER_LIMITS.readsPerMinute),
		],
	},
	{
		label: "Streams connections",
		cells: [
			String(BUILD_TIER_LIMITS.streamConnections),
			String(PRODUCTION_TIER_LIMITS.streamConnections),
			String(PRODUCTION_TIER_LIMITS.streamConnections),
		],
	},
	{ group: "Support" },
	{
		label: "Help",
		cells: ["Docs", "Priority", "Named contact"],
	},
	{
		label: "Commercial use of contract state",
		cells: [<Absent key="a" />, <Absent key="b" />, <Mark key="c" />],
	},
];

const USAGE: readonly {
	meter: string;
	price: string;
	note: ReactNode;
}[] = [
	{
		meter: "Rows delivered",
		price: `${usd(ROW_USD_PER_M)} / 1M`,
		note: `${usd(ROW_USD_PER_M_VOLUME)} / 1M once rows cost ${usd(ROWS_VOLUME_BREAK_USD)} in a month. Block headers never billed.`,
	},
	{
		meter: "Subgraph reads",
		price: `${usd(SUBGRAPH_READ_USD_PER_M)} / 1M`,
		note: `First ${count.format(FREE_SUBGRAPH_READS_PER_MONTH)} each month free. Dashboard reads free.`,
	},
	{
		meter: "Webhook events",
		price: `${usd(WEBHOOK_USD_PER_M)} / 1M`,
		note: "Retries free.",
	},
	{
		meter: "Stack memory",
		price: `~${usd(MEMORY_USD_PER_GB_MONTH)} / GB-month`,
		note: `${STACK_FLOOR} a month minimum with subgraphs. Webhooks need no stack. A stopped stack bills storage only.`,
	},
	{
		meter: "Stack storage",
		price: `~${usd(STORAGE_USD_PER_GB_MONTH)} / GB-month`,
		note: "Billed daily.",
	},
];

const FAQ_ITEMS = [
	{
		q: "Do I need the Contract state plan to build on it?",
		a: `No. Building and testing on contract state bill like any other rows on Build. You need the plan when a shipped product shows people what changed in a contract, or when a protocol holding more than ${MONEY_LINE} runs on it.`,
	},
	{
		q: "What happens when I hit my cap?",
		a: (
			<>
				Every charge stops. Reads past your free {FREE_ROWS_LABEL} answer{" "}
				<code>402 spend_cap_reached</code>, webhooks hold their deliveries and
				your stack stops within minutes, until next month or until you raise the
				cap. When an auto-refill fails, a stack keeps running for{" "}
				{REFILL_STACK_GRACE_HOURS} hours.
			</>
		),
	},
	{
		q: "What if a plan charge is refunded?",
		a: "A refund takes back that charge's included usage in the same proportion. Money you topped up yourself is never touched.",
	},
	{
		q: "Does any plan change self-host?",
		a: "No. The whole runtime stays MIT licensed and free. You run the node that records contract state yourself.",
	},
	{
		q: "Can an agent hold a key?",
		a: (
			<>
				Yes. Scope a key to <code>read-only</code> or <code>builder</code> and
				give it its own monthly cap. A key past its cap gets{" "}
				<code>402 key_spend_cap_reached</code> while your other keys keep
				working.
			</>
		),
	},
];

export default function PricingPage() {
	return (
		<main className="site pricing">
			<JsonLd data={PRICING_JSON_LD} />
			<PlanLadder />

			<div className="band band-soft" id="compare">
				<div className="shell">
					<div className="sec-head">
						<h2>Compare plans</h2>
						<p className="lede">
							Every plan uses the same data, the same cursors and the same
							envelope. Plans change limits and access, not correctness.
						</p>
					</div>
					<div className="tblwrap">
						<table className="cmp">
							<thead>
								<tr>
									<th scope="col">
										<span className="sr-only">Feature</span>
									</th>
									<th scope="col">Build</th>
									<th scope="col">Production</th>
									<th scope="col" className="lead">
										Contract state
									</th>
								</tr>
							</thead>
							<tbody>
								{COMPARE.map((row) =>
									"group" in row ? (
										<tr className="grp" key={row.group}>
											<th scope="colgroup" colSpan={4}>
												{row.group}
											</th>
										</tr>
									) : (
										<tr key={row.label}>
											<th scope="row">{row.label}</th>
											<td>{row.cells[0]}</td>
											<td>{row.cells[1]}</td>
											<td className="lead">{row.cells[2]}</td>
										</tr>
									),
								)}
							</tbody>
						</table>
					</div>
				</div>
			</div>

			<div className="band" id="usage">
				<div className="shell">
					<div className="sec-head">
						<h2>Usage, on every plan</h2>
						<p className="lede">
							Prepaid balance with a monthly cap you set. Contract state
							includes {PLAN_CREDIT} of it each month.
						</p>
					</div>
					<div className="tblwrap">
						<table className="rates">
							<tbody>
								{USAGE.map((row) => (
									<tr key={row.meter}>
										<th scope="row">{row.meter}</th>
										<td>{row.price}</td>
										<td>{row.note}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<p className="cap">
						Archive history is free. State writes need the Contract state plan.
					</p>
				</div>
			</div>

			<div className="band band-soft">
				<div className="shell faq-grid">
					<div className="sec-head" style={{ margin: 0 }}>
						<Eyebrow noun="FAQ" />
						<h2>Questions</h2>
					</div>
					<Faq items={FAQ_ITEMS} />
				</div>
			</div>

			<CloseBand
				title={
					<>
						Start on Build. <Highlight>Ship</Highlight> on contract state.
					</>
				}
				cta={
					<>
						<ButtonLink href="/signin">Start free</ButtonLink>
						<ButtonLink href="#plans" variant="secondary">
							Upgrade
						</ButtonLink>
					</>
				}
			/>
		</main>
	);
}
