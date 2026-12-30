# @secondlayer/mcp

## 12.3.1

### Patch Changes

- Updated dependencies [0de32e7]
  - @secondlayer/subgraphs@9.0.0
  - @secondlayer/sdk@21.7.2

## 12.3.0

### Minor Changes

- 372ba61: Add `subgraphs_delete` tool and `placement` option on `subgraphs_deploy`, and enable both on hosted `/mcp` for `builder` and `admin` API keys.

### Patch Changes

- Updated dependencies [5400e26]
- Updated dependencies [cad0c99]
  - @secondlayer/subgraphs@8.8.1
  - @secondlayer/shared@23.7.0

## 12.2.0

### Minor Changes

- 4ca78ca: `createServer({ hosted: true, signedOut: true })` registers only the reference resources (`secondlayer://filters`, `secondlayer://column-types`, `secondlayer://traits`), so every resource a signed-out caller lists also reads. `REFERENCE_RESOURCE_URIS` is exported.

### Patch Changes

- Updated dependencies [1f2962f]
  - @secondlayer/shared@23.4.2

## 12.1.1

### Patch Changes

- Updated dependencies [9cfba4c]
- Updated dependencies [7cc96c2]
  - @secondlayer/shared@23.1.0
  - @secondlayer/sdk@21.0.0

## 12.1.0

### Minor Changes

- 72c3f1c: The hosted MCP server (`api.secondlayer.tools/mcp`) now serves `subgraphs_list`, `subgraphs_status`, `subgraphs_query`, `webhooks_list` and `webhooks_deliveries`, read-only, with browser sign-in or an account key. Hosted reads never start a stopped stack. `subgraphs_test` and `subgraphs_deploy` stay on the local server.

### Patch Changes

- Updated dependencies [b908b4a]
- Updated dependencies [142e82c]
- Updated dependencies [e8bd9bf]
- Updated dependencies [1fe93fb]
  - @secondlayer/shared@23.0.0
  - @secondlayer/subgraphs@8.4.0
  - @secondlayer/sdk@20.6.1

## 12.0.2

### Patch Changes

- 1155626: `@secondlayer/bundler` and `@secondlayer/scaffold` now ship inside `@secondlayer/subgraphs` as the `./bundler` and `./scaffold` subpaths, with the same exports. The standalone packages are no longer published. `secondlayer subgraphs scaffold --functions` now uses the shared scaffold, so registry-shaped ABIs are normalized before they are emitted.
- Updated dependencies [c309cbf]
- Updated dependencies [1155626]
- Updated dependencies [962f4a3]
- Updated dependencies [243a4f9]
- Updated dependencies [e1652ee]
- Updated dependencies [29a7a3d]
  - @secondlayer/shared@22.1.0
  - @secondlayer/subgraphs@8.3.0
  - @secondlayer/sdk@20.6.0

## 12.0.1

### Patch Changes

- Updated dependencies [3637efd]
  - @secondlayer/shared@22.0.0
  - @secondlayer/sdk@20.5.6
  - @secondlayer/subgraphs@8.2.1

## 12.0.0

### Major Changes

- e8be2d1: The server registers 20 tools at most. Removed: `subgraphs_spec`, `subgraphs_scaffold`, `subgraphs_reindex`, `subgraphs_backfill`, `subgraphs_stop`, `subgraphs_gaps`, `subgraphs_operations`, `subgraphs_delete`; every webhook tool except `webhooks_list` and `webhooks_deliveries`; the archive, instance and codegen tools; `credits_balance`; `account_create_key`, `account_list_keys`, `account_rotate_key`; `index_discover`, `index_ft_transfers`, `index_nft_transfers`, `index_contract_calls`, `index_blocks`, `index_transactions`, `index_rune`; `streams_dumps`. Use `secondlayer <noun> ... --json` or REST for these. New: `proofs_inspect` and `billing_status`. The hosted `/mcp` server serves `billing_status` and `proofs_inspect`.

### Minor Changes

- ec33088: `subgraphs_test` reads state-write and nested-call sources, accepts `recent` in place of a block range, and returns handler errors and determinism.

### Patch Changes

- Updated dependencies [3cd24df]
- Updated dependencies [ec33088]
- Updated dependencies [c4ef41d]
  - @secondlayer/shared@21.0.4
  - @secondlayer/subgraphs@8.2.0

## 11.8.4

### Patch Changes

- f4a63ab: Bind HTTP MCP server to loopback by default, require secret off-loopback, enforce constant-time auth, guard JSON bodies, cap active sessions, and tighten contract/rune ID tool schemas.
- Updated dependencies [e00d6fb]
- Updated dependencies [827e948]
- Updated dependencies [0d98700]
- Updated dependencies [4116846]
- Updated dependencies [74ab90f]
- Updated dependencies [4beff0a]
- Updated dependencies [b765402]
- Updated dependencies [80fbab4]
- Updated dependencies [c58c7b7]
- Updated dependencies [0087bec]
  - @secondlayer/shared@21.0.2
  - @secondlayer/sdk@20.5.5
  - @secondlayer/subgraphs@8.1.25
  - @secondlayer/scaffold@1.6.5
  - @secondlayer/stacks@7.2.3

## 11.8.3

### Patch Changes

- e23f676: Print-violation samples, `sl subgraphs test` output and MCP resources serialize bigints through shared `toJsonSafe`.
- Updated dependencies [e23f676]
  - @secondlayer/subgraphs@8.1.24

## 11.8.2

### Patch Changes

- Updated dependencies
- Updated dependencies [61f2a1b]
- Updated dependencies [61f2a1b]
- Updated dependencies [4d936ab]
  - @secondlayer/shared@21.0.0
  - @secondlayer/subgraphs@8.1.22
  - @secondlayer/sdk@20.5.2

## 11.8.1

### Patch Changes

- Updated dependencies [489bc9e]
- Updated dependencies [b8f416c]
- Updated dependencies [2d0d724]
- Updated dependencies [3861f9b]
- Updated dependencies
  - @secondlayer/shared@20.0.0
  - @secondlayer/stacks@7.2.2
  - @secondlayer/subgraphs@8.1.21
  - @secondlayer/sdk@20.5.1

## 11.8.0

### Minor Changes

- 68e3d8c: Add Bitcoin Runes read tools: `index_runes`, `index_rune`, `index_rune_balances`, `index_rune_activity`. Thin wrappers over `sl.index.runes`, served locally and on hosted MCP.

### Patch Changes

- Updated dependencies [ec129fd]
- Updated dependencies [ec129fd]
- Updated dependencies [ec129fd]
  - @secondlayer/bundler@0.7.4
  - @secondlayer/shared@19.2.0
  - @secondlayer/subgraphs@8.1.17

## 11.7.1

### Patch Changes

- be2a69b: Describe Index as decoded, Streams as exactly what the node emitted, and the five VM types as contract state.
- Updated dependencies [be2a69b]
  - @secondlayer/sdk@20.1.1

## 11.7.0

### Minor Changes

- 2d34463: `index_events` accepts the Clarity state types (`nested_contract_call`, `var_set`, `map_set`, `map_insert`, `map_delete`) with their `functionName`, `caller`, `map`, `varName` and `txId` filters, and the new `index_state_writes` tool reads the exact state writes each block committed.

### Patch Changes

- Updated dependencies [9600643]
  - @secondlayer/shared@19.1.0
  - @secondlayer/sdk@20.1.0

## 11.6.8

### Patch Changes

- Updated dependencies [2cd6b34]
- Updated dependencies [22c0320]
- Updated dependencies [e7cde08]
  - @secondlayer/stacks@7.2.0
  - @secondlayer/shared@19.0.0
  - @secondlayer/sdk@20.0.0
  - @secondlayer/subgraphs@8.1.15

## 11.6.7

### Patch Changes

- Updated dependencies [edd8a2d]
- Updated dependencies [4d2c815]
- Updated dependencies [e68a8e5]
- Updated dependencies [850de0b]
- Updated dependencies [7cec65b]
  - @secondlayer/shared@18.0.0
  - @secondlayer/subgraphs@8.1.12
  - @secondlayer/sdk@19.0.2

## 11.6.6

### Patch Changes

- Updated dependencies [100e46d]
- Updated dependencies [b2d462f]
- Updated dependencies [753b610]
- Updated dependencies [3130a28]
- Updated dependencies [4147591]
- Updated dependencies [db9c167]
- Updated dependencies [595597c]
  - @secondlayer/shared@17.1.0
  - @secondlayer/subgraphs@8.1.11
  - @secondlayer/sdk@19.0.0

## 11.6.5

### Patch Changes

- ae54b39: Remove the dedicated PoX-4 decoder and `/v1/index/stacking`. The SDK drops `index.stacking` and its `IndexStackingAction`/`Stacking*` types, the CLI drops `secondlayer index stacking`, and shared drops `isPox4DecoderEnabled`, the `POX4_DECODER_ENABLED` flag and the `pox4_calls` table types (migration 0206 drops the table). pox-4 is retired; read its history from `/v1/index/contract-calls?contract_id=SP000000000000000000002Q6VF78.pox-4` or Streams filtered by that `contract_id`.
- Updated dependencies [ae54b39]
- Updated dependencies [e30852f]
  - @secondlayer/sdk@18.0.0
  - @secondlayer/shared@17.0.0
  - @secondlayer/subgraphs@8.1.10

## 11.6.4

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/shared@16.0.0
  - @secondlayer/stacks@7.0.0
  - @secondlayer/sdk@17.0.0
  - @secondlayer/subgraphs@8.1.9
  - @secondlayer/scaffold@1.6.4

## 11.6.3

### Patch Changes

- e0ca3bd: An account's `email` is typed `string | null` (an account minted before sign-up has none). `login` names such an account by its id, and `ContextAccount.email` in the SDK and the MCP `account_whoami` result can be null.
- Updated dependencies [e0ca3bd]
- Updated dependencies [6d05d00]
- Updated dependencies [1fa7ef7]
- Updated dependencies [58be20c]
- Updated dependencies [b8a1883]
- Updated dependencies [3a1f579]
- Updated dependencies [66a67b8]
  - @secondlayer/sdk@16.4.0
  - @secondlayer/stacks@6.6.1
  - @secondlayer/shared@15.4.0

## 11.6.2

### Patch Changes

- c86c54a: Webhook tools take UUID ids and subgraph tools take validated names and tables, so an id cannot retarget the request.
- Updated dependencies [cd9d3c7]
- Updated dependencies [c86c54a]
  - @secondlayer/shared@15.3.2
  - @secondlayer/sdk@16.3.2

## 11.6.1

### Patch Changes

- bab6973: One account credential resolver across the CLI and MCP server: `resolveIdentity` and `resolveAccountUrl` are exported from the SDK. When both `SECONDLAYER_API_KEY` and a saved `secondlayer login` session exist, the key now wins everywhere. Previously credits, keys and `whoami` preferred the session while webhooks and subgraphs preferred the key, so one terminal could act on two accounts. Unset the key to act as the logged-in account. `login`, `logout`, `keys` and every authed command now share one session slot keyed by the account URL; a session saved under another hosted URL is adopted into it on first read and the old entry is left in place. The MCP server reads the account URL from `SL_CREDITS_API_URL` (or the older `ARCHIVE_OPS_API_URL`), the same as the CLI.

  `secondlayer subgraphs dev` no longer overlaps deploys: saves during a deploy collapse into one re-run after it settles. `secondlayer subgraphs status --watch` now exits non-zero with the reason when the subgraph is in `error` or paused for billing, instead of polling forever.

