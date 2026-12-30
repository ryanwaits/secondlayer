# @secondlayer/sdk

## 21.7.2

### Patch Changes

- Updated dependencies [0de32e7]
  - @secondlayer/subgraphs@9.0.0

## 21.7.1

### Patch Changes

- 9e5a74e: Surface API `details.hint` on `AuthError`, add hosted guidance to loopback transport errors (including Streams), distinguish trial/invalid/missing credentials in `secondlayer whoami`, make `context` and `doctor` diagnostics hosted-aware, and add `--asset-identifier` and `--fields` parity to `secondlayer index ft-transfers` (plus `--fields` on `nft-transfers` and `events`).
- 0a89f83: Fix fact count heading in `AGENTS.md` (six facts, matching sections 1–6).
- d1fee20: Emit nested `{ tuple: { ... } }` print schemas in `subgraphs create` / `add --from-contract`, fall back to contract ABI sources (SIP-010, SIP-009, or public `contract_call` functions) in `subgraphs add` when a contract has no print events, omit nested `package.json` generation in `subgraphs scaffold` inside existing projects, support `order` (`asc` | `desc`) on `index.contractCalls.list`, clarify `ctx.upsert` `uniqueKeys` JSDoc, and replace the ES private `#code` field on `BaseError` so emitted `.d.ts` files compile without `skipLibCheck`.
- Updated dependencies [9e5a74e]
- Updated dependencies [f1d8990]
- Updated dependencies [d1fee20]
- Updated dependencies [7c0e15b]
  - @secondlayer/shared@23.7.3
  - @secondlayer/subgraphs@8.8.3
  - @secondlayer/stacks@7.4.3

## 21.7.0

### Minor Changes

- 9f23f4f: Add `--dedicated` flag to `secondlayer subgraphs deploy` and `placement` option on `subgraphs.deploy(...)` to request dedicated per-account stack placement (`?placement=dedicated`), and format shared-tier limit errors (`SHARED_SUBGRAPH_LIMIT`, `SHARED_BACKFILL_LIMIT`, `SHARED_PURE_HANDLER_REQUIRED`) with a `--dedicated` next-step hint.

### Patch Changes

- Updated dependencies [4442649]
- Updated dependencies [12d3cd6]
  - @secondlayer/subgraphs@8.8.0
  - @secondlayer/shared@23.6.0

## 21.6.0

### Minor Changes

- bcfbe95: Add `decodeStateWrite(row)`: decodes a state write by key kind into a map entry, data var, token balance or supply, NFT owner, account nonce or STX balance, and returns `{ kind: "other" }` for chain bookkeeping and malformed rows.

### Patch Changes

- Updated dependencies [bcfbe95]
  - @secondlayer/shared@23.5.1

## 21.5.0

### Minor Changes

- 19d814f: `index.principals.contracts(principal)` lists the contracts that store state keyed by a principal: map keys that contain it and token balances it owns, with the first and last block that wrote them and the write count.

## 21.4.0

### Minor Changes

- 977a709: `index.state.list` and `walk` read a contract's current state: the latest value of every key, optionally for one `principal` and as of `atHeight`. Map keys whose latest write is a delete are omitted.

## 21.3.0

### Minor Changes

- 24e05d9: `index.stateWrites.list` and `walk` take `principal`: with `contractId`, only that contract's map entries keyed by the principal and its token balances in the contract.

### Patch Changes

- Updated dependencies [f6a709e]
  - @secondlayer/shared@23.5.0

## 21.2.0

### Minor Changes

- f4a3ff2: Webhooks gain the pause reason `plan` and the health `paused_plan`: a hosted webhook that reads contract state pauses when the account's Contract state plan ends. A plan pause is never counted as a down receiver. Shared adds `pauseStateWebhooksForPlan` and `accounts.plan_lapse_pending_at`. The SDK doctor reports the `plan` issue with the resubscribe and resume steps, and the CLI names it.
- 09a59cb: `TransactionProof` gains optional `tx_status`: the transaction's result as the Index recorded it. `verifyTransactionProof` does not verify it; the proof binds the transaction, not its result.

### Patch Changes

- Updated dependencies [46289fa]
- Updated dependencies [f4a3ff2]
  - @secondlayer/subgraphs@8.6.0
  - @secondlayer/shared@23.4.0

## 21.1.0

### Minor Changes

- 79e6936: Hosted webhooks and subgraphs on contract state need the Contract state plan: exports `STATE_TRIGGER_TYPES` and `hasStateTrigger`, the SDK throws `ContractStatePlanRequiredError` on the 402, and the CLI prints the upgrade link.
- 6c4a228: Print schemas group prints by `action` when the tuple has no `topic`, and each entry carries `discriminant: "topic" | "action"`. `subgraphs create --from-contract` writes typed `where: { action }` sources for those contracts instead of a catch-all table.

### Patch Changes

- Updated dependencies [79e6936]
- Updated dependencies [6c4a228]
  - @secondlayer/shared@23.3.0
  - @secondlayer/subgraphs@8.5.0

## 21.0.0

### Major Changes

- 9cfba4c: Archive blocks, transactions and events are free and need no account. `state_writes` partitions need the Contract state plan: other accounts get 402 `contract_state_plan_required`, and `secondlayer bootstrap` and `repair` skip them with one line. The SDK drops `archive.quote()` and its price fields, and `archive.fetch()` works without a key. The CLI stops quoting, prices and credit hints for archive fetches. The unused `archive_fetches` table and its types are removed from `@secondlayer/shared`.

### Patch Changes

- Updated dependencies [9cfba4c]
- Updated dependencies [7cc96c2]
  - @secondlayer/shared@23.1.0

## 20.6.1

### Patch Changes

- Updated dependencies [b908b4a]
- Updated dependencies [142e82c]
- Updated dependencies [e8bd9bf]
- Updated dependencies [1fe93fb]
  - @secondlayer/shared@23.0.0
  - @secondlayer/subgraphs@8.4.0

## 20.6.0

### Minor Changes

- 29a7a3d: `POST /v1/webhooks/simulate` runs chain triggers over up to 1,000 past blocks with the live matcher and returns the `chain.<type>.apply` envelopes they would have produced, without creating a webhook or sending anything. `sl.webhooks.simulate()` and `secondlayer webhooks simulate --trigger <json> [--from <h> --to <h> | --recent <n>] [--limit <n>] [--json]` call it. `@secondlayer/subgraphs/runtime/simulate` exports the matcher run, and `@secondlayer/shared/schemas/webhooks` exports the request schema and result types.

### Patch Changes

- 243a4f9: Credit packs now include $250 and $500, for `secondlayer credits buy --pack` and `secondlayer credits refill --pack`. Auto-refill checks every 2 minutes and retries a declined card once before turning off.
- Updated dependencies [c309cbf]
- Updated dependencies [1155626]
- Updated dependencies [962f4a3]
- Updated dependencies [e1652ee]
- Updated dependencies [29a7a3d]
  - @secondlayer/shared@22.1.0
  - @secondlayer/subgraphs@8.3.0

## 20.5.6

### Patch Changes

- 3637efd: Removed the `./insights`, `./insights/thresholds` and `./schemas/insights` exports from `@secondlayer/shared`. The webhook doctor thresholds now live at `@secondlayer/shared/webhooks/thresholds`. The subgraphs runtime no longer runs the insights loop.
- Updated dependencies [3637efd]
  - @secondlayer/shared@22.0.0
  - @secondlayer/subgraphs@8.2.1

## 20.5.5

### Patch Changes

- 827e948: `IndexReorg` gains optional `old_block_hash`, the header hash of the abandoned tip.
- 4beff0a: Bitcoin consumers poll `chain=bitcoin` reorgs and keep the `btc:` cursor tag on rewind. `events.replay` returns the last completed dump file when aborted and polls reorgs on idle pages. `decode` throws on unknown event types, etag caches are scoped per credential, and `desc:` cursors are checked for backward movement.
- b765402: `verifyTransactionProof` checks `block_height` against the header's chain length and compares hex fields case-insensitively.
- 80fbab4: Route all remaining read path segments through `seg()` and validate integer path parameters.
- Updated dependencies [e00d6fb]
- Updated dependencies [0d98700]
- Updated dependencies [4116846]
- Updated dependencies [c58c7b7]
- Updated dependencies [0087bec]
  - @secondlayer/shared@21.0.2
  - @secondlayer/subgraphs@8.1.25
  - @secondlayer/stacks@7.2.3

## 20.5.4

### Patch Changes

- ce98108: Streams subscribe and subgraph polling share one abortable sleep.

## 20.5.3

### Patch Changes

- c8a2eae: Point the README's docs link at the consolidated Subgraphs page.
- Updated dependencies [c8a2eae]
- Updated dependencies [c8a2eae]
- Updated dependencies [7c197dc]
  - @secondlayer/shared@21.0.1
  - @secondlayer/subgraphs@8.1.23

## 20.5.2

### Patch Changes

- Updated dependencies
- Updated dependencies [61f2a1b]
- Updated dependencies [61f2a1b]
- Updated dependencies [4d936ab]
  - @secondlayer/shared@21.0.0
  - @secondlayer/subgraphs@8.1.22

## 20.5.1

### Patch Changes

- Updated dependencies [489bc9e]
- Updated dependencies [b8f416c]
- Updated dependencies [2d0d724]
- Updated dependencies [3861f9b]
- Updated dependencies
  - @secondlayer/shared@20.0.0
  - @secondlayer/stacks@7.2.2
  - @secondlayer/subgraphs@8.1.21

## 20.5.0

### Minor Changes

- 96e8867: Contract state rows carry `decoded`: the map key and written value as JSON beside the Clarity hex.

### Patch Changes

- Updated dependencies [a123f99]
- Updated dependencies [809b20e]
- Updated dependencies [123c278]
  - @secondlayer/shared@19.5.0
  - @secondlayer/subgraphs@8.1.20

## 20.4.0

### Minor Changes

- bb1a0c1: Webhook deliveries page with `next_cursor` and filter by `txId`, `fromHeight` and `toHeight`; each attempt keeps its tx, block and event index for 30 days.

### Patch Changes

- Updated dependencies [bb1a0c1]
  - @secondlayer/shared@19.4.0
  - @secondlayer/subgraphs@8.1.19

## 20.3.0

### Minor Changes

- 459eef5: `webhooks.list({ limit, offset })` pages your webhooks (up to 200 a page), and `webhooks.listAll()` reads every one. `list()` alone still returns the first 50.

### Patch Changes

- Updated dependencies [0204a37]
  - @secondlayer/shared@19.2.1

## 20.2.0

### Minor Changes

- 65bb039: `contracts.get(id, { includeSource: true })` returns the contract's deployed Clarity source as `source`, with no Stacks node involved. `ContractSummary` gains `classified_at` and `source`.

## 20.1.2

### Patch Changes

- 27b9b09: Runes and print-schema docs match hosted: Runes is live on hosted, and print-schema reads are keyless only on a loopback self-host.

## 20.1.1

### Patch Changes

- be2a69b: Describe Index as decoded, Streams as exactly what the node emitted, and the five VM types as contract state.

## 20.1.0

### Minor Changes

- 9600643: Add `trigger.nestedContractCall`, `trigger.varSet`, `trigger.mapSet`, `trigger.mapInsert` and `trigger.mapDelete`, so webhooks can fire on Clarity state changes without hand-written trigger objects.

### Patch Changes

- Updated dependencies [9600643]
  - @secondlayer/shared@19.1.0

## 20.0.0

### Major Changes

- e7cde08: Removes unused exports: the coverage receipt, sealer, runner, queue, repair and deep-verify helpers, and the runtime isolate, embedded-migration, upgrade and status helpers. Decoded row shapes no longer carry `source_cursor`, which always equalled `cursor`; read `cursor` instead.

### Patch Changes

- Updated dependencies [2cd6b34]
- Updated dependencies [22c0320]
- Updated dependencies [e7cde08]
  - @secondlayer/stacks@7.2.0
  - @secondlayer/shared@19.0.0
  - @secondlayer/subgraphs@8.1.15

## 19.0.2

### Patch Changes

- Updated dependencies [edd8a2d]
- Updated dependencies [4d2c815]
- Updated dependencies [e68a8e5]
- Updated dependencies [850de0b]
- Updated dependencies [7cec65b]
  - @secondlayer/shared@18.0.0
  - @secondlayer/subgraphs@8.1.12

## 19.0.1

### Patch Changes

- fe2dd1a: `max_fee` on sBTC deposits is filled for v2 deposits too. Their Bitcoin script holds only a hash, so the value is found by matching that hash against the deposit's recipient. v1 and v2 are told apart per deposit, with no activation height.

## 19.0.0

### Major Changes

- 753b610: Contract-call `result` keeps the response branch: `(ok u6009)` decodes to `{ ok: "6009" }` and `(err u6009)` to `{ err: "6009" }` (both used to be `"6009"`). Applies to `IndexContractCall.result` and `IndexTransaction.contract_call.result`; non-response results are unchanged. Breaking: code that read the bare unwrapped value must read `.ok` / `.err`.

### Minor Changes

- 595597c: Streams events have one payload shape at every height. `print` and nft payloads always carry `raw_value` (`0x` hex; legacy `value` is deprecated and kept only where stored), `stx_transfer.memo` is always `0x` hex or `null` (Index too), and `stx_lock` carries `contract_identifier`, its PoX contract. New `normalizeMemoHex`, `clarityHexOf`, `mainnetPoxContractAt` and `isPoxContractId` helpers. Subgraph `stx_transfer` handlers get `memo` as `0x` hex or `""`.

### Patch Changes

- db9c167: `btc_confirmations` on sBTC withdrawals counts to the current Bitcoin tip. It used to freeze once the sweep passed the settlement reorg-watch depth. An accepted withdrawal's detail is no longer immutably cached, since its confirmations keep growing.
- Updated dependencies [100e46d]
- Updated dependencies [b2d462f]
- Updated dependencies [3130a28]
- Updated dependencies [4147591]
- Updated dependencies [595597c]
  - @secondlayer/shared@17.1.0
  - @secondlayer/subgraphs@8.1.11

## 18.0.0

### Major Changes

- ae54b39: Remove the dedicated PoX-4 decoder and `/v1/index/stacking`. The SDK drops `index.stacking` and its `IndexStackingAction`/`Stacking*` types, the CLI drops `secondlayer index stacking`, and shared drops `isPox4DecoderEnabled`, the `POX4_DECODER_ENABLED` flag and the `pox4_calls` table types (migration 0206 drops the table). pox-4 is retired; read its history from `/v1/index/contract-calls?contract_id=SP000000000000000000002Q6VF78.pox-4` or Streams filtered by that `contract_id`.

### Patch Changes

- Updated dependencies [ae54b39]
- Updated dependencies [e30852f]
  - @secondlayer/shared@17.0.0
  - @secondlayer/subgraphs@8.1.10

## 17.0.0

### Major Changes

- fb999c2: sBTC deposits carry `recipient`, `fee` and `max_fee`. `recipient` is the Stacks principal the deposit minted sBTC to; before, the deposit's `sender` was always null. Breaking: the `sbtc_deposit` trigger and `on.sbtcDeposit` filter on `recipient` (was `sender`) and drop `requestId`; the deposit webhook payload drops `request_id`; `IndexSbtcDeposit` replaces `sender` and `recipient_btc_*` with `recipient`, `fee` and `max_fee`, and `sbtc.deposits.list` filters on `recipient`.

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/shared@16.0.0
  - @secondlayer/stacks@7.0.0
  - @secondlayer/subgraphs@8.1.9

## 16.4.0

### Minor Changes

- 1fa7ef7: Consume and walk loops no longer end quietly. `events.consume`, every Index `consume` and every `walk` throw `CURSOR_STALLED` when a page returns rows but the cursor does not move, and the new `CURSOR_REGRESSED` when a page's `next_cursor` is behind the cursor it was read from. A reorg is no longer marked handled when the consumer's cursor cannot be parsed: the loop throws. Bitcoin (`btc:`) and vm (`vm:`) consumers must upgrade to this release to resume on tagged cursors.
- 66a67b8: Streams cursors on the Bitcoin feed (`chain=bitcoin`) and the vm clock (`clock=vm`) are now prefixed `btc:` and `vm:`. Untagged cursors still resume on every feed; a cursor tagged for another feed is a 400. `Cursor.parse` accepts tagged cursors.

### Patch Changes

- e0ca3bd: An account's `email` is typed `string | null` (an account minted before sign-up has none). `login` names such an account by its id, and `ContextAccount.email` in the SDK and the MCP `account_whoami` result can be null.
- 3a1f579: `decodeChainWebhook` validates a `chain.reorg.rollback` body: the fork point must be a non-negative integer and each orphaned entry must be an object with a string or null `tx_id` and `block_hash` and a non-negative integer `block_height`. A malformed rollback throws instead of reaching your delete.
- Updated dependencies [6d05d00]
- Updated dependencies [58be20c]
- Updated dependencies [b8a1883]
- Updated dependencies [66a67b8]
  - @secondlayer/stacks@6.6.1
  - @secondlayer/shared@15.4.0

## 16.3.2

### Patch Changes

- c86c54a: Path segments refuse `""`, `"."` and `".."`: `webhooks.requeue(id, ".")` no longer reaches the bulk requeue route.
- Updated dependencies [cd9d3c7]
  - @secondlayer/shared@15.3.2

## 16.3.1

### Patch Changes

- dfbde5d: Chain webhook rollbacks recall only the blocks a reorg orphaned, once each, and each entry names its `block_hash` and `block_height`
- Updated dependencies [dfbde5d]
  - @secondlayer/shared@15.3.1
  - @secondlayer/subgraphs@8.1.1

