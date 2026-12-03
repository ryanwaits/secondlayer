# @secondlayer/mcp

Gives your coding agent direct access to Stacks data, on the hosted API
(`api.secondlayer.tools`) or on your own instance:
Index (every event, already decoded, including contract state), Subgraphs (tables you define, served from your account or instance),
and Streams (raw inputs). Exposes 20 golden-path tools at most: Index reads,
contract discovery, block proofs, the subgraph test/deploy/query loop, webhook
reads, and hosted account reads. Everything else is available over REST `/v1` +
OpenAPI, and as `secondlayer <noun> ... --json` in the CLI. There is no
`consume` tool.

## Hosted

No install: the hosted API serves 18 read-only tools over Streamable HTTP, with
a browser sign-in: Index, Streams tip, contracts, proofs, subgraph reads
(`subgraphs_list`, `subgraphs_status`, `subgraphs_query`), webhook reads
(`webhooks_list`, `webhooks_deliveries`), `account_whoami` and `billing_status`.

```bash
claude mcp add --transport http secondlayer https://api.secondlayer.tools/mcp
```

Clients without OAuth send `Authorization: Bearer <sk-sl_ key>`. Hosted reads
never start a stopped stack. `subgraphs_test` and `subgraphs_deploy` are local
only. See
[/docs/mcp](https://www.secondlayer.tools/docs/mcp#connect).

## Install

```bash
bun add @secondlayer/mcp
```

## Auth

On local OSS loopback, reads (`index_*`, `contracts_find`) work with no key; past loopback they need `INSTANCE_TOKEN`. On hosted (`api.secondlayer.tools`), every tool requires `SECONDLAYER_API_KEY` (`sk-sl_*`), except `proofs_inspect`, which is free. `streams_tip` is key-mandatory (keyless 401). Subgraph tools need an `INSTANCE_TOKEN` past loopback, and so does `GET /v1/subgraphs/<name>/<table>` over HTTP (`{ rows, next_cursor, tip }` cursor envelope); on loopback it is open. Deploy needs a key, and the key follows the host: on `https://api.secondlayer.tools` the server uses `SECONDLAYER_API_KEY` (`sk-sl_*`) automatically; anywhere else it uses `INSTANCE_TOKEN` from `secondlayer init`. On the hosted API, subgraph sources are limited to event filters and `contract_call`/`contract_deploy` (`422 SOURCE_NOT_HOSTABLE` otherwise); set `startBlock`. Read `secondlayer://context` first: it reports auth state and read-auth tiers.

## Quick Start — Stdio (IDE)

Add to your Claude Desktop or Cursor config:

```json
{
  "mcpServers": {
    "secondlayer": {
      "command": "bunx",
      "args": ["-p", "@secondlayer/mcp", "secondlayer-mcp"],
      "env": {
        "SECONDLAYER_API_URL": "http://127.0.0.1:3800",
        "INSTANCE_TOKEN": "..."
      }
    }
  }
}
```

## Quick Start — HTTP (Remote)

```bash
export SECONDLAYER_API_URL=http://127.0.0.1:3800
export INSTANCE_TOKEN=<from secondlayer init>
export SECONDLAYER_MCP_SECRET=your-secret
bunx -p @secondlayer/mcp secondlayer-mcp-http
# Listening on port 3100
```

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `INSTANCE_TOKEN` | Writes on your instance | — | From `secondlayer init`. Required for write tools elsewhere than `api.secondlayer.tools`, and for reads once the API is reachable past loopback. Not sent to the hosted API. |
| `SECONDLAYER_API_KEY` | Hosted API | — | `sk-sl_*`, used automatically when `SECONDLAYER_API_URL` is `https://api.secondlayer.tools`. |
| `SECONDLAYER_API_URL` | No | `http://127.0.0.1:3800` | Instance API, or `https://api.secondlayer.tools` for hosted. |
| `SECONDLAYER_MCP_PORT` | No | `3100` | HTTP transport port. |
| `SECONDLAYER_MCP_SECRET` | No | — | Bearer token for HTTP auth. Disabled if unset. |

## Tools

| Domain | Tools |
| --- | --- |
| **Index** (7) | `index_events`, `index_state_writes`, `index_print_schema`, `index_runes`, `index_rune_balances`, `index_rune_activity`, `batch_query` |
| **Subgraphs** (5) | `subgraphs_list`, `subgraphs_status`, `subgraphs_query`, `subgraphs_test`, `subgraphs_deploy` |
| **Webhooks** (2) | `webhooks_list`, `webhooks_deliveries` |
| **Streams** (1) | `streams_tip` |
| **Contracts** (2) | `contracts_find`, `contracts_get_abi` |
| **Proofs** (1) | `proofs_inspect` |
| **Account** (2) | `account_whoami`, `billing_status` (only when pointed at `https://api.secondlayer.tools`) |

Verify a deploy with `subgraphs_test` before and `subgraphs_status` after.

`proofs_inspect` lists a block's proven state writes and the `/v1/proofs`
routes. It does not run the check: use `secondlayer verify block <height>` or
`@secondlayer/verify`.

Removed in the tool prune, all available as `secondlayer <noun> ... --json`
or REST: subgraph spec, scaffold, reindex, backfill, stop, gaps, operations and
delete; webhook create, get, update, delete, test, pause, resume, rotate,
dead, requeue and replay; archive, instance and codegen tools; credits
balance; account key tools; `index_discover`, transfer, call, block,
transaction and single-rune reads; `streams_dumps`.

Point the server at your instance with `SECONDLAYER_API_URL` (default
`http://127.0.0.1:3800`). Deploys use `INSTANCE_TOKEN` from
`secondlayer init`.

### `subgraphs_query` enhancements

- `fields` — comma-separated column projection (e.g. `"sender,amount_x"`)
- `count` — boolean, returns row count instead of rows
- Filter operators: `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `like`
- Max limit: 200

## Resources

| URI | Description |
| --- | --- |
| `secondlayer://context` | Live state — what exists (your subgraphs, webhooks, account), what you can do, and read-auth tiers. Read first. |
| `secondlayer://filters` | Subgraph source filter types and their fields |
| `secondlayer://column-types` | Column type mappings and options |
| `secondlayer://traits` | SIP trait standards (valid `trait` values) |
| `secondlayer://chain-triggers` | Chain-webhook trigger types and fields |

## Error Handling

All tools return structured errors with `isError: true`:

```json
{ "error": { "type": "not_found", "status": 404, "message": "Subgraph not found" } }
```

| Error type | Status | When |
| --- | --- | --- |
| `unauthorized` | 401 | Invalid or missing API key |
| `not_found` | 404 | Resource doesn't exist |
| `rate_limited` | 429 | Too many requests |
| `server_error` | 5xx | Server-side failure |
| `error` | other | Validation, bundling, etc. |

Bundle/deploy errors use descriptive prefixes: `"Bundle failed:"`, `"Module evaluation failed:"`, `"Validation failed:"`. HTTP transport enforces a 1MB body limit (413) and JSON parse safety (400). Scaffold ABI fetch has a 10s timeout.

## Programmatic Usage

```typescript
import { createServer } from "@secondlayer/mcp";

const server = createServer();
// Connect to your own transport
```

## License

MIT
