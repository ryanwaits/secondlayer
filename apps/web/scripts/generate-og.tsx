/**
 * Generates the per-route OG share cards in public/og/*.png.
 *
 * Run from apps/web:  bun run og
 *
 * Each card is a 1200×630 frame in the Primaries brand: a mono eyebrow, a
 * two-beat Geist headline, flat
 * product art on the right, and a footer strip with the logo and the page
 * path. Data-driven, so a copy change is one CARDS edit + a re-run.
 */
import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ImageResponse } from "next/og";
import { STACKS_SYMBOL_PATH } from "../src/app/robinhood/stacks-symbol";
import { type Chain, MARKS } from "../src/components/site/chain-marks";
import { parseAnnotations } from "../src/lib/code/annotations";
import { POSTS, getPublishedPosts, longDate } from "../src/lib/writing";

const FONT_DIR = join(process.cwd(), "src/assets/og-fonts");
const OUT_DIR = join(process.cwd(), "public/og");

const [geist, geistMed, mono, monoMed, feather] = await Promise.all([
	readFile(join(FONT_DIR, "Geist-Regular.ttf")),
	readFile(join(FONT_DIR, "Geist-Medium.ttf")),
	readFile(join(FONT_DIR, "GeistMono-Regular.ttf")),
	readFile(join(FONT_DIR, "GeistMono-Medium.ttf")),
	// Official Robinhood Chain feather avatar (black on Robin Neon), unmodified.
	readFile(join(process.cwd(), "public/robinhood-chain/feather.jpg")),
]);
const FEATHER_SRC = `data:image/jpeg;base64,${feather.toString("base64")}`;

const SIZE = { width: 1200, height: 630 };

// palette: Primaries brand tokens (blue action, yellow highlight, red failure)
const PAPER = "#fbfaf7";
const INK = "#14110d";
const SUB = "#63605c";
const LINE = "#e8e6e3";
const SOFT = "#f5f3f0";
const BLUE = "#1f45e0";
const YELLOW = "#ffcc00";
const OK = "#128a43";
const ALARM = "#e3301e";
// dark terminal art
const TERM_BG = "#121316";
// from lib/syntax-theme.ts dark theme
const CODE_FG = "#d9dbe0";
const CODE_MUTED = "#8b9099";
const CODE_ACCENT = "#ffd21f";
const TERM_OK = "#3ccb7f"; // terminal success green (term-ok)

// Non-breaking space: satori collapses regular spaces at span boundaries, so
// inter-token whitespace would vanish. Geist Mono is monospace, so nbsp keeps
// the same advance width.
const NB = "\u00a0";
const nb = (s: string) => s.replace(/ /g, NB);

function LogoMark({ width = 40 }: { width?: number }) {
	return (
		<svg
			viewBox="6 9 36 24"
			width={width}
			height={(width * 24) / 36}
			role="img"
			aria-label="secondlayer"
		>
			<polygon points="8,23 28,15 40,23 20,31" fill={INK} opacity={0.24} />
			<polygon points="8,19 28,11 40,19 20,27" fill={BLUE} />
		</svg>
	);
}

// ── art primitives ───────────────────────────────────────────────────────────

function T({
	children,
	size = 18,
	color = INK,
	weight = 400,
	style,
}: {
	children: React.ReactNode;
	size?: number;
	color?: string;
	weight?: 400 | 500;
	style?: React.CSSProperties;
}) {
	return (
		<span
			style={{
				fontFamily: "Geist Mono",
				fontWeight: weight,
				fontSize: size,
				color,
				...style,
			}}
		>
			{typeof children === "string" ? nb(children) : children}
		</span>
	);
}

function Pill({
	children,
	bg,
	color,
	size = 17,
}: {
	children: string;
	bg: string;
	color: string;
	size?: number;
}) {
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				padding: "6px 16px",
				borderRadius: 999,
				background: bg,
				alignSelf: "flex-start",
			}}
		>
			<T size={size} color={color} weight={500}>
				{children}
			</T>
		</div>
	);
}

function Box({
	children,
	style,
}: {
	children: React.ReactNode;
	style?: React.CSSProperties;
}) {
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				background: PAPER,
				border: `1.5px solid ${INK}`,
				borderRadius: 10,
				...style,
			}}
		>
			{children}
		</div>
	);
}

function KV({ k, v }: { k: string; v: string }) {
	return (
		<div
			style={{
				display: "flex",
				justifyContent: "space-between",
				alignItems: "center",
			}}
		>
			<T size={16} color={SUB}>
				{k}
			</T>
			<T size={17}>{v}</T>
		</div>
	);
}

function VLine({ height }: { height: number }) {
	return <div style={{ width: 1.5, height, background: INK }} />;
}

// ── artifacts (flat, simplified from the page heroes) ────────────────────────

