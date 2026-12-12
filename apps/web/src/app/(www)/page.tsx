import { AgentPromptButton } from "@/components/home/agent-prompt-button";
import { CursorPill } from "@/components/home/cursor-pill";
import {
	type HeadlineNote,
	HeadlineNotes,
} from "@/components/home/headline-notes";
import { PromptCard } from "@/components/home/prompt-card";
import { ButtonLink } from "@/components/site";
import { ChainMark } from "@/components/site/chain-link";
import type { Chain } from "@/components/site/chain-marks";
import { DATA_CARDS, KEY_CARDS, VERIFY_PROMPT } from "@/lib/home-prompt";
import { socialMeta } from "@/lib/og";
import {
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	CREDIT_PACKS_USD,
	FREE_ROWS_SHORT,
	PRODUCTION_PLAN_USD_PER_MONTH,
} from "@/lib/prices";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

const TITLE = "Stacks, fully indexed.";
const SUB =
	"Hand your coding agent a scoped key. It builds on real data, verifies it against the chain, and deploys.";

const ALSO_COVERED: readonly HeadlineNote[] = [
	{
		chain: "clarity",
		title: "Clarity",
		body: "Every contract's state, with when it changed and who changed it.",
	},
	{
		chain: "runes",
		title: "Runes",
		body: "On Bitcoin too, from the first rune, checked against ord.",
	},
	{
		chain: "bitcoin",
		title: "Bitcoin",
		body: "Blocks, transaction inclusion, and contract state prove back to Bitcoin.",
	},
];
const START_FREE = "/signin";

export const metadata: Metadata = socialMeta({
	title: { absolute: `secondlayer · ${TITLE}` },
	description: SUB,
	image: "/og/home.png",
	path: "/",
});

const ALEX_ISSUER =
	"[22,[64,45,162,192,121,229,211,29,88,185,207,199,40,109,27,30,178,247,131,78]]";
const SWAPPER =
	"[22,[92,91,95,12,47,137,206,59,193,93,144,1,20,154,134,5,22,179,53,45]]";
const ALEX = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const KIKI = "SP26BVHEKMZSAKZ4PZ5SFPZVMRHDKH99D2Z38TK1Y.kiki-token";
const VAULT = `{"Contract":{"issuer":${ALEX_ISSUER},"name":"amm-vault-v2-01"}}`;
const POOLS_KEY =
	"0c0000000306666163746f720100000000000000000000000005f5e10007746f6b656e2d78";

type GroundRow = {
	cursor: string;
	key: string;
	value: string;
	contract: string;
	call: string;
	sender: string;
	tx: string;
};

const SWAP_A = {
	contract: "amm-pool-v2-01",
	call: "swap-helper",
	sender: "SP1E5P…0VSFR",
	tx: "0xf53d8610…ac7c279b",
};
const SWAP_B = { ...SWAP_A, tx: "0x5b01bc8f…295c34b1" };
const TRANSFER = {
	contract: "",
	call: "stx-transfer",
	sender: "SP3XXK…0SMCR",
	tx: "0xbef24736…1c525fd6",
};
const STACKING = {
	contract: "pox-4",
	call: "stack-aggregation-commit-indexed",
	sender: "SP264M…DVDYVP",
	tx: "0xcf49d9af…dd3d102",
};
const NO_TX = { contract: "", call: "", sender: "", tx: "" };

