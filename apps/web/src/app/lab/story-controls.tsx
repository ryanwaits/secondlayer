"use client";

import { AsleepState } from "@/components/account/asleep-state";
import { BillingBody } from "@/components/account/billing/billing-screen";
import { LimitsAndEmails } from "@/components/account/billing/limits-and-emails";
import { AddCredits, useCheckout } from "@/components/account/credits-panel";
import {
	EXAMPLE_KEYS,
	EXAMPLE_KEYS_STALE,
	EXAMPLE_NEW_KEY,
	KEYS_EXAMPLE_NOW,
} from "@/components/account/keys/key.fixtures";
import { KeysBody } from "@/components/account/keys/keys-screen";
import {
	NameStep,
	NewKeyFlow,
	RevealStep,
	useKeyFlow,
} from "@/components/account/keys/new-key-flow";
import { FirstRowsGuide } from "@/components/account/overview/first-rows-guide";
import {
	OVERVIEW_ROWS,
	OnboardingSentence,
	OverviewBody,
	SUBGRAPH_HEAD,
	onboardingSteps,
} from "@/components/account/overview/overview-section";
import {
	exampleOverview,
	exampleStack,
	exampleSubgraph,
	exampleSubgraphFinding,
	exampleWebhooks,
	serverErrorsInsight,
} from "@/components/account/overview/overview.fixtures";
import { RowsBody } from "@/components/account/rows/rows-panel";
import { SubgraphRows } from "@/components/account/subgraphs/list-screen";
import { AttemptList } from "@/components/account/webhooks/detail-panel";
import { TitleRow } from "@/components/account/webhooks/detail-panel";
import { WebhooksListBody } from "@/components/account/webhooks/list-panel";
import { PayloadPanel } from "@/components/account/webhooks/payload-view";
import { rowModel } from "@/components/account/webhooks/rows";
import {
	FIXTURE_HOURS,
	attempt,
	summary,
} from "@/components/account/webhooks/webhook.fixtures";
import { type AmountOption, AmountPicker } from "@/components/amount-picker";
import { Choice } from "@/components/choice";
import { HeatStrip } from "@/components/dashboard/charts/heat-strip";
import {
	Checklist,
	PlaceholderRows,
} from "@/components/dashboard/shell/onboarding";
import { Logo } from "@/components/logo";
import { notify } from "@/components/toast/notify";
import { ToastHost } from "@/components/toast/toast-host";
import type { IndexView } from "@/lib/index-view";
import type { RowsDay, RowsResponse } from "@/lib/rows";
import type { ConnectedApp } from "@/lib/types";
import type { ChainTrigger } from "@secondlayer/sdk";
import type {} from "@secondlayer/shared/schemas/webhooks";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
	type CSSProperties,
	type ReactNode,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import type { NavItem } from "./tree";

const DESIGN_URL =
	"https://github.com/ryanwaits/secondlayer/blob/main/DESIGN.md#6-components";

export function LabChrome({
	items,
	children,
}: { items: NavItem[]; children: ReactNode }) {
	const pathname = usePathname();
	const router = useRouter();
	const [query, setQuery] = useState("");
	const needle = query.trim().toLowerCase();
	const shown = needle
		? items.filter(
				(item) =>
					item.label.toLowerCase().includes(needle) ||
					item.group.toLowerCase().includes(needle),
			)
		: items;
	const groups = [...new Set(shown.map((item) => item.group))];

	return (
		<>
			<header className="lab-bar">
				<Link href="/lab" className="lab-brand">
					<Logo size={20} />
					<span>/ Lab</span>
				</Link>
				<span className="lab-chip">internal · preview only</span>
				<div className="lab-find">
					<input
						type="search"
						value={query}
						placeholder="Find a component"
						aria-label="Find a component"
						onChange={(event) => setQuery(event.target.value)}
						onKeyDown={(event) => {
							if (event.key === "Enter" && shown[0]) router.push(shown[0].href);
						}}
					/>
				</div>
				<a
					className="lab-design"
					href={DESIGN_URL}
					target="_blank"
					rel="noreferrer"
				>
					DESIGN.md §6
				</a>
			</header>
			<div className="lab-body">
				<nav className="lab-tree" aria-label="Stories">
					{groups.map((group) => (
						<div key={group} className="lab-group">
							<p className="lab-group-name">{group}</p>
							{shown
								.filter((item) => item.group === group)
								.map((item) => (
									<Link
										key={item.href}
										href={item.href}
										aria-current={pathname === item.href ? "page" : undefined}
									>
										{item.label}
									</Link>
								))}
						</div>
					))}
					{shown.length === 0 && <p className="lab-empty">No match.</p>}
				</nav>
				<select
					className="lab-select"
					aria-label="Stories"
					value={shown.some((item) => item.href === pathname) ? pathname : ""}
					onChange={(event) => router.push(event.target.value)}
				>
					<option value="" disabled>
						Pick a story
					</option>
					{groups.map((group) => (
						<optgroup key={group} label={group}>
							{shown
								.filter((item) => item.group === group)
								.map((item) => (
									<option key={item.href} value={item.href}>
										{item.label}
									</option>
								))}
						</optgroup>
					))}
				</select>
				<main className="lab-main">{children}</main>
			</div>
		</>
	);
}