- bab6973: Streams client requests (REST reads, the signing key, dumps and the SSE connect) now give up when no response headers arrive within `connectTimeoutMs` (default 30000, `0` disables). The timeout is retryable, so the consume loops retry it and `events.subscribe` reconnects; open streams are not cut off. `events.subscribe` takes an `onState` observer reporting `connecting`, `open`, `reconnecting` and `closed`.

  `consume` (the batch iterator) and `events.stream` now run on the same loop as `events.consume`, so they share its page retry and yield the same values. A page that returns events without moving the cursor now throws `CURSOR_STALLED` instead of ending the stream without a word.

  The HTTP MCP server closes sessions idle for 30 minutes, closes the transport when initialization fails, and registers `onclose` before handling the first request. The runtime supervisor will not start an already-running module or stop a stopped one.

- Updated dependencies [7ee021b]
- Updated dependencies [4dabe92]
- Updated dependencies [3e9bfbb]
- Updated dependencies [a115638]
- Updated dependencies [288460e]
- Updated dependencies [bab6973]
- Updated dependencies [cfba0e9]
- Updated dependencies [bab6973]
- Updated dependencies [58fb8ef]
- Updated dependencies
- Updated dependencies [fbd1ea7]
  - @secondlayer/shared@15.3.0
  - @secondlayer/subgraphs@8.1.0
  - @secondlayer/sdk@16.3.0

## 11.6.0

### Minor Changes

- 3c51462: `initialize` sends the server's icons, also listed in server.json for the MCP registry. The hosted endpoint answers `initialize` and `tools/list` without sign-in; tool calls still need it.

## 11.5.0

### Minor Changes

- 4bfb877: An `sk-sl_*` key passed as `apiKey` selects the hosted API, and any other explicit key stays local, so an instance token is never sent to the hosted API. The CLI now follows the same rule as the SDK and MCP. An asleep stack's 503 is not `retryable`, and the CLI says how to start it. MCP tools reject unknown arguments instead of dropping them.

### Patch Changes

- Updated dependencies [4bfb877]
  - @secondlayer/sdk@16.2.0

## 11.4.0

### Minor Changes

- aeb66b8: Add `account_list_keys` and `account_rotate_key` to the local server. The rotate tool refuses the key the server runs on; neither tool is on the hosted server.

## 11.3.0

### Minor Changes

- b699082: With only `SECONDLAYER_API_KEY` set to an account key, the client uses the hosted API instead of `127.0.0.1:3800`. `baseUrl`, `SECONDLAYER_API_URL` and `INSTANCE_TOKEN` still keep it on your own instance.

### Patch Changes

- Updated dependencies [b699082]
  - @secondlayer/sdk@16.1.0

## 11.2.6

### Patch Changes

- Updated dependencies [910c35a]
- Updated dependencies [ae074dd]
  - @secondlayer/sdk@16.0.0
  - @secondlayer/shared@15.0.0
  - @secondlayer/subgraphs@8.0.1

## 11.2.5

### Patch Changes

- ee0bb74: Remove the `@secondlayer/subgraphs/types` subpath: import those types from `@secondlayer/subgraphs`, which now also exports `NestedContractCallFilter`, `VarSetFilter` and `MapWriteFilter`. Remove the experimental `SUBGRAPH_SOURCE=observer-http` block source, and replace `SUBGRAPH_REINDEX_BATCH_SIZE`, `SUBGRAPH_REINDEX_MIN_BATCH_SIZE`, `SUBGRAPH_REINDEX_MAX_BATCH_SIZE` and `SUBGRAPH_CHAIN_READ_CONCURRENCY` with fixed values. Stop re-exporting `formatFinding` from the package root and the format builders from `runtime/formats`.
- Updated dependencies [ee0bb74]
  - @secondlayer/subgraphs@8.0.0
  - @secondlayer/bundler@0.7.3
  - @secondlayer/scaffold@1.6.3
  - @secondlayer/sdk@15.5.2

## 11.2.4

### Patch Changes

- 3306785: MCP registry name is now `tools.secondlayer/secondlayer`, listing the hosted server at `https://api.secondlayer.tools/mcp` next to the npm package.

## 11.2.3

### Patch Changes

- 620be24: Package homepages, keywords and descriptions point at the docs.
- Updated dependencies [620be24]
- Updated dependencies [a04c854]
  - @secondlayer/sdk@15.5.1
  - @secondlayer/subgraphs@7.7.3
  - @secondlayer/stacks@6.5.3

## 11.2.2

### Patch Changes

- API: `?limit=` is validated the same way on every index and streams read; malformed values like `10abc`, `1.5` or `1e3` now return 400 instead of being coerced. CLI, MCP and shared: key and credits hints link to `/account/keys` and `/account/credits` again.
- Updated dependencies
  - @secondlayer/shared@14.0.2

## 11.2.1

### Patch Changes

- 524db11: Hints point at the Account page sections (/account#keys, /account#usage) instead of the old pages.
- This change was reverted in source on 2026-10-23. The version stays published on npm; the next release ships the earlier links again.
- Updated dependencies [524db11]
  - @secondlayer/shared@14.0.1

## 11.2.0

### Minor Changes

- bb14f5e: `order` (`asc` | `desc`) on `index_events`, `index_ft_transfers` and `index_nft_transfers`; `desc` reads newest first.

### Patch Changes

- Updated dependencies [01c40f8]
  - @secondlayer/sdk@15.5.0

## 11.1.1

### Patch Changes

- Updated dependencies [d990835]
- Updated dependencies [47f4aa7]
- Updated dependencies [53a8012]
  - @secondlayer/shared@14.0.0
  - @secondlayer/stacks@6.5.1
  - @secondlayer/sdk@15.4.2
  - @secondlayer/subgraphs@7.7.1

## 11.1.0

### Minor Changes

- ee067e0: Hosted MCP at `https://api.secondlayer.tools/mcp` with OAuth browser sign-in. `claude mcp add --transport http secondlayer https://api.secondlayer.tools/mcp` gets a 401 naming `/.well-known/oauth-protected-resource/mcp`, registers the client (DCR, public clients only), and the person signs in and allows it on the new `/oauth/consent` page. Tokens are `oat-sl_` (1 h) and `ort-sl_` (30 days, rotated, a reused one revokes the grant), stored as hashes, PKCE S256 only, exact redirect matching. An access token works only on the MCP handler's own in-process requests, so `/v1` and `/api` refuse it. An `sk-sl_` key also works as the bearer.

  - `@secondlayer/mcp`: `createServer({ hosted, clientProvider, archiveOpsClientProvider, apiRequest })` takes injected credentials; `hosted: true` registers only the hosted tool set (Index, Streams, Contracts, `subgraphs_scaffold`, `account_whoami`). Each tool group declares `hosted`. `createApiRequest` is exported. The stdio and self-host servers are unchanged.
  - `@secondlayer/shared`: migration `0177_oauth_mcp` adds `oauth_clients`, `oauth_requests`, `oauth_codes`, `oauth_grants`, `oauth_tokens` and `oauth_refresh_retired` (control plane).
  - `@secondlayer/platform`: `db/queries/oauth`, the token store (mint, exchange, rotate, revoke, purge) with every lifetime in one place.
  - `@secondlayer/api`: `/.well-known/oauth-*`, `/oauth/register|authorize|token`, `POST /mcp`, and session-only `/api/oauth/requests/:id` (approve, deny) and `/api/oauth/grants` (list, revoke).
  - `@secondlayer/worker`: hourly purge of expired OAuth rows.
  - `@secondlayer/web`: the consent page, and an Apps section on the Keys tab with Revoke. `/docs/mcp` leads with the hosted URL.

### Patch Changes

- Updated dependencies [ee067e0]
  - @secondlayer/shared@13.12.0

## 11.0.0

### Major Changes

- 44dbcb8: Remove the `setup` tool, which ran the removed `secondlayer setup`. `archive_bootstrap` and `archive_repair` are unchanged and now list under Archive.

### Patch Changes

- Updated dependencies [535cfbd]
- Updated dependencies [ee66b19]
  - @secondlayer/shared@13.0.0
  - @secondlayer/sdk@15.0.3
  - @secondlayer/subgraphs@7.0.4

## 10.0.1

### Patch Changes

- 9be9752: `subgraphs_query` tells agents to tail with `cursor = next_cursor ?? cursor` instead of an `_id.gt` filter.

## 10.0.0

### Major Changes

- fe0bdd7: Webhooks fire on chain events only. Subgraph-row webhooks, their filter, row replay and the receiver scaffolder are removed; see /docs/subgraphs/reading#react-to-your-rows.

### Patch Changes

- Patch dependency advisories: MCP TypeScript SDK 1.32 (OAuth client could send credentials to a server-chosen authorization server) and smol-toml 1.9 (quadratic-time parse).
- Updated dependencies [fe0bdd7]
- Updated dependencies [d0555af]
  - @secondlayer/shared@12.0.0
  - @secondlayer/subgraphs@7.0.0
  - @secondlayer/sdk@15.0.0
  - @secondlayer/bundler@0.7.1
  - @secondlayer/scaffold@1.6.2

## 9.0.6

### Patch Changes

- One shared list of tool groups registers the server's tools, so the docs tool table and the server can't disagree. The registered tools are unchanged.
- Updated dependencies [61e6a8d]
  - @secondlayer/sdk@14.5.1
  - @secondlayer/shared@11.24.1

## 9.0.5

### Patch Changes

- Updated dependencies [6ddce56]
  - @secondlayer/subgraphs@6.4.0
  - @secondlayer/bundler@0.7.0
  - @secondlayer/shared@11.22.0

## 9.0.4

### Patch Changes

- 3e422c4: Failed calls keep the API's error envelope. SDK: `ApiError.requestId` (from the body's `request_id`) and `toJSON()` now include `status` and `requestId`. MCP: tool errors return `code`, `request_id` and `feedback.url` when the API sent them, so an agent can quote the exact failed call.
- Updated dependencies [0c3ccff]
- Updated dependencies [4394a96]
- Updated dependencies [d606f80]
- Updated dependencies [6427bc2]
- Updated dependencies [3e422c4]
  - @secondlayer/shared@11.21.0
  - @secondlayer/sdk@14.4.0

## 9.0.3

### Patch Changes

- ea5f375: README documents the hosted path and key-follows-host auth.
- ef3cecd: MCP sends SECONDLAYER_API_KEY to api.secondlayer.tools and points key hints at it.
- Updated dependencies [ea5f375]
- Updated dependencies [ea5f375]
- Updated dependencies [86745b4]
  - @secondlayer/sdk@14.2.0
  - @secondlayer/subgraphs@6.3.5

## 9.0.2

### Patch Changes

