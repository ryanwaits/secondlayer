export interface DocsNavItem {
	title: string;
	href: string;
}
export type DocsTab = "docs" | "guides" | "agents" | "reference";
export interface DocsNavGroup {
	label: string;
	tab: DocsTab;
	items: DocsNavItem[];
}

export const DOCS_NAV: DocsNavGroup[] = [
	{
		label: "Overview",
		tab: "docs",
		items: [
			{ title: "Get Started", href: "/docs" },
			{ title: "Build Your First Index", href: "/docs/first-index" },
		],
	},
	{
		label: "Core",
		tab: "docs",
		items: [
			{ title: "Keys and Billing", href: "/docs/authentication" },
			{ title: "Cursors and Pages", href: "/docs/cursors" },
			{ title: "Checkpoints", href: "/docs/checkpoints" },
			{ title: "Reorgs", href: "/docs/reorgs" },
			{ title: "Filters", href: "/docs/filters" },
			{ title: "Verify", href: "/docs/verification" },
		],
	},
	{
		label: "Products",
		tab: "docs",
		items: [
			{ title: "Archive", href: "/docs/archive" },
			{ title: "Streams", href: "/docs/streams" },
			{ title: "Index", href: "/docs/index" },
			{ title: "Subgraphs", href: "/docs/subgraphs" },
			{ title: "Webhooks", href: "/docs/webhooks" },
		],
	},
	{
		label: "Data",
		tab: "docs",
		items: [
			{ title: "Transfers", href: "/docs/transfers" },
			{ title: "Contract Calls", href: "/docs/contract-calls" },
			{ title: "Print Events", href: "/docs/print-events" },
			{ title: "Contract State", href: "/docs/contract-state" },
			{ title: "PoX-5", href: "/docs/pox5" },
			{ title: "sBTC", href: "/docs/sbtc" },
			{ title: "Runes", href: "/docs/runes" },
			{ title: "Bitcoin Outputs", href: "/docs/bitcoin-outputs" },
		],
	},
	{
		label: "Run It",
		tab: "docs",
		items: [
			{ title: "Self-host", href: "/docs/self-host" },
			{ title: "Deploy a Consumer", href: "/docs/deploy" },
			{ title: "Sinks", href: "/docs/sinks" },
			{ title: "Local Chain", href: "/docs/local-chain" },
		],
	},
	{
		label: "Build with an Agent",
		tab: "agents",
		items: [
			{ title: "Agents", href: "/docs/agents" },
			{ title: "Skill", href: "/docs/skills" },
		],
	},
	{
		label: "Connect an Agent",
		tab: "agents",
		items: [
			{ title: "Connect an Agent", href: "/docs/mcp" },
			{ title: "Remote Server", href: "/docs/mcp/remote" },
			{ title: "Local Server", href: "/docs/mcp/local" },
			{ title: "Sign-in and Permissions", href: "/docs/mcp/permissions" },
			{ title: "Tools", href: "/docs/mcp/tools" },
			{ title: "Report a Problem", href: "/docs/report-a-problem" },
		],
	},
	{
		label: "Guides",
		tab: "guides",
		items: [
			{ title: "Guides", href: "/docs/guides" },
			{
				title: "Listen for Contract Events",
				href: "/docs/guides/listen-for-contract-events",
			},
			{
				title: "Index a Contract into Postgres",
				href: "/docs/guides/index-contract-into-postgres",
			},
		],
	},
	{
		label: "Reference",
		tab: "reference",
		items: [
			{ title: "API", href: "/docs/api-reference" },
			{ title: "SDK", href: "/docs/sdk" },
			{ title: "CLI", href: "/docs/cli" },
		],
	},
];

export interface DocsNavPage {
	href: string;
	title: string;
	group: string;
	tab: DocsTab;
}

export const DOCS_FOOTER: DocsNavItem[] = [
	{ title: "Changelog", href: "/docs/changelog" },
];

export function docsSidebarPages(): DocsNavPage[] {
	return DOCS_NAV.flatMap((group) =>
		group.items.map((item) => ({
			href: item.href,
			title: item.title,
			group: group.label,
			tab: group.tab,
		})),
	);
}

export function docsNavPages(): DocsNavPage[] {
	return [
		...docsSidebarPages(),
		...DOCS_FOOTER.map((item) => ({
			...item,
			group: "Overview",
			tab: "docs" as const,
		})),
	];
}

const TAB_LABELS: Record<DocsTab, string> = {
	docs: "Docs",
	guides: "Guides",
	agents: "Agents",
	reference: "Reference",
};

export const DOCS_TABS = (Object.keys(TAB_LABELS) as DocsTab[]).map((tab) => ({
	tab,
	label: TAB_LABELS[tab],
	href: DOCS_NAV.find((group) => group.tab === tab)?.items[0]?.href ?? "/docs",
}));

export function docsTabOf(pathname: string): DocsTab {
	const route = pathname.replace(/\/$/, "") || "/docs";
	const page = docsNavPages().find((p) => p.href === route);
	if (page) return page.tab;
	if (route.startsWith("/docs/guides/")) return "guides";
	if (route.startsWith("/docs/api-reference/")) return "reference";
	return "docs";
}

export function docsTabGroups(tab: DocsTab): DocsNavGroup[] {
	return DOCS_NAV.filter((group) => group.tab === tab);
}

export function docsGroupLabel(
	group: DocsNavGroup,
	tabGroupCount: number,
): string | null {
	const repeatsTab = group.label.toLowerCase() === group.tab;
	return tabGroupCount > 1 && !repeatsTab ? group.label : null;
}
