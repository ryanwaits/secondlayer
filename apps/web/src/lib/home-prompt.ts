export const TRIAL_KEY_URL =
	"https://api.secondlayer.tools/api/public/trial-key";

export const SETUP_PROMPT = `Set up Secondlayer in this project. It serves Stacks chain data from the first block: decoded events, what every contract stored, tables you define, and webhooks.

1. Install \`@secondlayer/sdk\`, and \`@secondlayer/cli\` as a dev dependency, with this project's package manager. If a release-age policy blocks an install, stop and ask me.
2. Get a key. Use the first that applies:
   - \`SECONDLAYER_API_KEY\` is already set in the environment or \`.env\`: use it.
   - \`secondlayer whoami --json\` shows a saved login: run \`secondlayer keys create --name <this project> --scope builder --cap 25 --json\` and keep \`key\`.
   - Otherwise start without an account: \`curl -X POST ${TRIAL_KEY_URL}\` returns \`{ key }\`, read-only, good for 24 hours and 100,000 rows. If it answers 429, run the login in step 6 now. Otherwise keep the trial key until step 6.
   Put the key in \`.env\` as \`SECONDLAYER_API_KEY\`, make sure \`.env\` is in \`.gitignore\`, and never print the full key. If I run my own instance, use \`INSTANCE_TOKEN\` and my instance URL instead.
3. If you support skills, run \`npx skills add ryanwaits/secondlayer --skill secondlayer -y\`. Add a note to \`AGENTS.md\`: before using Secondlayer, read https://www.secondlayer.tools/llms.txt, and any docs page opens as Markdown by adding \`.md\` to its URL.
4. Ask me what I want to build. If I'm not sure, suggest three that fit this project, such as a table of one contract's activity, a webhook when a value changes, or a feature in this app.
5. Build it, then check it on real blocks before anything ships: \`secondlayer subgraphs test <file> --recent 50 --json\` for a table, \`secondlayer webhooks simulate --recent 100 --json\` for a webhook, or the first rows for a read. Fix it until it passes.
6. Before the first deploy, stop and tell me what it will bill. When I say go: if we're on the trial key, run \`secondlayer login\`, give me the link and code, and wait while I approve (the code lasts 15 minutes; if it expires, run it again), then create a key as in step 2 and replace the trial key. Then deploy and show me the first rows or delivery.
`;

export const VERIFY_PROMPT = `Add Secondlayer verification to this project. It checks a Stacks block, its transactions and the state it wrote against Bitcoin, so nothing here has to trust the server that sent the data.

1. Install \`@secondlayer/verify\`, and \`@secondlayer/cli\` as a dev dependency, with this project's package manager. If a release-age policy blocks an install, stop and ask me.
2. No key is needed: proofs are free and never billed. If \`SECONDLAYER_API_KEY\` is already set, pass it as \`apiKey\` for higher rate limits. Never print the full key.
3. Before writing code, read https://www.secondlayer.tools/docs/verification.md.
4. Ask me what this project should only do on proven data, such as a payout, a bridge release or an alert. If I'm not sure, suggest three that fit this project.
5. Build it with \`verifyBlock\` from \`@secondlayer/verify\`. Act only when \`result.ok\` is true; otherwise log \`result.failures[0]\` and stop. If it pays out on a transaction, also check that transaction succeeded: a proof shows it is in the block, not that it worked.
6. Show me it works: run \`secondlayer verify block latest --json\`, then run the new code path on the same block and compare. Before anything ships, tell me what the check still trusts: the checkpoint in the release.
`;

const STEP_FOUR = /^4\. .*$/m;

export function promptFor(ask?: string): string {
	if (!ask) return SETUP_PROMPT;
	return SETUP_PROMPT.replace(
		STEP_FOUR,
		() =>
			`4. Build this: ${ask}. If one detail is missing (a contract id, a URL), ask me for it first.`,
	);
}

export type PromptCard = { label: string; ask?: string };

export const DATA_CARDS = {
	contractState: {
		label: "Build on contract state with your agent",
		ask: "a view of what one contract I name stored and who changed it, from `/v1/index/state-writes`: key, new value, block and the signer of each write, newest first",
	},
	events: {
		label: "Build on transfers and events with your agent",
		ask: "a feed of token transfers, mints and contract events for a token or contract I name, read from the Index with a cursor",
	},
	pox5: {
		label: "Build on PoX-5 with your agent",
		ask: "a table of stacked amounts per signer and cycle from PoX-5, current cycle first",
	},
	sbtc: {
		label: "Build on sBTC with your agent",
		ask: "each wallet's sBTC deposits and withdrawals, with the Bitcoin transaction for each deposit",
	},
	runes: {
		label: "Build on Runes with your agent",
		ask: "balances and recent activity for a rune I name, from the Runes index",
	},
	rawBlocks: {
		label: "Build on raw blocks with your agent",
		ask: "a consumer that streams raw Stacks blocks from a height I choose and resumes from its cursor after a restart",
	},
} as const satisfies Record<string, PromptCard>;

export const KEY_CARDS = {
	trial: { label: "Build on a trial key with your agent" },
	scopes: {
		label: "Build scoped keys with your agent",
		ask: "two keys for this project with `secondlayer keys create --scope`: a read-only key for the frontend and a builder key for CI",
	},
	cap: {
		label: "Build a capped key with your agent",
		ask: "a monthly spend cap on this project's key with `secondlayer keys create --cap`, and tell me what happens when it's reached",
	},
	refill: {
		label: "Build auto-refill with your agent",
		ask: "auto-refill with `secondlayer credits refill --below <usd> --pack <usd>`, after asking me for both amounts",
	},
} as const satisfies Record<string, PromptCard>;
