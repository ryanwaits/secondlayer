# @secondlayer/subgraphs

## 9.0.1

### Patch Changes

- 1761f45: Retry HTTP 429 in `IndexHttpClient`, deduplicate `walkTargets()` per `(eventType, contractId)`, use `order=desc` for recent `contract_call` tests, eliminate root `@secondlayer/subgraphs` DB-import side effects under `bun test`, and update the blank subgraph starter comment to `ctx.upsert()`.
- Updated dependencies [1761f45]
  - @secondlayer/shared@23.7.4

## 9.0.0

### Major Changes

- 0de32e7: Unify keyed writes into `ctx.upsert` with composable field ops (`add`, `min`, `max`, `once`) and omitted-column preservation on conflict, add `ctx.block` UTC calendar fields (`utcDate`, `utcHour`, `dayTimestamp`), column-level `unique: true` shorthand, and allowlisted `generated` SQL columns compiled to Postgres `GENERATED ALWAYS AS (...) STORED`, and remove `ctx.increment` from the public `TypedSubgraphContext` surface and `defineSchema` in favor of `as const satisfies SubgraphSchema` and `InferContext<typeof def>`.

## 8.8.3

### Patch Changes

- f1d8990: Resolve same-file hoisted `schema` and `sources` bindings (including `as const`, `satisfies`, and `defineSchema`) in the AST extractor and bundler stub, enable declaration splitting so `TypedSubgraphContext` and `WriteRow` share one type identity across `@secondlayer/subgraphs` and `@secondlayer/subgraphs/testing`, and decouple `@secondlayer/subgraphs/testing` from `@secondlayer/shared/db` so in-memory tests emit no `DATABASE_URL unset` warnings on import.
- d1fee20: Emit nested `{ tuple: { ... } }` print schemas in `subgraphs create` / `add --from-contract`, fall back to contract ABI sources (SIP-010, SIP-009, or public `contract_call` functions) in `subgraphs add` when a contract has no print events, omit nested `package.json` generation in `subgraphs scaffold` inside existing projects, support `order` (`asc` | `desc`) on `index.contractCalls.list`, clarify `ctx.upsert` `uniqueKeys` JSDoc, and replace the ES private `#code` field on `BaseError` so emitted `.d.ts` files compile without `skipLibCheck`.
- 7c0e15b: Match production runtime behavior in the local subgraph test runner: decode `print_event` uint/int fields as `bigint`, decode `contract_call` `event.input` from ABI, dispatch multi-source events in chronological `(block_height, tx_index, event_index)` order with block commits, fail closed on any handler error, deduplicate and paginate `--recent` print fetches, and expose top-level event IN keys and `increment`/`upsert`/`update` OUT traces.
- Updated dependencies [9e5a74e]
- Updated dependencies [d1fee20]
  - @secondlayer/shared@23.7.3
  - @secondlayer/stacks@7.4.3

## 8.8.2

### Patch Changes

- 5d2dc62: Batch `ctx.increment` and webhook outbox writes and avoid per-block full-table `COUNT(*)` scans in the shared runner.
- Updated dependencies [d49d2be]
- Updated dependencies [018e965]
- Updated dependencies [d6d8210]
  - @secondlayer/shared@23.7.2

## 8.8.1

### Patch Changes

- 5400e26: Fence shared-runner operation leases via `renewOperationLease`, handle heartbeat errors without crashing, and avoid marking billing-paused or aborted operations as completed.
- Updated dependencies [cad0c99]
  - @secondlayer/shared@23.7.0

## 8.8.0

### Minor Changes

- 4442649: Export `WriteOp` and `SubgraphContext.enqueueOps`/`flushWriteOps`, add the lossless sandbox IPC codec (`sandbox-protocol`), an isolated deterministic `node:vm` handler worker (`sandbox-worker`), and the trusted multi-tenant `shared-runner` with storage/row cap enforcement, reorg journal rewind, and per-account `rows.delivered` metering.

### Patch Changes

- Updated dependencies [12d3cd6]
  - @secondlayer/shared@23.6.0

## 8.7.1

### Patch Changes

- e045ee8: Matches a webhook skips while its pending outbox is at the cap are recorded as a block-range gap and delivered once the queue drains, instead of being dropped.
- Updated dependencies [e045ee8]
  - @secondlayer/shared@23.5.4

## 8.7.0

### Minor Changes

- 21cc0ca: Single-contract call, map and variable sources are typed in the editor without an `abi` or casts. `subgraphs test` and `subgraphs dev` write the fetched ABIs to `secondlayer-abis.d.ts` beside the subgraph file, and `@secondlayer/subgraphs` reads them through the new `ContractAbis` interface.

### Patch Changes

- 7e085b6: Bound webhook emitter in-memory queue depth with backpressure refill and filter active webhooks in the outbox claim query.
- d1105cd: Close IPv6 special-use SSRF ranges (`64:ff9b::`, `64:ff9b:1::/48`, `::/96`, `100::/64`, private `2002::/16`) and expose synchronous write-time webhook URL egress validation.
- 43be90d: Cap each webhook's pending outbox rows (`WEBHOOK_MAX_PENDING_OUTBOX`, default 50000) across live evaluators and replays, backed by a partial index on pending rows per webhook.
- Updated dependencies [6bb07e1]
- Updated dependencies [c716b64]
- Updated dependencies [dec125e]
- Updated dependencies [d7a36b8]
- Updated dependencies [a029999]
- Updated dependencies [43be90d]
  - @secondlayer/shared@23.5.2
  - @secondlayer/stacks@7.4.0
  - @secondlayer/verify@0.6.9

## 8.6.0

### Minor Changes

- 46289fa: `sl codegen prints` types `where: { action }` sources as runtime sees them: `topic: 'print'` with the `action` literal first in `data`, one group per source. Exports `topicsForPrintSource`, `isActionGroup`, `ACTION_PRINT_TOPIC` and `PrintSourceSelector`.

### Patch Changes

- Updated dependencies [f4a3ff2]
  - @secondlayer/shared@23.4.0

## 8.5.0

### Minor Changes

- 6c4a228: Print schemas group prints by `action` when the tuple has no `topic`, and each entry carries `discriminant: "topic" | "action"`. `subgraphs create --from-contract` writes typed `where: { action }` sources for those contracts instead of a catch-all table.

### Patch Changes

- Updated dependencies [79e6936]
  - @secondlayer/shared@23.3.0

## 8.4.1

### Patch Changes

- bec5279: `subgraphs test` fills `ctx.tx` from the row's submitting transaction (`tx_sender`, `tx_status`, ...) instead of a placeholder sender, and fails when a row has no tx context.

## 8.4.0

### Minor Changes

- 1fe93fb: On a shared webhook stack (`SHARED_WEBHOOK_STACK=true`) the emitter meters each delivery to the webhook's own account and applies per-account limits from the host: an account out of credits or at its spend cap is held, and every other account gets at most its tier's deliveries in flight and per second. `recordDelivery` takes the account id.

### Patch Changes

- Updated dependencies [b908b4a]
- Updated dependencies [142e82c]
- Updated dependencies [e8bd9bf]
  - @secondlayer/shared@23.0.0

## 8.3.0

### Minor Changes

- 1155626: `@secondlayer/bundler` and `@secondlayer/scaffold` now ship inside `@secondlayer/subgraphs` as the `./bundler` and `./scaffold` subpaths, with the same exports. The standalone packages are no longer published. `secondlayer subgraphs scaffold --functions` now uses the shared scaffold, so registry-shaped ABIs are normalized before they are emitted.
- 29a7a3d: `POST /v1/webhooks/simulate` runs chain triggers over up to 1,000 past blocks with the live matcher and returns the `chain.<type>.apply` envelopes they would have produced, without creating a webhook or sending anything. `sl.webhooks.simulate()` and `secondlayer webhooks simulate --trigger <json> [--from <h> --to <h> | --recent <n>] [--limit <n>] [--json]` call it. `@secondlayer/subgraphs/runtime/simulate` exports the matcher run, and `@secondlayer/shared/schemas/webhooks` exports the request schema and result types.

### Patch Changes

- Updated dependencies [c309cbf]
- Updated dependencies [962f4a3]
- Updated dependencies [e1652ee]
- Updated dependencies [29a7a3d]
  - @secondlayer/shared@22.1.0

## 8.2.1

### Patch Changes

- 3637efd: Removed the `./insights`, `./insights/thresholds` and `./schemas/insights` exports from `@secondlayer/shared`. The webhook doctor thresholds now live at `@secondlayer/shared/webhooks/thresholds`. The subgraphs runtime no longer runs the insights loop.
- Updated dependencies [3637efd]
  - @secondlayer/shared@22.0.0

## 8.2.0

### Minor Changes

- ec33088: Test runs report handler exceptions as HANDLER_ERROR instead of EMPTY_MAPPING, decode state writes and nested calls like the runtime, and follow each row's block. `@secondlayer/subgraphs/testing` exports `fetchSubgraphTestEvents` to read the Index rows a test needs.

### Patch Changes

- c4ef41d: Ships `AGENTS.md` with the package.
- Updated dependencies [3cd24df]
- Updated dependencies [c4ef41d]
  - @secondlayer/shared@21.0.4
  - @secondlayer/verify@0.6.8

## 8.1.25

### Patch Changes

- 4116846: Chain webhook reorg rollbacks match on the header block hash, and `StreamsReorgRow` gains `old_block_hash`. Subgraph reorgs restore each row once from its earliest pre-image, rewind a reindexing cursor with the revert, and `ctx.upsert` without a matching `uniqueKeys` throws. The sBTC evaluator bounds on `decode.sbtc.v1`, every settlement trigger on a webhook is evaluated, generated index and constraint names stay within 63 bytes, and local `registerSubgraph` is atomic.
- Updated dependencies [e00d6fb]
- Updated dependencies [0d98700]
- Updated dependencies [4116846]
- Updated dependencies [c58c7b7]
- Updated dependencies [0087bec]
- Updated dependencies [1e6c0f7]
  - @secondlayer/shared@21.0.2
  - @secondlayer/stacks@7.2.3
  - @secondlayer/verify@0.6.7

## 8.1.24

### Patch Changes

- e23f676: Print-violation samples, `sl subgraphs test` output and MCP resources serialize bigints through shared `toJsonSafe`.

## 8.1.23

### Patch Changes

- c8a2eae: Point the README's docs link at the consolidated Subgraphs page.
- Updated dependencies [c8a2eae]
- Updated dependencies [7c197dc]
  - @secondlayer/shared@21.0.1

## 8.1.22

### Patch Changes

- 61f2a1b: Read `state_writes` values from the bytea column; `value_hex` output is unchanged.
- 4d936ab: `vm_events` rows are keyed to their transaction by `(block_height, tx_index)`. `VmEventsTable` drops `tx_id` and `created_at` and gains `tx_index`; public Index and Streams rows still return `tx_id` and `tx_index`.
- Updated dependencies
- Updated dependencies [61f2a1b]
- Updated dependencies [4d936ab]
  - @secondlayer/shared@21.0.0

## 8.1.21

### Patch Changes

- Remove unused internal `decodeFunctionArgs` export from subgraph runtime Clarity helpers.
- Updated dependencies [489bc9e]
- Updated dependencies [b8f416c]
- Updated dependencies [2d0d724]
- Updated dependencies [3861f9b]
  - @secondlayer/shared@20.0.0
  - @secondlayer/stacks@7.2.2

## 8.1.20

### Patch Changes

- 809b20e: Runes webhooks advance past `btc:`-tagged Streams cursors, and Bitcoin reorgs rewind them.
- Updated dependencies [a123f99]
- Updated dependencies [123c278]
- Updated dependencies [2a39600]
  - @secondlayer/shared@19.5.0
  - @secondlayer/verify@0.6.6

## 8.1.19

### Patch Changes

- bb1a0c1: Webhook deliveries page with `next_cursor` and filter by `txId`, `fromHeight` and `toHeight`; each attempt keeps its tx, block and event index for 30 days.
- Updated dependencies [bb1a0c1]
  - @secondlayer/shared@19.4.0

## 8.1.18

### Patch Changes

- 9ae7e20: Webhook settlement writes go through `casTransition`.
- Updated dependencies [9ae7e20]
  - @secondlayer/shared@19.3.0

## 8.1.17

### Patch Changes

- ec129fd: Webhook delivery drops auth headers on cross-origin redirects, refuses https to http redirects, and reads at most 8 KiB of a response. A second reorg at the same height now emits its own rollback. Subgraph reorg cleanup of factory addresses and violations runs in the rewind transaction. Paused-webhook outbox release only touches rows this emitter still holds.
- Updated dependencies [ec129fd]
  - @secondlayer/shared@19.2.0

## 8.1.16

### Patch Changes

- Handlers for token, NFT, STX and print events no longer pay to decode the transaction's call arguments and result, and print values are decoded once instead of twice. Payloads are unchanged; building one is up to ~80x faster on events from contract calls.
- Updated dependencies
  - @secondlayer/shared@19.0.1

## 8.1.15

### Patch Changes

- Updated dependencies [2cd6b34]
- Updated dependencies [22c0320]
- Updated dependencies [e7cde08]
  - @secondlayer/stacks@7.2.0
  - @secondlayer/shared@19.0.0

## 8.1.14

### Patch Changes

- 0c67afe: Catch-up reads trait and factory membership once per batch instead of once per block.
- Updated dependencies [469eded]
  - @secondlayer/shared@18.0.2

## 8.1.13

### Patch Changes

- bb01421: Handler error groups for a deleted subgraph no longer stop the other subgraphs' groups from being saved in the same flush.

## 8.1.12

### Patch Changes

- e68a8e5: Drop the `sbtc_token_events` table and its `decode.sbtc_token.v1` decoder. Shared drops the `sbtc_token_events` table type and the `SbtcTokenEventType` export (the migration drops the table), and `codegen index` no longer emits `sbtc_token_events`. sBTC token transfers, mints and burns are read from `/v1/index/ft-transfers?asset_identifier=SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token`, or Streams filtered by that `contract_id`.
- Updated dependencies [edd8a2d]
- Updated dependencies [4d2c815]
- Updated dependencies [e68a8e5]
- Updated dependencies [850de0b]
- Updated dependencies [7cec65b]
  - @secondlayer/shared@18.0.0

## 8.1.11

### Patch Changes

- b2d462f: Bitcoin txids match in any form. The `sbtc_deposit` `bitcoinTxid` and withdrawal `sweepTxid` trigger fields accept bare explorer hex or `0x`-prefixed hex in any case and normalize to the stored `0x` + lowercase form; a value that isn't a 32-byte hex txid is rejected instead of silently never matching. Triggers saved before this still match. New `normalizeBtcTxid` helper. Docs no longer promise `*` wildcards on sBTC and Runes fields, which always matched exactly.
- 595597c: Streams events have one payload shape at every height. `print` and nft payloads always carry `raw_value` (`0x` hex; legacy `value` is deprecated and kept only where stored), `stx_transfer.memo` is always `0x` hex or `null` (Index too), and `stx_lock` carries `contract_identifier`, its PoX contract. New `normalizeMemoHex`, `clarityHexOf`, `mainnetPoxContractAt` and `isPoxContractId` helpers. Subgraph `stx_transfer` handlers get `memo` as `0x` hex or `""`.
- Updated dependencies [100e46d]
- Updated dependencies [b2d462f]
- Updated dependencies [3130a28]
- Updated dependencies [4147591]
- Updated dependencies [595597c]
  - @secondlayer/shared@17.1.0

## 8.1.10

### Patch Changes