## 16.3.0

### Minor Changes

- bab6973: One account credential resolver across the CLI and MCP server: `resolveIdentity` and `resolveAccountUrl` are exported from the SDK. When both `SECONDLAYER_API_KEY` and a saved `secondlayer login` session exist, the key now wins everywhere. Previously credits, keys and `whoami` preferred the session while webhooks and subgraphs preferred the key, so one terminal could act on two accounts. Unset the key to act as the logged-in account. `login`, `logout`, `keys` and every authed command now share one session slot keyed by the account URL; a session saved under another hosted URL is adopted into it on first read and the old entry is left in place. The MCP server reads the account URL from `SL_CREDITS_API_URL` (or the older `ARCHIVE_OPS_API_URL`), the same as the CLI.

  `secondlayer subgraphs dev` no longer overlaps deploys: saves during a deploy collapse into one re-run after it settles. `secondlayer subgraphs status --watch` now exits non-zero with the reason when the subgraph is in `error` or paused for billing, instead of polling forever.

- bab6973: Streams client requests (REST reads, the signing key, dumps and the SSE connect) now give up when no response headers arrive within `connectTimeoutMs` (default 30000, `0` disables). The timeout is retryable, so the consume loops retry it and `events.subscribe` reconnects; open streams are not cut off. `events.subscribe` takes an `onState` observer reporting `connecting`, `open`, `reconnecting` and `closed`.

  `consume` (the batch iterator) and `events.stream` now run on the same loop as `events.consume`, so they share its page retry and yield the same values. A page that returns events without moving the cursor now throws `CURSOR_STALLED` instead of ending the stream without a word.

  The HTTP MCP server closes sessions idle for 30 minutes, closes the transport when initialization fails, and registers `onclose` before handling the first request. The runtime supervisor will not start an already-running module or stop a stopped one.

### Patch Changes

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
  - @secondlayer/subgraphs@8.1.0

## 16.2.1

### Patch Changes

- Webhook activity reads hourly delivery counts kept at write time (migration `0182_webhook_delivery_hours`), and `WebhookActivity.days` is always returned. The deliveries list previews each response body at 512 characters; the single-delivery read returns it whole. The retention sweep drops hourly counts older than 35 days.
- Updated dependencies
- Updated dependencies
  - @secondlayer/shared@15.0.2
  - @secondlayer/subgraphs@8.0.3

## 16.2.0

### Minor Changes

- 4bfb877: An `sk-sl_*` key passed as `apiKey` selects the hosted API, and any other explicit key stays local, so an instance token is never sent to the hosted API. The CLI now follows the same rule as the SDK and MCP. An asleep stack's 503 is not `retryable`, and the CLI says how to start it. MCP tools reject unknown arguments instead of dropping them.

## 16.1.0

### Minor Changes

- b699082: With only `SECONDLAYER_API_KEY` set to an account key, the client uses the hosted API instead of `127.0.0.1:3800`. `baseUrl`, `SECONDLAYER_API_URL` and `INSTANCE_TOKEN` still keep it on your own instance.

## 16.0.0

### Major Changes

- 910c35a: Remove the overdue deprecations. `onBatch` is now `(events, ctx)` on every consume and replay handler, with `ctx.tip` typed per surface. The 22 storage-shape decoder helpers leave the root and `./streams` entry points (use `./streams/rows` or `decode`). `StreamsBatchContext` and the archive client's `apiKey` option are gone.

### Patch Changes

- Updated dependencies [ae074dd]
  - @secondlayer/shared@15.0.0
  - @secondlayer/subgraphs@8.0.1

## 15.5.2

### Patch Changes

- Updated dependencies [ee0bb74]
  - @secondlayer/subgraphs@8.0.0

## 15.5.1

### Patch Changes

- 620be24: Package homepages, keywords and descriptions point at the docs.
- Updated dependencies [620be24]
- Updated dependencies [a04c854]
  - @secondlayer/subgraphs@7.7.3
  - @secondlayer/stacks@6.5.3

## 15.5.0

### Minor Changes

- 01c40f8: `order: "desc"` on `index.events`, `index.ftTransfers` and `index.nftTransfers` `list()`/`walk()` reads newest first. New `IndexOrder` type. `consume()` stays forward-only.

## 15.4.2

### Patch Changes

- Updated dependencies [d990835]
- Updated dependencies [47f4aa7]
- Updated dependencies [53a8012]
  - @secondlayer/shared@14.0.0
  - @secondlayer/stacks@6.5.1
  - @secondlayer/subgraphs@7.7.1

## 15.4.1

### Patch Changes

- c2c008e: `ArchiveDataset` includes `state_writes`.
- Updated dependencies [c2c008e]
  - @secondlayer/shared@13.14.0

## 15.4.0

### Minor Changes

- 164677f: `sl.index.bitcoin.outspend(txid, vout)` reads `GET /v1/bitcoin/outspend/{txid}/{vout}`: whether a Bitcoin output is spent, by which transaction and input, and whether the spend is in a block or the mempool. Resolves to `null` on 404. Types: `BitcoinOutspend`, `BitcoinOutputSpent`, `BitcoinOutputUnspent`, `BitcoinResource`.

## 15.3.1

### Patch Changes

- 7c0e359: Chain trigger types and per-type fields move to a zod-free `@secondlayer/shared/schemas/chain-triggers` subpath, so `@secondlayer/sdk/webhooks/triggers` no longer pulls zod into browser bundles.
- Updated dependencies [7c0e359]
  - @secondlayer/shared@13.8.0

## 15.3.0

### Minor Changes

- ee9a561: Ranked insights for webhooks, subgraphs and the account: a shared `Insight` schema and rules, the `insights` and `insight_mutes` tables, and a leader-elected evaluator in the webhook service. The webhook doctor thresholds now live in `@secondlayer/shared/insights/thresholds`, so the CLI doctor and the server rules share one set of numbers.

### Patch Changes

- Updated dependencies [ee9a561]
  - @secondlayer/shared@13.5.0
  - @secondlayer/subgraphs@7.6.0

## 15.2.0

### Minor Changes

- a12314b: Webhook API: delivery time windows, failed attempts per hour, usual band, 30-day range, list heat data, managed names and receiver certificate expiry.

### Patch Changes

- Updated dependencies [3dfd4cd]
- Updated dependencies [cc11e97]
- Updated dependencies [a12314b]
  - @secondlayer/shared@13.3.0
  - @secondlayer/subgraphs@7.4.0

## 15.1.0

### Minor Changes

- 1b8999a: `print_event` triggers and subgraph print sources take `where`: equality on top-level keys of the decoded print tuple, spelled as the contract prints them (`where: { signer: [...] }`). An array is any-of (max 20), keys AND (max 10). Values match the field's JSON form: principals `SP…`, uints as decimal strings, bools `"true"`/`"false"`, buffers `0x…`.

  print_event `topic` now filters; before, it was ignored on webhooks and you received every print from the contract. (Production check at release prep: 0 active webhooks set `topic` on a `print_event` trigger.)

  `deserializeCV` builds principals straight from their bytes instead of re-validating the address it just encoded, roughly halving decode time for principal-heavy values.

### Patch Changes

- Updated dependencies [dc1ad0c]
- Updated dependencies [1b8999a]
- Updated dependencies [80595ce]
- Updated dependencies [6df9804]
  - @secondlayer/subgraphs@7.2.0
  - @secondlayer/shared@13.1.0
  - @secondlayer/stacks@6.4.0

## 15.0.3

### Patch Changes

- Updated dependencies [535cfbd]
- Updated dependencies [ee66b19]
  - @secondlayer/shared@13.0.0
  - @secondlayer/subgraphs@7.0.4

## 15.0.2

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.
- Updated dependencies
  - @secondlayer/shared@12.1.2
  - @secondlayer/stacks@6.2.2
  - @secondlayer/subgraphs@7.0.3

## 15.0.1

### Patch Changes

- e7f44a9: Documentation only: every public method now has a short description, and the reference carries type-checked examples.
- Updated dependencies [f617184]
- Updated dependencies [eb522f5]
- Updated dependencies [cbe0950]
- Updated dependencies [7e873a2]
  - @secondlayer/shared@12.1.1
  - @secondlayer/stacks@6.2.1
  - @secondlayer/subgraphs@7.0.2

## 15.0.0

### Major Changes

- fe0bdd7: Webhooks fire on chain events only. Subgraph-row webhooks, their filter, row replay and the receiver scaffolder are removed; see /docs/subgraphs/reading#react-to-your-rows.

### Patch Changes

- d0555af: Subgraph table reads return `next_cursor` on every page that has rows, `null` only when empty; tail with `cursor = next_cursor ?? cursor`. `secondlayer verify subgraph --replay` stops paging on a short page.
- Updated dependencies [fe0bdd7]
  - @secondlayer/shared@12.0.0
  - @secondlayer/subgraphs@7.0.0

## 14.5.1

### Patch Changes

- 61e6a8d: Docs links in error and refusal messages point at live pages.
- Updated dependencies [61e6a8d]
  - @secondlayer/shared@11.24.1

## 14.5.0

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
  - @secondlayer/subgraphs@6.5.0
  - @secondlayer/shared@11.23.0
  - @secondlayer/stacks@6.2.0

## 14.4.0

### Minor Changes

- 3e422c4: Failed calls keep the API's error envelope. SDK: `ApiError.requestId` (from the body's `request_id`) and `toJSON()` now include `status` and `requestId`. MCP: tool errors return `code`, `request_id` and `feedback.url` when the API sent them, so an agent can quote the exact failed call.

### Patch Changes

- Updated dependencies [0c3ccff]
- Updated dependencies [4394a96]
- Updated dependencies [d606f80]
- Updated dependencies [6427bc2]
  - @secondlayer/shared@11.21.0

## 14.3.0

### Minor Changes

- eb12745: New `GET /v1/index/state-writes`: the exact MARF writes each canonical block committed, `{block_height, ordinal, tx_index, key, value_hex}` in node order, cursor `<block_height>:<ordinal>`, `block_height` for one block. SDK: `index.stateWrites.list()` / `.walk()` with `IndexStateWrite`. Present only from the height the node subscribed to `state_writes`.

### Patch Changes

- Updated dependencies [00b955a]
- Updated dependencies [b57387b]
- Updated dependencies [f8cb9ee]
  - @secondlayer/shared@11.20.0

## 14.2.0

### Minor Changes

- 86745b4: Clients pointed at api.secondlayer.tools now use SECONDLAYER_API_KEY automatically.

### Patch Changes

- ea5f375: README and AGENTS.md document the hosted path and key-follows-host auth.
- Updated dependencies [ea5f375]
  - @secondlayer/subgraphs@6.3.5

## 14.1.0

### Minor Changes

- 3f7945c: Bitcoin Streams events (`RuneStreamsEvent`) now carry an optional `ts`, the block time.

### Patch Changes

- Updated dependencies [3f7945c]
  - @secondlayer/shared@11.18.0

## 14.0.1

### Patch Changes

- ddfe189: An error body's own `message` field now wins over its `error` code (e.g. `spend_cap_reached`), so `ApiError.message` shows the human text instead of the raw code.
- Updated dependencies [e7231e5]
- Updated dependencies [df2e644]
  - @secondlayer/shared@11.16.0
  - @secondlayer/subgraphs@6.3.1

## 14.0.0

### Major Changes

- daa256e: `/v1/index/pox/cycles` now reports reward cycles of the current PoX (PoX-5) instead of the retired PoX-4 rollup. Each cycle carries total stacked and reward-eligible STX, bond sats, sBTC custodied, rewards allocated/claimed, cumulative rewards-per-token, and `is_current`/`is_frozen`; the single-cycle route adds a per-signer breakdown. A `pox_version` field marks the era. PoX-4 cycle history is final and not served here.

  `sl.index.pox.cycles` picks up the new shape (an SDK major): `unique_stackers`, `unique_delegators`, `action_count`, and `function_breakdown` are gone.

### Patch Changes

- Updated dependencies [e6ba2b4]
- Updated dependencies [c6d9f3e]
  - @secondlayer/shared@11.15.2
  - @secondlayer/stacks@6.1.1

## 13.2.0

### Minor Changes

- 2bfbad9: Adds `chain: "bitcoin"` to `streams.events.list`, typed so `types` narrows to the Runes event vocabulary (`rune_etch`/`rune_mint`/`rune_transfer`/`rune_burn`) and rejects a Stacks type at compile time. Also threads `chain`/`rune`/`address` through `stream`/`subscribe`/`consume`, and adds a `chain` option to `tip`, `canonical`, `blocks.events` and `events.byTxId`.
- 96160ef: Adds `sl.index.runes`: `list`/`get` for the etch catalog, `balances` for current per-outpoint balances (exactly one of `address`/`outpoint`, enforced at the type level), and `activity.list`/`activity.walk` for the etch/mint/transfer/burn event log. Every `rune` field/param takes a `RuneRef` (an id or a name, spacers and case ignored). Same envelope, cursor, and consume conventions as every other Index feed, on a Bitcoin tip instead of a Stacks one.
- 04072e0: Re-exports `RuneApplyEnvelope`/`RuneApplyDeliveryOf`, so `decodeChainWebhook` narrows a `chain.rune_*.apply` delivery the same way it does every Stacks trigger. `trigger.runeEtch`/`runeMint`/`runeTransfer`/`runeBurn` builders come along via the existing `trigger` re-export.

### Patch Changes

- Updated dependencies [61c1cb6]
- Updated dependencies [2bfbad9]
- Updated dependencies [5320eb2]
- Updated dependencies [9a7dd7a]
  - @secondlayer/shared@11.15.0
  - @secondlayer/subgraphs@6.3.0

## 13.1.0

### Minor Changes

- 94ada6f: `index.pox5.events` gets `consume()`, matching `events`, `contractCalls`, and `sbtc.events`: checkpointed paging, cursor saving, reorg rollback, and retries, instead of hand-rolling `list`/`walk` into a loop.

### Patch Changes

- Updated dependencies [7491186]
  - @secondlayer/shared@11.14.1

## 13.0.0

### Major Changes

- 955130c: Receiver credentials (bearer token, basic auth, custom headers) are now write-only. A webhook read (`GET`, create, update, pause, resume, rotate-secret) returns `auth: { type, headerNames, hasSecret }` instead of `authConfig`, so the credential itself is never echoed back through the API, SDK, or CLI. `authConfig` is unchanged on create and update — this only affects what comes back. `secondlayer webhooks get` prints an `Auth` line (e.g. "bearer token (set, hidden), headers: x-team") in place of the old raw JSON dump.

  The dashboard's webhook detail page gets a new Configuration side card: a plain-English read of what a webhook fires on (per-trigger match volume, field-by-field conditions, a warning when an unfiltered trigger is matching — and billing — every event of its type) and where it delivers, plus the config as the CLI/SDK send it. The page also gets a summary line and an always-visible warning for unfiltered triggers. The deliveries table adds an Event column (short tx + event index) so otherwise-identical rows from one block are easy to tell apart, and `GET /:id/activity` adds `byEventType` (7-day counts per trigger/table).

  Fixes two delivery-card bugs: reopening no longer swaps to a different delivery when a 10s poll reshuffles the table underneath it, and a tall Response body no longer squashes the tab row to zero height.

### Patch Changes

- Updated dependencies [955130c]
  - @secondlayer/shared@11.14.0

## 12.4.1

### Patch Changes

- b886f88: `WebhookSummary` (the webhooks list) now carries `circuitFailures`, the consecutive failed deliveries a success resets. The dashboard's list page uses it so a row reads Failing, and counts toward "Needs attention", as soon as its receiver fails 5 times in a row, not only once the circuit breaker pauses it.
- Updated dependencies [b886f88]
  - @secondlayer/shared@11.13.1

## 12.4.0

### Minor Changes

- 1b2b5f4: Two new tenant-scoped reads for the webhook detail page. `GET /api/webhooks/:id/activity` returns 168 hours of zero-filled delivered/waiting/gave-up counts from `webhook_outbox`, plus the current queue depth, next retry, and last success. `GET /api/webhooks/:id/deliveries/:deliveryId` returns one delivery attempt with its outbox context (payload, event/tx/block, response headers), left-joined since the outbox row may already be compacted away. Both are exposed on the SDK's `Webhooks` client as `activity()` and `delivery()`.

### Patch Changes

- Updated dependencies [1b2b5f4]
- Updated dependencies [b83d2b0]
  - @secondlayer/shared@11.13.0

## 12.3.0

### Minor Changes

- 507504b: Webhook doctor now runs five deterministic, numbers-only detectors on top of the existing flag checks: rate-limited, down, rejecting, slow, and running behind on delivery. Every issue carries a `severity`, `evidence` (2-4 facts) and an optional `fix` (text, a copyable CLI command, a docs link); `buildDoctorReport` also returns `primary`, the single most severe issue. `secondlayer webhooks doctor` leads with it; the dashboard's detail page rebuilds `DiagnosisPanel` as an insight card with an evidence list and a "how we worked this out" disclosure. The webhooks list shows a one-line, dismissible note per row (paused or circuit-tripped) computed from data it already has, with a once-per-webhook toast for bad/warn cases. `/account/credits` adds a runway estimate and a free-rows heads-up, both numbers only. `WebhookSummary` now types `circuitOpenedAt` (the API already returned it). No model, no history beyond the deliveries window already fetched.

### Patch Changes

- Updated dependencies [507504b]
  - @secondlayer/shared@11.12.4

## 12.2.0

### Minor Changes

- c62de3e: `streamsClient.events.consume()` takes an optional `wake: () => Promise<void>` — on an empty page, the loop races the usual `emptyBackoffMs` sleep against it instead of always sleeping the full backoff. A `wake` that never resolves, rejects, or isn't supplied degrades to exactly the old polling behavior.