/** One mark from the site's chips, colored inline (satori has no CSS). */
function Mark({ chain, size }: { chain: Chain; size: number }) {
	const { size: box, shapes, colors } = MARKS[chain];
	return (
		<svg
			width={size}
			height={size}
			viewBox={`0 0 ${box} ${box}`}
			aria-hidden="true"
		>
			{shapes.map((shape, i) =>
				"rx" in shape ? (
					<rect
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
						key={i}
						width={box}
						height={box}
						rx={shape.rx}
						fill={colors[shape.role]}
					/>
				) : shape.stroke ? (
					<path
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
						key={i}
						d={shape.d}
						transform={shape.transform}
						fill="none"
						stroke={colors[shape.role]}
						strokeWidth={9}
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				) : (
					<path
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed shapes, never reordered
						key={i}
						d={shape.d}
						transform={shape.transform}
						fill={colors[shape.role]}
					/>
				),
			)}
		</svg>
	);
}

/** The home card names what it indexes, each with its mark, as the site does. */
function ArtHome() {
	return (
		<span
			style={{
				fontFamily: "Geist",
				fontSize: 30,
				color: SUB,
				letterSpacing: -0.6,
				lineHeight: 1.35,
				maxWidth: 900,
			}}
		>
			Every block from the first one, available for your coding agent.
		</span>
	);
}

function ArtIndex() {
	return (
		<div
			style={{
				position: "relative",
				display: "flex",
				flexDirection: "column",
				width: 440,
				height: 440,
			}}
		>
			<Box
				style={{
					position: "absolute",
					top: 0,
					left: 70,
					width: 360,
					height: 150,
					borderColor: LINE,
					padding: "12px 18px",
				}}
			>
				<T size={15} color={SUB}>
					contract_call
				</T>
			</Box>
			<Box
				style={{
					position: "absolute",
					top: 34,
					left: 36,
					width: 360,
					height: 150,
					borderColor: LINE,
					padding: "12px 18px",
				}}
			>
				<T size={15} color={SUB}>
					nft_mint
				</T>
			</Box>
			<Box
				style={{
					position: "absolute",
					top: 68,
					left: 0,
					width: 380,
					padding: "18px 22px",
					gap: 12,
				}}
			>
				<div
					style={{
						display: "flex",
						justifyContent: "space-between",
						alignItems: "center",
						paddingBottom: 12,
						borderBottom: `1px solid ${LINE}`,
					}}
				>
					<T size={22} weight={500}>
						ft_transfer
					</T>
					<div
						style={{
							display: "flex",
							padding: "3px 10px",
							borderRadius: 5,
							background: YELLOW,
						}}
					>
						<T size={15} weight={500}>
							event 12
						</T>
					</div>
				</div>
				<KV k="block_height" v="8,948,506" />
				<KV k="contract" v="SM3V…sbtc-token" />
				<KV k="sender" v="SP2J…R4K" />
				<KV k="amount" v="25,000,000" />
			</Box>
			<div
				style={{
					position: "absolute",
					top: 330,
					left: 190,
					display: "flex",
				}}
			>
				<VLine height={36} />
			</div>
			<div
				style={{ position: "absolute", top: 366, left: 40, display: "flex" }}
			>
				<Pill bg={BLUE} color={PAPER} size={19}>
					next_cursor 8948506:12
				</Pill>
			</div>
		</div>
	);
}

function ArtVerify() {
	const steps: [string, string][] = [
		["Checkpoint", "trusted as-is"],
		["Bitcoin headers", "proof of work"],
		["Signer set", "≥ 70% weight"],
		["Stacks block", "tx merkle root"],
		["State root", "witness + MARF"],
		["Your row", "matches a proven leaf"],
	];
	return (
		<div style={{ display: "flex", flexDirection: "column", width: 400 }}>
			{steps.map(([name, sub], i) => {
				const last = i === steps.length - 1;
				return (
					<div key={name} style={{ display: "flex", flexDirection: "column" }}>
						<Box
							style={{
								flexDirection: "row",
								alignItems: "center",
								justifyContent: "space-between",
								height: 52,
								padding: "0 20px",
								background: last ? YELLOW : i === 0 ? SOFT : PAPER,
								borderColor: i === 0 ? LINE : INK,
							}}
						>
							<T size={18} weight={500} color={INK}>
								{name}
							</T>
							<T size={14} color={last ? INK : SUB}>
								{sub}
							</T>
						</Box>
						{last ? null : (
							<div style={{ display: "flex", paddingLeft: 40 }}>
								<VLine height={16} />
							</div>
						)}
					</div>
				);
			})}
		</div>
	);
}

