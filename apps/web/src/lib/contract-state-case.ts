const ALEX = "SP102V8P0F7JX67ARQ77WEA3D3CFB5XW39REDT0AM";
const SIGNER = "SP2VCNXGRZCBTP8E9MQ6DJPFVXRBPWBN63FE06A1M";

export const CASE_VAULT = `${ALEX}.amm-vault-v2-01`;
export const CASE_TX =
	"0xe8b2ac705dcbb35d487a4efd7a0fe384bbad1d1d97ea970410ad82a3cd0d9daf";
export const CASE_BLOCK = 1_508_068;
export const CASE_PREVIOUS_BLOCK = 1_508_061;
export const CASE_DATE = "June 6, 2025";

export const CASE_OUTER = {
	contract: `${ALEX}.amm-pool-v2-01`,
	function: "swap-x-for-y",
	signer: SIGNER,
	result: "(ok (tuple (dx u100000000) (dy u4997501249)))",
};

export type CaseCall = {
	eventIndex: number;
	contract: string;
	function: string;
	sender: string;
	caller: string;
};

const FAKE_TOKEN = `${SIGNER}.ssl-labubu-672d3`;

export const CASE_CALLS: readonly CaseCall[] = [
	{
		eventIndex: 14,
		contract: "SP2XD7417HGPRTREMKF748VNEQPDRR0RMANB7X1NK.token-abtc",
		function: "transfer-fixed",
		sender: CASE_VAULT,
		caller: FAKE_TOKEN,
	},
	{
		eventIndex: 16,
		contract: "SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token",
		function: "transfer",
		sender: CASE_VAULT,
		caller: FAKE_TOKEN,
	},
	{
		eventIndex: 18,
		contract: `${ALEX}.token-alex`,
		function: "transfer-fixed",
		sender: CASE_VAULT,
		caller: FAKE_TOKEN,
	},
	{
		eventIndex: 20,
		contract: "SP2XD7417HGPRTREMKF748VNEQPDRR0RMANB7X1NK.token-susdt",
		function: "transfer-fixed",
		sender: CASE_VAULT,
		caller: FAKE_TOKEN,
	},
	{
		eventIndex: 21,
		contract: FAKE_TOKEN,
		function: "transfer-fixed",
		sender: CASE_VAULT,
		caller: CASE_VAULT,
	},
];

export const CASE_POOL_WRITE = {
	contract: `${ALEX}.amm-registry-v2-01`,
	map: "pools-data-map",
	poolId: "170",
	fields: [
		{ name: "balance-x", before: "200000000000", after: "200100000000" },
		{ name: "balance-y", before: "10000000000000", after: "9995002498751" },
	],
};

export const CASE_OUTFLOWS: readonly { token: string; amount: string }[] = [
	{ token: "ssl-labubu-672d3", amount: "4997501249" },
	{ token: "token-abtc", amount: "5073942482" },
	{ token: "sbtc-token", amount: "1276470894" },
	{ token: "token-alex", amount: "11941965600464880" },
	{ token: "token-susdt", amount: "174832697784601" },
];

export const WATCH_PROMPT = `Help me watch a Stacks contract with Secondlayer: ${CASE_VAULT}. Read https://www.secondlayer.tools/docs/contract-state.md first.

Run \`secondlayer webhooks simulate\` with two triggers, a nested_contract_call whose sender is that contract and a map_set on it, over blocks 1508000 to 1508100, and show me what they match. Point out any call where sender is not caller.

Then ask me which route should receive them, create the webhook, and send a test delivery with \`secondlayer webhooks test --post\`.`;
