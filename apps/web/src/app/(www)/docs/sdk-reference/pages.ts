import { apiSectionHref } from "../api-reference/pages";

export type SdkSurfacePageInfo = {
	slug: string;
	title: string;
	lede: string;
	guide?: { title: string; href: string };
	api?: { title: string; href: string };
};

export const SDK_SURFACES: SdkSurfacePageInfo[] = [
	{
		slug: "client",
		title: "Client",
		lede: "What the client does itself, beside its surfaces: batched reads and the one-call account snapshot.",
		api: { title: "Instance API", href: apiSectionHref("instance") },
	},
	{
		slug: "streams",
		title: "sl.streams",
		lede: "Every Stacks event in order, as a loop you checkpoint or a page you read.",
		guide: { title: "Streams guide", href: "/docs/streams" },
		api: { title: "Streams API", href: apiSectionHref("streams") },
	},
	{
		slug: "index",
		title: "sl.index",
		lede: "Decoded rows: transfers, events, contract calls, blocks, transactions, sBTC, PoX and Runes.",
		guide: { title: "Index guide", href: "/docs/index" },
		api: { title: "Index API", href: apiSectionHref("index") },
	},
	{
		slug: "subgraphs",
		title: "sl.subgraphs",
		lede: "Deploy a subgraph, read its rows and watch its operations.",
		guide: { title: "Subgraphs guide", href: "/docs/subgraphs" },
		api: { title: "Subgraphs API", href: apiSectionHref("subgraphs") },
	},
	{
		slug: "webhooks",
		title: "sl.webhooks",
		lede: "Create webhooks, read their deliveries and replay history.",
		guide: { title: "Webhooks guide", href: "/docs/webhooks" },
		api: { title: "Webhooks API", href: apiSectionHref("webhooks") },
	},
	{
		slug: "archive",
		title: "sl.archive",
		lede: "Load a signed archive manifest, verify your data against it, and price and fetch what you are missing.",
		guide: { title: "Archive guide", href: "/docs/archive" },
	},
	{
		slug: "contracts",
		title: "sl.contracts",
		lede: "Find contracts that conform to a trait, or get one from the registry by id.",
		guide: { title: "Index guide", href: "/docs/index" },
	},
	{
		slug: "instance",
		title: "sl.instance",
		lede: "The instance's public status report, and a verdict with next steps made from it.",
		guide: { title: "Self-host guide", href: "/docs/self-host" },
		api: { title: "Instance API", href: apiSectionHref("instance") },
	},
];

export const SDK_PAGE = "/docs/sdk";

export function surfaceId(slug: string): string {
	return slug === "client" ? "client" : `sl-${slug}`;
}

export type PackageKey = "subgraphs" | "verify" | "filters";

export type PackagePageInfo = {
	key: PackageKey;
	href: string;
	title: string;
	specifier: string;
	groups: Record<string, string>;
	guide?: { title: string; href: string };
};

export const PACKAGE_PAGES: PackagePageInfo[] = [
	{
		key: "subgraphs",
		href: "/docs/subgraphs-reference",
		title: "Subgraphs package",
		specifier: "@secondlayer/subgraphs",
		guide: { title: "Subgraphs guide", href: "/docs/subgraphs" },
		groups: {
			define:
				"Declare sources, tables and handlers, and check them before a deploy.",
			context:
				"The `ctx` every handler receives: write rows, read them back, call contracts.",
			"chain-read":
				"Read contract state from a handler, pinned to the block being processed.",
			schema:
				"The SQL and typed clients a subgraph's tables turn into, and the diff a deploy runs.",
			"block-sources": "Which block source a subgraph's filters allow.",
			verification:
				"The pin and the findings that say how far a subgraph's rows can be checked.",
			replay:
				"Re-run a subgraph from the archive and compare it with what is served.",
			testing: "Run a handler against fixture events without deploying.",
		},
	},
	{
		key: "verify",
		href: "/docs/verify-reference",
		title: "Verify package",
		specifier: "@secondlayer/verify",
		guide: { title: "Verify", href: "/docs/verification" },
		groups: {
			"verify-block":
				"Check one block against a checkpoint, with no trust in the node that served it.",
			sources: "Where proofs come from: the Secondlayer API or a Stacks node.",
			proofs: "The parsers and checks a block verification is built from.",
			bitcoin:
				"The Bitcoin header chain a Stacks block anchors to, and its checkpoint.",
		},
	},
	{
		key: "filters",
		href: "/docs/filters-reference",
		title: "Filters package",
		specifier: "@secondlayer/stacks/filters",
		guide: { title: "Filters guide", href: "/docs/sdk#filters" },
		groups: {
			builders:
				"`on.*` builds one filter that every surface can project to its own shape.",
			identifiers:
				"Validate and narrow principals, contract ids and asset identifiers.",
			"event-types": "Every filter member and the spec each one takes.",
		},
	},
];

export function findPackagePage(key: PackageKey): PackagePageInfo {
	const page = PACKAGE_PAGES.find((p) => p.key === key);
	if (!page) throw new Error(`No reference package "${key}"`);
	return page;
}

export function findSurface(slug: string): SdkSurfacePageInfo | undefined {
	return SDK_SURFACES.find((s) => s.slug === slug);
}
