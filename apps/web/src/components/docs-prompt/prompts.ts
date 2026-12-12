import { TRIAL_KEY_URL } from "@/lib/home-prompt";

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
	"Ask me for a scoped, capped Secondlayer API key (`sk-sl_...`). I can create one in two commands: `secondlayer login` then `secondlayer keys create --name <project> --scope builder --cap 5` (or at https://www.secondlayer.tools/account/keys). Put it in `.env` as `SECONDLAYER_API_KEY` and never commit it. If I self-host, use `INSTANCE_TOKEN` and my instance URL instead.";

const SKILL =
	"If you support skills, run: `bunx skills add ryanwaits/secondlayer --skill secondlayer -y`";

const agentsNote = (page: PromptProductId) =>
	`Add a note to \`AGENTS.md\`, creating it if needed: before using Secondlayer, follow the secondlayer skill if it's installed, and read https://www.secondlayer.tools/llms.txt. Before writing code, read https://www.secondlayer.tools/docs/${page}.md. Any docs page opens as Markdown when you add \`.md\` to its URL.`;

const TRIAL_KEY = `Until I give you one, explore read-only with a free trial key: \`curl -X POST ${TRIAL_KEY_URL}\` returns \`{ key }\`, good for 24 hours and 100,000 rows (Streams, Index, \`subgraphs test\`, and \`deploy --dry-run\`). Keep it out of git too.`;

const READS_WITH_TRIAL_KEY: ReadonlySet<PromptProductId> = new Set([
	"index",
	"streams",
	"subgraphs",
]);

const keyStep = (id: PromptProductId): string =>
	READS_WITH_TRIAL_KEY.has(id) ? `${KEY} ${TRIAL_KEY}` : KEY;

const setup = (id: PromptProductId, intro: string, packages: string): string =>
	`Set up Secondlayer ${PROMPT_LABELS[id]} in this project. ${intro}\n\n1. Install ${packages} with the project's package manager. ${BLOCK}\n2. ${keyStep(id)}\n3. ${agentsNote(id)}\n4. ${SKILL}`;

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
		ask: "Before writing code, ask me what I want to track. If I'm not sure, suggest three starting points that fit this project, such as one token's transfers or every call to one contract. Then build the smallest working Index consumer, with rows and the cursor committed together, and show me the first rows.",
	},
	{
		id: "subgraphs",
		label: PROMPT_LABELS.subgraphs,
		setup: setup(
			"subgraphs",
			"A subgraph is one .ts file that becomes a table and a REST API.",
			"`@secondlayer/subgraphs` and `@secondlayer/cli`",
		),
		ask: "Before writing code, ask me which contract or events I care about and what the table should hold. If I'm not sure, suggest a few subgraphs that fit this project, such as balances per address for one token. Then scaffold it, test it on real blocks, deploy it, and show me the first rows over REST.",
	},
	{
		id: "webhooks",
		label: PROMPT_LABELS.webhooks,
		setup: setup(
			"webhooks",
			"A webhook POSTs a signed payload when a chain event matches.",
			"`@secondlayer/sdk` and `@secondlayer/cli`",
		),
		ask: "Before writing code, ask me which events should trigger a webhook and which route receives them. If I'm not sure, suggest a few triggers that fit this project, such as transfers of one token or calls to one contract. Then create it, verify the signature in the route, and send a test delivery.",
	},
	{
		id: "streams",
		label: PROMPT_LABELS.streams,
		setup: setup(
			"streams",
			"Streams is every event the node emitted, in order, signed.",
			"`@secondlayer/sdk`",
		),
		ask: "Before writing code, ask me which events I need and what I'll do with them. If I'm not sure, suggest a few options that fit this project, and say so if Index would serve me better. Then build the smallest working `consume()` loop that resumes from the saved cursor after a crash.",
	},
];

export function promptProduct(id: PromptProductId): PromptProduct {
	return PROMPT_PRODUCTS.find((p) => p.id === id) as PromptProduct;
}

export function isPromptProductId(value: string): value is PromptProductId {
	return (PROMPT_PRODUCT_IDS as readonly string[]).includes(value);
}

const GUIDE_PRODUCTS: Readonly<Record<string, PromptProductId>> = {
	"/docs/first-index": "index",
	"/docs/guides/listen-for-contract-events": "webhooks",
	"/docs/guides/index-contract-into-postgres": "subgraphs",
};

export function promptProductForPath(pathname: string): PromptProductId {
	const route = pathname.replace(/\/$/, "");
	const guide = GUIDE_PRODUCTS[route];
	if (guide) return guide;
	const segment = route.split("/")[2] ?? "";
	return isPromptProductId(segment) ? segment : DEFAULT_PROMPT_PRODUCT;
}