function ArtPricing() {
	const lines: [string, string, string | null][] = [
		["Rows delivered", "6,000,000", "$25.00"],
		["Block headers", "43,800", null],
		["Hosted stack", "0.5 GB × 730 h", "$10.32"],
		["Webhook events", "800,000", "$8.00"],
		["Webhook retries", "3,214", null],
		["verify · proofs", "31 checks", null],
	];
	return (
		<Box style={{ width: 440 }}>
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					padding: "16px 22px",
					borderBottom: `1px solid ${LINE}`,
				}}
			>
				<T size={18} weight={500}>
					Statement · October
				</T>
				<T size={14} color={SUB}>
					example month
				</T>
			</div>
			{lines.map(([label, qty, amt]) => (
				<div
					key={label}
					style={{
						display: "flex",
						alignItems: "center",
						height: 50,
						padding: "0 22px",
						borderBottom: `1px solid ${LINE}`,
					}}
				>
					<T size={16} style={{ width: 168 }}>
						{label}
					</T>
					<T size={14} color={SUB} style={{ flex: 1 }}>
						{qty}
					</T>
					{amt ? (
						<T size={17}>{amt}</T>
					) : (
						<div
							style={{
								display: "flex",
								padding: "2px 10px",
								borderRadius: 5,
								background: SOFT,
							}}
						>
							<T size={15} weight={500} color={OK}>
								free
							</T>
						</div>
					)}
				</div>
			))}
			<div
				style={{
					display: "flex",
					justifyContent: "space-between",
					alignItems: "center",
					padding: "16px 22px",
				}}
			>
				<T size={18} color={SUB}>
					Total
				</T>
				<T size={28} weight={500}>
					$43.32
				</T>
			</div>
		</Box>
	);
}

function ArtDocs() {
	const checks = [
		"proof of work · Bitcoin header",
		"signer set · ≥ 70% signed",
		"tx merkle root matches",
		"state root matches a proven leaf",
	];
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				width: 440,
				background: TERM_BG,
				borderRadius: 10,
				padding: "26px 28px",
				gap: 10,
			}}
		>
			<div style={{ display: "flex", flexWrap: "wrap" }}>
				<T size={17} color={CODE_MUTED}>
					${NB}
				</T>
				<T size={17} color={CODE_ACCENT} weight={500}>
					secondlayer{NB}
				</T>
				<T size={17} color={CODE_FG}>
					verify block{NB}
				</T>
				<T size={17} color={CODE_FG}>
					9137005
				</T>
			</div>
			{checks.map((c) => (
				<div key={c} style={{ display: "flex", gap: 10 }}>
					<svg
						viewBox="0 0 16 16"
						width="18"
						height="18"
						role="img"
						aria-label="passed"
					>
						<path
							d="M3 8.5 6.5 12 13 4.5"
							fill="none"
							stroke={TERM_OK}
							strokeWidth="2"
						/>
					</svg>
					<T size={17} color={CODE_FG}>
						{c}
					</T>
				</div>
			))}
			<T size={15} color={CODE_MUTED} style={{ marginTop: 6 }}>
				verified against your checkpoint
			</T>
		</div>
	);
}

// The /robinhood round trip: the original SIP-010 and its ERC-20 twin, linked
// 1:1 — the same twin cards as the page, full strength, since they are the
// point of the card rather than background texture.

function TwinToken({
	coin,
	name,
	meta,
	state,
	stateColor,
}: {
	coin: React.ReactNode;
	name: string;
	meta: string;
	state: string;
	stateColor: string;
}) {
	return (
		<div
			style={{
				display: "flex",
				alignItems: "center",
				gap: 20,
				padding: "24px 26px",
				background: PAPER,
				border: `1.5px solid ${LINE}`,
				borderRadius: 18,
			}}
		>
			{coin}
			<div
				style={{ display: "flex", flexDirection: "column", gap: 10, flex: 1 }}
			>
				{/* name ↔ amount on top; chain line ↔ state underneath */}
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
					}}
				>
					<span
						style={{
							fontFamily: "Geist",
							fontWeight: 500,
							fontSize: 30,
							color: INK,
						}}
					>
						{name}
					</span>
					<span
						style={{
							fontFamily: "Geist Mono",
							fontWeight: 500,
							fontSize: 30,
							color: INK,
						}}
					>
						1,000
					</span>
				</div>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
					}}
				>
					<span
						style={{
							fontFamily: "Geist Mono",
							fontSize: 18,
							color: SUB,
						}}
					>
						{meta.replace(/ /g, NB)}
					</span>
					<div style={{ display: "flex", alignItems: "center", gap: 8 }}>
						<div
							style={{
								width: 10,
								height: 10,
								borderRadius: 5,
								background: stateColor,
							}}
						/>
						<span
							style={{
								fontFamily: "Geist Mono",
								fontSize: 18,
								color: stateColor,
							}}
						>
							{state}
						</span>
					</div>
				</div>
			</div>
		</div>
	);
}