- ae54b39: Remove the dedicated PoX-4 decoder and `/v1/index/stacking`. The SDK drops `index.stacking` and its `IndexStackingAction`/`Stacking*` types, the CLI drops `secondlayer index stacking`, and shared drops `isPox4DecoderEnabled`, the `POX4_DECODER_ENABLED` flag and the `pox4_calls` table types (migration 0206 drops the table). pox-4 is retired; read its history from `/v1/index/contract-calls?contract_id=SP000000000000000000002Q6VF78.pox-4` or Streams filtered by that `contract_id`.
- e30852f: sBTC withdrawal webhooks filtered by `requestId` now fire: the id was compared as a string. Delivered `request_id` and `block_height` are numbers, as typed.
- Updated dependencies [ae54b39]
  - @secondlayer/shared@17.0.0

## 8.1.9

### Patch Changes

- fb999c2: sBTC deposits carry `recipient`, `fee` and `max_fee`. `recipient` is the Stacks principal the deposit minted sBTC to; before, the deposit's `sender` was always null. Breaking: the `sbtc_deposit` trigger and `on.sbtcDeposit` filter on `recipient` (was `sender`) and drop `requestId`; the deposit webhook payload drops `request_id`; `IndexSbtcDeposit` replaces `sender` and `recipient_btc_*` with `recipient`, `fee` and `max_fee`, and `sbtc.deposits.list` filters on `recipient`.
- Updated dependencies [fb999c2]
  - @secondlayer/shared@16.0.0
  - @secondlayer/stacks@7.0.0
  - @secondlayer/verify@0.6.4

## 8.1.8

### Patch Changes

- 500eb1e: Subgraphs reading Postgres directly now give events the same `event_index` and id as the Index API, including history below block 7,440,500 where raw numbering restarts in each transaction. Self-hosters: event ids change only for events below about block 7.44M, and only when a range is reprocessed. A reindex rebuilds the schema, so nothing duplicates.

## 8.1.7

### Patch Changes

- 892c7dd: A subgraph you delete and redeploy can no longer be halted or flipped by work that belonged to the old one. Status changes now follow the subgraph id, and `transitionSubgraph` takes the id instead of the name.
- Updated dependencies [892c7dd]
  - @secondlayer/shared@15.6.0

## 8.1.6

### Patch Changes

- 7b7d151: A subgraph deleted and deployed again under the same name now starts clean. Progress, counters, billing pauses, gaps, violations, error groups and processing stats follow the subgraph's id instead of its name, so a block batch still running for the old one can no longer move the new one, and nothing of the old one shows up in the new one's dashboard or insights. Deleting a subgraph drops its schema and its registry row in one transaction. The query helpers in `@secondlayer/shared` (`recordLiveProgress`, `recordLiveError`, `rewindLiveProgress`, `setReindexCursor`, `recordSubgraphProcessed`, `markSubgraphBillingPaused`, `clearSubgraphBillingPaused`, `updateSubgraphHandlerPath`, `findSubgraphGaps`, `resolveGaps`, `countSubgraphMissingBlocks`) take the subgraph id where they took the name. Subgraphs are still addressed by name in the API, CLI and SDK. The next migration adds `subgraph_id` to the three side tables and removes rows of subgraphs that no longer exist.
- Updated dependencies [7b7d151]
  - @secondlayer/shared@15.5.0

## 8.1.5

### Patch Changes

- c159001: The contract registry's classified height is now read through one shared cache that keeps serving the last value while it refreshes in the background, so trait-scoped subgraphs and the API never wait on the slow query after the first read.
- 3ce5639: A hosted trait-scoped subgraph's contract list is now refreshed as soon as the registry classifies past the block being processed, instead of on a 5 second timer, so a token classified moments after its deploy is included for the blocks that follow it.
- baf530c: Hosted trait-scoped subgraphs now wait for the contract registry like self-hosted ones: catch-up stops at the height the Index tip reports as fully classified, so a token deployed just below the tip no longer loses its first events. `IndexHttpClient` gains `getRegistryClassifiedThrough()`.
- Updated dependencies [c159001]
- Updated dependencies [baf530c]
  - @secondlayer/shared@15.4.2

## 8.1.4

### Patch Changes

- d8ab711: Subgraphs scoped to a trait now wait for the contract registry before processing a block, so a matching contract deployed in a block the registry hasn't labelled yet no longer loses its events. Aborted deploys don't hold the wait back, and `/health/integrity` reports `registryLagBlocks`.
- Updated dependencies [d8ab711]
- Updated dependencies [701b7e6]
  - @secondlayer/shared@15.4.1

## 8.1.3

### Patch Changes

- 25fcef5: Subgraphs store the hash of the block their cursor sits on, and each catch-up rewinds one whose block is no longer canonical, so a reorg the processor missed (down or not listening) no longer leaves rows from the orphaned fork. Requires migration 0197.
- 9bf04ba: Subgraph rows always match the canonical chain: a reorg rewinds the cursor in the same transaction that reverts rows, reaches halted subgraphs (which stay halted), and reindex and backfill writes near the tip are journaled so a reorg reverts them. Factory discoveries commit with their block, block ranges are read from one snapshot, a backfill seeds its cursor only from earlier attempts that started at or below it, and an operation runner that loses its lease stops. Subgraph names are capped at 54 characters, schema names are unique, and gap rows no longer overlap. Requires migrations 0197, 0200 and 0201.
- e751b7d: Resolve trait-scoped subgraph sources from the source plane's contract registry and expose the registry's classified-through height.
- Updated dependencies [e1c14f7]
- Updated dependencies [ef7d488]
- Updated dependencies [25fcef5]
- Updated dependencies [9bf04ba]
- Updated dependencies [e751b7d]
  - @secondlayer/shared@15.3.4

## 8.1.2

### Patch Changes

- The tenant meter socket keeps unpushed event counts until the workload accepts them, so a failed push no longer drops billed events.

## 8.1.1

### Patch Changes

- dfbde5d: Chain webhook rollbacks recall only the blocks a reorg orphaned, once each, and each entry names its `block_hash` and `block_height`
- Updated dependencies [dfbde5d]
  - @secondlayer/shared@15.3.1

## 8.1.0

### Minor Changes

- 58fb8ef: Subgraph status is now one state machine (`active`, `reindexing`, `error`) with a database CHECK. A halted subgraph stays `error` until a redeploy or a reindex: live commits and a running reindex no longer undo it. A reorg now reaches a subgraph that is mid-reindex and rewinds rows past the fork. A billing pause is `billingPausedCode` on the subgraph summary and health (it no longer lives in `lastError`), and a subgraph halted after repeated block failures says so in `lastError`. `syncState` (`@secondlayer/shared/schemas`) is the one derivation of synced, catching up, reindexing and error. The unused `paused` status and `expires_at` column are removed.

### Patch Changes

- 4dabe92: Add `defineMachine` and `casTransition` (`@secondlayer/shared/db/transition`) for explicit state machines. Contract ABI status, webhook outbox status, API key status and subgraph gap reason now have database CHECK constraints and narrowed column types (`AbiStatus`, `ApiKeyStatus`, `GapReason`).
- a115638: Indexer state fixes. Observer journal receipts move through guarded transitions with `poisoned` and `skipped` states; one backlog query feeds `/health/integrity` and the applier. Failed contract ABI fetches retry with backoff up to five attempts (`contracts.abi_attempts`, `abi_next_attempt_at`). Fork repairs run the full reorg cascade under the apply lock, and reorgs lower `highest_seen_block`. `resolveChainTip` is the one chain-tip resolver, and `STACKS_NETWORK` is the one network variable (`NETWORK` still works, with a deprecation log). The archive pointer is promoted with a conditional write, late mempool announcements for confirmed transactions are ignored, and Runes batch backfill writes undo rows for its last blocks.
- Webhooks report why they are paused and how they are doing: `pauseReason` (`user` or `circuit`) and `health` on the webhook summary and detail, from one shared `webhookHealth`. A manual pause is never turned into a circuit pause, and a circuit pause keeps the receiver-down insight open. Dead outbox rows record `dead_reason` (`exhausted` or `orphaned`); rows a reorg orphaned are never requeued. A delivery settles only from the claim that sent it, and a row a reorg killed while queued is not sent. Stale replay scans are reaped, each outage emails once, and resolved incidents are purged.
- Updated dependencies [7ee021b]
- Updated dependencies [4dabe92]
- Updated dependencies [3e9bfbb]
- Updated dependencies [a115638]
- Updated dependencies [288460e]
- Updated dependencies [cfba0e9]
- Updated dependencies [bab6973]
- Updated dependencies [58fb8ef]
- Updated dependencies
- Updated dependencies [fbd1ea7]
  - @secondlayer/shared@15.3.0

## 8.0.4

### Patch Changes

- 2f02560: Require `@secondlayer/verify` 0.6.3 or later, which rejects MARF proofs with an extra leaf step.

## 8.0.3

### Patch Changes

- Webhook activity reads hourly delivery counts kept at write time (migration `0182_webhook_delivery_hours`), and `WebhookActivity.days` is always returned. The deliveries list previews each response body at 512 characters; the single-delivery read returns it whole. The retention sweep drops hourly counts older than 35 days.
- Updated dependencies
- Updated dependencies
  - @secondlayer/shared@15.0.2

## 8.0.2

### Patch Changes

- The webhook plane no longer runs the dashboard insights loop on the shared testnet webhook stack, where no account can read insights.
  Requires `@secondlayer/shared` 15.0.1 or later.

## 8.0.1

### Patch Changes

- Updated dependencies [ae074dd]
  - @secondlayer/shared@15.0.0

## 8.0.0

### Major Changes

- ee0bb74: Remove the `@secondlayer/subgraphs/types` subpath: import those types from `@secondlayer/subgraphs`, which now also exports `NestedContractCallFilter`, `VarSetFilter` and `MapWriteFilter`. Remove the experimental `SUBGRAPH_SOURCE=observer-http` block source, and replace `SUBGRAPH_REINDEX_BATCH_SIZE`, `SUBGRAPH_REINDEX_MIN_BATCH_SIZE`, `SUBGRAPH_REINDEX_MAX_BATCH_SIZE` and `SUBGRAPH_CHAIN_READ_CONCURRENCY` with fixed values. Stop re-exporting `formatFinding` from the package root and the format builders from `runtime/formats`.

## 7.7.4

### Patch Changes

- f68684e: Remove unused tuning env vars in favor of fixed values, the no-op `verification` runtime module, the unreachable sBTC venue registry, finished one-time scripts, and the retired monthly tier values from the `api_keys.tier` type.
- Updated dependencies [f68684e]
  - @secondlayer/shared@14.2.0
  - @secondlayer/stacks@6.5.4

## 7.7.3

### Patch Changes

- 620be24: Package homepages, keywords and descriptions point at the docs.
- a04c854: Local `subgraphs test` matches print topics inside the printed tuple, like the deployed runtime.
- Updated dependencies [620be24]
  - @secondlayer/verify@0.6.1
  - @secondlayer/stacks@6.5.3

## 7.7.2

### Patch Changes

- The webhook plane no longer polls the `chain=bitcoin` tip or reorg feed when no active webhook has a Runes trigger. The first Runes webhook still starts from the current tip.
- Updated dependencies
  - @secondlayer/shared@14.1.1

## 7.7.1

### Patch Changes

- Updated dependencies [d990835]
- Updated dependencies [47f4aa7]
- Updated dependencies [53a8012]
  - @secondlayer/shared@14.0.0
  - @secondlayer/stacks@6.5.1

## 7.7.0

### Minor Changes

- 4485f94: Webhook replays are recorded with live progress (`GET /api/webhooks/{id}/replays/{replay_id}`, recent replays account-wide), outbox rows carry their replay id, the one-replay-at-a-time check holds across processes, and dead events can be requeued in one call by webhook, by replay, or since a time.

### Patch Changes

- Updated dependencies
- Updated dependencies [893a076]
- Updated dependencies [e5db74b]
- Updated dependencies [4485f94]
  - @secondlayer/shared@13.13.0

## 7.6.0

### Minor Changes

- ee9a561: Ranked insights for webhooks, subgraphs and the account: a shared `Insight` schema and rules, the `insights` and `insight_mutes` tables, and a leader-elected evaluator in the webhook service. The webhook doctor thresholds now live in `@secondlayer/shared/insights/thresholds`, so the CLI doctor and the server rules share one set of numbers.

### Patch Changes

- Updated dependencies [ee9a561]
  - @secondlayer/shared@13.5.0

## 7.5.0

### Minor Changes

- 61466da: Subgraphs record a per-minute health snapshot (lag, rows written, storage; 7-day retention) and group handler errors by fingerprint.

### Patch Changes

- Updated dependencies [61466da]
  - @secondlayer/shared@13.4.0

## 7.4.0

### Minor Changes

- a12314b: Webhook API: delivery time windows, failed attempts per hour, usual band, 30-day range, list heat data, managed names and receiver certificate expiry.

### Patch Changes

- Updated dependencies [3dfd4cd]
- Updated dependencies [cc11e97]
- Updated dependencies [a12314b]
  - @secondlayer/shared@13.3.0

## 7.3.0

### Minor Changes

- 45df730: **Behavior change:** a `ctx.client` chain read that can't complete now aborts the block instead of skipping the event. Before, a missing `STACKS_NODE_RPC_URL`, a node timeout or outage, a block with no `index_block_hash`, or a read-cache error failed only that event and the block committed without its rows. Now these throw `HandlerReadError`: the block retries, then the subgraph halts at it with status `error`, and resumes from that block once reads succeed. A contract `err` response or contract runtime error (`ContractResponseError`, `ReadContractError`) and ABI misuse (`ChainReadError`) still fail only that event.
- b2e391f: Contract reads (`readContractAt`, `ctx.client`) now work in hosted subgraphs. A processor with no `STACKS_NODE_RPC_URL` that reads chain data from the hosted api reads contracts through the hosted chain-read route with its tenant key, pinned to the block like a node read. An explicit `STACKS_NODE_RPC_URL` always wins. The route's rate limit is retried by the transport (honoring `Retry-After`); a read that still can't complete aborts the block (`HandlerReadError`), and a request the route rejects as invalid (`400`) fails only the event (`ChainReadError`). A `contract-constant` read on a block with no `index_block_hash` aborts the block on hosted instead of reading the tip. A self-hosted processor pointed at the hosted api with its own key gets a `HandlerReadError` telling it to set `STACKS_NODE_RPC_URL`. The read-cache key is now a SHA-256 of the serialized args, so existing cache entries are re-read once.

### Patch Changes

- e33e2a3: Contract discovery takes `classified_after` and returns each contract's `classified_at`. Hosted trait-scoped webhooks and subgraph sources download a trait's contract list once and then fetch only newly classified contracts, instead of the whole list every block.
- Updated dependencies [b2e391f]
- Updated dependencies [e33e2a3]
  - @secondlayer/shared@13.2.0

## 7.2.0

### Minor Changes

- 1b8999a: `print_event` triggers and subgraph print sources take `where`: equality on top-level keys of the decoded print tuple, spelled as the contract prints them (`where: { signer: [...] }`). An array is any-of (max 20), keys AND (max 10). Values match the field's JSON form: principals `SP…`, uints as decimal strings, bools `"true"`/`"false"`, buffers `0x…`.

  print_event `topic` now filters; before, it was ignored on webhooks and you received every print from the contract. (Production check at release prep: 0 active webhooks set `topic` on a `print_event` trigger.)

  `deserializeCV` builds principals straight from their bytes instead of re-validating the address it just encoded, roughly halving decode time for principal-heavy values.

### Patch Changes

- dc1ad0c: Hosted sBTC and trait-scoped webhooks now deliver. They matched nothing on hosted stacks before; self-host was unaffected. A hosted stack (no local chain) reads sBTC events, trait members and sweep settlements from the hosted Index API instead of its own empty tables; hosted subgraph `trait` sources resolve the same way.
- Updated dependencies [1b8999a]
- Updated dependencies [80595ce]
- Updated dependencies [6df9804]
  - @secondlayer/shared@13.1.0
  - @secondlayer/stacks@6.4.0

