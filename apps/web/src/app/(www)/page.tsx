import {
	ButtonLink,
	CloseBand,
	Eyebrow,
	FurtherReading,
	Highlight,
	StatusDot,
} from "@/components/site";
import { AgentHandoff } from "@/components/site/agent-handoff";
import { RowsTable } from "@/components/site/assets";
import { BrandName } from "@/components/site/brand-name";
import { ChainLink } from "@/components/site/chain-link";
import mcpTools from "@/generated/mcp-tools.json";
import { socialMeta } from "@/lib/og";
import { FREE_ROWS_SHORT, FREE_SUBGRAPH_READS_PER_MONTH } from "@/lib/prices";
import { PRODUCTS } from "@/lib/site";
import { getPublishedPosts } from "@/lib/writing";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

const SUB =
	"Index Stacks and Runes from their first block, stream new ones as they land, and prove Stacks data back to Bitcoin.";

export const metadata: Metadata = socialMeta({
	title: {
		absolute: "secondlayer · Stacks indexer: decoded data, webhooks, proofs",
	},
	description: `${SUB} Hosted, or on your own box.`,
	image: "/og/home.png",
	path: "/",
});

const SPINE_LINE: Record<(typeof PRODUCTS)[number]["noun"], string> = {
	Archive: "Signed history. Check your copy free, repair only what's broken.",
	Streams: "Exactly what the Stacks node emitted, in order, from any block.",
	Index: "Every Stacks event, already decoded, from block 1.",
	Subgraphs: "Your contract, as a table you query.",
	Webhooks: "Your server, told first. Signed, retried, logged.",
};

function TileIcon({ children }: { children: ReactNode }) {
	return (
		<svg
			viewBox="0 0 22 22"
			fill="none"
			stroke="currentColor"
			strokeWidth={1.5}
			aria-hidden="true"
		>
			{children}
		</svg>
	);
}

const TILES: readonly { icon: ReactNode; title: string; body: ReactNode }[] = [
	{
		icon: (
			<TileIcon>
				<path d="M4 18V9a5 5 0 0 1 5-5h0M4 18h0M11 18v-6a4 4 0 0 1 4-4h3" />
				<circle cx="4" cy="18" r="1.6" />
				<circle cx="11" cy="18" r="1.6" />
			</TileIcon>
		),
		title: "Forks, handled",
		body: "Every page reports the tip, the finalized height and any reorg that crossed your cursor.",
	},
	{
		icon: (
			<TileIcon>
				<rect x="2.5" y="7" width="5" height="8" rx="1" />
				<rect x="14.5" y="7" width="5" height="8" rx="1" />
				<path d="M9.5 11h3" strokeDasharray="1.5 1.5" />
			</TileIcon>
		),
		title: "Gaps, hunted",
		body: "Block count equals span, so a missing block shows up as arithmetic. Repair fetches just that range.",
	},
	{
		icon: (
			<TileIcon>
				<path d="M3 11h16M3 11l4-4M3 11l4 4" />
				<path d="M19 5v12" />
			</TileIcon>
		),
		title: "History included",
		body: "Backfill from genesis on the same rows you read live. No second pipeline for the past.",
	},
	{
		icon: (
			<TileIcon>
				<rect x="5" y="4" width="4" height="14" rx="1" />
				<rect x="13" y="4" width="4" height="14" rx="1" />
			</TileIcon>
		),
		title: "Idle is free",
		body: `Webhooks bill delivered events only, and a stopped stack bills only the storage it keeps. The first ${FREE_SUBGRAPH_READS_PER_MONTH.toLocaleString("en-US")} reads of your subgraph tables each month are free.`,
	},
	{
		icon: (
			<TileIcon>
				<rect x="3" y="4" width="16" height="6" rx="1.5" />
				<rect x="3" y="12" width="16" height="6" rx="1.5" />
				<path d="M6 7h.01M6 15h.01" />
			</TileIcon>
		),
		title: "Same API on your box",
		body: (
			<>
				Point <code>SECONDLAYER_API_URL</code> at your instance. The CLI, SDK
				and routes answer the same.
			</>
		),
	},
	{
		icon: (
			<TileIcon>
				<path d="M5 7l4 4-4 4M11 16h6" />
			</TileIcon>
		),
		title: "Scriptable end to end",
		body: `CLI · SDK · ${mcpTools.tools.length} MCP tools · a skill. Every error carries a request id you can report.`,
	},
];

export default function Home() {
	return <HomeView />;
}

