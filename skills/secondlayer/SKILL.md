---
name: secondlayer
description: Use Secondlayer to build on the Stacks blockchain — index on-chain activity into typed Postgres tables (subgraphs), stream raw and decoded events (Streams + Index), deliver chain-event webhooks (webhooks), and call Clarity contracts from a viem-style TypeScript SDK. Invoke this skill whenever the user mentions Secondlayer, `secondlayer`, the `@secondlayer/*` packages, Stacks indexing, sBTC, BNS, PoX/stacking, Clarity contract reads/calls, post-conditions, webhooks on chain events, dashboards for their webhooks, subgraphs or usage, or asks how to query, watch, or react to anything happening on the Stacks chain — even if they don't name Secondlayer explicitly.
---

# Secondlayer

NEVER invent event.data / event.input / event.args field names.
MUST call index_print_schema (prints) or contracts_get_abi (calls) before writing a handler.
MUST declare `prints` on every pinned print_event source and `abi` on every contract_call source.
MUST run subgraphs_test and see matched≥1, written≥1 before deploy.
NEVER treat dryRun or tsc as proof of a mapping.
event.data is camelCase; schema columns are snake_case; you are writing a projection.

Secondlayer is instant data for apps on Bitcoin: every Stacks block and Bitcoin rune, decoded. Use it hosted on `api.secondlayer.tools`, or self-host (Postgres plus one container).

| Surface | Package / Surface | What it does |
|---|---|---|
| **Raw (Streams)** | `@secondlayer/sdk` → `sl.streams` · REST `/v1/streams` · `secondlayer streams` | Exactly what the Stacks node emitted, in order, from any block (transfers, mints, burns, prints; contract state with `clock=vm`), cursor-paginated with reorg awareness, Bitcoin-anchored finality (`finalized` per event, `finalized_height` on tip), `types`/`not_types` + `sender`/`recipient`/`contract_id` (single or comma-list) payload filters, signed responses (ed25519 `X-Signature`, opt-in SDK `verify`), and public bulk parquet dumps (`client.dumps` / `events.replay` / `secondlayer streams dumps`). |
| **Decoded (Index)** | `@secondlayer/sdk` → `sl.index` · REST `/v1/index` · `secondlayer index` | Decoded SIP-010 (FT) and SIP-009 (NFT) transfers, all event types (`stx_*`, ft/nft mint/burn, print) via `events`, contract state from block 1 (`nested_contract_call`, `var_set`, `map_set`, `map_insert`, `map_delete`, plus `stateWrites`), and decoded `contract-calls`, filtered by principal/contract/height. |
| **Your schema (Subgraphs)** | `@secondlayer/subgraphs` + CLI · REST `/v1/subgraphs` (reads) · `/api/subgraphs` (writes) | TypeScript-authored indexers: declare filters + schema + handlers; the runtime materializes Postgres tables and exposes REST. Hosted: private to your account, run in your own stack. |
| **Webhooks** | `sl.webhooks` · REST `/api/webhooks` · `secondlayer webhooks` | Standard-Webhooks-signed deliveries that fire on chain events and contract state changes via `triggers` (contract call / event type / trait / `trigger.mapSet` and friends). To react to subgraph rows, watch the table from your own Postgres or poll the subgraph API. |
| **Chain client** | `@secondlayer/stacks` | viem-style SDK: public/wallet clients, `Cl.*`, `Pc.*`, `getContract`, BNS / PoX / sBTC / StackingDAO extensions. |
| **CLI** | `@secondlayer/cli` (binary `secondlayer`) | Every one of the above is reachable from `secondlayer`. |

The packages are independent — pick whichever surface fits the task.

## Decision tree — which reference to load

Before doing the task, load the smallest set of reference files that cover it. Reference files live in `references/`. They contain the exact public surface (function signatures, flags, response shapes) verified against the source.