function ArtRobinhood() {
	return (
		<div
			style={{
				width: 420,
				display: "flex",
				flexDirection: "column",
			}}
		>
			<TwinToken
				coin={
					<div
						style={{
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							width: 60,
							height: 60,
							borderRadius: 30,
							background: SOFT,
							border: `1.5px solid ${LINE}`,
						}}
					>
						<svg
							viewBox="0 0 82 83"
							width="30"
							height="30"
							role="img"
							aria-label="Stacks"
						>
							<path
								fillRule="evenodd"
								clipRule="evenodd"
								d={STACKS_SYMBOL_PATH}
								fill={INK}
							/>
						</svg>
					</div>
				}
				name="SIP-010"
				meta="Stacks"
				state="locked"
				stateColor={SUB}
			/>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					height: 104,
					paddingLeft: 55,
					gap: 40,
				}}
			>
				<div
					style={{
						width: 0,
						height: 104,
						borderLeft: `2px dashed ${SUB}`,
					}}
				/>
				<div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
					<span
						style={{
							fontFamily: "Geist Mono",
							fontWeight: 500,
							fontSize: 24,
							color: INK,
						}}
					>
						{"1 : 1".replace(/ /g, NB)}
					</span>
					<span
						style={{
							fontFamily: "Geist Mono",
							fontSize: 18,
							color: SUB,
						}}
					>
						{"burn the twin to unlock".replace(/ /g, NB)}
					</span>
				</div>
			</div>
			<TwinToken
				coin={
					<img
						src={FEATHER_SRC}
						width={60}
						height={60}
						style={{ borderRadius: 30 }}
						alt=""
					/>
				}
				name="ERC-20"
				meta="chain 4663"
				state="live"
				stateColor={OK}
			/>
		</div>
	);
}

// The /robinhood/guide round trip as the tester runs it: two transactions of
// theirs, two waits of ours, in the page's step order.
const GUIDE_STEPS = [
	["1", "Lock on Stacks", "you"],
	["2", "Twin mints on 4663", "~70 min"],
	["3", "Burn the twin", "you"],
	["4", "Released on Stacks", "~20 min"],
] as const;

function ArtGuide() {
	return (
		<div
			style={{
				width: 440,
				display: "flex",
				flexDirection: "column",
				background: PAPER,
				border: `1.5px solid ${LINE}`,
				borderRadius: 18,
			}}
		>
			{GUIDE_STEPS.map(([n, step, who], i) => (
				<div
					key={n}
					style={{
						display: "flex",
						alignItems: "center",
						gap: 20,
						padding: "26px 28px",
						borderTop: i === 0 ? "none" : `1.5px solid ${LINE}`,
					}}
				>
					<T size={20} color={FAINT}>
						{n}
					</T>
					<span
						style={{
							flex: 1,
							fontFamily: "Geist",
							fontWeight: 500,
							fontSize: 26,
							color: INK,
						}}
					>
						{step}
					</span>
					<T size={18} color={SUB}>
						{who.replace(/ /g, NB)}
					</T>
				</div>
			))}
		</div>
	);
}

// ── frame ────────────────────────────────────────────────────────────────────

type CardSpec = {
	file: string;
	eyebrow: string | null;
	line1: string;
	line2: string;
	/** line2 may hold "|" to break the highlight into lines. Size is headline px. */
	size: number;
	/** Footer path, e.g. secondlayer.tools/streams */
	path: string;
	artifact: React.ReactNode;
	/** Highlight color behind line 2; a partner card may pass its own. Site
	    headlines are unmarked. */
	highlight?: string;
	/** A chain mark set inline before line 2's last beat, as the home hero does. */
	chain?: Chain;
	/** A status seal (the pages' yellow "live" chip) closing the headline. It
	    carries the yellow, so line 2 goes unmarked. */
	seal?: string;
	/** Headline across the card's full width with the artifact underneath
	    (home), matching the home hero. Default is headline left, artifact
	    right. */
	wide?: boolean;
};

function Footer({ path }: { path: string }) {
	return (
		<div
			style={{
				position: "absolute",
				left: 80,
				right: 80,
				bottom: 48,
				display: "flex",
				alignItems: "center",
				justifyContent: "space-between",
				borderTop: `1px solid ${LINE}`,
				paddingTop: 22,
			}}
		>
			<div style={{ display: "flex", alignItems: "center", gap: 14 }}>
				<LogoMark />
				<span
					style={{
						fontFamily: "Geist",
						fontWeight: 500,
						fontSize: 30,
						color: INK,
						letterSpacing: -0.9,
					}}
				>
					secondlayer
				</span>
			</div>
			<T size={20} color={SUB}>
				{path}
			</T>
		</div>
	);
}

function highlightStyle(spec: CardSpec) {
	return spec.highlight ? { background: spec.highlight, color: INK } : null;
}