const GROUND_ROWS: readonly GroundRow[] = [
	{
		cursor: "1230200:0",
		key: "vm-account::SP1E5PQRC5Y4WWEY1BP80254TGR2HDCSN5NF0VSFR::19",
		value: "0x…0cf539…",
		...SWAP_A,
	},
	{
		cursor: "1230200:1",
		key: `vm::${KIKI}::2::kiki::{"Standard":${SWAPPER}}`,
		value: "u7983520285668",
		...SWAP_A,
	},
	{
		cursor: "1230200:2",
		key: `vm::${KIKI}::2::kiki::${VAULT}`,
		value: "u2427877549611613",
		...SWAP_A,
	},
	{
		cursor: "1230200:3",
		key: `vm::${ALEX}.token-alex::2::alex::${VAULT}`,
		value: "u11233703337676794",
		...SWAP_A,
	},
	{
		cursor: "1230200:4",
		key: `vm::${ALEX}.token-alex::2::alex::{"Standard":${SWAPPER}}`,
		value: "u43556952616",
		...SWAP_A,
	},
	{
		cursor: "1230200:5",
		key: `vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0b746f6b656e2d776b696b69`,
		value: "(some u2122910416441083)",
		...SWAP_A,
	},
	{
		cursor: "1230200:6",
		key: `vm::${ALEX}.amm-registry-v2-01::0::pools-data-map::${POOLS_KEY}`,
		value: "(tuple balance-x …)",
		...SWAP_A,
	},
	{
		cursor: "1230200:7",
		key: "vm-account::SP1E5PQRC5Y4WWEY1BP80254TGR2HDCSN5NF0VSFR::18",
		value: "23618",
		...SWAP_A,
	},
	{
		cursor: "1230200:8",
		key: "_stx-data::ustx_liquid_supply",
		value: "u1578644337778300",
		...NO_TX,
	},
	{
		cursor: "1230201:0",
		key: "vm-account::SP3XXK8BG5X7CRH7W07RRJK3JZJXJ799WX3Y0SMCR::19",
		value: "0x…3a5ec2…",
		...TRANSFER,
	},
	{
		cursor: "1230201:1",
		key: "vm-account::SP3SBQ9PZEMBNBAWTR7FRPE3XK0EFW9JWVX4G80S2::19",
		value: "0x…4081bb…",
		...TRANSFER,
	},
	{
		cursor: "1230201:3",
		key: "vm-account::SP3XXK8BG5X7CRH7W07RRJK3JZJXJ799WX3Y0SMCR::18",
		value: "158187",
		...TRANSFER,
	},
	{
		cursor: "1230205:4",
		key: "vm-account::SP264M69DKHWD4NZS12R7WTMF073X19V3F6DVDYVP::19",
		value: "0x…1ed4bca7…",
		...STACKING,
	},
	{
		cursor: "1230205:5",
		key: "vm-account::SP264M69DKHWD4NZS12R7WTMF073X19V3F6DVDYVP::18",
		value: "4058",
		...STACKING,
	},
	{
		cursor: "1230207:1",
		key: `vm::${ALEX}.token-alex::2::alex::{"Standard":${SWAPPER}}`,
		value: "u37756952616",
		...SWAP_B,
	},
	{
		cursor: "1230207:2",
		key: `vm::${ALEX}.token-alex::2::alex::${VAULT}`,
		value: "u11233709137676794",
		...SWAP_B,
	},
	{
		cursor: "1230207:4",
		key: `vm::${KIKI}::2::kiki::{"Standard":${SWAPPER}}`,
		value: "u8694546778136",
		...SWAP_B,
	},
	{
		cursor: "1230207:5",
		key: `vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0a746f6b656e2d616c6578`,
		value: "(some u31430780319955)",
		...SWAP_B,
	},
];

const PACK_RANGE = `$${CREDIT_PACKS_USD[0]} to $${CREDIT_PACKS_USD[CREDIT_PACKS_USD.length - 1]}`;

function Chip({ chain, children }: { chain: Chain; children: ReactNode }) {
	return (
		<span className="cchip">
			<ChainMark chain={chain} />
			{children}
		</span>
	);
}

function Ground() {
	const rows = [...GROUND_ROWS, ...GROUND_ROWS];
	return (
		<div className="ground" aria-hidden="true">
			<div className="ground-rows">
				{rows.map((row, i) => (
					<div
						className="ground-row"
						// biome-ignore lint/suspicious/noArrayIndexKey: a fixed loop drawn twice
						key={i}
					>
						<span>{row.cursor}</span>
						<span>{row.key}</span>
						<span>{row.value}</span>
						<span>{row.contract}</span>
						<span>{row.call}</span>
						<span>{row.sender}</span>
						<span>{row.tx}</span>
					</div>
				))}
			</div>
		</div>
	);
}

