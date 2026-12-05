import { JsonLd } from "@/components/json-ld";
import { ButtonLink, CloseBand, Faq } from "@/components/site";
import { socialMeta } from "@/lib/og";
import {
	CONTRACT_STATE_PLAN_MONEY_LINE_USD,
	CONTRACT_STATE_PLAN_USAGE_CREDIT_USD_PER_MONTH,
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	FREE_ROWS_SHORT,
	FREE_SUBGRAPH_READS_PER_MONTH,
	HOURS_PER_MONTH,
	MEMORY_USD_PER_GB_HOUR,
	PRODUCTION_PLAN_USD_PER_MONTH,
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

const METERS: readonly {
	meter: string;
	price: string;
	unit: string;
	note: string;
}[] = [
	{
		meter: "Rows delivered",
		price: usd(ROW_USD_PER_M),
		unit: "per 1M rows",
		note: `${FREE_ROWS_SHORT} free a month. ${usd(ROW_USD_PER_M_VOLUME)} / 1M once rows cost ${usd(ROWS_VOLUME_BREAK_USD)} in a month.`,
	},
	{
		meter: "Subgraph reads",
		price: usd(SUBGRAPH_READ_USD_PER_M),
		unit: "per 1M reads",
		note: `${count.format(FREE_SUBGRAPH_READS_PER_MONTH)} free a month. Dashboard reads free.`,
	},
	{
		meter: "Webhook events",
		price: usd(WEBHOOK_USD_PER_M),
		unit: "per 1M events",
		note: "Retries free. No stack needed.",
	},
	{
		meter: "Stack memory",
		price: `~${usd(MEMORY_USD_PER_GB_MONTH)}`,
		unit: "per GB-month",
		note: `${STACK_FLOOR} a month minimum while subgraphs run.`,
	},
	{
		meter: "Stack storage",
		price: `~${usd(STORAGE_USD_PER_GB_MONTH)}`,
		unit: "per GB-month",
		note: "Billed daily, also while stopped.",
	},
];

const ALWAYS_FREE = [
	"Archive history",
	"Proofs and verify",
	"Block headers",
	"Webhook retries",
	"Dashboard reads",
	"Self-host, MIT",
] as const;

const FAQ_ITEMS = [
	{
		q: "Do I need the Contract state plan to build on it?",
		a: `Reading contract state and testing on it use the meters. A hosted webhook or subgraph on contract state needs the Contract state plan. A protocol holding more than ${MONEY_LINE} should run on it.`,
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

			<div className="panel">
				<div className="band" id="usage">
					<div className="shell">
						<div className="sec-head">
							<h2>Usage, on every plan</h2>
							<p className="lede">
								Prepaid balance with a monthly cap you set. Contract state
								includes {PLAN_CREDIT} of it each month.
							</p>
						</div>
						<ul className="meters">
							{METERS.map((m) => (
								<li key={m.meter}>
									<span className="k">{m.meter}</span>
									<span className="v">{m.price}</span>
									<span className="u">{m.unit}</span>
									<p className="n">{m.note}</p>
								</li>
							))}
						</ul>
						<p className="free">
							<span>Always free</span>
							{ALWAYS_FREE.map((item) => (
								<i key={item}>{item}</i>
							))}
						</p>
						<p className="cap">State writes need the Contract state plan.</p>
					</div>
				</div>

				<div className="band">
					<div className="shell faq-grid">
						<div className="sec-head">
							<h2>Questions</h2>
						</div>
						<Faq items={FAQ_ITEMS} />
					</div>
				</div>

				<CloseBand
					title="Start on Build. Ship on contract state."
					cta={
						<>
							<ButtonLink href="/signin">Start free</ButtonLink>
							<ButtonLink href="#plans" variant="secondary">
								Upgrade
							</ButtonLink>
						</>
					}
				/>
			</div>
		</main>
	);
}