const THEMES = [
	{ value: "light", label: "Light" },
	{ value: "dark", label: "Dark" },
	{ value: "both", label: "Both" },
];

const VIEWPORTS = [
	{ value: "desktop", label: "Desktop" },
	{ value: "400", label: "400" },
];

const VIEW_KEY = "lab:view";

export type StoryViewProps = {
	storyId: string;
	variants: { id: string; label: string; node: ReactNode }[];
	width?: { min: number; max: number; value: number };
	stack?: boolean;
	panes: { id: string; label: string; node: ReactNode }[];
};

function FrameEmbed({ src, title }: { src: string; title: string }) {
	const ref = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(0);
	const observer = useRef<ResizeObserver | null>(null);

	const attach = useCallback(() => {
		const root = ref.current?.contentDocument?.documentElement;
		if (!root) return;
		observer.current?.disconnect();
		// offsetHeight is the content's height; scrollHeight never drops below the frame's.
		const measure = () => setHeight(root.offsetHeight);
		measure();
		observer.current = new ResizeObserver(measure);
		observer.current.observe(root);
	}, []);

	// The frame may finish loading before hydration, so onLoad alone can miss it.
	useEffect(() => {
		if (ref.current?.contentDocument?.readyState === "complete") attach();
		return () => observer.current?.disconnect();
	}, [attach]);

	return (
		<iframe
			ref={ref}
			className="lab-vp"
			src={src}
			title={title}
			width={400}
			height={height || 200}
			onLoad={attach}
		/>
	);
}

/**
 * The story's controls. Every variant and pane is already in the page as
 * server markup; this component only chooses which one is visible, which theme
 * frames show and how wide the stage is. The 400 viewport swaps the inline
 * frames for iframes, since only an iframe has a viewport of its own.
 */