function Hero() {
	return (
		<section className="hero">
			<div className="shell">
				<div className="hero-copy">
					<HeadlineNotes
						mark="1"
						label="Also covered, note "
						notes={ALSO_COVERED}
					>
						<Chip chain="stacks">Stacks</Chip>,
						<br />
						fully indexed.
					</HeadlineNotes>
					<p className="sub">{SUB}</p>
					<div className="cta">
						<ButtonLink href={START_FREE}>Start free</ButtonLink>
						<AgentPromptButton />
					</div>
					<p className="fork">
						Rather run it yourself?{" "}
						<Link href="/docs/self-host">Self-host, MIT</Link>
						<span className="dot" aria-hidden="true">
							·
						</span>
						<a href="/llms.txt">llms.txt</a>
						<span className="dot" aria-hidden="true">
							·
						</span>
						<Link href="/docs/mcp">Hosted MCP</Link>
					</p>
				</div>
			</div>
			<Ground />
		</section>
	);
}

function CardText({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div className="txt">
			<h3>{title}</h3>
			<p>{children}</p>
		</div>
	);
}

function Check() {
	return <b className="ck">✓</b>;
}

function DataSection() {
	return (
		<section className="band" id="data">
			<div className="shell">
				<h2>Everything on chain, ready to read.</h2>
				<p className="lede">
					Stacks and Runes from their first block, decoded into rows. Read them,
					shape them into your own tables, or get a POST when one lands.
				</p>
				<div className="grid3 data-grid">
					<PromptCard card={DATA_CARDS.contractState}>
						<div className="stage">
							<div className="mbox mtable">
								<div className="mr mh">
									<span>key</span>
									<span>value</span>
								</div>
								<div className="roll">
									<div className="roll-in">
										<div className="mr">
											<span>reserve[token-wkiki]</span>
											<span>u2122910416441083</span>
										</div>
										<div className="mr">
											<span>pools-data-map[alex, wkiki]</span>
											<span>{"{…}"}</span>
										</div>
										<div className="mr">
											<span>alex[amm-vault-v2-01]</span>
											<span>u11233703337676794</span>
										</div>
									</div>
								</div>
								<div className="mr mf">
									<span>
										<Check /> written in block 1,230,200
									</span>
								</div>
							</div>
						</div>
						<CardText title="Contract state">
							What a contract stored, when it changed, and who changed it.
						</CardText>
					</PromptCard>
					<PromptCard card={DATA_CARDS.events}>
						<div className="stage">
							<div className="ev-chips">
								<span className="mbox on">ft_transfer</span>
								<span className="mbox">nft_transfer</span>
								<span className="mbox">stx_transfer</span>
								<span className="mbox">ft_mint</span>
								<span className="mbox">nft_mint</span>
								<span className="mbox">print</span>
							</div>
						</div>
						<CardText title="Transfers and events">
							Every token transfer, mint and contract event, already decoded.
						</CardText>
					</PromptCard>
					<PromptCard card={DATA_CARDS.pox5}>
						<div className="stage">
							<div className="mbox bars">
								<div className="mr mh">
									<span>pox-5</span>
									<span>stacked, by cycle</span>
								</div>
								<div className="bb">
									{[34, 46, 41, 58, 52, 70, 86].map((height, i, all) => (
										<i
											key={height}
											className={i === all.length - 1 ? "now" : undefined}
											style={{ height: `${height}%` }}
										/>
									))}
								</div>
							</div>
						</div>
						<CardText title="PoX-5 stacking">
							Stacked amounts for each signer and cycle.
						</CardText>
					</PromptCard>
					<PromptCard card={DATA_CARDS.sbtc}>
						<div className="stage">
							<div className="wire-row">
								<span className="mbox">Bitcoin deposit</span>
								<span className="wire">
									<i />
								</span>
								<span className="mbox sbtc">sBTC row</span>
							</div>
						</div>
						<CardText title="sBTC">
							Each deposit and withdrawal as one row, with its Bitcoin side
							attached.
						</CardText>
					</PromptCard>
					<PromptCard card={DATA_CARDS.runes}>
						<div className="stage">
							<div className="mbox mtable parity">
								<div className="mr mh">
									<span />
									<span>ord</span>
									<span>index</span>
								</div>
								{["mints", "balances", "activity"].map((row) => (
									<div className="mr" key={row}>
										<span>{row}</span>
										<span>
											<Check />
										</span>
										<span>
											<Check />
										</span>
									</div>
								))}
								<div className="mr mf">
									<span>0 mismatches</span>
								</div>
							</div>
						</div>
						<CardText title="Runes">
							Mints, balances and activity on Bitcoin, checked against ord.
						</CardText>
					</PromptCard>
					<PromptCard card={DATA_CARDS.rawBlocks}>
						<div className="stage">
							<div className="wire-row blocks">
								<span className="mbox">9,649,222</span>
								<span className="wire short" />
								<span className="mbox">9,649,223</span>
								<span className="wire short" />
								<span className="mbox signed">
									9,649,224<b>signed</b>
								</span>
							</div>
						</div>
						<CardText title="Raw blocks">
							Exactly what the node emitted, in order, each one signed.
						</CardText>
					</PromptCard>
				</div>
			</div>
		</section>
	);
}

