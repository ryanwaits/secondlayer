export type DocsRedirect = readonly [source: string, destination: string];

const HTML_REDIRECTS: readonly DocsRedirect[] = [
	["/docs/api/index", "/docs/api-reference#index-api"],
	["/docs/api/streams", "/docs/api-reference#streams-api"],
	["/docs/api/proofs", "/docs/api-reference#proofs-api"],
	["/docs/api/subgraphs", "/docs/api-reference#subgraphs-api"],
	["/docs/api/webhooks", "/docs/api-reference#webhooks-api"],
	["/docs/api/instance", "/docs/api-reference#instance-api"],
	["/docs/sdk-reference", "/docs/sdk"],
	["/docs/sdk-reference/client", "/docs/sdk#client"],
	["/docs/sdk-reference/streams", "/docs/sdk#sl-streams"],
	["/docs/sdk-reference/index", "/docs/sdk#sl-index"],
	["/docs/sdk-reference/subgraphs", "/docs/sdk#sl-subgraphs"],
	["/docs/sdk-reference/webhooks", "/docs/sdk#sl-webhooks"],
	["/docs/sdk-reference/archive", "/docs/sdk#sl-archive"],
	["/docs/sdk-reference/contracts", "/docs/sdk#sl-contracts"],
	["/docs/sdk-reference/instance", "/docs/sdk#sl-instance"],
	["/docs/sdk-reference/helpers", "/docs/sdk#helpers"],
	["/docs/sdk-reference/errors", "/docs/sdk#errors"],
	["/docs/rest-api", "/docs/cursors"],
	["/docs/guides/handle-reorgs", "/docs/reorgs"],
	["/docs/filters-reference", "/docs/sdk#filters-package"],
	["/docs/verify-reference", "/docs/sdk#verify-package"],
	[
		"/docs/guides/ft-transfers-by-address",
		"/docs/transfers#ft-transfers-by-address",
	],
	[
		"/docs/guides/nft-transfers-for-collection",
		"/docs/transfers#nft-transfers-for-a-collection",
	],
	["/docs/guides/contract-function-calls", "/docs/contract-calls"],
	["/docs/guides/decode-print-events", "/docs/print-events"],
	["/docs/guides/read-contract-state", "/docs/contract-state"],
	["/docs/subgraphs-reference", "/docs/sdk#subgraphs-package"],
	["/docs/migrate-chainhook", "/docs/webhooks#coming-from-chainhook"],
	["/docs/subscriptions", "/docs/webhooks"],
	["/docs/deploy/railway", "/docs/deploy"],
	["/docs/deploy/render", "/docs/deploy"],
	["/docs/deploy/fly", "/docs/deploy"],
	["/docs/deploy/vercel", "/docs/deploy"],
	["/docs/deploy/docker", "/docs/deploy#run-it"],
	["/docs/custom-sinks", "/docs/sinks"],
	["/docs/sinks/custom", "/docs/sinks#write-your-own-sink"],
	["/docs/introduction", "/docs"],
	["/docs/how-it-fits", "/docs#what-are-you-building"],
	["/docs/quickstart", "/docs#quick-start"],
	["/docs/self-host/upgrade", "/docs/self-host#upgrade"],
	["/docs/self-host/production", "/docs/self-host"],
	["/docs/self-host/hardware", "/docs/self-host"],
	["/docs/subgraphs/handlers", "/docs/subgraphs"],
	["/docs/subgraphs/reading", "/docs/subgraphs"],
	["/docs/subgraphs/hosted", "/docs/subgraphs"],
	["/docs/webhooks/deliveries", "/docs/webhooks"],
	["/docs/webhooks/event-shapes", "/docs/webhooks#event-shapes"],
	["/docs/devnet", "/docs/local-chain"],
	["/docs/changelog/archive", "/docs/changelog#older-releases"],
	["/docs/contracts", "/docs/api-reference#list-contracts-by-trait"],
	["/docs/pox5-events", "/docs/pox5"],
	["/docs/x402", "/docs/self-host"],
	["/docs/console", "/docs/self-host"],
	["/docs/extended", "/docs/api-reference"],
	["/docs/workflows", "/docs/webhooks"],
	["/docs/sentries", "/docs/webhooks"],
];

function markdownDestination(destination: string): string {
	const path = destination.split("#")[0] ?? destination;
	return path === "/docs" ? "/docs/introduction.md" : `${path}.md`;
}

export function withMarkdownTwins(
	redirects: readonly DocsRedirect[],
): readonly DocsRedirect[] {
	const taken = new Set(redirects.map(([source]) => source));
	const twins: DocsRedirect[] = [];
	for (const [source, destination] of redirects) {
		if (source.endsWith(".md")) continue;
		const twin = `${source}.md`;
		const target = markdownDestination(destination);
		if (taken.has(twin) || twin === target) continue;
		twins.push([twin, target]);
	}
	return [...redirects, ...twins];
}

export const DOCS_REDIRECTS: readonly DocsRedirect[] =
	withMarkdownTwins(HTML_REDIRECTS);

export function docsRedirects() {
	return DOCS_REDIRECTS.map(([source, destination]) => ({
		source,
		destination,
		permanent: true as const,
	}));
}
