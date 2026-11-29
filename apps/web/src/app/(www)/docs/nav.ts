import { sdkPages } from "./sdk-reference/pages";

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
			{ title: "Introduction", href: "/docs" },
			{ title: "Keys and billing", href: "/docs/authentication" },
			{ title: "Self-host", href: "/docs/self-host" },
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
			{ title: "CLI", href: "/docs/cli" },
			{ title: "SDK", href: "/docs/sdk" },
			{ title: "Sinks", href: "/docs/sinks" },
			{ title: "Deploy your app", href: "/docs/deploy" },
		],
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
				title: "Handle reorgs",
				href: "/docs/guides/handle-reorgs",
			},
			{
				title: "What changed in a contract",
				href: "/docs/guides/read-contract-state",
			},
		],
	},
	{
		label: "API reference",
		tab: "reference",
		items: [
			{ title: "Index API", href: "/docs/api/index" },
			{ title: "Streams API", href: "/docs/api/streams" },
			{ title: "Proofs API", href: "/docs/api/proofs" },
			{ title: "Subgraphs API", href: "/docs/api/subgraphs" },
			{ title: "Webhooks API", href: "/docs/api/webhooks" },
			{ title: "Instance API", href: "/docs/api/instance" },
		],
	},
	{
		label: "SDK reference",
		tab: "reference",
		items: sdkPages().map(({ title, href }) => ({ title, href })),
	},
	{
		label: "Reference",
		tab: "reference",
		items: [
			{ title: "REST conventions", href: "/docs/rest-api" },
			{ title: "API reference", href: "/docs/api-reference" },
			{ title: "Changelog", href: "/docs/changelog" },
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
	if (route.startsWith("/docs/api/") || route.startsWith("/docs/sdk/")) {
		return "reference";
	}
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