function WideFrame(spec: CardSpec) {
	const { size } = spec;
	const [plain, marked] = spec.line2.includes("|")
		? spec.line2.split("|")
		: ["", spec.line2];
	const hl = highlightStyle(spec);
	const line = {
		fontFamily: "Geist",
		fontWeight: 500,
		fontSize: size,
		color: INK,
		lineHeight: 1.1,
		letterSpacing: -size * 0.05,
	};
	return (
		<div
			style={{
				position: "relative",
				width: "100%",
				height: "100%",
				display: "flex",
				flexDirection: "column",
				background: PAPER,
				padding: "0 80px",
				fontFamily: "Geist",
			}}
		>
			<div
				style={{
					height: 540,
					display: "flex",
					flexDirection: "column",
					alignItems: "flex-start",
					justifyContent: "center",
					gap: 44,
				}}
			>
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						alignItems: "flex-start",
					}}
				>
					<span style={line}>{spec.line1}</span>
					{/* "plain|highlighted": line 2 can lead with unmarked words. */}
					<div style={{ display: "flex", alignItems: "center" }}>
						{plain ? (
							<span style={{ ...line, marginRight: 22 }}>{plain}</span>
						) : null}
						{spec.chain ? (
							<span style={{ display: "flex", marginRight: size * 0.2 }}>
								<Mark chain={spec.chain} size={Math.round(size * 0.8)} />
							</span>
						) : null}
						<span
							style={{
								...line,
								...(hl
									? { ...hl, padding: "0 16px", marginLeft: plain ? 0 : -16 }
									: {}),
							}}
						>
							{marked}
						</span>
					</div>
				</div>
				{spec.artifact}
			</div>
			<Footer path={spec.path} />
		</div>
	);
}

function Frame(spec: CardSpec) {
	if (spec.wide) return <WideFrame {...spec} />;
	const { size } = spec;
	const hl = highlightStyle(spec);
	return (
		<div
			style={{
				position: "relative",
				width: "100%",
				height: "100%",
				display: "flex",
				flexDirection: "column",
				background: PAPER,
				padding: "0 80px",
				fontFamily: "Geist",
			}}
		>
			<div
				style={{
					position: "absolute",
					top: 60,
					left: 680,
					width: 440,
					height: 470,
					display: "flex",
					alignItems: "center",
				}}
			>
				{spec.artifact}
			</div>

			<div
				style={{
					position: "relative",
					width: 580,
					height: 540,
					display: "flex",
					flexDirection: "column",
					justifyContent: "center",
					gap: 26,
				}}
			>
				{spec.eyebrow ? (
					<T size={20} color={SUB} style={{ letterSpacing: 2 }}>
						{spec.eyebrow}
					</T>
				) : null}
				<div style={{ display: "flex", flexDirection: "column" }}>
					<span
						style={{
							fontFamily: "Geist",
							fontWeight: 500,
							fontSize: size,
							color: INK,
							lineHeight: 1.1,
							letterSpacing: -size * 0.04,
						}}
					>
						{spec.line1}
					</span>
					{spec.line2.split("|").map((beat, i, beats) => (
						<div
							key={beat}
							style={{ display: "flex", alignItems: "center", gap: 20 }}
						>
							<span
								style={{
									fontFamily: "Geist",
									fontWeight: 500,
									fontSize: size,
									color: INK,
									lineHeight: 1.1,
									letterSpacing: -size * 0.04,
									alignSelf: "flex-start",
									...(spec.seal || !hl
										? {}
										: { ...hl, padding: "0 14px", marginLeft: -14 }),
								}}
							>
								{beat}
							</span>
							{spec.seal && i === beats.length - 1 ? (
								<T
									size={18}
									color={INK}
									style={{
										letterSpacing: 1.5,
										background: spec.highlight ?? YELLOW,
										borderRadius: 999,
										padding: "7px 16px",
									}}
								>
									{spec.seal}
								</T>
							) : null}
						</div>
					))}
				</div>
			</div>

			<Footer path={spec.path} />
		</div>
	);
}

const SITE = "secondlayer.tools";