export function StoryView({
	storyId,
	variants,
	width,
	stack,
	panes,
}: StoryViewProps) {
	const [theme, setTheme] = useState("both");
	const [viewport, setViewport] = useState("desktop");
	const [variant, setVariant] = useState(variants[0]?.id ?? "");
	const [px, setPx] = useState(width?.value ?? 0);
	const [tab, setTab] = useState("controls");

	useEffect(() => {
		try {
			const saved = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "{}");
			if (THEMES.some((t) => t.value === saved.theme)) setTheme(saved.theme);
			if (VIEWPORTS.some((v) => v.value === saved.viewport))
				setViewport(saved.viewport);
		} catch {}
	}, []);
	const remember = (next: { theme: string; viewport: string }) => {
		try {
			localStorage.setItem(VIEW_KEY, JSON.stringify(next));
		} catch {}
	};

	const tabs = [{ id: "controls", label: "Controls" }, ...panes];

	return (
		<>
			<div className="lab-toolbar">
				<div className="lab-field">
					<span id="lab-theme-label">Theme</span>
					<Choice
						name="lab-theme"
						labelledBy="lab-theme-label"
						options={THEMES}
						value={theme}
						onChange={(value) => {
							setTheme(value);
							remember({ theme: value, viewport });
						}}
					/>
				</div>
				<div className="lab-field">
					<span id="lab-viewport-label">Viewport</span>
					<Choice
						name="lab-viewport"
						labelledBy="lab-viewport-label"
						options={VIEWPORTS}
						value={viewport}
						onChange={(value) => {
							setViewport(value);
							remember({ theme, viewport: value });
						}}
					/>
				</div>
			</div>
			<div
				className="lab-stage"
				data-theme={theme}
				data-vp={viewport}
				data-stack={stack || undefined}
				style={width ? ({ "--lab-w": `${px}px` } as CSSProperties) : undefined}
			>
				{viewport === "400" ? (
					<div className="lab-vps">
						{THEMES.filter(
							(t) =>
								t.value !== "both" && (theme === "both" || theme === t.value),
						).map((t) => (
							<FrameEmbed
								key={`${variant}-${t.value}`}
								src={`/lab/frame/${storyId}/${variant}/${t.value}`}
								title={`${t.label} frame at 400px`}
							/>
						))}
					</div>
				) : (
					variants.map((v) => (
						<div key={v.id} hidden={v.id !== variant}>
							{v.node}
						</div>
					))
				)}
			</div>
			<div className="lab-panel">
				<div className="tabbar" role="tablist">
					{tabs.map((t) => (
						<button
							key={t.id}
							type="button"
							role="tab"
							id={`lab-tab-${t.id}`}
							aria-selected={tab === t.id}
							aria-controls={`lab-pane-${t.id}`}
							onClick={() => setTab(t.id)}
						>
							{t.label}
						</button>
					))}
				</div>
				<div
					role="tabpanel"
					id="lab-pane-controls"
					aria-labelledby="lab-tab-controls"
					hidden={tab !== "controls"}
					className="lab-pane"
				>
					<div className="lab-field">
						<span id="lab-variant-label">Variant</span>
						<Choice
							name="lab-variant"
							labelledBy="lab-variant-label"
							options={variants.map((v) => ({ value: v.id, label: v.label }))}
							value={variant}
							onChange={setVariant}
						/>
					</div>
					{width && (
						<label className="lab-field lab-range">
							<span>Container width</span>
							<input
								type="range"
								min={width.min}
								max={width.max}
								value={px}
								onChange={(event) => setPx(Number(event.target.value))}
							/>
							<output>{px}px</output>
						</label>
					)}
				</div>
				{panes.map((pane) => (
					<div
						key={pane.id}
						role="tabpanel"
						id={`lab-pane-${pane.id}`}
						aria-labelledby={`lab-tab-${pane.id}`}
						hidden={tab !== pane.id}
						className="lab-pane"
					>
						{pane.node}
					</div>
				))}
			</div>
		</>
	);
}

export function HeatStripDemo({
	hours,
	now,
}: { hours: readonly { n: number; f: number }[]; now: number }) {
	const [clicked, setClicked] = useState<number | null>(null);
	return (
		<div style={{ display: "grid", gap: 12 }}>
			<HeatStrip
				hours={hours}
				now={now}
				label="Deliveries by hour, last 7 days"
				onCellClick={setClicked}
			/>
			<span
				style={{ font: "400 12px var(--font-mono-stack)", color: "var(--sub)" }}
			>
				{clicked === null ? "Click a cell" : `Opened hour ${clicked}`}
			</span>
		</div>
	);
}

export function AmountDemo({
	name,
	options,
	initial,
}: {
	name: string;
	options: readonly AmountOption[];
	initial: string;
}) {
	const [value, setValue] = useState(initial);
	return (
		<AmountPicker
			name={name}
			legend="Amount"
			options={options}
			value={value}
			onChange={setValue}
		/>
	);
}

export function WebhookHeaderDemo({
	name,
	managedBy,
}: { name: string; managedBy: string | null }) {
	const [saved, setSaved] = useState(name);
	return (
		<TitleRow
			name={saved}
			managedBy={managedBy}
			onRename={async (next) => {
				setSaved(next);
				return true;
			}}
		/>
	);
}

