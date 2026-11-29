export type ProductKey =
	| "archive"
	| "streams"
	| "index"
	| "subgraphs"
	| "webhooks";

export interface DocsProduct {
	key: ProductKey;
	title: string;
	href: string;
	check: { prove: string; run: string; trust: string };
}

export const DOCS_PRODUCTS: DocsProduct[] = [
	{
		key: "archive",
		title: "Archive",
		href: "/docs/archive",
		check: {
			prove:
				"Your history matches the archive; bootstrap and repair hash every partition first",
			run: "secondlayer verify raw --against <latest.json>",
			trust: "The archive key, and the range's assurance level",
		},
	},
	{
		key: "streams",
		title: "Streams",
		href: "/docs/streams",
		check: {
			prove: "Each frame is signed",
			run: "the SDK, on every frame",
			trust: "The signing key, unless you pin it",
		},
	},
	{
		key: "index",
		title: "Index",
		href: "/docs/index",
		check: {
			prove: "A transaction is in its block",
			run: "GET /v1/index/transactions/:tx_id/proof",
			trust: "The signer set in the proof, unless you pass your own",
		},
	},
	{
		key: "subgraphs",
		title: "Subgraphs",
		href: "/docs/subgraphs",
		check: {
			prove: "Served rows equal a replay",
			run: "secondlayer verify subgraph <name> --replay",
			trust: "The checkpoint; state subgraphs only",
		},
	},
	{
		key: "webhooks",
		title: "Webhooks",
		href: "/docs/webhooks",
		check: {
			prove: "A delivery came from us",
			run: "verifySecondlayerSignature(rawBody, headers, key)",
			trust: "The signing key: proves who sent it, not that the chain agrees",
		},
	},
];

export const BLOCK_CHECK = {
	title: "Any block",
	prove: "A block, its transactions, its state writes and its Bitcoin anchor",
	run: "secondlayer verify block <height>",
	trust: "The checkpoint shipped in the release",
};
