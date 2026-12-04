/** Client-safe: marketing-nav.tsx and site-footer.tsx are client components. */

export const GITHUB_URL = "https://github.com/ryanwaits/secondlayer";

export interface Product {
	noun: string;
	verb: string;
	href: string;
	line: string;
}

export const PRODUCTS = [
	{
		noun: "Archive",
		verb: "Restore signed history",
		href: "/docs/archive",
		line: "Signed history. Check your copy free.",
	},
	{
		noun: "Streams",
		verb: "Stream raw events",
		href: "/docs/streams",
		line: "Exactly what the node emitted.",
	},
	{
		noun: "Index",
		verb: "Read decoded events",
		href: "/docs/index",
		line: "Every event, already decoded.",
	},
	{
		noun: "Subgraphs",
		verb: "Index your contract",
		href: "/docs/subgraphs",
		line: "Your contract, as a table.",
	},
	{
		noun: "Webhooks",
		verb: "Get told first",
		href: "/docs/webhooks",
		line: "Your server, told first.",
	},
] as const satisfies readonly Product[];

export interface SiteLink {
	label: string;
	href: string;
	homeSection?: string;
}

export const SITE_LINKS: readonly SiteLink[] = [
	{ label: "Data", href: "/#data", homeSection: "data" },
	{ label: "Verify", href: "/verify", homeSection: "verify" },
	{ label: "Pricing", href: "/pricing" },
	{ label: "Docs", href: "/docs" },
];

export function siteLinkHref(link: SiteLink, pathname: string): string {
	return pathname === "/" && link.homeSection
		? `#${link.homeSection}`
		: link.href;
}

export function isActive(pathname: string, href: string): boolean {
	return pathname === href || pathname.startsWith(`${href}/`);
}
