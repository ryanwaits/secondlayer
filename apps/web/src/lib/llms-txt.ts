import { docsNavPages } from "@/app/(www)/docs/nav";
import { dataPath, liveDataTopics, liveDataUrl } from "./data-topics";
import { SITE, markdownPath } from "./docs-agent";
import {
	CONTRACT_STATE_PLAN_USD_PER_MONTH,
	FREE_ROWS_SHORT,
	FREE_SUBGRAPH_READS_PER_MONTH,
	FREE_WEBHOOK_EVENTS_PER_MONTH,
	HOURS_PER_MONTH,
	PRODUCTION_PLAN_USD_PER_MONTH,
	ROWS_VOLUME_BREAK_USD,
	ROW_USD_PER_M,
	ROW_USD_PER_M_VOLUME,
	SHARED_SUBGRAPH_LIMITS,
	SHARED_SUBGRAPH_STORAGE_MB,
	STACK_FLOOR_USD_PER_MONTH,
	SUBGRAPH_READ_USD_PER_M,
	WEBHOOK_USD_PER_M,
	usd,
} from "./prices";

const STACK_FLOOR_HOURLY = (
	STACK_FLOOR_USD_PER_MONTH / HOURS_PER_MONTH
).toFixed(3);

const INTRO = `# Secondlayer: Stacks, fully indexed

> Every Stacks block since genesis, decoded: events, what every contract
> stored, tables you define, and webhooks. Hand your coding agent a scoped key;
> it builds on real data, verifies it against the chain, and deploys. Also Runes, checked
> against ord. Hosted on api.secondlayer.tools, or self-hosted: Postgres plus
> one container beside your node.

## When to use Secondlayer
Reach for it when a task needs Stacks chain data that must be complete and correct:
- Decoded events from block 1 (STX, FT and NFT transfers, prints, contract calls):
  GET /v1/index/events, /v1/index/ft-transfers, /v1/index/contract-calls; MCP index_events.
- What a contract stored and when it changed (maps, data vars, who wrote them):
  GET /v1/index/state-writes; MCP index_state_writes. Contract state plan for webhooks and subgraphs.
- Raw node events in order with reorgs, to build your own pipeline: GET /v1/streams/events,
  /v1/streams/reorgs; MCP streams_tip.
- Your contract as a Postgres table: deploy a subgraph (POST /api/subgraphs); MCP subgraphs_deploy, subgraphs_query, subgraphs_delete.
- A server notified when chain events land: POST /api/webhooks; MCP webhooks_list.
- Proof that a block or transaction is canonical, checkable against Bitcoin:
  GET /v1/index/transactions/{tx_id}/proof, @secondlayer/verify; MCP proofs_inspect.
- sBTC deposits and withdrawals, PoX cycles and PoX-5 events, Runes balances and activity:
  /v1/index/sbtc/*, /v1/index/pox/cycles, /v1/index/pox5/events, /v1/index/runes/*.
- Finding contracts and their ABIs: GET /v1/contracts; MCP contracts_find, contracts_get_abi.

How to call it: pass the account key as Authorization: Bearer (sk-sl_*), page with
next_cursor, send up to 10 reads at once with POST /v1/batch, and pace on the
RateLimit headers (on 429, wait Retry-After seconds). Agents with MCP connect to
https://api.secondlayer.tools/mcp and read secondlayer://context first.

Not a fit: sending or signing transactions, EVM or other chains, or price data.

## Shortest path
- Build with an agent: ${SITE}/docs/agents
- Agent skill: bunx skills add ryanwaits/secondlayer --skill secondlayer -y
- Hosted MCP (OAuth read-only, or builder/admin sk-sl_* for subgraph deploy/delete): https://api.secondlayer.tools/mcp
- Local MCP (stdio): bunx @secondlayer/mcp (set SECONDLAYER_API_KEY)
- Every endpoint as a markdown URL (~14 KB): ${SITE}/llms-api.txt
- All guides in one file (~355 KB): ${SITE}/llms-full.txt

## Start here
- Hosted: get an account key (sk-sl_*) at ${SITE}/signin and set
  SECONDLAYER_API_KEY. The SDK, MCP and CLI then use api.secondlayer.tools.
- Self-host: bun add -g @secondlayer/cli && secondlayer init --network mainnet
- Local API: http://127.0.0.1:3800  (default with no account key)
- Hosted OpenAPI: https://api.secondlayer.tools/v1/openapi.json (also ${SITE}/openapi.json)
- Markdown: send Accept: text/markdown to the home page or any docs page, or append .md to a docs URL
- OpenAPI on your instance: http://127.0.0.1:3800/v1/openapi.json
- Docs: ${SITE}/docs

## Products
- Archive: ${SITE}/docs/archive. Signed history. Check your copy free.
- Streams: ${SITE}/docs/streams. Exactly what the Stacks node emitted, in order, from any block.
- Index: ${SITE}/docs/index. Every Stacks event, already decoded, from block 1.
- Subgraphs: ${SITE}/docs/subgraphs. Your contract, as a table.
- Webhooks: ${SITE}/docs/webhooks. Your server, told first.
- Contract state: ${SITE}/docs/contract-state. Know what changed in any Stacks contract, when, and who changed it, from block 1.
- Verify: ${SITE}/verify. Check a block or transaction yourself.
- Pricing: ${SITE}/pricing. Build is free with ${FREE_ROWS_SHORT} rows a month. Production is $${PRODUCTION_PLAN_USD_PER_MONTH} a month. Contract state is $${CONTRACT_STATE_PLAN_USD_PER_MONTH} a month.

## Auth model
- Hosted (api.secondlayer.tools): SECONDLAYER_API_KEY (sk-sl_*). The
  secondlayer subgraphs and secondlayer webhooks commands accept the account key there.
- Single-subgraph read-only key: secondlayer keys create --scope read-only --subgraph <name> --cap 1
  pins GET/HEAD to /v1/subgraphs/<name>/* only (403 everywhere else). Wildcard CORS is enabled on
  /v1/subgraphs/* for browser fetch() calls; always pass keys in Authorization: Bearer headers, never URL params.
- Self-host: INSTANCE_TOKEN from secondlayer init. Loopback reads need no key.

## Billing (hosted)
- ${FREE_ROWS_SHORT} rows free per month, then ${usd(ROW_USD_PER_M)} per 1M (${usd(ROW_USD_PER_M_VOLUME)} per 1M past ${usd(ROWS_VOLUME_BREAK_USD)} of rows in a month). Block headers
  are free.
- Webhooks need no stack: they bill delivered events only, ${usd(WEBHOOK_USD_PER_M)} per 1M after ${FREE_WEBHOOK_EVENTS_PER_MONTH.toLocaleString("en-US")} free a month, with no
  minimum. A new account's first webhook answers right away.
- Build accounts include shared hosted subgraphs at a $0 floor (up to ${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} subgraphs,
  ${SHARED_SUBGRAPH_STORAGE_MB} MB / ${SHARED_SUBGRAPH_LIMITS.maxRows.toLocaleString("en-US")} rows each, ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks.toLocaleString("en-US")}-block backfill, pure handlers; metered only by
  rows.delivered ${FREE_ROWS_SHORT} free and subgraph.read ${FREE_SUBGRAPH_READS_PER_MONTH.toLocaleString("en-US")} free).
- A dedicated per-account stack (--dedicated, ?placement=dedicated) bills memory
  (~$20/GB-mo, $${STACK_FLOOR_USD_PER_MONTH}/mo floor prorated per minute at ~$${STACK_FLOOR_HOURLY}/hr while subgraphs run; $0
  balance returns 402 insufficient_credits before provisioning) plus storage
  (~$0.25/GB-mo, billed daily even while stopped).
- With no subgraphs a dedicated stack stops itself within minutes (never in its first
  15 minutes) and bills storage only. A write starts it again, and so does a
  read with ?wake=1. On a stopped dedicated stack, subgraph table reads return
  503 STACK_ASLEEP and list returns 200 [] with X-Stack-State: stopped.
- Plan limits: Build ($0) allows 600 reads/min, 3 live streams, ${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} shared subgraphs
  ($0 floor) or 192 MB dedicated Postgres, 512 MB sandbox, 100 webhooks. Production ($${PRODUCTION_PLAN_USD_PER_MONTH}/mo) allows 3,000 reads/min,
  25 live streams, 1 GB Postgres, 1 GB sandbox, 1,000 webhooks. Contract state
  ($${CONTRACT_STATE_PLAN_USD_PER_MONTH}/mo) allows 3,000 reads/min, 25 live streams, 1-4 GB Postgres, 1-2 GB
  sandbox, 1,000 webhooks.
- The monthly spend cap covers every charge. At the cap, reads past the free
  rows answer 402 spend_cap_reached, webhook deliveries are held and the stack
  stops until the next month or a raised cap.
- Reads of your own subgraph tables cost ${usd(SUBGRAPH_READ_USD_PER_M)} per 1M after the first ${FREE_SUBGRAPH_READS_PER_MONTH.toLocaleString("en-US")}
  each month, whatever the page size. A stream counts once each time it sends
  new rows. Reads from the dashboard are free.
- Self-host is unmetered. Archive restore and backfill are free; state writes need the Contract state plan.
- Reading contract state and testing on it use the meters. A hosted webhook or subgraph on contract state needs the Contract state plan.

## Hosted subgraphs
- Shared Build tier ($0 floor): up to ${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} subgraphs, ${SHARED_SUBGRAPH_STORAGE_MB} MB / ${SHARED_SUBGRAPH_LIMITS.maxRows.toLocaleString("en-US")} rows each,
  ${SHARED_SUBGRAPH_LIMITS.maxBackfillBlocks.toLocaleString("en-US")}-block backfill, pure handlers (no ctx.client, no cross-block findOne/findMany).
- Dedicated stack (--dedicated / ?placement=dedicated, $${STACK_FLOOR_USD_PER_MONTH}/mo prorated): >${SHARED_SUBGRAPH_LIMITS.maxSubgraphs} subgraphs,
  >${SHARED_SUBGRAPH_STORAGE_MB} MB, deeper backfills, ctx.client, or contract state sources.
- Hostable sources: event filters (including the five contract state types) and
  contract_call / contract_deploy. Anything
  else returns 422 SOURCE_NOT_HOSTABLE.
- After 3 stall or OOM deaths at one height a subgraph is marked error.
- Set startBlock so the first deploy does not backfill from genesis.
- Webhooks fire on chain events. React to subgraph rows from your Postgres or the subgraph API.

## Batch
- POST /v1/batch — up to 10 public /v1 reads in one round trip
  ({"requests":[{"path":"/v1/index/events","params":{...}}, ...]}); results
  return in order with per-item status.

## Report a problem (hosted)
- POST /v1/feedback {"intent":"one line","request_id":"req_… (optional)"}.
  kind_hint: missing_capability, bug, schema_gap, docs_mismatch, perf.
  expected: any JSON or a sentence. evidence keys: tx_id, block_height,
  contract_id, event_type, subgraph, table.

## Docs
- ${SITE}/docs
- Any page as markdown: append .md — ${SITE}/docs/streams.md
- SDK agent notes ship in the package: node_modules/@secondlayer/sdk/AGENTS.md
- Verify: ${SITE}/docs/verification (check a block or
  transaction yourself, @secondlayer/verify)
- Env: set SECONDLAYER_API_KEY for hosted (targets api.secondlayer.tools
  automatically). On your own box set SECONDLAYER_API_URL=http://127.0.0.1:3800
  and INSTANCE_TOKEN.
`;

export function llmsTxt(): string {
	const pages = docsNavPages().map(
		(page) =>
			`- [${page.title}](${SITE}${markdownPath(page.href)}) (${page.group})`,
	);
	const protocols = liveDataTopics().map((topic) => {
		const line = `- [${topic.eyebrow}](${SITE}${dataPath(topic)}): ${topic.description}`;
		return topic.stats
			? `${line} Current numbers as JSON, no key: ${liveDataUrl(topic.stats)}`
			: line;
	});
	return `${INTRO}\n## Protocol data\n${protocols.join("\n")}\n\n## Pages\n${pages.join("\n")}\n`;
}