const CARDS: CardSpec[] = [
	{
		file: "home.png",
		eyebrow: null,
		line1: "Ground truth for",
		line2: "apps on|Stacks.",
		chain: "stacks",
		size: 88,
		path: SITE,
		wide: true,
		artifact: <ArtHome />,
	},
	{
		file: "index.png",
		eyebrow: "INDEX · QUERY DECODED ROWS",
		line1: "The whole chain,",
		line2: "already decoded.",
		size: 68,
		path: `${SITE}/index`,
		artifact: <ArtIndex />,
	},
	{
		file: "verify.png",
		eyebrow: "VERIFY",
		line1: "Trust,",
		line2: "and verify.",
		size: 88,
		path: `${SITE}/verify`,
		artifact: <ArtVerify />,
	},
	{
		file: "pricing.png",
		eyebrow: "PRICING",
		line1: "Pay for rows delivered.",
		line2: "Checking is free.",
		size: 56,
		path: `${SITE}/pricing`,
		artifact: <ArtPricing />,
	},
	{
		file: "docs.png",
		eyebrow: "DOCS",
		line1: "Ground truth for apps on Stacks.",
		line2: "Read the docs.",
		size: 56,
		path: `${SITE}/docs`,
		artifact: <ArtDocs />,
	},
	{
		file: "robinhood.png",
		eyebrow: "WAITLIST · SIP-010",
		line1: "Don't mint a copy.",
		line2: "Bridge the original.",
		size: 60,
		path: `${SITE}/robinhood`,
		artifact: <ArtRobinhood />,
	},
	{
		file: "robinhood-guide.png",
		eyebrow: "BRIDGE · TESTER GUIDE",
		line1: "Test the bridge.",
		line2: "Phase 0 is live.",
		seal: "LIVE",
		size: 60,
		path: `${SITE}/robinhood/guide`,
		artifact: <ArtGuide />,
	},
];

const fonts = [
	{
		name: "Geist",
		data: geist,
		weight: 400 as const,
		style: "normal" as const,
	},
	{
		name: "Geist",
		data: geistMed,
		weight: 500 as const,
		style: "normal" as const,
	},
	{
		name: "Geist Mono",
		data: mono,
		weight: 400 as const,
		style: "normal" as const,
	},
	{
		name: "Geist Mono",
		data: monoMed,
		weight: 500 as const,
		style: "normal" as const,
	},
];

// ── blog and docs cards ──────────────────────────────────────────────────────
// A post or docs page card is its title on the left and its own code on the
// right: up to seven lines of the page's first real code block, in the site's
// syntax ladder, with the token the page marks on yellow. Nothing to set per page.

const FAINT = "#9d9b97";
const POSTS_DIR = join(process.cwd(), "src/app/(www)/blog/(post)");
const EXCERPT_LINES = 7;
const EXCERPT_CHARS = 38;

type Excerpt = { lines: string[]; mark: { line: number; re: RegExp } | null };

/**
 * The card's art: the first fence of 4+ lines. A transcript keeps its command
 * and its last lines (the result); code keeps a window around its first
 * `!mark` or `!callout`, whose token is the one marked.
 */
async function heroExcerpt(file: string): Promise<Excerpt | null> {
	const mdx = await readFile(file, "utf8");
	for (const [, lang = "", body = ""] of mdx.matchAll(
		/```(\w*)[^\n]*\n([\s\S]*?)```/g,
	)) {
		const { lines, annotations } = parseAnnotations(body.trimEnd(), lang);
		if (lines.length < 4) continue;
		let picked: string[];
		let mark: Excerpt["mark"] = null;
		if (lang === "text") {
			picked = [lines[0] ?? "", ...lines.slice(1 - EXCERPT_LINES)];
			mark = { line: picked.length - 1, re: /(?<=✓ ).*?\./ };
		} else {
			const note = annotations.find(
				(a) => (a.name === "mark" || a.name === "callout") && a.regex,
			);
			const at = note?.from ?? 0;
			const start = Math.max(0, Math.min(at - 3, lines.length - EXCERPT_LINES));
			picked = lines.slice(start, start + EXCERPT_LINES);
			if (note?.regex) mark = { line: at - start, re: note.regex };
		}
		const indent = Math.min(
			...picked
				.filter((l) => l.trim())
				.map((l) => /^ */.exec(l)?.[0].length ?? 0),
		);
		return {
			lines: picked.map((l) => {
				// Transcripts pad columns with runs of spaces; two keep the shape.
				const line = l.slice(indent).replace(/(\S) {3,}/g, "$1  ");
				if (line.length <= EXCERPT_CHARS) return line;
				const cut = line.lastIndexOf(" ", EXCERPT_CHARS - 1);
				return `${line.slice(0, cut > EXCERPT_CHARS / 2 ? cut : EXCERPT_CHARS - 1)}…`;
			}),
			mark,
		};
	}
	return null;
}

/** ✓ as a drawn check: Geist Mono has no glyph for it, and satori would
    fetch a fallback font over the network. One character wide. */
function Check() {
	return (
		<svg
			width={10.2}
			height={28}
			viewBox="0 0 10.2 28"
			role="img"
			aria-label="passed"
		>
			<path
				d="M1 15.5 L4 18.5 L9.2 11"
				fill="none"
				stroke={OK}
				strokeWidth={1.6}
				strokeLinecap="round"
				strokeLinejoin="round"
			/>
		</svg>
	);
}

