/**
 * The API reference as six sections by job. Each owns some OpenAPI tags and
 * splits their endpoints into families (labels inside the section). A family
 * lists exact paths, or a prefix when it ends in `*`. Endpoints no family
 * claims land in a trailing "Other" family; the test keeps it empty, so a new
 * path must be assigned here.
 */

export type ApiFamily = {
	title: string;
	summary: string;
	paths: string[];
};

export type ApiPage = {
	slug: string;
	title: string;
	tags: string[];
	families: ApiFamily[];
};

export const API_PAGES: ApiPage[] = [
	{
		slug: "index",
		title: "Index API",
		tags: ["index", "bitcoin"],
		families: [
			{
				title: "Events",
				summary: "Decoded events and the transfers and calls built from them.",
				paths: [
					"/v1/index/events",
					"/v1/index/ft-transfers",
					"/v1/index/nft-transfers",
					"/v1/index/contract-calls",
				],
			},
			{
				title: "Blocks and transactions",
				summary: "Canonical blocks, full transactions and inclusion proofs.",
				paths: [
					"/v1/index/canonical",
					"/v1/index/blocks",
					"/v1/index/blocks/*",
					"/v1/index/transactions",
					"/v1/index/transactions/*",
				],
			},
			{
				title: "Mempool",
				summary: "Pending transactions before they confirm.",
				paths: ["/v1/index/mempool", "/v1/index/mempool/*"],
			},
			{
				title: "Contracts",
				summary: "Find contracts by standard, read one, and what it prints.",
				paths: ["/v1/contracts", "/v1/contracts/*", "/v1/index/contracts/*"],
			},
			{
				title: "State writes",
				summary: "Every map and variable write, in order.",
				paths: ["/v1/index/state-writes"],
			},
			{
				title: "PoX",
				summary: "Reward cycles and PoX-5 events.",
				paths: ["/v1/index/pox/*", "/v1/index/pox5/*"],
			},
			{
				title: "Runes",
				summary: "The rune catalog, activity and balances.",
				paths: ["/v1/index/runes", "/v1/index/runes/*"],
			},
			{
				title: "sBTC",
				summary: "Peg-ins, peg-outs and the peg summary.",
				paths: ["/v1/index/sbtc/*"],
			},
			{
				title: "Bitcoin outputs",
				summary: "Whether an output is spent, and by what.",
				paths: ["/v1/bitcoin/*"],
			},
			{
				title: "Discovery",
				summary: "What this index serves.",
				paths: ["/v1/index"],
			},
		],
	},
	{
		slug: "streams",
		title: "Streams API",
		tags: ["streams"],
		families: [
			{
				title: "Firehose",
				summary: "Raw events in chain order, paged by cursor.",
				paths: [
					"/v1/streams",
					"/v1/streams/events",
					"/v1/streams/events/{tx_id}",
					"/v1/streams/blocks/{heightOrHash}/events",
				],
			},
			{
				title: "Live tail",
				summary: "The same events over server-sent events.",
				paths: ["/v1/streams/events/stream"],
			},
			{
				title: "Reorgs and tip",
				summary: "Which blocks were replaced, and where the chain ends now.",
				paths: [
					"/v1/streams/reorgs",
					"/v1/streams/canonical/*",
					"/v1/streams/tip",
				],
			},
		],
	},
	{
		slug: "proofs",
		title: "Proofs API",
		tags: ["proofs"],
		families: [
			{
				title: "Signed blocks",
				summary: "A block with the signer set that approved it.",
				paths: ["/v1/proofs/block/*", "/v1/proofs/epoch2-header/*"],
			},
			{
				title: "Bitcoin anchoring",
				summary:
					"The Bitcoin blocks Stacks blocks are anchored to, and transactions in them.",
				paths: [
					"/v1/proofs/burn/*",
					"/v1/proofs/bitcoin-headers",
					"/v1/proofs/bitcoin-tx/*",
				],
			},
			{
				title: "State proofs",
				summary: "Witnesses, writes and MARF inclusion proofs for state.",
				paths: [
					"/v1/proofs/witness/*",
					"/v1/proofs/writes/*",
					"/v1/proofs/marf/*",
				],
			},
		],
	},
	{
		slug: "subgraphs",
		title: "Subgraphs API",
		tags: ["subgraphs", "deployments"],
		families: [
			{
				title: "Read rows",
				summary: "Query, count, aggregate and stream a table.",
				paths: [
					"/v1/subgraphs/{name}/{table}",
					"/v1/subgraphs/{name}/{table}/*",
				],
			},
			{
				title: "Describe a subgraph",
				summary: "List subgraphs and read their schema and docs.",
				paths: [
					"/v1/subgraphs",
					"/v1/subgraphs/{name}",
					"/v1/subgraphs/{name}/openapi.json",
					"/v1/subgraphs/{name}/schema.json",
					"/v1/subgraphs/{name}/docs.md",
				],
			},
			{
				title: "Deploy and operate",
				summary: "Deploy, reindex, backfill and inspect a subgraph.",
				paths: ["/api/subgraphs", "/api/subgraphs/*"],
			},
		],
	},
	{
		slug: "webhooks",
		title: "Webhooks API",
		tags: ["webhooks"],
		families: [
			{
				title: "Manage",
				summary: "Create, change, pause and delete a webhook.",
				paths: [
					"/api/webhooks",
					"/api/webhooks/{id}",
					"/api/webhooks/{id}/pause",
					"/api/webhooks/{id}/resume",
					"/api/webhooks/{id}/rotate-secret",
				],
			},
			{
				title: "Deliveries",
				summary: "Send a test, read every attempt and get the signing key.",
				paths: [
					"/api/webhooks/{id}/test",
					"/api/webhooks/{id}/deliveries",
					"/api/webhooks/{id}/deliveries/*",
					"/api/webhooks/activity",
					"/api/webhooks/{id}/activity",
					"/api/webhooks/signing-key",
				],
			},
			{
				title: "Recovery",
				summary: "Requeue dead events, replay a block range and watch it.",
				paths: [
					"/api/webhooks/{id}/dead",
					"/api/webhooks/{id}/dead/*",
					"/api/webhooks/{id}/replay",
					"/api/webhooks/replays",
					"/api/webhooks/{id}/replays",
					"/api/webhooks/{id}/replays/*",
				],
			},
			{
				title: "Insights",
				summary: "Ranked findings about your webhooks and subgraphs.",
				paths: ["/api/insights", "/api/insights/*"],
			},
		],
	},
	{
		slug: "instance",
		title: "Instance API",
		tags: ["general", "instance", "archive", "node"],
		families: [
			{
				title: "Discovery and batch",
				summary: "Surfaces, batched reads and this OpenAPI document.",
				paths: ["/v1", "/v1/batch", "/v1/openapi.json"],
			},
			{
				title: "Your instance",
				summary: "The catalog, features and vitals of this instance.",
				paths: ["/v1/instance", "/v1/instance/*"],
			},
			{
				title: "Archive check",
				summary: "Verify this instance against a signed archive.",
				paths: ["/v1/archive/*"],
			},
			{
				title: "Node",
				summary: "Reads proxied from the local Stacks node.",
				paths: ["/api/node/*"],
			},
		],
	},
];

function claims(family: ApiFamily, path: string): boolean {
	return family.paths.some((p) =>
		p.endsWith("*") ? path.startsWith(p.slice(0, -1)) : p === path,
	);
}

export function familiesClaiming(page: ApiPage, path: string): ApiFamily[] {
	return page.families.filter((f) => claims(f, path));
}

export function pageForTag(tag: string): ApiPage | undefined {
	return API_PAGES.find((p) => p.tags.includes(tag));
}

export function findApiPage(slug: string): ApiPage | undefined {
	return API_PAGES.find((p) => p.slug === slug);
}

export const API_BASE = "/docs/api-reference";

export function apiSectionTitle(page: ApiPage): string {
	return page.title.replace(/ API$/, "");
}

export function apiSectionId(slug: string): string {
	return `${slug}-api`;
}

export function apiSectionHref(slug: string): string {
	return `${API_BASE}#${apiSectionId(slug)}`;
}

export function apiEndpointHref(anchor: string): string {
	return `${API_BASE}#${anchor}`;
}