const ASKS: readonly {
	quote: string;
	line: string;
	tags: readonly string[];
}[] = [
	{
		quote:
			"Show me every swap through my pool, including the ones routed through someone else's contract.",
		line: "One TypeScript file becomes a table you query.",
		tags: ["Subgraph", "Contract state"],
	},
	{
		quote: "Tell my server the moment the owner of this contract changes.",
		line: "A signed POST when the value is written. It replays over past blocks first, so you see what it would have sent.",
		tags: ["Webhook", "Simulate"],
	},
	{
		quote:
			"Add each wallet's sBTC deposits and withdrawals to the account page.",
		line: "Decoded rows with the Bitcoin side attached, read with a cursor.",
		tags: ["Index", "sBTC"],
	},
	{
		quote: "Prove the block this balance came from.",
		line: "One command walks from Bitcoin headers to the stored value.",
		tags: ["Verify"],
	},
];

const FLOW = [
	["Build", "One TypeScript file, drafted from the contract's own events."],
	[
		"Check",
		"It runs on real blocks before anything deploys. Errors come back as JSON.",
	],
	["Ship", "A table you read, or a signed POST to your server."],
] as const;

function AsksSection() {
	return (
		<section className="band" id="ask">
			<div className="shell">
				<h2>Then ask for what you need.</h2>
				<p className="lede">
					The prompt sets up a key, the SDK and the docs. After that, your
					coding agent builds on real blocks, checks its work, and ships.
				</p>
				<div className="asks">
					{ASKS.map((ask) => (
						<div className="ask" key={ask.quote}>
							<p className="q">“{ask.quote}”</p>
							<p className="a">{ask.line}</p>
							<div className="tags">
								{ask.tags.map((tag) => (
									<span className="tag" key={tag}>
										{tag}
									</span>
								))}
							</div>
						</div>
					))}
				</div>
				<div className="flow">
					{FLOW.map(([step, line]) => (
						<div key={step}>
							<span className="i">{step}</span>
							<p>{line}</p>
						</div>
					))}
				</div>
			</div>
		</section>
	);
}

function KeysSection() {
	return (
		<section className="band" id="keys">
			<div className="shell">
				<h2>Hand over a key, not your account.</h2>
				<p className="lede">
					You fund the balance. The key does the work, inside the limits you
					set.
				</p>
				<div className="grid4 keys-grid">
					<PromptCard card={KEY_CARDS.trial}>
						<div className="stage">
							<div className="mbox kchip">
								<span className="dot" />
								<span>sk-sl_7f3a…</span>
								<span className="ttl">24h</span>
							</div>
						</div>
						<CardText title="Try it without an account">
							One request returns a read-only key for 24 hours and 100,000 rows.
							Signing in keeps your place.
						</CardText>
					</PromptCard>
					<PromptCard card={KEY_CARDS.scopes}>
						<div className="stage">
							<div className="mbox mtable krows">
								<div className="mr mh">
									<span>builder</span>
									<span />
								</div>
								<div className="mr">
									<span>read</span>
									<span className="on">✓</span>
								</div>
								<div className="mr">
									<span>deploy</span>
									<span className="on">✓</span>
								</div>
								<div className="mr">
									<span>manage keys</span>
									<span className="off">–</span>
								</div>
							</div>
						</div>
						<CardText title="Scope it">
							Read-only, builder or admin. Only admin keys manage other keys.
						</CardText>
					</PromptCard>
					<PromptCard card={KEY_CARDS.cap}>
						<div className="stage">
							<div className="mbox meter">
								<div className="row">
									<span>ci</span>
									<b>$15.50 of $25</b>
								</div>
								<div className="track">
									<div className="fill" />
								</div>
								<div className="foot">this month</div>
							</div>
						</div>
						<CardText title="Cap it">
							Set the most a key may spend in a month. Past it, that key stops
							and the rest keep working.
						</CardText>
					</PromptCard>
					<PromptCard card={KEY_CARDS.refill}>
						<div className="stage">
							<div className="wire-row refill">
								<span className="mbox">$4.80 left</span>
								<span className="wire">
									<i />
								</span>
								<span className="mbox pri">+ $50</span>
							</div>
						</div>
						<CardText title="Keep it funded">
							Auto-refill tops up the balance, in packs from {PACK_RANGE}.
						</CardText>
					</PromptCard>
				</div>
			</div>
		</section>
	);
}

