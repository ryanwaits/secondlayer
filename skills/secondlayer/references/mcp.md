# MCP

`@secondlayer/mcp` exposes the golden-path Secondlayer tools to MCP-capable
agents: 20 tools at most. Index reads, Streams tip, contract discovery, block
proofs, the subgraph test/deploy/query loop, webhook reads and account reads.
Everything else is REST (see the `/v1` OpenAPI spec) or the CLI with `--json`.

## Hosted (api.secondlayer.tools)

```bash
claude mcp add --transport http secondlayer https://api.secondlayer.tools/mcp
```

Or, in any client that speaks Streamable HTTP:
`{"mcpServers": {"secondlayer": {"type": "http", "url": "https://api.secondlayer.tools/mcp"}}}`.

- The first call gets a 401 naming the OAuth metadata; the client registers
  itself and the person signs in and allows it once in the browser.
- Clients without OAuth send `Authorization: Bearer <sk-sl_ key>`.
- 18 read-only tools: Index, Streams tip, Contracts, Proofs, `subgraphs_list`,
  `subgraphs_status`, `subgraphs_query`, `webhooks_list`,
  `webhooks_deliveries`, `account_whoami`, `billing_status`. Hosted reads never
  start a stopped stack. `subgraphs_test` and `subgraphs_deploy` need the stdio
  server below.
  Reads are metered to the account's credits.
- An app never mints, rotates or revokes keys. Revoke it under Apps on
  secondlayer.tools/account/keys.

## Stdio Setup

```json
{
  "mcpServers": {
    "secondlayer": {
      "command": "bunx",
      "args": ["@secondlayer/mcp"],
      "env": {
        "SECONDLAYER_API_URL": "http://127.0.0.1:3800",
        "INSTANCE_TOKEN": "<from `secondlayer init`>"
      }
    }
  }
}
```

Restart the MCP client after changing the config.

## HTTP Setup

```bash
export SECONDLAYER_API_URL=http://127.0.0.1:3800
export INSTANCE_TOKEN=<from `secondlayer init`>
export SECONDLAYER_MCP_SECRET=local-bearer-secret
bunx --package @secondlayer/mcp mcp-http
```

Endpoint: `POST /mcp`, `GET /mcp`, `DELETE /mcp`.

Auth: `Authorization: Bearer <SECONDLAYER_MCP_SECRET>`.

## Tools

Index (decoded — loopback reads need no key; history is whatever this instance has bootstrapped):

- `index_events` — every event type, including transfers; supports `trait` scoping
- `index_print_schema` — per-topic print payload schemas inferred from a contract's indexed history
- `index_state_writes` — exact contract-state writes per block, in node order
- `index_runes`, `index_rune_balances`, `index_rune_activity` — Bitcoin Runes catalog, balances (by address or outpoint), activity; heights are Bitcoin heights
- `batch_query` — up to 10 `/v1` reads in one round trip

Subgraphs:

- `subgraphs_list`
- `subgraphs_status`
- `subgraphs_query`
- `subgraphs_test` — prove a mapping writes rows against Index data before deploy
- `subgraphs_deploy` — open on any instance; no trial, quota, or visibility flag

Webhooks (reads; create, update, replay and the rest are `secondlayer webhooks ... --json`):

- `webhooks_list`
- `webhooks_deliveries` — recent attempts (status, error, duration)

Streams:

- `streams_tip` — chain tip, finalized height, retention floor
- Live Streams list reads are REST `GET /v1/streams/events` (and siblings)

Contracts:

- `contracts_find` — discover contracts conforming to a trait
- `contracts_get_abi` — fetch one contract's metadata + full ABI

Proofs:

- `proofs_inspect` — a block's proven state writes and the `/v1/proofs` routes; run `secondlayer verify block <height>` to check it

Account (`api.secondlayer.tools`, `SECONDLAYER_API_KEY`):

- `account_whoami`, `billing_status` — email; credits, spend, burn

Set `INSTANCE_TOKEN` to the token `secondlayer init` wrote for instance tools. It is required for every write, and for every read once the instance is reachable past loopback; Index, Streams, and subgraph reads on a loopback instance need none. Setting it always is safe — a token sent on a read that didn't need it is ignored, not rejected. On `api.secondlayer.tools` the MCP server uses `SECONDLAYER_API_KEY` (`sk-sl_*`) automatically instead; point `SECONDLAYER_API_URL` there and no `INSTANCE_TOKEN` is needed.

Resources:

- `secondlayer://context` — live state: this instance's subgraphs and webhooks, what you can do, and which surfaces need the token (read first)
- `secondlayer://filters`
- `secondlayer://column-types`
- `secondlayer://traits`
- `secondlayer://chain-triggers`

## Agent Rules

- Inspect before mutating.
- Test before deploying: `subgraphs_test`, then `subgraphs_status` after `subgraphs_deploy`.
- Use `contracts_find` / `index_print_schema` to learn the vocabulary before querying.
- When a tool fails, the error carries `code` and `request_id`. On `api.secondlayer.tools`, report a capability gap or wrong answer by POSTing `/v1/feedback` with `{ request_id, intent }` (what you were trying to answer). On a self-hosted instance, `feedback.url` points at a GitHub issue instead.