export function HomeView() {
	return (
		<main className="site home" id="top">
			<section className="hero">
				<div className="shell">
					<div className="hero-copy">
						<h1>
							Instant data for
							<br /> <Highlight>apps on Bitcoin.</Highlight>
						</h1>
						<div className="hero-row">
							<p className="sub">
								Index{" "}
								<ChainLink chain="stacks" href="/p/index">
									Stacks
								</ChainLink>{" "}
								and{" "}
								<ChainLink chain="runes" href="/docs/runes">
									Runes
								</ChainLink>{" "}
								from their first block, stream new ones as they land, and prove
								Stacks data back to{" "}
								<ChainLink chain="bitcoin" href="/verify#chain">
									Bitcoin
								</ChainLink>
								.
							</p>
							<div className="hero-cta">
								<div className="btns">
									<ButtonLink href="/signin">Start free</ButtonLink>
									<ButtonLink href="/docs" variant="secondary">
										Read the docs
									</ButtonLink>
								</div>
								<span className="cap">
									{FREE_ROWS_SHORT} rows free every month
								</span>
								<AgentHandoff />
							</div>
						</div>
					</div>
					<nav className="spine" aria-label="Products">
						<div className="spine-head">
							<span className="eyebrow">
								From signed history to your server
							</span>
						</div>
						{PRODUCTS.map((p) => (
							<Link key={p.noun} href={p.href}>
								<span className="n">{p.noun}</span>
								<span className="v">{p.verb}</span>
								<span className="d">{SPINE_LINE[p.noun]}</span>
								<span className="ar" aria-hidden="true">
									→
								</span>
							</Link>
						))}
					</nav>
				</div>
			</section>

			<section className="band" id="reliability">
				<div className="shell">
					<div className="sec-head">
						<Eyebrow noun="Reliability" />
						<h2>Built for apps that can't miss a block.</h2>
					</div>
					<div className="tiles">
						{TILES.map((t) => (
							<div className="tile" key={t.title}>
								{t.icon}
								<h3>{t.title}</h3>
								<p>{t.body}</p>
							</div>
						))}
					</div>
				</div>
			</section>

			<section className="band" id="data">
				<div className="shell">
					<div className="sec-head">
						<Eyebrow noun="Datasets" />
						<h2>Data you can't get anywhere else on Stacks.</h2>
						<p className="lede">
							Metered like every other row while you build.
						</p>
					</div>
					<div className="next-cols">
						<div className="next-col">
							<StatusDot state="live" />
							<p>
								PoX-5 stacking on{" "}
								<ChainLink chain="stacks" href="/docs/pox5">
									Stacks
								</ChainLink>
								, decoded per signer and cycle since activation at Bitcoin block
								960,230. And every{" "}
								<ChainLink chain="sbtc" href="/docs/sbtc">
									sBTC
								</ChainLink>{" "}
								deposit and withdrawal as one row, with its Bitcoin side
								attached.
							</p>
							<div className="next-example">
								<RowsTable
									columns={[
										"direction",
										"height",
										"bitcoin transaction",
										"sbtc",
									]}
									rows={[
										["in", "9,137,002", "7c1e…a0", "0.5000"],
										["out", "9,137,004", "e93b…41", "0.1200"],
										["in", "9,137,006", "2fd0…9c", "2.0000"],
									]}
									firstClass={(row) => (row[0] === "in" ? "tag-in" : "tag-out")}
								/>
								<span className="cap">example rows · sBTC in and out</span>
							</div>
						</div>
						<div className="next-col">
							<StatusDot state="live" />
							<p>
								<span id="clarity-state-writes">
									Know what changed in any{" "}
									<ChainLink chain="clarity" href="/docs/contract-state">
										Clarity
									</ChainLink>{" "}
									contract, when, and who changed it. From block 1. Nowhere else
									on Stacks.
								</span>
							</p>
							<div className="next-example">
								<RowsTable
									columns={["op", "contract", "key", "value"]}
									rows={[
										["call", "kiki-token", "transfer", "(ok true)"],
										[
											"map_set",
											"amm-vault-v2-01",
											"reserve[token-wkiki]",
											"u2122910416441083",
										],
										[
											"map_set",
											"amm-registry-v2-01",
											"pools-data-map[alex, wkiki]",
											"{…}",
										],
									]}
								/>
								<span className="cap">
									real rows · one ALEX swap, block 1,230,200
								</span>
							</div>
						</div>
					</div>
				</div>
			</section>

			<FurtherReading
				items={getPublishedPosts()
					.slice(-3)
					.reverse()
					.map((post) => ({
						href: `/blog/${post.slug}`,
						title: post.title,
						body: post.dek,
					}))}
			/>

			<CloseBand
				title={
					<>
						Ship with <BrandName />
						<br /> <Highlight>today.</Highlight>
					</>
				}
				cta={
					<>
						<ButtonLink href="/signin">Start free</ButtonLink>
						<ButtonLink href="/verify" variant="secondary">
							Verify a block
						</ButtonLink>
					</>
				}
			/>
		</main>
	);
}