const PAYLOAD_STORY_SENT = {
	type: "chain.print_event.apply",
	timestamp: "2026-10-16T17:39:14.000Z",
	data: {
		event: {
			data: {
				topic: "print",
				value: {
					topic: "unstake",
					signer:
						"SPMPMA1V6P430M8C91QS1G9XJ95S59JS1TZFZ4Q4.fastpool-max500-signer-manager",
					staker: "SP134V7CBZZ4C356R2WTNE1522GGCZJ6YRN2A5SWG",
					"amount-ustx": "100000000000",
					"unlock-cycle": "146",
					"first-reward-cycle": "143",
					"unlock-burn-height": "972650",
				},
				raw_value:
					"0x0c000000070b616d6f756e742d75737478010000000000000000000000174876e8001266697273742d7265776172642d6379636c65010000000000000000000000000000008f067369676e65720616296a283b358830510c486f90c13d924b92a6590e1e66617374706f6f6c2d6d61783530302d7369676e65722d6d616e61676572067374616b65720516464d9d8bffc8c194d817355704a21420cfc8dec505746f7069630d00000007756e7374616b6512756e6c6f636b2d6275726e2d68656967687401000000000000000000000000000ed76a0c756e6c6f636b2d6379636c650100000000000000000000000000000092",
				contract_id: "SP000000000000000000002Q6VF78.pox-5",
			},
			type: "contract_event",
			tx_id:
				"0x9b5aa03c09d0c7f0939d0398e60ac7a521b23c3ce92a9781e9bbfe86604dcc41",
			event_index: 2,
		},
		tx_id: "0x9b5aa03c09d0c7f0939d0398e60ac7a521b23c3ce92a9781e9bbfe86604dcc41",
		action: "apply",
		trigger: "print_event",
		canonical: true,
		block_hash:
			"0xb2b876c112e5525d2ce463732a34ecd64ad7507cbdf85f21a26a050028b89d1d",
		block_time: "2026-10-16T17:39:03.000Z",
		block_height: 9227006,
	},
};

const PAYLOAD_STORY_TRIGGERS: ChainTrigger[] = [
	{
		type: "print_event",
		contractId: "SP000000000000000000002Q6VF78.pox-5",
		where: {
			signer: [
				"SP21YTSM60CAY6D011EZVEVNKXVW8FVZE198XEFFP.fastpool-1-signer-manager",
				"SPMPMA1V6P430M8C91QS1G9XJ95S59JS1TZFZ4Q4.fastpool-max500-signer-manager",
			],
		},
	},
];

export function PayloadViewDemo({
	kept,
	asleep = false,
	retried = false,
}: { kept: boolean; asleep?: boolean; retried?: boolean }) {
	const response = JSON.stringify({
		args: {},
		data: PAYLOAD_STORY_SENT,
		headers: { host: "postman-echo.com", "content-type": "application/json" },
		url: "https://postman-echo.com/post",
	});
	const attempts = retried
		? [
				attempt({
					id: "d_a1",
					attempt: 1,
					statusCode: 503,
					errorMessage: "upstream connect error",
					durationMs: 31,
					dispatchedAt: "2026-10-16T17:39:14.000Z",
				}),
				attempt({
					id: "d_a2",
					attempt: 2,
					statusCode: 503,
					errorMessage: "upstream connect error",
					durationMs: 29,
					dispatchedAt: "2026-10-16T17:39:44.000Z",
				}),
				attempt({
					id: "d1",
					attempt: 3,
					statusCode: 200,
					durationMs: 163,
					responseBody: response,
					dispatchedAt: "2026-10-16T17:41:48.000Z",
				}),
			]
		: [attempt({ id: "d1", statusCode: 200, responseBody: response })];
	const panel = (
		<PayloadPanel
			load={
				asleep
					? { status: "asleep" }
					: {
							status: "ok",
							detail: {
								id: "d1",
								attempt: 1,
								statusCode: 200,
								durationMs: 163,
								dispatchedAt: "2026-10-16T17:39:14.000Z",
								errorMessage: null,
								responseBody: response,
								responseHeaders: null,
								outboxId: null,
								outboxStatus: null,
								eventType: "print_event",
								txId: PAYLOAD_STORY_SENT.data.tx_id,
								blockHeight: PAYLOAD_STORY_SENT.data.block_height,
								blockTime: PAYLOAD_STORY_SENT.data.block_time,
								eventIndex: 2,
								payload: kept ? PAYLOAD_STORY_SENT : null,
							},
						}
			}
			triggers={PAYLOAD_STORY_TRIGGERS}
			responseBody={response}
			statusCode={200}
			responseIsLatest
			host="postman-echo.com"
			webhookName="fastpool-pox5-test"
			attempts={attempts}
			finding={null}
		/>
	);
	if (!retried) return panel;
	return (
		<>
			<AttemptList
				attempts={attempts}
				selectedId="d1"
				onPick={() => {}}
				webhookId="wh_story"
				asleep
				finding={null}
			/>
			{panel}
		</>
	);
}

const ROWS_STORY_NOW = new Date("2026-10-15T12:00:00.000Z");