## 7.1.0

### Minor Changes

- Map and variable write sources take an `abi`: with a named map or variable, `event.key` and `event.value` are typed and decoded from the contract's types

### Patch Changes

- Updated dependencies [7b30d57]
- Updated dependencies [318bffb]
  - @secondlayer/stacks@6.3.0
  - @secondlayer/verify@0.6.0

## 7.0.4

### Patch Changes

- Updated dependencies [535cfbd]
- Updated dependencies [ee66b19]
  - @secondlayer/shared@13.0.0

## 7.0.3

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.
- Updated dependencies
  - @secondlayer/shared@12.1.2
  - @secondlayer/stacks@6.2.2
  - @secondlayer/verify@0.5.4

## 7.0.2

### Patch Changes

- 7e873a2: Documentation only: every exported function now has a short description, and the handler context methods are documented.
- Updated dependencies [f617184]
- Updated dependencies [eb522f5]
- Updated dependencies [cbe0950]
- Updated dependencies [69dc928]
  - @secondlayer/shared@12.1.1
  - @secondlayer/stacks@6.2.1
  - @secondlayer/verify@0.5.3

## 7.0.1

### Patch Changes

- Updated dependencies [42a9138]
  - @secondlayer/verify@0.5.0

## 7.0.0

### Major Changes

- fe0bdd7: Webhooks fire on chain events only. Subgraph-row webhooks, their filter, row replay and the receiver scaffolder are removed; see /docs/subgraphs/reading#react-to-your-rows.

### Patch Changes

- Updated dependencies [fe0bdd7]
  - @secondlayer/shared@12.0.0

## 6.6.2

### Patch Changes

- Updated dependencies [eb1a344]
  - @secondlayer/verify@0.4.0

## 6.6.1

### Patch Changes

- 7754881: A row's `_tx_id` and `_block_height` now always name the write that created it. Before, when one block created a key and upserted it again from a later tx, the stored row could take the later write's `_tx_id`; across blocks it already kept the first. Postgres and the in-memory store (replay, `createTestContext`) now agree on every column. Served `_tx_id` can change only for keys created and updated in the same block, and only for writes made after upgrading: existing rows keep their value unless the subgraph is reindexed. User columns are unchanged (last write wins).

## 6.6.0

### Minor Changes

- 3553ac4: Chain webhook apply deliveries carry `block_time`, the block's time

### Patch Changes

- Updated dependencies [3553ac4]
  - @secondlayer/shared@11.24.0

## 6.5.0

### Minor Changes

- 49ab850: Recompute a state-level subgraph from proven blocks and check its served rows.

  - cli: `secondlayer verify subgraph <name> --replay [--from H] [--to H]` proves every block in the range from the checkpoint, checks transactions and named writes, re-runs the served handler bundle in the deterministic realm and compares the served rows, one line per link (`pin`, `blocks`, `txs`, `inputs`, `handlers`, `rows`). Rows compare on declared columns and `_block_height`; `_tx_id` (tx attribution) is unproven and not compared. Exit `0` clean, `1` a broken link, `2` could not check (no `state_writes` on the instance, an inconclusive mid-history range, a subgraph that is not state-level).
  - subgraphs: new `./verify` entry: `replaySubgraph`, `replayBlocks`, `compareRows`, `checkPin`, `replayContracts`, `loadDeterministicDefinition`.
  - subgraphs: **`map_insert` sources derive level `events`.** Storage cannot tell an insert from a set; a stored `state` level updates on redeploy.
  - subgraphs: a `state` subgraph reads its write events from `state_writes` once the instance holds them from its `startBlock` on (checked against the lowest `state_writes` height, cached per minute), and keeps `vm_events` otherwise. Nothing changes on an instance whose node does not deliver `state_writes`.
  - subgraphs: deploys store `pin_preimage` (migration `0158`), the canonical JSON the pin hashes; `processBlock` runs through a pure `applyBlock` core shared with replay.
  - shared: `decodeRawTx` moves to `@secondlayer/shared/node/tx-summary`; `pin_preimage` on subgraph rows; `IndexHttpClient.walkStateWrites` and `firstStateWriteHeight`.
  - sdk: `index.stateWrites.list({ contractId, txContext })`; `SubgraphSource` carries `handlerCode`, `pin` and `pinPreimage`.
  - api: `/v1/index/state-writes` takes `contract_id` and `tx_context`; free, rate-limited `GET /v1/proofs/writes/{height}`; `/api/subgraphs/:name/source` returns the handler bundle and pin preimage.
  - indexer: imports `decodeRawTx` from shared.

### Patch Changes

- Updated dependencies [49ab850]
- Updated dependencies [680401a]
  - @secondlayer/shared@11.23.0
  - @secondlayer/verify@0.3.0
  - @secondlayer/stacks@6.2.0

## 6.4.0

### Minor Changes

- 6ddce56: Derived verification level and pin for every subgraph deploy. Subgraphs whose sources are all state writes (`var_set`, `map_*`) get `verification.level: "state"`: a bundle scan refuses nondeterministic handlers (`Date`, `Math.random`, `fetch`, timers, locale formatting, unbundled imports) with file, line and column, and their handlers run in a `node:vm` realm that throws `NondeterminismError` on the same calls, rejects non-integer numbers in rows, refuses concurrent ctx calls, and aborts the block on read failures. Event sources are `"events"` (verifiable once re-execution proofs ship) and trait or tip-first sources `"none"`; those keep today's execution path and get the findings as advice. `pin` (sha256 over schema hash, bundled handler, startBlock, network and runtime) is stored beside `schema_hash` and shown in deploy output, subgraph detail and `secondlayer subgraphs status`.

  **Breaking for some self-hosted subgraphs:** a subgraph on `var_set` / `map_*` sources whose handler uses `Date`, `Math.random`, `fetch`, timers or locale formatting keeps running, but its next redeploy fails with `NONDETERMINISTIC_HANDLER`. Fix: derive those values from `event`, `ctx.block` (`timestamp`, `height`) and `ctx.tx` instead.

  **Can change results:** `ctx.findOne` / `ctx.findMany` now read committed rows in insertion order (`ORDER BY _id`). Before, Postgres returned any matching row for a non-unique `findOne` and any order for `findMany`, so a handler relying on that could see a different row after reindex.

  **Fix:** a handler-only redeploy (`handler_updated`) now takes effect without restarting the processor. The handler cache was keyed by version, which a handler-only redeploy keeps; it is now keyed by the handler's content, and stored bundles load from a content-addressed `data:` URL.

  - subgraphs: `deriveVerification`, `computePin`, `SUBGRAPHS_RUNTIME`, the determinism rules (`@secondlayer/subgraphs/verification`), `NondeterminismError`, `loadDeterministicDefinition`; `deploySchema` stores `pin` and `verification`.
  - bundler: `scanHandlerDeterminism`; `bundleSubgraphCode` returns `findings` mapped to source positions.
  - shared: `SubgraphVerification`; `pin` and `verification` on subgraph rows, detail and deploy responses (migration `0157`).
  - cli: `subgraphs deploy` fails fast on a nondeterministic state-level handler and prints `verification` / `unproven` lines; `subgraphs status` shows `Pin` and `Verification`.

### Patch Changes

- Updated dependencies [6ddce56]
  - @secondlayer/shared@11.22.0

## 6.3.6

### Patch Changes

- 562a550: A hosted subgraph whose reads are refused for billing (spend cap or credits) now pauses and resumes from its cursor instead of failing or halting.
- Updated dependencies [0ca7fb4]
- Updated dependencies [1308f51]
  - @secondlayer/shared@11.19.3

## 6.3.5

### Patch Changes

- ea5f375: README covers hosted subgraphs and their limits.

## 6.3.4

### Patch Changes

- 8cc8dac: A reindex of a subgraph that pins a contract now asks the Index for only that contract's events, skips quiet stretches where the contract prints other topics, and stops prefetching batches it is about to skip, so it no longer pulls (and bills) every print on chain or runs a small hosted processor out of memory.
- Updated dependencies [8cc8dac]
  - @secondlayer/shared@11.19.2

## 6.3.3

### Patch Changes

- e93f016: `secondlayer subgraphs` now works against `api.secondlayer.tools` with an `sk-sl_*` account key, so hosted accounts can deploy and manage private subgraphs without running an instance. `@secondlayer/subgraphs` exports `isStreamsIndexEligible`.

## 6.3.2

### Patch Changes

- 5f1c1d5: Chain webhooks no longer skip a block when its data is briefly unavailable; the evaluator waits and retries it.
- da05bec: Remove the unused subprocess sandbox for subgraph handlers and its `sandbox_workers` column; hosted stacks isolate handlers with gVisor instead.
- Updated dependencies [da05bec]
  - @secondlayer/shared@11.19.1

## 6.3.1

### Patch Changes

- df2e644: Move the reindex-complete email onto the shared layout.
- Updated dependencies [e7231e5]
  - @secondlayer/shared@11.16.0

## 6.3.0

### Minor Changes

- 9a7dd7a: Adds a second chain-trigger evaluator loop for Runes webhooks (`chain=bitcoin` Streams events), running under the same leader lock as the Stacks evaluator with its own cursor and reorg poll. Fixes a reorg-handling bug where a Bitcoin fork's cursor rewind could sweep up Stacks apply rows (and vice versa) at an overlapping numeric block height — reorg handling is now scoped per chain.

### Patch Changes

- Updated dependencies [61c1cb6]
- Updated dependencies [2bfbad9]
- Updated dependencies [5320eb2]
  - @secondlayer/shared@11.15.0

## 6.2.6

### Patch Changes

- eecf2e5: `stopEmitter()` now waits for the current claim pass and every in-flight delivery to finish (bounded by the webhook timeout ceiling + 5s) before resolving, instead of returning immediately. Closes the race where a mid-flight POST wrote its `webhook_deliveries` row after the emitter reported "stopped" — a delivery-during-restart hazard in prod. Rows still claimed at the deadline keep their lock and are re-claimed by the next emitter.
- Updated dependencies [5898759]
  - @secondlayer/shared@11.12.5

## 6.2.5

### Patch Changes

- 829ca13: Test hygiene, no production code change: the 7 emitter test suites deleted only their `webhooks` rows in `afterAll`, orphaning `webhook_deliveries` rows in the shared CI-mirror DB (`webhook_outbox` already cascades on webhook delete; `webhook_deliveries.webhook_id` carries no FK). Each `afterAll` now deletes its own outbox + delivery rows by webhook id first. A small residual race remains — `stopEmitter()` doesn't await an in-flight `claimAndDrain` call, so a delivery write can land just after teardown — worth a follow-up if it grows.
- df5090b: Comment-only cleanup, no behavior change: reworded `packages/platform/src/billing/prices.ts`'s stale "not wired to a caller yet" note for the hosted-stack meters (the workload host flushes them to `/internal/meters`), and stripped `plan-NNN`/`design-fNNN` references from code comments across `shared`, `cli`, `platform`, plus `api`, `indexer`, and `subgraphs` — those numbers point at gitignored local planning docs, meaningless to anyone reading the comment later. Left the `f0NN` audit-finding codes (e.g. `fix-f040`, `f068`) alone — those are backed by permanent, git-tracked docs (`docs/internal/audits/`, package changelogs), a different and legitimate documentation convention.
- Updated dependencies [134b5cc]
- Updated dependencies [df5090b]
  - @secondlayer/shared@11.12.3

## 6.2.4

### Patch Changes

- 2237e1d: Adds long-poll tracing fields to the `chain_evaluator_tick` log (`wait_requested`, `known_height`, `wait_ms`, `wait_outcome`) so a residual decoder-committed-to-outbox tail can be classified after the fact instead of guessed at: whether the tick asked to long-poll, the baseline height it sent, how long that fetch took, and why it returned (tip moved, timed out, or the server was already found not to support wait).
- Updated dependencies [d5820d7]
  - @secondlayer/shared@11.12.2

## 6.2.3

### Patch Changes

- 7976838: Two emitter fixes. Claiming a batch no longer waits for every sub's dispatch to finish before the next claim can run — a slow or hanging receiver on one webhook used to hold the process-wide claim lock for as long as its own delivery took, starving every other webhook's (and its own future) claims; each webhook now drains from its own persistent queue at its own pace. A row claimed for a webhook that turns out to be paused is now released immediately (unlocked, re-claimable now) instead of being abandoned with its lock held for up to `LOCK_WINDOW_MS`; resuming a webhook also now triggers an immediate claim, so its backlog drains right away instead of waiting on an unrelated NOTIFY or the safety poll. The `emitter_claim` log gains `dispatched`/`released` counts.

## 6.2.2

### Patch Changes

- ae0a4a8: Two fixes. The chain-trigger evaluator's tip fetch now passes its own referenced event types through to `getIndexTip`, so its `wait` is scoped to the decoders it actually reads instead of the global cross-decoder floor — an unrelated decoder committing (any of ~15, several times a block) no longer flips the evaluator's wait to "non-empty" early. Separately, the webhook emitter's claim cycle now re-drains when a NOTIFY arrives while it's already dispatching a batch, instead of dropping that wake: rows inserted mid-drain (a normal burst of matches from one block) used to sit `pending` until an unrelated future wake or the 2-minute safety poll. Added `emitter_claim` info logs (trigger, claimed count, oldest row age, in-flight/concurrency) for diagnosing delivery latency going forward.
- Updated dependencies [3c406a1]
  - @secondlayer/shared@11.11.2

## 6.2.1

### Patch Changes

- e5ad7f2: Adds defense in depth against the chain evaluator's `wait` busy-loop regression: even when a tick asks the server to hold the response, it only re-arms immediately (0ms) if the wait actually held (found new data, or genuinely consumed most of the requested window) — otherwise it falls back to the plain poll interval, so a server that answers `wait` instantly can never turn into a tight loop again. The emitter's `webhooks:new_outbox`/`webhooks:changed` LISTEN also logs the channels and redacted DB host it connected to at startup.
- Updated dependencies [0b4efbe]
  - @secondlayer/shared@11.11.1

## 6.2.0

### Minor Changes

- 8c39950: `BlockSource.getTip()` takes an optional `{ wait, knownHeight }`, used by the chain-trigger evaluator to long-poll the Index tip instead of sleeping a fixed 5s between ticks when it's caught up. A source with no long-poll notion (the Postgres tap) ignores it. `buildChainBlockSource()` also takes an optional `IndexHttpClient` to reuse across calls instead of building a fresh one each time.

### Patch Changes

- Updated dependencies [201d1fc]
  - @secondlayer/shared@11.11.0

## 6.1.3

### Patch Changes

- 33266de: The chain-webhook evaluator drops its per-tick `GET /public/status` poll: on a remote-Index instance, `decoderBoundTip` now reads per-decoder committed heights off the SAME tip envelope the block source's `getTip()` already fetched, bounding by the MIN over only the decoders its active webhooks reference — a stalled decoder no webhook reads (e.g. an idle `print`) still never gates progress, matching local mode. Falls back to trusting the raw tip when an older server doesn't send that map. The evaluator also runs the independent sBTC-settlement scan concurrently with the tip fetch, skips fetching full transactions on a tick with no `contract_call`/`contract_deploy` trigger, and re-arms immediately (instead of waiting the poll interval) after a tick that advanced the cursor, so a backlog drains without idle gaps.
- Updated dependencies [4fdf331]
  - @secondlayer/shared@11.10.0

## 6.1.2

### Patch Changes