- Updated dependencies [daa256e]
- Updated dependencies [e6ba2b4]
- Updated dependencies [c6d9f3e]
  - @secondlayer/sdk@14.0.0
  - @secondlayer/shared@11.15.2
  - @secondlayer/stacks@6.1.1

## 9.0.1

### Patch Changes

- Updated dependencies [955130c]
  - @secondlayer/sdk@13.0.0
  - @secondlayer/shared@11.14.0

## 9.0.0

### Major Changes

- fd87555: `SL_API_URL` is no longer read. The MCP server and client now resolve the instance base URL through the SDK's `resolveBaseUrl()`, which reads only `SECONDLAYER_API_URL` (falling back to `http://127.0.0.1:3800`). Set the canonical name in your MCP client config.

### Patch Changes

- Updated dependencies [fd87555]
- Updated dependencies [fd87555]
  - @secondlayer/sdk@12.0.0
  - @secondlayer/shared@11.10.1

## 8.1.0

### Minor Changes

- f188edc: `subgraphs_query` reads `/v1` now: `offset` is replaced by `cursor`, and results carry `nextCursor`/`tip` so a caller can page forward.

### Patch Changes

- Updated dependencies [5897379]
- Updated dependencies [5897379]
  - @secondlayer/subgraphs@6.0.0
  - @secondlayer/sdk@11.0.0
  - @secondlayer/bundler@0.6.1
  - @secondlayer/scaffold@1.6.1

## 8.0.1

### Patch Changes

