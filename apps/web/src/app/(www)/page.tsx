import { AgentPromptButton } from "@/components/home/agent-prompt-button";
import { CursorPill } from "@/components/home/cursor-pill";
import { Footnote } from "@/components/home/footnote";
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

const TITLE = "Ground truth for apps on Stacks.";
const SUB =
	"Every block from the first one, available for your coding agent. Build on real data, verify it against the chain, and deploy.";
const START_FREE = "/signin";

export const metadata: Metadata = socialMeta({
	title: { absolute: `secondlayer · ${TITLE}` },
	description: SUB,
	image: "/og/home.png",
	path: "/",
});

const SWAP_WRITER = "swap-helper";
const SWAP_TX = "0xf53d8610…ac7c279b";
const ALEX_ISSUER =
	"[22,[64,45,162,192,121,229,211,29,88,185,207,199,40,109,27,30,178,247,131,78]]";
const SWAPPER =
	"[22,[92,91,95,12,47,137,206,59,193,93,144,1,20,154,134,5,22,179,53,45]]";
const ALEX = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const KIKI = "SP26BVHEKMZSAKZ4PZ5SFPZVMRHDKH99D2Z38TK1Y.kiki-token";
const ACCOUNT = "SP1E5PQRC5Y4WWEY1BP80254TGR2HDCSN5NF0VSFR";

const SWAP_WRITES: readonly (readonly [string, boolean])[] = [
	[`vm-account::${ACCOUNT}::19`, true],
	[`vm::${KIKI}::2::kiki::{"Standard":${SWAPPER}}`, true],
	[
		`vm::${KIKI}::2::kiki::{"Contract":{"issuer":${ALEX_ISSUER},"name":"amm-vault-v2-01"}}`,
		true,
	],
	[
		`vm::${ALEX}.token-alex::2::alex::{"Contract":{"issuer":${ALEX_ISSUER},"name":"amm-vault-v2-01"}}`,
		true,
	],
	[`vm::${ALEX}.token-alex::2::alex::{"Standard":${SWAPPER}}`, true],
	[
		`vm::${ALEX}.amm-vault-v2-01::0::reserve::0616402da2c079e5d31d58b9cfc7286d1b1eb2f7834e0b746f6b656e2d776b696b69`,
		true,
	],
	[
		`vm::${ALEX}.amm-registry-v2-01::0::pools-data-map::0c0000000306666163746f720100000000000000000000000005f5e10007746f6b656e2d78`,
		true,
	],
	[`vm-account::${ACCOUNT}::18`, true],
	["_stx-data::ustx_liquid_supply", false],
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
	const rows = [...SWAP_WRITES, ...SWAP_WRITES];
	return (
		<div className="ground" aria-hidden="true">
			<div className="ground-rows">
				{rows.map(([key, bySwap], i) => (
					<div
						className="ground-row"
						// biome-ignore lint/suspicious/noArrayIndexKey: a fixed loop drawn twice
						key={i}
					>
						<span>1230200:{i % SWAP_WRITES.length}</span>
						<span>{key}</span>
						<span>{bySwap ? SWAP_WRITER : ""}</span>
						<span>{bySwap ? SWAP_TX : ""}</span>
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
					<h1>
						Ground truth for
						<br />
						apps on <Chip chain="stacks">Stacks</Chip>.
						<Footnote mark="1" label="Other chains covered, note ">
							Also <Chip chain="runes">Runes</Chip>, from the first rune,
							checked against ord. Stacks data proves back to{" "}
							<Chip chain="bitcoin">Bitcoin</Chip>.
						</Footnote>
					</h1>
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
				<Ground />
			</div>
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
											<span>u112337033376794</span>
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
					One command walks every link, from Bitcoin to your row. A lying source
					can make a link fail. It can never make one pass.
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
						Checking is free and needs no key. Stored values check against the
						chain. Calls between contracts are not committed on chain, so they
						do not.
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
			<DataSection />
			<AsksSection />
			<KeysSection />
			<VerifySection />
			<CloseSection />
			<CursorPill />
		</main>
	);
}
