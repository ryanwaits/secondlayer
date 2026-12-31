# @secondlayer/shared

## 23.7.4

### Patch Changes

- 1761f45: Retry HTTP 429 in `IndexHttpClient`, deduplicate `walkTargets()` per `(eventType, contractId)`, use `order=desc` for recent `contract_call` tests, eliminate root `@secondlayer/subgraphs` DB-import side effects under `bun test`, and update the blank subgraph starter comment to `ctx.upsert()`.

## 23.7.3

### Patch Changes

- 9e5a74e: Surface API `details.hint` on `AuthError`, add hosted guidance to loopback transport errors (including Streams), distinguish trial/invalid/missing credentials in `secondlayer whoami`, make `context` and `doctor` diagnostics hosted-aware, and add `--asset-identifier` and `--fields` parity to `secondlayer index ft-transfers` (plus `--fields` on `nft-transfers` and `events`).
- Updated dependencies [d1fee20]
  - @secondlayer/stacks@7.4.3

## 23.7.2

### Patch Changes

- d49d2be: Add partial indexes for contract registry queries, batch `recordContractDeploys` upserts, and reuse the cached classified height in `registryLagBlocks`.
- 018e965: Share the DB connection pool registry across bundled package entrypoints via `globalThis` and lower the default idle timeout to 60s.
- d6d8210: Add single-pass `findGapsAndMissingCount` integrity query to avoid scanning `blocks` twice per integrity cycle.

## 23.7.1

### Patch Changes

- 17b3445: Classify Esplora fallback timeouts as `"timeout"` instead of `"aborted"`, and route `jev` classifier calls directly to TypeSafe (`api.typesafe.ai`) when `TYPESAFE_API_KEY` is set.
- Updated dependencies [17b3445]
  - @secondlayer/stacks@7.4.1

## 23.7.0

### Minor Changes

- cad0c99: Add single-subgraph read-only API keys (`allowed_subgraph` column and `--subgraph <name>` flag on `secondlayer keys create`).

## 23.6.0

### Minor Changes

- 12d3cd6: Add shared subgraph stack mode helpers (`isSharedSubgraphStack`, `isSubgraphAccountScoped`), account-scoped PostgreSQL schema and role naming helpers (`pgSchemaNameForAccount`, `pgRoleNameForAccount`), shared-tier limit constants (`SHARED_SUBGRAPH_LIMITS`), and drop the global `subgraphs_name_unique` constraint in favor of `(name, account_id)` uniqueness.

## 23.5.5

### Patch Changes

- 80e1813: Accounts get one email when an hour's spend passes $1 and 10 times their usual hour, naming the meter that jumped.

## 23.5.4

### Patch Changes

- e045ee8: Matches a webhook skips while its pending outbox is at the cap are recorded as a block-range gap and delivered once the queue drains, instead of being dropped.

## 23.5.3

### Patch Changes

- dba740e: Migration 0244 no longer builds the per-key `state_writes` index: some keys exceed the btree row limit, so the build fails. Contract state snapshots go back to the previous query.

## 23.5.2

### Patch Changes

- 6bb07e1: Add a per-key index on `state_writes` so contract state snapshots read one row per key.
- c716b64: Pooled connections end transactions left idle for 10 minutes, so a leaked transaction can no longer stall vacuum. The archive export opts out.
- a029999: Nakamoto header parsers reject versions above 1 instead of misparsing them. Archive key registries and signed manifests accept an optional `signature_algorithm` and fail closed on anything other than `ed25519`; emitted manifest bytes are unchanged. PoX-5 Bitcoin address parsing enforces bech32 for witness v0 and bech32m for v1, and accepts valid all-uppercase SegWit addresses.
- 43be90d: Cap each webhook's pending outbox rows (`WEBHOOK_MAX_PENDING_OUTBOX`, default 50000) across live evaluators and replays, backed by a partial index on pending rows per webhook.
- Updated dependencies [dec125e]
- Updated dependencies [d7a36b8]
- Updated dependencies [a029999]
  - @secondlayer/stacks@7.4.0

## 23.5.1

### Patch Changes

- bcfbe95: Export `principalsInTokenOwner` from `@secondlayer/shared/state-write-principals`.

## 23.5.0

### Minor Changes

- f6a709e: Add `state_write_principals`, a chain-plane table of the principals each state-write key names, and the `@secondlayer/shared/state-write-principals` export that derives them.

## 23.4.2

### Patch Changes

- 1f2962f: Public API reads against the chain database now stop after 30 seconds and return a 503 QUERY_TIMEOUT error instead of tying up the database.

## 23.4.1

### Patch Changes

- Migration 0239 indexes inner calls by function name, so a chain-wide `function_name` filter on `nested_contract_call` is one index seek. On a large `vm_events` table it skips and the operator builds it `CONCURRENTLY` (see the migration header). Migration 0240 removes `contracts` rows for deploys that never succeeded.

## 23.4.0

### Minor Changes

- f4a3ff2: Webhooks gain the pause reason `plan` and the health `paused_plan`: a hosted webhook that reads contract state pauses when the account's Contract state plan ends. A plan pause is never counted as a down receiver. Shared adds `pauseStateWebhooksForPlan` and `accounts.plan_lapse_pending_at`. The SDK doctor reports the `plan` issue with the resubscribe and resume steps, and the CLI names it.

## 23.3.0

### Minor Changes

- 79e6936: Hosted webhooks and subgraphs on contract state need the Contract state plan: exports `STATE_TRIGGER_TYPES` and `hasStateTrigger`, the SDK throws `ContractStatePlanRequiredError` on the 402, and the CLI prints the upgrade link.

## 23.2.0

### Minor Changes

- e8f7a4d: `sentinel_link_requests` table and its types.

## 23.1.0

### Minor Changes

- 9cfba4c: Archive blocks, transactions and events are free and need no account. `state_writes` partitions need the Contract state plan: other accounts get 402 `contract_state_plan_required`, and `secondlayer bootstrap` and `repair` skip them with one line. The SDK drops `archive.quote()` and its price fields, and `archive.fetch()` works without a key. The CLI stops quoting, prices and credit hints for archive fetches. The unused `archive_fetches` table and its types are removed from `@secondlayer/shared`.
- 7cc96c2: `accounts` gains `plan`, `plan_subscription_id` and `plan_updated_at`, and the database exports `ACCOUNT_PLANS` and the `AccountPlan` type. A paid plan subscription sets the plan; `account_tier` stays an ops override.

## 23.0.0

### Major Changes

- b908b4a: `INSTANCE_MODE` is strictly `oss` or `platform`. The `archive` alias is gone and resolves to `oss` like any other unknown value. `getDeclaredInstanceMode`, `DeclaredInstanceMode` and `isMeteredReads` are removed (and the `METERED_READS` override with them); use `getInstanceMode` and `isPlatformMode`.

### Minor Changes

- 142e82c: `resealSecret(envelope, fromKeyHex, toKeyHex)` moves a sealed secret from one `SECONDLAYER_SECRETS_KEY` to another without returning the plaintext.
- e8bd9bf: `SHARED_WEBHOOK_STACK=true` replaces `TESTNET_WEBHOOK_STACK`. New `isSharedWebhookStack()`; `isTestnetWebhookStack()` is now a shared stack whose `STACKS_NETWORK` is `testnet`, and `isWebhookAccountScoped()` covers every shared stack.

## 22.1.0

### Minor Changes

- 29a7a3d: `POST /v1/webhooks/simulate` runs chain triggers over up to 1,000 past blocks with the live matcher and returns the `chain.<type>.apply` envelopes they would have produced, without creating a webhook or sending anything. `sl.webhooks.simulate()` and `secondlayer webhooks simulate --trigger <json> [--from <h> --to <h> | --recent <n>] [--limit <n>] [--json]` call it. `@secondlayer/subgraphs/runtime/simulate` exports the matcher run, and `@secondlayer/shared/schemas/webhooks` exports the request schema and result types.

### Patch Changes

- c309cbf: Adds `ACCOUNT_TIERS` and the `accounts.account_tier` column (`standard`, `production`, `production_xl`), set by ops.
- 962f4a3: Added `PLATFORM_JOBS_LOCK_KEY` to `@secondlayer/shared/leader`, the advisory lock that elects the one hosted api replica running background jobs.
- e1652ee: Account keys carry a scope (`read-only`, `builder` or `admin`) and an optional monthly spend cap. `secondlayer keys create --scope read-only --cap 25` makes one, and `keys list` shows both. A key past its own cap answers `402 key_spend_cap_reached`, which `BillingPausedError` now recognizes; other keys on the account keep working.

## 22.0.0

### Major Changes

- 3637efd: Removed the `./insights`, `./insights/thresholds` and `./schemas/insights` exports from `@secondlayer/shared`. The webhook doctor thresholds now live at `@secondlayer/shared/webhooks/thresholds`. The subgraphs runtime no longer runs the insights loop.

## 21.0.4

### Patch Changes

- 3cd24df: Sessions record whether they came from the CLI or the dashboard, so hosted subgraph reads made through a CLI login are metered.

## 21.0.3

### Patch Changes

- abf0b82: Accept `ARCHIVE_SIGNING_PUBLIC_KEY`, `BITCOIN_RPC_URL` and `BITCOIN_RPC_USERNAME` in the one-box runtime config. The OSS compose passes them, and the runtime refused to boot with "unknown config".

## 21.0.2

### Patch Changes

- e00d6fb: Add validated billing CHECK constraints and `refill_pending_intent_id` column on `account_credits`.
- 0d98700: Snapshot live-rewrite dirty markers in a repeatable-read transaction so mid-batch writes survive, and exclude orphaned deploys and exhausted-retry ABIs from the registry classified height, which now resets across reorgs.
- 4116846: Chain webhook reorg rollbacks match on the header block hash, and `StreamsReorgRow` gains `old_block_hash`. Subgraph reorgs restore each row once from its earliest pre-image, rewind a reindexing cursor with the revert, and `ctx.upsert` without a matching `uniqueKeys` throws. The sBTC evaluator bounds on `decode.sbtc.v1`, every settlement trigger on a webhook is evaluated, generated index and constraint names stay within 63 bytes, and local `registerSubgraph` is atomic.
- c58c7b7: Release leader advisory locks on startup failure or stop races, make `assertDbSplit` throw in production on misconfigured splits, export `SourceDatabase`/`TargetDatabase` types, harden archive key-registry trust and webhook-replay finalization, and add migration `0229_ops_and_replay_constraints`.
- Updated dependencies [0087bec]
  - @secondlayer/stacks@7.2.3

## 21.0.1

### Patch Changes

- c8a2eae: Point the sizing-guidance link and the subgraph-webhook migration message at the consolidated docs pages.
- 7c197dc: Add `OBSERVER_APPEND_LOCK_KEY`, the advisory lock that serializes observer-journal appends so journal sequence order is commit order.

## 21.0.0

### Major Changes

- Legacy `decoded_events` rows move to the bytes layout: print rows keep the Clarity value in `raw_value` and other rows store `payload` as a JSON object, not a JSON string. The `decoded_events` migration needs the live rewrite tool on a large database. Served events are unchanged.
- 61f2a1b: `StateWritesTable.value_hex` is now `value` (bytea). Served `value_hex` fields are unchanged. The state_writes migration needs the live rewrite tool on a large database.
- 4d936ab: `vm_events` rows are keyed to their transaction by `(block_height, tx_index)`. `VmEventsTable` drops `tx_id` and `created_at` and gains `tx_index`; public Index and Streams rows still return `tx_id` and `tx_index`.

## 20.0.0

### Major Changes

- 2d0d724: `decoded_events` stores a `print` value once, as the canonical Clarity bytes in the new `raw_value` BYTEA column. New print rows have `payload` NULL; other event types keep `payload` as a jsonb object instead of a double-encoded string. Self-hosters reading `decoded_events.payload` directly for print events must read `raw_value` instead, or use `printPayloadFromStored` from `@secondlayer/shared/streams-rows`. REST responses are unchanged.

### Minor Changes

- b8f416c: Add `@secondlayer/shared/db/live-rewrite`: helpers to rewrite a large live chain table into a new shape with a dirty-height log and a swap migration.

### Patch Changes

- 489bc9e: Add the `observer_journal_cold_ranges` ledger table type and its migration.
- Updated dependencies [3861f9b]
  - @secondlayer/stacks@7.2.2

## 19.5.0

### Minor Changes

- a123f99: Contract state coverage: a source-plane table tracks canonical blocks that have no contract state rows.

### Patch Changes

- 123c278: Cross-account ledger scans and the Stripe refund lookup use indexes instead of reading the whole usage ledger.

## 19.4.0

### Minor Changes

- bb1a0c1: Webhook deliveries page with `next_cursor` and filter by `txId`, `fromHeight` and `toHeight`; each attempt keeps its tx, block and event index for 30 days.

## 19.3.0

### Minor Changes

- 9ae7e20: `casTransition` takes a `where` condition; `OUTBOX_STATES` and `outboxMachine`.

## 19.2.1

### Patch Changes

- 0204a37: Webhook lists sort by creation time then id, so offset pages never repeat or skip a webhook created in the same instant.

## 19.2.0

### Minor Changes

- ec129fd: Webhook replay, update subscriber, CLI device login and feedback ticket statuses are const arrays with transition machines; replay scan, finish, fail, finalize and restart go through `casTransition`. The unset `DATABASE_URL` fallback is now the repo dev compose (`postgresql://postgres:postgres@127.0.0.1:5440/secondlayer`). Contract state rows are indexed by contract for long-range reads.

## 19.1.1

### Patch Changes

- 3bd52dc: `sl verify --counts` and `sl repair` count child rows with a plain count instead of building a range digest, so busy ranges no longer hit Postgres's 1 GB string limit.

## 19.1.0

### Minor Changes

- 9600643: Add `trigger.nestedContractCall`, `trigger.varSet`, `trigger.mapSet`, `trigger.mapInsert` and `trigger.mapDelete`, so webhooks can fire on Clarity state changes without hand-written trigger objects.

## 19.0.1

### Patch Changes

- Add `usage_monthly_totals` (migration 0217): a running usage total per account, unit and month, so monthly allowance checks read one row instead of summing the month's usage ledger.

## 19.0.0

### Major Changes

- e7cde08: Removes unused exports: the coverage receipt, sealer, runner, queue, repair and deep-verify helpers, and the runtime isolate, embedded-migration, upgrade and status helpers. Decoded row shapes no longer carry `source_cursor`, which always equalled `cursor`; read `cursor` instead.

### Minor Changes

- 22c0320: API key states, liveness and revocation move to `@secondlayer/shared/db/queries/api-keys`. Unused-key insights no longer count expired keys, and a key revoked twice at once is revoked once.

### Patch Changes

- Updated dependencies [2cd6b34]
  - @secondlayer/stacks@7.2.0

## 18.0.2

### Patch Changes

- 469eded: The status page's events total is counted once and shared through a saved baseline, so a new API process no longer recounts every chain event.

## 18.0.1

### Patch Changes

- c4c4e6f: `loadReference` accepts `redirect` and `maxBytes` fetch options.

## 18.0.0

### Major Changes

- e68a8e5: Drop the `sbtc_token_events` table and its `decode.sbtc_token.v1` decoder. Shared drops the `sbtc_token_events` table type and the `SbtcTokenEventType` export (the migration drops the table), and `codegen index` no longer emits `sbtc_token_events`. sBTC token transfers, mints and burns are read from `/v1/index/ft-transfers?asset_identifier=SM3VDXK3WZZSA84XXFKAFAF15NNZX32CTSG82JFQ4.sbtc-token::sbtc-token`, or Streams filtered by that `contract_id`.
- 7cec65b: Decoder commits no longer write per-block coverage receipts. The `@secondlayer/shared/coverage` exports `applyDecoderReceipts` and `DecoderAdapterReceipt` are removed, the `receipts` and `run_id` fields leave `DecoderAdapterCommit`, `DECODER_COMMIT_STEPS` drops `"receipt"`, and the `stage_block_receipts`, `coverage_segments` and `stage_runs` table types are removed. A migration drops those tables and `stage_failures.run_id`. The registry row is now upserted only when a failure is written.

### Minor Changes

- 4d2c815: Decoder health reads the last-output time from `decoder_checkpoints.last_output_at`, stamped in the commit transaction when a commit wrote rows. `DecoderAdapterCommit` gains `output_count`, and `DecoderCheckpointsTable` gains `last_output_at`. Decoder liveness pings are batched into one statement and throttled. The migration drops the health-only `decoded_events_evt_canon_created_idx` index.

### Patch Changes

- edd8a2d: decoded_events drops two indexes no query uses and two dead columns; its contract/sender/recipient indexes skip rows where that column is empty.
- 850de0b: events and transactions drop indexes that another index already covers, so each insert maintains fewer indexes.

## 17.1.0

### Minor Changes

- b2d462f: Bitcoin txids match in any form. The `sbtc_deposit` `bitcoinTxid` and withdrawal `sweepTxid` trigger fields accept bare explorer hex or `0x`-prefixed hex in any case and normalize to the stored `0x` + lowercase form; a value that isn't a 32-byte hex txid is rejected instead of silently never matching. Triggers saved before this still match. New `normalizeBtcTxid` helper. Docs no longer promise `*` wildcards on sBTC and Runes fields, which always matched exactly.
- 595597c: Streams events have one payload shape at every height. `print` and nft payloads always carry `raw_value` (`0x` hex; legacy `value` is deprecated and kept only where stored), `stx_transfer.memo` is always `0x` hex or `null` (Index too), and `stx_lock` carries `contract_identifier`, its PoX contract. New `normalizeMemoHex`, `clarityHexOf`, `mainnetPoxContractAt` and `isPoxContractId` helpers. Subgraph `stx_transfer` handlers get `memo` as `0x` hex or `""`.

### Patch Changes