### Patch Changes

- Updated dependencies [201d1fc]
- Updated dependencies [8c39950]
  - @secondlayer/shared@11.11.0
  - @secondlayer/subgraphs@6.2.0

## 12.1.0

### Minor Changes

- 46f4326: Webhook diagnosis moved from the CLI into the SDK: `buildDoctorReport`, `isSuccessDelivery`, `DoctorReport`, `DoctorIssue`, and `DoctorIssueCode` are now exported from `@secondlayer/sdk`. `DoctorReport` gains a structured `issues: DoctorIssue[]` array alongside the existing `hints: string[]`, so a caller other than the CLI (the dashboard) can build its own copy from the same judgment instead of parsing CLI-command hint strings.

  Also published as `@secondlayer/sdk/webhooks/doctor` — the same exports, but from a module with no runtime dependency on `@secondlayer/shared` (types only), so a browser bundle can import the real diagnosis logic without pulling in `@secondlayer/shared`'s Postgres client.

## 12.0.0

### Major Changes

- fd87555: `SL_API_URL`, `SL_API_KEY`, and `SL_ARCHIVE_API_KEY` are no longer read. `resolveBaseUrl` reads only `SECONDLAYER_API_URL` (falling back to the local one-box default); `resolveAccountKey` reads only `SECONDLAYER_API_KEY`. Set the canonical names — the old ones are now silently ignored, with no warning and no fallback.

### Patch Changes

- Updated dependencies [fd87555]
  - @secondlayer/shared@11.10.1

## 11.0.0

### Major Changes

- 5897379: Subgraph table reads move onto `/v1` only. `queryTable`, `queryTableCount` and `queryTableAggregate` (the `/api` offset-read client) are removed — `rows`, `count` and `aggregate` read `/v1` instead, and the typed `findMany` does too.

  `findMany` now returns a cursor page, not a bare array: `{ rows, nextCursor, tip }`. `FindManyOptions.offset` is gone; `orderBy` accepts a single-column object only (the array form for multi-column sort is removed) — a second key rejects the returned promise, since `/v1`'s keyset cursor pairs one sort column with `_id` as a tiebreaker. Pass `cursor`/`nextCursor` to page.

### Patch Changes

- Updated dependencies [5897379]
  - @secondlayer/subgraphs@6.0.0

## 10.6.0

### Minor Changes