| If the user wants to… | Load |
|---|---|
| Install the CLI, stand up an instance, set up env vars, install an SDK package | `references/installation.md` |
| Run any `secondlayer` command (init, bootstrap, verify, subgraphs, webhooks, streams, credits, local) | `references/cli.md` |
| Call this instance from TypeScript (`new SecondLayer(...)`, `sl.streams`, `sl.subgraphs`, `sl.webhooks`, `sl.index`) | `references/sdk.md` |
| Write or edit a subgraph file (`defineSubgraph`, sources, schema, handlers, `ctx.*`) | `references/subgraph-authoring.md` |
| Read or call a Clarity contract, sign STX/contract transactions, work with Clarity values, post-conditions, accounts, transports | `references/stacks.md` |
| Use BNS, PoX/stacking, sBTC, or StackingDAO | `references/stacks-extensions.md` |
| Hit the REST API from a language without an SDK (curl, Python, Go) | `references/api-rest.md` |
| Set up MCP for an agent to read Index data and test subgraphs | `references/mcp.md` |
| Diagnose a stalled subgraph, a paused/failing webhook, dead letters, replays | `references/troubleshooting.md` |
| Build a dashboard or UI for their webhooks, subgraphs or usage | `references/dash.md` |

For working code, see `examples/` — every file is copy-pasteable and verified.

## Always-true facts

These are small enough to keep in the router. Everything else is in a reference file.

- **Binary:** `secondlayer` (`sl` is a short alias). Install: `bun add -g @secondlayer/cli`.
- **Default API:** `http://127.0.0.1:3800`. Override with `SECONDLAYER_API_URL`. Hosted surfaces (Index, Streams, Subgraphs, Webhooks) live on `https://api.secondlayer.tools` with an `sk-sl_*` key.
- **The key follows the host.** The SDK, MCP and CLI send `SECONDLAYER_API_KEY` automatically on `api.secondlayer.tools` and `INSTANCE_TOKEN` everywhere else. `secondlayer subgraphs` and `secondlayer webhooks` accept the account key on the hosted API.

  | Plane | Credential | Env |
  |---|---|---|
  | Your instance (`/v1`, `/api`) | hex token from `secondlayer init` | `INSTANCE_TOKEN` |
  | Hosted API + archive credits | `sk-sl_*` | `SECONDLAYER_API_KEY` |

  Loopback reads need no key; writes take `INSTANCE_TOKEN` always, and every read takes it past loopback. `--api-key` is shape-routed (hex → instance, `sk-sl_*` → account). Never mix the two values.
- **Streams / Index:** local instance reads. Loopback needs no key. Public archive dumps (`secondlayer streams dumps`) are a separate signed bucket.
- **Self-host is unmetered; hosted bills.** Hosted: 1M rows free per month, then $5 per 1M ($2 per 1M past $50); block headers are free; reads of your own hosted subgraph tables cost $10 per 1M after the first 100,000 a month, per read not per row; a hosted stack has a 0.5 GB memory minimum (about $10/mo while running) plus storage; webhook events are $10 per 1M. On self-host, `secondlayer bootstrap` / `repair` against the official archive draw prepaid credits and quote the price before charging; `secondlayer verify` is always free.
- **Package manager:** prefer `bun` and `bunx`. Most package.json files in user projects declare `bun` as `packageManager`.
- **Network inference:** addresses starting `SP`/`SM` → mainnet, `ST`/`SN` → testnet. CLI infers this automatically when scaffolding.

## Read auth by surface

| Surface | Auth |
| --- | --- |
| Contracts (`/v1/contracts`, `sl.contracts`) | Loopback reads need no key. |
| Index (`/v1/index`, `sl.index`, `secondlayer index`) | Loopback reads need no key. History is whatever this instance has bootstrapped. |
| Streams (`/v1/streams`, `sl.streams`, `secondlayer streams`) | Loopback reads need no key. Public archive dumps need no instance key. |
| Subgraphs (`/v1/subgraphs/*`) | Loopback reads need no key. No public/private flag; hosted subgraphs are private to your account (key required). Writes are `/api/subgraphs`, below. Hosted sources are event filters and `contract_call`/`contract_deploy` only (`422 SOURCE_NOT_HOSTABLE` otherwise); set `startBlock`. |

One rule for the whole `/v1` read plane, identical on all four: open while the
API is reachable only from this box, `Authorization: Bearer <INSTANCE_TOKEN>` on
every request past that. "Reachable only from this box" is the operator's
declared publish/bind (`API_PUBLISH_ADDR`, else the listen host), never the
caller's address. A token sent where anonymous access already works is used if
it matches and **ignored** if it doesn't — presenting a key never turns a
working read into a 401.

Writes are the other rule: `/api/subgraphs`, `/api/webhooks`, `/api/node`,
and `/status` require the token whenever the instance has one, loopback
included. An instance with no token set is fully open and may only bind
loopback. Send the token whenever you have it.