- 100e46d: Migration 0207 fills `price_ustx` and `commission` on BNS `buy-in-ustx` marketplace events from the latest listing for that name before the buy.
- 3130a28: Mempool drops pending txs whose nonce a confirmed tx already spent; reorg records carry real index block hashes.
- 4147591: `calculate-rewards` rows in `pox5_events` carry `reward_cycle` (from the print's `stx-cycle`), so `/v1/index/pox5/events?reward_cycle=` finds them. Migration 0208 fills existing rows from the stored `data`.

## 17.0.0

### Major Changes

- ae54b39: Remove the dedicated PoX-4 decoder and `/v1/index/stacking`. The SDK drops `index.stacking` and its `IndexStackingAction`/`Stacking*` types, the CLI drops `secondlayer index stacking`, and shared drops `isPox4DecoderEnabled`, the `POX4_DECODER_ENABLED` flag and the `pox4_calls` table types (migration 0206 drops the table). pox-4 is retired; read its history from `/v1/index/contract-calls?contract_id=SP000000000000000000002Q6VF78.pox-4` or Streams filtered by that `contract_id`.

## 16.0.0

### Major Changes

- fb999c2: sBTC deposits carry `recipient`, `fee` and `max_fee`. `recipient` is the Stacks principal the deposit minted sBTC to; before, the deposit's `sender` was always null. Breaking: the `sbtc_deposit` trigger and `on.sbtcDeposit` filter on `recipient` (was `sender`) and drop `requestId`; the deposit webhook payload drops `request_id`; `IndexSbtcDeposit` replaces `sender` and `recipient_btc_*` with `recipient`, `fee` and `max_fee`, and `sbtc.deposits.list` filters on `recipient`.

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/stacks@7.0.0

## 15.6.1

### Patch Changes

- Migration 0204: the usage ledger accepts the `subgraph.read` unit, for reads of hosted subgraph tables.

## 15.6.0

### Minor Changes

- 892c7dd: A subgraph you delete and redeploy can no longer be halted or flipped by work that belonged to the old one. Status changes now follow the subgraph id, and `transitionSubgraph` takes the id instead of the name.

## 15.5.0

### Minor Changes

- 7b7d151: A subgraph deleted and deployed again under the same name now starts clean. Progress, counters, billing pauses, gaps, violations, error groups and processing stats follow the subgraph's id instead of its name, so a block batch still running for the old one can no longer move the new one, and nothing of the old one shows up in the new one's dashboard or insights. Deleting a subgraph drops its schema and its registry row in one transaction. The query helpers in `@secondlayer/shared` (`recordLiveProgress`, `recordLiveError`, `rewindLiveProgress`, `setReindexCursor`, `recordSubgraphProcessed`, `markSubgraphBillingPaused`, `clearSubgraphBillingPaused`, `updateSubgraphHandlerPath`, `findSubgraphGaps`, `resolveGaps`, `countSubgraphMissingBlocks`) take the subgraph id where they took the name. Subgraphs are still addressed by name in the API, CLI and SDK. The next migration adds `subgraph_id` to the three side tables and removes rows of subgraphs that no longer exist.

## 15.4.2

### Patch Changes

- c159001: The contract registry's classified height is now read through one shared cache that keeps serving the last value while it refreshes in the background, so trait-scoped subgraphs and the API never wait on the slow query after the first read.
- baf530c: Hosted trait-scoped subgraphs now wait for the contract registry like self-hosted ones: catch-up stops at the height the Index tip reports as fully classified, so a token deployed just below the tip no longer loses its first events. `IndexHttpClient` gains `getRegistryClassifiedThrough()`.

## 15.4.1

### Patch Changes

- d8ab711: Subgraphs scoped to a trait now wait for the contract registry before processing a block, so a matching contract deployed in a block the registry hasn't labelled yet no longer loses its events. Aborted deploys don't hold the wait back, and `/health/integrity` reports `registryLagBlocks`.
- 701b7e6: `event_index` is now defined as the event's 0-based position in its block, and `/health/integrity` reports `eventIndexMismatches` for recent blocks that break it.

## 15.4.0

### Minor Changes

- 66a67b8: Streams cursors on the Bitcoin feed (`chain=bitcoin`) and the vm clock (`clock=vm`) are now prefixed `btc:` and `vm:`. Untagged cursors still resume on every feed; a cursor tagged for another feed is a 400. `Cursor.parse` accepts tagged cursors.

### Patch Changes

- 58be20c: One network resolver (`stacksNetwork`, honouring `STACKS_NETWORK`) and one database URL resolution shared by migrations, leader election and every reader and writer. The API logs when `STACKS_NETWORK` disagrees with the network pinned in `instances`.
- b8a1883: A self-hosted instance now keeps its generated secrets key under `DATA_DIR` instead of the container's working directory, moves a key it finds in `.env.local` there, and seals a canary into the instance row. A boot with a key that does not match refuses to start instead of silently orphaning webhook signing secrets.
- Updated dependencies [6d05d00]
  - @secondlayer/stacks@6.6.1

## 15.3.4

### Patch Changes

- e1c14f7: A chain whose stored history starts above genesis (a Clarinet devnet announces block 0, then first shows the chain at its cached height) now counts contiguity from its real floor instead of 0 or 1, so decoders, the Streams tip and subgraphs advance instead of stalling at the start.
- ef7d488: Pin the Streams cursor ordinal contract behind `STREAMS_CURSOR_VERSION` and add integrity checks for event counts, transaction ordering and burn height.
- 25fcef5: Subgraphs store the hash of the block their cursor sits on, and each catch-up rewinds one whose block is no longer canonical, so a reorg the processor missed (down or not listening) no longer leaves rows from the orphaned fork. Requires migration 0197.
- 9bf04ba: Subgraph rows always match the canonical chain: a reorg rewinds the cursor in the same transaction that reverts rows, reaches halted subgraphs (which stay halted), and reindex and backfill writes near the tip are journaled so a reorg reverts them. Factory discoveries commit with their block, block ranges are read from one snapshot, a backfill seeds its cursor only from earlier attempts that started at or below it, and an operation runner that loses its lease stops. Subgraph names are capped at 54 characters, schema names are unique, and gap rows no longer overlap. Requires migrations 0197, 0200 and 0201.
- e751b7d: Resolve trait-scoped subgraph sources from the source plane's contract registry and expose the registry's classified-through height.

## 15.3.3

### Patch Changes

- e9eb192: Migration 0196: the usage ledger refuses unknown units, negative quantities, and the wrong sign for charges, top-ups and grants.

## 15.3.2

### Patch Changes

- cd9d3c7: Migration 0195: the auto-refill threshold and monthly spend cap can no longer be negative.

## 15.3.1

### Patch Changes

- dfbde5d: Chain webhook rollbacks recall only the blocks a reorg orphaned, once each, and each entry names its `block_hash` and `block_height`

## 15.3.0

### Minor Changes

- 58fb8ef: Subgraph status is now one state machine (`active`, `reindexing`, `error`) with a database CHECK. A halted subgraph stays `error` until a redeploy or a reindex: live commits and a running reindex no longer undo it. A reorg now reaches a subgraph that is mid-reindex and rewinds rows past the fork. A billing pause is `billingPausedCode` on the subgraph summary and health (it no longer lives in `lastError`), and a subgraph halted after repeated block failures says so in `lastError`. `syncState` (`@secondlayer/shared/schemas`) is the one derivation of synced, catching up, reindexing and error. The unused `paused` status and `expires_at` column are removed.

### Patch Changes

- 7ee021b: A signed-out docs key is minted once a day per IPv4 address or IPv6 /64 and at most 500 times a day overall. A docs key reads two requests at a time, so parallel reads can no longer run far past its 100,000 row limit. A ghost account can no longer hold an email (database check), and the ghost purge deletes in batches, skips a row it cannot delete, and removes keyless ghosts after 8 days.
- 4dabe92: Add `defineMachine` and `casTransition` (`@secondlayer/shared/db/transition`) for explicit state machines. Contract ABI status, webhook outbox status, API key status and subgraph gap reason now have database CHECK constraints and narrowed column types (`AbiStatus`, `ApiKeyStatus`, `GapReason`).
- 3e9bfbb: Add the `hosted_stack_state` table: the real state of each hosted stack, reported by the workload host. The balance alert and the credits usage response (`service.stack`) read it instead of guessing from metering heartbeats.
- a115638: Indexer state fixes. Observer journal receipts move through guarded transitions with `poisoned` and `skipped` states; one backlog query feeds `/health/integrity` and the applier. Failed contract ABI fetches retry with backoff up to five attempts (`contracts.abi_attempts`, `abi_next_attempt_at`). Fork repairs run the full reorg cascade under the apply lock, and reorgs lower `highest_seen_block`. `resolveChainTip` is the one chain-tip resolver, and `STACKS_NETWORK` is the one network variable (`NETWORK` still works, with a deprecation log). The archive pointer is promoted with a conditional write, late mempool announcements for confirmed transactions are ignored, and Runes batch backfill writes undo rows for its last blocks.
- 288460e: Add `usage_ledger.debited_usd_micros`: the amount a ledger row actually took from the balance, so a partly covered stack charge records what was taken and what is still owed.
- cfba0e9: An expired key now answers 401 `KEY_EXPIRED` instead of a misleading "revoked", and every reader judges a key live through one function. One account per email address regardless of case (unique index on `lower(email)`); a tenant key is unique per account and name while active. A new sign-in code voids older unused ones, expired sessions and codes are purged after 30 days, and a Stripe customer race keeps one customer. Update-list confirmations no longer undo a racing unsubscribe, contact requests the operator was never emailed about are retried, and a push subscription is dropped after 10 consecutive failures.
- bab6973: Streams client requests (REST reads, the signing key, dumps and the SSE connect) now give up when no response headers arrive within `connectTimeoutMs` (default 30000, `0` disables). The timeout is retryable, so the consume loops retry it and `events.subscribe` reconnects; open streams are not cut off. `events.subscribe` takes an `onState` observer reporting `connecting`, `open`, `reconnecting` and `closed`.

  `consume` (the batch iterator) and `events.stream` now run on the same loop as `events.consume`, so they share its page retry and yield the same values. A page that returns events without moving the cursor now throws `CURSOR_STALLED` instead of ending the stream without a word.

  The HTTP MCP server closes sessions idle for 30 minutes, closes the transport when initialization fails, and registers `onclose` before handling the first request. The runtime supervisor will not start an already-running module or stop a stopped one.

- Webhooks report why they are paused and how they are doing: `pauseReason` (`user` or `circuit`) and `health` on the webhook summary and detail, from one shared `webhookHealth`. A manual pause is never turned into a circuit pause, and a circuit pause keeps the receiver-down insight open. Dead outbox rows record `dead_reason` (`exhausted` or `orphaned`); rows a reorg orphaned are never requeued. A delivery settles only from the claim that sent it, and a row a reorg killed while queued is not sent. Stale replay scans are reaped, each outage emails once, and resolved incidents are purged.
- fbd1ea7: Drop `error` from the public webhook status type. A webhook is `active` or `paused`; a failing receiver is its `health`.

## 15.2.1

### Patch Changes

- 62f2185: A read refused with `402 { error: "rows_limit_reached" }` (a signed-out docs key that has read its 100,000 rows) now raises `BillingPausedError` with that code, like the other billing refusals, instead of a plain 402. The CLI's hint for it points at making a lasting key instead of adding credits.

## 15.2.0

### Minor Changes

- `renderEmail` renders a post from X as a card (`XPost`) in launch emails.

## 15.1.0

### Minor Changes

- Email updates list: `update_subscribers` and `update_sends` tables (migration 0183), public subscribe, confirm, unsubscribe and resubscribe routes with RFC 8058 one-click unsubscribe, `renderEmail` code excerpts, figure notes and unsubscribe links, `sendEmail` `from` and extra headers, and the `UPDATES_FROM`, `unsubscribeFor` and `confirmEmail` helpers.

## 15.0.4

### Patch Changes

- Database URLs honor `sslmode` (and `ssl`): `?sslmode=disable` now connects to an IP or dotted host without TLS, and `?sslmode=require` forces TLS on a local one. Insight copy pluralizes delivery as deliveries.

## 15.0.3

### Patch Changes

- fae527d: Insight evidence shows what the page doesn't: endpoint response, failing events, runway.

## 15.0.2

### Patch Changes

- Feedback takes a plain-sentence `expected`, and validation errors name the evidence keys.
- Webhook activity reads hourly delivery counts kept at write time (migration `0182_webhook_delivery_hours`), and `WebhookActivity.days` is always returned. The deliveries list previews each response body at 512 characters; the single-delivery read returns it whole. The retention sweep drops hourly counts older than 35 days.

## 15.0.1

### Patch Changes

- 9854ab9: `secondlayer devnet connect` now runs the one-box Secondlayer runtime, the same image as the self-host compose, and pulls it before starting. Webhooks and decoded Index reads now work on devnet, deliveries are signed with a local dev key, and the stack runs on Apple Silicon. `devnet logs` services are now `secondlayer` and `postgres`.

## 15.0.0

### Major Changes

- ae074dd: Remove the `./node/hiro-client` and `./node/hiro-pg-client` exports.

## 14.2.0

### Minor Changes

- f68684e: Remove unused tuning env vars in favor of fixed values, the no-op `verification` runtime module, the unreachable sBTC venue registry, finished one-time scripts, and the retired monthly tier values from the `api_keys.tier` type.

### Patch Changes

- Updated dependencies [f68684e]
  - @secondlayer/stacks@6.5.4

## 14.1.1

### Patch Changes

- Map `BITCOIN_DATA_UNAVAILABLE` to HTTP 503, so an unreachable Bitcoin (Runes) database answers a retryable 503 instead of a 500.

## 14.1.0

### Minor Changes

- da6c40e: Archive status carries `next_publish_at`, the next scheduled publish in UTC.

## 14.0.2

### Patch Changes

- API: `?limit=` is validated the same way on every index and streams read; malformed values like `10abc`, `1.5` or `1e3` now return 400 instead of being coerced. CLI, MCP and shared: key and credits hints link to `/account/keys` and `/account/credits` again.

## 14.0.1

### Patch Changes

- 524db11: Hints point at the Account page sections (/account#keys, /account#usage) instead of the old pages.
- This change was reverted in source on 2026-10-23. The version stays published on npm; the next release ships the earlier links again.

## 14.0.0

### Major Changes

- 47f4aa7: Remove the `./node/archive-client` subpath (`ArchiveReplayClient`). It replayed Hiro event-archive TSVs but misread their Postgres COPY escaping, so the blocks it posted were wrong. Backfill from a node, the Hiro API, `hiro-pg`, or a signed archive (`secondlayer bootstrap`) instead.

### Patch Changes

- d990835: `HiroPgClient` labels Hiro status -1 as `abort_by_response` (it was `abort_by_post_condition`) and throws on codes that are not a mined result instead of guessing.
- Updated dependencies [53a8012]
  - @secondlayer/stacks@6.5.1

## 13.14.0

### Minor Changes

- c2c008e: Archive datasets come from one list, `ARCHIVE_DATASETS` (`@secondlayer/shared/archive/datasets`), which now includes `state_writes`: COPY loading, range digests and a new semantic-v1 `stateWrite` encoder. Existing encoders and digests are unchanged.

## 13.13.1

### Patch Changes

- f3d0262: Emails use the warm neutral scale: off-white paper and near-black ink instead of pure white and #111.

## 13.13.0

### Minor Changes

- Insights can be snoozed until a time (`snoozeInsight`, `unsnoozeInsight`) and a dismiss can be undone (`undismissInsight`); `listInsights` hides snoozed insights until their time passes.
- 893a076: `recordEvaluation` returns the insights a pass newly opened, and the `push_sent` table records pushes already sent so a repeated signal never pushes twice.
- e5db74b: Web push storage: `push_subscriptions` and `push_prefs` tables with their row types, for the installed phone app's notifications.
- 4485f94: Webhook replays are recorded with live progress (`GET /api/webhooks/{id}/replays/{replay_id}`, recent replays account-wide), outbox rows carry their replay id, the one-replay-at-a-time check holds across processes, and dead events can be requeued in one call by webhook, by replay, or since a time.

## 13.12.0

### Minor Changes

- ee067e0: Hosted MCP at `https://api.secondlayer.tools/mcp` with OAuth browser sign-in. `claude mcp add --transport http secondlayer https://api.secondlayer.tools/mcp` gets a 401 naming `/.well-known/oauth-protected-resource/mcp`, registers the client (DCR, public clients only), and the person signs in and allows it on the new `/oauth/consent` page. Tokens are `oat-sl_` (1 h) and `ort-sl_` (30 days, rotated, a reused one revokes the grant), stored as hashes, PKCE S256 only, exact redirect matching. An access token works only on the MCP handler's own in-process requests, so `/v1` and `/api` refuse it. An `sk-sl_` key also works as the bearer.

  - `@secondlayer/mcp`: `createServer({ hosted, clientProvider, archiveOpsClientProvider, apiRequest })` takes injected credentials; `hosted: true` registers only the hosted tool set (Index, Streams, Contracts, `subgraphs_scaffold`, `account_whoami`). Each tool group declares `hosted`. `createApiRequest` is exported. The stdio and self-host servers are unchanged.
  - `@secondlayer/shared`: migration `0177_oauth_mcp` adds `oauth_clients`, `oauth_requests`, `oauth_codes`, `oauth_grants`, `oauth_tokens` and `oauth_refresh_retired` (control plane).
  - `@secondlayer/platform`: `db/queries/oauth`, the token store (mint, exchange, rotate, revoke, purge) with every lifetime in one place.
  - `@secondlayer/api`: `/.well-known/oauth-*`, `/oauth/register|authorize|token`, `POST /mcp`, and session-only `/api/oauth/requests/:id` (approve, deny) and `/api/oauth/grants` (list, revoke).
  - `@secondlayer/worker`: hourly purge of expired OAuth rows.
  - `@secondlayer/web`: the consent page, and an Apps section on the Keys tab with Revoke. `/docs/mcp` leads with the hosted URL.

## 13.11.0

### Minor Changes

- 357e7e1: CLI sign-in takes an optional `product: "sentinel"`. It is stored on the attempt (new nullable `cli_device_logins.product` column, a closed set), and the approval page then names Sentinel, says to run `sentinel logout`, warns to approve only a code you started, and shows the machine name as unchecked text from the device. Any other product value is refused. Without a product the page reads as before.

## 13.10.0

### Minor Changes

- Add `minutes` and `links` insight evidence kinds, and the `STACK_UNREACHABLE_MIN_FAILURES`, `STACK_UNREACHABLE_ACTIVE_MS` and `POLLING_STALE_INTERVALS` insight thresholds.

## 13.9.0

### Minor Changes

- Add `ApiKeyRevokedError` (`KEY_REVOKED`, 401), `api_failed_requests.api_key_id` and `accounts.internal` migrations, the `REVOKED_KEY_ACTIVE_MS` and `POLLING_FOLLOW_GAP_MS` insight thresholds, and list insights once per resource and rule.

## 13.8.0

### Minor Changes

- 7c0e359: Chain trigger types and per-type fields move to a zod-free `@secondlayer/shared/schemas/chain-triggers` subpath, so `@secondlayer/sdk/webhooks/triggers` no longer pulls zod into browser bundles.

## 13.7.1

### Patch Changes

- Index `usage_ledger` by account, unit and time, and `api_failed_requests` by account and time, so billing reads touch only matching rows.

## 13.7.0

### Minor Changes

- Kysely types for `cli_device_logins`, the table behind browser sign-in for the CLI, and `KEY_UNUSED_DAYS`, the threshold for the unused-key insight.

## 13.6.0

### Minor Changes

- 13958c2: Kysely types for the `webhook_incident_alerts` table, which debounces the email an account owner gets when a webhook stays down.

## 13.5.0

### Minor Changes

- ee9a561: Ranked insights for webhooks, subgraphs and the account: a shared `Insight` schema and rules, the `insights` and `insight_mutes` tables, and a leader-elected evaluator in the webhook service. The webhook doctor thresholds now live in `@secondlayer/shared/insights/thresholds`, so the CLI doctor and the server rules share one set of numbers.

## 13.4.0

### Minor Changes

- 61466da: Subgraphs record a per-minute health snapshot (lag, rows written, storage; 7-day retention) and group handler errors by fingerprint.

## 13.3.0

### Minor Changes

- 3dfd4cd: New `api_request_log` table: 7 days of account-attributed Index and Streams reads (path template, hashed parameters, page size, rows, status) for dashboard usage insights.
- cc11e97: `usage_ledger` records the API key behind each metered read (`api_key_id`, null for older rows and non-read units).
- a12314b: Webhook API: delivery time windows, failed attempts per hour, usual band, 30-day range, list heat data, managed names and receiver certificate expiry.

## 13.2.1

### Patch Changes

- `setInferredStandards` rewrites a contract's inferred standards and bumps its `classified_at`, for re-classifying stored ABIs after a classifier change.
- Updated dependencies [af310c0]
  - @secondlayer/stacks@6.4.1

## 13.2.0

### Minor Changes

- b2e391f: New `@secondlayer/shared/chain-read` export: `chainReadArgsHash(hexArgs)`, the contract-read cache key shared by the subgraph runtime and the hosted chain-read route. Migration `0165` adds the `tenant` api key product; `api_keys.product` typing includes it.
- e33e2a3: Contract discovery takes `classified_after` and returns each contract's `classified_at`. Hosted trait-scoped webhooks and subgraph sources download a trait's contract list once and then fetch only newly classified contracts, instead of the whole list every block.

## 13.1.0

### Minor Changes

- 1b8999a: `print_event` triggers and subgraph print sources take `where`: equality on top-level keys of the decoded print tuple, spelled as the contract prints them (`where: { signer: [...] }`). An array is any-of (max 20), keys AND (max 10). Values match the field's JSON form: principals `SP…`, uints as decimal strings, bools `"true"`/`"false"`, buffers `0x…`.

  print_event `topic` now filters; before, it was ignored on webhooks and you received every print from the contract. (Production check at release prep: 0 active webhooks set `topic` on a `print_event` trigger.)

  `deserializeCV` builds principals straight from their bytes instead of re-validating the address it just encoded, roughly halving decode time for principal-heavy values.

- 80595ce: `IndexHttpClient` reads sBTC events (`fetchSbtcEvents`), trait members (`listContractsByTrait`) and settled withdrawals (`fetchSettledWithdrawals`). `hasNoLocalChain` moves to `db/queries/instance` so the api and the webhook evaluator share one rule for a hosted stack.

### Patch Changes

- 6df9804: Hosted stack billing: a memory, storage or webhook charge larger than the balance now drains it to zero (the shortfall is written off) instead of being refused, so a stack can't keep running unbilled on a balance smaller than one charge. The monthly spend cap now covers every unit, not only rows delivered: past it, charges are recorded but not taken, `credits_ok` is false (stopping the hosted stack), and archive fetches answer `402 spend_cap_reached`. `/internal/accounts/credits` answers `{ ok, reason }` per account. Spend-cap emails say the stack stops at the cap.
- Updated dependencies [1b8999a]
  - @secondlayer/stacks@6.4.0

## 13.0.0

### Major Changes

- 535cfbd: Remove the helpers only `secondlayer setup` and `uninstall` used: `getRawClientFor`, `planUninstall`, `uninstallCommand`, `PRESERVED`, `REMOVABLE` and their types.

### Patch Changes

- ee66b19: The runtime config accepts `BITCOIN_DATABASE_URL`, and allows `BITCOIN_RPC_PASSWORD` in every node mode so the Runes follower can read any Bitcoin node. The repo's compose file no longer crash-loops the runtime at boot.

## 12.1.2

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.
- Updated dependencies
  - @secondlayer/stacks@6.2.2

## 12.1.1

### Patch Changes

- f617184: `api_keys` gains `expires_at` and a `docs` product (migration 0164): short-lived, read-only keys for code samples.
- eb522f5: Observer journal gains a `retried` status: a failed delivery is marked retried once the same body is processed later.
- Updated dependencies [cbe0950]
  - @secondlayer/stacks@6.2.1

## 12.1.0

### Minor Changes

- 68a6e44: Talk to us: /contact stores every message in the database, then emails the operator (CONTACT_NOTIFY_EMAIL) with Reply-To set to the sender. sendEmail accepts replyTo.

## 12.0.0

### Major Changes

- fe0bdd7: Webhooks fire on chain events only. Subgraph-row webhooks, their filter, row replay and the receiver scaffolder are removed; see /docs/subgraphs/reading#react-to-your-rows.

## 11.24.1

### Patch Changes

- 61e6a8d: Docs links in error and refusal messages point at live pages.

## 11.24.0

### Minor Changes

- 3553ac4: Chain webhook apply deliveries carry `block_time`, the block's time

## 11.23.0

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

- Updated dependencies [680401a]
  - @secondlayer/stacks@6.2.0

## 11.22.0

### Minor Changes

- 6ddce56: Derived verification level and pin for every subgraph deploy. Subgraphs whose sources are all state writes (`var_set`, `map_*`) get `verification.level: "state"`: a bundle scan refuses nondeterministic handlers (`Date`, `Math.random`, `fetch`, timers, locale formatting, unbundled imports) with file, line and column, and their handlers run in a `node:vm` realm that throws `NondeterminismError` on the same calls, rejects non-integer numbers in rows, refuses concurrent ctx calls, and aborts the block on read failures. Event sources are `"events"` (verifiable once re-execution proofs ship) and trait or tip-first sources `"none"`; those keep today's execution path and get the findings as advice. `pin` (sha256 over schema hash, bundled handler, startBlock, network and runtime) is stored beside `schema_hash` and shown in deploy output, subgraph detail and `secondlayer subgraphs status`.

  **Breaking for some self-hosted subgraphs:** a subgraph on `var_set` / `map_*` sources whose handler uses `Date`, `Math.random`, `fetch`, timers or locale formatting keeps running, but its next redeploy fails with `NONDETERMINISTIC_HANDLER`. Fix: derive those values from `event`, `ctx.block` (`timestamp`, `height`) and `ctx.tx` instead.

  **Can change results:** `ctx.findOne` / `ctx.findMany` now read committed rows in insertion order (`ORDER BY _id`). Before, Postgres returned any matching row for a non-unique `findOne` and any order for `findMany`, so a handler relying on that could see a different row after reindex.

  **Fix:** a handler-only redeploy (`handler_updated`) now takes effect without restarting the processor. The handler cache was keyed by version, which a handler-only redeploy keeps; it is now keyed by the handler's content, and stored bundles load from a content-addressed `data:` URL.

  - subgraphs: `deriveVerification`, `computePin`, `SUBGRAPHS_RUNTIME`, the determinism rules (`@secondlayer/subgraphs/verification`), `NondeterminismError`, `loadDeterministicDefinition`; `deploySchema` stores `pin` and `verification`.
  - bundler: `scanHandlerDeterminism`; `bundleSubgraphCode` returns `findings` mapped to source positions.
  - shared: `SubgraphVerification`; `pin` and `verification` on subgraph rows, detail and deploy responses (migration `0157`).
  - cli: `subgraphs deploy` fails fast on a nondeterministic state-level handler and prints `verification` / `unproven` lines; `subgraphs status` shows `Pin` and `Verification`.

## 11.21.0

### Minor Changes

- 4394a96: Add `@secondlayer/shared/classify`: one typed `classify()` call over jev (AI Gateway), kev, Cloudflare clef, or offline rules, selected by `CLASSIFIER`. `ai` is an optional peer dependency, loaded only when a model provider is used.
- d606f80: Every JSON error now carries `request_id` (also the `X-Request-Id` header on every response), a `code` derived from the status when a route set none, and `feedback.url` (hosted `/v1/feedback`, self-host GitHub issues). Hosted keeps a 24h account-scoped record of failed requests (`api_failed_requests`, migration 0155) for feedback evidence; purged hourly by the worker.

### Patch Changes

- 0c3ccff: An empty CLASSIFIER_MODEL now falls back to the provider default instead of being sent as the model id.
- 6427bc2: New hosted `POST /v1/feedback`: file a problem report with the `request_id` from an error body and one line of intent; the server attaches its record of the failed call. Idempotency-Key supported. Not mounted on self-hosted instances. Shared: `feedback_tickets` table (migration 0156).

## 11.20.0

### Minor Changes

- b57387b: New `state_writes` / `state_writes_archive` tables (`StateWritesTable`, `InsertStateWrite`) for the node's opt-in `"state_writes"` payload: exact MARF writes per block, keyed `(block_height, ordinal)`. `LocalClient.getBlockForReplay` now replays them as `state_writes`.
- f8cb9ee: `vm_events` primary key is now `(block_height, ordinal)`; the `id` column and the redundant `vm_events_block_height_idx` / `vm_events_type_height_idx` indexes are dropped. `VmEventsTable` no longer has `id`. Archived vm rows record `block_height:ordinal` as their id.

### Patch Changes

- 00b955a: Add `OBSERVER_APPLY_LOCK_KEY` to the advisory lock key registry (`@secondlayer/shared/leader`).

## 11.19.3

### Patch Changes

- 0ca7fb4: Index and Streams reads refused with 402 `spend_cap_reached` or `insufficient_credits` raise `BillingPausedError` and are not retried.
- 1308f51: Balance email previews say "hosted stack" and cover both webhooks and subgraphs when credits run out.

## 11.19.2

### Patch Changes

- 8cc8dac: `IndexHttpClient.walkEvents` accepts a contract id so a caller can fetch one contract's events instead of every event of the type, and a subgraph delete can settle a cancelled operation whose runner has died.

## 11.19.1

### Patch Changes

- da05bec: Remove the unused subprocess sandbox for subgraph handlers and its `sandbox_workers` column; hosted stacks isolate handlers with gVisor instead.

## 11.19.0

### Minor Changes

- b1c7ff6: Sentinel agent keys: `sentinel`-product API keys with permission areas, minted and revoked through `/internal/sentinel/keys`, and `/internal/sentinel/tokens/resolve` turns a hashed `ss-sl_`/`sk-sl_` token into its account. Product keys no longer authenticate account routes or introspection.

## 11.18.0

### Minor Changes

- 3f7945c: Add optional `ts` (block time) to `RuneStreamsEvent`.

## 11.17.0

### Minor Changes

- 326fa4f: Add the `sentinel_accounts` table (migration 0150) recording which accounts Sentinel's service key may touch.

## 11.16.1

### Patch Changes

- 50b453e: Index webhook_deliveries.outbox_id and delete a webhook's deliveries and outbox in batches, so removing a high-volume chain webhook finishes instead of holding a lock until the API idle timeout returns 502.

## 11.16.0

### Minor Changes

- e7231e5: Add `@secondlayer/shared/email` — one HTML/text layout, sender, and Resend call for every customer email.

## 11.15.3

### Patch Changes

- b785dd2: Add the `account_balance_alerts` table: per-account preferences and debounce state for the balance-runway email alerts.
- fb93859: Add `usage_ledger.observed_quantity`, the raw sampled amount before a unit's floor (memory.gb_hour's actual RAM, before the 0.5 GB minimum).

## 11.15.2

### Patch Changes

- e6ba2b4: Adds the `pox5_cycles` and `pox5_cycle_signers` tables that materialize the per-cycle PoX-5 rollup.
- Updated dependencies [c6d9f3e]
  - @secondlayer/stacks@6.1.1

## 11.15.1

### Patch Changes

- 1643f22: Adds `closeDbOrTimeout`, a bounded variant of `closeDb` for one-shot scripts: a hung connection-pool shutdown can no longer stop a script from exiting once its actual work is done.
- 0ed732d: Exports `DEFAULT_MIN_FREE_BYTES` from the archive disk guard so callers can derive a tighter, size-aware free-space requirement and fall back to the same fixed default this module already used.

## 11.15.0

### Minor Changes

- 2bfbad9: Adds `RUNE_EVENT_TYPES`/`RuneEventType` and a `RuneStreamsEvent` row shape to `@secondlayer/shared/streams-rows`, and an additive `chain?: "stacks"` field on the existing Streams event base.
- 5320eb2: Adds Runes chain-trigger types (`rune_etch`, `rune_mint`, `rune_transfer`, `rune_burn`) and matching `trigger.*` builders to the webhooks schema, a `RuneApplyEnvelope`/`RuneApplyDeliveryOf` webhook-delivery shape, `bitcoin_last_cursor` on `trigger_evaluator_state`, and `chain=bitcoin` Streams methods (`getBitcoinStreamsTip`, `getBitcoinStreamsEventsPage`, `listReorgs(since, chain)`) on `IndexHttpClient`.

### Patch Changes

- 61c1cb6: Meter fractional memory and storage quantities. `usage_ledger.quantity` is now `numeric`, so hosted-stack GB-hour and GB-day samples record and bill instead of failing the flush.

## 11.14.3

### Patch Changes

- dd4ab6a: Fix the tx merkle root and inclusion proof for one-transaction blocks. Stacks consensus pairs a lone leaf with itself, so a one-tx block's root is H(0x01 ‖ leaf ‖ leaf); `txMerkleRoot` returned the bare leaf hash and `txMerkleProof` returned an empty path. That made `/v1/index/transactions/:tx_id/proof` produce a proof that failed verification for any transaction alone in its block, and made the node auditor's transaction attestation report a false mismatch for every one-tx block. Verified against mainnet block 9,070,019.

## 11.14.2

### Patch Changes

- 7771458: Adds nullable `blocks.tx_count`, set at persist time, so downstream completeness checks can compare it against the actual `transactions` row count for a height. Adds `findShortBlocks` to the integrity query set.

## 11.14.1

### Patch Changes

- 7491186: Backfills `signer` from `signer_manager` on existing `pox5_events` rows for `claim-rewards`, `claim-staker-rewards-for-signer`, `grant-signer-key`, and `revoke-signer-grant` — the four topics the decoder only just learned to derive `signer` for. Runs on hosted and self-host alike.

## 11.14.0

### Minor Changes

- 955130c: Receiver credentials (bearer token, basic auth, custom headers) are now write-only. A webhook read (`GET`, create, update, pause, resume, rotate-secret) returns `auth: { type, headerNames, hasSecret }` instead of `authConfig`, so the credential itself is never echoed back through the API, SDK, or CLI. `authConfig` is unchanged on create and update — this only affects what comes back. `secondlayer webhooks get` prints an `Auth` line (e.g. "bearer token (set, hidden), headers: x-team") in place of the old raw JSON dump.

  The dashboard's webhook detail page gets a new Configuration side card: a plain-English read of what a webhook fires on (per-trigger match volume, field-by-field conditions, a warning when an unfiltered trigger is matching — and billing — every event of its type) and where it delivers, plus the config as the CLI/SDK send it. The page also gets a summary line and an always-visible warning for unfiltered triggers. The deliveries table adds an Event column (short tx + event index) so otherwise-identical rows from one block are easy to tell apart, and `GET /:id/activity` adds `byEventType` (7-day counts per trigger/table).

  Fixes two delivery-card bugs: reopening no longer swaps to a different delivery when a 10s poll reshuffles the table underneath it, and a tall Response body no longer squashes the tab row to zero height.

## 11.13.2

### Patch Changes

- eebec6e: Hosted webhook evaluator reads are no longer metered to the customer. The per-tenant `hosted-stack` key is now minted at a first-party `internal` tier (migration 0141 widens the `api_keys.tier` check and moves existing keys onto it), and the Index/Streams credits gates skip metering and the monthly-allowance 402 for that tier. Webhook customers pay per event only; free Index and Streams rows stay theirs, and an over-allowance account can no longer have its webhooks silently stopped by a 402 on our own reads. The credits page now labels the meter "Free Index and Streams rows" and says webhooks don't use them.

## 11.13.1

### Patch Changes

- b886f88: `WebhookSummary` (the webhooks list) now carries `circuitFailures`, the consecutive failed deliveries a success resets. The dashboard's list page uses it so a row reads Failing, and counts toward "Needs attention", as soon as its receiver fails 5 times in a row, not only once the circuit breaker pauses it.

## 11.13.0

### Minor Changes

- 1b2b5f4: Two new tenant-scoped reads for the webhook detail page. `GET /api/webhooks/:id/activity` returns 168 hours of zero-filled delivered/waiting/gave-up counts from `webhook_outbox`, plus the current queue depth, next retry, and last success. `GET /api/webhooks/:id/deliveries/:deliveryId` returns one delivery attempt with its outbox context (payload, event/tx/block, response headers), left-joined since the outbox row may already be compacted away. Both are exposed on the SDK's `Webhooks` client as `activity()` and `delivery()`.

### Patch Changes

- b83d2b0: The webhook detail page answers "is it firing, did anything fail, and how much is piling up" directly: a stacked events-per-hour chart (delivered/waiting/gave up, 7 days), a last-100-attempts ribbon, and a catch-up bar while a backlog drains. The insight card now carries a graph as evidence for the four detectors that have one (receiver down, rate-limited, slow, running behind), each pinned to the same numbers already shown in its evidence list. Clicking a delivery opens the app's own `FloatingCard` with payload, response, and response-header tabs (client-side Shiki, loaded on first open), block/tx context, and a Copy-as-curl / Resend action. `GET /:id/deliveries/:deliveryId` now also returns `eventIndex`, read from the outbox row's `row_pk`.

## 11.12.5

### Patch Changes

- 5898759: Migration 0140 adds a foreign key from `webhook_deliveries.webhook_id` to `webhooks(id)` with `ON DELETE CASCADE`. Deleting a webhook now deletes its delivery history instead of leaving it orphaned (1,186 orphaned rows had built up in the CI-mirror DB). Existing orphans are cleared before the constraint is added; the FK is added `NOT VALID` and validated separately to keep the lock short on a big table.

## 11.12.4

### Patch Changes

- 507504b: Webhook doctor now runs five deterministic, numbers-only detectors on top of the existing flag checks: rate-limited, down, rejecting, slow, and running behind on delivery. Every issue carries a `severity`, `evidence` (2-4 facts) and an optional `fix` (text, a copyable CLI command, a docs link); `buildDoctorReport` also returns `primary`, the single most severe issue. `secondlayer webhooks doctor` leads with it; the dashboard's detail page rebuilds `DiagnosisPanel` as an insight card with an evidence list and a "how we worked this out" disclosure. The webhooks list shows a one-line, dismissible note per row (paused or circuit-tripped) computed from data it already has, with a once-per-webhook toast for bad/warn cases. `/account/credits` adds a runway estimate and a free-rows heads-up, both numbers only. `WebhookSummary` now types `circuitOpenedAt` (the API already returned it). No model, no history beyond the deliveries window already fetched.

## 11.12.3

### Patch Changes

- 134b5cc: `listen()`'s LISTEN connection already reconnects on its own (postgres.js re-issues LISTEN with backoff), but never replayed a NOTIFY that fired while it was down, so a waiter could be stranded until the next NOTIFY. Every reconnect now logs `listener_reconnected` and fires one synthetic wake (undefined payload) so callers re-check current state.
- df5090b: Comment-only cleanup, no behavior change: reworded `packages/platform/src/billing/prices.ts`'s stale "not wired to a caller yet" note for the hosted-stack meters (the workload host flushes them to `/internal/meters`), and stripped `plan-NNN`/`design-fNNN` references from code comments across `shared`, `cli`, `platform`, plus `api`, `indexer`, and `subgraphs` — those numbers point at gitignored local planning docs, meaningless to anyone reading the comment later. Left the `f0NN` audit-finding codes (e.g. `fix-f040`, `f068`) alone — those are backed by permanent, git-tracked docs (`docs/internal/audits/`, package changelogs), a different and legitimate documentation convention.

## 11.12.2

### Patch Changes

- d5820d7: Fixes quadratic classic-decode latency on heavy blocks: the in-process classic-decoder loop's page limit was tied to `DECODER_BATCH_SIZE` (500, shared with the HTTP-facing decoders), so a block with thousands of events cost several reader calls, each re-scanning and re-ordinating the WHOLE block. Decouples the loop's row cap (`DEFAULT_CLASSIC_BATCH_LIMIT`, now 10,000) from that HTTP page size, so a typical heavy block now costs one reader call. The existing per-page commit path still handles anything bigger. Also chunks the `decoded_events` and `stage_block_receipts` inserts so a single large page's commit stays under Postgres's bind-parameter limit.

## 11.12.1

### Patch Changes

- e9f4d1c: `WakeBus` now exposes `generation()`, a counter bumped once per NOTIFY. Lets a waiter that checked state, then registered to wait, tell whether a NOTIFY landed in between — closing a lost-wakeup race no `wait()`-only API could detect.

## 11.12.0

### Minor Changes

- 8152489: Add `commitDecoderAdapterBatch` to `@secondlayer/shared/coverage` — commits several decoders' checkpoints, decoded output, receipts, and failures together in one transaction, so a crash mid-batch can't leave one decoder's checkpoint ahead of another's rows.

## 11.11.2

### Patch Changes

- 3c406a1: Two fixes. `IndexHttpClient.getIndexTip()` takes an optional `eventTypes` — scopes the returned (and `wait`-compared) tip to the MIN committed height over just those types instead of the global floor over every classic decoder, so an unrelated decoder committing can no longer flip an unrelated `wait` to "non-empty" early. Also: the decoder-checkpoint write that backs the `index:tip` NOTIFY now skips the write (and the NOTIFY) when the committed cursor hasn't actually changed, fixing both a NOTIFY storm from idle decoders re-committing their unchanged cursor every empty poll, and a bug where that same "did it change" check used `!=` instead of `IS DISTINCT FROM` — since SQL's `NULL != x` is `NULL`, not true, a decoder's very first commit (from an unset `NULL` checkpoint) was silently dropped.

## 11.11.1

### Patch Changes

- 0b4efbe: Fixes a prod regression under a split source/target database: `queue/listener.ts`'s `sourceListenerUrl()`/`targetListenerUrl()` re-derived the `SOURCE_DATABASE_URL`/`TARGET_DATABASE_URL` env-var precedence by hand and skipped the `isPlatformMode()` gate `getSourceDb()`/`getTargetDb()` apply, so a process not in platform mode (but with those vars set anyway) could LISTEN on a different database than the one a write actually committed and NOTIFYed on. Both now delegate to the same `resolveSourceUrl()`/`resolveTargetUrl()` the writers use (now exported), plus `describeDbUrl()` for redacted startup logging of which host a listener connected to. `IndexHttpClient.getIndexTip()`'s `wait` also gained a `tip_only` request flag (see the `@secondlayer/api` changeset) with a matching client-side fallback when an older server rejects it.

## 11.11.0

### Minor Changes

- 201d1fc: `IndexHttpClient.getIndexTip()`/`getIndexSourceTip()` take an optional `{ wait, knownHeight }` to long-poll the Index tip instead of returning immediately (plan-063). Against a server that rejects the long-poll params, the client falls back to a plain request automatically and remembers not to try again, exposed via the new `waitIsSupported()`. Also new: `IndexHttpStatusError` (carries the HTTP status), `MAX_INDEX_WAIT_SECONDS`, and `createWakeBus` in `@secondlayer/shared/queue/listener` — a shareable "wait for the next NOTIFY" helper with a plain-timer fallback baked into every caller.

## 11.10.1

### Patch Changes

- fd87555: Instance-diagnosis messages name only the canonical `SECONDLAYER_API_KEY` / `SECONDLAYER_API_URL` now that the `SL_*` aliases are no longer read.

## 11.10.0

### Minor Changes

- 4fdf331: `IndexHttpClient` gains `getDecodedHeights()`, reading the per-decoder committed-height map (`decoded_heights`) off the last tip envelope `getIndexTip()`/`getIndexSourceTip()` fetched — no extra request. Lets an HTTP-only Index reader (the chain-webhook evaluator) narrow its own progress bound to the decoders it actually reads instead of the conservative cross-decoder floor `block_height` alone carries. Additive: existing callers of `getIndexTip`/`getIndexSourceTip` are unaffected.

## 11.9.1

### Patch Changes

- 9fdc2be: `DeliveryRow` (webhook schemas) gains `blockTime: string | null`, matching the API's new `GET /api/webhooks/:id/deliveries` field.

## 11.9.0

### Minor Changes

- 9fe75e7: Adds `committedHeight()`, the shared committed-height rule for a decoder/consumer cursor (`H:n` — the empty-range sentinel means H is fully committed, otherwise the floor is H-1). Previously duplicated inside `@secondlayer/subgraphs`; now one implementation both that package and the Index API share. `webhook_outbox` also gains a nullable `block_time` column, filled by the chain-webhook evaluator so `delivered_at - block_time` can measure end-to-end webhook latency without a join to the source-plane `blocks` table.

## 11.8.1

### Patch Changes

- 0818a4c: One metered ledger (`usage_ledger` + `meter()`) now backs every billable unit: archive partitions and hosted Index/Streams rows. A 10M-rows-per-account-per-month free allowance replaces the old free-height window and the Streams 1-day retention limit — every account now reads full history over the hosted API; rows past the allowance draw the prepaid balance. Hosted Index/Streams reads require an `sk-sl_*` key (401 without one). Stripe top-ups now also write a ledger row. New `POST /internal/meters` (guarded by `WORKLOAD_HOST_KEY`) for batched hosted-stack meters, and `GET /api/billing/usage?month=` for a per-unit usage breakdown.
- 28f9260: Fix a reorg race where a webhook row claimed (or previously attempted) mid-reorg could be silently deleted instead of rolled back; it's now marked dead and included in `chain.reorg.rollback` instead. Delivery caps (`max_retries`, `timeout_ms`) are now configurable ceilings via `WEBHOOK_MAX_RETRIES_CEILING` and `WEBHOOK_TIMEOUT_MS_CEILING` (self-host defaults unchanged). Add missing SSRF ranges (benchmarking, multicast, reserved/broadcast, IPv6 multicast, NAT64). Replay range is now capped via `WEBHOOK_REPLAY_MAX_BLOCKS` (default unchanged) and returns 409 on a concurrent replay for the same webhook. A chain webhook on an instance without the chain-trigger evaluator running now warns on create, on every read, at plane boot, and in `secondlayer webhooks doctor`.

## 11.8.0

### Minor Changes

- 124c6b8: Drop the subgraph `visibility` column (migration 0136) and the `visibility` and `owned` fields from subgraph list and detail responses. Nothing read them: publish is gone and self-host decides access by bind and instance token. Generated subgraph specs (`openapi.json`, `schema.json`, `docs.md`) always describe the `/v1/subgraphs` surface; `SubgraphSpecOptions.forcePublicRead` is removed.
- bc2eae8: Remove unused public surface: the `./triggers` and `./runtime/source-matcher` subpaths, and the root exports `reindexSubgraph`, `resumeReindex`, `backfillSubgraph`, `validatePrintPayload`, `camelizeDataKey` and `INDEX_CODEGEN_TABLES`. The processor runs as a service; import `defineSubgraph` and the types as before. Drop the `/api/subgraphs/:name/openapi` redirect; use `openapi.json`.

  Trim how a subgraph is defined to one way per job:

  - `ctx` write verbs are `insert`, `update`, `upsert`, `delete` and `increment`; reads are `findOne` and `findMany`. Removed: `ctx.patch` (it was `update`), `ctx.patchOrInsert` and the `ComputedValue` type (use `increment` for running totals, or `findOne` then `upsert`), and the handler aggregates `ctx.count`, `sum`, `min`, `max`, `countDistinct` and `ctx.formatUnits` (query the table's REST aggregates instead; `formatUnits` lives in `@secondlayer/stacks/utils`).
  - Every source needs a handler of the same name. The `"*"` catch-all handler is removed, and so is `materialize`: `--from-contract` now scaffolds a one-line `ctx.insert` handler per topic.
  - Table `relations` (foreign keys and the Prisma/Drizzle relation codegen) is removed.
  - The definition `version` field is removed; the server numbers deploys. `DeploySubgraphRequest.version` and the bundle response's `version` are gone with it.
  - A `contract_call` source with `functionName` no longer needs a hand-pasted `abi`: `secondlayer subgraphs deploy` (and the CLI's bundle, spec and codegen paths) fetch the deployed contract's ABI and write it into the definition. Pass `abi` yourself for wildcard, multi-contract or trait sources, or a local deploy. Bundler adds `injectSourceAbis`.
  - Tip-first and backfill guards now also refuse handlers that read rows with `findOne`/`findMany`, since a read-modify-write depends on block order.

### Patch Changes

- db19a84: Drop hosted-mode branches from the subgraph routes, which mount on self-host only: the registry cache keys by name, deploys use the plain schema name, the list's webhook counts no longer filter by account, and the hosted API no longer opens a subgraph cache listener. Removes `pgSchemaNameFor` from shared.

## 11.7.1

### Patch Changes

- 368378d: Remove hosted subgraphs: accountless play, claim, hosted meters, and hosted subgraph reads. Subgraphs and webhooks run on self-host only.

## 11.7.0

### Minor Changes

- b8528a0: Persist opt-in node `vm_events`. Index/Streams/subgraphs/webhooks take the five stored types. The node array order is the second clock (`ordinal` column is derived on insert). Classic Streams 1.0 cursor unchanged. Inner calls are `nested_contract_call`.

  Clock isolation: Streams cache keys include the resolved clock; VM Index reads clamp to the source tip; empty VM scans return the bounded empty-range sentinel; VM pages overlap reorgs by height; fork flip-back reconstructs node-shaped vm_events. Typed subgraph VM payloads preserve raw hex. SDK infers VM row types and forwards `txId`. OpenAPI declares the new Index filters.

  Re-mined txs last-writer-wins on persist columns. Archive the old transaction (block hash + execution fields) before moving ownership. VM deletes are height-only. `/blocks` and `/transactions` windows follow the ingest tip; envelope `block_height` stays decoded. VM HTTP subgraphs read that ingest tip. Classic `toStreamsParams()` stays Streams 1.0 vocab; VM members use `{ clock: "vm" }`. Bounded VM reads refuse inverted ranges. SDK `events.list` classic overloads exclude `clock: "vm"`; an unresolved clock returns the wire union. OpenAPI `tx_id` is VM-only.

  VM Index and Streams resume pages report checkpoint reorgs when matching events disappear, the next match is later, or the source tip rewinds. Rollbacks use block heights, independently of the classic reorg ordinal.

### Patch Changes

- Updated dependencies
- Updated dependencies [b8528a0]
  - @secondlayer/stacks@6.1.0

## 11.6.1

### Patch Changes

- 4bdb751: Delete unused CLI local leftovers, shared constants, and dead web exports.
- 77c9f72: Drop four empty unused tables that were never written.

## 11.6.0

### Minor Changes

- c0c6bf8: Drop unused subgraphs.database_url_enc (BYO plane already gone; column was always null).
- 8fe0a89: Remove leftover x402 docs, batch prefix, and unused payment tables. The rail already 404s.

### Patch Changes

- Updated dependencies [1026a01]
  - @secondlayer/stacks@6.0.0

## 11.5.1

### Patch Changes

- e9a4e09: Removed one-cycle Subscriptions aliases. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*`, and `/api/webhooks` are the only names.

## 11.5.0

### Minor Changes

- 3a4193d: The subscription plane is now the webhook plane: tables, types, service and image names renamed. Migration 0126 renames tables in place (no data copy). Migration 0127 renames the leftover auto-generated constraint names (`subscriptions_pkey` and kin). The compose service is `webhook-processor`; the Stripe receiver moved to `/api/billing/stripe`. Public CLI/SDK/MCP names follow in the next release.

### Patch Changes

- 5f5a61d: Webhooks is the product name for what was Subscriptions. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*` MCP tools and `/api/webhooks` are canonical; the old names keep working for one release cycle and print a deprecation notice. Test-ping deliveries carry `webhook_id`; `subscription_id` is still sent this cycle.
- Updated dependencies [d1fdf46]
  - @secondlayer/stacks@5.1.3

## 11.4.3

### Patch Changes

- b093538: Add `source.decoder_head` to archive `status.json` (the running Index decoder, distinct from last signed publish). Reword the `lagging` detail to name the Wednesday/Sunday publish cadence as the dominant expected lag.

## 11.4.2

### Patch Changes

- 5b5c9c8: Accountless play provision, claim-token transfer, and 30-day expiry sweep.
- 135f5c9: Meter hosted subgraph running, storage, indexing, and subscription deliveries.
- a60fd06: Credit a $10 play grant at provision and pause hosted subgraphs and subscriptions when the prepaid balance cannot cover a meter.

## 11.4.1

### Patch Changes

- 2bf7dfe: `subgraphs preview` shows per-event IN/OUT against Index samples; print-validate skips persist to `subgraph_violations` (authed GET + reorg clear); MCP `secondlayer://samples/{contractId}` serves camelCased print samples.

## 11.4.0

### Minor Changes

- 99cc81d: Hosted /v1 Index, Streams, and subgraphs require an account key. Scoped
  streams/index keys are revoked. INSTANCE_TOKEN does not authenticate the
  archive host.

## 11.3.0

### Minor Changes

- 50589f8: Add `client.archive`: load a signed canonical manifest, quote/fetch
  gated partitions, download+sha256, credits balance/checkout/refill.
  OpenAPI documents the existing `/api/archive` and billing routes on
  the platform spec only.
- 15adfe9: Add `sl.archive.verify` (instance `POST /v1/archive/verify`) and
  `sl.instance.status`/`diagnose`. `context()` includes instance
  diagnosis so an empty index names bootstrap. Diagnosis helpers move
  to shared so CLI and SDK share the verdict.

## 11.2.1

### Patch Changes

- Add `requireInternalIndexApiKey()` to `@secondlayer/shared/index-internal-auth`, mirroring the existing Streams guard. A missing internal Index credential is not an error on its own — the read just goes out anonymously — so on a platform-mode instance it stays invisible until a consumer's cursor falls out of the 24h free window and every read starts returning 402. Callers that seek older history can now fail at startup instead.

## 11.2.0

### Minor Changes

- b16afa8: Add `@secondlayer/shared/archive/root-key`: the archive signing key compiled into each release so self-hosted instances verify manifests offline.

### Patch Changes

- Updated dependencies [b1cad80]
- Updated dependencies [54decd0]
- Updated dependencies [0e443a3]
  - @secondlayer/stacks@5.0.0

## 11.1.0

### Minor Changes

- be9347d: Internal Streams/Index credentials are env-only; OSS uses the instance token. Prefix `sl-int_` if you generate an archive key.

### Patch Changes

- Updated dependencies [6aa8b40]
  - @secondlayer/stacks@4.2.0

## 11.0.1

### Patch Changes

- 7ff1050: Single-source sBTC/BNS/PoX decoder enable flags in `@secondlayer/shared`.

  `/public/status`, the decoder process, and Index protocol feeds now share
  `isSbtcDecoderEnabled` / `isBnsDecoderEnabled` / the existing PoX helpers,
  so an inverted `=== "true"` vs `!== "false"` cannot drift across surfaces.

- 9097c2c: Single-source the internal Index/Streams HTTP client.

  Decoder and subgraph processor now share `createInternalIndexHttpClient()`
  and the Streams key helper. Empty `STREAMS_INTERNAL_API_KEY` (compose
  `${VAR:-}`) falls back to the seeded default instead of sending `Bearer `.

## 11.0.0

### Major Changes

- e1df36a: Drop the subgraph visibility surface, and add the media-type error used by the write-plane guard.

  Removed with publish/unpublish:

  - `findPublicSubgraphByName()` and `updateSubgraphVisibility()` — nothing writes the column anymore
  - `visibility` on `DeploySubgraphRequest` (interface and schema) and on `DeploySubgraphResponse`
  - `PUBLIC_NAME_TAKEN` from `CODE_TO_STATUS`

  Added: `UNSUPPORTED_MEDIA_TYPE` (415), raised when a write arrives without a JSON content type.

  Generated subgraph specs now default their server URL to `http://127.0.0.1:3800` instead of the
  hosted API, so a spec produced on a self-hosted instance describes that instance.

  The `subgraphs.visibility` column and its unique index are still in place; nothing writes them.
  Dropping them needs a migration and is tracked separately.

## 10.0.1

### Patch Changes

- 3bdff96: Add the `archive_fetches` table (migration 0121) — the charge log for the archive fetch gate — and register it in `table-plane.ts` as a control-plane table.
- cc511a7: Fix the stale `platform` mode docblock in `mode.ts` — it still described projects/admin, which were deleted; now describes what platform mode actually serves (accounts, credits, metered `/v1` reads).

## 10.0.0

### Major Changes

- Removed `applyRepair` and the `RepairApplyResult` type from `@secondlayer/shared/coverage`. The executor was a no-op; `planRepair` and `SAFE_REPAIR_MODES` are unchanged, so the safety gate that decides whether a repair is allowed still works exactly as before. Callers that imported `applyRepair` were running nothing and can drop the call.

  Adds `@secondlayer/shared/runtime` uninstall planning: `planUninstall`, `uninstallCommand`, the `PRESERVED` and `REMOVABLE` sets, and their types.

## 9.0.0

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

### Minor Changes

- Forward-only installs and real backup/restore.

  - **Sync scope** — an instance records where its history starts, so a
    forward-only install can say "the prefix is absent on purpose" instead of
    reading as a gap. Declared via `SECONDLAYER_SYNC_START_HEIGHT`.
  - **`secondlayer backup` / `restore`** — encrypted bundles with a secrets-key
    canary, so a restore fails loudly on the wrong key rather than silently
    producing undecryptable subscription secrets.
  - **Boot-time resource floors** — the runtime refuses to start under the
    documented RAM/disk minimums, with `SECONDLAYER_ALLOW_UNDERSIZED` as the
    operator override.

### Patch Changes

- Updated dependencies [6206048]
  - @secondlayer/stacks@4.0.0

## 8.0.0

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

## 7.11.2

### Patch Changes

- Runtime config validation no longer refuses ambient container environment
  variables (`PATH`, `HOME`, `HOSTNAME`, …). The unknown-key refusal now patrols
  only Secondlayer namespaces, and the keys the shipped compose sets are known.

## 7.11.1

### Patch Changes

- Add opt-in archive-credit refill columns on `account_credits`.

## 7.11.0

### Minor Changes

- 4297c87: One-box runtime: lifecycle modules, supervisor, handler isolation, embedded migrate, minimal config, status, backup, upgrade, and guardrails. `sl start` prints the compose command.

## 7.10.0

### Minor Changes

- 0d582a6: Add the coverage evaluator: one library for stage dependencies, native clocks, declared ranges, freshness, and state.
- 0d582a6: Add the coverage runner state machine: ordered acks, retry/halt, versioning, resume, and reorg invalidation.
- 0d582a6: Add the coverage kernel tables (registry, runs, receipts, segments, failures) on the source plane.
- 0d582a6: Add the atomic decoder adapter: output, checkpoint, receipt, and failure commit in one transaction.
- 0d582a6: Add the decoder clock: pair Streams cursor order with per-block receipts, including no-match blocks.
- 0d582a6: Add stateful deep verify: scratch replay vs final-row digest, and detect a seeded historical mutation.
- 0d582a6: Add canonical effect-manifest hashing so retry and key-order stay stable and historical defects differ.
- 0d582a6: Add queue coverage for decision, outbox, delivery, rollback, DLQ, and replay with fences and dedupe.
- 0d582a6: Add the repair planner: dry-run by default, apply only registered safe modes, refuse unproven range_safe and source gaps.
- 0d582a6: Add the segment sealer: compact only finalized contiguous receipts and drop sealed ranges that a reorg invalidates.
- 0d582a6: Add sparse proofs: skipped ranges ack without handlers and must agree with sequential chain/effect/row digests.
- 0d582a6: Add the atomic subgraph adapter: effects, rows, journal, cursor, receipt, and failure in one transaction.
- ed5d295: Add `sl verify all|raw|decode:<name>|subgraph:<name>` plus `--quick/--deep/--anchor` with shared 0/1/2 exits.

## 7.9.0

### Minor Changes

- 7ab92b0: Add a singleton `instances` row with an immutable network. Self-host identity no longer requires an account.
- 0011ab2: Resolve self-host subgraphs by unique local name. Deploy, read, and delete no longer require an account.
- 6ab9f12: Self-host subscriptions resolve by local name. Create, deliver, and delete need no account.
- 775c360: Self-host uses one application database URL. SOURCE*/TARGET* split is hosted-only.

### Patch Changes

- 541a849: Parse Epoch 4.0 Nakamoto headers. Version 1 appends `problematic_txs` after `pox_treatment` and includes those bytes in the signer-signature-hash preimage, so post-fork block identities recompute.

## 7.8.0

### Minor Changes

- Add archive trust and observability primitives: a root-signed key registry that
  distinguishes a rotated key (its past signatures stay valid) from a compromised
  one (they do not), an operational status model that separates expected finality
  lag from genuine staleness, and time-based progress reporting for long jobs.

### Patch Changes

- Updated dependencies [43a0a62]
  - @secondlayer/stacks@3.3.1

## 7.7.0

### Minor Changes

- 0354546: Persist exact Stacks observer callback bodies and processing receipts in the
  chain database for replay and integrity auditing.

## 7.6.0

### Minor Changes

- Register `pox5_events` in the Index read contract (`SOURCE_READ_COLUMNS` / `SOURCE_READ_TYPES` / `SOURCE_READ_PKS`). The API has read that table since PoX-5 activation, but it was never added to the registry, so `sl index codegen` refused it with `Unknown Index table "pox5_events"` — the live stacking data plane was the one Index feed a BYO mirror couldn't hold, while the closed pox-4 era was covered. All three codegen targets now emit it, and the table falls under the snapshot drift guard like every other read table.

## 7.5.1

### Patch Changes

- 8fb21bd: The subgraph processor no longer holds `SECONDLAYER_SECRETS_KEY` — it runs untrusted handler code in-process every block, and production has zero BYO subgraphs, so the one decrypt path the key served never executes; a BYO row without a resolvable key now fails loud with `ByoKeyUnavailableError` instead of falling back to the managed DB

## 7.5.0

### Minor Changes

- 8030dcf: live-path replay guard: concurrent walkers can no longer double-apply blocks or regress the cursor

## 7.4.0

### Minor Changes

- 1294284: Chain-integrity additions behind a production incident on 2026-07-30.

  `findBrokenLinks(db)` reports canonical heights whose block does not descend from the canonical block below it. `findGaps` only ever asked "is every height present?", which a chain sitting on a losing fork answers yes to — every height existed, the chain simply did not join up, and nothing asked that question. It went unnoticed for seventeen hours.

  New `pending_fork_blocks` table (migration 0112): blocks that arrive claiming a height we already hold, staged until a later block names one of the two as its parent. The node's event observer emits competing blocks at the same height as a matter of course, so a hash mismatch alone cannot tell a real reorg from a sibling about to lose — and adopting on sight picked the wrong side twice in one week.

## 7.3.1

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0

## 7.3.0

### Minor Changes

- ad46572: `DECODED_EVENT_TYPES` / `DecodedEventType` are now re-exported from their canonical home in `@secondlayer/stacks/filters` (shared depends on stacks, so the leaf owns the vocabulary). All existing imports keep working unchanged.

  Removed: the dead `schemas/filters.ts` module (a third, incompatible copy of the chain-event filter union with `number` amounts — zero importers anywhere; its zod schemas were compiled and shipped as dead weight). Its one salvageable asset, the validated Stacks-principal check, now lives in `@secondlayer/stacks/filters` as `isPrincipal`/`assertPrincipalish` with a branded `Principal` type.

### Patch Changes

- Updated dependencies [b4930cd]
  - @secondlayer/stacks@2.20.0

## 7.2.2

### Patch Changes

- 929aa00: Type the `up`/`down` signatures in migrations `0082`, `0083`, and `0107` as `Kysely<any>`, matching Kysely's own `Migration` interface. `Kysely<unknown>` is a degenerate instantiation — `keyof unknown` is `never` — so a typed `Kysely<Database>` could never be passed to them. No DDL or runtime behavior changed.

## 7.2.1

### Patch Changes

- Warn once at import time when a test run has no `DATABASE_URL`/`SOURCE_DATABASE_URL`/`TARGET_DATABASE_URL` and falls through to the built-in `DEFAULT_URL`. Gated to `NODE_ENV=test`, so normal runtime is unaffected.

## 7.2.0

### Minor Changes

- Export `decodeChainWebhook` and the chain-webhook type surface from the `@secondlayer/sdk` root. The decoder shipped in 6.29.0 but was never re-exported from `src/index.ts`, so `import { decodeChainWebhook } from "@secondlayer/sdk"` resolved to `undefined` at runtime and the result type `ChainWebhookDelivery` was unnameable without depending on the internal `@secondlayer/shared` package.

  The root export now also carries the types a decoder consumer needs to discriminate on `data.trigger` and read the matched event — `ChainWebhookDelivery`, `ChainReorgRollbackDelivery`, `ChainTestDelivery`, `ChainApplyDeliveryOf`, `ChainApplyEnvelope`/`ChainApplyEnvelopeOf`, `ChainReorgRollbackEnvelope`, `ChainReorgOrphanedEntry`, `ChainWebhookEnvelope`, `ChainEventEnvelope`, `ChainTxLevelEvent`, every `Chain{Stx,Ft,Nft,Print}*Data` variant, the sBTC event payloads (`SbtcDepositEvent`, `SbtcWithdrawalEvent`, `SbtcWithdrawalSweptConfirmedEvent`), plus `WebhookHeaderInput`, `StandardWebhooksHeaders`, and `verifyStandardWebhooksHeaders`. `ChainApplyDeliveryOf` is newly exported from `@secondlayer/shared` — previously module-private, so the generic apply-delivery shape couldn't be named at all.

## 7.1.0

### Minor Changes

- Add the `pox5_events` dataset: `Pox5EventsTable`/`Pox5EventTopic` schema types, the `0110_pox5_events` migration (19-topic PoX-5 print-event table with promoted columns + JSONB tuple), source-plane registration, and the `isPox5DecoderEnabled` env gate (default ON, opt out with `POX5_DECODER_ENABLED=false`).

### Patch Changes

- Updated dependencies [4e572d6]
  - @secondlayer/stacks@2.18.0

## 7.0.3

### Patch Changes

- 729cbf7: Security dependency bumps to clear HIGH-severity `bun audit` findings: `esbuild` (cli, arbitrary file read), `kysely` pin (JSON-path injection), `@modelcontextprotocol/sdk` (mcp, transitive fast-uri/path-to-regexp/qs/ip-address/@hono-node-server fixes). Root `overrides` added for `picomatch`, `fast-uri`, `path-to-regexp`, `ws`, `qs`, `@hono/node-server`, `ip-address`, `postcss`, `js-yaml` to pin fixed versions where no direct-dep bump reaches them. No source changes.

## 7.0.2

### Patch Changes

- cbedcb5: Route the reorg cursor timestamp through `::text` before the `timestamptz` cast. A bare `::timestamptz` made the driver infer the param as a timestamp and convert it client-side at millisecond precision, silently discarding the microseconds the cursor exists to preserve.

## 7.0.1

### Patch Changes

- Fix infinite reorg re-delivery pinning subgraphs at a fork point. The `/v1/streams/reorgs` resume cursor now carries microsecond-precision `detected_at` text plus an id tiebreak (a millisecond-truncated cursor re-matched the row it came from every poll), and the subgraph reorg poller skips reorg ids it has already applied so a re-delivered reorg can no longer abort in-flight catch-up.

## 7.0.0

### Major Changes

- Remove `HiroClient.getTransaction`, `.fetchChainTip`, `.isHealthy`, and the `HiroTransaction` type — dead code with zero production callers (the x402 reconciler `getTransaction` was allegedly used by is Hiro-free by design; `fetchChainTip`'s one caller now uses `@secondlayer/stacks`'s `getBlockHeight`; `isHealthy` was never called).
- `StacksNodeClient.getInfo`, `.getContractAbi`, and `.getBlock` now delegate to `@secondlayer/stacks`'s transport/actions instead of hand-rolled `fetch()` calls — same public signatures and behavior (no retries, per-call timeouts preserved), but errors are now properly thrown on non-2xx responses instead of occasionally passing a 404 error body through as if it were valid data.

  **Breaking**: `StacksNodeClient.getContractSource` is removed — it had exactly one caller (the indexer's contract registry), which now calls `@secondlayer/stacks`'s `getContractSource` action directly.

### Patch Changes

- Updated dependencies
  - @secondlayer/stacks@2.14.1

## 6.41.3

### Patch Changes

- bb550ea: `subgraphs` gains a `sandbox_workers BOOLEAN NOT NULL DEFAULT FALSE` column (migration 0109) — the per-subgraph opt-in for a future sandboxed handler-execution path. Dark and wired to nothing in this release (default false everywhere); it exists as control-plane opt-in prep. See `docs/internal/security/subgraph-processor-sandbox-spike.md` §10.
- Updated dependencies
  - @secondlayer/stacks@2.11.0

## 6.41.2

### Patch Changes

- db52ee6: `x402_payments` gains a `credited_at TIMESTAMPTZ` column (migration 0108) — the idempotency key for deposit crediting. Pre-existing non-pending deposit rows are backfilled to a non-null sentinel so a genuinely-uncredited confirmed deposit can be safely healed exactly once without risking a double credit on historical rows.

## 6.41.1

### Patch Changes

- Gate the 0107 burnchain migration to the chain plane.

## 6.41.0

### Minor Changes

- 4c0e433: Burnchain reward tables drop the vestigial `canonical` column (migration 0107). Replace-per-height is now the documented reorg contract for `burn_block_rewards` / `burn_block_reward_slots`, and `sl index codegen` no longer emits `canonical` for them — if you generated a BYO-mirror schema containing these tables, re-run codegen and drop the column from your mirror (it was never set false, so no data is lost). The contracts registry canonical contract is now enforced: a reorg flips `contracts` rows at/above the fork height non-canonical (re-canonicalized automatically when the deploy is re-discovered on the new fork), and `getContract` / `GET /v1/contracts/:contractId` no longer serve reorged-out contracts.

## 6.40.1

### Patch Changes

- Gate the reindex-notify accounts migration to the control plane only.
- Updated dependencies
  - @secondlayer/stacks@2.10.0

## 6.40.0

### Minor Changes

- Add `notify_reindex_complete` account column (opt-out toggle for the subgraph reindex-completion email, defaults `true`) and `estimatedEvents`/`processedEvents`/`etaSeconds` to `SubgraphSyncInfo`, plus `estimatedEvents` to `DeploySubgraphResponse` — the fields that power the CLI/dashboard reindex ETA.

## 6.39.0

### Minor Changes

- Add `ChainWebhookDelivery`, a discriminated union typing the exact wire body of a chain-subscription webhook delivery (`{ type, timestamp, data }`), keyed on `data.trigger`. Covers all 18 trigger types plus `chain.reorg.rollback` and `chain.test.apply`, derived directly from the emit code rather than the unrelated Streams/Index event shape a prior integration mistakenly matched against — e.g. `print_event` deliveries carry `event.type: "contract_event"` (not `print_event_event`) and a `contract_identifier` field (not `contract_id`), NFT events carry only `raw_value` with no decoded `value`, and mint/burn events omit the inapplicable `sender`/`recipient` key entirely rather than sending `null`.

## 6.38.0

### Minor Changes

- 69c50cc: Add the `sbtc_withdrawal_swept_confirmed` webhook: fires once when a peg-out's committed BTC sweep crosses the confirmation threshold on Bitcoin. New `t.sbtcWithdrawalSweptConfirmed()` trigger + `SbtcWithdrawalSweptConfirmedEvent` payload, emitted by a scan-based evaluator path (`emitSbtcSettlementOutbox`) on its own `last_settlement_scan_at` cursor — forward-only (`confirmed_at > sub.created_at`), idempotent via the outbox dedup key (no double-fire on a reorg→un-confirm→re-confirm).

### Patch Changes

- 6e570ea: Add the `sbtc_settlements` table (migration 0104) + `SbtcSettlementsTable` schema type for the sBTC withdrawal BTC L1 settlement confirmer.

## 6.37.1

### Patch Changes

- 1522e90: Paginate the subscriptions list endpoint (default 50, max 200).

  `GET /api/subscriptions` now accepts `_limit` (1–200, default 50) and `_offset` (default 0) query params. Previously the endpoint fetched every subscription row for the account with no LIMIT. The `listSubscriptions` query in `@secondlayer/shared` accepts an optional `{ limit, offset }`; pagination applies only when provided, so existing internal callers (quota count, trigger matcher) remain unbounded.

- Updated dependencies [5dfd9f0]
- Updated dependencies [ef887b2]
  - @secondlayer/stacks@2.8.0

## 6.37.0

### Minor Changes

- `IndexHttpClient.walkEvents` accepts an opt-in `withTx` flag that requests submitting-transaction context on each event row (`tx_sender` / `tx_type` / `tx_status` / `tx_contract_id` / `tx_function_name`) via the Index API's new `tx_context=true`. Lets an event-scoped consumer build transaction context without a separate transactions fetch.

## 6.36.0

### Minor Changes

- Rename the decode plane off the `l2`/`layer2` naming (collides with the blockchain layer model — Bitcoin L1 / Stacks L2).

  - **shared**: DB schema type `l2_decoder_checkpoints` → `decoder_checkpoints` (and `L2DecoderCheckpointsTable` → `DecoderCheckpointsTable`); new migration `0103` renames the table and re-keys checkpoint names `l2.* → decode.*` in place (non-destructive — preserves cursors, no re-decode). Run migrations before booting the decoder. The internal Streams key/tenant defaults change to `sk-sl_streams_decode_internal` / `tenant_streams_decode_internal`.
  - **subgraphs**: streams-index block source falls back to the renamed internal Streams key default.
  - **sdk**: correct the webhook-verify JSDoc — issued signing secrets are bare 64-char hex (not `whsec_`-prefixed); `verifyWebhookSignature` handles both, but a generic Svix/Standard-Webhooks library will mis-base64-decode a bare-hex secret.

  Deploy note: the internal default key changed, so recreate api + decoder + subscription-processor together (a partial rollout 401s the decode reader until consistent).

## 6.35.1

### Patch Changes

- x402 payment ledger persists `credit_usd_micros` so the reconciler can credit slow-confirming deposits; `sl billing` status now shows the real free-tier limits instead of a "no limits" message.

## 6.35.0

### Minor Changes

- 543f0a4: Add optional fields to `SubgraphSummary`: `totalRows`, `lastError`, `lastErrorAt`, `updatedAt`, and `subscriptionCount` (powers the console subgraph cards' freshness, error surfacing, and subscription counts). All additive and optional, non-breaking.

### Patch Changes

- Updated dependencies [543f0a4]
  - @secondlayer/stacks@2.5.2

## 6.34.0

### Minor Changes

- efa0e13: Add sBTC webhook trigger types and PoX reward-cycle aggregates.

  **shared**: 4 new `ChainTrigger` discriminated union members — `sbtc_deposit`, `sbtc_withdrawal_create`, `sbtc_withdrawal_accept`, `sbtc_withdrawal_reject` — each with typed filter schemas. New `SbtcDepositEvent` and `SbtcWithdrawalEvent` envelope interfaces exported from `chain-envelopes`.

  **subgraphs**: Trigger evaluator now processes sBTC events from `sbtc_events` table (separate query path from `decoded_events`). `emitSbtcOutbox` matches active chain subscriptions against canonical sBTC events per block and writes to `subscription_outbox`.

  **api**: `/v1/index/pox/cycles` and `/v1/index/pox/cycles/:reward_cycle` — paginated PoX-4 reward-cycle aggregates (total ustx locked, unique stackers/delegators, per-function breakdown, `is_current` flag). 30s cache for current cycle, 1h for completed.

## 6.33.3

### Patch Changes

- add account_credits migration and table types

## 6.33.2

### Patch Changes

- fd06663: Fail loud on boot when the webhook signing key is absent — the subscription-processor now refuses to start in prod (unless `ALLOW_UNSIGNED_WEBHOOKS=true`) rather than silently shipping unsigned deliveries

## 6.33.1

### Patch Changes

- d78cd51: fix: x402 payment confirmation queried `decoded_events` with the bare broadcast txid, but the index stores `tx_id` `0x`-prefixed — so every confirmation silently failed. Optimistic payments reverted after the grace window and struck the payer (downgrading legit users to confirmed-tier); confirmed-tier deposits/deploys never confirmed. Add `toIndexTxId()` to `@secondlayer/shared/x402` and apply it in the reconciler (`defaultIsCanonical`) and the confirmed-tier verifier (`verifyTransferByTxId`).

## 6.33.0

### Minor Changes

- e27d752: live walk promotes status toward active but never overwrites a "reindexing" park — per-block status stamping let catch-up flap a parked subgraph back into its own path, fighting the queued reindex op

## 6.32.0

### Minor Changes

- ab8360d: backfill ops get their own crash checkpoint (cursor_block): written blocks advance it conditionally in the same transaction, replays skip, lost races roll back as skips, requeues inherit the committed prefix, and backfill walks never touch the live subgraph cursor. RELEASE NOTE: subgraphs + api must deploy in the same train (op-cursor enqueue semantics).
- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

## 6.31.0

### Minor Changes

- db40071: operation weight classes: claim query budgets heavy (broad) syncs and rank-orders by plan after per-account fairness; light contract-scoped syncs flow past queued whales; sparse helpers exported
- 8ac70d7: queue visibility: approximate queue position + event-based progress denominators + ETA on subgraph status (API sync block + CLI rendering); progress flush writes processed_events per operation
- aef3e54: Hosted LLM surfaces removed (Sessions + command-palette agent). Bring your own agent harness via MCP/skills/prompts instead. `chat_sessions`/`chat_messages` tables dropped (migration 0097); `POST /me/meter` endpoint and the `ai_evals` Stripe meter removed.

### Patch Changes

- 9ee7879: tip-first deploys: backfillMode "concurrent" (CLI --tip-first) goes live at chain tip immediately and backfills history via a non-destructive background op; breaking redeploys refused pre-mutation; sync integrity reports history_filling while the op runs

## 6.30.0

### Minor Changes

- 6fcd653: GENESIS_BACKFILL_REQUIRES_PLAN error code; deploy response carries start_block + start_block_clamped
- 0449af7: wallet_principal on accounts + expires_at on subgraphs (x402-paid deploys), updateSubgraphExpiry query
- 5dc8fb3: sparse reindex: empty-match batches probe the next matchable height (contract-scoped) and leap there; boot-time sweep re-enqueues reindexes stranded by a processor restart; IndexHttpClient.firstEventHeight probe
- 3def7d4: x402_payments.account_id (wallet→account continuity) + month-bucketed spend counters on x402_balances
- 38dad1c: x402_balances table + x402_payments.kind (prepaid credit)

## 6.29.0

### Minor Changes

- 051bbc5: Ghost accounts schema (migration `0093_ghost_accounts`): `accounts.ghost` boolean flag + `accounts.email` made nullable (the plain UNIQUE constraint stays — Postgres unique ignores NULLs, so `ON CONFLICT (email)` upserts are unaffected), new control-plane `claim_tokens` table (hashed one-time tokens that attach an email to a ghost account via the magic-link flow), and a `GHOST_KEY_READ_ONLY` → 403 mapping in `CODE_TO_STATUS`. Backs the anonymous self-serve key mint (`POST /v1/keys`).
- cf8c86d: Subgraph visibility + open /v1 read surface. New managed deploys default `public` — anon-readable at `/v1/subgraphs/:name/:table` with the standard cursor envelope (`{ rows, next_cursor, tip }`), wildcard CORS, and anon rate limits; BYO-database deploys default `private` (reads require the owning account's `sk-sl_` key; anon resolution 404s). Public names are a single global namespace claimed on publish (409 `PUBLIC_NAME_TAKEN` on collision). CLI: `sl subgraphs deploy --visibility`, `sl subgraphs publish|unpublish`. SDK: `subgraphs.publish()/unpublish()/rows()`. MCP: `visibility` on `subgraphs_deploy`, new `subgraphs_publish`/`subgraphs_unpublish` tools. Shared: `subgraphs.visibility` column (migration 0092), deploy schema field, `PUBLIC_NAME_TAKEN` error code.
- 8253e67: x402 rail: add HTTP 402 to the error system — `PAYMENT_REQUIRED` code + `402` in `CODE_TO_STATUS`, a `PaymentRequiredError` carrying the challenge in `details`, and the `x402_payments` control-plane ledger (migration `0091`, `Database` type, `TABLE_TO_DB` registration).
- fb7acf4: Add `@secondlayer/shared/x402`: the x402 payment-rail token set (STX, sBTC, USDCx — mainnet ids/decimals/asset-identifiers, all confirmed on-chain) and CAIP-2 network ids, single-sourced for the SDK/MCP client and the API facilitator.

### Patch Changes

- 0640e37: Make migration `0090_events_streams_filter_idx` timeout-safe: lift `statement_timeout` for the index-build transaction so a fresh deploy completes instead of hard-failing with error 57014 on the large `events` table. On prod the indexes are still pre-created `CONCURRENTLY` (the migration no-ops via `IF NOT EXISTS`), so no write-lock is held there.
- 6c6d2c9: x402 optimistic finality tier (Sprint B): Index/Streams now serve **near-instant** on broadcast-accept (the node admitting the sponsored tx to its mempool), reconciling asynchronously, instead of blocking ~5–29s for canonical confirmation. Gated per-principal by an optimistic gate (`x402/optimistic-gate.ts`) — a fixed-window velocity cap plus a reputation strike counter — that **fails closed** to confirmed-tier; high-value surfaces can stay `confirmed`. `settlePayment` gains a broadcast-no-await mode (`state: "optimistic"`), the catalog carries per-surface `finality` (Index/Streams default optimistic), and the worker reconciler now advances `pending → confirmed | reverted` and records a strike (shared Redis key, `x402StrikeKey`) on revert so repeat droppers lose optimism. Reconciliation confirms against our own indexed `decoded_events` (canonical-gated) — the same substrate the confirmed-tier serve verifies against — so it's self-contained / RPC-free. The SDK's `X402Receipt` now carries the settlement `state` (`optimistic` | `confirmed`).
- 2e52a78: Wire the x402 rail onto live surfaces (Sprint 4), gated on `X402_SPONSOR_KEY` so it's a no-op until the sponsor wallet is funded. When live: Streams becomes keyless-but-paid (accountless callers pay per call via x402; keyed callers bypass — `streamsBearerAuth` anon fall-through + anon-tolerant rate-limit/retention) and Index's anon path is x402-gated. Adds `GET /x402/supported` (self-hosted capability + price catalog, no external Bazaar), `HiroClient.getTransaction`, and a worker cron (`x402-reconcile`, 5-min sweep over the last hour) that flips post-serve-reverted ledger rows.
- Updated dependencies [49ce0e9]
- Updated dependencies [8f2de58]
- Updated dependencies [389976a]
  - @secondlayer/stacks@2.5.0

## 6.28.1

### Patch Changes

- c2e4caa: Fix the Streams read-path hot spot. Add chain-plane indexes on `events` for the firehose payload filters — `(block_height, type)` plus partial expression indexes on `data->>'sender'`, `data->>'recipient'`, and `data->>'asset_identifier'` (partial `IS NOT NULL` so an equality filter provably uses them regardless of `types=`). Replace the per-row correlated `COUNT(*)` that computed each event's per-block `stream_event_index` (O(rows × block_events) across all four Streams read paths) with a single `ROW_NUMBER()` window over the block's all-types event set — byte-identical ordinals, so the cursor-stability contract (an event's `stream_event_index` is the same with or without filters) is preserved and now covered by a dedicated test. Build the indexes with `CREATE INDEX CONCURRENTLY` in prod before deploy (the migration is `IF NOT EXISTS` no-op there).

## 6.28.0

### Minor Changes

- 4037871: Subscriptions agent parity: expose `authConfig` (bearer receiver auth) on `subscriptions_create`/`subscriptions_update`, `name` (rename) on `subscriptions_update`, and `force` (idempotency suffix to re-run an already-replayed range) on `subscriptions_replay` + the SDK `replay()`. Add `CHAIN_TRIGGER_FIELDS` (derived from `ChainTriggerSchema`, never drifts) in shared and a `secondlayer://chain-triggers` MCP resource listing the filter fields each chain-trigger type accepts.

### Patch Changes

- Updated dependencies [fbdd5ae]
  - @secondlayer/stacks@2.4.0

## 6.27.0

### Minor Changes

- bbd40f7: Add `ByoBreakingChangeDetails` interface and map `BYO_BREAKING_CHANGE` code to HTTP 422.

## 6.26.0

### Minor Changes

- 62e4d90: Add `SubgraphAggregateParams` and `SubgraphAggregateResponse` types for the subgraph aggregate query API (count/countDistinct as numbers, sum/min/max as lossless strings).

## 6.25.0

### Minor Changes

- 3a7f8a2: Export typed chain-subscription webhook envelopes. `ChainApplyEnvelope`, `ChainReorgRollbackEnvelope`, `ChainReorgOrphanedEntry`, and the `ChainWebhookEnvelope` union are now single-sourced in `@secondlayer/shared` (the subgraphs producer uses them) and re-exported from `@secondlayer/sdk`, so webhook consumers can type the `chain.*.apply` / `chain.reorg.rollback` bodies they receive instead of reading code.
- 14657ae: `SecondLayerError` (and `AuthorizationError`) now accept an optional structured `details` payload, surfaced in `toJSON()` so HTTP error handlers can emit machine-readable hints alongside the message.
- 3a57c08: Add `SOURCE_READ_TYPES` (portable column type per read column) and `SOURCE_READ_PKS` (primary key per read table) — both single-sourced from the `Database` interface and drift-tested against `SOURCE_READ_COLUMNS`. These power typed codegen for the public Index domain (`SOURCE_READ_PKS` gives Prisma a model identity; tables with only a synthetic-id PK excluded from the read contract map to `null`).
- af82681: Add `SubscriptionTestResult` type for the subscription test-delivery endpoint.

## 6.24.0

### Minor Changes

- c171351: Add trustless transaction-inclusion proofs.

  `@secondlayer/shared/node/nakamoto` parses Nakamoto block headers and recomputes the block_hash, index_block_hash, and tx_merkle_root the chain commits to; `@secondlayer/shared/node/consensus` verifies a header's signer signatures against the reward cycle's signer set. The SDK adds `verifyTransactionProof` (anchored + consensus levels) and `fetchRewardSet`, letting a consumer confirm a transaction's inclusion in a block — and that ≥70% of signer weight attested to that block — without trusting Secondlayer.

## 6.23.0

### Minor Changes

- 434c947: Promote the Postgres advisory-lock leader-election util to `@secondlayer/shared/leader` (`withLeaderLock`, `createPostgresLeaderBackend`, lock-key constants) so the subscription evaluator, chain-reorg handler, and subgraph catch-up can share one fleet-wide election primitive with the indexer. `createPostgresLeaderBackend(url?)` now accepts an explicit lock-DB URL — required after the source/target split, since control-plane state (subscriptions, subgraphs) lives on the target DB and a lock on the default source DB would guard nothing. Adds distinct `SUBSCRIPTION_EVALUATOR_LOCK_KEY` and `SUBGRAPH_CATCHUP_LOCK_KEY` keys.
- eccd246: Sign the Streams cold-bulk parquet manifest with ed25519, closing the trust gap between the live and bulk availability lanes. The bulk manifest carried only per-file sha256, so a tampered manifest+file pair verified cleanly — the SDK threw a signature error on hash mismatch, overstating the guarantee. The exporter now signs each manifest with the platform Streams key (`STREAMS_SIGNING_PRIVATE_KEY`) over its canonical bytes (the manifest JSON minus the `signature`/`key_id` envelope), and a one-shot backfill script re-signs existing manifests in R2 (latest + history). New `@secondlayer/shared/streams-bulk-manifest` exports `signStreamsBulkManifest` / `verifyStreamsBulkManifestSignature` / `canonicalStreamsBulkManifestPayload`. Signing is a no-op when no key is set, and the `signature`/`key_id` fields are optional, so legacy unsigned manifests still parse — the SDK-side verification ships separately and stays default-off until the backfill has run.
- 61ef1d4: Sign every subscription webhook with a universal ed25519 signature, regardless of body format. Previously only the `standard-webhooks` format carried an HMAC; `raw`, `cloudevents`, `trigger`, `cloudflare`, and `inngest` deliveries carried no Secondlayer proof, so a receiver had no way to verify a payload came from us. Each delivery now also gets `webhook-id` + `X-Secondlayer-Signature` (ed25519 over `${webhook-id}.${body}`) + `X-Secondlayer-Signature-KeyId`, signed with a single platform key (`SECONDLAYER_WEBHOOK_SIGNING_PRIVATE_KEY`, falling back to the existing `STREAMS_SIGNING_PRIVATE_KEY`). Body shapes stay format-specific. Receivers verify with the new `verifySecondlayerSignature(rawBody, headers, publicKeyPem)` SDK helper against the published public key — no per-subscription secret. Signing is a no-op when no key is configured, so it is safe to ship before the key is provisioned. Also publishes `@secondlayer/shared/crypto/ed25519` as an importable subpath.

## 6.22.0

### Minor Changes

- ebbb6b0: Make `migrate.ts` split-aware. `migrationTargets()` now tags each database with a plane role (`source` / `target` / `both`) and `setMigrationRole()` is set before each pass; new helpers `onControlPlane()` / `onChainPlane()` (exported from `@secondlayer/shared/db`) gate DDL inside a migration so control-plane DDL no-ops on the SOURCE (chain) DB — where those tables were dropped post-cutover — and chain DDL no-ops on TARGET. Single-DB / collapsed-split mode resolves to role `both` and is unchanged. Every migration still runs on every DB (kysely integrity preserved); only the DDL is gated.
- 9f4619d: Add `TABLE_TO_DB` (exported from `@secondlayer/shared/db`) — a canonical, type-enforced (`satisfies Record<keyof Database, "source"|"target"|"both">`) registry mapping every table to its plane in the source/target split. It's the single source of truth that `docker/SCHEMA_SPLIT.md` and the cutover script's `CONTROL_TABLES` mirror, guarded by a drift test.

## 6.21.0

### Minor Changes

- b1366b3: Make the LISTEN/NOTIFY listener split-aware. Export `sourceListenerUrl()` / `targetListenerUrl()` from `@secondlayer/shared/queue/listener` and bind the subscriptions emitter (`subscriptions:new_outbox` / `subscriptions:changed`) to the TARGET DB where those channels fire. Previously the emitter passed no connection string and fell back to `DATABASE_URL`, crashing the subgraph-processor under the active source/target split when `DATABASE_URL` was unset. The subgraph-processor's block/reorg/operation listeners now share the same shared helpers (dedup).

## 6.20.0

### Minor Changes

- 8c7c24c: Surface the chain/control DB split state so its dormancy in prod is visible, not silent: add `getDbSplitStatus()` (source/target host+db, no credentials) exposed on the API `/status` and `/public/status` responses; extend `assertDbSplit()` to warn on a dormant single-failure-domain in prod and error when a split var is unset with no `DATABASE_URL` fallback (the silent wrong-DB case); wire `assertDbSplit()` into the worker and subgraph-processor entrypoints

### Patch Changes

- a199aeb: `IndexHttpClient` now retries transport failures (connection refused/reset) and gateway statuses (502/503/504) with bounded exponential backoff. Makes a single api-replica recreate transparent to the streams-index subgraph-processor / l2-decoder, closing the processors-depend-on-api coupling once the API runs N>1 replicas behind Caddy
- b10a67b: Treat an empty-string SOURCE\_/TARGET_DATABASE_URL (passed through docker-compose as "") as unset in the LISTEN/NOTIFY and subgraph-cache paths — `||` instead of `??` — so single-DB mode falls back to DATABASE_URL instead of crashing the subgraph processor

## 6.19.0

### Minor Changes

- 173340a: Support the chain/control-plane database split: migrate every configured database (source + target), and add an assertDbSplit boot guard that warns when SOURCE\_/TARGET_DATABASE_URL collapse to one DB. No behavior change in single-DB mode (DATABASE_URL only)
- e9d4594: Re-source the PoX-4 stacking decoder over the public Index HTTP API (removing its source-DB coupling), serve burn_block_height on /v1/index/transactions, and enable the stacking decoder by default (set POX4_DECODER_ENABLED=false to opt out; POX4_BACKFILL_FROM_HEIGHT bounds the backfill scan)
- cc75ef3: Single-source the firehose DB event-type vocab (STREAMS_DB_EVENT_TYPES + label maps) in @secondlayer/shared; indexer consumes it instead of a local copy
- 6b11c2a: Add DbReadRow driver-accurate read-row type and SOURCE_READ_COLUMNS map, declaring the indexer→API source-table read contract with a CI drift guard

## 6.18.0

### Minor Changes

- 80433eb: Consolidate the decoded event-type vocabulary into a single `@secondlayer/shared` source (`DECODED_EVENT_TYPES`, `STREAMS_EVENT_TYPES`, and the now-exported `CHAIN_TRIGGER_TYPES`), replacing the duplicate literal copies in the SDK, indexer, and MCP tools. The MCP context resource now generates its `whatYouCanDo` capability list from the live tool registry, so it can no longer drift behind the actual tool surface.
- 22725d0: Expose subgraph operation status so agents can poll a reindex/backfill to completion instead of guessing. `reindex`/`backfill`/`stop` already return an `operationId`; now `GET /api/subgraphs/:name/operations/:id` returns that operation's live status (kind, status, processed blocks, a derived 0–1 progress, error, timestamps), and `GET /api/subgraphs/:name/operations` lists recent operations. Surfaced as `sl.subgraphs.getOperation(name, id)` / `sl.subgraphs.operations(name)` (SDK) and the `subgraphs_operation` MCP tool. Backed by the existing `subgraph_operations` table — no migration.

## 6.17.0

### Minor Changes

- bb96d3f: feat: `trigger.*` chain-subscription builders + MCP chain support

  Expose ergonomic chain-trigger builders for direct chain-level subscriptions from the SDK root, and let the MCP `subscriptions_create` tool create chain subscriptions.

  - SDK now exports `trigger` (`import { trigger } from "@secondlayer/sdk"`) with one builder per event type (`trigger.contractCall`, `trigger.ftTransfer`, …), plus the `ChainTrigger` / `SubscriptionKind` types. Use as `subscriptions.create({ triggers: [trigger.contractCall({ ... })] })`. Raw `triggers` objects still work. (Renamed from the previously-unreachable `on` export to avoid colliding with `@secondlayer/stacks`'s subgraph-source `on`.)
  - MCP `subscriptions_create` accepts a `triggers` array (chain subscription) as an alternative to `subgraphName`/`tableName` (subgraph subscription).

## 6.16.0

### Minor Changes

- 56bc457: feat: direct chain-level subscriptions (webhooks on chain events, no subgraph)

  Subscriptions are now polymorphic: a `subgraph` subscription fires on a deployed subgraph's table rows (unchanged), or a new `chain` subscription fires on raw chain events directly — a webhook on a contract / event-type / function-call, or any SIP-010/SIP-009/custom trait — with no subgraph to deploy.

  - SDK: `subscriptions.create({ triggers: [...] })` plus `on.*` trigger builders (`on.contractCall`, `on.ftTransfer`, …). New `ChainTrigger` / `SubscriptionKind` types; `SubscriptionDetail` gains `kind` + `triggers`.
  - Built on the public Index/Streams clock (reuses the subgraph re-point's `PublicApiBlockSource` + matcher); forward-looking (starts at tip, never backfills).
  - Reorg-safe apply/rollback delivery envelope (`chain.{type}.apply` / `chain.reorg.rollback`); per-subscription HMAC signing and all delivery formats reused unchanged.
  - Trait-scoped triggers require the contract registry (`CONTRACT_REGISTRY_ENABLED=true`).

## 6.15.0

### Minor Changes

- 7fc3cf9: Add an internal Index read credential (`@secondlayer/shared/index-internal-auth`), seeded into the Index token store as an unmetered enterprise tenant (no `account_id`). Lets first-party consumers — the subgraph processor — read `/v1/index` over HTTP without self-metering. Resolves from `INDEX_INTERNAL_API_KEY`.
- 0b87582: Add `@secondlayer/shared/index-http` — a minimal cursor-paginated transport for the public Index (`/v1/index`) + Streams clock (`/v1/streams`) APIs, plus the Index wire-row types. Lives in `shared` (a leaf both the SDK and the subgraph runtime depend on) so the wire format has a single home and no package cycle.

## 6.14.1

### Patch Changes

- 9e3223b: Fix O(n²) keyset pagination on `/v1/index/events` for bare event-type sources. Adds a `(event_type, block_height, event_index)` partial composite index (migration 0087) and rewrites the cursor predicate to the sargable row-values tuple form `(block_height, event_index) > (X, Y)`. Without both, the non-sargable `OR` keyset made the planner bitmap-scan the entire event-type partition on every page (e.g. ~4.2M `print` rows, ~6.8s/page); it is now an index-only range scan (~0.37ms/page).

## 6.14.0

### Minor Changes

- 4b96a8a: Add mempool (pending transactions) to the Index API.

  The indexer now persists unconfirmed transactions from the Stacks node's `/new_mempool_tx` observer callback (deriving the txid from raw_tx), evicts them on confirmation (block ingest) or drop (`/drop_mempool_tx`), and sweeps stuck rows. The Index API serves them at `GET /v1/index/mempool` (filter by `sender`/`type`, cursor-paginated) and `GET /v1/index/mempool/:tx_id` — full pending-transaction documents (fee/nonce/post-conditions decoded from raw_tx), minus the block-anchored fields, plus `received_at`. Mempool reads are never cacheable (volatile). New SDK client: `index.mempool` (`list`/`walk`/`get`).

## 6.13.0

### Minor Changes

- 982f2bb: Add a wrong/empty Postgres volume guard. `checkChainDataIntegrity` flags the case where the chain tip is high but the deep history it implies is missing — the signature of a container recreated against a fresh/empty data dir. The indexer logs a loud `DB INTEGRITY ALERT` on startup (fail-closed with `REQUIRE_INTEGRITY=true`), and `/public/status` now reports `chainIntegrity` and degrades the top-level status on failure (without marking a core service down). Closes the blind spot where the DB read "healthy" on freshness while serving an empty volume.

### Patch Changes

- 3b56393: Fix `ArchiveReplayClient.replayGaps` crashing on large backfills. It computed the max target height with `Math.max(...gapHeights)`, which spreads the entire gap set as call arguments — a full-history backfill (millions of heights) hit the call-stack limit and threw `RangeError` instantly. Now computes the max by iteration, and samples unmatched heights without spreading the whole set.

## 6.12.0

### Minor Changes

- a930331: Add opt-in payload validation with a dead-letter log on ingest. When `STREAMS_PAYLOAD_VALIDATION=true` (default off), each event's decoded payload is checked against the minimal shape its type requires; malformed payloads are recorded in a new `dead_letter_events` table (migration 0085) with a reason. The event itself is still persisted — chain data is never dropped — so this is a diagnostic log, not a gate. Default-off keeps the ingest hot path lean.

## 6.11.0

### Minor Changes

- 0fab6c1: Preserve reorged rows instead of destroying them. On a reorg that reuses a height with a new block hash, the indexer now copies the orphaned transactions/events into new `transactions_archive` / `events_archive` tables (migration 0084) before replacing the height, tagged with the displaced block hash. The main tables stay canonical-only so all readers are unaffected, while the raw log is preserved and queryable — honoring the immutable-log guarantee. A redelivery of the same block is not a reorg and is not archived.
- bfa74db: Centralize the Streams cursor codec in `@secondlayer/shared` (`encodeStreamsCursor`, `decodeStreamsCursor`, `EMPTY_RANGE_EVENT_INDEX_SENTINEL`). The API and indexer now delegate to one implementation instead of three near-identical copies, so encode/decode and the empty-range sentinel can't drift between products.
- b03c049: Add an ed25519 signing module (`@secondlayer/shared` `ed25519`): `sign`/`verify`, PEM key loaders, keypair generation, public-key derivation, and a stable key id. Asymmetric so consumers verify with a published public key, no shared secret. Backs Streams response proofs.
- c8e7c41: Add burn-block-anchored finality helpers. `@secondlayer/shared` exposes `DEFAULT_BTC_CONFIRMATIONS` + `finalizedBurnHeight()`, and the indexer adds `getFinalizedStacksHeight()` to map the burn-confirmation boundary to the highest finalized Stacks height. Post-Nakamoto finality is anchored to Bitcoin confirmations rather than a fixed Stacks-block lag.

## 6.10.0

### Minor Changes

- 96fd583: Add the burnchain rewards dataset: Bitcoin PoX reward payouts and reward-set membership, indexed from the stacks-node `/new_burn_block` event. Served at `/v1/datasets/burnchain/rewards` (filter by `recipient`) and `/v1/datasets/burnchain/reward-slots` (filter by `holder`), cursor-paginated by burn block height. New SDK clients `datasets.burnchainRewards` and `datasets.burnchainRewardSlots` (list/walk), and `sl datasets query burnchain-rewards`. Go-forward only.

## 6.9.0

### Minor Changes

- 0c3ba82: Add bring-your-own-database support to subgraphs. Deploy with `sl subgraphs deploy <file> --database-url <postgres-url>` to write a subgraph's schema, handler rows, and serving reads to your own Postgres while the managed pipeline still ingests, decodes, matches, and runs your handler. The connection string is stored encrypted at rest and never returned. Handler writes must be idempotent (insert/upsert); reindex is unavailable on BYO subgraphs (re-deploy to rebuild), and deleting a BYO subgraph never drops the schema in your database.
- 0c3ba82: Add ORM codegen and contract trait discovery.

  `sl subgraphs generate <file> --target prisma|drizzle` emits a typed ORM schema for a subgraph's tables — point it at your BYO database for a fully-typed Prisma/Drizzle client with relations (`@relation` / `relations()`), inferred row types, and FK constraints that mirror the deployed DDL. Kysely is supported via `kysely-codegen` against your database.

  Contract trait discovery adds a contract registry that statically classifies deployed contracts against SIP-009/010/013 (by ABI shape inference and declared `impl-trait`s) and exposes `GET /v1/contracts?trait=sip-010&conformance=declared|inferred|any` to find every conforming contract.

### Patch Changes

- Updated dependencies:
  - @secondlayer/stacks@2.3.0

## 6.8.1

## 6.8.0

### Minor Changes

- 81fc2d8: Index now decodes and serves Clarity `print` events. `GET /v1/index/events?event_type=print` returns each print's `topic`, the Clarity `value` decoded to JSON (uints as strings, buffers as `0x…` hex, tuples as objects), and the canonical `raw_value` hex — filterable by `contract_id`.

  SDK adds `decodePrint` / `isPrint` and the `DecodedPrint` types (depends on `@secondlayer/stacks` for Clarity decoding). A nullable `payload` JSONB column is added to `decoded_events` to hold decoded values that don't fit the flat transfer columns. The indexer runs a `print` decoder; the API registry and OpenAPI expose it.

## 6.7.0

### Minor Changes

- 74cf4a4: Remove account/billing modules from the public surface — db/queries (accounts, usage, account-spend-caps, projects) and schemas/accounts, relocated to an internal package. The schemas barrel no longer re-exports account schemas.

## 6.6.0

### Minor Changes

- d7b1ae2: Remove pricing and account-usage from the public surface (relocated to an internal package) and re-export the Database type from the db entry.

## 6.5.0

### Minor Changes

- 903a278: Remove unused internal exports from the public surface (tenant/provisioning queries, db/jsonb, schemas/filters, env, types, constants, crypto/hmac) and drop the dead provisioning-audit and tenant-compute-addons query modules.

## 6.4.5

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/stacks@2.2.1

## 6.4.4

### Patch Changes

- ba36d64: Replace the waitlist/early-access gate with open signup. Any email can request a magic link and an account is created on verify. Removes the waitlist table, admin approval routes, and confirmation/approval emails.

## 6.4.3

## 6.4.2

### Patch Changes

- 69ef11a: subgraph deploy: detect handler-only changes, add ContractCallEvent type, remove version override flag

## 6.4.1

### Patch Changes

- 9f28cd2: Subscription delivery integrity fixes:

  - New migration `0077` loosens `subscription_deliveries.outbox_id` FK from `ON DELETE CASCADE` to `ON DELETE SET NULL`. Outbox cleanup races no longer 23503 the delivery insert, which previously snowballed circuit_failures and auto-paused subscriptions.
  - `sl subscriptions delete <name>` is now idempotent — a second delete prints "already deleted" instead of `500 Server error`.
  - `sl subscriptions get` now shows the backoff curve (30s → 2m → 10m → 1h → 6h → 24h → 72h) alongside Max Retries / Timeout / Concurrency.

## 6.4.0

### Minor Changes

- f3ca84e: Drop `"dedicated"` from the `InstanceMode` union and remove `isDedicatedMode()`. The shared-rip pivot has been live for two days; nothing references the dedicated branch in source. Delete unused `db/queries/tenants.ts`. Add migration 0076 marking the `tenants` table deprecated (data preserved for one observation window; a follow-up migration will DROP).

### Patch Changes

- 31d029b: Add migration 0075 — restores `subgraphs` + `subgraph_operations` on platform DBs that lost them during the shared→dedicated cutover. Idempotent; no-ops on OSS, fresh dev, and dedicated tenant DBs that still have the tables. Fixes the post-2026-05-14 shared-rip regression where `subgraph-processor` crash-loops on `relation "subgraphs" does not exist`.

## 6.3.5

### Patch Changes

- 807b3e7: Add `service_heartbeats` table (migration 0074) — long-running services (subgraph-processor, decoders) upsert a row every 30s so the platform can surface their liveness without docker introspection.

## 6.3.4

### Patch Changes

- 36d8e2b: Add `pgSchemaNameFor(accountId, name)` helper for account-scoped subgraph schema names.

## 6.3.3

### Patch Changes

- e1b68e9: fix subgraph delete 500-ing mid-reindex. Previously the route set `cancel_requested: true` and immediately ran `DROP SCHEMA ... CASCADE`, which blocked behind the live reindex transaction until the API socket timed out → generic 500. Adds `waitForSubgraphOperationsClear` (polls until active ops drain or 30 s timeout) and calls it after requesting cancel. The processor observes `cancel_requested` at batch boundaries (typically <5 s) and releases its row + advisory locks; DROP SCHEMA then proceeds cleanly. If the timeout elapses, the route logs a warning and proceeds anyway — preserves current behavior for the pathological case.

## 6.3.2

### Patch Changes

- 5cb9862: rebalance per-tenant container CPU + RAM split from `PG 50% / proc 30% / api 20%` → `PG 25% / proc 55% / api 20%`. Backfill throughput regressed massively in the move from shared infra to per-tenant containers because the proc only got 30% of plan CPU (0.6 CPU on Launch) while PG idled at <1% observed utilization. Live-tested on a Launch tenant: bumping proc from 0.6 CPU → 1.5 CPU took backfill from ~5 blocks/min to ~108 blocks/min (~21× speedup). New tenants get the new split automatically. Existing tenants need `docker update --cpus` or re-provision.

## 6.3.1

### Patch Changes

- 9a4c8d3: perf(events): expression index on `data->>'contract_identifier'`

  Print-event scans filtered by contract used to fall back to a sequential scan of the events table (53M+ rows on mainnet) — query took 2-3s at limit=100, 5-20s at limit=500, surfacing as `socket connection was closed unexpectedly` errors in the L2 BNS decoder. New partial expression index `events_contract_event_contract_id_idx` brings those queries to ~1ms via Index Scan.

  - `@secondlayer/shared@*`: ships migration `0073_events_contract_id_idx.ts` (`CREATE INDEX IF NOT EXISTS …`). The index was already applied to prod via `CREATE INDEX CONCURRENTLY` on 2026-05-09; the migration is a no-op there but seeds dev/staging.
  - `@secondlayer/api@*`: reverts the `Bun.serve idleTimeout: 60` workaround introduced 2026-05-09 — back to default. Indexed query no longer needs the extended timeout.

- Updated dependencies:
  - @secondlayer/stacks@2.2.0

## 6.3.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/stacks@2.1.0

## 6.2.0

## 6.1.0

## 6.0.0

## 5.2.1

## 5.2.0

## 5.1.0

## 5.0.1

## 5.0.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/stacks@2.0.1

## 4.4.0

### Minor Changes

- f8645e8: Add generated subgraph API specs for OpenAPI, compact agent schemas, and Markdown docs across shared, SDK, CLI, and MCP surfaces.

## 4.3.3

### Patch Changes

- 1a3a80d: Harden tenant runtime environment injection, subgraph operation cleanup, subscription scoping, and destructive CLI error handling.

## 4.3.2

### Patch Changes

- [`2bb1f85`](https://github.com/ryanwaits/secondlayer/commit/2bb1f85fecd9774fbd34b17ff28e876094279208) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Clarify subgraph reindex status output with reindex-aware progress fields and CLI labels.

## 4.3.1

### Patch Changes

- Skip subgraph operation migration on control-plane databases without tenant subgraph tables.

## 4.3.0

### Minor Changes

- Move subgraph reindex and backfill lifecycle tracking into durable tenant operation records.

## 4.2.0

### Minor Changes

- Add CLI bearer-token subscription auth, deploy-time subgraph startBlock overrides, and MCP deploy startBlock support.

## 4.1.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@2.0.0

## 4.1.0

### Minor Changes

- Add the agent-native subscription golden path: shared subscription schemas, schema-aware API and CLI validation, first-class `sl subscriptions` lifecycle commands, MCP lifecycle parity, and updated subscription docs.

## 4.0.2

### Patch Changes

- [`de7f867`](https://github.com/ryanwaits/secondlayer/commit/de7f867fa5681df67f014c01a63df3428d122459) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Diagnostic: Kysely `log` hook logs failing SQL + params whenever postgres rejects with code 42P10 (ON CONFLICT target doesn't match a unique constraint). Temporary — will be reverted in a follow-up patch once the culprit query is identified in prod logs.

## 4.0.1

### Patch Changes

- Migration 0058 `down` now throws instead of silently re-adding the `ai_cap_cents` column without data. Matches the `0056` one-way-drop pattern.

## 4.0.0

### Major Changes

- Drop AI eval tracking, caps, and token pricing. Removes `ai_cap_cents` from `AccountSpendCapsTable`, deletes `AiUsage` / `getAiUsage`, `MODEL_PRICING` / `computeUsdCost` / `TokenUsage` / `ModelPricing`, and per-tier AI caps (`getAiCapForPlan`). Also drops the `@deprecated hashApiKey` alias. Migration 0058 drops the `ai_cap_cents` column.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@1.0.1

## 3.0.0

### Major Changes

- [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Drop workflow + sentry tables, query helpers, and schemas. Migration 0056 demolishes residual tables (`workflow_runs`, `workflow_steps`, `workflow_queue`, `workflow_ai_usage_daily`, `sentries`, `sentry_alerts`, `tx_confirmed_notify`).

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

- [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing foundation (Sprint A) — switch from 14-day trial to activity-based auto-pause, org-level billing prep.

  - Migration 0046 drops `tenants.trial_ends_at` + index, adds `tenants.last_active_at timestamptz NOT NULL DEFAULT now()` with index `(plan, last_active_at) WHERE status = 'active'`
  - Migration 0047 adds nullable `tenant_id` to `usage_daily` (+ best-effort backfill for single-tenant accounts), widens the unique key to `(account_id, tenant_id, date)` so Sprint-C Stripe metering can bill per-tenant
  - `TrialExpiredError` + `TRIAL_EXPIRED` code dropped (dead after trial removal)
  - New `bumpTenantActivity(slug)` + `listIdleHobbyTenants(idleSince)` query helpers
  - CLI drops trial-days-left from `sl instance info` and `sl whoami`, drops `TRIAL_EXPIRED` handlers

- [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing Sprint C.1 — decouple compute from plan for add-ons.

  - Migration 0048 adds `tenant_compute_addons` table. Each row = one add-on bundle (memory/cpu/storage deltas with optional effective window + Stripe subscription_item_id). Effective compute = plan base + SUM(active deltas).
  - New `@secondlayer/shared/db/queries/tenant-compute-addons` module: `listActiveAddonsForTenant`, `computeEffectiveCompute(tenantId, base)`.
  - `@secondlayer/provisioner` breaking changes:
    - `resizeTenant(slug, planId)` → `resizeTenant(slug, { plan, totalCpus, totalMemoryMb, storageLimitMb })`. Plan stays as a label; sizing is explicit.
    - `getTenantStatus(slug, plan)` → `getTenantStatus(slug, plan, storageLimitMb)`. Caller passes the effective storage limit from the tenants row.
    - `rotateTenantKeys` preserves existing container sizing by reading from `docker inspect` instead of recomputing from the plan — so it stays correct for tenants with add-ons.
    - `POST /tenants/:slug/resize` body shape: `{ plan, totalCpus, totalMemoryMb, storageLimitMb }`.
    - `GET /tenants/:slug` now reads `storageLimitMb` query param.
  - New exported `allocForTotals(totalMemoryMb, totalCpus)` from `packages/provisioner/src/plans.ts` — auto-biases to PG-heavy split below 1 GB, default split above.
  - Platform API `POST /api/tenants/me/resize` now composes plan base + active add-ons via `computeEffectiveCompute` before calling the provisioner. `tenants.cpus/memory_mb/storage_limit_mb` cache the effective values for dashboard + billing.
  - Add-on CRUD + Stripe wiring land in Sprint C.2/C.3; this sprint is data-model + plumbing only.

- [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Soft spend caps with 80% threshold alerts — the core anti-surprise-bill differentiator.

  - Migration 0050 adds `account_spend_caps` table (one row per account): monthly + per-line (compute/storage/ai) caps in cents, configurable `alert_threshold_pct` (default 80), `frozen_at`, `alert_sent_at`.
  - New `@secondlayer/shared/db/queries/account-spend-caps` module: `getCaps`, `upsertCaps`, `freezeAccount`, `clearFreeze`, `listFrozenAccountIds`.
  - Worker cron `spend-cap-alert.ts` runs daily: fetches each paid account's upcoming invoice, sends a Resend email at threshold, sets `frozen_at` at 100%. Alert email debounced per billing cycle via `alert_sent_at` comparison to `period_start`.
  - Compute + storage metering crons now read `listFrozenAccountIds` at the top of each tick and skip frozen accounts entirely. Capped accounts keep running but stop accruing billable usage until the next cycle.
  - Stripe `invoice.paid` webhook clears `frozen_at` + `alert_sent_at` on the paying account, unfreezing metering for the new cycle.
  - Session-authed dashboard endpoints `GET /api/billing/caps` + `PATCH /api/billing/caps`. Raising a monthly cap mid-cycle auto-clears an active freeze (user explicitly said "yes, bill more").

- [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Lay Stripe billing foundation on the platform control plane.

  - Migration 0049 adds nullable `accounts.stripe_customer_id` with a partial unique index (ignores NULLs so Hobby users stay out of Stripe entirely — customer records materialize on first upgrade).
  - New `setStripeCustomerId(accountId, id)` query helper + `stripe_customer_id` on the `Account` type.
  - Platform API gains a lazy Stripe SDK singleton (`packages/api/src/lib/stripe.ts`), webhook endpoint (`POST /api/webhooks/stripe`) with raw-body signature verification + audit trail, and session-authed billing routes (`POST /api/billing/upgrade`, `GET /api/billing/portal`) that lazy-create the Stripe customer on first upgrade and return Checkout/Portal URLs.
  - Idempotent setup script (`bun run stripe:setup` in `@secondlayer/api`) upserts one "Secondlayer" product, a Pro monthly price (`$25/mo`, lookup_key `secondlayer_pro_monthly`), and billing meters + metered prices for compute hours, storage GB-months, and AI eval overages. Enterprise remains custom-quoted per deal.
  - Docker `.env.example` documents the new env surface: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_METER_*`, `STRIPE_PRICE_*_OVERAGE`.

- [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Subscriptions CRUD surface — new `sl.subscriptions.*` client plus the DB schema + query helpers that back it.

  - SDK: `sl.subscriptions.create/list/get/update/delete/rotateSecret/pause/resume` with `CreateSubscriptionResponse` returning a one-time `signingSecret`.
  - Shared: Migration `0057_subscriptions` creates `subscriptions` + `subscription_outbox` + `subscription_deliveries` with the `subscriptions:new_outbox` notify trigger. Kysely types for all three tables. New `standard-webhooks` signing helper (matches Svix reference vectors). Subscription queries with encrypted signing secrets (reuses `crypto/secrets`).
  - OSS bootstrap: `SECONDLAYER_SECRETS_KEY` autogenerates to `.env.local` on first use when `INSTANCE_MODE=oss`.

  No delivery yet — the emitter worker + outbox draining lands Sprint 3. Platform-mode mirror table deferred to a follow-up.

### Patch Changes

- [`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Drop the marketplace-era columns from `subgraphs` (`is_public`, `tags`, `description`, `forked_from_id`) via migration `0045`. The columns were added by `0022_marketplace` and have been unused since the marketplace feature was removed in 2.1.0. Types updated accordingly.

- [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Subscription emitter lands — the end-to-end delivery loop.

  - `SubgraphContext.flush()` now returns a `FlushManifest` describing every write. Existing callers ignoring the return value keep working.
  - `emitSubscriptionOutbox()` runs inside the block-processor transaction: matches each write against active subscriptions, inserts outbox rows (bulk `INSERT ... ON CONFLICT DO NOTHING` on `(subscription_id, dedup_key)` for idempotent replays). Bypassed when `SECONDLAYER_EMIT_OUTBOX=false`.
  - `startEmitter()` boots alongside `startSubgraphProcessor`. `LISTEN subscriptions:new_outbox` + `LISTEN subscriptions:changed`, `FOR UPDATE SKIP LOCKED LIMIT 50` batch claim, per-sub in-memory concurrency semaphore (default 4), HTTP dispatch via Standard Webhooks format with AbortSignal timeout, `subscription_deliveries` attempt log truncated to 8KB. Circuit breaker trips at 20 consecutive failures → sub `paused`. Backoff 30s → 2m → 10m → 1h → 6h → 24h → 72h. Retention sweep hourly.
  - Dashboard subscription detail page polls the last 100 deliveries every 5s.
  - Emitter requires session-mode PG connection — pgbouncer transaction mode breaks the persistent LISTEN. Document in migration guide.

- Updated dependencies [[`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`8f2d720`](https://github.com/ryanwaits/secondlayer/commit/8f2d72038c28aca7bd91efb4b0c93f72bac469d3)]:
  - @secondlayer/stacks@1.0.0

## 3.0.0-beta.2

### Patch Changes

- Subscription emitter lands — the end-to-end delivery loop.

  - `SubgraphContext.flush()` now returns a `FlushManifest` describing every write. Existing callers ignoring the return value keep working.
  - `emitSubscriptionOutbox()` runs inside the block-processor transaction: matches each write against active subscriptions, inserts outbox rows (bulk `INSERT ... ON CONFLICT DO NOTHING` on `(subscription_id, dedup_key)` for idempotent replays). Bypassed when `SECONDLAYER_EMIT_OUTBOX=false`.
  - `startEmitter()` boots alongside `startSubgraphProcessor`. `LISTEN subscriptions:new_outbox` + `LISTEN subscriptions:changed`, `FOR UPDATE SKIP LOCKED LIMIT 50` batch claim, per-sub in-memory concurrency semaphore (default 4), HTTP dispatch via Standard Webhooks format with AbortSignal timeout, `subscription_deliveries` attempt log truncated to 8KB. Circuit breaker trips at 20 consecutive failures → sub `paused`. Backoff 30s → 2m → 10m → 1h → 6h → 24h → 72h. Retention sweep hourly.
  - Dashboard subscription detail page polls the last 100 deliveries every 5s.
  - Emitter requires session-mode PG connection — pgbouncer transaction mode breaks the persistent LISTEN. Document in migration guide.

## 3.0.0-beta.1

### Minor Changes

- Subscriptions CRUD surface — new `sl.subscriptions.*` client plus the DB schema + query helpers that back it.

  - SDK: `sl.subscriptions.create/list/get/update/delete/rotateSecret/pause/resume` with `CreateSubscriptionResponse` returning a one-time `signingSecret`.
  - Shared: Migration `0057_subscriptions` creates `subscriptions` + `subscription_outbox` + `subscription_deliveries` with the `subscriptions:new_outbox` notify trigger. Kysely types for all three tables. New `standard-webhooks` signing helper (matches Svix reference vectors). Subscription queries with encrypted signing secrets (reuses `crypto/secrets`).
  - OSS bootstrap: `SECONDLAYER_SECRETS_KEY` autogenerates to `.env.local` on first use when `INSTANCE_MODE=oss`.

  No delivery yet — the emitter worker + outbox draining lands Sprint 3. Platform-mode mirror table deferred to a follow-up.

## 3.0.0-alpha.0

### Major Changes

- Drop workflow + sentry tables, query helpers, and schemas. Migration 0056 demolishes residual tables (`workflow_runs`, `workflow_steps`, `workflow_queue`, `workflow_ai_usage_daily`, `sentries`, `sentry_alerts`, `tx_confirmed_notify`).

### Minor Changes

- [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing foundation (Sprint A) — switch from 14-day trial to activity-based auto-pause, org-level billing prep.

  - Migration 0046 drops `tenants.trial_ends_at` + index, adds `tenants.last_active_at timestamptz NOT NULL DEFAULT now()` with index `(plan, last_active_at) WHERE status = 'active'`
  - Migration 0047 adds nullable `tenant_id` to `usage_daily` (+ best-effort backfill for single-tenant accounts), widens the unique key to `(account_id, tenant_id, date)` so Sprint-C Stripe metering can bill per-tenant
  - `TrialExpiredError` + `TRIAL_EXPIRED` code dropped (dead after trial removal)
  - New `bumpTenantActivity(slug)` + `listIdleHobbyTenants(idleSince)` query helpers
  - CLI drops trial-days-left from `sl instance info` and `sl whoami`, drops `TRIAL_EXPIRED` handlers

- [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing Sprint C.1 — decouple compute from plan for add-ons.

  - Migration 0048 adds `tenant_compute_addons` table. Each row = one add-on bundle (memory/cpu/storage deltas with optional effective window + Stripe subscription_item_id). Effective compute = plan base + SUM(active deltas).
  - New `@secondlayer/shared/db/queries/tenant-compute-addons` module: `listActiveAddonsForTenant`, `computeEffectiveCompute(tenantId, base)`.
  - `@secondlayer/provisioner` breaking changes:
    - `resizeTenant(slug, planId)` → `resizeTenant(slug, { plan, totalCpus, totalMemoryMb, storageLimitMb })`. Plan stays as a label; sizing is explicit.
    - `getTenantStatus(slug, plan)` → `getTenantStatus(slug, plan, storageLimitMb)`. Caller passes the effective storage limit from the tenants row.
    - `rotateTenantKeys` preserves existing container sizing by reading from `docker inspect` instead of recomputing from the plan — so it stays correct for tenants with add-ons.
    - `POST /tenants/:slug/resize` body shape: `{ plan, totalCpus, totalMemoryMb, storageLimitMb }`.
    - `GET /tenants/:slug` now reads `storageLimitMb` query param.
  - New exported `allocForTotals(totalMemoryMb, totalCpus)` from `packages/provisioner/src/plans.ts` — auto-biases to PG-heavy split below 1 GB, default split above.
  - Platform API `POST /api/tenants/me/resize` now composes plan base + active add-ons via `computeEffectiveCompute` before calling the provisioner. `tenants.cpus/memory_mb/storage_limit_mb` cache the effective values for dashboard + billing.
  - Add-on CRUD + Stripe wiring land in Sprint C.2/C.3; this sprint is data-model + plumbing only.

- [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Soft spend caps with 80% threshold alerts — the core anti-surprise-bill differentiator.

  - Migration 0050 adds `account_spend_caps` table (one row per account): monthly + per-line (compute/storage/ai) caps in cents, configurable `alert_threshold_pct` (default 80), `frozen_at`, `alert_sent_at`.
  - New `@secondlayer/shared/db/queries/account-spend-caps` module: `getCaps`, `upsertCaps`, `freezeAccount`, `clearFreeze`, `listFrozenAccountIds`.
  - Worker cron `spend-cap-alert.ts` runs daily: fetches each paid account's upcoming invoice, sends a Resend email at threshold, sets `frozen_at` at 100%. Alert email debounced per billing cycle via `alert_sent_at` comparison to `period_start`.
  - Compute + storage metering crons now read `listFrozenAccountIds` at the top of each tick and skip frozen accounts entirely. Capped accounts keep running but stop accruing billable usage until the next cycle.
  - Stripe `invoice.paid` webhook clears `frozen_at` + `alert_sent_at` on the paying account, unfreezing metering for the new cycle.
  - Session-authed dashboard endpoints `GET /api/billing/caps` + `PATCH /api/billing/caps`. Raising a monthly cap mid-cycle auto-clears an active freeze (user explicitly said "yes, bill more").

- [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Lay Stripe billing foundation on the platform control plane.

  - Migration 0049 adds nullable `accounts.stripe_customer_id` with a partial unique index (ignores NULLs so Hobby users stay out of Stripe entirely — customer records materialize on first upgrade).
  - New `setStripeCustomerId(accountId, id)` query helper + `stripe_customer_id` on the `Account` type.
  - Platform API gains a lazy Stripe SDK singleton (`packages/api/src/lib/stripe.ts`), webhook endpoint (`POST /api/webhooks/stripe`) with raw-body signature verification + audit trail, and session-authed billing routes (`POST /api/billing/upgrade`, `GET /api/billing/portal`) that lazy-create the Stripe customer on first upgrade and return Checkout/Portal URLs.
  - Idempotent setup script (`bun run stripe:setup` in `@secondlayer/api`) upserts one "Secondlayer" product, a Pro monthly price (`$25/mo`, lookup_key `secondlayer_pro_monthly`), and billing meters + metered prices for compute hours, storage GB-months, and AI eval overages. Enterprise remains custom-quoted per deal.
  - Docker `.env.example` documents the new env surface: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PRO`, `STRIPE_METER_*`, `STRIPE_PRICE_*_OVERAGE`.

### Patch Changes

- [`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Drop the marketplace-era columns from `subgraphs` (`is_public`, `tags`, `description`, `forked_from_id`) via migration `0045`. The columns were added by `0022_marketplace` and have been unused since the marketplace feature was removed in 2.1.0. Types updated accordingly.

- Updated dependencies []:
  - @secondlayer/stacks@1.0.0-alpha.0

## 2.1.0

### Minor Changes

- [`2024259`](https://github.com/ryanwaits/secondlayer/commit/2024259c0a474dcede50fa8d6fb4018877632435) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Production hardening for dedicated hosting.

  - Per-tenant `pg_dump` backups on an hourly + daily retention ladder; systemd units + Storage Box upload.
  - Agent monitors tenant-pg backup freshness, tenant container health (unhealthy + sustained memory pressure).
  - SSH bastion container gives tenants a direct `DATABASE_URL` via `ssh -L`. New endpoints: `GET /api/tenants/me/db-access`, `POST/DELETE /api/tenants/me/db-access/key`. New CLI: `sl instance db`, `sl instance db add-key <path>`, `sl instance db revoke-key`.
  - `tenant_usage_monthly` table records peak/avg/last storage per month for future billing.
  - `provisioning_audit_log` table captures provision/resize/suspend/resume/rotate/teardown/bastion events.
  - Marketplace removed across the monorepo (SDK, shared schemas + queries, API routes, CLI command, dashboard pages + routes). DB migration for the `0022_marketplace` columns intentionally not reverted — profile columns on accounts are kept for general use; `is_public/tags/description/forked_from_id` stay on `subgraphs` as history and can be dropped in a later migration.

## 2.0.0

### Major Changes

- [`26c090c`](https://github.com/ryanwaits/secondlayer/commit/26c090ce6290ddc5cf42ea8b72e87e80c1a3e786) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Cutover to dedicated-only. Shared-tenancy subgraph code + infra removed now that every customer runs on per-tenant `sl-{role}-<slug>` containers.

  - **Breaking (shared)**: migration `0041` drops `subgraphs.api_key_id`. Schema-level uniqueness restored to `UNIQUE (name)` (previously scoped via `(api_key_id, name)` partial indexes). Tenant DBs already had `NULL api_key_id` — safe.
  - **Breaking (api)**: `/api/subgraphs` + `/api/node` stop mounting in `INSTANCE_MODE=platform`. Platform API is a pure control plane: accounts, projects, sessions, tenants, auth, marketplace, admin. Subgraph queries must hit the tenant URL (`https://{slug}.{BASE_DOMAIN}/api/subgraphs`).
  - **Breaking (api)**: `assertSubgraphOwnership` now a thin DB read — every remaining caller already proved tenant-membership via JWT/static-key middleware.
  - `pgSchemaName(name, accountPrefix?)` → `pgSchemaName(name)`. Tenant DBs are self-contained — no prefix disambiguation.
  - Admin stats endpoint returns tenant counts (`totalTenants`, `activeTenants`, `suspendedTenants`) in place of the old subgraph counts.
  - Worker `measureStorage` cron skips in platform mode (per-tenant measurement is the provisioner's job).
  - Infra: `subgraph-processor` service + hetzner volume override removed from compose; `deploy.sh` includes `--profile platform` so provisioner picks up compose changes without manual recreate.

### Minor Changes

- [`ebea60d`](https://github.com/ryanwaits/secondlayer/commit/ebea60da47f6fd12d1052166aa929951f5a0cb2b) Thanks [@ryanwaits](https://github.com/ryanwaits)! - CLI DX rework, Sprint 1 (backend foundation):

  - Migration `0042_tenant_project_id` — adds `tenants.project_id uuid REFERENCES projects(id) ON DELETE SET NULL` + index. Supports `1 project : 1 tenant` today, `1 project : N tenants` later.
  - `TenantsTable.project_id` added to types. `insertTenant` accepts optional `projectId`.
  - No migration of existing tenant rows — `project_id = NULL` is legal (legacy tenants provisioned via `POST /api/tenants`). New provisions via `POST /api/projects/:slug/instance` populate it.

- [`7567649`](https://github.com/ryanwaits/secondlayer/commit/756764942865fbcc6d98608861abfbda2e175a86) Thanks [@ryanwaits](https://github.com/ryanwaits)! - CLI v2 — session-based auth, tenant auto-resolve, full instance lifecycle.

  **Breaking changes (`@secondlayer/cli`)**:

  - `sl auth login/logout/status` replaced by top-level `sl login` / `sl logout`. `sl auth` command group removed entirely.
  - `sl auth keys list/create/revoke/rotate` removed. Session tokens are the only CLI credential; machine access uses `SL_SERVICE_KEY`.
  - `sl instance connect <url> --key` removed. Tenant URL + service key are auto-resolved per command from the session.
  - `sl sync` removed (superseded by `sl local`).
  - `~/.secondlayer/config.json` no longer holds `apiUrl` / `apiKey`. Sessions at `~/.secondlayer/session.json`.
  - `SECONDLAYER_API_KEY` env var no longer read.

  **New (`@secondlayer/cli`)**:

  - `sl login` — magic-link email with 6-digit code. Session cached 90d with server-side sliding-window renewal.
  - `sl logout` — revokes session server-side + clears local file.
  - `sl whoami` — shows email, plan, active project, instance URL + trial days.
  - `sl project create <name> | list | use <slug> | current` — project management, per-directory binding at `./.secondlayer/project`.
  - `sl instance create --plan <…> | info | resize | suspend | resume | delete | keys rotate` — full tenant lifecycle.
  - Resolver auto-mints 5-min ephemeral service JWTs per command. No long-lived service key on disk.
  - `SL_SERVICE_KEY` + `SL_API_URL` env-var bypass for CI/OSS. `sl instance *` refuses in OSS mode with a clear error.

  **`@secondlayer/shared`**:

  - New error codes + classes: `KeyRotatedError` (401), `TrialExpiredError` (402), `TenantSuspendedError` (423). `NO_TENANT_FOR_PROJECT` (404) and `INSTANCE_EXISTS` (409) added to `CODE_TO_STATUS`.
  - Tenant API `auth-modes.dedicatedAuth` throws `KeyRotatedError` on gen mismatch so the CLI can retry-once transparently.

- [`2605a4f`](https://github.com/ryanwaits/secondlayer/commit/2605a4fb3b558c942cddef2955709088f1c67450) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Phase 1 instance-page hardening. Adds per-tenant key rotation with independent service/anon generations, suspend/resume endpoints on the provisioner, hard-delete teardown, typed provisioner errors, and automatic attachment of the platform postgres to `sl-source` with a `postgres` alias at provision time.

  - `jwt.ts` — `mintTenantKeys` now takes `{ serviceGen, anonGen }` and embeds a `gen` claim; adds `mintSingleKey` for role-scoped rotation.
  - `lifecycle.ts` — new `rotateTenantKeys(slug, plan, type, newGens)` recreates the tenant API container with new env vars and mints replacement key(s).
  - `routes.ts` — adds `POST /tenants/:slug/keys/rotate`; bubbles typed error codes + appropriate HTTP status via new `httpStatusForProvisionError`.
  - `types.ts` — adds `ProvisionErrorCode`, `classifyProvisionError`, `httpStatusForProvisionError`.
  - `docker.ts` — adds `networkConnectWithAlias` (idempotent); `provision.ts` calls it to attach `secondlayer-postgres-1` to `sl-source` as `postgres` so fresh Hetzner hosts work without manual compose edits.
  - `@secondlayer/shared` — migration `0040_tenant_key_generations` adds `service_gen` + `anon_gen` counters to `tenants`; new queries `bumpTenantKeyGen`, `updateTenantKeys`, `deleteTenant`.
  - `@secondlayer/api` middleware — `dedicatedAuth` validates the `gen` claim against `SERVICE_GEN`/`ANON_GEN` env; adds `/me/keys/rotate`, `/me/suspend`, `/me/resume`; changes `DELETE /me` from soft-suspend to hard-delete (containers + volume + DB row).

### Patch Changes

- [`416f7c4`](https://github.com/ryanwaits/secondlayer/commit/416f7c4a53bcc7c96362f23c19e9b715622819d7) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Fix `getOrCreatePool` TLS-skip heuristic: any dotless hostname (Docker service alias like `postgres`, `sl-pg-<slug>`) is now treated as local and skips TLS. Previously only `@postgres:` was whitelisted, causing tenant-DB connections to `sl-pg-<slug>` to try TLS against a non-TLS alpine postgres → ECONNRESET.

## 1.1.0

### Minor Changes

- [`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 1: AI SDK v6 substrate + sub-step memoization.

  **New step primitives:**

  - `step.generateObject(id, { model, schema, prompt, system? })` — Zod-schemaed structured output via AI SDK v6, any provider
  - `step.generateText(id, { model, prompt, tools?, maxSteps? })` — tool-calling agent loop; tools declared via AI SDK `tool()`

  **Sub-step tool memoization:** tool calls inside `generateText`/`generateObject` persist as child `workflow_steps` rows (new `parent_step_id` column). On parent retry, previously successful tool calls serve from cache instead of re-invoking `execute`.

  **Hash-based memo key:** new `workflow_steps.memo_key` column keys memoization by `sha256(stepId + canonicalJSON(stableInputs))`. Editing a prompt or schema in source invalidates the cache on the next run. **Breaking behavior change** vs v1's `(run_id, step_id)` tuple lookup.

  **`step.ai` deprecated (90-day sunset):** now a shim over `generateObject` that converts the `SchemaField` DSL to Zod. Existing v1 templates continue to work unchanged; migrate at leisure.

  **`tool` re-exported** from `@secondlayer/workflows` — authors write `import { tool } from "@secondlayer/workflows"` + `step.generateText({ tools })`.

  **Bundler:**

  - Raise workflow bundle cap 1 MB → 4 MB (matches subgraph cap)
  - Replace data-URI import with tmpfile import to avoid `NameTooLong` on bundles that include AI SDK dependencies

  **Shared:**

  - New `@secondlayer/shared/pricing` — provider × model USD/M-token constants for dashboard observability

  **Migration required:** `0033_workflow_steps_memo_key` — adds `memo_key` + `parent_step_id` columns to `workflow_steps`, swaps legacy `(run_id, step_id)` UNIQUE index for partial `(run_id, memo_key)` UNIQUE. Runner requires this migration before restart.

- [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 4: chain writes via customer-owned Remote Signer.

  Workflows can now broadcast Stacks transactions without Secondlayer holding any private key. The runner POSTs unsigned tx + context to a customer-hosted HTTPS endpoint, the customer signs, the runner submits.

  **`@secondlayer/workflows`:**

  - New `signers: Record<string, SignerConfig>` field on `WorkflowDefinition`
  - New `signer.remote({ endpoint, publicKey, hmacRef, timeoutMs? })` factory — `hmacRef` names a secret stored separately (see `sl secrets`) so rotation doesn't require redeploy

  **`@secondlayer/stacks`:**

  - New `broadcast(intent, { signer, maxMicroStx?, maxFee?, awaitConfirmation? })` — submits a `TxIntent` via the workflow-declared signer. Returns `{ txId, confirmed }` (confirmation polling lands Sprint 5)
  - New `broadcastContext` AsyncLocalStorage — runner scopes the `BroadcastRuntime` per run; concurrent runs don't share state
  - New error taxonomy: `TxRejectedError` (reason union + `isRetryable`), `TxTimeoutError`, `TxSignerRefusedError`

  **`@secondlayer/shared`:**

  - New `@secondlayer/shared/crypto/secrets` — AES-256-GCM envelope (`encryptSecret` / `decryptSecret` / `generateSecretsKey`). Key from `SECONDLAYER_SECRETS_KEY` env
  - New `workflow_signer_secrets` table via migration `0034`

  **`@secondlayer/bundler`:**

  - Deploy-time lint: flags `broadcast()` calls lexically inside a `tool({...})` body that lack `maxMicroStx` + `maxFee` OR `postConditions`. Escape hatch: `// @sl-unsafe-broadcast` comment on the broadcast line. Protects against AI-drainable toolsets.

  **`@secondlayer/cli`:**

  - New `sl secrets list|set|rotate|delete` commands. `set` and `rotate` prompt for the value via masked input if not supplied on the command line

  **New package `@secondlayer/signer-node`:**

  - Customer-hosted reference signer service. `createSignerService({ privateKeyHex, hmacSecret, policy })` returns a Hono app; mount on any Fetch-compatible runtime (Bun, Deno, Cloudflare Workers, Node via `@hono/node-server`)
  - Policy helpers: `allowlistFunctions`, `dailyCapMicroStx`, `requireApproval`, `composePolicies`, `denyAll`
  - Railway example under `packages/signer-node/examples/railway/`

  **API:**

  - New `/api/secrets` routes — list / upsert / delete per-account. Values AES-encrypted at rest; never returned to clients.

  **Migrations required:** `0034_workflow_signer_secrets` before runner restart.

  **Runtime env added:** `SECONDLAYER_SECRETS_KEY` (32-byte hex, generate with `openssl rand -hex 32`). API + runner both need it to en/decrypt. Without it, `sl secrets set` and broadcast both error at call-site.

  **Sprint 4 scope limits (expand later):**

  - `broadcast` supports `TransferIntent` + `ContractCallIntent` only; `DeployIntent` + `MultiSendIntent` throw "not yet implemented"
  - `awaitConfirmation: true` is a no-op in Sprint 4; Sprint 5 wires subgraph pg_notify confirmation polling
  - Default fee: 10k µSTX when `maxFee` isn't supplied. No fee estimation yet — Sprint 5 will add estimateFee-driven defaults.

- [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 5: budgets, awaitConfirmation, error-aware retries.

  **`@secondlayer/workflows`:**

  - New `WorkflowDefinition.budget: BudgetConfig` field with caps across three dimensions:
    - `ai`: `maxUsd`, `maxTokens`
    - `chain`: `maxMicroStx`, `maxTxCount`
    - `run`: `maxDurationMs`, `maxSteps`
  - `reset`: `"daily" | "weekly" | "per-run"` — period boundary
  - `onExceed`: `"pause" | "alert" | "silent"` — pause the workflow (default), fire a `onExceedTarget` delivery, or tick counters silently
  - Zod validation on deploy

  **`@secondlayer/shared`:**

  - New migration `0035_workflow_budgets` — `workflow_budgets` table with one row per `(workflow_definition_id, period)`. Tracks `ai_usd_used`, `ai_tokens_used`, `chain_microstx_used`, `chain_tx_count`, `run_count`, `step_count`, `reset_at`
  - New migration `0036_tx_confirmed_notify` — pg_notify trigger on core `transactions` table publishing tx_id on `tx:confirmed` channel

  **`@secondlayer/workflow-runner`:**

  - `budget/enforcer.ts` — per-run `BudgetEnforcer` called from `memoize()`. `assertBeforeStep()` refuses if any counter is exhausted; `recordAi` / `recordBroadcast` / `recordStep` increment after each step. Emits `BudgetExceededError` (non-retryable) on `pause` behavior
  - `budget/reset-cron.ts` — runs every minute. Auto-resumes `status = "paused:budget"` workflows once their period rolls over; prunes budget rows older than 30 days (excluding `per-run` rows)
  - `confirmation/subgraph.ts` — pg_notify listener on `tx:confirmed`. `awaitTxConfirmed(txId, timeoutMs)` returns when the indexer inserts a matching row; times out with `TxTimeoutError` (retryable with fee bump). **No Hiro fallback** — Secondlayer's native indexer is the source of truth.
  - `broadcast` runtime now honors `awaitConfirmation: true` — blocks until confirmed or times out. Default timeout: 120 seconds.
  - `queue.ts` retry policy consults the thrown error's `isRetryable` property. `TxRejectedError[abort_by_post_condition]`, `TxSignerRefusedError`, `BudgetExceededError` all mark as non-retryable and skip the exponential backoff loop, failing the run immediately with the classification reason appended to the error message.

  **Breaking change:** runners must apply migrations `0035` + `0036` before restart. Workflows deployed before Sprint 5 continue to work without budgets (the `budget` field is optional).

  **Deferred:**

  - Dashboard burn-down UI for budgets (follows up with a Sprint 5.5 patch; the underlying counters are already being tracked)
  - Fee estimation (`maxFee` default stays 10k µSTX — Sprint 6 will drive defaults off `estimateFee`)

### Patch Changes

- Updated dependencies [[`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01), [`696124e`](https://github.com/ryanwaits/secondlayer/commit/696124e115dc64d88eede394bbf422eb9a514849)]:
  - @secondlayer/stacks@0.3.0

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

### Patch Changes

- [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Server-side subgraph bundler + source capture, mirroring the workflows authoring loop.

  - **API**: new `POST /api/subgraphs/bundle` runs `bundleSubgraphCode` from `@secondlayer/bundler` and returns `{ name, version, sources, schema, handlerCode, sourceCode, bundleSize }`. `BundleSizeError → 413`, other failures → 400 with `code: "BUNDLE_FAILED"`. New `GET /api/subgraphs/:name/source` returns the original TypeScript source for deployed subgraphs, or a `readOnly` payload for rows predating the migration. `POST /api/subgraphs` now threads `sourceCode` through `deploySchema` so the original source is persisted on deploy.
  - **SDK**: new `subgraphs.bundle({ code })` and `subgraphs.getSource(name)` methods + `BundleSubgraphResponse` / `SubgraphSource` types.
  - **shared**: migration `0031_subgraph_source_code` adds `source_code TEXT NULL` to the `subgraphs` table; `registerSubgraph` upsert + `DeploySubgraphRequest` schema both accept an optional `sourceCode` field (max 1MB).
  - **subgraphs**: `deploySchema()` accepts `sourceCode` in its options and forwards it to `registerSubgraph`.

  Unlocks the next wave of the chat authoring loop (read/edit/deploy/tail subgraphs in a session).

- [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Introduce `@secondlayer/bundler`: shared esbuild + validate helpers (`bundleSubgraphCode`, `bundleWorkflowCode`) with typed `BundleSizeError` and per-kind caps (subgraphs 4 MB, workflows 1 MB). MCP and CLI now consume it instead of inlining esbuild.

  - Persist workflow TypeScript source alongside the compiled handler (`workflow_definitions.source_code`, migration `0030`). `upsertWorkflowDefinition` bumps the patch version on every update and throws `VersionConflictError` when `expectedVersion` does not match the stored row.
  - Extend `DeployWorkflowRequestSchema` and the SDK/CLI deploy path with `sourceCode` + `expectedVersion`, so `sl workflows deploy` populates the new column and surfaces conflict detection.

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

## 0.12.3

### Patch Changes

- Add waitlist query functions (listWaitlist, getWaitlistById, approveWaitlistEntry) and admin constants export

## 0.12.2

### Patch Changes

- fix schema diff false positives from JSONB key reordering; hot-reload handler code after redeploy; handle bigint in jsonb serialization

## 0.12.1

### Patch Changes

- fix(subgraphs): complete accountId migration across deployer, marketplace, ownership

  Removes remaining apiKeyId fallbacks introduced in the Sprint 1 account-scoping change:

  - deployer.ts: getSubgraph lookup no longer falls back to apiKeyId
  - marketplace.ts: fork collision check and schema prefix use accountId
  - ownership.ts: assertSubgraphOwnership checks account_id instead of api_key_id
  - deleteSubgraph: uses accountId parameter consistently

## 0.12.0

### Minor Changes

- feat(subgraphs): smart deploy — auto-versioning, auto-reindex, schema diff

  - System now owns versioning: patch auto-increments on every deploy (1.0.0 → 1.0.1); use --version flag for intentional bumps
  - Breaking schema changes auto-trigger reindex — no --reindex flag needed
  - Deploy output shows schema diff (added tables/columns, breaking changes, new version)
  - version field removed from schema hash so version bumps don't look like schema changes
  - --force flag skips reindex confirmation prompt
  - Handler code persisted in DB so container restarts don't break in-flight reindexes (migration 0029)

## 0.11.0

### Minor Changes

- feat(subgraphs): account-wide subgraph scoping

  Subgraphs are now scoped at the account level rather than per API key. Any API key on the same account can deploy and update the same named subgraph without creating duplicates. Includes migration 0028 which adds `account_id` to the subgraphs table and renames existing PG schemas to use account prefix instead of key prefix.

  **Breaking for self-hosted:** Run migration 0028 before deploying. Stop the subgraph processor before running the migration (it renames live PG schemas).

## 0.10.1

### Patch Changes

- 885662d: feat(subgraphs): named-object sources with SubgraphFilter discriminated union

  Breaking: sources changed from `SubgraphSource[]` to `Record<string, SubgraphFilter>`. Handler keys are now source names, not derived sourceKey strings. Event data auto-unwrapped via cvToValue. New context methods: patch, patchOrInsert, formatUnits, aggregates.

## 0.10.0

### Minor Changes

- Deploy-resilient reindexing: abort support, auto-resume on startup, graceful shutdown, and `sl subgraphs stop` command.

## 0.9.0

### Minor Changes

- Add 6-digit login code alongside magic link for dual auth (code entry + link click).

## 0.8.1

### Patch Changes

- e274333: fix(subgraphs): use highest_seen_block ceiling and add startBlock support

## 0.8.0

### Minor Changes

- [`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Add subgraph gap detection, tracking, and backfill across runtime, API, SDK, and CLI

## 0.7.1

### Patch Changes

- Batch block fetching with adaptive sizing and prefetch pipeline for 15-18x faster subgraph catch-up. Batch INSERT statements on flush. Non-destructive backfill support. Increase default DB connection pool to 20.

## 0.7.0

### Minor Changes

- Cache Hiro event archive locally for up to 24h to avoid redundant ~25GB downloads during auto-backfill.

## 0.6.1

### Patch Changes

- Add ArchiveReplayClient for backfilling from Hiro event observer archive, removing public API dependency

## 0.6.0

### Minor Changes

- Add HiroPgClient for direct-PG bulk backfill, increase default fetch timeout to 120s.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.2.2

## 0.5.1

### Patch Changes

- Migrate all zod imports from v3 compat layer to zod/v4 and fix type errors.

## 0.5.0

### Minor Changes

- 4b716bd: Rename "views" product to "subgraphs" across entire codebase. Package `@secondlayer/views` is deprecated in favor of `@secondlayer/subgraphs`. All types, functions, API routes, CLI commands, and DB tables renamed accordingly.

## 0.4.0

### Minor Changes

- Add contract query helpers with full-text search via pg_trgm. Add `getContractAbi()` for Stacks node RPC. Add `ForbiddenError` class. Treat Hiro 429 responses as reachable and increase health check timeout. Drop contracts table in favor of views system.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.2.0

## 0.3.0

### Minor Changes

- 48e42ba: Add local replay client for self-serve block reconstruction from Postgres. Add tx_index migration and type. Export local-client from package.

### Patch Changes

- Updated dependencies [a070de2]
  - @secondlayer/stacks@0.1.0

## 0.2.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.4

## 0.2.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.3

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.2

## 0.2.0

### Minor Changes

- Add @secondlayer/shared package with DB layer, job queue, schemas, HMAC signing, and Stacks node clients