function rowsStoryData(exhausted: boolean): RowsResponse {
	const today = Date.UTC(2026, 9, 15);
	const daily: RowsDay[] = [];
	let monthRows = 0;
	let exhaustedOn: string | null = null;
	for (let i = 0; i < 30; i++) {
		const date = new Date(today - (29 - i) * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const wobble = (i * 37) % 9;
		let freeRows = 14_000 + wobble * 3_000;
		let paidRows = 0;
		if (exhausted && date >= "2026-10-01") {
			if (date < "2026-10-06") freeRows = 150_000;
			else if (date === "2026-10-06") {
				freeRows = 250_000;
				paidRows = 400_000;
			} else {
				freeRows = 0;
				paidRows = 30_000 + wobble * 6_000;
			}
		}
		const rows = freeRows + paidRows;
		if (date >= "2026-10-01") {
			if (!exhaustedOn && monthRows + rows >= 1_000_000) exhaustedOn = date;
			monthRows += rows;
		}
		daily.push({
			date,
			source: "index",
			rows,
			freeRows,
			paidRows,
			calls: Math.ceil(rows / 400),
			paidUsdMicros: String(paidRows * 5),
		});
	}
	const paidRows = daily.reduce(
		(sum, d) => (d.date >= "2026-10-01" ? sum + d.paidRows : sum),
		0,
	);
	return {
		allowance: {
			monthly: 1_000_000,
			usedThisMonth: monthRows,
			exhaustedOn,
			paidRowsThisMonth: paidRows,
			paidUsdMicrosThisMonth: String(paidRows * 5),
			resetsOn: "2026-11-01",
		},
		daily,
		hourlyToday: [],
		bySource: [
			{ source: "index", rows: 1_240_000, calls: 3_100 },
			{ source: "streams", rows: 310, calls: 8 },
		],
		histogram: [
			{ bucket: "1-9", calls: 1_900, rows: 5_000 },
			{ bucket: "10-99", calls: 420, rows: 18_000 },
			{ bucket: "100-499", calls: 260, rows: 70_000 },
			{ bucket: "500-999", calls: 60, rows: 45_000 },
			{ bucket: "1000+", calls: 480, rows: 480_000 },
		],
		errors: exhausted
			? [
					{
						status: 404,
						code: "NOT_FOUND",
						path: `/v1/proofs/tx/${"ab12".repeat(16)}`,
						count: 12,
						last: "2026-10-15T09:00:00.000Z",
					},
					{
						status: 400,
						code: "BAD_REQUEST",
						path: "/v1/index/events",
						count: 5,
						last: "2026-10-15T08:00:00.000Z",
					},
					...[
						"ft-transfers",
						"state-writes",
						"sbtc/deposits",
						"transactions",
						"pox5/events",
						"blocks",
						"mempool",
						"runes/balances",
					].map((name, i) => ({
						status: 400,
						code: "BAD_REQUEST",
						path: `/v1/index/${name}`,
						count: 4 - Math.floor(i / 3),
						last: "2026-10-15T06:00:00.000Z",
					})),
					{
						status: 500,
						code: "INTERNAL",
						path: "/v1/index/events",
						count: 2,
						last: "2026-10-15T07:00:00.000Z",
					},
				]
			: [],
	};
}

export function RowsDemo({ exhausted }: { exhausted: boolean }) {
	return (
		<RowsBody
			status="ok"
			data={rowsStoryData(exhausted)}
			now={ROWS_STORY_NOW}
			onRetry={() => {}}
		/>
	);
}

export function RowsEmptyDemo({ firstRun }: { firstRun: boolean }) {
	const data = rowsStoryData(false);
	return (
		<RowsBody
			status="ok"
			data={{
				...data,
				allowance: { ...data.allowance, usedThisMonth: 0 },
				daily: [],
				hourlyToday: [],
				bySource: [],
				errors: [],
			}}
			now={ROWS_STORY_NOW}
			onRetry={() => {}}
			keyState={firstRun ? "first" : "active"}
		/>
	);
}

export function OverviewOnboardingDemo({
	stage,
	firstRowsCode,
	firstRowsPrompt,
}: {
	stage: "no-key" | "key-made";
	firstRowsCode?: ReactNode;
	firstRowsPrompt?: ReactNode;
}) {
	const progress = {
		key: stage !== "no-key",
		read: false,
		push: false,
		complete: false,
	};
	const model = {
		progress,
		keyName: "laptop",
		flow: null,
		firstRows: firstRowsCode ? (
			<FirstRowsGuide
				code={firstRowsCode}
				prompt={firstRowsPrompt}
				onSkip={() => {}}
			/>
		) : undefined,
	};
	return (
		<>
			<OnboardingSentence progress={progress} />
			<Checklist steps={onboardingSteps(model)} />
			{stage === "no-key" ? (
				<PlaceholderRows
					rows={[
						{ state: 72, count: 40 },
						{ state: 58, count: 52 },
					]}
					note="These fill in as you go."
				/>
			) : null}
		</>
	);
}

export type OverviewDemoState =
	| "today"
	| "webhook-failing"
	| "webhook-attention"
	| "mixed-findings"
	| "stack-stopped"
	| "asleep"
	| "with-subgraph"
	| "no-keys"
	| "our-errors"
	| "many"
	| "loading";

function exampleManyWebhooks(now: Date) {
	const [first, second, ...waiting] = exampleWebhooks(now);
	const delivering = [first, second].filter((row) => row !== undefined);
	const copies = Array.from({ length: 6 }, (_, i) => {
		const source = delivering[i % delivering.length];
		if (!source) throw new Error("missing fixture");
		return {
			...source,
			webhook: {
				...source.webhook,
				id: `wh_many_${i + 1}`,
				name: `${source.webhook.name}-${i + 1}`,
				lastDeliveryAt: new Date(
					now.getTime() - (i + 1) * 45 * 60_000,
				).toISOString(),
			},
		};
	});
	return [...copies, ...waiting];
}

export function OverviewDemo({ state }: { state: OverviewDemoState }) {
	const [now] = useState(() => new Date());
	const subgraph = exampleSubgraph(now);
	const failing = exampleWebhooks(now, { failing: true });
	const props = {
		today: exampleOverview(now),
		"webhook-failing": exampleOverview(now, {
			rows: exampleWebhooks(now, { failing: true }),
		}),
		"webhook-attention": exampleOverview(now, {
			rows: exampleWebhooks(now, { attention: true }),
		}),
		"mixed-findings": exampleOverview(now, {
			rows: failing,
			subgraphFindings: [exampleSubgraphFinding()],
			inbox: [
				...failing.flatMap((row) => row.insights),
				exampleSubgraphFinding(),
				serverErrorsInsight(),
			],
			subgraphs: (
				<SubgraphRows
					items={[subgraph.item]}
					health={{ [subgraph.item.name]: subgraph.health }}
					insights={[exampleSubgraphFinding()]}
					head={SUBGRAPH_HEAD}
				/>
			),
		}),
		"stack-stopped": exampleOverview(now, {
			stack: exampleStack("stopped", now),
			billing: { creditsUsdMicros: "0", spentThisMonthUsdMicros: "1910000" },
		}),
		asleep: exampleOverview(now, {
			rows: null,
			asleep: true,
			stack: exampleStack("stopped", now),
		}),
		"with-subgraph": exampleOverview(now, {
			subgraphs: (
				<SubgraphRows
					items={[subgraph.item]}
					health={{ [subgraph.item.name]: subgraph.health }}
					head={SUBGRAPH_HEAD}
				/>
			),
		}),
		"no-keys": exampleOverview(now, { keys: [] }),
		"our-errors": exampleOverview(now, {
			inbox: [serverErrorsInsight()],
		}),
		many: exampleOverview(now, {
			rows: exampleManyWebhooks(now),
			subgraphs: (
				<SubgraphRows
					items={Array.from({ length: OVERVIEW_ROWS }, (_, i) => ({
						...subgraph.item,
						name: `${subgraph.item.name}-${i + 1}`,
					}))}
					health={Object.fromEntries(
						Array.from({ length: OVERVIEW_ROWS }, (_, i) => [
							`${subgraph.item.name}-${i + 1}`,
							subgraph.health,
						]),
					)}
					head={SUBGRAPH_HEAD}
					viewAll={{ total: 7, href: "/account/subgraphs", noun: "subgraphs" }}
				/>
			),
		}),
		loading: exampleOverview(now, {
			pending: { list: true, strip: true, all: true },
		}),
	}[state];
	return <OverviewBody {...props} />;
}

const EXAMPLE_APPS: ConnectedApp[] = [
	{
		id: "6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b",
		clientName: "Claude Code (secondlayer)",
		createdAt: "2026-10-18T10:00:00.000Z",
		lastUsedAt: "2026-10-18T11:00:00.000Z",
	},
	{
		id: "0a9b8c7d-6e5f-4a3b-8c2d-1e0f9a8b7c6d",
		clientName: "Cursor",
		createdAt: "2026-10-02T09:00:00.000Z",
		lastUsedAt: null,
	},
];

function KeyFlowDemo() {
	const [flow, dispatch] = useKeyFlow({ step: "naming", error: null });
	return (
		<>
			<button type="button" onClick={() => dispatch({ type: "open" })}>
				New key
			</button>
			<NewKeyFlow
				flow={flow}
				dispatch={dispatch}
				create={async () => EXAMPLE_NEW_KEY}
			/>
		</>
	);
}

export function KeysDemo({
	view,
}: {
	view:
		| "all-in-use"
		| "stale"
		| "open"
		| "name"
		| "name-repeat"
		| "reveal"
		| "apps"
		| "flow"
		| "load-failed"
		| "empty";
}) {
	const noop = () => {};
	if (view === "flow") return <KeyFlowDemo />;
	if (view === "load-failed") {
		return (
			<KeysBody
				keys={null}
				now={KEYS_EXAMPLE_NOW}
				onNew={noop}
				onRetry={noop}
			/>
		);
	}
	if (view === "empty") {
		return (
			<KeysBody
				keys={[]}
				now={KEYS_EXAMPLE_NOW}
				onNew={noop}
				flow={<NameStep onSubmit={noop} />}
			/>
		);
	}
	if (view === "name" || view === "name-repeat") {
		return (
			<NameStep
				initialName={view === "name-repeat" ? "ci" : ""}
				existingNames={["prod-indexer", "ci", "laptop"]}
				onSubmit={noop}
				onCancel={noop}
			/>
		);
	}
	if (view === "reveal") {
		return <RevealStep value={EXAMPLE_NEW_KEY} name="laptop" onDone={noop} />;
	}
	return (
		<KeysBody
			keys={view === "stale" ? EXAMPLE_KEYS_STALE : EXAMPLE_KEYS}
			apps={view === "apps" ? EXAMPLE_APPS : undefined}
			now={KEYS_EXAMPLE_NOW}
			onNew={noop}
			onRotated={noop}
			initialOpen={view === "open" ? "a1b2c3d4" : null}
		/>
	);
}

export type BillingDemoState = "normal" | "low" | "stopped" | "fresh";

const BILLING_NOW = new Date("2026-10-16T12:00:00.000Z");

function billingDaily() {
	const out = [];
	for (let d = 1; d <= 16; d++) {
		const date = `2026-10-${String(d).padStart(2, "0")}`;
		out.push({
			date,
			unit: "memory.gb_hour",
			usdMicros: String(90_000 + d * 4_000),
		});
		out.push({
			date,
			unit: "rows.delivered",
			usdMicros: String((d % 5) * 11_000),
		});
	}
	return out;
}

export function BillingDemo({ state }: { state: BillingDemoState }) {
	const co = useCheckout();
	const fresh = state === "fresh";
	const stopped = state === "stopped";
	const credits =
		state === "normal" ? "28060000" : state === "low" ? "800000" : "0";
	const billing = fresh
		? { creditsUsdMicros: "0", spentThisMonthUsdMicros: "0" }
		: { creditsUsdMicros: credits, spentThisMonthUsdMicros: "11340000" };
	const burn = fresh
		? null
		: { rateDayUsdMicros: stopped ? "0" : "146145", windowHours: 24 };
	const [capUsd, setCapUsd] = useState<number | null>(fresh ? null : 100);
	return (
		<BillingBody
			now={BILLING_NOW}
			billing={billing}
			burn={burn}
			service={
				fresh
					? null
					: {
							state: stopped ? "stopped" : "running",
							lastChargedAt: null,
							memory24h: [],
						}
			}
			usage={
				fresh
					? []
					: [
							{
								unit: "rows.delivered",
								quantity: "2400000",
								usdMicros: "1400000",
							},
							{ unit: "memory.gb_hour", quantity: "310", usdMicros: "8680000" },
							{
								unit: "webhook.event",
								quantity: "126000",
								usdMicros: "1260000",
							},
						]
			}
			daily={fresh ? [] : billingDaily()}
			capUsd={capUsd}
			onCapChange={setCapUsd}
			credits={
				fresh
					? []
					: [
							{
								occurredAt: "2026-10-09T10:00:00.000Z",
								kind: "topup",
								source: "stripe",
								usdMicros: "25000000",
							},
							{
								occurredAt: "2026-10-01T10:00:00.000Z",
								kind: "grant",
								source: "welcome",
								usdMicros: "5000000",
							},
						]
			}
			addCredits={
				<AddCredits
					band
					co={co}
					billing={billing}
					burn={burn}
					stopped={stopped}
				/>
			}
			settings={
				<LimitsAndEmails
					capUsd={capUsd}
					onCapChange={setCapUsd}
					spentUsd={Number(billing.spentThisMonthUsdMicros) / 1_000_000}
				/>
			}
		/>
	);
}

export function LabToaster() {
	return <ToastHost position="bottom-center" />;
}

export function ToastsDemo() {
	return (
		<div
			className="lab-toasts"
			style={{ display: "flex", flexWrap: "wrap", gap: 8 }}
		>
			<button
				type="button"
				className="btn btn-sec"
				onClick={() =>
					notify.done(
						<>
							Paused <code>fastpool-pox5-test</code>
						</>,
						{ desc: "Events wait for you.", undo: () => {} },
					)
				}
			>
				Done with undo
			</button>
			<button
				type="button"
				className="btn btn-sec"
				onClick={() =>
					notify.ok("Test answered 200 in 142 ms", {
						desc: "hooks.example.com",
					})
				}
			>
				Ok
			</button>
			<button
				type="button"
				className="btn btn-sec"
				onClick={() =>
					notify.fail("Couldn't pause fastpool-pox5-test", {
						desc: "The API did not answer. Nothing changed.",
						retry: () => {},
					})
				}
			>
				Fail with retry
			</button>
			<button
				type="button"
				className="btn btn-sec"
				onClick={() => {
					const id = notify.busy("Requeueing 22 deliveries…");
					setTimeout(
						() =>
							notify.ok("Requeued 22", {
								id,
								desc: "They go out with live events.",
							}),
						1500,
					);
				}}
			>
				Busy, then ok
			</button>
			<button
				type="button"
				className="btn btn-sec"
				onClick={() => notify.done("Prompt copied", { quick: true })}
			>
				Quick
			</button>
			<LabToaster />
		</div>
	);
}

export function WebhooksIndexDemo({
	count,
	initialView,
	pauses = false,
	staleReceiver,
}: {
	count: number;
	initialView?: IndexView;
	pauses?: boolean;
	staleReceiver?: "clock" | "server";
}) {
	const week = (delivered: number, failedFrom = 168) => ({
		delivered: Array.from({ length: 168 }, (_, i) =>
			i >= failedFrom ? 0 : Math.round(delivered * (0.4 + ((i * 7) % 11) / 11)),
		),
		failed: Array.from({ length: 168 }, (_, i) =>
			i >= failedFrom ? 6 + (i % 4) : 0,
		),
	});
	const webhooks = [
		["sbtc-deposits", "wh_1", 90],
		["bns-names", "wh_2", 12],
		["token-transfers", "wh_3", 240],
		["signer-payouts", "wh_4", 4],
		["nft-sales", "wh_5", 30],
		["dao-votes", "wh_6", 2],
	] as const;
	const rows = webhooks.slice(0, count).map(([name, id, rate], i) =>
		rowModel(
			summary({
				id,
				name,
				...(staleReceiver && name === "token-transfers"
					? {
							circuitFailures: 10,
							lastSuccessAt: "2026-10-01T00:00:00.000Z",
							...(staleReceiver === "server" ? { health: "ok" as const } : {}),
						}
					: {}),
				...(name === "dao-votes" || (pauses && name === "signer-payouts")
					? {
							status: "paused" as const,
							pauseReason: name === "dao-votes" ? "user" : "circuit",
							circuitOpenedAt:
								name === "dao-votes" ? null : "2026-10-15T09:00:00.000Z",
							circuitFailures: name === "dao-votes" ? 0 : 20,
						}
					: { status: "active" as const }),
			}),
			name === "bns-names" ? week(rate, 140) : week(rate + i),
			FIXTURE_HOURS,
			[],
		),
	);
	return (
		<WebhooksListBody
			rows={rows}
			hours={FIXTURE_HOURS}
			notice={null}
			onOpenHour={() => {}}
			initialView={initialView}
		/>
	);
}

export function AsleepWakeDemo({ outcome }: { outcome: "never" | "errors" }) {
	return (
		<AsleepState
			wake={
				outcome === "never"
					? () => new Promise(() => {})
					: async () => ({ kind: "error", message: "Couldn't reach the API" })
			}
		/>
	);
}