## Default working loop

0. **Discover what exists.** Don't assume — enumerate at runtime: `sl.contracts.list({ trait })` for contracts implementing a trait, and (over MCP) read `secondlayer://context` for this instance's subgraphs/webhooks + capabilities.
1. **Identify the surface.** Is this a subgraph (your schema)? A decoded-events query (`sl.index`)? A raw stream consumer? A direct contract call? Pick the right tool — don't reach for a subgraph when `sl.index.ftTransfers.list({ recipient })` does the job in one HTTP call.
2. **Inspect first.** Before changing anything on the instance, run a read (`secondlayer subgraphs list`, `secondlayer webhooks get …`). Confirms auth + state, prevents accidental overwrites.
3. **Scaffold the smallest correct thing.** Use `secondlayer subgraphs scaffold <contract>` or `secondlayer webhooks create <name>` rather than hand-writing boilerplate. Both generate code that's already 1:1 with current package APIs.
4. **Validate locally.** For subgraphs: `secondlayer subgraphs spec <file>` to preview generated schema and API without deploying. For SDK code: type-check.
5. **Confirm before destructive actions.** Always pause to confirm: `secondlayer subgraphs delete`, `secondlayer subgraphs reindex` (drops + reprocesses), `secondlayer webhooks rotate-secret`, `secondlayer webhooks replay`, `secondlayer webhooks requeue`. The CLI prompts by default; if running in non-TTY, pass `-y` only with explicit user consent.
6. **Verify after.** `secondlayer subgraphs status <name>` after deploy. `secondlayer webhooks deliveries <name>` after creating a webhook.

## Code quality bar

- **Never invent function names, flags, or env vars.** When uncertain, load the matching reference file. Hallucinated APIs are the single highest-cost failure mode for this skill.
- **Use real types, not `any`.** The packages are aggressively typed; `defineSubgraph`, `getContract`, and `sl.subgraphs.typed(def)` infer column → row types automatically.
- **bigint for amounts.** STX is microSTX (`1_000_000n` = 1 STX). FT amounts are bigint. Never use floats for token amounts.
- **Post-conditions on every wallet transaction.** `postConditionMode: "deny"` (the default) blocks the tx unless every asset movement is asserted. Tell the user when you omit them and why.
- **Don't surface signing secrets after `create` / `rotate-secret`.** They're returned once; the user stores them in their receiver's `.env`. If you have the secret in chat, treat it as sensitive.

## Common-mistake guard rails

| Symptom | Likely cause | Fix |
|---|---|---|
| Subgraph deploy errors `upsert requires unique key` | Schema declared `upsert` writes but `uniqueKeys` missing | Add `uniqueKeys: [["col_a", "col_b"]]` to the table |
| Webhook paused after 20 failures | Receiver returning 4xx/5xx or timing out | `secondlayer webhooks doctor <name>`; fix receiver; `secondlayer webhooks resume <name>` |
| `ApiError 401` from SDK | A write, or a read against an instance reachable past loopback, carried no bearer | Pass `INSTANCE_TOKEN` from `.env.local` as `apiKey`, or export it |
| `tsc` errors after `getContract` upgrade | ABI shape changed, regenerate | `secondlayer codegen client <name> -o ...` or refresh ABI |
| A hosted call fails and the API looks wrong or incomplete | Missing capability, wrong value, or docs mismatch | POST /v1/feedback with the error's request_id and one line of intent; see references/troubleshooting.md |
| Webhook receiver getting unsigned bodies | `format` not set to `standard-webhooks` | `secondlayer webhooks update <name> --format standard-webhooks` |
| `422 SOURCE_NOT_HOSTABLE` on hosted deploy | A source type other than event filters or `contract_call`/`contract_deploy` | Rewrite the source, or self-host. See `references/troubleshooting.md` |
| Subgraph status `error` after restarts | 3 stall/OOM deaths at one height | Fix the handler, set `startBlock` past the bad height, redeploy |
| `402` on hosted indexing | Credits are $0 or the spend cap is reached | Top up at /account/credits or raise the cap |
| Subgraph "stuck" right after deploy | Catching up from `startBlock` | Normal; watch `secondlayer subgraphs status <name> -w`. Use `--start-block` near tip for fast first deploy |

When the user asks "why isn't this working" and the symptom isn't on this list, load `references/troubleshooting.md`.