- ff2b708: The chain-webhook evaluator now fills `webhook_outbox.block_time` from the block it matched, and logs one `chain_evaluator_tick` event per tick (raw tip, bound tip, cursor before/after, emitted count, tick duration) for latency measurement. The Index remote-decoder-bound path now prefers a server's `committedBlockHeight` when it sends one, falling back to the older `checkpointBlockHeight - 1` against a server that hasn't shipped it yet.
- Updated dependencies [9fe75e7]
  - @secondlayer/shared@11.9.0

## 6.1.1

### Patch Changes

- a7bbd5c: Chain webhooks and subgraph catch-up on an instance that reads Index over a remote API (`SUBGRAPH_INDEX_API_URL`) no longer stall on a missing local decoder checkpoint. Progress now comes from that API's `/public/status`.

## 6.1.0

### Minor Changes

- 1c12bae: `webhook-processor` counts delivered events (never retries or test sends) and pushes them over a unix socket every 60s when `WEBHOOK_METER_SOCKET` is set, for hosted usage metering. Inert when unset, which is every self-host.

## 6.0.0

### Major Changes

- 5897379: `FindManyOptions` drops `offset` and the multi-column `orderBy` array form (single-column object only) — the `/v1` read surface it targets has no offset pagination and sorts by one column. `SubgraphTableClient.findMany` now returns `FindManyPage<TRow>` (`{ rows, nextCursor, tip }`) instead of a bare row array.

## 5.0.1

### Patch Changes

- 28f9260: Fix a reorg race where a webhook row claimed (or previously attempted) mid-reorg could be silently deleted instead of rolled back; it's now marked dead and included in `chain.reorg.rollback` instead. Delivery caps (`max_retries`, `timeout_ms`) are now configurable ceilings via `WEBHOOK_MAX_RETRIES_CEILING` and `WEBHOOK_TIMEOUT_MS_CEILING` (self-host defaults unchanged). Add missing SSRF ranges (benchmarking, multicast, reserved/broadcast, IPv6 multicast, NAT64). Replay range is now capped via `WEBHOOK_REPLAY_MAX_BLOCKS` (default unchanged) and returns 409 on a concurrent replay for the same webhook. A chain webhook on an instance without the chain-trigger evaluator running now warns on create, on every read, at plane boot, and in `secondlayer webhooks doctor`.
- Updated dependencies [0818a4c]
- Updated dependencies [28f9260]
  - @secondlayer/shared@11.8.1

## 5.0.0

### Major Changes