- bc2eae8: Remove unused public surface: the `./triggers` and `./runtime/source-matcher` subpaths, and the root exports `reindexSubgraph`, `resumeReindex`, `backfillSubgraph`, `validatePrintPayload`, `camelizeDataKey` and `INDEX_CODEGEN_TABLES`. The processor runs as a service; import `defineSubgraph` and the types as before. Drop the `/api/subgraphs/:name/openapi` redirect; use `openapi.json`.

  Trim how a subgraph is defined to one way per job:

  - `ctx` write verbs are `insert`, `update`, `upsert`, `delete` and `increment`; reads are `findOne` and `findMany`. Removed: `ctx.patch` (it was `update`), `ctx.patchOrInsert` and the `ComputedValue` type (use `increment` for running totals, or `findOne` then `upsert`), and the handler aggregates `ctx.count`, `sum`, `min`, `max`, `countDistinct` and `ctx.formatUnits` (query the table's REST aggregates instead; `formatUnits` lives in `@secondlayer/stacks/utils`).
  - Every source needs a handler of the same name. The `"*"` catch-all handler is removed, and so is `materialize`: `--from-contract` now scaffolds a one-line `ctx.insert` handler per topic.
  - Table `relations` (foreign keys and the Prisma/Drizzle relation codegen) is removed.
  - The definition `version` field is removed; the server numbers deploys. `DeploySubgraphRequest.version` and the bundle response's `version` are gone with it.
  - A `contract_call` source with `functionName` no longer needs a hand-pasted `abi`: `secondlayer subgraphs deploy` (and the CLI's bundle, spec and codegen paths) fetch the deployed contract's ABI and write it into the definition. Pass `abi` yourself for wildcard, multi-contract or trait sources, or a local deploy. Bundler adds `injectSourceAbis`.
  - Tip-first and backfill guards now also refuse handlers that read rows with `findOne`/`findMany`, since a read-modify-write depends on block order.

- Updated dependencies [124c6b8]
- Updated dependencies [bc2eae8]
- Updated dependencies [3a8267b]
- Updated dependencies [db19a84]
  - @secondlayer/shared@11.8.0
  - @secondlayer/subgraphs@5.0.0
  - @secondlayer/bundler@0.6.0
  - @secondlayer/sdk@10.6.0
  - @secondlayer/scaffold@1.6.0

## 8.0.0

### Major Changes

- 2911f16: Remove live Streams list tools (`streams_events` and siblings). Use REST `/v1/streams`. `streams_tip` and `streams_dumps` stay.

### Patch Changes

- Updated dependencies [d80f5f1]
- Updated dependencies [c0c6bf8]
- Updated dependencies [8fe0a89]
- Updated dependencies [1026a01]
  - @secondlayer/bundler@0.5.3
  - @secondlayer/subgraphs@4.3.4
  - @secondlayer/shared@11.6.0
  - @secondlayer/sdk@10.4.2
  - @secondlayer/stacks@6.0.0
  - @secondlayer/scaffold@1.5.7

## 7.5.1

### Patch Changes

- e9a4e09: Removed one-cycle Subscriptions aliases. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*`, and `/api/webhooks` are the only names.
- Updated dependencies [e9a4e09]
  - @secondlayer/sdk@10.4.1
  - @secondlayer/subgraphs@4.3.1
  - @secondlayer/shared@11.5.1

## 7.5.0

### Minor Changes

- 5f5a61d: Webhooks is the product name for what was Subscriptions. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*` MCP tools and `/api/webhooks` are canonical; the old names keep working for one release cycle and print a deprecation notice. Test-ping deliveries carry `webhook_id`; `subscription_id` is still sent this cycle.

### Patch Changes

- Updated dependencies [d1fdf46]
- Updated dependencies [3a4193d]
- Updated dependencies [5f5a61d]
  - @secondlayer/stacks@5.1.3
  - @secondlayer/shared@11.5.0
  - @secondlayer/subgraphs@4.3.0
  - @secondlayer/sdk@10.4.0

## 7.4.1

### Patch Changes

- fd2e282: MCP subgraphs_scaffold prefers observed print-schema topics; falls back to SIP-010/009 token transfers then ABI contract_call. Token/trait scaffolds live in @secondlayer/scaffold (asset_identifier is text; optional balances via ctx.increment).
- 6980e37: subgraphs_test reports skipped unreadable sources and deletes staged handler temp files.
- bda7edb: MCP `subgraphs_test` runs handlers against Index with the same fail-closed EMPTY_MAPPING gate as the CLI; shared run lives in `@secondlayer/subgraphs/testing`.
- 2bf7dfe: `subgraphs preview` shows per-event IN/OUT against Index samples; print-validate skips persist to `subgraph_violations` (authed GET + reorg clear); MCP `secondlayer://samples/{contractId}` serves camelCased print samples.
- Updated dependencies [27cb488]
- Updated dependencies [96a49d9]
- Updated dependencies [fd2e282]
- Updated dependencies [d27a2be]
- Updated dependencies [1d02c9e]
- Updated dependencies [bda7edb]
- Updated dependencies [2bf7dfe]
  - @secondlayer/subgraphs@4.2.0
  - @secondlayer/scaffold@1.5.6
  - @secondlayer/bundler@0.5.2
  - @secondlayer/shared@11.4.1

## 7.4.0

### Minor Changes

- d6f1b46: `SECONDLAYER_API_KEY` is the hosted account key for archive credits; `init` no longer writes `SL_API_KEY` as an alias of `INSTANCE_TOKEN`.

### Patch Changes

- Updated dependencies [99cc81d]
- Updated dependencies [8ea1cff]
  - @secondlayer/shared@11.4.0
  - @secondlayer/sdk@10.3.0

## 7.3.0

### Minor Changes

- 8de11c4: Add MCP tools for instance status, archive verify/bootstrap/repair,
  setup, and hosted credits/quote/latest. Agents can restore Index
  without a consume tool.

### Patch Changes

- Updated dependencies [50589f8]
- Updated dependencies [15adfe9]
  - @secondlayer/sdk@10.2.0
  - @secondlayer/shared@11.3.0

## 7.2.1

### Patch Changes

- 22f8f41: Security override bumps to clear HIGH-severity `bun audit` findings: `fast-uri` 3.1.5 → 3.1.7 (host confusion / SSRF, GHSA-5jgf-p345-68v8 and siblings), plus in-range moderate pins `qs` 6.15.2 → 6.16.0 and `@hono/node-server` 1.19.13 → 1.19.17. No source changes.
- Updated dependencies [22f8f41]
- Updated dependencies [05b8700]
- Updated dependencies [026c5c4]
  - @secondlayer/sdk@10.1.1
  - @secondlayer/subgraphs@4.1.5

## 7.2.0

### Minor Changes

- 3ff473b: `secondlayer context` and the `secondlayer://context` resource carry the reason a field is missing. The SDK snapshot now reports `{ value, error? }` per field; the CLI prints the flat snapshot plus an `errors` map with the API's code and status, and the MCP resource replaces a bare `unavailable` sentinel with the failure message when there is one, so an agent can tell an unreachable API from a rejected token.

### Patch Changes

- Updated dependencies [a462d18]
- Updated dependencies [b16afa8]
- Updated dependencies [a7aaf15]
- Updated dependencies [b1cad80]
- Updated dependencies [54decd0]
- Updated dependencies [3442bd5]
- Updated dependencies [0e443a3]
- Updated dependencies [3ff473b]
- Updated dependencies [a04ec81]
  - @secondlayer/sdk@10.0.0
  - @secondlayer/shared@11.2.0
  - @secondlayer/stacks@5.0.0
  - @secondlayer/scaffold@1.5.5
  - @secondlayer/subgraphs@4.1.1

## 7.1.0

### Minor Changes

- a2ab70c: MCP account tools register only against the hosted archive. Docs and examples lead with INSTANCE_TOKEN.

### Patch Changes

- Updated dependencies [be9347d]
- Updated dependencies [6aa8b40]
  - @secondlayer/shared@11.1.0
  - @secondlayer/stacks@4.2.0

## 7.0.1

### Patch Changes

- b41a0b7: Stop telling agents Index reads need Build+ or live on a "layer."

  Index `/v1` reads are keyless. Free-tier keys are accepted at the free rate.
  MCP tool descriptions and `secondlayer index --help` now say that instead of
  pointing at a paid plan that does not exist.

- Updated dependencies [071583d]
  - @secondlayer/sdk@9.0.1

## 7.0.0

### Major Changes

- 00c009b: Remove the deprecated tool aliases and rename `subgraphs_get`, so every tool name is `<product>_<verb>` with no second spelling.

  - `scaffold_from_contract` → `subgraphs_scaffold`
  - `get_contract_abi` → `contracts_get_abi`
  - `subgraphs_get` → `subgraphs_status` (the capability is one subgraph's status, matching `sl.subgraphs.status()` and `secondlayer subgraphs status`)

  `subscriptions_get` and `contracts_get_abi` keep their names. Agent configs pinned to a removed name must be updated — the server no longer registers it.

- eed233a: Remove subgraph publish/unpublish and the public/private visibility flag. Publishing claimed a name in a hosted global namespace; a self-hosted instance has no such namespace, so the verb had nothing to mean. There is no shim — the routes 404 and the calls are gone.

  - CLI: `subgraphs publish`, `subgraphs unpublish`, and `subgraphs deploy --visibility` are unregistered. Deploy's success footer always prints the `/api/subgraphs` read path.
  - SDK: `subgraphs.publish()` / `subgraphs.unpublish()` and the `SubgraphPublishResult` / `SubgraphUnpublishResult` types are removed. `deploy()` no longer accepts `visibility`, and its response no longer returns one.
  - MCP: `subgraphs_publish` and `subgraphs_unpublish` are no longer registered, and `subgraphs_list` no longer reports `visibility` or a `publicUrl`.
  - HTTP: `POST /api/subgraphs/:name/publish` and `.../unpublish` are deleted and pinned as deleted-route fixtures, so they must 404 in every mode. The `PUBLIC_NAME_TAKEN` (409) error code is retired with them.

  Reads are unchanged: rows still come from `/api/subgraphs/<name>/<table>` on a self-hosted instance, and the open `/v1/subgraphs` directory still serves what it served.

### Minor Changes

- e1df36a: Read `INSTANCE_TOKEN` as the primary credential, matching what the docs have always said.

  Precedence is now an explicit `apiKey` option, then `INSTANCE_TOKEN`, then `SL_API_KEY`. The old
  variable keeps working, so existing setups are unaffected — but following the documentation now
  works too. Before this, exporting `INSTANCE_TOKEN` authenticated as nobody with no error, which is
  the quietest way a documented happy path can fail.

  Setting both to different values warns once on stderr and `INSTANCE_TOKEN` wins; identical values
  (what `secondlayer init` writes) never warn.

  Note for releases: the CLI and MCP resolve the SDK through its built output, so the SDK bump must
  ship before or with them.

### Patch Changes

- Updated dependencies [00c009b]
- Updated dependencies [e1df36a]
- Updated dependencies [eed233a]
- Updated dependencies [e1df36a]
  - @secondlayer/sdk@9.0.0
  - @secondlayer/shared@11.0.0
  - @secondlayer/subgraphs@4.0.4

## 6.0.1

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@10.0.0
  - @secondlayer/sdk@8.0.1
  - @secondlayer/subgraphs@4.0.2

## 6.0.0

### Major Changes

- 6206048: Remove the x402 pay-per-call rail.

  **Breaking.** These published entry points are gone:

  - `@secondlayer/sdk` — the `x402` root exports (`withX402`, `createX402Client`, `payAndRetry`, `buildSignedX402Payment`, `readX402Challenge`, `readX402Receipt`, `selectOffer`, `resolveAccountNonce`, `X402SpendGuardError`, `DEFAULT_PREFER_ASSETS`, and their types) and the `@secondlayer/sdk/x402` subpath
  - `@secondlayer/stacks` — the `@secondlayer/stacks/x402` subpath
  - `@secondlayer/shared` — the `@secondlayer/shared/x402` subpath
  - `@secondlayer/mcp` — `X402_PRIVATE_KEY` autopay and the `payPerCall` block in `secondlayer://context`
  - REST — `/v1/x402/*`, `/x402/*`, `/.well-known/x402`, and the x402-paid `POST /v1/subgraphs` + `/v1/subgraphs/{name}/renew` writes, plus the `x-x402` OpenAPI extension

  Also removed with it: wallet-ghost accounts and the 7-day paid-deploy TTL.
  The rail was never a Secondlayer revenue line, and in practice it shipped a
  hardcoded USD price catalog with no operator override — the opposite of the
  "the operator is the merchant" intent.

  `@secondlayer/cli` majors for the retired `subgraphs create --template` flag
  and its five starter templates; `create` now emits a single inline starter, and
  `--from-contract` remains the recommended path.

### Patch Changes

- Updated dependencies [6206048]
- Updated dependencies
  - @secondlayer/sdk@8.0.0
  - @secondlayer/stacks@4.0.0
  - @secondlayer/shared@9.0.0
  - @secondlayer/scaffold@1.5.4
  - @secondlayer/subgraphs@4.0.1

## 5.0.0

### Major Changes

- Self-host consolidation. Plans, tiers, tenancy, and the hosted directory are
  gone everywhere — deploys are open on every instance, and archive credits are
  the only paid surface.

  Breaking removals:

  - SDK: `client.apiKeys`, `client.projects`, `index.usage()`, streams
    `usage()`, `subgraphs.publish()/unpublish()`, `ByoBreakingChangeError` and
    the BYO deploy option (`databaseUrl`); `ContextSnapshot` drops
    `projects`/`apiKeys`, `ContextAccount` drops `plan`.
  - CLI: `account`, `keys`, `project`, `subgraphs publish/unpublish` commands
    and the `--database-url` deploy flag.
  - MCP: `subgraphs_publish`/`subgraphs_unpublish` tools and BYO deploy params.
  - subgraphs: BYO data-plane (deploy to an external Postgres) removed;
    drizzle/prisma/kysely schema codegen stays.
  - shared: BYO helpers (`encryptDatabaseUrl`, `resolveSubgraphDb`, …) removed;
    streams row primitives now live at `@secondlayer/shared/streams-rows`
    (SDK re-exports unchanged).

### Patch Changes

- Updated dependencies
  - @secondlayer/sdk@7.0.0
  - @secondlayer/shared@8.0.0
  - @secondlayer/subgraphs@4.0.0
  - @secondlayer/bundler@0.5.1
  - @secondlayer/scaffold@1.5.3

## 4.5.3

### Patch Changes

- 7b85602: `sl status` and `sl doctor` read `/public/status` on the local instance. MCP no longer registers hosted account tools.

## 4.5.2

### Patch Changes

- be501f6: Default the SDK, CLI, and MCP to the local one-box API (`http://127.0.0.1:3800`). Override with `SL_API_URL`. Archive key fetches stay on the ops URL.
- Updated dependencies [be501f6]
- Updated dependencies [4297c87]
  - @secondlayer/sdk@6.54.0
  - @secondlayer/shared@7.11.0

## 4.5.1

### Patch Changes

- Updated dependencies [309f4dc]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [0d582a6]
- Updated dependencies [ed5d295]
  - @secondlayer/bundler@0.5.0
  - @secondlayer/shared@7.10.0

## 4.5.0

### Minor Changes

- `index_ft_transfers` accepts `assetIdentifier`. The filter exists on the API and the SDK and on the sibling `index_nft_transfers` tool, but was missing from the FT tool's input schema — so an agent asked for one token's transfers had to fall back to a full-feed scan, which bills per returned row.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@7.6.0

## 4.4.0

### Minor Changes

- 5066016: Reindex no longer takes a block range on the SDK client or the MCP tool.

  `subgraphs.reindex()` drops its `options` parameter, so the signature is now
  `reindex(name)` and no body is sent. The API rejects a ranged reindex with
  `400 REINDEX_RANGE_NOT_SUPPORTED`, so the old signature type-checked and then
  failed at runtime.

  The `subgraphs_reindex` MCP tool drops its `fromBlock` and `toBlock` parameters
  from its input schema — an agent that still passes either now gets a schema
  rejection — and its description no longer claims reindex runs "from a specific
  block range".

  Reindex is always whole-subgraph: dropped and rebuilt from the subgraph's start
  block to chain tip. Use `subgraphs.backfill(name, { fromBlock, toBlock })` or
  the `subgraphs_backfill` tool for ranged, additive work.

### Patch Changes

- Updated dependencies [5066016]
  - @secondlayer/sdk@6.52.0

## 4.3.2

### Patch Changes

- 29cf72c: `index.ftTransfers` accepts `assetIdentifier`, matching `nftTransfers` — and the Index API now accepts `asset_identifier` on every ft event read (`ft_transfer`, `ft_mint`, `ft_burn`). This closes a vocabulary drift the unified filter union exposed within a day of shipping: `on.ftTransfer({ assetIdentifier }).toIndexParams()` produced a query the server refused with a 400, because the union projects the field for all six token event types while the server's allowlist covered only the nft three. The column is NOT NULL for every ft row; the rejection was the bug.

  Server fixes riding along, found by dogfooding the quickstart: `pox5/events`, `sbtc/deposits`, and `transactions` computed pagination cursors or reorg spans from field-projected rows — omitting `event_index`/`tx_index` from `fields` caused a 500 or a corrupt `next_cursor`. All three now derive them from raw rows, per the rule the other resources already followed. Same class, worse symptom, on `/v1/subgraphs/<name>/<table>`: `_fields` without `_id` returned a full page with `next_cursor: null`, silently truncating the result set — `_id` now always drives the cursor server-side and is stripped from rows only when unrequested.

  MCP: the `subgraphs_query` tail guidance now says to include `_id` in `fields` when polling forward, since the next poll filter cannot be formed without it.

- Updated dependencies [29cf72c]
  - @secondlayer/sdk@6.46.0

## 4.3.1

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/sdk@6.41.0
  - @secondlayer/scaffold@1.5.1
  - @secondlayer/shared@7.3.1
  - @secondlayer/subgraphs@3.23.1

## 4.3.0

### Minor Changes

- 114ba4c: MCP: `codegen_index_schema` generates an ORM schema (kysely/prisma/drizzle/json-schema) for the Index tables without leaving the conversation — the same generator `sl codegen index` calls, so output is identical either way.

  `get_contract_abi` is renamed `contracts_get_abi`. The old name had no product prefix, so the generated capability listing filed it under a phantom "get" product. The previous name stays callable as a deprecated alias until the next major.

  SDK: `AGENTS.md` now ships in the published package — the five facts an agent can't infer from the types (keyless reads, opaque cursors, INCLUSIVE reorg rollback, rows and cursor in one transaction, `walk()` is not reorg-safe).

### Patch Changes

- Updated dependencies [114ba4c]
  - @secondlayer/sdk@6.40.2

## 4.2.5

### Patch Changes

- b7d0b5b: Scaffolded handlers now read fields that exist on the payload. `generateSubgraphCode` emitted `event.<argName>`, which does not exist on any payload — every generated column silently inserted `undefined`. Contract-call handlers now read positional `event.args[i]` (typed `event.input.*` lands with ABI-carrying sources); print handlers read `event.data.<camelName>`. The MCP `scaffold_from_contract` tool also no longer treats `abi.maps` (define-map storage) as print-event topics — sources pinned to map names matched zero events forever. Scaffold emit paths are now regression-gated by a test that type-checks the generated source with tsc.
- Updated dependencies [3abd001]
- Updated dependencies [a4a7699]
- Updated dependencies [b7d0b5b]
  - @secondlayer/sdk@6.36.0
  - @secondlayer/subgraphs@3.20.0
  - @secondlayer/scaffold@1.4.1

## 4.2.4

### Patch Changes

- 729cbf7: Security dependency bumps to clear HIGH-severity `bun audit` findings: `esbuild` (cli, arbitrary file read), `kysely` pin (JSON-path injection), `@modelcontextprotocol/sdk` (mcp, transitive fast-uri/path-to-regexp/qs/ip-address/@hono-node-server fixes). Root `overrides` added for `picomatch`, `fast-uri`, `path-to-regexp`, `ws`, `qs`, `@hono/node-server`, `ip-address`, `postcss`, `js-yaml` to pin fixed versions where no direct-dep bump reaches them. No source changes.
- Updated dependencies [729cbf7]
  - @secondlayer/shared@7.0.3
  - @secondlayer/subgraphs@3.19.9

## 4.2.3

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @secondlayer/sdk@6.29.1
  - @secondlayer/shared@7.0.0
  - @secondlayer/stacks@2.14.1
  - @secondlayer/subgraphs@3.19.7

## 4.2.2

### Patch Changes

- Updated dependencies
  - @secondlayer/bundler@0.4.0

## 4.2.1

### Patch Changes

- 3ea6e8a: Route subgraph + subscription tool responses through the shared jsonResponse/textResponse helpers instead of hand-rolling the content envelope; output unchanged.

## 4.2.0

### Minor Changes

- Add `txContext` to the `index_events` tool — joins the submitting transaction into each event (`tx_sender`, `tx_type`, `tx_status`, `tx_contract_id`, `tx_function_name`).

### Patch Changes

- Updated dependencies
  - @secondlayer/sdk@6.26.0

## 4.1.1

### Patch Changes

- f9c1f2a: README positioning: indexing-first mental model, correct public dumps auth, unified product naming
- Updated dependencies [258b05e]
- Updated dependencies [f9c1f2a]
  - @secondlayer/sdk@6.23.0

## 4.1.0

### Minor Changes

- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

### Patch Changes

- Updated dependencies [ab8360d]
- Updated dependencies [05b1b12]
  - @secondlayer/subgraphs@3.14.0
  - @secondlayer/shared@6.32.0
  - @secondlayer/sdk@6.22.0
  - @secondlayer/scaffold@1.3.0

## 4.0.1

### Patch Changes

- 5333c43: Remove L1/L2/L3 layer terminology from user-facing descriptions and READMEs (Stacks is itself a Bitcoin L2 — the terms were confusing); describe surfaces as raw (Streams), decoded (Index), and your schema (Subgraphs). Also drop the stale "Foundation Dataset" template wording and refresh the api README Index endpoint list.
- Updated dependencies [5333c43]
- Updated dependencies [db40071]
- Updated dependencies [8ac70d7]
- Updated dependencies [aef3e54]
- Updated dependencies [9ee7879]
  - @secondlayer/sdk@6.21.2
  - @secondlayer/shared@6.31.0
  - @secondlayer/subgraphs@3.12.0

## 4.0.0

### Major Changes

- 9063c6d: Prune the MCP tool surface to the golden path (32 tools). The MCP server is a distribution channel for agents, not a parity mirror — periphery surfaces stay available via REST `/v1` + OpenAPI.

  Removed tool groups:

  - Streams live reads: `streams_tip`, `streams_events`, `streams_consume`, `streams_event_by_txid`, `streams_block_events`, `streams_reorgs`, `streams_canonical`, `streams_usage` (only `streams_dumps` remains); the `secondlayer://streams-filters` resource went with them
  - Index periphery: `index_canonical`, `index_block`, `index_transaction`, `index_transaction_proof`, `index_stacking`, `index_mempool`, `index_mempool_tx`, `index_usage`, `index_codegen`
  - Subgraphs periphery: `subgraphs_spec`, `subgraphs_aggregate`, `subgraphs_operation`, `subgraphs_read_source`, `subgraphs_codegen`
  - Subscriptions periphery: `subscriptions_pause`, `subscriptions_resume`, `subscriptions_rotate_secret`, `subscriptions_dead`, `subscriptions_requeue_dead`, `subscriptions_recent_deliveries`
  - Account periphery: `account_update`, `account_billing`, `account_usage`, `account_get_caps`, `account_set_caps`, `account_list_keys`, `account_revoke_key`
  - Projects: all `project_*` tools
  - Contracts/scaffold periphery: `generate_contract_interface`, `scaffold_from_trait`, `scaffold_from_abi`

  Kept: Index reads (`index_events`/`index_ft_transfers`/`index_nft_transfers`/`index_contract_calls`/`index_blocks`/`index_transactions`/`index_discover`/`batch_query`), the subgraphs lifecycle (list/get/deploy/publish/unpublish/delete/query/backfill/reindex/stop/gaps), subscriptions (create/list/get/update/delete/test/replay), `streams_dumps`, `contracts_find`/`get_contract_abi`/`scaffold_from_contract`, and `account_whoami`/`account_create_key`. Capabilities in `secondlayer://context` remain generated from the live tool registry; a drift test now locks the exact golden-path tool set. x402 auto-pay wiring is unchanged.

### Patch Changes

- Updated dependencies [2132e2e]
- Updated dependencies [7a9a0d2]
  - @secondlayer/sdk@6.21.1
  - @secondlayer/stacks@2.5.1

## 3.10.0

### Minor Changes

- 408e8b7: batch_query tool — up to 10 public /v1 reads in one round trip
- 9716a66: x402 auto-pay: set X402_PRIVATE_KEY and paid 402 challenges on Index/Streams settle automatically (sponsored transfers, receipts logged); capabilities advertise the pay-per-call rail

### Patch Changes

- Updated dependencies [6fcd653]
- Updated dependencies [6fcd653]
- Updated dependencies [0449af7]
- Updated dependencies [408e8b7]
- Updated dependencies [70004c0]
- Updated dependencies [5dc8fb3]
- Updated dependencies [3def7d4]
- Updated dependencies [38dad1c]
- Updated dependencies [38dad1c]
  - @secondlayer/sdk@6.21.0
  - @secondlayer/shared@6.30.0
  - @secondlayer/subgraphs@3.11.0

## 3.9.0

### Minor Changes

- cf8c86d: Subgraph visibility + open /v1 read surface. New managed deploys default `public` — anon-readable at `/v1/subgraphs/:name/:table` with the standard cursor envelope (`{ rows, next_cursor, tip }`), wildcard CORS, and anon rate limits; BYO-database deploys default `private` (reads require the owning account's `sk-sl_` key; anon resolution 404s). Public names are a single global namespace claimed on publish (409 `PUBLIC_NAME_TAKEN` on collision). CLI: `sl subgraphs deploy --visibility`, `sl subgraphs publish|unpublish`. SDK: `subgraphs.publish()/unpublish()/rows()`. MCP: `visibility` on `subgraphs_deploy`, new `subgraphs_publish`/`subgraphs_unpublish` tools. Shared: `subgraphs.visibility` column (migration 0092), deploy schema field, `PUBLIC_NAME_TAKEN` error code.

### Patch Changes

- Updated dependencies [051bbc5]
- Updated dependencies [0640e37]
- Updated dependencies [f242b9c]
- Updated dependencies [49ce0e9]
- Updated dependencies [cf8c86d]
- Updated dependencies [8253e67]
- Updated dependencies [54611cd]
- Updated dependencies [6c6d2c9]
- Updated dependencies [2e52a78]
- Updated dependencies [fb7acf4]
- Updated dependencies [8f2de58]
- Updated dependencies [389976a]
- Updated dependencies [2e52a78]
  - @secondlayer/shared@6.29.0
  - @secondlayer/sdk@6.20.0
  - @secondlayer/stacks@2.5.0

## 3.8.0

### Minor Changes

- 8866c4e: Add `generate_contract_interface` — generate a typed TypeScript contract client (typed methods + map/var/constant readers) from a deployed contract's ABI (fetched from the registry). The interface generator and its shared Clarity codegen utils (clarity-conversion, type-mapping, generator-helpers) now live in `@secondlayer/scaffold` and are consumed by both the CLI (`sl generate`, via re-export shims — no behavior change) and the new MCP tool, single-sourcing the logic.
- 93cf539: Add a prod-safe single-contract ABI source. New `GET /v1/contracts/:contractId` (registry lookup by id, `?include=abi` for the blob, 404 when absent), SDK `contracts.get(contractId, { includeAbi })`, and a `get_contract_abi` MCP tool. The MCP `scaffold_from_contract` tool now sources ABIs from this registry instead of the OSS/dedicated-only `/api/node/...` proxy (which 404s in prod), so it works in platform/prod.
- 161d558: Add `index.transactions.getProof(txId)` (SDK) and the `index_transaction_proof` MCP tool — fetch a transaction's inclusion proof (raw tx + signed Nakamoto header + merkle path) to verify trustlessly with `verifyTransactionProof`. 404 → null. The proof endpoint now degrades gracefully when the signed-header source (stacks-node) is unreachable: a typed `ProofNodeUnavailableError` → HTTP 503 `PROOF_NODE_UNAVAILABLE` instead of an opaque 500. The api container reads `STACKS_NODE_RPC_URL` (added as a compose env hook, empty by default) — set it to a reachable Nakamoto node to enable proofs in platform/prod.
- ac68f8d: Add `scaffold_from_trait` — generate a deploy-ready subgraph that indexes every contract conforming to a SIP trait (sip-009 → nft_transfer source, sip-010/sip-013 → ft_transfer), no specific contract needed. The trait-scoped generator now lives in `@secondlayer/scaffold` as `generateTraitSubgraph`, single-sourced so the CLI `sl subgraphs scaffold --trait` and the MCP `scaffold_from_trait` tool emit identical output.

### Patch Changes

- Updated dependencies [8866c4e]
- Updated dependencies [93cf539]
- Updated dependencies [161d558]
- Updated dependencies [ac68f8d]
  - @secondlayer/scaffold@1.1.0
  - @secondlayer/sdk@6.19.0

## 3.7.0

### Minor Changes

- e9c270c: Index discovery + trait filtering for agents. Add `Index.discover()` (GET `/v1/index`) and an `index_discover` MCP tool exposing the live vocabulary — per-event-type columns, allowed/equality filters, and which types accept `trait` — wired into the context resource's discover-first hint. Add a `trait` filter (e.g. `sip-010`) to `index.events` / `index.contractCalls` SDK params and the `index_events` / `index_contract_calls` MCP tools, so `contracts_find → trait → one Index query` composes. (Trait runs through the `/events` and `/contract-calls` routes, which resolve it server-side; the `index_ft_transfers`/`index_nft_transfers` aliases don't take `trait` — use `index_events` with `event_type` for trait-scoped transfers.)
- 9436b6d: Streams discovery for agents. Thread a `dumpsBaseUrl` option through `SecondLayerOptions` → the streams client so `streams.dumps.*` works from the top-level SDK (MCP wires it from `SL_STREAMS_DUMPS_URL`). Add a `streams_dumps` MCP tool exposing the bulk parquet manifest (coverage, `latest_finalized_cursor`, per-file metadata + signed URLs) for cold backfill, and a `secondlayer://streams-filters` resource listing the firehose event types and the filter fields `streams_events`/`streams_consume` accept.
- 4037871: Subscriptions agent parity: expose `authConfig` (bearer receiver auth) on `subscriptions_create`/`subscriptions_update`, `name` (rename) on `subscriptions_update`, and `force` (idempotency suffix to re-run an already-replayed range) on `subscriptions_replay` + the SDK `replay()`. Add `CHAIN_TRIGGER_FIELDS` (derived from `ChainTriggerSchema`, never drifts) in shared and a `secondlayer://chain-triggers` MCP resource listing the filter fields each chain-trigger type accepts.
- fbdd5ae: Single-source the SIP trait vocabulary. Export `TRAIT_STANDARDS` from `@secondlayer/stacks/clarity` and derive `SipStandard` from it; the CLI `ScaffoldTrait` type and `--trait` validation now reference it instead of re-hardcoding `sip-009|sip-010|sip-013`. Add a `secondlayer://traits` MCP resource listing the standards so agents can discover the valid `contracts_find` / scaffold trait values. (The `scaffold_from_trait` tool + scaffold-generator consolidation are a separate follow-up.)

### Patch Changes

- bdc9e5a: Document two agent paths in tool descriptions: `subgraphs_query` now explains the `_id`-cursor tail pattern (`sort=_id`, then poll `{"_id.gt": last}`) as the request/response substitute for SSE streaming, and fetch-by-id via `{"_id": ...}`. `account_billing` notes that plan upgrade / Stripe portal / checkout are deliberately session-only human-payment flows (not agent tools) — use `account_set_caps` to bound spend.
- Updated dependencies [e9c270c]
- Updated dependencies [9436b6d]
- Updated dependencies [4037871]
  - @secondlayer/sdk@6.18.0
  - @secondlayer/shared@6.28.0

## 3.6.0

### Minor Changes

- cc16ebc: Add `Datasets.get(slug, params)` — a generic reader that resolves any slug against the live `/v1/datasets` catalog and returns a uniform `{ rows, next_cursor, tip }` envelope for cursor and bespoke datasets alike (single-record datasets like `bns/resolve` come back as 0-or-1 rows). Known cursor slugs keep a network-free fast path; the catalog is fetched once and cached. The MCP `datasets_query` tool now routes through `get()`, so every dataset returned by `datasets_list` — including `bns/resolve`, `bns/names`, `bns/namespaces`, `network-health/summary`, and any dataset added later — is queryable, in either family (`sbtc-events`) or path (`sbtc/events`) slug form. `query()` is unchanged (cursor-only).
- 5c39138: Add full project CRUD tools (`project_list`/`get`/`create`/`update`/`delete`/`team_list`), complete the API-key lifecycle (`account_list_keys`/`account_revoke_key` alongside the existing mint), and add `account_usage`/`account_get_caps`/`account_set_caps` so an agent can read its usage and bound its own spend (no Stripe — payment flows stay session-only). The `secondlayer://context` resource now lists the account's projects and API keys so agents see their own inventory before acting.
- 58586c1: Add subgraph lifecycle tools to the MCP server: `subgraphs_backfill` (non-destructive range fill, the only fill path for BYO subgraphs), `subgraphs_stop` (cancel an in-flight reindex/backfill), and `subgraphs_gaps` (list missing block ranges). Extend `subgraphs_deploy` with `databaseUrl` (BYO data plane) and `dryRun` (validate/preview without writing); a refused BYO breaking change now returns the drop+rebuild migration plan as an actionable result instead of an opaque error.

### Patch Changes

- Updated dependencies [cc16ebc]
- Updated dependencies [31ad555]
  - @secondlayer/sdk@6.17.0

## 3.5.0

### Minor Changes

- 9aa5348: Add `subgraphs_aggregate` tool — scalar aggregates (count/countDistinct/sum/min/max) over a subgraph table's filtered rows, mirroring the REST `/aggregate` endpoint and SDK `client.aggregate()`. Closes the gap where MCP agents could count filtered rows but not sum/min/max them. sum/min/max are numeric-only and returned as lossless strings.

## 3.4.0

### Minor Changes

- 54c0ae9: Add two agent-native tools. `subgraphs_codegen` generates a Prisma/Drizzle/Kysely ORM schema for a subgraph's tables (from inline `code` or a deployed `name`'s captured source), closing the author→deploy→typed-ORM loop without the CLI. `streams_consume` is a bounded, reorg-aware consume/resume primitive — walks up to maxPages from a cursor and returns the events, observed reorgs, and a resume cursor.
- 21de3e4: Add the `index_codegen` MCP tool — generate a typed Prisma/Kysely/Drizzle/JSON-Schema for the public Index domain tables so an agent can scaffold a typed BYO-database mirror without the CLI.
- 81329ae: Add the `subscriptions_test` MCP tool — send a logged test webhook to a subscription so an agent can verify delivery end-to-end.

### Patch Changes

- 77f437e: Single-source the `secondlayer://column-types` and `secondlayer://filters` resources from the subgraphs vocab so they can't drift behind the validator. Fixes drifted entries that made agents emit validator-rejected schemas: column types now report `NUMERIC`/`boolean`/`jsonb`/`timestamp` (was `bigint`/`bool`/`json`, `timestamp` missing); filter fields now match `SubgraphFilter` (e.g. `contract_call` → `contractId`/`functionName`/`caller`, `print_event` drops the unsupported `contains`, NFT filters drop the unsupported `tokenId`). Drift tests lock both to `TYPE_MAP` / `SubgraphFilterSchema`.
- Updated dependencies [3a7f8a2]
- Updated dependencies [14657ae]
- Updated dependencies [2626eb5]
- Updated dependencies [3a57c08]
- Updated dependencies [af82681]
- Updated dependencies [7ca9bf8]
- Updated dependencies [cb2f803]
- Updated dependencies [321e69c]
- Updated dependencies [abb689c]
- Updated dependencies [4b88e5c]
- Updated dependencies [1b41df2]
- Updated dependencies [6e6026d]
  - @secondlayer/shared@6.25.0
  - @secondlayer/sdk@6.14.0
  - @secondlayer/subgraphs@3.8.0

## 3.3.1

### Patch Changes

- 33bba4d: Document the API-key product/scope model in the package READMEs: an `account` key is the owner credential (reads Streams + Index, and is the only key that can mint), while `streams`/`index` keys are scoped reads that cannot mint. Adds the key-mint paths — `sl.apiKeys.create()`, `sl keys create`, and the `account_create_key` MCP tool.
- Updated dependencies [33bba4d]
  - @secondlayer/sdk@6.9.1

## 3.3.0

### Minor Changes

- a777de7: Add an agent orientation snapshot available to every surface, not just MCP. `SecondLayer.context()` (SDK) assembles, concurrently and degrading to `null` per field, the account, live Streams + Index tips, your subgraphs/subscriptions (with a per-status breakdown), and any in-flight reindex operations. The MCP `secondlayer://context` resource now builds on this — so it gains the tips, subscription health, and in-flight operations it lacked — and `sl context` (CLI) prints the same snapshot so non-MCP agents aren't context-starved.
- e0f9499: Agent-reachable, hardened API-key mint. A headless agent holding an account-level (owner) key can now self-provision a SCOPED `streams`/`index` read key via `POST /v1/api-keys` — no dashboard. The minted key is always scoped (never an account/superkey), inherits the account plan's tier, is per-IP rate limited, and is bounded by a per-account active-key ceiling. Surfaced as `sl.apiKeys.create()` (SDK), `sl keys create` (CLI), and the `account_create_key` MCP tool.

  Also closes a privilege-escalation hole on the existing `POST /api/keys`: it accepted any valid credential and did no product check, so a leaked scoped key could mint an account superkey. Minting is now owner-gated (a dashboard session or an `account`-product key), and non-session callers are confined to scoped keys with an inherited tier.

- a9be0a3: Let an agent read its own consumption and limits. `GET /v1/streams/usage` and `GET /v1/index/usage` return the account's events today + this month for that product plus its tier limits (Streams: rate limit + retention days; Index: rate limit), reusing the existing metering. Streams is key-mandatory; Index requires a Build+ key (anonymous → 401). Surfaced as `sl.streams.usage()` / `sl.index.usage()` (SDK) and the `streams_usage` / `index_usage` MCP tools, and listed in the `/v1/streams` and `/v1/index` discovery routes.
- 1f23b96: Bring the MCP tool surface to parity with the SDK for Index and Streams. Adds Index tools for the remaining families — `index_canonical`, `index_blocks`, `index_transactions`, `index_stacking`, `index_mempool`, plus get-by-id (`index_block`, `index_transaction`, `index_mempool_tx`) — and Streams tools `streams_event_by_txid`, `streams_block_events`, `streams_reorgs`, and `streams_canonical`. Also fixes `streams_events` block-range filtering, which declared `fromBlock`/`toBlock` while the API expects `fromHeight`/`toHeight`, so those filters were silently dropped.
- 22725d0: Expose subgraph operation status so agents can poll a reindex/backfill to completion instead of guessing. `reindex`/`backfill`/`stop` already return an `operationId`; now `GET /api/subgraphs/:name/operations/:id` returns that operation's live status (kind, status, processed blocks, a derived 0–1 progress, error, timestamps), and `GET /api/subgraphs/:name/operations` lists recent operations. Surfaced as `sl.subgraphs.getOperation(name, id)` / `sl.subgraphs.operations(name)` (SDK) and the `subgraphs_operation` MCP tool. Backed by the existing `subgraph_operations` table — no migration.

### Patch Changes

- 80433eb: Consolidate the decoded event-type vocabulary into a single `@secondlayer/shared` source (`DECODED_EVENT_TYPES`, `STREAMS_EVENT_TYPES`, and the now-exported `CHAIN_TRIGGER_TYPES`), replacing the duplicate literal copies in the SDK, indexer, and MCP tools. The MCP context resource now generates its `whatYouCanDo` capability list from the live tool registry, so it can no longer drift behind the actual tool surface.
- Updated dependencies [a777de7]
- Updated dependencies [80433eb]
- Updated dependencies [e0f9499]
- Updated dependencies [a9be0a3]
- Updated dependencies [22725d0]
  - @secondlayer/sdk@6.9.0
  - @secondlayer/shared@6.18.0

## 3.2.0

### Minor Changes

- bb96d3f: feat: `trigger.*` chain-subscription builders + MCP chain support

  Expose ergonomic chain-trigger builders for direct chain-level subscriptions from the SDK root, and let the MCP `subscriptions_create` tool create chain subscriptions.

  - SDK now exports `trigger` (`import { trigger } from "@secondlayer/sdk"`) with one builder per event type (`trigger.contractCall`, `trigger.ftTransfer`, …), plus the `ChainTrigger` / `SubscriptionKind` types. Use as `subscriptions.create({ triggers: [trigger.contractCall({ ... })] })`. Raw `triggers` objects still work. (Renamed from the previously-unreachable `on` export to avoid colliding with `@secondlayer/stacks`'s subgraph-source `on`.)
  - MCP `subscriptions_create` accepts a `triggers` array (chain subscription) as an alternative to `subgraphName`/`tableName` (subgraph subscription).

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.8.0

## 3.1.1

### Patch Changes

- 43325d9: Sync package READMEs with the newly added surfaces: SDK datasets/contracts root clients, MCP datasets/index/streams/contracts tools + `secondlayer://context` resource + account update/billing, and CLI `sl index` / `projects delete` / data-products read commands.
- Updated dependencies:
  - @secondlayer/sdk@6.2.1

## 3.1.0

### Minor Changes

- 48f0ab6: Add `account_update` (PATCH profile: display_name, bio, slug) and `account_billing` (plan + subscription status) tools so the MCP account surface matches the CLI's `account get/update/billing`.
- 86a7711: Add a live `secondlayer://context` resource so a connecting agent learns what exists (its subgraphs + freshness, subscriptions, account/plan), what it can do (the product surfaces and their key tools), and the per-product read-auth tiers. Every live call degrades gracefully when keyless, so the resource never throws.
- 0967b9a: Add read tools for the core data products so an MCP agent can reach them directly: `datasets_list`/`datasets_query` (Foundation Datasets), `index_ft_transfers`/`index_nft_transfers`/`index_events`/`index_contract_calls` (decoded Index layer, mirroring the SDK surface), `streams_tip`/`streams_events` (Streams firehose, with an API-key hint on keyless auth failures), and `contracts_find` (trait-based contract discovery).

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.2.0

## 3.0.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.0.0

## 3.0.0

### Major Changes

- 76caa66: Remove the `SL_SERVICE_KEY` and `SECONDLAYER_API_KEY` env-var aliases — the MCP server now reads only `SL_API_KEY`, matching the CLI and SDK. (The previous release accepted them as deprecated aliases with a warning.) Update any MCP config that still sets `SL_SERVICE_KEY` to use `SL_API_KEY`.

## 2.4.0

### Minor Changes

- b4c3fee: Standardize on `SL_API_KEY` for the MCP server's API credential, matching the CLI and SDK. `SL_SERVICE_KEY` and `SECONDLAYER_API_KEY` continue to work as deprecated aliases (logged once per process), so existing MCP configs keep functioning. README and config examples now lead with `SL_API_KEY`.

## 2.3.5

### Patch Changes

- 5766f99: Allow keyless reads. The MCP server no longer requires `SL_SERVICE_KEY` to start — read tools (`list`, `get`, `query`, `spec`) work without a key during open beta, and only writes/account tools need an `sk-sl_` key. Also fixes a stale error message that referenced the removed `sl instance info` command.

## 2.3.4

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.0.0

## 2.3.3

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/bundler@0.3.7
  - @secondlayer/scaffold@1.0.6
  - @secondlayer/sdk@4.0.2

## 2.3.2

### Patch Changes

- 71e80cd: chore(deps): bump @secondlayer/sdk to v4

  Pulls in the fix to `verifyWebhookSignature` (now validates the real Standard Webhooks delivery headers). Neither package calls `verifyWebhookSignature` directly, so no consumer-facing behavior changes here.

- Updated dependencies:
  - @secondlayer/sdk@4.0.0

## 2.3.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/bundler@0.3.4
  - @secondlayer/scaffold@1.0.3
  - @secondlayer/sdk@3.3.1

## 2.3.0

### Minor Changes

- f8645e8: Add generated subgraph API specs for OpenAPI, compact agent schemas, and Markdown docs across shared, SDK, CLI, and MCP surfaces.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@3.3.0

## 2.2.0

### Minor Changes

- Add CLI bearer-token subscription auth, deploy-time subgraph startBlock overrides, and MCP deploy startBlock support.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@3.2.0

## 2.1.1

### Patch Changes

- Align subscription create/update request typing with the current SDK contract.

## 2.1.0

### Minor Changes

- Add the agent-native subscription golden path: shared subscription schemas, schema-aware API and CLI validation, first-class `sl subscriptions` lifecycle commands, MCP lifecycle parity, and updated subscription docs.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@3.1.0

## 2.0.1

### Patch Changes

- README switched to `bunx` invocation; added agent golden-path section. Minor `tools/subgraphs.ts` nit.

- Updated dependencies []:
  - @secondlayer/scaffold@1.0.2
  - @secondlayer/sdk@3.0.1

## 2.0.0

### Major Changes

- [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Drop sentry tools (`manage_sentries`, `check_sentries`, `list_sentry_kinds`). MCP clients must restart after upgrade so the tool schema cache refreshes.

### Minor Changes

- GA — stable release.

  Subgraphs + subscriptions + stacks SDK + MCP + CLI scaffolder all land on `latest` dist-tag:

  - `@secondlayer/sdk@3.0.0` — `sl.subgraphs.*` + `sl.subscriptions.*` (CRUD, rotateSecret, replay, dead-letter requeue, recent deliveries)
  - `@secondlayer/shared@3.0.0` — tables + queries for subgraphs, subscriptions, outbox, deliveries; Standard Webhooks helper; OSS secrets bootstrap
  - `@secondlayer/subgraphs@1.0.0` — typed subgraph runtime + post-flush emitter with LISTEN, FOR UPDATE SKIP LOCKED, per-sub concurrency, circuit breaker, backoff, 6-format dispatcher, replay, retention, SSRF egress guard
  - `@secondlayer/stacks@1.0.0` — viem-style Stacks client; workflow-runner-era broadcast/tx/ui surfaces removed
  - `@secondlayer/mcp@2.0.0` — subgraph + subscription tools (including replay + recent_deliveries)
  - `@secondlayer/cli@3.2.0` — `sl create subscription --runtime <inngest|trigger|cloudflare|node>` scaffolder

  Perf baseline (200 blocks × 20 subs, local): `emitMs` p95 ≈ 52ms, `deliveryMs` p95 ≈ 6ms, 100% delivery rate. Failure modes tested: receiver-kill mid-batch, processor tx rollback, clock-skew replay-attack reject. SSRF guard on by default (opt-out via `SECONDLAYER_ALLOW_PRIVATE_EGRESS=true` for self-host + local dev).

  Previous workflow-era `@secondlayer/sdk@2.0.0` and earlier remain on npm but are not the default `latest` anymore.

- [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Replay + DLQ + MCP subscription tools.

  - `@secondlayer/subgraphs`: new `replaySubscription({ accountId, subscriptionId, fromBlock, toBlock })` re-enqueues historical rows as outbox entries marked `is_replay=TRUE`. Emitter claims batches 90/10 live vs replay so replays never starve live deliveries.
  - `@secondlayer/sdk`: `sl.subscriptions.replay(id, range)`, `recentDeliveries(id)`, `dead(id)`, `requeueDead(id, outboxId)`.
  - `@secondlayer/mcp`: 7 new subscription tools — `subscriptions_list|get|create|update|delete|replay|recent_deliveries`. Restart MCP clients after upgrade so the tool cache refreshes.
  - Dashboard subscription detail: replay dialog (block range prompt) + DLQ tab listing dead rows with one-click requeue.
  - API: `POST /api/subscriptions/:id/replay`, `GET .../dead`, `POST .../dead/:outboxId/requeue`.

### Patch Changes

- Updated dependencies [[`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6), [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8), [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64)]:
  - @secondlayer/sdk@3.0.0
  - @secondlayer/subgraphs@1.0.0
  - @secondlayer/scaffold@1.0.1
  - @secondlayer/bundler@0.3.1

## 2.0.0-beta.1

### Minor Changes

- Replay + DLQ + MCP subscription tools.

  - `@secondlayer/subgraphs`: new `replaySubscription({ accountId, subscriptionId, fromBlock, toBlock })` re-enqueues historical rows as outbox entries marked `is_replay=TRUE`. Emitter claims batches 90/10 live vs replay so replays never starve live deliveries.
  - `@secondlayer/sdk`: `sl.subscriptions.replay(id, range)`, `recentDeliveries(id)`, `dead(id)`, `requeueDead(id, outboxId)`.
  - `@secondlayer/mcp`: 7 new subscription tools — `subscriptions_list|get|create|update|delete|replay|recent_deliveries`. Restart MCP clients after upgrade so the tool cache refreshes.
  - Dashboard subscription detail: replay dialog (block range prompt) + DLQ tab listing dead rows with one-click requeue.
  - API: `POST /api/subscriptions/:id/replay`, `GET .../dead`, `POST .../dead/:outboxId/requeue`.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@1.0.0-beta.3
  - @secondlayer/sdk@3.0.0-beta.2

## 2.0.0-alpha.0

### Major Changes

- Drop sentry tools (`manage_sentries`, `check_sentries`, `list_sentry_kinds`). MCP clients must restart after upgrade so the tool schema cache refreshes.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@3.0.0-alpha.0
  - @secondlayer/subgraphs@1.0.0-alpha.0
  - @secondlayer/scaffold@1.0.1-alpha.0
  - @secondlayer/bundler@0.3.1-alpha.0

## 1.1.0

### Minor Changes

- [`437ffff`](https://github.com/ryanwaits/secondlayer/commit/437fffff1dda97ee9e226f5b7b165d68d341128f) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Accept `SL_SERVICE_KEY` as the canonical env var name. `SECONDLAYER_API_KEY` keeps working as a deprecated alias and logs a one-time warning per process so existing integrations don't break.
  - Register workflow tools on the MCP server (`workflows_list`, `workflows_get`, `workflows_trigger`, `workflows_pause`, `workflows_resume`, `workflows_runs`, and the deploy/scaffold/rollback variants). Previously defined but not wired into `createServer`.

## 1.0.2

### Patch Changes

- Updated dependencies [[`2024259`](https://github.com/ryanwaits/secondlayer/commit/2024259c0a474dcede50fa8d6fb4018877632435)]:
  - @secondlayer/sdk@2.0.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50), [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01)]:
  - @secondlayer/workflows@1.1.0
  - @secondlayer/bundler@0.3.0
  - @secondlayer/subgraphs@0.11.7

## 1.0.0

### Major Changes

- [#13](https://github.com/ryanwaits/secondlayer/pull/13) [`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Remove the streams product feature (real-time webhook deliveries) across the entire stack. Streams have been deprecated in favor of workflows + subgraphs.

  **Breaking changes:**

  - **SDK**: `client.streams.*` removed. `@secondlayer/sdk/streams` subpath export removed. `WorkflowSummary.triggerType` no longer accepts `"stream"`.
  - **CLI**: `sl streams *` commands removed (new, register, ls, get, set, logs, replay, rotate-secret, delete). `sl receiver`, `sl setup` commands removed. `sl status` / `sl doctor` no longer show stream/queue sections. `--wait` stop flags no longer drain a job queue.
  - **MCP**: `streams_*` tools removed. `workflows_scaffold` no longer accepts `type: "stream"` triggers. Stream filter MCP resource renamed to "event filter".
  - **API**: `/api/streams*` routes removed. `/api/logs/:id/stream` SSE endpoint removed. `/api/admin/stats` no longer returns `totalStreams`. `/api/accounts/usage` no longer returns `current.streams`. `/api/status` no longer returns queue/stream counts.
  - **Shared**: `StreamsTable`, `StreamMetricsTable`, `JobsTable`, `DeliveriesTable` dropped from `Database` interface. `@secondlayer/shared/queue` and `@secondlayer/shared/queue/recovery` subpaths removed. `@secondlayer/shared/db/queries/metrics` removed. `StreamNotFoundError` renamed to `NotFoundError`. `StreamsError` base class renamed to `SecondLayerError`. Dead subclasses `DeliveryError` and `FilterEvaluationError` removed. `StreamFilter` / `StreamFilterSchema` renamed to `EventFilter` / `EventFilterSchema`. `incrementDeliveries` removed (dead — no callers). `PlanLimits.streams` removed from `FREE_PLAN`.
  - **Worker**: stream processor, delivery dispatcher, signing, tracking, rate-limiter, and matcher all removed. Worker now runs only the scheduled storage-measurement job.
  - **Scaffold**: `generateStreamConfig` removed. Workflow trigger type no longer accepts `"stream"`.
  - **Workflows**: `StreamTrigger` type removed from `WorkflowTrigger` union.
  - **Workflow runner**: only `event` and `schedule` triggers are matched now.
  - **DB migration #32**: drops `streams`, `stream_metrics`, `jobs`, and `deliveries` tables. Renames PG NOTIFY channel from `streams:new_job` to `indexer:new_block`.

  **Bug fixes:**

  - CLI receiver was reading the wrong signature header (`x-streams-signature`) while the worker ships `X-Secondlayer-Signature`. The entire receiver is now removed.
  - Workflow scaffold paths (SDK + MCP + sessions) were emitting `type: "stream"` triggers that no longer typecheck against the workflows package.

### Minor Changes

- [`e15849e`](https://github.com/ryanwaits/secondlayer/commit/e15849e704b02818c5e91e09f17f95e489fb181c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - MCP parity for subgraph source capture.

  - New `subgraphs_read_source` tool wraps `GET /api/subgraphs/:name/source` so external MCP clients (Claude Desktop, Inspector) can fetch deployed TypeScript source. Mirrors the `read_subgraph` web chat tool and returns the same `{ readOnly, reason }` payload for subgraphs deployed before source capture landed.
  - `subgraphs_deploy` now threads `sourceCode` (the raw TypeScript passed in) into the deploy call so MCP-deployed subgraphs show up in the chat authoring loop's read/edit flow alongside web-deployed ones.

- [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - `POST /api/workflows` now maps `VersionConflictError` to HTTP 409 `{ error, code, currentVersion, expectedVersion }`, reads `x-sl-origin: cli|mcp|session` for telemetry, and logs every deploy. The response body now includes the resolved `version`.

  - Added `dryRun: true` mode on `POST /api/workflows` — validates the bundle via data-URI import, skips disk and DB writes, and returns `{ valid, validation, bundleSize }`.
  - Added `GET /api/workflows/:name/source` — returns `{ name, version, sourceCode, readOnly, updatedAt }`, with a `readOnly: true` degradation for workflows deployed before source capture.
  - SDK: `Workflows.deploy()` accepts `expectedVersion` and `dryRun` and throws a typed `VersionConflictError` on 409. `Workflows.getSource(name)` fetches the stored source. Every SDK request sends `x-sl-origin` (default `cli`, overridable via `new SecondLayer({ origin })`). `ApiError` now preserves the parsed response body.
  - MCP: new `workflows_deploy` tool (bundles via `@secondlayer/bundler`, sets `x-sl-origin: mcp`, surfaces bundler errors verbatim, supports `expectedVersion` + `dryRun`), `workflows_get_definition` (returns stored TypeScript source), and `workflows_delete`.

- [`fbc8c95`](https://github.com/ryanwaits/secondlayer/commit/fbc8c9555d2978b7178e33e322330806920de91a) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Read / edit / diff loop for workflows:

  - Web: new session tools `read_workflow` (fetches stored source + version via `/api/workflows/:name/source`, graceful read-only fallback) and `edit_workflow` (HIL with diff card). A new `DiffCard` component renders server-rendered unified diff hunks; a companion `POST /api/sessions/diff-workflow` route pre-computes hunks via the `diff` package and shiki. Confirming the edit reuses the Sprint 3 bundle + deploy path with `expectedVersion`, surfaces 409s as "Stale vX.Y.Z" on the card, and the session instructions now enforce read → edit → confirm with the in-flight-run caveat.
  - API: `POST /api/workflows` now deletes any lingering `workflow_schedules` row when a workflow edit moves the trigger off `schedule`, so the cron worker stops firing the old schedule.
  - MCP: new `workflows_propose_edit` tool — fetches the deployed source, bundles the proposed source for validation only (no deploy), and returns `{ currentVersion, currentSource, proposedSource, diffText, bundleValid, validation, bundleSize }` so external agents can present a diff without committing.

- [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Introduce `@secondlayer/scaffold`: single home for browser-safe code generation. Hosts the existing `generateSubgraphCode` (moved out of MCP, deduped from `apps/web`) plus a new `generateWorkflowCode` that emits compilable `defineWorkflow()` source from a typed intent (event/stream/schedule/manual trigger, ordered steps, optional delivery target).

  - `@secondlayer/workflows/templates`: six seed templates (`whale-alert`, `mint-watcher`, `price-circuit-breaker`, `daily-digest`, `failed-tx-alert`, `health-cron`), each a compilable source string with `id`, `name`, `description`, `category`, `trigger`, and `prompt`. Helpers `getTemplateById` and `getTemplatesByCategory` mirror the subgraph templates API.
  - MCP: new `workflows_scaffold` (typed codegen), `workflows_template_list`, and `workflows_template_get` tools. The `secondlayer://templates` resource now returns both subgraph and workflow templates tagged with a `kind` discriminator.

- [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Ship-ready workflow polish: versioning, rollback, bulk ops, and idempotent deploys.

  - **Versioned handler bundles.** `POST /api/workflows` now writes `data/workflows/{name}-{version}.js` (exported `bumpPatch` from `@secondlayer/shared`). The runner already reads `handler_path` from the row so in-flight runs finish on their original bundle while new runs pick up the latest. The route opportunistically prunes on-disk bundles to the most recent 3 versions after every deploy.
  - **Rollback.** New `POST /api/workflows/:name/rollback` route picks a prior on-disk bundle (or the specified `toVersion`), re-publishes it as a new patch version for audit, and refreshes `handler_path`. SDK `workflows.rollback()`, MCP `workflows_rollback`, and a web `rollback_workflow` HIL session tool (re-using the existing action card) are all wired up.
  - **Bulk pause + cancel run.** `POST /api/workflows/pause-all` pauses every active workflow in the account (and disables their `workflow_schedules` rows). `POST /api/workflows/runs/:runId/cancel` marks a running / pending run as cancelled and removes any queue entry. Exposed via `workflows.pauseAll()` / `workflows.cancelRun()` and new `workflows_pause_all` / `workflows_cancel_run` MCP tools.
  - **Idempotent deploy.** `DeployWorkflowRequestSchema` gained a `clientRequestId` field. The API keeps a 30-second in-memory cache keyed by `(apiKeyId, clientRequestId)` and replays the previous response on a repeat POST. The chat deploy card sends `deploy-${toolCallId}`, and the edit card sends `edit-${expectedVersion}-${name}` so double-clicks and accidental re-confirms don't double-deploy.
  - **Workflow detail → chat.** The `/workflows/[name]` page now has an **Open in chat** CTA that navigates to a fresh session pre-seeded with `Read the workflow "{name}" and show me its source so I can edit it.`

- [`db333b1`](https://github.com/ryanwaits/secondlayer/commit/db333b1ea707516462f034ef13d37e5ff5fa01de) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Live-tail workflow runs over SSE:

  - API: new `GET /api/workflows/:name/runs/:runId/stream` Hono `streamSSE` route. Emits an initial snapshot of `workflow_steps`, polls every 500ms for status diffs, pushes `step`, `heartbeat`, `done`, and `timeout` events, and caps at 30 minutes (matches `logs.ts`).
  - SDK: typed `workflows.streamRun(name, runId, onEvent, signal)` plus shared `WorkflowStepEvent` / `WorkflowTailEvent` types. Uses the native `fetch` streaming response so callers can carry `x-sl-origin` headers alongside Bearer auth.
  - MCP: new `workflows_tail_run` tool that wraps `streamRun` and returns a compacted log of up to `limit` events or until the run completes / `timeoutMs` elapses — MCP is not streaming-first, so this is a bounded collect-and-return.
  - Web: new `tail_workflow_run` session tool that emits `{ name, runId }` and a client-side `StepFlowLive` component that opens an SSE proxy route (`/api/sessions/tail-workflow-run/[name]/[runId]`) and animates the `StepFlow` timeline as events arrive. The deploy-success card's **Tail live runs** CTA is now wired — it triggers a run if the user hasn't already, then mounts the live timeline in-card.

### Patch Changes

- [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Introduce `@secondlayer/bundler`: shared esbuild + validate helpers (`bundleSubgraphCode`, `bundleWorkflowCode`) with typed `BundleSizeError` and per-kind caps (subgraphs 4 MB, workflows 1 MB). MCP and CLI now consume it instead of inlining esbuild.
  - Persist workflow TypeScript source alongside the compiled handler (`workflow_definitions.source_code`, migration `0030`). `upsertWorkflowDefinition` bumps the patch version on every update and throws `VersionConflictError` when `expectedVersion` does not match the stored row.
  - Extend `DeployWorkflowRequestSchema` and the SDK/CLI deploy path with `sourceCode` + `expectedVersion`, so `sl workflows deploy` populates the new column and surfaces conflict detection.
- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7), [`d332f9c`](https://github.com/ryanwaits/secondlayer/commit/d332f9cb75638ff828ead721ce0e229100fd0e77), [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689), [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883), [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f), [`db333b1`](https://github.com/ryanwaits/secondlayer/commit/db333b1ea707516462f034ef13d37e5ff5fa01de)]:
  - @secondlayer/sdk@1.0.0
  - @secondlayer/scaffold@1.0.0
  - @secondlayer/workflows@1.0.0
  - @secondlayer/subgraphs@0.11.6
  - @secondlayer/bundler@0.2.0

## 0.4.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.11.0
  - @secondlayer/sdk@0.10.2
  - @secondlayer/workflows@0.0.3

## 0.4.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.10.0
  - @secondlayer/sdk@0.10.1
  - @secondlayer/workflows@0.0.2

## 0.4.0

### Minor Changes

- feat: add workflows support across packages

  - @secondlayer/sdk: add workflows client
  - @secondlayer/cli: add `sl workflows` commands
  - @secondlayer/mcp: add workflow tools for AI agents
  - @secondlayer/indexer: add tx repair script for missing function_args and raw_result

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.10.0

## 0.3.5

### Patch Changes

- 885662d: feat(subgraphs): named-object sources with SubgraphFilter discriminated union

  Breaking: sources changed from `SubgraphSource[]` to `Record<string, SubgraphFilter>`. Handler keys are now source names, not derived sourceKey strings. Event data auto-unwrapped via cvToValue. New context methods: patch, patchOrInsert, formatUnits, aggregates.

- Updated dependencies [885662d]
  - @secondlayer/subgraphs@0.9.0
  - @secondlayer/sdk@0.9.1

## 0.3.4

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.8.0
  - @secondlayer/sdk@0.9.0

## 0.3.3

### Patch Changes

- Updated dependencies [[`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757)]:
  - @secondlayer/subgraphs@0.7.0
  - @secondlayer/sdk@0.8.0

## 0.3.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.7.0
  - @secondlayer/subgraphs@0.6.0

## 0.3.1

### Patch Changes

- Migrate all zod imports from v3 compat layer to zod/v4 and fix type errors.

- Updated dependencies []:
  - @secondlayer/subgraphs@0.5.5

## 0.3.0

### Minor Changes

- Add structured error handling, 3 new tools (replay, rotate_secret, whoami), enhanced subgraphs_query, and 3 MCP resources.

## 0.2.1

### Patch Changes

- Fix npx resolution, version mismatch, and include README in published package.

## 0.2.0

### Minor Changes

- Initial release. 19 MCP tools: streams CRUD, subgraph deploy/query, scaffold, templates. Stdio and HTTP transports.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.5.4
