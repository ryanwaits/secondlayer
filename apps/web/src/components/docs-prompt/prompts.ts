export const PROMPT_PRODUCT_IDS = [
	"index",
	"subgraphs",
	"webhooks",
	"streams",
] as const;

export type PromptProductId = (typeof PROMPT_PRODUCT_IDS)[number];

export const DEFAULT_PROMPT_PRODUCT: PromptProductId = "index";

export type PromptProduct = {
	id: PromptProductId;
	label: string;
	setup: string;
	ask: string;
};

const BLOCK =
	"If a release-age policy blocks the install, stop and ask me instead of changing it.";

const KEY =
	"Ask me for a Secondlayer API key (`sk-sl_...`, from https://www.secondlayer.tools/signin) and put it in `.env` as `SECONDLAYER_API_KEY`. Never commit it. If I self-host, use `INSTANCE_TOKEN` and my instance URL instead.";

const SKILL =
	"If you support skills, run: `bunx skills add ryanwaits/secondlayer --skill secondlayer -y`";

const agentsNote = (page: PromptProductId) =>
	`Add a note to \`AGENTS.md\`, creating it if needed: before using Secondlayer, follow the secondlayer skill if it's installed, and read https://www.secondlayer.tools/llms.txt. Before writing code, read https://www.secondlayer.tools/docs/${page}.md. Any docs page opens as Markdown when you add \`.md\` to its URL.`;

const setup = (id: PromptProductId, intro: string, packages: string): string =>
	`Set up Secondlayer ${PROMPT_LABELS[id]} in this project. ${intro}\n\n1. Install ${packages} with the project's package manager. ${BLOCK}\n2. ${KEY}\n3. ${agentsNote(id)}\n4. ${SKILL}`;

const PROMPT_LABELS: Record<PromptProductId, string> = {
	index: "Index",
	subgraphs: "Subgraphs",
	webhooks: "Webhooks",
	streams: "Streams",
};

export const PROMPT_PRODUCTS: readonly PromptProduct[] = [
	{
		id: "index",
		label: PROMPT_LABELS.index,
		setup: setup(
			"index",
			"It reads Stacks chain data, decoded, from block 1.",
			"`@secondlayer/sdk`",
		),
		ask: "Mirror every sBTC transfer into our Postgres with Secondlayer Index. Backfill from block 1, commit rows and the cursor in one transaction, and delete from the fork height when a reorg lands.",
	},
	{
		id: "subgraphs",
		label: PROMPT_LABELS.subgraphs,
		setup: setup(
			"subgraphs",
			"A subgraph is one .ts file that becomes a table and a REST API.",
			"`@secondlayer/subgraphs` and `@secondlayer/cli`",
		),
		ask: "Write a Secondlayer subgraph that tracks sBTC balances per address. Test it against blocks 8000000 to 8000100, deploy it, and show me the first rows over REST.",
	},
	{
		id: "webhooks",
		label: PROMPT_LABELS.webhooks,
		setup: setup(
			"webhooks",
			"A webhook POSTs a signed payload when a chain event matches.",
			"`@secondlayer/sdk` and `@secondlayer/cli`",
		),
		ask: "Create a Secondlayer webhook that POSTs to our `/api/chain` route when more than 1 sBTC moves in one transfer. Verify the signature in the route, capture the signing secret, and send a test delivery.",
	},
	{
		id: "streams",
		label: PROMPT_LABELS.streams,
		setup: setup(
			"streams",
			"Streams is every event the node emitted, in order, signed.",
			"`@secondlayer/sdk`",
		),
		ask: "Read every `ft_transfer` from Secondlayer Streams with a `consume()` loop, decode it ourselves, and resume from the saved cursor after a crash.",
	},
];

export function promptProduct(id: PromptProductId): PromptProduct {
	return PROMPT_PRODUCTS.find((p) => p.id === id) as PromptProduct;
}

export function isPromptProductId(value: string): value is PromptProductId {
	return (PROMPT_PRODUCT_IDS as readonly string[]).includes(value);
}