const PROOF_LINKS = [
	[
		"01",
		"Bitcoin headers",
		"Proof of work, from a checkpoint that ships in the release.",
	],
	["02", "Signer set", "At least 70% of signing weight signed the block."],
	["03", "Stacks block", "Your transaction sits under its transaction root."],
	["04", "State root", "The value your row holds, with its witness."],
] as const;

function VerifySection() {
	return (
		<section className="band" id="verify">
			<div className="shell">
				<h2>An index you can check, not one you have to trust.</h2>
				<p className="lede">
					One command walks every link, from Bitcoin to blocks, transaction
					inclusion, and committed contract state. A lying source can make a
					link fail. It can never make one pass.
				</p>
				<div className="proof-chain">
					{PROOF_LINKS.map(([n, title, line]) => (
						<div key={n}>
							<span className="i">{n}</span>
							<h3>{title}</h3>
							<p>{line}</p>
						</div>
					))}
				</div>
				<div className="after-chain">
					<AgentPromptButton
						prompt={VERIFY_PROMPT}
						label="Verify with your agent"
					/>
					<p>
						Checking is free and needs no key. Blocks, transaction inclusion,
						and committed contract state check back to Bitcoin. Print events, tx
						results, and inner calls are not committed on chain, so they do not.
					</p>
				</div>
			</div>
		</section>
	);
}

const PLANS = [
	[
		"Build",
		"$0",
		null,
		`${FREE_ROWS_SHORT} rows free every month, then usage.`,
	],
	[
		"Production",
		`$${PRODUCTION_PLAN_USD_PER_MONTH}`,
		"a month",
		"Higher limits and larger stacks.",
	],
	[
		"Contract state",
		`$${CONTRACT_STATE_PLAN_USD_PER_MONTH}`,
		"a month",
		"For a product that runs on contract state.",
	],
] as const;

function CloseSection() {
	return (
		<section className="band close" id="pricing">
			<div className="shell">
				<h2>Ship with secondlayer today.</h2>
				<div className="cta">
					<ButtonLink href={START_FREE}>Start free</ButtonLink>
					<AgentPromptButton />
				</div>
				<div className="plans">
					{PLANS.map(([name, price, per, line]) => (
						<div key={name}>
							<div className="pn">{name}</div>
							<div className="pp">
								{price}
								{per ? <span> {per}</span> : null}
							</div>
							<div className="pd">{line}</div>
						</div>
					))}
					<Link className="go" href="/pricing">
						See pricing →
					</Link>
				</div>
				<p className="fork">
					Already run a Stacks node? The runtime is MIT and the routes answer
					the same. <Link href="/docs/self-host">Self-host</Link>
				</p>
			</div>
		</section>
	);
}

export default function Home() {
	return <HomeView />;
}

export function HomeView() {
	return (
		<main className="site home" id="top">
			<Hero />
			<div className="panel">
				<DataSection />
				<AsksSection />
				<KeysSection />
				<VerifySection />
				<CloseSection />
			</div>
			<CursorPill />
		</main>
	);
}