/** One line in the syntax ladder: keys sub, punctuation faint, ✓ green. */
function CodeTokens({ text }: { text: string }) {
	const parts = text.match(
		/("(?:[^"\\]|\\.)*"(?=\s*:)|[A-Za-z_$][\w$]*(?=\s*:)|"(?:[^"\\]|\\.)*"|[{}[\](),:;=]|✓|^\$|\s+|[^\s{}[\](),:;="✓]+)/g,
	);
	return (
		<>
			{(parts ?? []).map((t, i) => {
				const key =
					/^"?[\w$]+"?$/.test(t) &&
					text
						.slice(text.indexOf(t) + t.length)
						.trimStart()
						.startsWith(":");
				// biome-ignore lint/suspicious/noArrayIndexKey: tokens of one fixed line
				if (t === "✓") return <Check key={i} />;
				const color =
					/^[{}[\](),:;=]$/.test(t) || t === "$" ? FAINT : key ? SUB : INK;
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: tokens of one fixed line
					<span key={i} style={{ color }}>
						{nb(t)}
					</span>
				);
			})}
		</>
	);
}

function CodeExcerpt({ excerpt }: { excerpt: Excerpt }) {
	return (
		<div
			style={{
				display: "flex",
				flexDirection: "column",
				width: 440,
				border: `1px solid ${LINE}`,
				borderRadius: 8,
				padding: "20px 22px",
				fontFamily: "Geist Mono",
				fontSize: 17,
				lineHeight: "28px",
			}}
		>
			{excerpt.lines.map((line, i) => {
				const hit =
					excerpt.mark?.line === i ? excerpt.mark.re.exec(line) : null;
				return (
					// biome-ignore lint/suspicious/noArrayIndexKey: lines of one fixed excerpt
					<div key={i} style={{ display: "flex", minHeight: 28 }}>
						{hit ? (
							<>
								<CodeTokens text={line.slice(0, hit.index)} />
								<span style={{ background: YELLOW, color: INK }}>
									{nb(hit[0])}
								</span>
								<CodeTokens text={line.slice(hit.index + hit[0].length)} />
							</>
						) : (
							<CodeTokens text={line} />
						)}
					</div>
				);
			})}
		</div>
	);
}

function PostFrame({
	eyebrow,
	title,
	meta,
	lede,
	excerpt,
	path,
}: {
	eyebrow: string;
	title: string;
	/** One mono line under the title (a post's date and reading time). */
	meta?: string;
	/** A sentence that wraps under the title (a docs page's lede). */
	lede?: string;
	excerpt: Excerpt | null;
	path: string;
}) {
	const size = title.length > 40 ? 52 : 60;
	return (
		<div
			style={{
				position: "relative",
				width: "100%",
				height: "100%",
				display: "flex",
				background: PAPER,
				padding: "0 80px",
				fontFamily: "Geist",
			}}
		>
			<div
				style={{
					width: excerpt ? 540 : 1000,
					height: 540,
					display: "flex",
					flexDirection: "column",
					justifyContent: "center",
					gap: 26,
				}}
			>
				<T size={20} color={SUB} style={{ letterSpacing: 2 }}>
					{eyebrow}
				</T>
				<span
					style={{
						fontWeight: 500,
						fontSize: size,
						color: INK,
						lineHeight: 1.08,
						letterSpacing: -size * 0.035,
					}}
				>
					{title}
				</span>
				{meta ? (
					<T size={20} color={SUB}>
						{meta}
					</T>
				) : null}
				{lede ? (
					<span
						style={{
							fontSize: 26,
							color: SUB,
							lineHeight: 1.35,
							letterSpacing: -0.3,
						}}
					>
						{lede}
					</span>
				) : null}
			</div>
			{excerpt ? (
				<div
					style={{
						position: "absolute",
						top: 0,
						right: 80,
						height: 540,
						display: "flex",
						alignItems: "center",
					}}
				>
					<CodeExcerpt excerpt={excerpt} />
				</div>
			) : null}
			<Footer path={path} />
		</div>
	);
}

/** The index card's art: the latest published posts, as the index lists them. */
function ArtBlog() {
	const latest = getPublishedPosts()
		.sort((a, b) => b.number - a.number)
		.slice(0, 3);
	return (
		<div style={{ display: "flex", flexDirection: "column", width: 440 }}>
			{latest.map((post) => (
				<div
					key={post.slug}
					style={{
						display: "flex",
						gap: 18,
						padding: "18px 0",
						borderTop: `1px solid ${LINE}`,
					}}
				>
					<T size={16} color={SUB}>
						{String(post.number).padStart(2, "0")}
					</T>
					<span
						style={{
							fontFamily: "Geist",
							fontWeight: 500,
							fontSize: 24,
							lineHeight: 1.2,
							letterSpacing: -0.6,
							color: INK,
						}}
					>
						{post.title}
					</span>
				</div>
			))}
		</div>
	);
}

const WRITING_CARDS: { file: string; frame: React.ReactElement }[] = [
	{
		file: "writing.png",
		frame: (
			<Frame
				file="writing.png"
				eyebrow="BLOG"
				line1="Notes from"
				line2="the index."
				size={76}
				path={`${SITE}/blog`}
				artifact={<ArtBlog />}
			/>
		),
	},
	// All posts, drafts included — flipping a draft live shouldn't need a re-run.
	...(await Promise.all(
		POSTS.map(async (post) => ({
			file: `writing-${post.slug}.png`,
			frame: (
				<PostFrame
					eyebrow={`BLOG · ${String(post.number).padStart(2, "0")}`}
					title={post.title}
					meta={`${longDate(post.date)} · ${post.readingTime}`}
					excerpt={await heroExcerpt(join(POSTS_DIR, post.slug, "page.mdx"))}
					path={`${SITE}/blog`}
				/>
			),
		})),
	)),
];

// Each docs page gets its own card, written next to the page as
// opengraph-image.png so Next serves it for that route (and X falls back to
// it). The docs index keeps the docs.png card from the docs layout.
const DOCS_DIR = join(process.cwd(), "src/app/(www)/docs");
const LEDE_CHARS = 120;

/** The page's first sentence under its H1, as plain text. */
function docsLede(mdx: string): string {
	const body = mdx
		.slice(mdx.search(/^# .+$/m))
		.split("\n")
		.slice(1);
	const para =
		body.find(
			(l) => l.trim() && !/^[<#`|>-]|^(import|export) /.test(l.trim()),
		) ?? "";
	const text = para
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/[`*_]/g, "")
		.trim();
	const first = /^.+?[.!?](?=\s|$)/.exec(text)?.[0] ?? text;
	if (first.length <= LEDE_CHARS) return first;
	const cut = first.lastIndexOf(" ", LEDE_CHARS - 1);
	return `${first.slice(0, cut)}…`;
}

const DOCS_CARDS: { file: string; title: string; frame: React.ReactElement }[] =
	await Promise.all(
		(await readdir(DOCS_DIR, { recursive: true }))
			.filter((f) => f.endsWith("page.mdx") && f !== "page.mdx")
			.sort()
			.map(async (f) => {
				const slug = dirname(f);
				const page = join(DOCS_DIR, f);
				const mdx = await readFile(page, "utf8");
				const title = (/^# (.+)$/m.exec(mdx)?.[1]?.trim() ?? slug).replace(
					/`/g,
					"",
				);
				return {
					file: join(DOCS_DIR, slug, "opengraph-image.png"),
					title,
					frame: (
						<PostFrame
							eyebrow="DOCS"
							title={title}
							lede={docsLede(mdx)}
							excerpt={await heroExcerpt(page)}
							path={`${SITE}/docs/${slug}`}
						/>
					),
				};
			}),
	);

const cardHashes: Record<string, string> = {};

for (const spec of CARDS) {
	const res = new ImageResponse(<Frame {...spec} />, { ...SIZE, fonts });
	const buf = Buffer.from(await res.arrayBuffer());
	await writeFile(join(OUT_DIR, spec.file), buf);
	cardHashes[spec.file] = createHash("sha256")
		.update(buf)
		.digest("hex")
		.slice(0, 8);
	console.log(`✓ ${spec.file}  (${buf.length.toLocaleString()} bytes)`);
}

for (const spec of WRITING_CARDS) {
	const res = new ImageResponse(spec.frame, { ...SIZE, fonts });
	const buf = Buffer.from(await res.arrayBuffer());
	await writeFile(join(OUT_DIR, spec.file), buf);
	cardHashes[spec.file] = createHash("sha256")
		.update(buf)
		.digest("hex")
		.slice(0, 8);
	console.log(`✓ ${spec.file}  (${buf.length.toLocaleString()} bytes)`);
}

await writeFile(
	join(process.cwd(), "src/generated/og-cards.json"),
	`${JSON.stringify(Object.fromEntries(Object.entries(cardHashes).sort()), null, "\t")}\n`,
);

for (const spec of DOCS_CARDS) {
	const res = new ImageResponse(spec.frame, { ...SIZE, fonts });
	const buf = Buffer.from(await res.arrayBuffer());
	await writeFile(spec.file, buf);
	await writeFile(
		spec.file.replace(/\.png$/, ".alt.txt"),
		`${spec.title} — secondlayer docs`,
	);
	console.log(
		`✓ docs/${spec.file.slice(DOCS_DIR.length + 1)}  (${buf.length.toLocaleString()} bytes)`,
	);
}

console.log(
	"\nDone — wrote",
	CARDS.length + WRITING_CARDS.length,
	"cards to public/og/ and",
	DOCS_CARDS.length,
	"docs cards next to their pages",
);
