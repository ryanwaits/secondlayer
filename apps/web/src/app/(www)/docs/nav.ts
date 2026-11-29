import { PACKAGE_PAGES } from "./sdk-reference/pages";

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
		label: "Start",
		tab: "docs",
		items: [
			{ title: "Get Started", href: "/docs" },
			{ title: "Self-host", href: "/docs/self-host" },
			{ title: "Changelog", href: "/docs/changelog" },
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
		label: "Tools",
		tab: "docs",
		items: [
			{ title: "Sinks", href: "/docs/sinks" },
			{ title: "Deploy your app", href: "/docs/deploy" },
		],
	},
	{
		label: "Packages",
		tab: "docs",
		items: PACKAGE_PAGES.filter(({ key }) => key === "subgraphs").map(
			({ title, href }) => ({ title, href }),
		),
	},
	{
		label: "Agents",
		tab: "agents",
		items: [
			{ title: "MCP", href: "/docs/mcp" },
			{ title: "Agent skill", href: "/docs/skills" },
		],
	},
	{
		label: "Guides",
		tab: "guides",
		items: [
			{
				title: "Listen for contract events",
				href: "/docs/guides/listen-for-contract-events",
			},
			{
				title: "FT transfers by address",
				href: "/docs/guides/ft-transfers-by-address",
			},
			{
				title: "Calls to a contract function",
				href: "/docs/guides/contract-function-calls",
			},
			{
				title: "Decode print events",
				href: "/docs/guides/decode-print-events",
			},
			{
				title: "NFT transfers for a collection",
				href: "/docs/guides/nft-transfers-for-collection",
			},
			{
				title: "Index a contract into Postgres",
				href: "/docs/guides/index-contract-into-postgres",
			},
			{
				title: "What changed in a contract",
				href: "/docs/guides/read-contract-state",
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

export function docsNavPages(): DocsNavPage[] {
	return DOCS_NAV.flatMap((group) =>
		group.items.map((item) => ({
			href: item.href,
			title: item.title,
			group: group.label,
			tab: group.tab,
		})),
	);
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