- bc2eae8: Remove unused public surface: the `./triggers` and `./runtime/source-matcher` subpaths, and the root exports `reindexSubgraph`, `resumeReindex`, `backfillSubgraph`, `validatePrintPayload`, `camelizeDataKey` and `INDEX_CODEGEN_TABLES`. The processor runs as a service; import `defineSubgraph` and the types as before. Drop the `/api/subgraphs/:name/openapi` redirect; use `openapi.json`.

  Trim how a subgraph is defined to one way per job:

  - `ctx` write verbs are `insert`, `update`, `upsert`, `delete` and `increment`; reads are `findOne` and `findMany`. Removed: `ctx.patch` (it was `update`), `ctx.patchOrInsert` and the `ComputedValue` type (use `increment` for running totals, or `findOne` then `upsert`), and the handler aggregates `ctx.count`, `sum`, `min`, `max`, `countDistinct` and `ctx.formatUnits` (query the table's REST aggregates instead; `formatUnits` lives in `@secondlayer/stacks/utils`).
  - Every source needs a handler of the same name. The `"*"` catch-all handler is removed, and so is `materialize`: `--from-contract` now scaffolds a one-line `ctx.insert` handler per topic.
  - Table `relations` (foreign keys and the Prisma/Drizzle relation codegen) is removed.
  - The definition `version` field is removed; the server numbers deploys. `DeploySubgraphRequest.version` and the bundle response's `version` are gone with it.
  - A `contract_call` source with `functionName` no longer needs a hand-pasted `abi`: `secondlayer subgraphs deploy` (and the CLI's bundle, spec and codegen paths) fetch the deployed contract's ABI and write it into the definition. Pass `abi` yourself for wildcard, multi-contract or trait sources, or a local deploy. Bundler adds `injectSourceAbis`.
  - Tip-first and backfill guards now also refuse handlers that read rows with `findOne`/`findMany`, since a read-modify-write depends on block order.

### Patch Changes

- Updated dependencies [124c6b8]
- Updated dependencies [bc2eae8]
- Updated dependencies [3a8267b]
- Updated dependencies [db19a84]
  - @secondlayer/shared@11.8.0
  - @secondlayer/subgraphs@5.0.0

## 10.5.0

### Minor Changes

- Cache ETag pages and revalidate with `If-None-Match`. The client keeps the last 64 pages in memory (`MemoryEtagCache`); pass `etagCache` to keep one across runs. A `304` on a finalized page is free on the hosted API.

### Patch Changes

- Updated dependencies [368378d]
  - @secondlayer/shared@11.7.1
  - @secondlayer/subgraphs@4.4.1

## 10.4.3

### Patch Changes

- b8528a0: Persist opt-in node `vm_events`. Index/Streams/subgraphs/webhooks take the five stored types. The node array order is the second clock (`ordinal` column is derived on insert). Classic Streams 1.0 cursor unchanged. Inner calls are `nested_contract_call`.

  Clock isolation: Streams cache keys include the resolved clock; VM Index reads clamp to the source tip; empty VM scans return the bounded empty-range sentinel; VM pages overlap reorgs by height; fork flip-back reconstructs node-shaped vm_events. Typed subgraph VM payloads preserve raw hex. SDK infers VM row types and forwards `txId`. OpenAPI declares the new Index filters.

  Re-mined txs last-writer-wins on persist columns. Archive the old transaction (block hash + execution fields) before moving ownership. VM deletes are height-only. `/blocks` and `/transactions` windows follow the ingest tip; envelope `block_height` stays decoded. VM HTTP subgraphs read that ingest tip. Classic `toStreamsParams()` stays Streams 1.0 vocab; VM members use `{ clock: "vm" }`. Bounded VM reads refuse inverted ranges. SDK `events.list` classic overloads exclude `clock: "vm"`; an unresolved clock returns the wire union. OpenAPI `tx_id` is VM-only.

  VM Index and Streams resume pages report checkpoint reorgs when matching events disappear, the next match is later, or the source tip rewinds. Rollbacks use block heights, independently of the classic reorg ordinal.

- Updated dependencies
- Updated dependencies [b8528a0]
  - @secondlayer/stacks@6.1.0
  - @secondlayer/shared@11.7.0
  - @secondlayer/subgraphs@4.4.0

## 10.4.2

### Patch Changes

- 8fe0a89: Remove leftover x402 docs, batch prefix, and unused payment tables. The rail already 404s.
- Updated dependencies [d80f5f1]
- Updated dependencies [c0c6bf8]
- Updated dependencies [8fe0a89]
- Updated dependencies [1026a01]
  - @secondlayer/subgraphs@4.3.4
  - @secondlayer/shared@11.6.0
  - @secondlayer/stacks@6.0.0

## 10.4.1

### Patch Changes

- e9a4e09: Removed one-cycle Subscriptions aliases. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*`, and `/api/webhooks` are the only names.
- Updated dependencies [e9a4e09]
  - @secondlayer/subgraphs@4.3.1
  - @secondlayer/shared@11.5.1

## 10.4.0

### Minor Changes

- 5f5a61d: Webhooks is the product name for what was Subscriptions. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*` MCP tools and `/api/webhooks` are canonical; the old names keep working for one release cycle and print a deprecation notice. Test-ping deliveries carry `webhook_id`; `subscription_id` is still sent this cycle.

### Patch Changes

- Updated dependencies [d1fdf46]
- Updated dependencies [3a4193d]
- Updated dependencies [5f5a61d]
  - @secondlayer/stacks@5.1.3
  - @secondlayer/shared@11.5.0
  - @secondlayer/subgraphs@4.3.0

## 10.3.1

### Patch Changes

- b093538: Add `source.decoder_head` to archive `status.json` (the running Index decoder, distinct from last signed publish). Reword the `lagging` detail to name the Wednesday/Sunday publish cadence as the dominant expected lag.
- Updated dependencies [b093538]
  - @secondlayer/shared@11.4.3

## 10.3.0

### Minor Changes

- 8ea1cff: Split instance `apiKey` (`INSTANCE_TOKEN`) from `accountKey`
  (`SECONDLAYER_API_KEY`). Archive quote/fetch no longer send the instance token.
  `SL_API_KEY` is no longer an alias of `INSTANCE_TOKEN`.

### Patch Changes

- Updated dependencies [99cc81d]
  - @secondlayer/shared@11.4.0

## 10.2.0

### Minor Changes

- 50589f8: Add `client.archive`: load a signed canonical manifest, quote/fetch
  gated partitions, download+sha256, credits balance/checkout/refill.
  OpenAPI documents the existing `/api/archive` and billing routes on
  the platform spec only.
- 15adfe9: Add `sl.archive.verify` (instance `POST /v1/archive/verify`) and
  `sl.instance.status`/`diagnose`. `context()` includes instance
  diagnosis so an empty index names bootstrap. Diagnosis helpers move
  to shared so CLI and SDK share the verdict.

### Patch Changes

- Updated dependencies [50589f8]
- Updated dependencies [15adfe9]
  - @secondlayer/shared@11.3.0

## 10.1.1

### Patch Changes

- 22f8f41: Security override bumps to clear HIGH-severity `bun audit` findings: `fast-uri` 3.1.5 → 3.1.7 (host confusion / SSRF, GHSA-5jgf-p345-68v8 and siblings), plus in-range moderate pins `qs` 6.15.2 → 6.16.0 and `@hono/node-server` 1.19.13 → 1.19.17. No source changes.
- Updated dependencies [05b8700]
- Updated dependencies [026c5c4]
  - @secondlayer/subgraphs@4.1.5

## 10.1.0

### Minor Changes

- a88cc70: Sink `onRollback` inverts folds (balances) in the rollback transaction before the fact-table delete.

## 10.0.0

### Major Changes

- 3ff473b: Streams verification, error envelopes, and `context()` say what actually happened. The signing key is cached only after a successful fetch: a 5xx or dropped socket on `/public/streams/signing-key` now surfaces as a retryable `StreamsServerError` (`SIGNING_KEY_UNAVAILABLE`) and the next read fetches again, where it used to poison the client for its lifetime. SSE frames name their `key_id`, so a rotation mid-stream refreshes the key once instead of failing every frame. `verify: true` over plain http to a non-loopback host now throws up front and asks for `verify: { publicKey }`, since a key fetched over that path proves nothing; the tradeoff is one PEM to copy and a fail-closed rotation. Every failure status keeps the server's `{error, code}` envelope on `message`/`code`/`body`, Streams and Index alike (a Streams 400 keeps `code: "CURSOR_INVALID"`; a 401 keeps `TOKEN_REVOKED`; a 503 keeps its reason and `retryAfterSeconds`). `AuthError`, `RateLimitError`, `ValidationError`, and `StreamsServerError` accept `body` and `code` as trailing constructor arguments. **Breaking:** `VersionConflictError` is removed; nothing threw it and the API has no version-conflict code. The real 409 is `ApiError` with `code: "OPERATION_IN_PROGRESS"` on `subgraphs.deploy`/`reindex`/`backfill`. **Breaking:** `context()` fields are now `{ value, error? }` (`ContextField`), so a `null` says whether the API was unreachable, the token was rejected, or the read found nothing. `dumps.download()` hashes the body as it streams and retries a dropped socket or 5xx like a page fetch; it still returns the bytes. Empty-poll sleeps in `consume()` no longer leak an abort listener per poll onto the caller's signal. The `Retry-After` clamp is documented as a sleep cap (five minutes per attempt), which is what it always did. `kyselySink` and `drizzleSink` check the height column in `current_schema()` only, so a same-named table in another schema cannot pass the rollback guard.

### Minor Changes

- a462d18: Subgraph client golden path. Typed `subscribe()` reads `/v1` like `rows`, keyless on loopback, and is a fetch-based SSE reader that carries the client's bearer token once the API is bound past loopback, so it streams rows on a token-gated instance instead of failing with 401. It tracks the wire-shaped `_block_height` of each delivered row and reconnects from it after a dropped or cleanly closed connection (with the same 1s pause either way), so rows at that height can be delivered twice. Every caller-supplied path segment (subgraph name, table, operation id, subscription id, outbox id) is percent-encoded before it reaches the URL. `typed()` threads the table's declared columns into filters and `orderBy`: `_id` / `_blockHeight` / `_txId` / `_createdAt` are the canonical system names, and the unprefixed `id` / `blockHeight` / `txId` / `createdAt` shorthands mean the system column only when your table declares no column of that name (a declared `id` column is always your `id`). `createStreamsClient()` resolves `apiKey` the same way as every other client (explicit option, then `INSTANCE_TOKEN`, then `SL_API_KEY`) and accepts `origin`, sent as `x-sl-origin` on every request and stream. `new SecondLayer({ origin, verify, verifyDumpsManifest })` reaches `sl.streams`, and the credential resolves once per client. README and AGENTS.md state the auth rule once: `/v1` reads are open on loopback, `/api` needs the token once one is configured.
- a7aaf15: Consumer reorg correctness. `consume()` never rewinds forward: a fork above the checkpoint is noted, not rolled back, so the rows between the checkpoint and the fork are delivered instead of skipped. Every fork point is validated before the sink runs, and a rewind deeper than `maxRollbackDepth` (default 1000 blocks) throws `ValidationError`. The Streams loop polls `reorgs.list` on empty pages so a fork that lands while idling at the tip is rolled back too (one extra request per idle poll). Behavior change for handlers: `Cursor.atHeight(0)` is now `null` (pre-genesis), `onReorg` receives `ctx.cursor: string | null`, and `ConsumerSink.rollback` receives a `null` rewind cursor for a fork at genesis. Handlers that persist `ctx.cursor` must accept `null` (clear the checkpoint); a handler typed `(cursor: string)` still compiles but sees `null` at runtime on that edge. Drivers without `clearCursor` throw `ValidationError` there instead of writing a bad cursor. `events.replay()` passes `{ from }` to `onDumpFile` and drops files ending at or below it; delivery stays file-granular and at-least-once.
- 3442bd5: `streams.events.subscribe` no longer loses the event whose handler threw: the resume cursor advances only after `onEvent` resolves, so a failed insert sees the same event again on reconnect (at-least-once; key durable writes by `cursor`). Reconnects back off from `reconnectDelayMs` (1 s) to 30 s with jitter, after a clean server close too, reset once a frame arrives, and never undercut a `Retry-After`. A socket that goes quiet for `staleAfterMs` (60 s, three heartbeats) is cancelled and reopened instead of hanging forever. Non-OK responses map to the same errors the rest of the client throws (`AuthError`, `RateLimitError`, `ValidationError`, `StreamsServerError`); a 401, other 4xx, or a bad signature ends the loop through `onError` and rejects the handle's new `done` promise instead of retrying every second. The unsubscribe function still works as before; it now carries `done`. `subscribe` stays reorg-unaware: durable writers use `consume()`.
- a04ec81: `walk()` finishes the backfill it started. It no longer treats a short page as the end of the feed (the Index clamps oversized limits silently, so `batchSize: 5000` used to stop after one page); a walk ends only when the server stops advancing `next_cursor`, at the cost of one extra empty fetch on some feeds. `batchSize` above 1000 throws `ValidationError` up front, and PoX cycles walk with the same 200-row default as every other feed. Page fetches retry like `consume()` does (`retryCount`/`retryDelay`/`onError` on every `*WalkParams`), so one 429 or 5xx no longer aborts an hours-long sweep. Index and REST requests (`Index`, `Contracts`, `Subgraphs`) now run under `requestTimeoutMs` (default 30 s, exported as `DEFAULT_REQUEST_TIMEOUT_MS`) and reject with a retryable `ApiError` (`REQUEST_TIMEOUT`) when the socket hangs; Streams requests are not covered yet. `signal` cancels the in-flight request, and a walk rejects with the signal's reason whether the abort lands mid-request or between rows, so a walk that returns without throwing reached the end of the feed.

### Patch Changes

- Updated dependencies [b16afa8]
- Updated dependencies [b1cad80]
- Updated dependencies [54decd0]
- Updated dependencies [0e443a3]
  - @secondlayer/shared@11.2.0
  - @secondlayer/stacks@5.0.0
  - @secondlayer/subgraphs@4.1.1

## 9.0.2

### Patch Changes

- f15b229: Point `Cursor.parse` / `Cursor.atHeight` at the canonical Streams cursor codec.

  The SDK helper now rejects the same non-canonical spellings the server 400s
  (`"951475:"`, leading zeros, `"1e2:0"`) instead of treating them as real
  positions. Rewind still returns `{ blockHeight, eventIndex }` and still throws
  `ValidationError`.

## 9.0.1

### Patch Changes

- 071583d: Omit `Authorization` on keyless Streams calls instead of sending `Bearer `.

  `new SecondLayer()` with no credential now matches Index: no placeholder
  header. An empty Bearer is worse than none.

## 9.0.0

### Major Changes

- 00c009b: Remove the deprecated client method aliases. Each call has one name.

  - `subscriptions.recentDeliveries(id)` → `subscriptions.deliveries(id)`
  - `subscriptions.requeueDead(id, outboxId)` → `subscriptions.requeue(id, outboxId)`
  - `subgraphs.get(name)` → `subgraphs.status(name)`

  Only the subgraphs client renames — `subscriptions.get()`, `contracts.get()`, and the standalone `getSubgraph()` export are untouched.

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

- Updated dependencies [e1df36a]
  - @secondlayer/shared@11.0.0
  - @secondlayer/subgraphs@4.0.4

## 8.0.1

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@10.0.0
  - @secondlayer/subgraphs@4.0.2

## 8.0.0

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
  - @secondlayer/stacks@4.0.0
  - @secondlayer/shared@9.0.0
  - @secondlayer/subgraphs@4.0.1

## 7.0.0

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
  - @secondlayer/subgraphs@4.0.0

## 6.54.1

### Patch Changes

- 5c5fddc: `createX402Client` defaults `baseUrl` to the local instance.

## 6.54.0

### Minor Changes

- be501f6: Default the SDK, CLI, and MCP to the local one-box API (`http://127.0.0.1:3800`). Override with `SL_API_URL`. Archive key fetches stay on the ops URL.

### Patch Changes

- Updated dependencies [4297c87]
  - @secondlayer/shared@7.11.0

## 6.53.0

### Minor Changes

- `index.sbtc.deposits.consume` no longer accepts `fields`. The option type-checked but was never forwarded to the page request, so a projected consume silently returned full rows — the same defect that was already fixed for `index.events.consume`, never applied here. Passing `fields` is now a compile error instead of a silent no-op; use `list`/`walk` for a projected read.

  Internally, all four Index consume wirings now forward their feed filters from one place rather than restating them per call site, so a filter can no longer be dropped on the way into the consume loop.

### Patch Changes

- Updated dependencies
  - @secondlayer/subgraphs@3.26.3

## 6.52.1

### Patch Changes

- Internal: Index feed paging params (`cursor`/`from_cursor`/`limit`/`from_height`/`to_height`/`fields`) now build from one shared helper instead of being restated per feed. No change to request URLs or public types.

## 6.52.0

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

## 6.51.0

### Minor Changes

- 2a30175: Add `functionName` / `--function-name` to filter the mempool read (and walk) to pending calls to one contract function.

### Patch Changes

- Updated dependencies [fc3eb0f]
  - @secondlayer/subgraphs@3.25.0

## 6.50.0

### Minor Changes

- 37eea04: serve SIP-045 staking and pox post-conditions instead of dropping them

## 6.49.2

### Patch Changes

- `consumerHealth`'s body drops `block_height` entirely — `last_delivered_height` is the name. No deprecation window: the field was days old and ambiguous next to `scanned_height`/`tip_height`.

## 6.49.1

### Patch Changes

- `consumerHealth`'s body renames `block_height` to `last_delivered_height` — next to `scanned_height` and `tip_height`, the bare name read as "the block I'm on" when it means "height of the last delivered row." `block_height` still ships as a deprecated duplicate so existing dashboards keep working; it will be removed in a later minor.

## 6.49.0

### Minor Changes

- `blocksBehind` now measures the consumer's actual backlog, not the age of the last delivered event. New `ctx.scannedHeight` (and `scanned_height` in `consumerHealth`'s body) tracks the highest block the sweep has VERIFIED: an empty page is the server confirming nothing matches up to the tip, so a caught-up tail on a quiet contract reads ~0 behind while `height` (last delivered row) stays parked at the last matching event. Rules: rows delivered → verified through the last row; empty page with an advanced cursor → through that cursor only (capped server scans never overclaim); truly empty page → the tip, or `finalized_height` in `finalizedOnly` mode; reorg → rolls back below the fork.

## 6.48.1

### Patch Changes

- Consumers restarted into a quiet tail now report their true position. `ctx.cursor`, `ctx.height`, and `ctx.blocksBehind` (and therefore `consumerHealth`) seed from the resume cursor instead of sitting at `null` until the first delivered row, and an empty page reports the standing committed cursor rather than `null`.

## 6.48.0

### Minor Changes

- Sinks become an open surface. The `ConsumerSink` contract is documented on the interface itself (13 invariants), and `createSink(driver)` at `@secondlayer/sdk/sinks/core` owns the commit/rollback transaction sequences so a new sink is a 7-method driver, not a re-derivation of checkpoint correctness. Three sinks ship on the base: `kyselySink` (now a driver), `drizzleSink` (`@secondlayer/sdk/sinks/drizzle`, Postgres + SQLite dialects with schema-typed `ctx.tx`), and `bunSqliteSink` (`@secondlayer/sdk/sinks/bun-sqlite`, zero-dependency, no docker). A conformance kit at `@secondlayer/sdk/sinks/testing` probes every invariant against your real store — torn batches, cursor replay, inclusive `>=` rollback, mismatched multi-fork pairs, lock contention — and every shipped sink passes it in CI. Sinks may declare `capabilities: { finalizedOnly: true }` (append-only stores); consume loops now fail loudly at startup instead of corrupting at the first fork. Reference-impl fixes: the Postgres advisory lock now keys on `hashtextextended` (int8 — no false 409 collisions between distinct ids), checkpoint DDL tolerates concurrent first starts, and the lock's doc no longer overclaims fencing.

## 6.47.0

### Minor Changes

- eb8dafc: Sprint of filter-surface convergence, without unifying what should not unify (see the new ADR, docs/internal/charter/index-vs-streams.md).

  Aliases both directions: `/v1/streams/events` accepts `event_type=<single>` (folds into `types`), `/v1/index/events` accepts `types=<single>` — two or more values are refused naming the reason (Index pagination is keyed per event type). CLI mirrors: `sl streams events --event-type`, `sl index events --types`.

  Streams filter parity: the top-level `consume()` iterator accepts the labelled `filters` map (the page-handler `events.consume` always did), and `replay()` narrows its LIVE TAIL with `types`/`notTypes`/`filters` — the dump phase stays all-type by design (block-partitioned parquet).

  Top-level `types` now narrows at compile time: `list`/`stream`/`consume` with a literal `types: ["ft_transfer"]` return rows typed as exactly those union members, matching what labels and Index reads already did. `StreamsEventsEnvelope` and `StreamsBatch` are row-generic; `StreamsEventOfTypes` is exported.

  `@secondlayer/stacks`: `factory` (dynamic address discovery — a router plus pools created after you deploy) is now part of the canonical filter vocabulary on `contract_call` and `print_event` members. `toSubgraphSource()` keeps it; every other projection throws naming it Subgraphs-only, so it can never silently widen or vanish. Deferred deliberately: `maxAmount` and `contractId` on ft/nft members await verification of the subscriptions delivery-side matcher — adding schema fields a matcher ignores would create silent no-op filters, the bug class this vocabulary exists to kill.

### Patch Changes

- Updated dependencies [eb8dafc]
  - @secondlayer/stacks@3.2.0

## 6.46.1

### Patch Changes

- 0773b4c: Two silent-wrong-results fixes from the filter-surfaces audit.

  `streams.events.stream({ filters })` now actually forwards the labelled OR-groups. The param was declared and the underlying iterator supported it, but the client never passed it through — a caller narrowing with labels got the FULL unfiltered firehose, billed per row, with no error. `list`, `consume`, and `subscribe` were unaffected.

  `@secondlayer/stacks`: wildcards inside a `contractId` array are now refused at projection time like scalar wildcards always were. The guard checked only scalar values, so `on.print({ contractId: ["SP….pool-*"] }).toIndexParams()` reached the wire as a literal `IN ('SP….pool-*')` — the silent zero-row match the filter union exists to kill. Subgraph sources keep wildcard support, unchanged.

- Updated dependencies [0773b4c]
  - @secondlayer/stacks@3.0.1

## 6.46.0

### Minor Changes

- 29cf72c: `index.ftTransfers` accepts `assetIdentifier`, matching `nftTransfers` — and the Index API now accepts `asset_identifier` on every ft event read (`ft_transfer`, `ft_mint`, `ft_burn`). This closes a vocabulary drift the unified filter union exposed within a day of shipping: `on.ftTransfer({ assetIdentifier }).toIndexParams()` produced a query the server refused with a 400, because the union projects the field for all six token event types while the server's allowlist covered only the nft three. The column is NOT NULL for every ft row; the rejection was the bug.

  Server fixes riding along, found by dogfooding the quickstart: `pox5/events`, `sbtc/deposits`, and `transactions` computed pagination cursors or reorg spans from field-projected rows — omitting `event_index`/`tx_index` from `fields` caused a 500 or a corrupt `next_cursor`. All three now derive them from raw rows, per the rule the other resources already followed. Same class, worse symptom, on `/v1/subgraphs/<name>/<table>`: `_fields` without `_id` returned a full page with `next_cursor: null`, silently truncating the result set — `_id` now always drives the cursor server-side and is stripped from rows only when unrequested.

  MCP: the `subgraphs_query` tail guidance now says to include `_id` in `fields` when polling forward, since the next poll filter cannot be formed without it.

## 6.45.0

### Minor Changes

- 50211c2: Field projection on the transfer feeds. `sl.index.ftTransfers.list({ fields: ["amount", "sender"] })` (and `nftTransfers`) returns rows carrying only those columns plus `cursor`/`block_height`/`event_type`, the row type narrows to match, and `walk` and the callable shorthand narrow identically. Omitting `block_time` also lets the server skip the blocks join, the same win `/v1/index/events` already had.

  This corrects the 6.44.0 note that skipped these feeds as "5-8 column rows": that count missed the 12-column base the transfer types extend. A transfer row is 17 columns — wider than the withdrawals that were projected. `blocks` alone stays unprojected, for a checked reason: it is 8 columns read off a single table, so there is no join for a projection to skip.

## 6.44.0

### Minor Changes

- b0ccb0b: Field projection now covers sBTC withdrawals, transactions, and pox-5 events alongside deposits and index events. Each narrows its row type to the requested columns, so reading an unrequested one is a compile error.

  Which columns always survive differs per resource, deliberately: a withdrawal is keyed by `request_id` and carries no `block_height` at all, a transaction keeps `tx_id`, and a pox-5 event keeps `topic` because it is the row's discriminant. Dropping those would leave a row that cannot be paginated or identified rather than a smaller one.

  Not projected in this release: `blocks`, `ft_transfers`, and `nft_transfers`. (Correction: the "5-8 columns wide" rationale originally published here undercounted the transfer rows, which are 17 columns wide — 6.45.0 adds `fields` to both transfer feeds. `blocks` is genuinely 8 columns read off a single table with no join to skip, and stays unprojected.)

  Subgraphs: `contractId` and `trait` compose — the matcher ANDs them, so the pair means "contracts conforming to this trait, narrowed to these ids". A doc comment claimed they were mutually exclusive, which contradicted both the validator and the runtime.

  A chain read that cannot be pinned to a block now logs a warning. It is reachable only under `cache: "contract-constant"` on a block with no persisted `index_block_hash` — allowed, since that mode asserts the value cannot change, but no longer silent.

### Patch Changes

- Updated dependencies [b0ccb0b]
  - @secondlayer/subgraphs@3.23.2

## 6.43.0

### Minor Changes

- f15de25: Field projection on sBTC deposit reads. `sl.sbtc.deposits.list({ fields: ["amount", "bitcoin_txid"] })` returns rows carrying only those columns plus `cursor`/`block_height`, and the row type narrows to match — reading an unrequested column is a compile error rather than `undefined` at runtime.

  Projection previously existed only on `/v1/index/events`, so every sibling resource returned full rows whether or not the caller wanted them. The parse-and-strip logic is now shared, so the two rules that matter — a misspelled field is refused rather than ignored, and the pagination keys always survive — hold the same way everywhere they are applied.

## 6.42.0

### Minor Changes

- 1294284: New `@secondlayer/sdk/streams/rows` subpath for the per-type guard + decode pairs that return **database row** shapes (`decoded_payload` nested, `source_cursor` carried), as distinct from the flat API rows `decode()` returns.

  They are not going away — building a `decoded_events`-shaped projection is a real use, and it is what our own decoder does. They move here so reaching for the storage shape is deliberate rather than the first thing autocomplete offers. If you are writing a consumer you still want `decode(event)`, or `decoded: true` on `streams.events.consume`, so decoding never appears in your handler.

  The root and `/streams` barrels keep re-exporting them until the next major.

  CLI: `sl subgraphs test` no longer casts its event type through `any`. The source-type lookup is validated against the canonical decoded vocabulary, so a source type the Index API does not serve is skipped rather than reaching the API as a 400.

### Patch Changes

- Updated dependencies [1294284]
  - @secondlayer/shared@7.4.0

## 6.41.0

### Minor Changes

- 4369792: **Breaking:** `on` is now the chain-event filter union at the root of `@secondlayer/stacks`, not a second set of factories.

  The name previously held an older namespace keyed on snake_case database column names and typed `Record<string, FilterClause>` — so a typo in a column name compiled and silently matched nothing. It had no consumers. It is removed, along with the `Filter`, `FilterClause`, `FilterOperator`, `FilterPrimitive`, `SubscriptionFilterSpec`, `BnsAction`, `FactoryTarget`, and `PoxFunction` types it exported.

  `import { on } from "@secondlayer/stacks"` now gives you the typed union — per-event-type fields, and explicit projections onto each surface (`.toIndexParams()`, `.toStreamsParams()`, `.toChainTrigger()`, `.toSubgraphSource()`). It is the same object as `@secondlayer/stacks/filters`; both paths are supported.

  If you used the old `on.transferTo(...)` / `on.bnsName(...)` / `on.poxStack(...)` factories, build the equivalent filter with `on.ftTransfer({ … })` etc. and project it onto the surface you're calling.

  SDK: `events.walk({ fields })` now narrows its yielded row type the way `events.list` already did — it forwards `fields` to the wire, so without the overload it yielded stripped rows while the type promised every column. The callable `index.events({ fields })` shorthand narrows too. `events.consume` no longer accepts `fields`: the consume loop never forwarded it, so it type-checked and was then silently dropped.

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/shared@7.3.1
  - @secondlayer/subgraphs@3.23.1

## 6.40.2

### Patch Changes

- 114ba4c: MCP: `codegen_index_schema` generates an ORM schema (kysely/prisma/drizzle/json-schema) for the Index tables without leaving the conversation — the same generator `sl codegen index` calls, so output is identical either way.

  `get_contract_abi` is renamed `contracts_get_abi`. The old name had no product prefix, so the generated capability listing filed it under a phantom "get" product. The previous name stays callable as a deprecated alias until the next major.

  SDK: `AGENTS.md` now ships in the published package — the five facts an agent can't infer from the types (keyless reads, opaque cursors, INCLUSIVE reorg rollback, rows and cursor in one transaction, `walk()` is not reorg-safe).

## 6.40.1

### Patch Changes

- Fix: passing an explicit `fromCursor` alongside a `sink` skipped the sink's initialization. `loadCursor` is also the sink's setup — it creates the checkpoint table and verifies every declared table carries the height column — so a replay-from-cursor run crashed on its first commit, and the check that keeps reorg rollback from being a silent no-op never ran. The sink now always initializes; `fromCursor` still wins as the resume position.

## 6.40.0

### Minor Changes

- 0543329: Streams: labelled filter maps. Pass `filters: { <label>: { types, contractId, sender, recipient, assetIdentifier } }` to `events.list`, `events.consume`, and `events.subscribe`; the groups OR together in one server-side scan and each event echoes the labels it matched. `consume` pairs it with `on: { <label>: handler }` — every label must be handled, and a label's declared `types` narrows its handler's events so `payload` is typed without an `event_type` guard.

  Two unrelated concerns now share one loop, one cursor, and one checkpoint instead of two consume loops. Cursors stay comparable across a label-set change, so labels can be added or dropped between restarts without resetting the checkpoint.

  `onBatch` is now optional when `on` handles the page; a `consume` call with neither throws.

## 6.39.0

### Minor Changes

- 9377a35: Index reads take a `fields` selection, and the returned row type narrows to match.

  ```ts
  const { events } = await sl.index.events.list({
    eventType: "ft_transfer",
    fields: ["recipient", "amount"],
  });
  events[0].asset_identifier; // ✗ not requested, not fetched, not in the type
  ```

  - The server projects the SELECT, so an unrequested column is physically absent from the payload — and now absent from the type too, making a read of one a compile error instead of `undefined` at runtime.
  - `cursor`, `block_height`, and `event_type` always come back: the first two are the consume contract, the third carries the union discriminant. Omitting them is not expressible.
  - Omitting `block_time` lets the server **skip the `blocks` LEFT JOIN entirely** — it is not a column of `decoded_events` but a `to_timestamp()` off a join taken on every read. That is the measurable win here.
  - `block_height` and `event_index` stay in the SQL SELECT regardless (cursor encoding and the reorg-span lookup read them) and are stripped from the response instead, so pagination and reorg reporting are unaffected by any projection.
  - Unknown field names are refused with the list of columns available for that event type, rather than silently ignored.

  This does **not** change your bill: Index meters per row read, not per field. What it buys is wire bytes and that dropped join.

## 6.38.0

### Minor Changes

- 4a12426: Sinks: the consume loops can now own the three hard parts of a durable indexer — checkpoint persistence, rows+cursor atomicity, and reorg rollback — instead of teaching them in doc comments.

  - New `@secondlayer/sdk/sinks/kysely` subpath: `kyselySink(db, { id, tables, height })`, keyed on the query builder so the `DB` schema generic flows through (`tables` is `(keyof DB)[]`, `height` must exist on every declared table, `ctx.tx` is a typed `Transaction<DB>`). Rows and cursor commit in ONE transaction; a handler throw aborts both; reorg rollback (inclusive `>=` fork delete + rewound cursor) is automatic and UNCONDITIONAL — the old silent-skip when `onReorg` was omitted is unrepresentable with a sink. Per-id advisory lock stops replica double-writes. Kysely is an optional peer dependency; the root entry stays dependency-free.
  - Height-stamp rollback is v1 and append-only-projections only: a declared table missing the `height` column fails loudly at first use, never silently at reorg time.
  - New `consumerHealth({ staleAfterMs })` (returns a fetch handler — liveness is "did a page land recently", never lag) and `shutdownSignal()` (SIGTERM/SIGINT finishes the in-flight batch, then stops). New `onProgress` fires once per page before any early return.
  - New `decode(event)` on Streams: one call returning the same flat, `event_type`-discriminated row Index serves — or pass `decoded: true` to `streams.events.consume` and decoding never appears in your code. The 22 per-type `is*`/`decode*` guard+decode exports are deprecated (they return internal DB-row shapes) and will be removed in the next major.
  - The flagship `examples/sales-index` is now one file (61 code lines, down from 167 across three) with zero checkpoint, reorg, or shutdown code — gated in CI so it stays that way.

### Patch Changes

- Updated dependencies [39ba91e]
  - @secondlayer/stacks@2.20.1

## 6.37.1

### Patch Changes

- af8abeb: `SbtcEventTopic` and `IndexPox5EventTopic` are no longer hand-retyped copies — they re-export the canonical constants from `@secondlayer/stacks/sbtc` and `@secondlayer/stacks/pox5` (byte-identical today; now they can never drift). A new type-level CI gate also pins that `@secondlayer/stacks/filters` projections stay assignable to this SDK's Index/Streams/Subscriptions param types.
- Updated dependencies [b4930cd]
- Updated dependencies [ad46572]
  - @secondlayer/stacks@2.20.0
  - @secondlayer/shared@7.3.0

## 6.37.0

### Minor Changes

- 2f4a950: One error family, and consume loops that survive transient failures:

  - New `SecondLayerError` root with `shortMessage`, `code`, `docsUrl`, `metaMessages`, `retryable`, `retryAfterSeconds`, and `walk(predicate)` for cause-chain inspection. `ApiError` extends it; `AuthError`, `RateLimitError`, and `ValidationError` keep their class identity but are re-parented under `ApiError` — so `catch (e) { if (e instanceof RateLimitError) … }` now matches around Index and platform calls too, not just Streams. `Retry-After` is preserved as `retryAfterSeconds` instead of being stringified into prose.
  - Both consume loops (`index.*.consume`, `streams.events.consume`) now retry the page fetch on 429/5xx/network failures — a single transient error no longer kills an hours-long backfill. Configure with `retryCount`/`retryDelay` (same vocabulary as `@secondlayer/stacks` transports); a server `Retry-After` overrides the backoff. Retry wraps ONLY the fetch: `onBatch`/`onReorg` throws and 4xx responses always propagate. An optional `onError` observer fires before each retry sleep.
  - Operational errors carry a docs pointer (`docsUrl`, appended to the message), and `ByoBreakingChangeError` surfaces its DROP + rebuild DDL on `metaMessages` so a bare `console.error` shows the operator what to run.

### Patch Changes

- Updated dependencies [025779e]
  - @secondlayer/stacks@2.19.2

## 6.36.0

### Minor Changes

- 3abd001: Consumer and client guardrails:

  - `fetchImpl` is now honored by every platform client (`index`, `contracts`, `subgraphs`, `subscriptions`, `apiKeys`, `projects`, `batch`, `context`) — previously it was a documented option that was silently ignored, forcing tests to monkey-patch `globalThis.fetch` and blocking x402-wrapped fetches from composing with the typed client.
  - `finalizedOnly` consumers now throw a `ValidationError` when `onBatch` returns a cursor above the last delivered finalized event (e.g. `envelope.next_cursor`). Committing past the filtered unfinalized tail silently dropped those events forever; the loop now detects the one wrong return it can detect.
  - x402 base64 helpers and proof hex decoding no longer use `Buffer`, so payments and proof verification work on edge runtimes (Workers) where `Buffer` is not defined.

### Patch Changes

- Updated dependencies [a4a7699]
  - @secondlayer/subgraphs@3.20.0

## 6.35.0

### Minor Changes

- 0f1dac2: `index.events.list`, `.walk`, and `.consume` are now generic over the `eventType` literal, so the rows they hand back are narrowed to that event's own shape. `consume({ eventType: "ft_transfer" })` gives `onBatch` an `IndexFtTransfer[]` with `amount` and `sender` directly reachable; `"print"` gives `IndexPrint[]` with `payload.topic`.

  Every handler used to open with `if (e.event_type !== "ft_transfer") continue` purely to satisfy the compiler, because the rows arrived as the full `IndexEvent` union regardless of what was asked for.

  Non-breaking. A non-literal `eventType` still yields the union, so dynamic callers are unaffected, and `IndexEvent[]` remains assignable where it was before. The narrowing helper is exported as `IndexEventOf<T>`.

- f3c310b: `contractId` on `index.events` and `index.contractCalls` now accepts an array — `contractId: ["SP…sbtc-token", "SP…sbtc-registry"]` — so one consumer with one checkpoint can follow a protocol's whole contract set. Serialized as the comma list the API already uses on Streams; capped at 20 ids, and still mutually exclusive with `trait`.

  Previously `contractId` was a single string, so watching sBTC (four contracts) or spanning a `v3` → `v4` migration meant one consumer per contract: N poll loops, N checkpoints, and no single answer to "how far is my index complete".

  Use `trait` instead when you mean "every contract of a standard" — it resolves at read time and picks up contracts deployed after you ship.

- e2d50ef: `index.sbtc.events.consume()` and `index.sbtc.deposits.consume()` — checkpointed consumers over the decoded sBTC peg feed, with the same cursor commit, reorg rewind, and progress context as every other Index loop. Server-side `topic` filtering survives pagination, so mirroring one topic no longer means pulling all six.

  Previously the peg surface offered only `list` and `walk`. Neither checkpoints and neither handles reorgs, so building a durable sBTC index meant dropping to `events.consume({ eventType: "print" })` against the registry contract and filtering topics client-side — giving up the typed columns.

  `withdrawals` deliberately has no `consume`: the row is a lifecycle aggregate keyed by `request_id` that mutates as a peg-out moves REQUESTED → ACCEPTED/REJECTED, and a forward-only cursor would commit it once and never see it transition. Consume the append-only `events` feed and derive status from the `withdrawal-*` topics.

## 6.34.0

### Minor Changes

- Consumer `onBatch` now receives progress on its context: `height` (highest canonical block reached), `tipHeight`, and `blocksBehind`, alongside the existing `cursor`. Both the Index and Streams loops report it.

  Previously every consumer hand-rolled this from `items.at(-1)?.block_height ?? previous`, which only the loop can get right — the height has to survive empty pages (normal at the tip) and roll back to `fork_point_height - 1` after a reorg rewind. Deriving it from `cursor` is also wrong, since `Cursor.atHeight` encodes the foot of a block as `${height - 1}:<sentinel>`.

  Existing `onBatch` implementations read `ctx.cursor` and are unaffected. Code that _constructs_ a context — a test double standing in for `consume` — must now supply the three new fields. `StreamsBatchContext` is a deprecated alias for the shared `ConsumerBatchContext`.

## 6.33.1

### Patch Changes

- Export `resolveApiKey` from the package root. 6.33.0 documented it as part of
  the public surface, but it was only reachable from the internal module — so
  `import { resolveApiKey } from "@secondlayer/sdk"` failed to typecheck.

## 6.33.0

### Minor Changes

- Clients now fall back to the `SL_API_KEY` environment variable when no `apiKey`
  option is passed, matching the CLI and MCP server. Previously `new Index()` ran
  keyless even on a machine with a key exported, so a genesis backfill
  (`fromHeight: 0`) failed with `402 PAYMENT_REQUIRED` and the fix — passing the
  key through explicitly — was undocumented and easy to miss.

  An explicit `apiKey` still wins, including an explicit `""`, which is how you
  opt a client back into keyless reads on a machine that has a key exported. The
  resolver is exported as `resolveApiKey` and is guarded for browsers and edge
  runtimes where `process` is undefined.

## 6.32.0

### Minor Changes

- 013b220: Export the `IndexEvent` union members (`IndexFtTransfer`, `IndexPrint`, …) and the `consumeIndexFeed` types (`IndexFeedItem`, `IndexFeedEnvelope`, `IndexFeedFetcher`) from the package root, so consumers can name a narrowed event variant or a feed item directly.

### Patch Changes

- Updated dependencies [929aa00]
  - @secondlayer/shared@7.2.2

## 6.31.0

### Minor Changes

- 796f829: Add `index.pox5.events` — decoded PoX-5 print events from the pox-5 boot contract.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@7.2.1

## 6.30.0

### Minor Changes

- Export `decodeChainWebhook` and the chain-webhook type surface from the `@secondlayer/sdk` root. The decoder shipped in 6.29.0 but was never re-exported from `src/index.ts`, so `import { decodeChainWebhook } from "@secondlayer/sdk"` resolved to `undefined` at runtime and the result type `ChainWebhookDelivery` was unnameable without depending on the internal `@secondlayer/shared` package.

  The root export now also carries the types a decoder consumer needs to discriminate on `data.trigger` and read the matched event — `ChainWebhookDelivery`, `ChainReorgRollbackDelivery`, `ChainTestDelivery`, `ChainApplyDeliveryOf`, `ChainApplyEnvelope`/`ChainApplyEnvelopeOf`, `ChainReorgRollbackEnvelope`, `ChainReorgOrphanedEntry`, `ChainWebhookEnvelope`, `ChainEventEnvelope`, `ChainTxLevelEvent`, every `Chain{Stx,Ft,Nft,Print}*Data` variant, the sBTC event payloads (`SbtcDepositEvent`, `SbtcWithdrawalEvent`, `SbtcWithdrawalSweptConfirmedEvent`), plus `WebhookHeaderInput`, `StandardWebhooksHeaders`, and `verifyStandardWebhooksHeaders`. `ChainApplyDeliveryOf` is newly exported from `@secondlayer/shared` — previously module-private, so the generic apply-delivery shape couldn't be named at all.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@7.2.0

## 6.29.1

### Patch Changes

- x402's `resolveAccountNonce` now reads the account nonce through `@secondlayer/stacks`'s `getNonce` action instead of a hand-rolled `fetch` call — same behavior, routes through the SDK's typed error handling and retry policy.
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @secondlayer/shared@7.0.0
  - @secondlayer/stacks@2.14.1
  - @secondlayer/subgraphs@3.19.7

## 6.29.0

### Minor Changes

- Add `decodeChainWebhook(rawBody)`, a decode/validate helper for chain-subscription webhook deliveries that narrows to the new `ChainWebhookDelivery` type, mirroring `verifyWebhookSignature` beside it (verify the signature, then decode the body). Throws if the body isn't a `chain.*` delivery or if `type` and `data.trigger` disagree, so a future wire-shape drift fails loudly instead of silently mismatching a consumer's hand-rolled parser.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@6.39.0

## 6.28.2

### Patch Changes

- 91ee6cc: Index sBTC withdrawals list (`/v1/index/sbtc/withdrawals`) now returns settlement detail inline per row — `btc_confirmations`, `btc_block_height`, `confirmed_at` — alongside the existing `settlement_confirmed` flag. Previously only the single-withdrawal detail endpoint carried these, forcing N+1 fetches to render verified BTC-L1 settlement in a list.

## 6.28.1

### Patch Changes

- e0561fb: Collapse the 12 duplicated index `walk*` generators into a shared `keysetWalk` helper. Internal refactor; no behavior or public API change.

## 6.28.0

### Minor Changes

- b9a15b1: Surface BTC L1 settlement on the sBTC withdrawal read API: `/v1/index/sbtc/withdrawals/:request_id` now fills `settlement.{btc_confirmations,settlement_confirmed,btc_block_height,confirmed_at}` from the confirmer instead of nulls, the rolled-up withdrawals list carries a `settlement_confirmed` flag plus a `?settlement_confirmed=` filter, and the SDK types/`settlementConfirmed` param match.

### Patch Changes

- Updated dependencies [c63476a]
- Updated dependencies [236b683]
- Updated dependencies [6e570ea]
- Updated dependencies [69c50cc]
  - @secondlayer/subgraphs@3.17.0
  - @secondlayer/shared@6.38.0

## 6.27.2

### Patch Changes

- c48de2d: refactor(subgraphs): route query builders through canonical buildQuery

## 6.27.1

### Patch Changes

- f78a632: Collapse the duplicated 404→null try/catch in `get*` accessors into a single `BaseClient.requestOrNull` helper (no behavior change).

## 6.27.0

### Minor Changes

- 197b6a8: Add typed `index.sbtc` and `index.pox` accessors for the decoded sBTC peg and PoX reward-cycle surfaces (previously REST-only — callers had to hand-roll `fetch`):

  - `index.sbtc.deposits` (list/walk/get-by-bitcoin-txid), `index.sbtc.withdrawals` (list/walk/get-by-request-id), `index.sbtc.events` (list/walk), `index.sbtc.summary`.
  - `index.pox.cycles` (list/walk/get-by-reward-cycle).

  Exports the response/param types (`IndexSbtcDeposit`, `IndexSbtcWithdrawal`, `IndexSbtcEvent`, `IndexSbtcSummary`, `IndexPoxCycle`, and their envelopes).

## 6.26.1

### Patch Changes

- 3e26837: Route `Subgraphs.gaps`/`delete`/spec query building through the canonical `buildQuery` (now accepts booleans); identical URLs, less duplication.

## 6.26.0

### Minor Changes

- Add `txContext` option to `index.events` `list`/`walk`/`consume`. When set, each event carries its submitting transaction joined in (`tx_sender`, `tx_type`, `tx_status`, `tx_contract_id`, `tx_function_name`), avoiding a `/v1/index/transactions` call per event. For `print` events it's the only source of the submitting sender.

## 6.25.1

### Patch Changes

- Rename the decode plane off the `l2`/`layer2` naming (collides with the blockchain layer model — Bitcoin L1 / Stacks L2).

  - **shared**: DB schema type `l2_decoder_checkpoints` → `decoder_checkpoints` (and `L2DecoderCheckpointsTable` → `DecoderCheckpointsTable`); new migration `0103` renames the table and re-keys checkpoint names `l2.* → decode.*` in place (non-destructive — preserves cursors, no re-decode). Run migrations before booting the decoder. The internal Streams key/tenant defaults change to `sk-sl_streams_decode_internal` / `tenant_streams_decode_internal`.
  - **subgraphs**: streams-index block source falls back to the renamed internal Streams key default.
  - **sdk**: correct the webhook-verify JSDoc — issued signing secrets are bare 64-char hex (not `whsec_`-prefixed); `verifyWebhookSignature` handles both, but a generic Svix/Standard-Webhooks library will mis-base64-decode a bare-hex secret.

  Deploy note: the internal default key changed, so recreate api + decoder + subscription-processor together (a partial rollout 401s the decode reader until consistent).

- Updated dependencies
  - @secondlayer/shared@6.36.0
  - @secondlayer/subgraphs@3.15.2

## 6.25.0

### Minor Changes

- 7efbb8b: Streams response signatures are now verified **by default**. `createStreamsClient`
  (and `sl.streams.events.subscribe`) verify the ed25519 `X-Signature` on REST
  reads and the per-frame SSE signature without opting in. The default is
  _lenient_: the hosted API signs every response so it is verified, while an
  unsigned response from a self-hosted instance with no `STREAMS_SIGNING_PRIVATE_KEY`
  passes through — an _invalid_ signature always throws. Pass `verify: true` (or
  `{ publicKey }` to pin a PEM) for strict mode where a missing signature also
  throws, or `verify: false` to disable. Previously `verify` defaulted to off.

## 6.24.1

### Patch Changes

- 5300168: Fix a reorg off-by-one in the Index and Streams `consume()` loops. On a reorg,
  the consumer rewound to `Cursor.atHeight(forkPoint)`, which returned
  `${forkPoint}:0` — an _exclusive_ cursor, so the fork block's first event
  `(forkPoint, 0)` was never re-read and the new canonical run lost its first row.
  `Cursor.atHeight` now returns the true foot of the height
  (`${forkPoint-1}:<int4-max>`), so the rewind re-reads from `forkPoint:0`
  inclusive. Pairs with the example/docs `onReorg` rollback, which must delete
  `block_height >= fork_point_height` (inclusive of the fork block). Reorg
  envelope docstrings (`IndexReorg`/`StreamsReorg.new_canonical_tip`) corrected:
  it marks the first new-canonical position (`fork:0`, inclusive), not a directly
  resumable exclusive cursor.

## 6.24.0

### Minor Changes

- 1ef678a: `events.replay()` now forwards an optional `onReorg` to its live-tail seam — long-lived replay tails handle reorgs with the same contract as `consume()` (the dump-backfill phase is finalized and never reorgs)

## 6.23.1

### Patch Changes

- 8b7cf33: Fix dumps file downloads 404ing: manifest file paths are bucket-root-absolute while dumpsBaseUrl ends with the dataset prefix — fileUrl now strips the overlap so list() and download() resolve from one base URL (fixes `sl streams pull` and `events.replay` against prod dumps)

## 6.23.0

### Minor Changes

- 258b05e: Index checkpointed consumer: `index.events.consume()` and `index.contractCalls.consume()` — onBatch cursor commit, automatic reorg rewind to the fork point, `finalizedOnly` gated by `tip.finalized_height`, `fromHeight` backfill start; `IndexTip` now carries `finalized_height`

### Patch Changes

- f9c1f2a: README positioning: indexing-first mental model, correct public dumps auth, unified product naming

## 6.22.0

### Minor Changes

- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

### Patch Changes

- Updated dependencies [ab8360d]
- Updated dependencies [05b1b12]
  - @secondlayer/subgraphs@3.14.0
  - @secondlayer/shared@6.32.0

## 6.21.2

### Patch Changes

- 5333c43: Remove L1/L2/L3 layer terminology from user-facing descriptions and READMEs (Stacks is itself a Bitcoin L2 — the terms were confusing); describe surfaces as raw (Streams), decoded (Index), and your schema (Subgraphs). Also drop the stale "Foundation Dataset" template wording and refresh the api README Index endpoint list.
- Updated dependencies [db40071]
- Updated dependencies [8ac70d7]
- Updated dependencies [aef3e54]
- Updated dependencies [9ee7879]
  - @secondlayer/shared@6.31.0
  - @secondlayer/subgraphs@3.12.0

## 6.21.1

### Patch Changes

- 2132e2e: Scrub remaining references to the removed Datasets surface from READMEs, templates, and code comments.
- Updated dependencies [2132e2e]
- Updated dependencies [7a9a0d2]
  - @secondlayer/stacks@2.5.1

## 6.21.0

### Minor Changes

- 408e8b7: sl.batch() — up to 10 public /v1 reads in one round trip via POST /v1/batch
- 70004c0: withX402 caches PAYMENT-SESSION vouchers per origin — session-priced surfaces (Streams) settle once per session instead of per call
- 38dad1c: withX402 prepaid credit: balanceToken drawdowns (PAYMENT-BALANCE) and autonomous topUp policy

### Patch Changes

- 6fcd653: Deploy response types include start_block + start_block_clamped
- Updated dependencies [6fcd653]
- Updated dependencies [0449af7]
- Updated dependencies [5dc8fb3]
- Updated dependencies [3def7d4]
- Updated dependencies [38dad1c]
  - @secondlayer/shared@6.30.0
  - @secondlayer/subgraphs@3.11.0

## 6.20.0

### Minor Changes

- f242b9c: Add `streams.consume()` async-iterator yielding page batches (`{ events, cursor, tip, reorgs }`, configurable `intervalMs` tip polling, AbortSignal) and make `index.ftTransfers` / `index.nftTransfers` / `index.events` callable as shorthand for `.list()` (`.list`/`.walk` unchanged).
- cf8c86d: Subgraph visibility + open /v1 read surface. New managed deploys default `public` — anon-readable at `/v1/subgraphs/:name/:table` with the standard cursor envelope (`{ rows, next_cursor, tip }`), wildcard CORS, and anon rate limits; BYO-database deploys default `private` (reads require the owning account's `sk-sl_` key; anon resolution 404s). Public names are a single global namespace claimed on publish (409 `PUBLIC_NAME_TAKEN` on collision). CLI: `sl subgraphs deploy --visibility`, `sl subgraphs publish|unpublish`. SDK: `subgraphs.publish()/unpublish()/rows()`. MCP: `visibility` on `subgraphs_deploy`, new `subgraphs_publish`/`subgraphs_unpublish` tools. Shared: `subgraphs.visibility` column (migration 0092), deploy schema field, `PUBLIC_NAME_TAKEN` error code.
- 54611cd: x402 consumer DX: `withX402(fetch, { account })` drop-in (transparently pays on 402) and `createX402Client({ account, baseUrl })` (`.get/.post` returning `{ data, payment }`). Auto-resolves the payer nonce, selects an offer by `preferAssets` (sBTC-first default) with a `maxAmountPerCall` spend guard (`X402SpendGuardError` when nothing fits), and exposes the settlement receipt via `readX402Receipt`. All re-exported from `@secondlayer/sdk` (no longer subpath-only). See `docs/guides/x402-pay-per-call.md`.
- 2e52a78: Add `@secondlayer/sdk/x402`: a client for the x402 pay-per-request rail. `payAndRetry` runs a request, and on a 402 builds a signed (origin-only, gasless) `PAYMENT-SIGNATURE` from the challenge and retries — one call, no key, no STX. `buildSignedX402Payment`/`readX402Challenge` are exposed for custom flows.

### Patch Changes

- 6c6d2c9: x402 optimistic finality tier (Sprint B): Index/Streams now serve **near-instant** on broadcast-accept (the node admitting the sponsored tx to its mempool), reconciling asynchronously, instead of blocking ~5–29s for canonical confirmation. Gated per-principal by an optimistic gate (`x402/optimistic-gate.ts`) — a fixed-window velocity cap plus a reputation strike counter — that **fails closed** to confirmed-tier; high-value surfaces can stay `confirmed`. `settlePayment` gains a broadcast-no-await mode (`state: "optimistic"`), the catalog carries per-surface `finality` (Index/Streams default optimistic), and the worker reconciler now advances `pending → confirmed | reverted` and records a strike (shared Redis key, `x402StrikeKey`) on revert so repeat droppers lose optimism. Reconciliation confirms against our own indexed `decoded_events` (canonical-gated) — the same substrate the confirmed-tier serve verifies against — so it's self-contained / RPC-free. The SDK's `X402Receipt` now carries the settlement `state` (`optimistic` | `confirmed`).
- Updated dependencies [051bbc5]
- Updated dependencies [0640e37]
- Updated dependencies [49ce0e9]
- Updated dependencies [cf8c86d]
- Updated dependencies [8253e67]
- Updated dependencies [6c6d2c9]
- Updated dependencies [fb7acf4]
- Updated dependencies [8f2de58]
- Updated dependencies [389976a]
- Updated dependencies [2e52a78]
  - @secondlayer/shared@6.29.0
  - @secondlayer/stacks@2.5.0

## 6.19.0

### Minor Changes

- 93cf539: Add a prod-safe single-contract ABI source. New `GET /v1/contracts/:contractId` (registry lookup by id, `?include=abi` for the blob, 404 when absent), SDK `contracts.get(contractId, { includeAbi })`, and a `get_contract_abi` MCP tool. The MCP `scaffold_from_contract` tool now sources ABIs from this registry instead of the OSS/dedicated-only `/api/node/...` proxy (which 404s in prod), so it works in platform/prod.
- 161d558: Add `index.transactions.getProof(txId)` (SDK) and the `index_transaction_proof` MCP tool — fetch a transaction's inclusion proof (raw tx + signed Nakamoto header + merkle path) to verify trustlessly with `verifyTransactionProof`. 404 → null. The proof endpoint now degrades gracefully when the signed-header source (stacks-node) is unreachable: a typed `ProofNodeUnavailableError` → HTTP 503 `PROOF_NODE_UNAVAILABLE` instead of an opaque 500. The api container reads `STACKS_NODE_RPC_URL` (added as a compose env hook, empty by default) — set it to a reachable Nakamoto node to enable proofs in platform/prod.

## 6.18.0

### Minor Changes

- e9c270c: Index discovery + trait filtering for agents. Add `Index.discover()` (GET `/v1/index`) and an `index_discover` MCP tool exposing the live vocabulary — per-event-type columns, allowed/equality filters, and which types accept `trait` — wired into the context resource's discover-first hint. Add a `trait` filter (e.g. `sip-010`) to `index.events` / `index.contractCalls` SDK params and the `index_events` / `index_contract_calls` MCP tools, so `contracts_find → trait → one Index query` composes. (Trait runs through the `/events` and `/contract-calls` routes, which resolve it server-side; the `index_ft_transfers`/`index_nft_transfers` aliases don't take `trait` — use `index_events` with `event_type` for trait-scoped transfers.)
- 9436b6d: Streams discovery for agents. Thread a `dumpsBaseUrl` option through `SecondLayerOptions` → the streams client so `streams.dumps.*` works from the top-level SDK (MCP wires it from `SL_STREAMS_DUMPS_URL`). Add a `streams_dumps` MCP tool exposing the bulk parquet manifest (coverage, `latest_finalized_cursor`, per-file metadata + signed URLs) for cold backfill, and a `secondlayer://streams-filters` resource listing the firehose event types and the filter fields `streams_events`/`streams_consume` accept.
- 4037871: Subscriptions agent parity: expose `authConfig` (bearer receiver auth) on `subscriptions_create`/`subscriptions_update`, `name` (rename) on `subscriptions_update`, and `force` (idempotency suffix to re-run an already-replayed range) on `subscriptions_replay` + the SDK `replay()`. Add `CHAIN_TRIGGER_FIELDS` (derived from `ChainTriggerSchema`, never drifts) in shared and a `secondlayer://chain-triggers` MCP resource listing the filter fields each chain-trigger type accepts.

### Patch Changes

- Updated dependencies [4037871]
- Updated dependencies [fbdd5ae]
  - @secondlayer/shared@6.28.0
  - @secondlayer/stacks@2.4.0

## 6.17.0

### Minor Changes

- cc16ebc: Add `Datasets.get(slug, params)` — a generic reader that resolves any slug against the live `/v1/datasets` catalog and returns a uniform `{ rows, next_cursor, tip }` envelope for cursor and bespoke datasets alike (single-record datasets like `bns/resolve` come back as 0-or-1 rows). Known cursor slugs keep a network-free fast path; the catalog is fetched once and cached. The MCP `datasets_query` tool now routes through `get()`, so every dataset returned by `datasets_list` — including `bns/resolve`, `bns/names`, `bns/namespaces`, `network-health/summary`, and any dataset added later — is queryable, in either family (`sbtc-events`) or path (`sbtc/events`) slug form. `query()` is unchanged (cursor-only).
- 31ad555: Add a `projects` client (`list`/`get`/`create`/`update`/`delete`/`team`) for full project CRUD, and extend `apiKeys` with `list()` (metadata only — never the plaintext) and `revoke(id)` to complete the API-key lifecycle. The `context()` snapshot now includes `projects` and `apiKeys` so agents can see their own inventory before acting.

## 6.16.0

### Minor Changes

- 1c99bd0: Add typed `ByoBreakingChangeError` (exposes `reasons` + rebuild `plan`) thrown on a refused BYO breaking-change deploy (HTTP 422).

### Patch Changes

- Updated dependencies [bbd40f7]
- Updated dependencies [e98f20d]
  - @secondlayer/shared@6.27.0
  - @secondlayer/subgraphs@3.10.0

## 6.15.0

### Minor Changes

- e5684a5: Add `client.aggregate(spec)` to the typed subgraph table client plus the `queryTableAggregate` transport. SUM/MIN/MAX columns are compile-time numeric-only and the result type is inferred from the spec; sum/min/max values are lossless strings, counts are numbers.

### Patch Changes

- Updated dependencies [62e4d90]
- Updated dependencies [f773a6e]
  - @secondlayer/shared@6.26.0
  - @secondlayer/subgraphs@3.9.0

## 6.14.0

### Minor Changes

- 3a7f8a2: Export typed chain-subscription webhook envelopes. `ChainApplyEnvelope`, `ChainReorgRollbackEnvelope`, `ChainReorgOrphanedEntry`, and the `ChainWebhookEnvelope` union are now single-sourced in `@secondlayer/shared` (the subgraphs producer uses them) and re-exported from `@secondlayer/sdk`, so webhook consumers can type the `chain.*.apply` / `chain.reorg.rollback` bodies they receive instead of reading code.
- 2626eb5: Add `client.subscriptions.test(id)` — trigger a logged test delivery for a subscription. Returns `{ ok, statusCode, error, durationMs, deliveryId }`.
- 7ca9bf8: Advertise the seekable retention floor on Streams `/tip` and `/usage`: `oldest_seekable_height` + `oldest_cursor` (the oldest height/cursor the live API serves for the caller's tier; `null` = unlimited). Consumers can now tell how far back the live lane goes before falling to the cold dumps lane. The SDK `StreamsTip` type carries the new optional fields.

### Patch Changes

- Updated dependencies [3a7f8a2]
- Updated dependencies [14657ae]
- Updated dependencies [3a57c08]
- Updated dependencies [af82681]
- Updated dependencies [cb2f803]
- Updated dependencies [321e69c]
- Updated dependencies [abb689c]
- Updated dependencies [4b88e5c]
- Updated dependencies [1b41df2]
- Updated dependencies [6e6026d]
  - @secondlayer/shared@6.25.0
  - @secondlayer/subgraphs@3.8.0

## 6.13.0

### Minor Changes

- c171351: Add trustless transaction-inclusion proofs.

  `@secondlayer/shared/node/nakamoto` parses Nakamoto block headers and recomputes the block_hash, index_block_hash, and tx_merkle_root the chain commits to; `@secondlayer/shared/node/consensus` verifies a header's signer signatures against the reward cycle's signer set. The SDK adds `verifyTransactionProof` (anchored + consensus levels) and `fetchRewardSet`, letting a consumer confirm a transaction's inclusion in a block — and that ≥70% of signer weight attested to that block — without trusting Secondlayer.

### Patch Changes

- Updated dependencies [c171351]
  - @secondlayer/shared@6.24.0

## 6.12.0

### Minor Changes

- 2cb7eff: Type the Index `reorgs[]` field properly. The Index list envelopes (`/transactions`, `/contract-calls`, `/stacking`, and the ft/nft/event feeds) declared `reorgs: never[]`, forcing TS callers to cast even though the API returns real reorg records. They now use a new exported `IndexReorg` type (`{ id, detected_at, fork_point_height, old_index_block_hash, new_index_block_hash, orphaned_range: {from,to}, new_canonical_tip }`) so consumers can read `orphaned_range`/`new_canonical_tip` to reconcile a reorg without a cast.

## 6.11.0

### Minor Changes

- 39f4243: Verify the bulk dumps manifest signature by default. `createStreamsClient` now defaults `verifyDumpsManifest` to `true`, so `client.dumps.list()` (and `events.replay()`, which hydrates from dumps) checks the manifest's ed25519 signature against the published Streams key before trusting any file sha256 — closing the gap where a tampered manifest+file pair verified cleanly. All published manifests are now signed, so this is transparent for consumers pointing at Secondlayer; pass `verifyDumpsManifest: false` to opt out. A missing or invalid signature throws `StreamsSignatureError`.

## 6.10.0

### Minor Changes

- 015e39d: Add opt-in verification of the bulk dumps manifest signature. `createStreamsClient({ verifyDumpsManifest: true })` makes `client.dumps.list()` check the manifest's ed25519 signature against the published Streams key before any file sha256 is trusted — a sha256 is only as trustworthy as the manifest that carries it. It reuses the same key source as the live-response `verify` option (pinned PEM or `/public/streams/signing-key`). Defaults off so existing consumers are unaffected until historical manifests have been backfilled with signatures; an unsigned or tampered manifest throws `StreamsSignatureError` when enabled.
- 189e379: Add `client.events.subscribe(...)` for the real-time Streams SSE push surface. It calls `onEvent` for each new canonical event as the server pushes it — chain cadence rather than the long-poll's 500ms empty backoff — and returns an unsubscribe function. Unlike a browser `EventSource` it uses a fetch-based reader so it can send the mandatory `Authorization` header (Streams is key-mandatory) and an `AbortSignal`; it reconnects from the last delivered cursor on a dropped connection. When the client was created with `verify`, each frame's inline ed25519 signature is checked before the event is delivered.
- 61ef1d4: Sign every subscription webhook with a universal ed25519 signature, regardless of body format. Previously only the `standard-webhooks` format carried an HMAC; `raw`, `cloudevents`, `trigger`, `cloudflare`, and `inngest` deliveries carried no Secondlayer proof, so a receiver had no way to verify a payload came from us. Each delivery now also gets `webhook-id` + `X-Secondlayer-Signature` (ed25519 over `${webhook-id}.${body}`) + `X-Secondlayer-Signature-KeyId`, signed with a single platform key (`SECONDLAYER_WEBHOOK_SIGNING_PRIVATE_KEY`, falling back to the existing `STREAMS_SIGNING_PRIVATE_KEY`). Body shapes stay format-specific. Receivers verify with the new `verifySecondlayerSignature(rawBody, headers, publicKeyPem)` SDK helper against the published public key — no per-subscription secret. Signing is a no-op when no key is configured, so it is safe to ship before the key is provisioned. Also publishes `@secondlayer/shared/crypto/ed25519` as an importable subpath.

### Patch Changes

- 0424f52: Add `reorgs[]` to the Index `/v1/index/stacking` response so a client tracking stacking actions gets the same height-granular reorg reconciliation signal as `/contract-calls` and `/transactions`. `getStackingResponse` now reads `readChainReorgsForHeightRange` over the returned block-height range (over-inclusive, never under-reports; skipped on an empty page), and the SDK `StackingEnvelope` carries the matching `reorgs` field.
- Updated dependencies [5b7fccf]
- Updated dependencies [fd8503b]
- Updated dependencies [958c883]
- Updated dependencies [b044f39]
- Updated dependencies [434c947]
- Updated dependencies [eccd246]
- Updated dependencies [250e910]
- Updated dependencies [f1706c0]
- Updated dependencies [61ef1d4]
  - @secondlayer/subgraphs@3.7.3
  - @secondlayer/shared@6.23.0

## 6.9.1

### Patch Changes

- 33bba4d: Document the API-key product/scope model in the package READMEs: an `account` key is the owner credential (reads Streams + Index, and is the only key that can mint), while `streams`/`index` keys are scoped reads that cannot mint. Adds the key-mint paths — `sl.apiKeys.create()`, `sl keys create`, and the `account_create_key` MCP tool.

## 6.9.0

### Minor Changes

- a777de7: Add an agent orientation snapshot available to every surface, not just MCP. `SecondLayer.context()` (SDK) assembles, concurrently and degrading to `null` per field, the account, live Streams + Index tips, your subgraphs/subscriptions (with a per-status breakdown), and any in-flight reindex operations. The MCP `secondlayer://context` resource now builds on this — so it gains the tips, subscription health, and in-flight operations it lacked — and `sl context` (CLI) prints the same snapshot so non-MCP agents aren't context-starved.
- e0f9499: Agent-reachable, hardened API-key mint. A headless agent holding an account-level (owner) key can now self-provision a SCOPED `streams`/`index` read key via `POST /v1/api-keys` — no dashboard. The minted key is always scoped (never an account/superkey), inherits the account plan's tier, is per-IP rate limited, and is bounded by a per-account active-key ceiling. Surfaced as `sl.apiKeys.create()` (SDK), `sl keys create` (CLI), and the `account_create_key` MCP tool.

  Also closes a privilege-escalation hole on the existing `POST /api/keys`: it accepted any valid credential and did no product check, so a leaked scoped key could mint an account superkey. Minting is now owner-gated (a dashboard session or an `account`-product key), and non-session callers are confined to scoped keys with an inherited tier.

- a9be0a3: Let an agent read its own consumption and limits. `GET /v1/streams/usage` and `GET /v1/index/usage` return the account's events today + this month for that product plus its tier limits (Streams: rate limit + retention days; Index: rate limit), reusing the existing metering. Streams is key-mandatory; Index requires a Build+ key (anonymous → 401). Surfaced as `sl.streams.usage()` / `sl.index.usage()` (SDK) and the `streams_usage` / `index_usage` MCP tools, and listed in the `/v1/streams` and `/v1/index` discovery routes.
- 22725d0: Expose subgraph operation status so agents can poll a reindex/backfill to completion instead of guessing. `reindex`/`backfill`/`stop` already return an `operationId`; now `GET /api/subgraphs/:name/operations/:id` returns that operation's live status (kind, status, processed blocks, a derived 0–1 progress, error, timestamps), and `GET /api/subgraphs/:name/operations` lists recent operations. Surfaced as `sl.subgraphs.getOperation(name, id)` / `sl.subgraphs.operations(name)` (SDK) and the `subgraphs_operation` MCP tool. Backed by the existing `subgraph_operations` table — no migration.

### Patch Changes

- 80433eb: Consolidate the decoded event-type vocabulary into a single `@secondlayer/shared` source (`DECODED_EVENT_TYPES`, `STREAMS_EVENT_TYPES`, and the now-exported `CHAIN_TRIGGER_TYPES`), replacing the duplicate literal copies in the SDK, indexer, and MCP tools. The MCP context resource now generates its `whatYouCanDo` capability list from the live tool registry, so it can no longer drift behind the actual tool surface.
- Updated dependencies [80433eb]
- Updated dependencies [22725d0]
  - @secondlayer/shared@6.18.0

## 6.8.0

### Minor Changes

- bb96d3f: feat: `trigger.*` chain-subscription builders + MCP chain support

  Expose ergonomic chain-trigger builders for direct chain-level subscriptions from the SDK root, and let the MCP `subscriptions_create` tool create chain subscriptions.

  - SDK now exports `trigger` (`import { trigger } from "@secondlayer/sdk"`) with one builder per event type (`trigger.contractCall`, `trigger.ftTransfer`, …), plus the `ChainTrigger` / `SubscriptionKind` types. Use as `subscriptions.create({ triggers: [trigger.contractCall({ ... })] })`. Raw `triggers` objects still work. (Renamed from the previously-unreachable `on` export to avoid colliding with `@secondlayer/stacks`'s subgraph-source `on`.)
  - MCP `subscriptions_create` accepts a `triggers` array (chain subscription) as an alternative to `subgraphName`/`tableName` (subgraph subscription).

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.17.0

## 6.7.0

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
  - @secondlayer/subgraphs@3.7.0

## 6.6.0

### Minor Changes

- 30033cf: Expose raw hex `function_args_hex` on `/v1/index/transactions` (the `contract_call` sub-object) alongside the decoded `function_args`, for consumers that decode ClarityValues themselves (`decode(function_args_hex[i]) === function_args[i]`). Used by the subgraph runtime's Index source to reconstruct contract_call transactions identically to the DB tap.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.15.0
  - @secondlayer/subgraphs@3.6.0

## 6.5.0

### Minor Changes

- 65b7839: Add a `contract_id` filter to `/v1/index/mempool` (and `sl.index.mempool.list/walk({ contractId })`) — watch pending calls to a single contract in one query, for keepers and agent feeds.

## 6.4.0

### Minor Changes

- 4b96a8a: Add mempool (pending transactions) to the Index API.

  The indexer now persists unconfirmed transactions from the Stacks node's `/new_mempool_tx` observer callback (deriving the txid from raw_tx), evicts them on confirmation (block ingest) or drop (`/drop_mempool_tx`), and sweeps stuck rows. The Index API serves them at `GET /v1/index/mempool` (filter by `sender`/`type`, cursor-paginated) and `GET /v1/index/mempool/:tx_id` — full pending-transaction documents (fee/nonce/post-conditions decoded from raw_tx), minus the block-anchored fields, plus `received_at`. Mempool reads are never cacheable (volatile). New SDK client: `index.mempool` (`list`/`walk`/`get`).

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.14.0

## 6.3.0

### Minor Changes

- 6088df9: Expand the Index API with canonical block-hash map, blocks, full transaction documents, and PoX-4 stacking, plus finality-gated HTTP caching across all Index reads.

  New endpoints: `GET /v1/index/canonical`, `/v1/index/blocks` (+ `/:height_or_hash`), `/v1/index/transactions` (+ `/:tx_id`, full documents with fee/nonce/post-conditions decoded from `raw_tx`), and `/v1/index/stacking`. All Index responses now carry `Cache-Control` and ETag/304 for finalized ranges. New SDK clients: `index.canonical`, `index.blocks`, `index.transactions`, and `index.stacking` (each with `list`/`walk`, and `get` for blocks/transactions).

## 6.2.1

### Patch Changes

- 43325d9: Sync package READMEs with the newly added surfaces: SDK datasets/contracts root clients, MCP datasets/index/streams/contracts tools + `secondlayer://context` resource + account update/billing, and CLI `sl index` / `projects delete` / data-products read commands.

## 6.2.0

### Minor Changes

- 78c6fd4: Expose `datasets` and `contracts` clients on the `SecondLayer` root client. `sl.datasets` reaches the Foundation Datasets API (including the `listDatasets()` catalog), and the new `sl.contracts.list({ trait })` wraps `/v1/contracts` for trait-based contract discovery.

## 6.1.0

### Minor Changes

- 727e130: `events.consume()` now owns reorg handling and checkpoint computation. New `onReorg(reorg, { cursor })` callback fires once per deduped reorg — roll your projection back to `reorg.fork_point_height` and the SDK rewinds the cursor and re-reads the now-canonical events (the re-reported-reorg loop and fork-point math are handled internally). New `finalizedOnly` flag emits only immutable events and never surfaces reorgs. `onBatch` gains a third `ctx` arg carrying the checkpoint cursor to persist (the last finalized event in `finalizedOnly` mode, else `next_cursor`). Exposes a `Cursor` helper (`atHeight`, `parse`) and documents `event.cursor` as the projection primary key. All additions are optional and back-compatible; the return-a-cursor path is unchanged.

### Patch Changes

- 5603d5a: Index and Streams clients build query strings through one canonical `buildQuery` helper instead of three copy-pasted append helpers; fixes a dangling `?` on `/v1/index/events` when called with no filters.
- 63e7e6c: Validate stream cursors when parsing. A malformed `from` cursor passed to `events.replay()` previously parsed to `NaN` and silently dropped all dump files / mis-seamed the live tail; it now throws `ValidationError`.
- eb7dc43: Streams ft/nft transfer decoders reuse the shared `_payload` helpers instead of inlining their own copies; decoded output and error messages are unchanged.
- Updated dependencies:
  - @secondlayer/shared@6.13.0

## 6.0.0

### Major Changes

- 5fcd621: `StreamsEvent` is now a discriminated union keyed on `event_type`, so `event.payload` narrows to a typed per-type shape (e.g. `FtTransferPayload`, `PrintPayload`) once the type is checked — no manual casting or guard call needed.

  BREAKING: `payload` is no longer `Record<string, unknown>`, and `StreamsEventPayload` is now the union of the per-type payloads. Code that read arbitrary keys off `event.payload` without first narrowing on `event_type` (or using a guard like `isFtTransfer`) will now fail to type-check. Narrow on `event_type`, use the `isX`/`decodeX` helpers, or cast untyped wire data to the specific payload type.

### Minor Changes

- 655db50: Add exclusion and multi-value filters to the Streams events firehose. `not_types` excludes event types, and `contract_id`, `sender`, and `recipient` now accept comma-separated lists (matching any value). Exposed on `GET /v1/streams/events`, the SDK (`events.list/consume/stream` accept `notTypes` and `string | string[]` filters), and the `sl streams events`/`consume` CLI (`--not-types`, `--sender`, `--recipient`, comma lists on `--contract-id`).

  No new indexes: `not_types` narrows the existing `type IN (...)` set and the list filters reuse the same range-bounded `events.data` access path as the single-value filters, so the query plan is unchanged.

- 5fcd621: Streams `verify` now survives a signing-key rotation. The client caches the key id alongside the public key and compares it against the `X-Signature-KeyId` response header; when the server rotates, a fetched key is refreshed once and re-verified, while a pinned key fails closed on a mismatch. Previously the public key was cached for the client's lifetime, so verification broke until the process restarted.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.12.0

## 5.9.0

### Minor Changes

- 06e4810: `createStreamsClient` gains a `dumps` namespace (set `dumpsBaseUrl` to the public bulk bucket): `dumps.list()` fetches the parquet manifest, `dumps.fileUrl(file)` resolves a file's URL, and `dumps.download(file)` fetches a parquet and verifies its sha256 against the manifest. Backs "download all the raw data" bulk backfill.
- 3cea0d5: Streams types expose finality: `StreamsEvent.finalized?` and `StreamsTip.finalized_height?` reflect the new fields the API returns, so consumers can tell which events are past the burn-confirmation finality boundary (immutable).
- bedeb1d: Add `events.replay({ from, onDumpFile, onBatch })`: backfill from bulk dumps then continue live in one call. It iterates finalized dump files in block order (you process the parquet with your own tooling via `onDumpFile`), then tails live from the manifest's `latest_finalized_cursor` — exclusive input, so there's no gap or duplicate at the dump→live seam.
- 9ee756c: `createStreamsClient` gains an optional `verify` hook (default off): pass `true` to fetch the server's ed25519 public key, or `{ publicKey }` to pin one. When enabled, every response's `X-Signature` is verified over the raw body and a mismatch/missing signature throws the new `StreamsSignatureError`.
- 48a8b08: Streams events now support `sender`, `recipient`, and `asset_identifier` filters on `/v1/streams/events` (and the SDK `events.list`/`consume`/`stream`), matching Index's principal/asset filters. They apply as exact-match predicates on the raw event payload, so event types lacking the field simply don't match — the firehose narrows naturally. Closes the query-parity gap with Index.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.11.0

## 5.8.0

### Minor Changes

- 501e095: Add realtime subgraph row streaming over Server-Sent Events. A new endpoint `GET /api/subgraphs/<name>/<table>/stream` pushes rows as they're indexed (go-forward by default, `?since=<block>` to replay then tail), accepting the same column filters as the list endpoint. The SDK's typed client gains `subgraph.<table>.subscribe(onRow, { where, since })`, which opens the stream and returns an unsubscribe function — a browser-friendly way to react to indexed data live without running a webhook receiver.

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@3.5.0

## 5.7.0

### Minor Changes

- 96fd583: Add the burnchain rewards dataset: Bitcoin PoX reward payouts and reward-set membership, indexed from the stacks-node `/new_burn_block` event. Served at `/v1/datasets/burnchain/rewards` (filter by `recipient`) and `/v1/datasets/burnchain/reward-slots` (filter by `holder`), cursor-paginated by burn block height. New SDK clients `datasets.burnchainRewards` and `datasets.burnchainRewardSlots` (list/walk), and `sl datasets query burnchain-rewards`. Go-forward only.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.10.0

## 5.6.0

### Minor Changes

- ae8b749: Add a typed Datasets client and `sl datasets` CLI command for the Foundation Datasets (`/v1/datasets/*`) — previously HTTP-only. The SDK `Datasets` client offers uniform `list`/`walk` (cursor) for the event datasets (sBTC, BNS, PoX-4, STX transfers) plus bespoke methods for BNS names/namespaces/resolve and network-health. `sl datasets list` / `sl datasets query <dataset> --filter k=v` query from the terminal. Adds an `address` super-filter to the pox-4 calls dataset that matches a stacker's activity across any role (caller, stacker, or delegate_to).
- 948c0d5: Add `in`/`notIn`/`like` filter operators and deterministic multi-column ordering to the subgraph query client. `findMany`/`count` now accept `{ col: { in: [...] }, name: { like: "a%" } }` and `orderBy: [["blockHeight","desc"],["id","asc"]]`. All values are parameterized server-side (`IN ($1,$2,…)`); `in`/`notIn` are comma-encoded over REST so values cannot contain commas.

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@3.4.0

## 5.5.0

### Minor Changes

- 4657c71: Index now serves `stx_lock` (stacking lock) events via `GET /v1/index/events?event_type=stx_lock`. The locked principal maps to `sender`, the locked uSTX to `amount`, and `unlock_height` rides in `payload` (`{ unlock_height }`) — filterable by `sender`. SDK adds `decodeStxLock` / `isStxLock` + `DecodedStxLock` types and the `IndexStxLock` client variant. No migration: reuses the existing `decoded_events.payload` jsonb column.

## 5.4.0

### Minor Changes

- d2358b1: `Index` client gains `events.list/walk` — generic decoded events keyed by `event_type`, returning a discriminated `IndexEvent` union (transfers, mints, burns, and `print`) — and `contractCalls.list/walk` for decoded contract-call transactions, alongside the existing `ftTransfers`/`nftTransfers`. Cursors are opaque and per-endpoint (events use `block_height:event_index`, contract-calls use `block_height:tx_index`).

## 5.3.0

### Minor Changes

- 8557963: Index now serves decoded contract-call transactions. `GET /v1/index/contract-calls` returns each `contract_call` tx with its decoded `function_name`, positional `args` (Clarity values decoded to JSON), `result`, and `result_hex` — filterable by `contract_id`, `function_name`, and `sender`, cursor-paginated on `<block_height>:<tx_index>`. Sourced from the transactions table (canonical via block height); always returns `reorgs: []`.

  SDK exports `decodeClarityValue` / `toJsonSafe` (a hex-Clarity-value → JSON-safe decoder, now shared by the print decoder and reusable by callers).

## 5.2.0

### Minor Changes

- 81fc2d8: Index now decodes and serves Clarity `print` events. `GET /v1/index/events?event_type=print` returns each print's `topic`, the Clarity `value` decoded to JSON (uints as strings, buffers as `0x…` hex, tuples as objects), and the canonical `raw_value` hex — filterable by `contract_id`.

  SDK adds `decodePrint` / `isPrint` and the `DecodedPrint` types (depends on `@secondlayer/stacks` for Clarity decoding). A nullable `payload` JSONB column is added to `decoded_events` to hold decoded values that don't fit the flat transfer columns. The indexer runs a `print` decoder; the API registry and OpenAPI expose it.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.8.0

## 5.1.0

### Minor Changes

- 239e2f2: Index now decodes and serves STX transfers, mints, and burns for tokens. `GET /v1/index/events` accepts `event_type` of `stx_transfer`, `stx_mint`, `stx_burn`, `ft_mint`, `ft_burn`, `nft_mint`, and `nft_burn` alongside the existing transfer types.

  SDK adds `decodeStxTransfer`, `decodeStxMint`, `decodeStxBurn`, `decodeFtMint`, `decodeFtBurn`, `decodeNftMint`, `decodeNftBurn` (plus their decoded types, `is*` guards, and the `DecodedEventColumns` helper) and widens `DecodedEventRow` to the full set. The indexer runs a decoder per new type; the API registry and OpenAPI expose them with per-type filters.

## 5.0.0

### Major Changes

- b0035b2: Rename streams `index_block_hash` to `block_hash` on `StreamsEvent`, `StreamsTip`, and `StreamsCanonicalBlock`. The field always carried the block header hash (matching Hiro's `hash`), not the Stacks index block hash.

## 4.0.2

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/shared@6.4.5
  - @secondlayer/subgraphs@3.2.1

## 4.0.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@3.0.0

## 4.0.0

### Major Changes

- 71e80cd: fix(sdk): verifyWebhookSignature now validates the real Standard Webhooks delivery format

  The previous implementation validated a Stripe-style `x-secondlayer-signature` header that no Secondlayer delivery format actually emits — so it returned `false` for every real webhook. The signature has changed:

  ```ts
  // before — validated nothing in production
  verifyWebhookSignature(rawBody, signatureHeader: string, secret, toleranceSeconds?)

  // after — validates `standard-webhooks` (the default format)
  verifyWebhookSignature(rawBody, headers, secret, toleranceSeconds?)
  ```

  `headers` accepts a plain object (Express `req.headers`), a Fetch `Headers` instance (Hono / Bun / Workers), or a callback `(name) => value`. Header lookup is case-insensitive.

  Also exports `StandardWebhooksHeaders` and `verifyStandardWebhooksHeaders` (the lower-level helper from `@secondlayer/shared/crypto/standard-webhooks`) for advanced cases.

## 3.6.1

### Patch Changes

- faa0c64: `BaseClient` now serializes BigInt values in request bodies to strings (via a JSON.stringify replacer) and surfaces body-encoding failures with a clear error message instead of masking them as "Cannot reach API". Fixes `sl subgraphs deploy` silently failing on configs that use bigint literals (e.g. `minAmount: 1_000_000n` in an `stx_transfer` filter).

## 3.6.0

### Minor Changes

- e9e50d7: Drop tenant URL auto-resolution and ephemeral JWT minting. Subgraphs and subscriptions now route through the platform API alongside Streams and Index — pass your `sk-sl_*` key as `apiKey` and the SDK uses it directly. Removed: `tenantBaseUrl` constructor option, `requestAtTenant`/`requestTextAtTenant`, `getTenantSession`, `getTenantBaseUrl`, `mintTenantSession`, `MintEphemeralResponse`/`TenantSession` types.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.3.4

## 3.5.4

### Patch Changes

- fc9fbc0: fix subgraphs + subscriptions returning "Malformed JWT" 401 on tenant URLs. SDK 3.5.3's auto-resolve landed on the right tenant URL but kept sending the platform `sk-sl_*` key as Bearer — tenant containers expect a short-lived HS256 JWT. SDK now mints an ephemeral JWT via `POST /api/tenants/me/keys/mint-ephemeral` on first tenant call (which returns both `apiUrl` + `serviceKey` in one round-trip, replacing the previous `/api/tenants/me` resolver), caches the session, and refreshes 30 s before the 5-min TTL expires. `tenantBaseUrl` constructor option still bypasses the mint flow for OSS / staging setups where the same `apiKey` works against both surfaces.

## 3.5.3

### Patch Changes

- 34c7d2e: auto-resolve tenant baseUrl for subgraphs + subscriptions; expose `ApiError.code`. previously `sl.subgraphs.list()` and `sl.subscriptions.list()` 404'd on the documented default `baseUrl` because those routes don't run on the platform api — they live on per-tenant containers. the SDK now lazily resolves the tenant url via `/api/tenants/me` on first tenant-resource call, caches it, and routes requests there. opt-out via `tenantBaseUrl` constructor option (OSS / staging / custom routing). `ApiError` gains a `code` field populated from the api's `{error, code}` envelope so callers don't have to dig into `err.body` for `VALIDATION_ERROR`, `NOT_FOUND`, etc. distinctive codes for tenant resolution failures: `TENANT_SUSPENDED`, `NO_TENANT`.

## 3.5.2

### Patch Changes

- 57a1472: fix `decodeNftTransfer` reading wrong payload field. live streams emits the token id as a typed Clarity value at `payload.value` (e.g. `{UInt: 52}`) and the canonical hex at `payload.raw_value`. the decoder was reading `payload.value` and throwing on every event, leaving `decoded_events` empty for `nft_transfer`. now prefers `raw_value`, mirroring the indexer 1.3.7 sbtc/bns fix.

## 3.5.1

### Patch Changes

- 3c53cb4: fix(streams): pipe contractId through events.consume / events.stream

  The streams events consumer had no way to push a server-side `contract_id` filter into the events fetch — only `types` was forwarded. On a backfill from a stale checkpoint that translates to "scan every print event in the cursor range across every contract," which on mainnet hit socket-close timeouts and stalled the BNS decoder. SDK `events.consume` / `events.stream` now accept `contractId` and forward it to the API; the BNS decoder uses it for the BNS-V2 mainnet contract.

## 3.5.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.1.0

## 3.4.0

### Minor Changes

- 8e80efe: Add bounded Streams iterator controls for page limits, empty-poll limits, and bounded consumption mode.

## 3.3.2

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.0.0
  - @secondlayer/subgraphs@2.0.0

## 3.3.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@5.0.0
  - @secondlayer/subgraphs@1.3.3

## 3.3.0

### Minor Changes

- f8645e8: Add generated subgraph API specs for OpenAPI, compact agent schemas, and Markdown docs across shared, SDK, CLI, and MCP surfaces.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@4.4.0

## 3.2.2

### Patch Changes

- 1a3a80d: Harden tenant runtime environment injection, subgraph operation cleanup, subscription scoping, and destructive CLI error handling.
- Updated dependencies [1a3a80d]
  - @secondlayer/subgraphs@1.3.2
  - @secondlayer/shared@4.3.3

## 3.2.1

### Patch Changes

- Add optional subgraph operation fields to reindex, backfill, deploy, and stop response typings.

- Updated dependencies []:
  - @secondlayer/shared@4.3.0
  - @secondlayer/subgraphs@1.3.0

## 3.2.0

### Minor Changes

- Add CLI bearer-token subscription auth, deploy-time subgraph startBlock overrides, and MCP deploy startBlock support.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.2.0

## 3.1.0

### Minor Changes

- Add the agent-native subscription golden path: shared subscription schemas, schema-aware API and CLI validation, first-class `sl subscriptions` lifecycle commands, MCP lifecycle parity, and updated subscription docs.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.1.0

## 3.0.1

### Patch Changes

- Minor error-message nits and README updates.

- Updated dependencies []:
  - @secondlayer/shared@4.0.0
  - @secondlayer/subgraphs@1.1.0

## 3.0.0

### Major Changes

- [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Drop `sl.sentries` client; subgraphs-only surface. Workflows and sentries packages removed from the repo.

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

- [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Subscriptions CRUD surface — new `sl.subscriptions.*` client plus the DB schema + query helpers that back it.

  - SDK: `sl.subscriptions.create/list/get/update/delete/rotateSecret/pause/resume` with `CreateSubscriptionResponse` returning a one-time `signingSecret`.
  - Shared: Migration `0057_subscriptions` creates `subscriptions` + `subscription_outbox` + `subscription_deliveries` with the `subscriptions:new_outbox` notify trigger. Kysely types for all three tables. New `standard-webhooks` signing helper (matches Svix reference vectors). Subscription queries with encrypted signing secrets (reuses `crypto/secrets`).
  - OSS bootstrap: `SECONDLAYER_SECRETS_KEY` autogenerates to `.env.local` on first use when `INSTANCE_MODE=oss`.

  No delivery yet — the emitter worker + outbox draining lands Sprint 3. Platform-mode mirror table deferred to a follow-up.

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8), [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64)]:
  - @secondlayer/shared@3.0.0
  - @secondlayer/subgraphs@1.0.0

## 3.0.0-beta.2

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

## 3.0.0-beta.1

### Minor Changes

- Subscriptions CRUD surface — new `sl.subscriptions.*` client plus the DB schema + query helpers that back it.

  - SDK: `sl.subscriptions.create/list/get/update/delete/rotateSecret/pause/resume` with `CreateSubscriptionResponse` returning a one-time `signingSecret`.
  - Shared: Migration `0057_subscriptions` creates `subscriptions` + `subscription_outbox` + `subscription_deliveries` with the `subscriptions:new_outbox` notify trigger. Kysely types for all three tables. New `standard-webhooks` signing helper (matches Svix reference vectors). Subscription queries with encrypted signing secrets (reuses `crypto/secrets`).
  - OSS bootstrap: `SECONDLAYER_SECRETS_KEY` autogenerates to `.env.local` on first use when `INSTANCE_MODE=oss`.

  No delivery yet — the emitter worker + outbox draining lands Sprint 3. Platform-mode mirror table deferred to a follow-up.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@3.0.0-beta.1

## 3.0.0-alpha.0

### Major Changes

- Drop `sl.sentries` client; subgraphs-only surface. Workflows and sentries packages removed from the repo.

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2)]:
  - @secondlayer/shared@3.0.0-alpha.0
  - @secondlayer/subgraphs@1.0.0-alpha.0

## 2.0.0

### Major Changes

- [`2024259`](https://github.com/ryanwaits/secondlayer/commit/2024259c0a474dcede50fa8d6fb4018877632435) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Production hardening for dedicated hosting.

  - Per-tenant `pg_dump` backups on an hourly + daily retention ladder; systemd units + Storage Box upload.
  - Agent monitors tenant-pg backup freshness, tenant container health (unhealthy + sustained memory pressure).
  - SSH bastion container gives tenants a direct `DATABASE_URL` via `ssh -L`. New endpoints: `GET /api/tenants/me/db-access`, `POST/DELETE /api/tenants/me/db-access/key`. New CLI: `sl instance db`, `sl instance db add-key <path>`, `sl instance db revoke-key`.
  - `tenant_usage_monthly` table records peak/avg/last storage per month for future billing.
  - `provisioning_audit_log` table captures provision/resize/suspend/resume/rotate/teardown/bastion events.
  - Marketplace removed across the monorepo (SDK, shared schemas + queries, API routes, CLI command, dashboard pages + routes). DB migration for the `0022_marketplace` columns intentionally not reverted — profile columns on accounts are kept for general use; `is_public/tags/description/forked_from_id` stay on `subgraphs` as history and can be dropped in a later migration.

### Patch Changes

- Updated dependencies [[`2024259`](https://github.com/ryanwaits/secondlayer/commit/2024259c0a474dcede50fa8d6fb4018877632435)]:
  - @secondlayer/shared@2.1.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`ebea60d`](https://github.com/ryanwaits/secondlayer/commit/ebea60da47f6fd12d1052166aa929951f5a0cb2b), [`7567649`](https://github.com/ryanwaits/secondlayer/commit/756764942865fbcc6d98608861abfbda2e175a86), [`26c090c`](https://github.com/ryanwaits/secondlayer/commit/26c090ce6290ddc5cf42ea8b72e87e80c1a3e786), [`416f7c4`](https://github.com/ryanwaits/secondlayer/commit/416f7c4a53bcc7c96362f23c19e9b715622819d7), [`2605a4f`](https://github.com/ryanwaits/secondlayer/commit/2605a4fb3b558c942cddef2955709088f1c67450)]:
  - @secondlayer/shared@2.0.0
  - @secondlayer/subgraphs@0.11.8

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

- [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Server-side subgraph bundler + source capture, mirroring the workflows authoring loop.

  - **API**: new `POST /api/subgraphs/bundle` runs `bundleSubgraphCode` from `@secondlayer/bundler` and returns `{ name, version, sources, schema, handlerCode, sourceCode, bundleSize }`. `BundleSizeError → 413`, other failures → 400 with `code: "BUNDLE_FAILED"`. New `GET /api/subgraphs/:name/source` returns the original TypeScript source for deployed subgraphs, or a `readOnly` payload for rows predating the migration. `POST /api/subgraphs` now threads `sourceCode` through `deploySchema` so the original source is persisted on deploy.
  - **SDK**: new `subgraphs.bundle({ code })` and `subgraphs.getSource(name)` methods + `BundleSubgraphResponse` / `SubgraphSource` types.
  - **shared**: migration `0031_subgraph_source_code` adds `source_code TEXT NULL` to the `subgraphs` table; `registerSubgraph` upsert + `DeploySubgraphRequest` schema both accept an optional `sourceCode` field (max 1MB).
  - **subgraphs**: `deploySchema()` accepts `sourceCode` in its options and forwards it to `registerSubgraph`.

  Unlocks the next wave of the chat authoring loop (read/edit/deploy/tail subgraphs in a session).

- [`d332f9c`](https://github.com/ryanwaits/secondlayer/commit/d332f9cb75638ff828ead721ce0e229100fd0e77) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Move workflow bundling from Vercel to the Hetzner API.

  - **API**: new `POST /api/workflows/bundle` route that accepts a TypeScript workflow source, runs `bundleWorkflowCode` from `@secondlayer/bundler`, and returns the bundled handler + extracted metadata. Mapped via the existing `/api/workflows/*` auth + rate-limit middleware. `BundleSizeError` → `HTTP 413`, other failures → `HTTP 400`. Logs every request with `x-sl-origin` + `bundleSize` for telemetry parity with deploy logs.
  - **SDK**: new `workflows.bundle({ code })` method plus `BundleWorkflowResponse` type.
  - **Web**: `POST /api/sessions/bundle-workflow` rewritten as a thin direct-fetch passthrough to the Hetzner API. `@secondlayer/bundler` is no longer a dependency of `apps/web` and `esbuild` is no longer in `serverExternalPackages`. Vercel cold starts drop esbuild's native binary from the hot path. CLI and MCP continue to bundle locally — this only affects the chat authoring loop.

  This fixes a class of `"Module evaluation failed: Cannot find module 'unknown'"` / `NameTooLong` / `Could not resolve "@secondlayer/workflows"` failures that kept surfacing when esbuild ran inside Vercel serverless functions. Chat deploy flow now goes Vercel → Hetzner `/api/workflows/bundle` → Hetzner `/api/workflows` → workflow-runner, all against stable workspace layouts.

- [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - `POST /api/workflows` now maps `VersionConflictError` to HTTP 409 `{ error, code, currentVersion, expectedVersion }`, reads `x-sl-origin: cli|mcp|session` for telemetry, and logs every deploy. The response body now includes the resolved `version`.

  - Added `dryRun: true` mode on `POST /api/workflows` — validates the bundle via data-URI import, skips disk and DB writes, and returns `{ valid, validation, bundleSize }`.
  - Added `GET /api/workflows/:name/source` — returns `{ name, version, sourceCode, readOnly, updatedAt }`, with a `readOnly: true` degradation for workflows deployed before source capture.
  - SDK: `Workflows.deploy()` accepts `expectedVersion` and `dryRun` and throws a typed `VersionConflictError` on 409. `Workflows.getSource(name)` fetches the stored source. Every SDK request sends `x-sl-origin` (default `cli`, overridable via `new SecondLayer({ origin })`). `ApiError` now preserves the parsed response body.
  - MCP: new `workflows_deploy` tool (bundles via `@secondlayer/bundler`, sets `x-sl-origin: mcp`, surfaces bundler errors verbatim, supports `expectedVersion` + `dryRun`), `workflows_get_definition` (returns stored TypeScript source), and `workflows_delete`.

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
- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7), [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689), [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883), [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f)]:
  - @secondlayer/shared@1.0.0
  - @secondlayer/workflows@1.0.0
  - @secondlayer/subgraphs@0.11.6

## 0.10.3

### Patch Changes

- Add verifyWebhookSignature helper for verifying x-secondlayer-signature HMAC headers on webhook deliveries

## 0.10.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.11.0
  - @secondlayer/shared@0.12.0
  - @secondlayer/workflows@0.0.3

## 0.10.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.11.0
  - @secondlayer/subgraphs@0.10.0
  - @secondlayer/workflows@0.0.2

## 0.10.0

### Minor Changes

- feat: add workflows support across packages

  - @secondlayer/sdk: add workflows client
  - @secondlayer/cli: add `sl workflows` commands
  - @secondlayer/mcp: add workflow tools for AI agents
  - @secondlayer/indexer: add tx repair script for missing function_args and raw_result

## 0.9.1

### Patch Changes

- Updated dependencies [885662d]
  - @secondlayer/subgraphs@0.9.0
  - @secondlayer/shared@0.10.1

## 0.9.0

### Minor Changes

- Deploy-resilient reindexing: abort support, auto-resume on startup, graceful shutdown, and `sl subgraphs stop` command.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.10.0
  - @secondlayer/subgraphs@0.8.0

## 0.8.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.9.0
  - @secondlayer/subgraphs@0.7.2

## 0.8.0

### Minor Changes

- [`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Add subgraph gap detection, tracking, and backfill across runtime, API, SDK, and CLI

### Patch Changes

- Updated dependencies [[`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757)]:
  - @secondlayer/shared@0.8.0
  - @secondlayer/subgraphs@0.7.0

## 0.7.0

### Minor Changes

- Add `subgraphs.backfill()` SDK method and `sl subgraphs backfill` CLI command for non-destructive block range re-processing.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@0.6.0
  - @secondlayer/shared@0.7.1

## 0.6.4

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.7.0
  - @secondlayer/subgraphs@0.5.7

## 0.6.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.6.0
  - @secondlayer/subgraphs@0.5.6

## 0.6.2

### Patch Changes

- fix(subgraphs): fix Zod v4 type cast in validate.ts
  chore(sdk): remove dangling ./contracts export
- Updated dependencies []:
  - @secondlayer/subgraphs@0.5.3

## 0.6.1

### Patch Changes

- Fix subgraph queryTable to unwrap `data` field from API response.

## 0.6.0

### Minor Changes

- 4b716bd: Rename "views" product to "subgraphs" across entire codebase. Package `@secondlayer/views` is deprecated in favor of `@secondlayer/subgraphs`. All types, functions, API routes, CLI commands, and DB tables renamed accordingly.

### Patch Changes

- Updated dependencies [4b716bd]
  - @secondlayer/shared@0.5.0
  - @secondlayer/subgraphs@0.5.0

## 0.5.0

### Minor Changes

- Add SDK README with comprehensive examples. Fix error serialization for non-string bodies. Validate orderBy accepts only single column. Handle limit=0 correctly in listDeliveries. Remove Contracts client in favor of views system.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.4.0
  - @secondlayer/views@0.3.0

## 0.4.1

### Patch Changes

- Updated dependencies [48e42ba]
  - @secondlayer/shared@0.3.0
  - @secondlayer/views@0.2.4

## 0.4.0

### Minor Changes

- Add `getView()` standalone factory to `@secondlayer/sdk`. Mirrors `getContract()` — accepts a view def + plain options, `SecondLayer`, or `Views` instance; no `SecondLayer` instantiation required for view-only use cases.

  Generated `createClient` from `sl views generate` now takes `options?: { apiKey?: string; baseUrl?: string }` instead of `sl: SecondLayer`.

## 0.3.1

### Patch Changes

- Fix API base URL (secondlayer.io → secondlayer.tools)

## 0.3.0

### Minor Changes

- Restructure SDK into subpath exports (`@secondlayer/sdk/streams`, `@secondlayer/sdk/views`). Replace `StreamsClient` with `SecondLayer` class composing `Streams` and `Views` domain clients. Extract `BaseClient` abstract with shared request/auth logic. Default baseUrl to `https://api.secondlayer.io`.

## 0.2.0

### Minor Changes

- Add @secondlayer/sdk - TypeScript client for SecondLayer API with stream management, view queries, and queue stats