- bc2eae8: Remove unused public surface: the `./triggers` and `./runtime/source-matcher` subpaths, and the root exports `reindexSubgraph`, `resumeReindex`, `backfillSubgraph`, `validatePrintPayload`, `camelizeDataKey` and `INDEX_CODEGEN_TABLES`. The processor runs as a service; import `defineSubgraph` and the types as before. Drop the `/api/subgraphs/:name/openapi` redirect; use `openapi.json`.

  Trim how a subgraph is defined to one way per job:

  - `ctx` write verbs are `insert`, `update`, `upsert`, `delete` and `increment`; reads are `findOne` and `findMany`. Removed: `ctx.patch` (it was `update`), `ctx.patchOrInsert` and the `ComputedValue` type (use `increment` for running totals, or `findOne` then `upsert`), and the handler aggregates `ctx.count`, `sum`, `min`, `max`, `countDistinct` and `ctx.formatUnits` (query the table's REST aggregates instead; `formatUnits` lives in `@secondlayer/stacks/utils`).
  - Every source needs a handler of the same name. The `"*"` catch-all handler is removed, and so is `materialize`: `--from-contract` now scaffolds a one-line `ctx.insert` handler per topic.
  - Table `relations` (foreign keys and the Prisma/Drizzle relation codegen) is removed.
  - The definition `version` field is removed; the server numbers deploys. `DeploySubgraphRequest.version` and the bundle response's `version` are gone with it.
  - A `contract_call` source with `functionName` no longer needs a hand-pasted `abi`: `secondlayer subgraphs deploy` (and the CLI's bundle, spec and codegen paths) fetch the deployed contract's ABI and write it into the definition. Pass `abi` yourself for wildcard, multi-contract or trait sources, or a local deploy. Bundler adds `injectSourceAbis`.
  - Tip-first and backfill guards now also refuse handlers that read rows with `findOne`/`findMany`, since a read-modify-write depends on block order.

### Patch Changes

- 3a8267b: Fold the two boot-time sweeps that re-enqueue stranded reindexes into one. It now also picks up a subgraph left at `reindexing` without resume metadata, which restarts its reindex.
- Updated dependencies [124c6b8]
- Updated dependencies [bc2eae8]
- Updated dependencies [db19a84]
  - @secondlayer/shared@11.8.0

## 4.4.1

### Patch Changes

- 368378d: Remove hosted subgraphs: accountless play, claim, hosted meters, and hosted subgraph reads. Subgraphs and webhooks run on self-host only.
- Updated dependencies [368378d]
  - @secondlayer/shared@11.7.1

## 4.4.0

### Minor Changes

- b8528a0: Persist opt-in node `vm_events`. Index/Streams/subgraphs/webhooks take the five stored types. The node array order is the second clock (`ordinal` column is derived on insert). Classic Streams 1.0 cursor unchanged. Inner calls are `nested_contract_call`.

  Clock isolation: Streams cache keys include the resolved clock; VM Index reads clamp to the source tip; empty VM scans return the bounded empty-range sentinel; VM pages overlap reorgs by height; fork flip-back reconstructs node-shaped vm_events. Typed subgraph VM payloads preserve raw hex. SDK infers VM row types and forwards `txId`. OpenAPI declares the new Index filters.

  Re-mined txs last-writer-wins on persist columns. Archive the old transaction (block hash + execution fields) before moving ownership. VM deletes are height-only. `/blocks` and `/transactions` windows follow the ingest tip; envelope `block_height` stays decoded. VM HTTP subgraphs read that ingest tip. Classic `toStreamsParams()` stays Streams 1.0 vocab; VM members use `{ clock: "vm" }`. Bounded VM reads refuse inverted ranges. SDK `events.list` classic overloads exclude `clock: "vm"`; an unresolved clock returns the wire union. OpenAPI `tx_id` is VM-only.

  VM Index and Streams resume pages report checkpoint reorgs when matching events disappear, the next match is later, or the source tip rewinds. Rollbacks use block heights, independently of the classic reorg ordinal.

### Patch Changes

- Updated dependencies
- Updated dependencies [b8528a0]
  - @secondlayer/stacks@6.1.0
  - @secondlayer/shared@11.7.0

## 4.3.5

### Patch Changes

- 474fe3f: Additive deploy now creates the `/v1` keyset `(col, _id)` sort index when a column is added or flipped `indexed`, matching genesis DDL.

## 4.3.4

### Patch Changes

- d80f5f1: Patch high/critical bun audit findings: next 16.3.5, sharp 0.35.4, js-yaml 3.15.2, smol-toml 1.8.0, esbuild 0.28.2, hono 4.13.7, toml 4.2.0.
- Updated dependencies [c0c6bf8]
- Updated dependencies [8fe0a89]
- Updated dependencies [1026a01]
  - @secondlayer/shared@11.6.0
  - @secondlayer/stacks@6.0.0

## 4.3.3

### Patch Changes

- 90c76b1: Stamp Index-row tx metadata onto `runSubgraphTest` ctx/event so preview and MCP see the same `event.tx` / `ctx.tx` the live runner builds.

## 4.3.2

### Patch Changes

- 90c76b1: Stamp Index-row tx metadata onto `runSubgraphTest` ctx/event so preview and MCP see the same `event.tx` / `ctx.tx` the live runner builds.

## 4.3.1

### Patch Changes

- e9a4e09: Removed one-cycle Subscriptions aliases. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*`, and `/api/webhooks` are the only names.
- Updated dependencies [e9a4e09]
  - @secondlayer/shared@11.5.1

## 4.3.0

### Minor Changes

- 3a4193d: The subscription plane is now the webhook plane: tables, types, service and image names renamed. Migration 0126 renames tables in place (no data copy). Migration 0127 renames the leftover auto-generated constraint names (`subscriptions_pkey` and kin). The compose service is `webhook-processor`; the Stripe receiver moved to `/api/billing/stripe`. Public CLI/SDK/MCP names follow in the next release.

### Patch Changes

- 5f5a61d: Webhooks is the product name for what was Subscriptions. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*` MCP tools and `/api/webhooks` are canonical; the old names keep working for one release cycle and print a deprecation notice. Test-ping deliveries carry `webhook_id`; `subscription_id` is still sent this cycle.
- Updated dependencies [d1fdf46]
- Updated dependencies [3a4193d]
- Updated dependencies [5f5a61d]
  - @secondlayer/stacks@5.1.3
  - @secondlayer/shared@11.5.0

## 4.2.1

### Patch Changes

- 135f5c9: Meter hosted subgraph running, storage, indexing, and subscription deliveries.
- a60fd06: Credit a $10 play grant at provision and pause hosted subgraphs and subscriptions when the prepaid balance cannot cover a meter.
- Updated dependencies [5b5c9c8]
- Updated dependencies [135f5c9]
- Updated dependencies [a60fd06]
  - @secondlayer/shared@11.4.2

## 4.2.0

### Minor Changes

- 96a49d9: Print sources can declare a static `materialize` block (`{ from }` / `fromTx` / `fromBlock`) instead of a handler for 1:1 identity maps. Validate enforces materialize XOR handler, `from` keys ⊆ prints, and table/column existence. Runner and `probeHandlers` desugar materialize to inserts. Print-scaffold emits materialize (no `ctx.insert` handlers) for named topics.
- d27a2be: Pinned `print_event` sources now require a non-empty `prints` map at validate and in types (trait/unpinned may omit). `contract_call` with `functionName` requires `abi`. Every source needs a handler or `"*"`. TypedHandlers keys are required. Print-field lint comment updated: declared-prints mismatches stay deploy errors; lookup failure still skips.

### Patch Changes

- 27cb488: Refuse deploys whose print samples write 0 rows (`EMPTY_MAPPING` 422) and surface `health.emptyMapping` on subgraph status after processing with empty tables.
- 1d02c9e: subgraphs test camelizes print payloads to match the runtime and fetches contract_call rows from Index.
- bda7edb: MCP `subgraphs_test` runs handlers against Index with the same fail-closed EMPTY_MAPPING gate as the CLI; shared run lives in `@secondlayer/subgraphs/testing`.
- 2bf7dfe: `subgraphs preview` shows per-event IN/OUT against Index samples; print-validate skips persist to `subgraph_violations` (authed GET + reorg clear); MCP `secondlayer://samples/{contractId}` serves camelCased print samples.
- Updated dependencies [2bf7dfe]
  - @secondlayer/shared@11.4.1

## 4.1.5

### Patch Changes

- 05b8700: Print-event key camelization is single-sourced on `camelizeDataKey`. The runner (and its test double) no longer keep a private copy of the regex, so print-lint `camel_name` and handler `event.data` cannot drift. ABI `toCamelCase` is unchanged — `transfer-STX` stays hyphenated on print payloads and becomes `transferSTX` on contract-call args.
- 026c5c4: Print handlers read `event.contractId` from either payload shape (`contract_identifier` or `contract_id`). The matcher already accepted both; the runner now uses the same helper, so a `contract_event` row no longer reaches the handler with an empty contract id.

## 4.1.4

### Patch Changes

- f53b4fc: No-arg `ctx.client.contract(…).read` methods no longer require a dummy `{}`.
- Updated dependencies [eb787f8]
  - @secondlayer/stacks@5.1.2

## 4.1.3

### Patch Changes

- 5478fb8: Bound subgraph catch-up and reindex tips by decoder progress only on the decoded Index (streams-index) plane. The Postgres tap reads raw events at ingest and must not stall on missing decoder checkpoints.

## 4.1.2

### Patch Changes

- 5630b96: Bound the chain-evaluator, subgraph catch-up, and reindex tips by the slowest referenced decoder checkpoint so a lagging print decoder cannot skip heights the forward-only cursor will never revisit.

## 4.1.1

### Patch Changes

- Updated dependencies [b16afa8]
- Updated dependencies [b1cad80]
- Updated dependencies [54decd0]
- Updated dependencies [0e443a3]
  - @secondlayer/shared@11.2.0
  - @secondlayer/stacks@5.0.0

## 4.1.0

### Minor Changes

- e5caffb: Experimental `SUBGRAPH_SOURCE=observer-http` BlockSource: page the indexer's internal observer-events HTTP for raw `/new_block` bodies. Default remains Postgres. Opt-in only (`OBSERVER_HTTP_URL`). Not a public `/v1` envelope.

## 4.0.5

### Patch Changes

- 9097c2c: Single-source the internal Index/Streams HTTP client.

  Decoder and subgraph processor now share `createInternalIndexHttpClient()`
  and the Streams key helper. Empty `STREAMS_INTERNAL_API_KEY` (compose
  `${VAR:-}`) falls back to the seeded default instead of sending `Bearer `.

- Updated dependencies [7ff1050]
- Updated dependencies [9097c2c]
  - @secondlayer/shared@11.0.1

## 4.0.4

### Patch Changes

- Updated dependencies [e1df36a]
  - @secondlayer/shared@11.0.0

## 4.0.3

### Patch Changes

- ec4f170: The live catch-up path now records a `subgraph_gaps` row (reason `processing_error`) whenever a block processes with handler errors, in the same transaction as the cursor advance. Previously a handler that threw had its writes rolled back but the cursor still moved past the block, silently dropping those events with nothing repairable recorded — the reindex/backfill paths already wrote gap rows, only the live path never did.
- 82370a1: Subscription replay now pages historical rows by an `_id` keyset instead of `LIMIT/OFFSET`. `_created_at` is written as the SQL literal `NOW()`, so every row a subgraph writes for one block shares the exact same value — `ORDER BY _block_height, _created_at` has no tiebreaker across a page boundary, and Postgres can return tied rows in a different order per query. With `OFFSET` pagination that meant rows could be silently skipped (repeats were absorbed by the dedup constraint, but skips were data loss) for any block that wrote more than 500 rows to one table. `_id` is `BIGSERIAL` and total, so paging by it can't drop rows.

## 4.0.2

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@10.0.0

## 4.0.1

### Patch Changes

- Updated dependencies [6206048]
- Updated dependencies
  - @secondlayer/stacks@4.0.0
  - @secondlayer/shared@9.0.0

## 4.0.0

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
  - @secondlayer/shared@8.0.0

## 3.26.4

### Patch Changes

- Clarify that `function_args` decoding tolerates a legacy double-encoded shape
  for rows written before the indexer stored the column correctly. No behaviour
  change — the handler already accepted both shapes.
- Updated dependencies [0354546]
  - @secondlayer/shared@7.7.0

## 3.26.3

### Patch Changes

- Internal: the Prisma, Drizzle, Kysely, and index-codegen schema emitters share one identifier-casing helper instead of each carrying its own copy. Emitted output is unchanged.

## 3.26.2

### Patch Changes

- 9bce1e0: Serialize the reindex/backfill walk against the live catch-up walk with a per-subgraph advisory lock.

  `catchUpSubgraph` held a per-subgraph lock around each block it committed; `processBlockRange` — the walk behind both reindex and backfill — held nothing, so the two could interleave writes to the same rows of the same subgraph. Backfill made that routine rather than exotic: it runs at status `active`, the exact status the live walk selects on, and never changes it, so catch-up had no reason to stand down. `ctx.increment` survived the overlap on its own (the flush retries a lost `INSERT` race), but read-modify-write work — `ctx.update`, `ctx.patchOrInsert`, reorg rewinds — had no such protection and lost updates.

  The existing block lock is an in-process mutex, which cannot close this on its own: the subgraph operation runner is not leader-gated, so the reindex/backfill walk routinely runs in a different process from the catch-up leader and the two share no JS state. Both walks now take a transaction-scoped Postgres advisory lock keyed `subgraph-block:<name>`, held across the block's write transaction the same way the reorg lock is held across its rewind. The key is per-subgraph, so unrelated subgraphs still walk concurrently, and no path holds this lock and the `subgraph-reorg:<name>` lock at the same time, so the two cannot deadlock; the full acquisition order is documented in `catchup.ts`.

  Reindex locks only blocks that can write — with `skipProgressUpdate` set, a block whose preloaded data has no transactions and no events matches nothing and writes nothing at all — so a genesis-era range, which is overwhelmingly empty blocks, does not pay a lock round trip per block.

## 3.26.1

### Patch Changes

- 6fc6e1a: Stop `ctx.increment` from silently dropping a delta when another transaction creates the row first.

  The increment flush is UPDATE-first with a guarded `INSERT ... WHERE NOT EXISTS`, so under READ COMMITTED two block transactions writing the same key while the row is absent both saw `UPDATE → 0 rows`; whichever inserted second matched the winner's committed row in its `NOT EXISTS` guard and wrote nothing at all — no error, no constraint violation, delta gone. The flush now branches on statement rowcounts and re-runs the UPDATE when the INSERT wrote no row, so the delta lands on the concurrently created row. The retry is reached only when neither the UPDATE nor the INSERT touched a row, so it cannot double-apply, and the UPDATE-first ordering (which keeps CHECK constraints evaluating the final value, not the proposed delta) is unchanged.

## 3.26.0

### Minor Changes

- b8f32da: Reindex is now always whole-subgraph and refuses a block range.

  A reindex drops the subgraph's schema unconditionally, so its walk range was
  also the only data that survived it: a narrow range did not scope the work, it
  rebuilt that range and permanently discarded everything outside it — while the
  subgraph went straight back to reporting `active` at chain tip, with no gap rows
  and no error.

  `reindexSubgraph` now resolves its range solely from the subgraph's start block
  and the chain tip. `ReindexOptions.fromBlock`/`toBlock` are replaced by
  `startBlockFloor`, a plan-policy floor that can only raise the start block and
  never bounds the end. `sl subgraphs reindex` drops `--from-block`/`--to-block`,
  and the API returns `400 REINDEX_RANGE_NOT_SUPPORTED` for a request carrying
  either. Use `backfill` for ranged, additive work — it keeps its range.

## 3.25.1

### Patch Changes

- aecbe79: Log which handler-execution path (in-process vs. sandbox) a subgraph resolved to, once per route-cache resolution rather than per block

## 3.25.0

### Minor Changes

- fc3eb0f: Emit a composite `(column, "_id")` index alongside every single-column index on an `indexed: true` column, so `/v1` keyset-paginated sorts on that column stay fast on deep pages (measured: ~200x fewer buffer reads on a low-cardinality column). The single-column index is kept too, for equality filters. New subgraphs get both indexes on first deploy; already-deployed subgraphs pick up the composite on their next schema change, force-reindex, or rebuild — a plain unchanged redeploy does not run any DDL.

## 3.24.3

### Patch Changes

- 8fb21bd: The subgraph processor no longer holds `SECONDLAYER_SECRETS_KEY` — it runs untrusted handler code in-process every block, and production has zero BYO subgraphs, so the one decrypt path the key served never executes; a BYO row without a resolvable key now fails loud with `ByoKeyUnavailableError` instead of falling back to the managed DB
- Updated dependencies [8fb21bd]
  - @secondlayer/shared@7.5.1

## 3.24.2

### Patch Changes

- 2c58fb1: port the subgraph handler sandbox from the disproven Bun Worker substrate to a per-tenant OS subprocess, add a containment test suite proving the boundary, and wire dark dispatch behind sandboxEnabled() (nothing sets the flag; production behavior unchanged)

## 3.24.1

### Patch Changes

- 152fdf3: DDL emitters now quote/escape identifiers defensively; no change in output for valid names

## 3.24.0

### Minor Changes

- 8030dcf: live-path replay guard: concurrent walkers can no longer double-apply blocks or regress the cursor

### Patch Changes

- Updated dependencies [8030dcf]
  - @secondlayer/shared@7.5.0

## 3.23.2

### Patch Changes

- b0ccb0b: Field projection now covers sBTC withdrawals, transactions, and pox-5 events alongside deposits and index events. Each narrows its row type to the requested columns, so reading an unrequested one is a compile error.

  Which columns always survive differs per resource, deliberately: a withdrawal is keyed by `request_id` and carries no `block_height` at all, a transaction keeps `tx_id`, and a pox-5 event keeps `topic` because it is the row's discriminant. Dropping those would leave a row that cannot be paginated or identified rather than a smaller one.

  Not projected in this release: `blocks`, `ft_transfers`, and `nft_transfers`. (Correction: the "5-8 columns wide" rationale originally published here undercounted the transfer rows, which are 17 columns wide — sdk@6.45.0 adds `fields` to both transfer feeds. `blocks` is genuinely 8 columns read off a single table with no join to skip, and stays unprojected.)

  Subgraphs: `contractId` and `trait` compose — the matcher ANDs them, so the pair means "contracts conforming to this trait, narrowed to these ids". A doc comment claimed they were mutually exclusive, which contradicted both the validator and the runtime.

  A chain read that cannot be pinned to a block now logs a warning. It is reachable only under `cache: "contract-constant"` on a block with no persisted `index_block_hash` — allowed, since that mode asserts the value cannot change, but no longer silent.

## 3.23.1

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/shared@7.3.1

## 3.23.0

### Minor Changes

- 12d1d6b: Subgraph handlers can read contract state. `readContractAt(ctx, contractId, abi, options)` returns the ABI's camelCased read-only methods — same shape as `getContract`, minus `call`, since a handler indexes the chain and never writes to it.

  Every read is pinned to the block being processed via its `index_block_hash`, so a handler stays a pure function of its block and a reindex produces byte-identical rows. A block whose id was never persisted throws rather than falling back to the node's tip. Results are memoized in Postgres (`chain_read_cache`, keyed on the block id so a reorg-replaced block can't inherit the orphaned fork's answer); `cache: "contract-constant"` resolves a value once for the contract instead of once per block, which is what makes a full backfill affordable.

  Needs `STACKS_NODE_RPC_URL` on the subgraph processor — the node you already run, no new service. `SUBGRAPH_CHAIN_READ_CONCURRENCY` (default 4) bounds concurrent node reads.

  Also:

  - `@secondlayer/stacks`: `readContract` accepts a `tip` to evaluate against a specific block; `buildFunctionArgs`, `isResponseOutput`, `clarityValueToJSUntyped`, and the `UnwrapResponse` type are exported for building typed call layers.
  - Index `/v1/index/blocks` rows carry `index_block_hash`.
  - `createTestContext(schema, { reads })` stubs chain reads by `"<contract>.<function-name>"`, so handler unit tests stay offline; an unstubbed read throws naming the key.
  - The `sip-010-balances` starter labels tokens with their real symbol and decimals, and hoists its schema with `defineSchema`.

### Patch Changes

- Updated dependencies [12d1d6b]
  - @secondlayer/stacks@2.22.0

## 3.22.0

### Minor Changes

- 94c0e81: Subgraph DX: hoistable schemas, a real test surface, and contract sets that grow.

  - **`defineSchema()` + readonly schema arrays.** A schema literal can finally be hoisted out of the `defineSubgraph()` call and reused — `as const` used to fail (mutable `uniqueKeys` rejected `readonly [readonly ["holder"]]`) and a bare literal widened `type` to `string`. That gap is why the shipped starter typed its helper `ctx: any`, and in doing so modelled the non-commutative read-modify-write the docs warn against. Extracted helpers now annotate with `TypedSubgraphContext<typeof schema>` (or `InferContext<typeof def>`) and keep the full typed surface.
  - **New `@secondlayer/subgraphs/testing` subpath** — `createTestContext(schema, { block })` and `buildEvent(source, payload)` run a handler with no deploy. It is the REAL `SubgraphContext` with its row store swapped for memory, so read-your-writes, increment deltas, and upsert merging are the production implementation rather than a second copy (one already drifted; see `runtime/sandbox/overlay-parity.test.ts`). Its own test suite reproduces the bns-names bug that held a subgraph at 0 rows chain-wide for a release.
  - **`contractId` accepts a set** (max 20, matching the Index API cap): a router plus twelve pools is one source and one handler, not twelve of each. Wildcards still work; `event.contractId` disambiguates.
  - **New `factory` primitive** for a set that _grows_ — `{ from: "<source>", field: "data.pool" }` discovers addresses from another source's events, so pools created after you deploy are indexed automatically. Deliberately not tied to contract deployment, so it also covers launchpad tokens, DAO allowlists, and registry entries. Two guarantees: a contract discovered in block N receives its own block-N events (discovery runs before matching), and the discovered set is stamped with the revealing block and rolled back on a reorg — an address announced on an orphaned fork stops matching.
  - **The source filter validator is a real discriminated union.** It was one flat object with every field optional, so `{ type: "contract_deploy", assetIdentifier: "SP…", minAmount: 1n }` validated clean at deploy and then matched nothing, forever. Each member is now `.strict()` with only the fields that type supports.

### Patch Changes

- Updated dependencies [94c0e81]
  - @secondlayer/stacks@2.21.1

## 3.21.0

### Minor Changes

- 0fa238a: Typed sources: the ABI and print machinery now actually types your handlers.

  - **`prints` understands real payloads.** The vocabulary was seven flat `ColumnType` strings, so a nested payload could only be declared `"jsonb"` — which is why a handler reading flat `data.name` type-checked, deployed, and decoded to null on every event while BNS-V2 emitted `name` as a nested tuple. Fields can now be nested tuples, lists, or `{ type, optional: true }`; `event.data` is typed all the way down and an optional field becomes an optional KEY.
  - **Declaring `prints` opts into runtime validation.** An event whose decoded payload does not match the declaration is skipped and logged (counted as `skipped` in the run result) rather than written as nulls. Never throws — a poisoned block that can't advance is incompatible with the checkpoint model.
  - **The ABI on a source is validated at deploy.** `abi` was `z.record(z.any())`, so a raw Hiro/Clarinet ABI (`read_only` access, outputs wrapped as `{ type: … }`) passed and then mis-decoded `event.input` at runtime, per event, forever. It is now checked against the canonical `AbiContract` shape, and the error names the fix: run it through `normalizeAbi` from `@secondlayer/stacks/clarity`.

### Patch Changes

- Updated dependencies [14e0968]
  - @secondlayer/stacks@2.21.0

## 3.20.0

### Minor Changes

- a4a7699: Schema differ correctness:

  - Flipping `indexed`/`search` on an existing column is no longer a breaking change: it now applies `CREATE INDEX CONCURRENTLY` / `DROP INDEX CONCURRENTLY` in place instead of forcing `DROP SCHEMA … CASCADE` plus a full reindex.
  - `uniqueKeys` and composite `indexes` changes are no longer invisible to the differ. Added uniqueKeys run `ALTER TABLE … ADD CONSTRAINT` in place (previously the deploy reported success, created nothing, and every later `upsert` hit `ON CONFLICT` against a constraint that did not exist). Removed uniqueKeys are classified breaking.
  - Handler-only redeploys now return a warning that the new logic applies from the current tip only — history stays computed by the previous handler unless reindexed.
  - `findMany({ fields })` narrows the returned row type to the requested columns. The server already projected the SELECT, so unrequested fields were physically absent while the type promised they exist.

## 3.19.10

### Patch Changes

- 83c2fb3: Keep CI emitter perf tests correctness-gated while reserving latency thresholds for explicit perf runs.

## 3.19.9

### Patch Changes

- 729cbf7: Security dependency bumps to clear HIGH-severity `bun audit` findings: `esbuild` (cli, arbitrary file read), `kysely` pin (JSON-path injection), `@modelcontextprotocol/sdk` (mcp, transitive fast-uri/path-to-regexp/qs/ip-address/@hono-node-server fixes). Root `overrides` added for `picomatch`, `fast-uri`, `path-to-regexp`, `ws`, `qs`, `@hono/node-server`, `ip-address`, `postcss`, `js-yaml` to pin fixed versions where no direct-dep bump reaches them. No source changes.
- Updated dependencies [729cbf7]
  - @secondlayer/shared@7.0.3

## 3.19.8

### Patch Changes

- Fix infinite reorg re-delivery pinning subgraphs at a fork point. The `/v1/streams/reorgs` resume cursor now carries microsecond-precision `detected_at` text plus an id tiebreak (a millisecond-truncated cursor re-matched the row it came from every poll), and the subgraph reorg poller skips reorg ids it has already applied so a re-delivered reorg can no longer abort in-flight catch-up.
- Updated dependencies
  - @secondlayer/shared@7.0.1

## 3.19.7

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @secondlayer/shared@7.0.0
  - @secondlayer/stacks@2.14.1

## 3.19.6

### Patch Changes

- bb550ea: Add dark, unwired sandbox handler-execution scaffolding under `runtime/sandbox/` (host membrane, worker entry, protocol, bundler resolver lockdown, and a verbatim port of the `context.ts` read-your-writes overlay), plus an `esbuild` dependency for host-side handler bundling. Nothing is reachable from the production block-processor path — the flag-gated dispatch was intentionally not wired in. The Bun `Worker` isolation substrate was disproven at the security gate (a hostile handler escapes via `globalThis.Bun` / bare `process.env`); these modules remain as the substrate-independent correctness core for a future, real isolation substrate. See `docs/internal/security/subgraph-processor-sandbox-spike.md` §10.
- Updated dependencies
- Updated dependencies [bb550ea]
  - @secondlayer/stacks@2.11.0
  - @secondlayer/shared@6.41.3

## 3.19.5

### Patch Changes

- dff4a07: Fix a chain-trigger evaluator race where a reorg's cursor rewind could be clobbered by a stale, already-in-flight forward advance computed from the old canonical chain, causing blocks on the new canonical chain to never re-evaluate (under-delivery). The evaluator now snapshots an in-memory reorg generation each tick and refuses to advance the cursor if a reorg landed since the snapshot was taken.
- Updated dependencies [db52ee6]
  - @secondlayer/shared@6.41.2

## 3.19.4

### Patch Changes

- 5ec0188: fix(subgraphs): reorg revert-event outbox INSERT now actually lands — use the composite `(subscription_id, dedup_key)` conflict target (the table's real unique constraint; the old `dedup_key`-only target made Postgres reject every statement) and supply the NOT NULL `subgraph_name`/`table_name`/`block_height` columns the INSERT omitted. `.reverted` events now reach subscribers on reorg.
- 7ecf0d7: fix(subgraphs): re-validate webhook redirect targets against the egress guard — deliveries now use `redirect: "manual"` and re-run the SSRF guard on every hop (bounded to 3), so a webhook target can no longer redirect to a private/metadata address to have its response captured and read back via the delivery log.

## 3.19.3

### Patch Changes

- 34990a4: fix(subgraphs): resolve + validate webhook hostnames before egress, closing the DNS-rebinding SSRF gap (any resolved private/link-local address, incl. 169.254.169.254, is refused)
- fix(subgraphs): serialize catch-up writes against reorg rewind so an in-flight catch-up walk can no longer clobber a reorg's cursor rewind (in-process per-subgraph lock + reorg-epoch guard)

## 3.19.2

### Patch Changes

- 90386b2: fix(subgraphs): widen the webhook outbox lock window past the maximum delivery
  timeout so a slow-but-alive receiver is not re-claimed mid-delivery

## 3.19.1

### Patch Changes

- 9f36120: fix(subgraphs): validate FK relation name as a SQL identifier, closing a
  deploy-time DDL-injection gap

## 3.19.0

### Minor Changes

- Email the deploying account when a subgraph reindex/backfill finishes (blocks/events/errors summary), gated on the account's `notify_reindex_complete` setting (defaults on). Fire-and-forget — a failed send only logs a warning, never affects the reindex result.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@6.40.0

## 3.18.0

### Minor Changes

- b7345dc: Chain-subscription replay now covers on-Stacks sBTC peg triggers (deposit, withdrawal create/accept/reject) over a block range; `sl subscriptions replay` warns that the Bitcoin-confirmation settlement trigger (`sbtc_withdrawal_swept_confirmed`) is forward-only and not replayable. Adds chain-subscription creation to the CLI: `sl subscriptions create <name> --url <url> --trigger '<json>'` (repeatable) or `--triggers-file <path>`.

## 3.17.0

### Minor Changes

- 69c50cc: Add the `sbtc_withdrawal_swept_confirmed` webhook: fires once when a peg-out's committed BTC sweep crosses the confirmation threshold on Bitcoin. New `t.sbtcWithdrawalSweptConfirmed()` trigger + `SbtcWithdrawalSweptConfirmedEvent` payload, emitted by a scan-based evaluator path (`emitSbtcSettlementOutbox`) on its own `last_settlement_scan_at` cursor — forward-only (`confirmed_at > sub.created_at`), idempotent via the outbox dedup key (no double-fire on a reorg→un-confirm→re-confirm).

### Patch Changes

- c63476a: Fix the chain-trigger evaluator reading `sbtc_events` off the target (control) plane: that table is SOURCE-plane, so under the live source/target split the evaluator scanned an empty copy and the sBTC webhook topics never fired. `emitSbtcOutbox` now reads decoded rows via `getSourceDb()` while still writing the outbox on the target handle, with a regression test guarding the plane.
- 236b683: Fix `buildTraitContracts` reading the `contracts` registry off the target (control) plane: `contracts` is SOURCE-plane, so under the live split the evaluator and chain-replay resolved zero trait members and trait-scoped subscriptions never matched. Now reads via `getSourceDb()` — same plane-read class as the sbtc_events fix.
- Updated dependencies [6e570ea]
- Updated dependencies [69c50cc]
  - @secondlayer/shared@6.38.0

## 3.16.0

### Minor Changes

- Typed handler context fixes + faster event-only reindex:

  - `TypedSubgraphContext` now exposes `increment` (the reorg-safe accumulator), previously only on the untyped context.
  - uint/int columns accept `number` on write (the runtime coerces to bigint); reads stay strict `bigint`.
  - `upsert`'s `row` may omit the key columns (the runtime merges `{...key, ...row}`).
  - Event-only subgraph reindex synthesizes the transaction from joined event context instead of draining every transaction in each block range — a large full-history backfill speedup.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@6.37.0

## 3.15.2

### Patch Changes

- Rename the decode plane off the `l2`/`layer2` naming (collides with the blockchain layer model — Bitcoin L1 / Stacks L2).

  - **shared**: DB schema type `l2_decoder_checkpoints` → `decoder_checkpoints` (and `L2DecoderCheckpointsTable` → `DecoderCheckpointsTable`); new migration `0103` renames the table and re-keys checkpoint names `l2.* → decode.*` in place (non-destructive — preserves cursors, no re-decode). Run migrations before booting the decoder. The internal Streams key/tenant defaults change to `sk-sl_streams_decode_internal` / `tenant_streams_decode_internal`.
  - **subgraphs**: streams-index block source falls back to the renamed internal Streams key default.
  - **sdk**: correct the webhook-verify JSDoc — issued signing secrets are bare 64-char hex (not `whsec_`-prefixed); `verifyWebhookSignature` handles both, but a generic Svix/Standard-Webhooks library will mis-base64-decode a bare-hex secret.

  Deploy note: the internal default key changed, so recreate api + decoder + subscription-processor together (a partial rollout 401s the decode reader until consistent).

- Updated dependencies
  - @secondlayer/shared@6.36.0

## 3.15.1

### Patch Changes

- 45e9c27: Avoid redundant array allocation in read-your-writes overlay: early-out when no ops are pending, mutate in place for update ops instead of re-mapping per op.
- 5021a58: Reject table/column/index identifiers that are not safe SQL identifiers at deploy-time validation.
- 1da5b8b: Elevate dropped reorg revert-emit log to error level and warn when active chain subscription count exceeds threshold.

## 3.15.0

### Minor Changes

- efa0e13: Add sBTC webhook trigger types and PoX reward-cycle aggregates.

  **shared**: 4 new `ChainTrigger` discriminated union members — `sbtc_deposit`, `sbtc_withdrawal_create`, `sbtc_withdrawal_accept`, `sbtc_withdrawal_reject` — each with typed filter schemas. New `SbtcDepositEvent` and `SbtcWithdrawalEvent` envelope interfaces exported from `chain-envelopes`.

  **subgraphs**: Trigger evaluator now processes sBTC events from `sbtc_events` table (separate query path from `decoded_events`). `emitSbtcOutbox` matches active chain subscriptions against canonical sBTC events per block and writes to `subscription_outbox`.

  **api**: `/v1/index/pox/cycles` and `/v1/index/pox/cycles/:reward_cycle` — paginated PoX-4 reward-cycle aggregates (total ustx locked, unique stackers/delegators, per-function breakdown, `is_current` flag). 30s cache for current cycle, 1h for completed.

### Patch Changes

- Updated dependencies [efa0e13]
  - @secondlayer/shared@6.34.0

## 3.14.4

### Patch Changes

- fd06663: Fail loud on boot when the webhook signing key is absent — the subscription-processor now refuses to start in prod (unless `ALLOW_UNSIGNED_WEBHOOKS=true`) rather than silently shipping unsigned deliveries
- Updated dependencies [fd06663]
  - @secondlayer/shared@6.33.2

## 3.14.3

### Patch Changes

- bfac8a5: ctx.increment debits no longer trip CHECK constraints on existing rows — Postgres validates the proposed INSERT tuple before ON CONFLICT arbitration, so every negative delta against an existing uint balance errored; increments now UPDATE-first with a guarded INSERT for missing rows (genuine negatives still fail loudly)

## 3.14.2

### Patch Changes

- e27d752: live walk promotes status toward active but never overwrites a "reindexing" park — per-block status stamping let catch-up flap a parked subgraph back into its own path, fighting the queued reindex op
- Updated dependencies [e27d752]
  - @secondlayer/shared@6.33.0

## 3.14.1

### Patch Changes

- a285bbb: fresh reindex resets the subgraph cursor with its schema drop — a stale cursor from a prior halted/cancelled run made the replay guard silently skip the entire history prefix (the sbtc-balances CHECK halt at block 1913668)

## 3.14.0

### Minor Changes

- ab8360d: backfill ops get their own crash checkpoint (cursor_block): written blocks advance it conditionally in the same transaction, replays skip, lost races roll back as skips, requeues inherit the committed prefix, and backfill walks never touch the live subgraph cursor. RELEASE NOTE: subgraphs + api must deploy in the same train (op-cursor enqueue semantics).
- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

### Patch Changes

- Updated dependencies [ab8360d]
- Updated dependencies [05b1b12]
  - @secondlayer/shared@6.32.0

## 3.13.0

### Minor Changes

- Accumulator correctness (fix-f040): handler reads are read-your-writes (pending same-block ops overlay DB state — patchOrInsert functional updaters no longer lose all but the last same-block delta per row); new ctx.increment(table, key, deltas) compiles to SQL-atomic ON CONFLICT delta upserts; a throwing handler contributes no partial writes; dispatch runs in chain order (tx_index, event_index); written blocks checkpoint atomically in the same transaction and replays are skipped; persistent block failures halt the walk (status=error, cursor stays before the failed block) instead of record-gap-and-skip; reorgs restore per-row journaled pre-images instead of deleting rows by \_block_height; uint columns get CHECK (>= 0); degraded block sources (consecutive empty batches) halt instead of minting false block_missing gaps.

## 3.12.0

### Minor Changes

- 9ee7879: tip-first deploys: backfillMode "concurrent" (CLI --tip-first) goes live at chain tip immediately and backfills history via a non-destructive background op; breaking redeploys refused pre-mutation; sync integrity reports history_filling while the op runs

### Patch Changes

- db40071: operation weight classes: claim query budgets heavy (broad) syncs and rank-orders by plan after per-account fairness; light contract-scoped syncs flow past queued whales; sparse helpers exported
- 8ac70d7: queue visibility: approximate queue position + event-based progress denominators + ETA on subgraph status (API sync block + CLI rendering); progress flush writes processed_events per operation
- Updated dependencies [db40071]
- Updated dependencies [8ac70d7]
- Updated dependencies [aef3e54]
- Updated dependencies [9ee7879]
  - @secondlayer/shared@6.31.0

## 3.11.0

### Minor Changes

- 5dc8fb3: sparse reindex: empty-match batches probe the next matchable height (contract-scoped) and leap there; boot-time sweep re-enqueues reindexes stranded by a processor restart; IndexHttpClient.firstEventHeight probe

### Patch Changes

- Updated dependencies [6fcd653]
- Updated dependencies [0449af7]
- Updated dependencies [5dc8fb3]
- Updated dependencies [3def7d4]
- Updated dependencies [38dad1c]
  - @secondlayer/shared@6.30.0

## 3.10.0

### Minor Changes

- e98f20d: Carry a structured migration plan on a refused BYO breaking-change deploy: `renderDeployPlan` now emits `dropStatement`, and the refuse path throws a typed `ByoBreakingChangeError` exposing `reasons`, `diff`, and the DROP + rebuild DDL.

### Patch Changes

- Updated dependencies [bbd40f7]
  - @secondlayer/shared@6.27.0

## 3.9.0

### Minor Changes

- f773a6e: Add `aggregate(spec)` to the typed subgraph table client. `AggregateSpec`/`AggregateResult` infer the result shape from the spec (count/countDistinct as numbers, sum/min/max as lossless strings). SUM/MIN/MAX are restricted to numeric columns at compile time; the `const` type parameter narrows results without `as const`.

### Patch Changes

- Updated dependencies [62e4d90]
  - @secondlayer/shared@6.26.0

## 3.8.0

### Minor Changes

- 321e69c: Add `deliverTestEvent(db, sub)` (exported from `@secondlayer/subgraphs/runtime/emitter`): builds a representative webhook for a subscription's configured format, POSTs it with the same SSRF guard + timeout + signing as a real delivery, and logs a `subscription_deliveries` row with a null `outbox_id` (so it shows under the subscription's deliveries without a queued event). Factors the shared `postToSubscription` transport out of the emitter hot path (behavior unchanged).
- abb689c: Export `TYPE_MAP` (from `@secondlayer/subgraphs/schema`) and `VALID_FILTER_TYPES` (from `@secondlayer/subgraphs/validate`) so consumers can single-source the column-type and filter-type vocab instead of hand-duplicating it.
- 4b88e5c: Add `generateIndexSchema(target, opts)` — emit a typed Prisma/Kysely/Drizzle/JSON-Schema for the public Index domain tables (blocks, decoded events, transactions, stacking, sBTC, BNS, …) from `SOURCE_READ_TYPES`, so a BYO database mirror is fully typed and can't drift from the API. Prisma uses `SOURCE_READ_PKS` for model identity; tables with no read-set primary key (e.g. chain_reorgs) are omitted from Prisma output but emitted by the other targets.
- 1b41df2: Add `generateKyselySchema` (the Kysely arm of codegen, alongside Prisma/Drizzle). Emits per-table interfaces + a `DB` registry keyed by schema-qualified table name, so a BYO database gets fully-typed Kysely query building over decoded subgraph rows. Lossless numeric/bigint as `string`, mirroring the deployed DDL.

### Patch Changes

- 3a7f8a2: Export typed chain-subscription webhook envelopes. `ChainApplyEnvelope`, `ChainReorgRollbackEnvelope`, `ChainReorgOrphanedEntry`, and the `ChainWebhookEnvelope` union are now single-sourced in `@secondlayer/shared` (the subgraphs producer uses them) and re-exported from `@secondlayer/sdk`, so webhook consumers can type the `chain.*.apply` / `chain.reorg.rollback` bodies they receive instead of reading code.
- cb2f803: Make the HTTP (Streams+Index) block source a soft dependency: when `SUBGRAPH_SOURCE=streams-index`, the subgraph processor and chain-trigger evaluator now wrap the HTTP source in a `FallbackBlockSource` that falls back to the Postgres tap per-call if api is unavailable, so the data plane keeps advancing instead of stalling during an api outage/rolling deploy. Mixing taps mid-stream is safe (same canonical chain, forward-only cursor); stateless so it's failover-safe across replicas and resumes the HTTP source transparently once healthy.
- 6e6026d: Fix: an additively-created subgraph table (new table added to an existing subgraph) now gets its UNIQUE constraints, composite indexes, column defaults, and foreign keys — previously the deployer's additive path hand-rolled a bare CREATE TABLE that omitted them, so a handler `upsert` (`ON CONFLICT`) on such a table failed at runtime with "no unique constraint matching the ON CONFLICT specification". The full generator and the additive path now share one `emitTableDDL`/`emitForeignKeyDDL` emitter so they can't drift.
- Updated dependencies [3a7f8a2]
- Updated dependencies [14657ae]
- Updated dependencies [3a57c08]
- Updated dependencies [af82681]
  - @secondlayer/shared@6.25.0

## 3.7.4

### Patch Changes

- 922f14c: Stop booting the subscription delivery plane inside the subgraph processor now that the dedicated subscription-processor service runs it. `startSubgraphProcessor` no longer calls `startSubscriptionPlane()` — it handles subgraph operations, catch-up, and the subgraph-reorg rewind only, while the evaluator, outbox emitter, and chain-reorg rewind live solely in the subscription-processor. Completes the two-deploy extraction (the prior release ran both alongside, made safe by leader election); webhook delivery is now isolated from subgraph indexing.

## 3.7.3

### Patch Changes

- 5b7fccf: Leader-elect the subgraph catch-up driver so the processor can scale out. Catch-up ran on every NOTIFY/poll guarded only by an in-process Set, so 2+ processors double-processed every block (idempotent upserts kept it correct, but with no throughput gain). The NOTIFY/poll/startup paths now share one `runCatchUp()` helper gated on `isCatchUpLeader()` (`SUBGRAPH_CATCHUP_LOCK_KEY`, pinned to the target DB that homes the `subgraphs` table); a newly elected leader runs an immediate catch-up. The in-process Set stays as the within-process guard.
- fd8503b: Co-gate the chain-subscription reorg handler under the evaluator leader lock. `handleChainReorg` rewinds `trigger_evaluator_state.last_processed_block` — the same row the evaluator advances — so on a multi-replica plane it must run only on the elected evaluator leader, else a non-leader reorg rewind races the leader's forward cursor. The reorg poll now wraps the chain-reorg callback in `gateChainReorgOnLeader` (fires only when `isEvaluatorLeader()`); the subgraph-reorg handler stays ungated (idempotent row-deletes).
- 958c883: Support replay/catch-up for chain subscriptions. Replay previously threw for `kind=chain` because it scanned a subgraph's processed table, which chain subs don't have — so a chain receiver that was down past the outbox retry window permanently lost events. Replay now re-runs the pure trigger matcher over the requested canonical block range (reloading blocks off the public Index/Streams clock) and emits fresh apply rows with `is_replay=true` and replay-namespaced dedup keys, so missed deliveries are re-sent without colliding with the original live rows and re-running the same range stays idempotent. Replay never advances `trigger_evaluator_state` — it's historical and must not move the live forward cursor. `emitChainOutbox` now returns the net-inserted count so callers tally genuinely new deliveries.
- b044f39: Leader-elect the chain-trigger evaluator so the real-time subscription plane can scale out. Previously the evaluator ran unconditionally on every replica against one global cursor (N replicas → N× redundant Index fetch+match each tick; correct via `dedup_key`, but a de-facto one-replica cap). The whole loop now runs only on the process holding `SUBSCRIPTION_EVALUATOR_LOCK_KEY`, with the lock pinned to the target DB that homes `trigger_evaluator_state`. Exposes `isEvaluatorLeader()` so the chain-reorg cursor rewind can gate on the same election.
- 250e910: Emit subgraph subscription webhooks for updates and deletes, not just inserts. `emitSubscriptionOutbox` previously skipped any flush write whose op wasn't `insert` and hardcoded the event type to `.created`, so a receiver tracking a mutable row saw it appear then went silent on every transition. The op now maps to a lifecycle verb — `insert → .created`, `update → .updated`, `delete → .deleted` — while the dedup-key format is unchanged so existing `.created` rows stay idempotent across replays.
- f1706c0: Factor the real-time subscription delivery plane (chain-trigger evaluator, outbox emitter, chain-reorg rewind) into `startSubscriptionPlane()` and add a dedicated `subscription-service.ts` entrypoint that boots only that plane. This isolates webhook delivery from subgraph indexing so a crash-looping or CPU-hot subgraph can't stall deliveries, and lets the plane scale out on its own. The subgraph processor still boots the same plane for now (a later two-deploy cutover moves it to the dedicated service). The Streams reorg poll is simplified to a single per-fork callback so each plane runs its own poll — subgraph-reorg rewind in the subgraph processor, chain-subscription rewind in the subscription plane.
- 61ef1d4: Sign every subscription webhook with a universal ed25519 signature, regardless of body format. Previously only the `standard-webhooks` format carried an HMAC; `raw`, `cloudevents`, `trigger`, `cloudflare`, and `inngest` deliveries carried no Secondlayer proof, so a receiver had no way to verify a payload came from us. Each delivery now also gets `webhook-id` + `X-Secondlayer-Signature` (ed25519 over `${webhook-id}.${body}`) + `X-Secondlayer-Signature-KeyId`, signed with a single platform key (`SECONDLAYER_WEBHOOK_SIGNING_PRIVATE_KEY`, falling back to the existing `STREAMS_SIGNING_PRIVATE_KEY`). Body shapes stay format-specific. Receivers verify with the new `verifySecondlayerSignature(rawBody, headers, publicKeyPem)` SDK helper against the published public key — no per-subscription secret. Signing is a no-op when no key is configured, so it is safe to ship before the key is provisioned. Also publishes `@secondlayer/shared/crypto/ed25519` as an importable subpath.
- Updated dependencies [434c947]
- Updated dependencies [eccd246]
- Updated dependencies [61ef1d4]
  - @secondlayer/shared@6.23.0

## 3.7.2

### Patch Changes

- b1366b3: Make the LISTEN/NOTIFY listener split-aware. Export `sourceListenerUrl()` / `targetListenerUrl()` from `@secondlayer/shared/queue/listener` and bind the subscriptions emitter (`subscriptions:new_outbox` / `subscriptions:changed`) to the TARGET DB where those channels fire. Previously the emitter passed no connection string and fell back to `DATABASE_URL`, crashing the subgraph-processor under the active source/target split when `DATABASE_URL` was unset. The subgraph-processor's block/reorg/operation listeners now share the same shared helpers (dedup).
- Updated dependencies [b1366b3]
  - @secondlayer/shared@6.21.0

## 3.7.1

### Patch Changes

- 8c7c24c: Surface the chain/control DB split state so its dormancy in prod is visible, not silent: add `getDbSplitStatus()` (source/target host+db, no credentials) exposed on the API `/status` and `/public/status` responses; extend `assertDbSplit()` to warn on a dormant single-failure-domain in prod and error when a split var is unset with no `DATABASE_URL` fallback (the silent wrong-DB case); wire `assertDbSplit()` into the worker and subgraph-processor entrypoints
- b10a67b: Treat an empty-string SOURCE\_/TARGET_DATABASE_URL (passed through docker-compose as "") as unset in the LISTEN/NOTIFY and subgraph-cache paths — `||` instead of `??` — so single-DB mode falls back to DATABASE_URL instead of crashing the subgraph processor
- Updated dependencies [8c7c24c]
- Updated dependencies [a199aeb]
- Updated dependencies [b10a67b]
  - @secondlayer/shared@6.20.0

## 3.7.0

### Minor Changes

- 56bc457: feat: direct chain-level subscriptions (webhooks on chain events, no subgraph)

  Subscriptions are now polymorphic: a `subgraph` subscription fires on a deployed subgraph's table rows (unchanged), or a new `chain` subscription fires on raw chain events directly — a webhook on a contract / event-type / function-call, or any SIP-010/SIP-009/custom trait — with no subgraph to deploy.

  - SDK: `subscriptions.create({ triggers: [...] })` plus `on.*` trigger builders (`on.contractCall`, `on.ftTransfer`, …). New `ChainTrigger` / `SubscriptionKind` types; `SubscriptionDetail` gains `kind` + `triggers`.
  - Built on the public Index/Streams clock (reuses the subgraph re-point's `PublicApiBlockSource` + matcher); forward-looking (starts at tip, never backfills).
  - Reorg-safe apply/rollback delivery envelope (`chain.{type}.apply` / `chain.reorg.rollback`); per-subscription HMAC signing and all delivery formats reused unchanged.
  - Trait-scoped triggers require the contract registry (`CONTRACT_REGISTRY_ENABLED=true`).

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.16.0

## 3.6.1

### Patch Changes

- 0fbb4fa: Normalize the `contract_call` handler payload's spread event `value` to the decoded canonical (from `raw_value`) — completing source-independent parity for contract_call sources whose matched tx carries print/nft events (the node's serde-tagged `value` is not reproducible from the Index API). Also default stx_transfer `memo` to `""` to match the DB tap. Verified byte-identical across all source types via the golden-diff over real prod blocks.

## 3.6.0

### Minor Changes

- 943ae7b: NFT event handlers now receive `tokenId` decoded from the canonical hex (clean `cvToValue`, e.g. `223n`) instead of the stacks-node's verbose serde-tagged form (`{ UInt: 223 }`). This makes the value source-independent (identical whether the runtime reads the indexer DB or the public Index API) and far friendlier for handler authors. Print event values already decoded this way. Behavior change for NFT `tokenId` shape — reindex NFT subgraphs to pick up the new representation.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.15.0

## 3.5.0

### Minor Changes

- 501e095: Add realtime subgraph row streaming over Server-Sent Events. A new endpoint `GET /api/subgraphs/<name>/<table>/stream` pushes rows as they're indexed (go-forward by default, `?since=<block>` to replay then tail), accepting the same column filters as the list endpoint. The SDK's typed client gains `subgraph.<table>.subscribe(onRow, { where, since })`, which opens the stream and returns an unsubscribe function — a browser-friendly way to react to indexed data live without running a webhook receiver.

## 3.4.0

### Minor Changes

- 948c0d5: Add `in`/`notIn`/`like` filter operators and deterministic multi-column ordering to the subgraph query client. `findMany`/`count` now accept `{ col: { in: [...] }, name: { like: "a%" } }` and `orderBy: [["blockHeight","desc"],["id","asc"]]`. All values are parameterized server-side (`IN ($1,$2,…)`); `in`/`notIn` are comma-encoded over REST so values cannot contain commas.

## 3.3.0

### Minor Changes

- 0c3ba82: Add bring-your-own-database support to subgraphs. Deploy with `sl subgraphs deploy <file> --database-url <postgres-url>` to write a subgraph's schema, handler rows, and serving reads to your own Postgres while the managed pipeline still ingests, decodes, matches, and runs your handler. The connection string is stored encrypted at rest and never returned. Handler writes must be idempotent (insert/upsert); reindex is unavailable on BYO subgraphs (re-deploy to rebuild), and deleting a BYO subgraph never drops the schema in your database.
- 0c3ba82: Add ORM codegen and contract trait discovery.

  `sl subgraphs generate <file> --target prisma|drizzle` emits a typed ORM schema for a subgraph's tables — point it at your BYO database for a fully-typed Prisma/Drizzle client with relations (`@relation` / `relations()`), inferred row types, and FK constraints that mirror the deployed DDL. Kysely is supported via `kysely-codegen` against your database.

  Contract trait discovery adds a contract registry that statically classifies deployed contracts against SIP-009/010/013 (by ABI shape inference and declared `impl-trait`s) and exposes `GET /v1/contracts?trait=sip-010&conformance=declared|inferred|any` to find every conforming contract.

- 0d94c36: Add trait-scoped subgraph sources. A source can target a SIP standard instead of a fixed contract — `{ type: "ft_transfer", trait: "sip-010" }` indexes events across every contract the registry classifies as that standard, including ones deployed later. Token filters match by the asset-identifier's contract; contract_call/print match by contract id; trait composes with other filters. Resolution is as-of-block, so a reindex backfills a contract's full history even if it was classified after deploy. Requires the contract registry to be populated.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.9.0
  - @secondlayer/stacks@2.3.0

## 3.2.1

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/shared@6.4.5
  - @secondlayer/stacks@2.2.1

## 3.2.0

### Minor Changes

- f0b7859: Type `contract_call` arguments from the contract ABI. A `contract_call` source can carry a `const` `abi`; the handler then receives `event.input` — the named, decoded function arguments typed from the ABI (camelCase keys, `uint128` → `bigint`, `buff` → `Uint8Array`, tuples/optionals/responses shaped per the ABI). The positional `event.args` is kept for back-compat. Sources without an `abi` are unchanged.

## 3.1.0

### Minor Changes

- b9cc82e: Type print `event.data` per topic. A `print_event` source can declare a `prints` map (`{ [topic]: { [field]: ColumnType } }`); the handler's `event` then becomes a discriminated union keyed by `topic` with `event.data` typed per topic (same column-type vocab as `schema` — `"uint"` → `bigint`, `"principal"` → `string`, nested → `"jsonb"`). Sources without `prints` keep the untyped `Record<string, unknown>` data. Type-level only — no runtime change.

## 3.0.0

### Major Changes

- fc94993: Typed subgraph handlers. `event` is now inferred from each source's `type` (e.g. a `print_event` source gives `event.topic: string`, an `ft_transfer` source gives `event.amount: bigint`), and `ctx` is typed against the schema — table names and row columns in `ctx.insert`/`update`/`upsert`/etc. are checked. Removes the need for `event as {...}` casts.

  BREAKING: handler `event` and `ctx` are now strictly typed, so existing handlers may surface new type errors (usually real shape mismatches). No runtime behavior changes.

## 2.0.9

### Patch Changes

- aad48bc: Compute schema hashes with node crypto instead of Bun.hash so the node-runtime CLI can run `sl subgraphs inspect`

## 2.0.8

### Patch Changes

- d304339: `SubgraphFilterSchema` is now `.strict()`, so unknown fields inside a `sources: {}` entry (most commonly a mis-placed `startBlock`) error at validate time instead of being silently dropped. `startBlock` is only valid at the top level of `defineSubgraph()`.

## 2.0.7

### Patch Changes

- a852994: Match `print_event` sources whose payload stores the contract under `contract_id` (in addition to `contract_identifier`). Mirrors the streams query's dual-shape lookup. Without this, every `print_event` subgraph with a `contractId` filter silently indexed 0 rows for the newer `contract_event` payload shape.

## 2.0.6

## 2.0.5

## 2.0.4

## 2.0.3

### Patch Changes

- 69ef11a: subgraph deploy: detect handler-only changes, add ContractCallEvent type, remove version override flag
- Updated dependencies:
  - @secondlayer/shared@6.4.2

## 2.0.2

### Patch Changes

- fc8f486: Housekeeping polish:

  - Dropped fictitious typed-key prefixes (`sk-sl_streams_…`, `sk-sl_index_…`) from marketing copy + sandbox placeholder. Real keys are generic `sk-sl_…`; scoped prefixes were doc fiction.
  - Index rate-limit 429 for free tier now returns `{required_tier, upgrade_url}` so blocked users know how to unblock.
  - `sl subgraphs status <name> --watch` polls every 2s, clearing screen between snapshots, exits cleanly when synced.
  - `standard-webhooks.ts` docstring clarified that only `.created` is emitted in v1; `.updated`/`.deleted` are deferred.
  - T8.6 `sl subgraphs logs` deferred — needs server-side log storage.
  - T8.3 broken tenant URL strip is `[infra]`, tracked in ops backlog.

- Updated dependencies:
  - @secondlayer/shared@6.4.1

## 2.0.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.3.5

## 2.0.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.0.0

## 1.3.4

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@5.0.1

## 1.3.3

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@5.0.0
  - @secondlayer/stacks@2.0.1

## 1.3.2

### Patch Changes

- 1a3a80d: Harden tenant runtime environment injection, subgraph operation cleanup, subscription scoping, and destructive CLI error handling.
- Updated dependencies [1a3a80d]
  - @secondlayer/shared@4.3.3

## 1.3.1

### Patch Changes

- [`230e4cf`](https://github.com/ryanwaits/secondlayer/commit/230e4cf8ad8c3a7da9a39226a7cab8ac6c621b5d) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Reset reindex health counters for fresh reindexes and flush event/error totals during long reindex and backfill operations.

## 1.3.0

### Minor Changes

- Run durable subgraph reindex and backfill operations from the tenant processor, including claim, cancel, heartbeat, stale-lock recovery, and legacy resume handling.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.3.0

## 1.2.2

### Patch Changes

- Make subgraph reindex batch sizing tenant-plan aware so Hobby runtimes use low-memory bounds while paid and default runtimes retain standard throughput.

## 1.2.1

### Patch Changes

- [`4462afd`](https://github.com/ryanwaits/secondlayer/commit/4462afded306504a9cac1bf4559333bf3d79e6d8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Stabilize subgraph deploys by importing generated handlers through file URLs,
  evaluating bundled subgraphs from temporary modules instead of data URIs, and
  adding a CLI deploy dry-run preview. ABI scaffolding now reports the actual
  Secondlayer node source and fails quickly when contract fetches are unavailable.

## 1.2.0

### Minor Changes

- Move typed trigger helpers from `@secondlayer/stacks/triggers` to `@secondlayer/subgraphs/triggers`.

  `@secondlayer/stacks` no longer exports `./triggers` and no longer depends on `@secondlayer/subgraphs`.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@2.0.0
  - @secondlayer/shared@4.1.1

## 1.1.0

### Minor Changes

- Runtime hardening: SSRF v6 blocking, deterministic replay IDs, claim lock on dispatch, atomic circuit-breaker increments, decrypt errors surfaced to callers, matcher boot retry, bigint matcher support, standard-webhooks timestamp on dispatch.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.0.0
  - @secondlayer/stacks@1.0.1

## 1.0.0

### Major Changes

- [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Declaring stable (1.0) ahead of subscription emission work (Sprint 3). No API changes in this release; major bundles the break point for subscription wiring that lands next sprint.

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

- [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Multi-format dispatch + `sl create subscription` scaffolder.

  - `@secondlayer/subgraphs`: 5 new format builders — Inngest events API, Trigger.dev v3 task trigger, Cloudflare Workflows, CloudEvents 1.0 structured JSON, and raw. The emitter dispatches on `subscription.format`; unknown values fall back to `standard-webhooks` with a warning log.
  - `@secondlayer/cli`: `sl create subscription <name> --runtime <inngest|trigger|cloudflare|node>` scaffolds a runtime-specific receiver project (package.json + src + README + tsconfig), then provisions the subscription via the SDK and writes the one-time signing secret into `.env`. Templates live at `packages/cli/templates/subscriptions/<runtime>/` and ship in the npm tarball.

- [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Replay + DLQ + MCP subscription tools.

  - `@secondlayer/subgraphs`: new `replaySubscription({ accountId, subscriptionId, fromBlock, toBlock })` re-enqueues historical rows as outbox entries marked `is_replay=TRUE`. Emitter claims batches 90/10 live vs replay so replays never starve live deliveries.
  - `@secondlayer/sdk`: `sl.subscriptions.replay(id, range)`, `recentDeliveries(id)`, `dead(id)`, `requeueDead(id, outboxId)`.
  - `@secondlayer/mcp`: 7 new subscription tools — `subscriptions_list|get|create|update|delete|replay|recent_deliveries`. Restart MCP clients after upgrade so the tool cache refreshes.
  - Dashboard subscription detail: replay dialog (block range prompt) + DLQ tab listing dead rows with one-click requeue.
  - API: `POST /api/subscriptions/:id/replay`, `GET .../dead`, `POST .../dead/:outboxId/requeue`.

- [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Subscription emitter lands — the end-to-end delivery loop.

  - `SubgraphContext.flush()` now returns a `FlushManifest` describing every write. Existing callers ignoring the return value keep working.
  - `emitSubscriptionOutbox()` runs inside the block-processor transaction: matches each write against active subscriptions, inserts outbox rows (bulk `INSERT ... ON CONFLICT DO NOTHING` on `(subscription_id, dedup_key)` for idempotent replays). Bypassed when `SECONDLAYER_EMIT_OUTBOX=false`.
  - `startEmitter()` boots alongside `startSubgraphProcessor`. `LISTEN subscriptions:new_outbox` + `LISTEN subscriptions:changed`, `FOR UPDATE SKIP LOCKED LIMIT 50` batch claim, per-sub in-memory concurrency semaphore (default 4), HTTP dispatch via Standard Webhooks format with AbortSignal timeout, `subscription_deliveries` attempt log truncated to 8KB. Circuit breaker trips at 20 consecutive failures → sub `paused`. Backoff 30s → 2m → 10m → 1h → 6h → 24h → 72h. Retention sweep hourly.
  - Dashboard subscription detail page polls the last 100 deliveries every 5s.
  - Emitter requires session-mode PG connection — pgbouncer transaction mode breaks the persistent LISTEN. Document in migration guide.

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`8f2d720`](https://github.com/ryanwaits/secondlayer/commit/8f2d72038c28aca7bd91efb4b0c93f72bac469d3), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8), [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64)]:
  - @secondlayer/shared@3.0.0
  - @secondlayer/stacks@1.0.0

## 1.0.0-beta.3

### Minor Changes

- Replay + DLQ + MCP subscription tools.

  - `@secondlayer/subgraphs`: new `replaySubscription({ accountId, subscriptionId, fromBlock, toBlock })` re-enqueues historical rows as outbox entries marked `is_replay=TRUE`. Emitter claims batches 90/10 live vs replay so replays never starve live deliveries.
  - `@secondlayer/sdk`: `sl.subscriptions.replay(id, range)`, `recentDeliveries(id)`, `dead(id)`, `requeueDead(id, outboxId)`.
  - `@secondlayer/mcp`: 7 new subscription tools — `subscriptions_list|get|create|update|delete|replay|recent_deliveries`. Restart MCP clients after upgrade so the tool cache refreshes.
  - Dashboard subscription detail: replay dialog (block range prompt) + DLQ tab listing dead rows with one-click requeue.
  - API: `POST /api/subscriptions/:id/replay`, `GET .../dead`, `POST .../dead/:outboxId/requeue`.

## 1.0.0-beta.2

### Minor Changes

- Multi-format dispatch + `sl create subscription` scaffolder.

  - `@secondlayer/subgraphs`: 5 new format builders — Inngest events API, Trigger.dev v3 task trigger, Cloudflare Workflows, CloudEvents 1.0 structured JSON, and raw. The emitter dispatches on `subscription.format`; unknown values fall back to `standard-webhooks` with a warning log.
  - `@secondlayer/cli`: `sl create subscription <name> --runtime <inngest|trigger|cloudflare|node>` scaffolds a runtime-specific receiver project (package.json + src + README + tsconfig), then provisions the subscription via the SDK and writes the one-time signing secret into `.env`. Templates live at `packages/cli/templates/subscriptions/<runtime>/` and ship in the npm tarball.

## 1.0.0-beta.1

### Minor Changes

- Subscription emitter lands — the end-to-end delivery loop.

  - `SubgraphContext.flush()` now returns a `FlushManifest` describing every write. Existing callers ignoring the return value keep working.
  - `emitSubscriptionOutbox()` runs inside the block-processor transaction: matches each write against active subscriptions, inserts outbox rows (bulk `INSERT ... ON CONFLICT DO NOTHING` on `(subscription_id, dedup_key)` for idempotent replays). Bypassed when `SECONDLAYER_EMIT_OUTBOX=false`.
  - `startEmitter()` boots alongside `startSubgraphProcessor`. `LISTEN subscriptions:new_outbox` + `LISTEN subscriptions:changed`, `FOR UPDATE SKIP LOCKED LIMIT 50` batch claim, per-sub in-memory concurrency semaphore (default 4), HTTP dispatch via Standard Webhooks format with AbortSignal timeout, `subscription_deliveries` attempt log truncated to 8KB. Circuit breaker trips at 20 consecutive failures → sub `paused`. Backoff 30s → 2m → 10m → 1h → 6h → 24h → 72h. Retention sweep hourly.
  - Dashboard subscription detail page polls the last 100 deliveries every 5s.
  - Emitter requires session-mode PG connection — pgbouncer transaction mode breaks the persistent LISTEN. Document in migration guide.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@3.0.0-beta.2

## 1.0.0-alpha.0

### Major Changes

- Declaring stable (1.0) ahead of subscription emission work (Sprint 3). No API changes in this release; major bundles the break point for subscription wiring that lands next sprint.

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2)]:
  - @secondlayer/shared@3.0.0-alpha.0
  - @secondlayer/stacks@1.0.0-alpha.0

## 0.11.8

### Patch Changes

- Updated dependencies [[`ebea60d`](https://github.com/ryanwaits/secondlayer/commit/ebea60da47f6fd12d1052166aa929951f5a0cb2b), [`7567649`](https://github.com/ryanwaits/secondlayer/commit/756764942865fbcc6d98608861abfbda2e175a86), [`26c090c`](https://github.com/ryanwaits/secondlayer/commit/26c090ce6290ddc5cf42ea8b72e87e80c1a3e786), [`416f7c4`](https://github.com/ryanwaits/secondlayer/commit/416f7c4a53bcc7c96362f23c19e9b715622819d7), [`2605a4f`](https://github.com/ryanwaits/secondlayer/commit/2605a4fb3b558c942cddef2955709088f1c67450)]:
  - @secondlayer/shared@2.0.0

## 0.11.7

### Patch Changes

- Updated dependencies [[`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50), [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01), [`696124e`](https://github.com/ryanwaits/secondlayer/commit/696124e115dc64d88eede394bbf422eb9a514849)]:
  - @secondlayer/shared@1.1.0
  - @secondlayer/stacks@0.3.0

## 0.11.6

### Patch Changes

- [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Server-side subgraph bundler + source capture, mirroring the workflows authoring loop.

  - **API**: new `POST /api/subgraphs/bundle` runs `bundleSubgraphCode` from `@secondlayer/bundler` and returns `{ name, version, sources, schema, handlerCode, sourceCode, bundleSize }`. `BundleSizeError → 413`, other failures → 400 with `code: "BUNDLE_FAILED"`. New `GET /api/subgraphs/:name/source` returns the original TypeScript source for deployed subgraphs, or a `readOnly` payload for rows predating the migration. `POST /api/subgraphs` now threads `sourceCode` through `deploySchema` so the original source is persisted on deploy.
  - **SDK**: new `subgraphs.bundle({ code })` and `subgraphs.getSource(name)` methods + `BundleSubgraphResponse` / `SubgraphSource` types.
  - **shared**: migration `0031_subgraph_source_code` adds `source_code TEXT NULL` to the `subgraphs` table; `registerSubgraph` upsert + `DeploySubgraphRequest` schema both accept an optional `sourceCode` field (max 1MB).
  - **subgraphs**: `deploySchema()` accepts `sourceCode` in its options and forwards it to `registerSubgraph`.

  Unlocks the next wave of the chat authoring loop (read/edit/deploy/tail subgraphs in a session).

- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7), [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689), [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f)]:
  - @secondlayer/shared@1.0.0

## 0.11.5

### Patch Changes

- record errors to total_errors/last_error during reindex block processing

## 0.11.4

### Patch Changes

- fix: use delete instead of undefined assignment for internal metadata keys to prevent them appearing as SQL columns

## 0.11.3

### Patch Changes

- fix \_tx_id attribution: capture at insert time instead of flush time to prevent cross-tx misattribution within a block

## 0.11.2

### Patch Changes

- fix schema diff false positives from JSONB key reordering; hot-reload handler code after redeploy; handle bigint in jsonb serialization

- Updated dependencies []:
  - @secondlayer/shared@0.12.2

## 0.11.1

### Patch Changes

- fix(subgraphs): complete accountId migration across deployer, marketplace, ownership

  Removes remaining apiKeyId fallbacks introduced in the Sprint 1 account-scoping change:

  - deployer.ts: getSubgraph lookup no longer falls back to apiKeyId
  - marketplace.ts: fork collision check and schema prefix use accountId
  - ownership.ts: assertSubgraphOwnership checks account_id instead of api_key_id
  - deleteSubgraph: uses accountId parameter consistently

- Updated dependencies []:
  - @secondlayer/shared@0.12.1

## 0.11.0

### Minor Changes

- feat(subgraphs): smart deploy — auto-versioning, auto-reindex, schema diff

  - System now owns versioning: patch auto-increments on every deploy (1.0.0 → 1.0.1); use --version flag for intentional bumps
  - Breaking schema changes auto-trigger reindex — no --reindex flag needed
  - Deploy output shows schema diff (added tables/columns, breaking changes, new version)
  - version field removed from schema hash so version bumps don't look like schema changes
  - --force flag skips reindex confirmation prompt
  - Handler code persisted in DB so container restarts don't break in-flight reindexes (migration 0029)

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.12.0

## 0.10.0

### Minor Changes

- feat(subgraphs): account-wide subgraph scoping

  Subgraphs are now scoped at the account level rather than per API key. Any API key on the same account can deploy and update the same named subgraph without creating duplicates. Includes migration 0028 which adds `account_id` to the subgraphs table and renames existing PG schemas to use account prefix instead of key prefix.

  **Breaking for self-hosted:** Run migration 0028 before deploying. Stop the subgraph processor before running the migration (it renames live PG schemas).

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.11.0

## 0.9.5

### Patch Changes

- fix(subgraphs): parse JSONB string for function_args before array check

  postgres.js returns JSONB columns as JSON-encoded strings rather than parsed JavaScript objects. The function_args decoder was calling Array.isArray() on a string and always returning [], causing args_json to be empty for every indexed contract call. Now correctly parses the string before the array check.

## 0.9.4

### Patch Changes

- fix(subgraphs): expose resultHex in contract_call handler payload

  Adds `resultHex` (raw hex string) to the contract_call event payload so handlers can store the unmodified transaction result. Previously only the decoded Clarity object was available, causing `String(result)` to produce `[object Object]`.

  fix(indexer): normalize Hiro API function_args to hex strings

  Parser fallback now extracts `.hex` from `{hex,repr,name,type}` objects returned by the Hiro API, ensuring function_args are stored as hex strings consistently across all backfill sources.

## 0.9.3

### Patch Changes

- Allow ComputedValue callbacks to return unknown so existing record field access doesn't need casts

## 0.9.2

### Patch Changes

- Narrow ComputedValue type so patchOrInsert callback params are inferred without explicit annotation

## 0.9.0

### Minor Changes

- 885662d: feat(subgraphs): named-object sources with SubgraphFilter discriminated union

  Breaking: sources changed from `SubgraphSource[]` to `Record<string, SubgraphFilter>`. Handler keys are now source names, not derived sourceKey strings. Event data auto-unwrapped via cvToValue. New context methods: patch, patchOrInsert, formatUnits, aggregates.

### Patch Changes

- Updated dependencies [885662d]
  - @secondlayer/shared@0.10.1

## 0.8.1

### Patch Changes

- Fix phantom gaps caused by adaptive batch sizing: batchEnd now uses the actual prefetched range instead of the potentially resized batchSize.

## 0.8.0

### Minor Changes

- Deploy-resilient reindexing: abort support, auto-resume on startup, graceful shutdown, and `sl subgraphs stop` command.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.10.0

## 0.7.3

### Patch Changes

- Cache compiled regex patterns in source matcher, use pg_stat estimates instead of COUNT(\*) for row count warnings.

## 0.7.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.9.0

## 0.7.1

### Patch Changes

- e274333: fix(subgraphs): use highest_seen_block ceiling and add startBlock support
- Updated dependencies [e274333]
  - @secondlayer/shared@0.8.1

## 0.7.0

### Minor Changes

- [`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Add subgraph gap detection, tracking, and backfill across runtime, API, SDK, and CLI

### Patch Changes

- Updated dependencies [[`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757)]:
  - @secondlayer/shared@0.8.0

## 0.6.0

### Minor Changes

- Batch block fetching with adaptive sizing and prefetch pipeline for 15-18x faster subgraph catch-up. Batch INSERT statements on flush. Non-destructive backfill support. Increase default DB connection pool to 20.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.7.1

## 0.5.7

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.7.0

## 0.5.6

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.6.0
  - @secondlayer/stacks@0.2.2

## 0.5.5

### Patch Changes

- Migrate all zod imports from v3 compat layer to zod/v4 and fix type errors.

- Updated dependencies []:
  - @secondlayer/shared@0.5.1

## 0.5.4

### Patch Changes

- Export template registry from subgraphs package.

## 0.5.3

### Patch Changes

- fix(subgraphs): fix Zod v4 type cast in validate.ts
  chore(sdk): remove dangling ./contracts export

## 0.5.2

### Patch Changes

- Coerce numeric columns to BigInt in findOne/findMany results so arithmetic works correctly in handlers.

## 0.5.1

### Patch Changes

- CLI: bundle updated SDK with query response unwrap fix. Subgraphs: use NUMERIC for uint/int columns to handle Clarity values > bigint max.

## 0.5.0

### Minor Changes

- 4b716bd: Rename "views" product to "subgraphs" across entire codebase. Package `@secondlayer/views` is deprecated in favor of `@secondlayer/subgraphs`. All types, functions, API routes, CLI commands, and DB tables renamed accordingly.

### Patch Changes

- Updated dependencies [4b716bd]
  - @secondlayer/shared@0.5.0

## 0.3.0

### Minor Changes

- Add trigram search support for full-text indexed queries. Add contract-deployments reference subgraph. Fix contractId resolution in deployment handler. Replace string-matching error detection with typed guard functions.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.4.0
  - @secondlayer/stacks@0.2.0

## 0.2.4

### Patch Changes

- Updated dependencies [48e42ba]
- Updated dependencies [a070de2]
  - @secondlayer/shared@0.3.0
  - @secondlayer/stacks@0.1.0

## 0.2.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.4
  - @secondlayer/shared@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.3
  - @secondlayer/shared@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.2
  - @secondlayer/shared@0.2.1

## 0.2.0

### Minor Changes

- Add @secondlayer/subgraphs - Subgraph definition, validation, schema generation, and deployment for materialized blockchain subgraphs
