# @secondlayer/indexer

## 1.17.21

### Patch Changes

- c716b64: Pooled connections end transactions left idle for 10 minutes, so a leaked transaction can no longer stall vacuum. The archive export opts out.
- Updated dependencies [6bb07e1]
- Updated dependencies [c716b64]
- Updated dependencies [dec125e]
- Updated dependencies [d7a36b8]
- Updated dependencies [a029999]
- Updated dependencies [43be90d]
  - @secondlayer/shared@23.5.2
  - @secondlayer/stacks@7.4.0

## 1.17.20

### Patch Changes

- Updated dependencies [b908b4a]
- Updated dependencies [142e82c]
- Updated dependencies [e8bd9bf]
  - @secondlayer/shared@23.0.0

## 1.17.19

### Patch Changes

- Updated dependencies [3637efd]
  - @secondlayer/shared@22.0.0

## 1.17.18

### Patch Changes

- Updated dependencies
- Updated dependencies [61f2a1b]
- Updated dependencies [4d936ab]
  - @secondlayer/shared@21.0.0

## 1.17.17

### Patch Changes

- Updated dependencies [489bc9e]
- Updated dependencies [b8f416c]
- Updated dependencies [2d0d724]
- Updated dependencies [3861f9b]
  - @secondlayer/shared@20.0.0
  - @secondlayer/stacks@7.2.2

## 1.17.16

### Patch Changes

- ec129fd: An adopted fork contender stays staged until its block persists. The tip follower takes injectable dependencies.
- Updated dependencies [ec129fd]
  - @secondlayer/shared@19.2.0

## 1.17.15

### Patch Changes

- Updated dependencies [2cd6b34]
- Updated dependencies [22c0320]
- Updated dependencies [e7cde08]
  - @secondlayer/stacks@7.2.0
  - @secondlayer/shared@19.0.0
  - @secondlayer/sdk@20.0.0

## 1.17.14

### Patch Changes

- Updated dependencies [edd8a2d]
- Updated dependencies [4d2c815]
- Updated dependencies [e68a8e5]
- Updated dependencies [850de0b]
- Updated dependencies [7cec65b]
  - @secondlayer/shared@18.0.0
  - @secondlayer/sdk@19.0.2

## 1.17.13

### Patch Changes

- Updated dependencies [100e46d]
- Updated dependencies [b2d462f]
- Updated dependencies [753b610]
- Updated dependencies [3130a28]
- Updated dependencies [4147591]
- Updated dependencies [db9c167]
- Updated dependencies [595597c]
  - @secondlayer/shared@17.1.0
  - @secondlayer/sdk@19.0.0

## 1.17.12

### Patch Changes

- Updated dependencies [ae54b39]
  - @secondlayer/sdk@18.0.0
  - @secondlayer/shared@17.0.0

## 1.17.11

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/shared@16.0.0
  - @secondlayer/stacks@7.0.0
  - @secondlayer/sdk@17.0.0

## 1.17.10

### Patch Changes

- d8ab711: Subgraphs scoped to a trait now wait for the contract registry before processing a block, so a matching contract deployed in a block the registry hasn't labelled yet no longer loses its events. Aborted deploys don't hold the wait back, and `/health/integrity` reports `registryLagBlocks`.
- 701b7e6: `event_index` is now defined as the event's 0-based position in its block, and `/health/integrity` reports `eventIndexMismatches` for recent blocks that break it.
- Updated dependencies [d8ab711]
- Updated dependencies [701b7e6]
  - @secondlayer/shared@15.4.1

## 1.17.9

### Patch Changes

- a115638: Indexer state fixes. Observer journal receipts move through guarded transitions with `poisoned` and `skipped` states; one backlog query feeds `/health/integrity` and the applier. Failed contract ABI fetches retry with backoff up to five attempts (`contracts.abi_attempts`, `abi_next_attempt_at`). Fork repairs run the full reorg cascade under the apply lock, and reorgs lower `highest_seen_block`. `resolveChainTip` is the one chain-tip resolver, and `STACKS_NETWORK` is the one network variable (`NETWORK` still works, with a deprecation log). The archive pointer is promoted with a conditional write, late mempool announcements for confirmed transactions are ignored, and Runes batch backfill writes undo rows for its last blocks.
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
  - @secondlayer/sdk@16.3.0

## 1.17.8

### Patch Changes

- ae074dd: Remove the manual Hiro backfill and repair scripts and the transaction decode API fallback. Decoders checkpoint from `ctx.cursor`.
- Updated dependencies [910c35a]
- Updated dependencies [ae074dd]
  - @secondlayer/sdk@16.0.0
  - @secondlayer/shared@15.0.0

## 1.17.7

### Patch Changes

- fdf169a: Remove the opt-in `/internal/observer-events` export route, `OBSERVER_HTTP_EXPORT` and `OBSERVER_HTTP_EXPORT_TOKEN`. Its only in-repo consumer, the subgraph `observer-http` source, was removed in `@secondlayer/subgraphs@8.0.0`.

## 1.17.6

### Patch Changes

- f68684e: Remove unused tuning env vars in favor of fixed values, the no-op `verification` runtime module, the unreachable sBTC venue registry, finished one-time scripts, and the retired monthly tier values from the `api_keys.tier` type.
- Updated dependencies [f68684e]
  - @secondlayer/shared@14.2.0
  - @secondlayer/stacks@6.5.4

## 1.17.5

### Patch Changes

- Updated dependencies [d990835]
- Updated dependencies [47f4aa7]
- Updated dependencies [53a8012]
  - @secondlayer/shared@14.0.0
  - @secondlayer/stacks@6.5.1
  - @secondlayer/sdk@15.4.2

## 1.17.4

### Patch Changes

- Updated dependencies [535cfbd]
- Updated dependencies [ee66b19]
  - @secondlayer/shared@13.0.0
  - @secondlayer/sdk@15.0.3

## 1.17.3

### Patch Changes

- Updated dependencies [fe0bdd7]
- Updated dependencies [d0555af]
  - @secondlayer/shared@12.0.0
  - @secondlayer/sdk@15.0.0

## 1.17.2

### Patch Changes

- e43f978: Catch-up `whenIdle()` no longer resolves from a drain pass that started before the caller registered, so a waiter always sees the block that woke it applied.

## 1.17.1

### Patch Changes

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

- Updated dependencies [49ab850]
- Updated dependencies [680401a]
  - @secondlayer/shared@11.23.0
  - @secondlayer/sdk@14.5.0
  - @secondlayer/stacks@6.2.0

## 1.17.0

### Minor Changes

- e6ba2b4: Maintains a materialized per-cycle PoX-5 rollup (`pox5_cycles` / `pox5_cycle_signers`) after every pox5 decoder batch and reorg, and adds a `rebuild-pox5-cycles` CLI to bootstrap or repair it.

### Patch Changes

- f195cab: Mirrors published incident reports and their index into the served public archive tree, so `archive.secondlayer.tools/reports/incidents/...` no longer 404s after `publish-incidents --apply`.
- Updated dependencies [daa256e]
- Updated dependencies [e6ba2b4]
- Updated dependencies [c6d9f3e]
  - @secondlayer/sdk@14.0.0
  - @secondlayer/shared@11.15.2
  - @secondlayer/stacks@6.1.1

## 1.16.7

### Patch Changes

- 1643f22: `export-snapshot` and `publish-status` now bound their database shutdown and exit explicitly after printing their result, instead of relying on `await closeDb()` to resolve on its own. Fixes a hang observed 2026-09-28: the export sat idle for 20 minutes after finishing, stuck in that call, until the wrapper's own 6-hour timeout killed it.
- 0ed732d: Sizes the canonical export's free-space check from the previous local snapshot's total byte size plus a margin, instead of a fixed 100GB, so it tracks the chain's actual growth instead of drifting from production disk reality. Falls back to the fixed default when there is no previous manifest to measure.
- 0f18490: Wires `findShortBlocks` into the canonical export audit so `continuity.complete` is false, and the export refuses to run, when a canonical block's transaction count disagrees with its persisted `tx_count`.
- Updated dependencies [1643f22]
- Updated dependencies [0ed732d]
  - @secondlayer/shared@11.15.1

## 1.16.6

### Patch Changes

- 7771458: Fail loud when a persisted block lands fewer txs than it received, self-heal a reorg's aftermath against the observer journal, and attest transaction membership (not just block identity) against the node's own tx merkle root. Integrity reports short blocks (`transactions` short of `blocks.tx_count`) alongside broken links.
- 19039d1: Adds bounded window re-derive tools for pox5_events and the BNS event logs, and an immediate-trigger command for the contracts registry, matching the existing decoded_events / sbtc_token_events re-derive pattern — the downstream repair step after restoring a short block's source transactions from the observer journal.
- 3a42ddb: Adds `repair-from-journal.ts`: diffs a canonical height's `transactions` against its own observer-journal payload and, with `--apply`, restores it through the normal persist path. Dry-run by default; `--verify-node` cross-checks the repaired tx set against the node's own tx merkle root.
- Updated dependencies [7771458]
  - @secondlayer/shared@11.14.2

## 1.16.5

### Patch Changes

- 4160e41: The pox-5 decoder now fills `signer` on `claim-rewards`, `claim-staker-rewards-for-signer`, `grant-signer-key`, and `revoke-signer-grant` with the same principal as `signer-manager`. These topics only ever printed `signer-manager`, but the contract's own assertions make it the signer, so `signer=` alone now returns a pool's full pox-5 activity instead of missing every claim and key grant.
- Updated dependencies [94ada6f]
- Updated dependencies [7491186]
  - @secondlayer/sdk@13.1.0
  - @secondlayer/shared@11.14.1

## 1.16.4

### Patch Changes

- Updated dependencies [955130c]
  - @secondlayer/sdk@13.0.0
  - @secondlayer/shared@11.14.0

## 1.16.3

### Patch Changes

- df5090b: Comment-only cleanup, no behavior change: reworded `packages/platform/src/billing/prices.ts`'s stale "not wired to a caller yet" note for the hosted-stack meters (the workload host flushes them to `/internal/meters`), and stripped `plan-NNN`/`design-fNNN` references from code comments across `shared`, `cli`, `platform`, plus `api`, `indexer`, and `subgraphs` — those numbers point at gitignored local planning docs, meaningless to anyone reading the comment later. Left the `f0NN` audit-finding codes (e.g. `fix-f040`, `f068`) alone — those are backed by permanent, git-tracked docs (`docs/internal/audits/`, package changelogs), a different and legitimate documentation convention.
- Updated dependencies [134b5cc]
- Updated dependencies [df5090b]
  - @secondlayer/shared@11.12.3

## 1.16.2

### Patch Changes

- d5820d7: Fixes quadratic classic-decode latency on heavy blocks: the in-process classic-decoder loop's page limit was tied to `DECODER_BATCH_SIZE` (500, shared with the HTTP-facing decoders), so a block with thousands of events cost several reader calls, each re-scanning and re-ordinating the WHOLE block. Decouples the loop's row cap (`DEFAULT_CLASSIC_BATCH_LIMIT`, now 10,000) from that HTTP page size, so a typical heavy block now costs one reader call. The existing per-page commit path still handles anything bigger. Also chunks the `decoded_events` and `stage_block_receipts` inserts so a single large page's commit stays under Postgres's bind-parameter limit.
- Updated dependencies [d5820d7]
  - @secondlayer/shared@11.12.2

## 1.16.1

### Patch Changes

- 81d2395: Adds a `classic_decode_cycle` log line per decode cycle (trigger, height range, pages, rows, read/commit/total timing) for tracing decode-latency outliers. Also closes a dropped-wake window: a NOTIFY landing while a cycle was still running was silently lost (nobody was an active waiter), so the loop waited out the empty-poll backoff instead of re-running right away — `waitForNextClassicDecodeCycle` now checks the wake bus's generation and reruns immediately when it moved during the cycle.
- Updated dependencies [e9f4d1c]
  - @secondlayer/shared@11.12.1

## 1.16.0

### Minor Changes

- 8152489: The 11 classic decoders (ft/nft/stx transfer, mint, burn, lock, print) now read Streams' own reader in-process off one shared cursor scan, instead of each running its own HTTP Streams consumer. Removes 2 HTTP round trips + 2 commit transactions per block on the common decode path. Checkpoints, sentinel semantics, reorg rewind, and health reporting are unchanged.

### Patch Changes

- Updated dependencies [8152489]
  - @secondlayer/shared@11.12.0

## 1.15.7

### Patch Changes

- d644561: The L2 decoder service's per-wake loop no longer runs `logProgress()` (a ~60-query health fan-out) whenever a decode wrote rows. It now fires only off the existing 60s progress timer, so a busy block no longer pays a health-endpoint-sized query burst before the next fetch.
- d644561: The classic decoders (ft/nft/stx transfer, mint, burn, lock, print) now commit the end-of-block sentinel cursor directly when a Streams page comes back shorter than the requested batch size, instead of waiting on a follow-up empty poll to prove the block is done. Cuts one HTTP fetch + one commit transaction off the common per-block path.

## 1.15.6

### Patch Changes

- 6f46d66: The L2 decoder's wake listener now logs the channel name and redacted DB host it connected (or failed to connect) to at startup, so a split-DB LISTEN/NOTIFY mismatch is visible in `docker logs` instead of only inferable from a latency graph.
- Updated dependencies [0b4efbe]
  - @secondlayer/shared@11.11.1

## 1.15.5

### Patch Changes

- 606ee53: Block ingest now NOTIFYs `indexer:new_block` on commit, and the L2 decoder service wakes its empty-poll backoff early on it instead of always sleeping the full `DECODER_EMPTY_BACKOFF_MS`. Both fall back to their existing timers if the wake connection never comes up.
- Updated dependencies [c62de3e]
- Updated dependencies [201d1fc]
  - @secondlayer/sdk@12.2.0
  - @secondlayer/shared@11.11.0

## 1.15.4

### Patch Changes

- Updated dependencies [fd87555]
- Updated dependencies [fd87555]
  - @secondlayer/sdk@12.0.0
  - @secondlayer/shared@11.10.1

## 1.15.3

### Patch Changes

- 9fe75e7: Decoder health now reports `checkpoint_committed_height` alongside the raw `checkpoint_block_height`, using the shared committed-height rule (a mid-block cursor floors to H-1; the empty-range sentinel means H is done). The generic decoder logs one `decoder_checkpoint_advanced` event whenever a checkpoint write moves that committed height forward. Prod's `DECODER_EMPTY_BACKOFF_MS` default is back to 1000ms (from 5000ms): trades ~5x idle query volume for ~2s lower decoder latency at the tip, a stopgap until decoders wake on write instead of polling.
- Updated dependencies [9fe75e7]
  - @secondlayer/shared@11.9.0

## 1.15.2

### Patch Changes

- dad7ea9: fix(indexer): read observer request bodies before replying

  The `/attachments/new` no-op and the 404 fallback replied without reading the request body. On a large POST, Bun sent the response and closed the socket while stacks-node was still writing it, which the node's event dispatcher treats as a failed delivery and retries forever, blocking everything queued behind it. Both handlers now drain the body first.

## 1.15.1

### Patch Changes

- Updated dependencies [5897379]
  - @secondlayer/sdk@11.0.0

## 1.15.0

### Minor Changes

- b8528a0: Persist opt-in node `vm_events`. Index/Streams/subgraphs/webhooks take the five stored types. The node array order is the second clock (`ordinal` column is derived on insert). Classic Streams 1.0 cursor unchanged. Inner calls are `nested_contract_call`.

  Clock isolation: Streams cache keys include the resolved clock; VM Index reads clamp to the source tip; empty VM scans return the bounded empty-range sentinel; VM pages overlap reorgs by height; fork flip-back reconstructs node-shaped vm_events. Typed subgraph VM payloads preserve raw hex. SDK infers VM row types and forwards `txId`. OpenAPI declares the new Index filters.

  Re-mined txs last-writer-wins on persist columns. Archive the old transaction (block hash + execution fields) before moving ownership. VM deletes are height-only. `/blocks` and `/transactions` windows follow the ingest tip; envelope `block_height` stays decoded. VM HTTP subgraphs read that ingest tip. Classic `toStreamsParams()` stays Streams 1.0 vocab; VM members use `{ clock: "vm" }`. Bounded VM reads refuse inverted ranges. SDK `events.list` classic overloads exclude `clock: "vm"`; an unresolved clock returns the wire union. OpenAPI `tx_id` is VM-only.

  VM Index and Streams resume pages report checkpoint reorgs when matching events disappear, the next match is later, or the source tip rewinds. Rollbacks use block heights, independently of the classic reorg ordinal.

### Patch Changes

- Run on Bun 1.4.2. Bun 1.3.10 held `Connection: close` sockets open for its ~12s idle timeout when a handler awaited, so the node waited ~12s per observer POST. `@secondlayer/stacks` builds CJS without code splitting (Bun 1.4 rejects it); exports are unchanged.
- f246266: Page unfillable/unlinked integrity from the host timer, not the indexer process.
- Updated dependencies
- Updated dependencies [b8528a0]
  - @secondlayer/stacks@6.1.0
  - @secondlayer/shared@11.7.0
  - @secondlayer/sdk@10.4.3

## 1.14.7

### Patch Changes

- Updated dependencies [c0c6bf8]
- Updated dependencies [8fe0a89]
- Updated dependencies [1026a01]
  - @secondlayer/shared@11.6.0
  - @secondlayer/sdk@10.4.2
  - @secondlayer/stacks@6.0.0

## 1.14.6

### Patch Changes

- 26c9f6f: In-flight decoder onBatch commits abort if a concurrent reorg rewound the checkpoint, instead of stamping next_cursor over the rewind.

## 1.14.5

### Patch Changes

- e922ba7: BNS reorg reconverges name/namespace projections from remaining events. BNS and PoX-4 consume ticks no longer clobber a concurrent checkpoint rewind.

## 1.14.4

### Patch Changes

- 804f52f: Ops script rewrites BNS `block_time` / `last_event_at` from `blocks.timestamp` (dry-run default; skips timestamp=0 husks).

## 1.14.3

### Patch Changes

- 0d44328: BNS decoder writes `block_time` from the Streams event `ts` instead of wall-clock at decode time.

## 1.14.2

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

## 1.14.1

### Patch Changes

- f6c442b: Decoder firehose backfill decodes resume/page cursors with `decodeStreamsCursor` instead of `split` + `Number`.
- Updated dependencies [531a5e9]
- Updated dependencies [4a1c8d7]
  - @secondlayer/stacks@4.3.2

## 1.14.0

### Minor Changes

- be9347d: Internal Streams/Index credentials are env-only; OSS uses the instance token. Prefix `sl-int_` if you generate an archive key.

### Patch Changes

- Updated dependencies [be9347d]
- Updated dependencies [6aa8b40]
  - @secondlayer/shared@11.1.0
  - @secondlayer/stacks@4.2.0

## 1.13.8

### Patch Changes

- 7ff1050: Single-source sBTC/BNS/PoX decoder enable flags in `@secondlayer/shared`.

  `/public/status`, the decoder process, and Index protocol feeds now share
  `isSbtcDecoderEnabled` / `isBnsDecoderEnabled` / the existing PoX helpers,
  so an inverted `=== "true"` vs `!== "false"` cannot drift across surfaces.

- 9097c2c: Single-source the internal Index/Streams HTTP client.

  Decoder and subgraph processor now share `createInternalIndexHttpClient()`
  and the Streams key helper. Empty `STREAMS_INTERNAL_API_KEY` (compose
  `${VAR:-}`) falls back to the seeded default instead of sending `Bearer `.

- Updated dependencies [7ff1050]
- Updated dependencies [9097c2c]
  - @secondlayer/shared@11.0.1

## 1.13.7

### Patch Changes

- 0b42b2f: Drop leftover `l2*` identifiers from the decode plane.

  `Database` already has `decoded_events` and `decoder_checkpoints`, so the local
  `L2Database` overlay and `as unknown as` cast are gone. Live names now match the
  service (`decoder`), table (`decoder_checkpoints`), and AGENTS.md rule.

## 1.13.6

### Patch Changes

- Updated dependencies [00c009b]
- Updated dependencies [e1df36a]
- Updated dependencies [eed233a]
- Updated dependencies [e1df36a]
  - @secondlayer/sdk@9.0.0
  - @secondlayer/shared@11.0.0

## 1.13.5

### Patch Changes

- f5e5f88: The daily canonical-audit now checks a bounded trailing window for tx/event height desync (an event's `block_height` disagreeing with its own transaction's), reporting a new `tx_event_height_desync` block in the report JSON and feeding the overall health verdict. The host health-check script gains a second, CRITICAL-tier check on canonical tip progress that re-pages every 30 minutes while ingest stays stalled, instead of a single alert per incident.
- 7258c54: Fix a block-ingest perf regression: the reorg-safe events delete in `persistBlock` OR'd a block-height predicate with a tx-id subquery in a single statement, which made Postgres seq-scan the entire events table on every block instead of using either index. Split into two sequential deletes (by height, then by tx id) so each uses its own index; semantics are unchanged.
- 85bf4f6: Fix a reorg replace that could halt ingest: `persistBlock` deleted events by block height only, but the FK is on tx id. A transaction re-mined at a new height across a fork keeps its first-seen `block_height` while its events land at the new height, so those stragglers survived the delete-by-height and blocked the transaction delete with `events_tx_id_fkey`. The delete now also scopes by the tx ids being replaced.
- Updated dependencies [3bdff96]
- Updated dependencies [cc511a7]
  - @secondlayer/shared@10.0.1

## 1.13.4

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@10.0.0
  - @secondlayer/sdk@8.0.1

## 1.13.3

### Patch Changes

- Updated dependencies [6206048]
- Updated dependencies
  - @secondlayer/sdk@8.0.0
  - @secondlayer/stacks@4.0.0
  - @secondlayer/shared@9.0.0

## 1.13.2

### Patch Changes

- Updated dependencies
  - @secondlayer/sdk@7.0.0
  - @secondlayer/shared@8.0.0

## 1.13.1

### Patch Changes

- e17aee3: Adopt the atomic decoder adapter for STX, FT, NFT, and print producers. Omission and version decode faults are recorded with the batch.
- e17aee3: Adopt the atomic decoder adapter for sBTC, PoX-4/5, and BNS. Reorgs drop coverage receipts and segments at the fork.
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
  - @secondlayer/shared@7.10.0

## 1.13.0

### Minor Changes

- 1956a4d: Spool observer inputs during archive import and consume the journal before live tailing.

### Patch Changes

- Updated dependencies [541a849]
- Updated dependencies [7ab92b0]
- Updated dependencies [0011ab2]
- Updated dependencies [6ab9f12]
- Updated dependencies [775c360]
  - @secondlayer/shared@7.9.0

## 1.12.7

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/sdk@6.41.0
  - @secondlayer/shared@7.3.1

## 1.12.6

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @secondlayer/sdk@6.29.1
  - @secondlayer/shared@7.0.0
  - @secondlayer/stacks@2.14.1

## 1.12.5

### Patch Changes

- a063b26: Remove the platform's Hiro reliance. The integrity auto-backfill no longer falls back to Hiro's public API for gaps the own DB can't replay (Phase 1 own-stacks-node DB replay stays; unfillable gaps now alert loudly instead of silently calling `api.mainnet.hiro.so`) — the running plane is now Hiro-free. Drop the `api.hiro.so` default from the opt-in `parser.ts` tx-decode fallback (now no-ops unless explicitly pointed at a source), the legacy `HIRO_API_KEY` env fallback in `sl generate` / `sl subgraphs`, the vestigial blank `HIRO_*` env on the api service, and three zero-importer dead `stacks-api*` codegen files (legacy `stacks-node-api.*.stacks.co` URLs). Fix the false `.env.example` "polls Hiro" comment. (Hiro remains only in manual backfill/repair scripts, which aren't running services.)
- c2e4caa: Fix the Streams read-path hot spot. Add chain-plane indexes on `events` for the firehose payload filters — `(block_height, type)` plus partial expression indexes on `data->>'sender'`, `data->>'recipient'`, and `data->>'asset_identifier'` (partial `IS NOT NULL` so an equality filter provably uses them regardless of `types=`). Replace the per-row correlated `COUNT(*)` that computed each event's per-block `stream_event_index` (O(rows × block_events) across all four Streams read paths) with a single `ROW_NUMBER()` window over the block's all-types event set — byte-identical ordinals, so the cursor-stability contract (an event's `stream_event_index` is the same with or without filters) is preserved and now covered by a dedicated test. Build the indexes with `CREATE INDEX CONCURRENTLY` in prod before deploy (the migration is `IF NOT EXISTS` no-op there).
- Updated dependencies [c2e4caa]
  - @secondlayer/shared@6.28.1

## 1.12.4

### Patch Changes

- 201b630: `getEnabledL2DecoderNames` now reads pox4 from its injected `env` argument (mirroring sbtc/bns) instead of global `process.env`, so the enabled-decoder view is consistent and testable. Production behavior is unchanged (pox4 still default-on, opt-out via `POX4_DECODER_ENABLED=false`).
- Updated dependencies [1c99bd0]
- Updated dependencies [bbd40f7]
  - @secondlayer/sdk@6.16.0
  - @secondlayer/shared@6.27.0

## 1.12.3

### Patch Changes

- e9d4594: Re-source the PoX-4 stacking decoder over the public Index HTTP API (removing its source-DB coupling), serve burn_block_height on /v1/index/transactions, and enable the stacking decoder by default (set POX4_DECODER_ENABLED=false to opt out; POX4_BACKFILL_FROM_HEIGHT bounds the backfill scan)
- 0865ca2: Fix reorg orphaned_to cursor undercounting contract_event prints on post-rename blocks by single-sourcing the firehose event-type vocab
- cc75ef3: Single-source the firehose DB event-type vocab (STREAMS_DB_EVENT_TYPES + label maps) in @secondlayer/shared; indexer consumes it instead of a local copy
- Updated dependencies [173340a]
- Updated dependencies [e9d4594]
- Updated dependencies [cc75ef3]
- Updated dependencies [6b11c2a]
  - @secondlayer/shared@6.19.0

## 1.12.2

### Patch Changes

- 80433eb: Consolidate the decoded event-type vocabulary into a single `@secondlayer/shared` source (`DECODED_EVENT_TYPES`, `STREAMS_EVENT_TYPES`, and the now-exported `CHAIN_TRIGGER_TYPES`), replacing the duplicate literal copies in the SDK, indexer, and MCP tools. The MCP context resource now generates its `whatYouCanDo` capability list from the live tool registry, so it can no longer drift behind the actual tool surface.
- Updated dependencies [a777de7]
- Updated dependencies [80433eb]
- Updated dependencies [e0f9499]
- Updated dependencies [a9be0a3]
- Updated dependencies [22725d0]
  - @secondlayer/sdk@6.9.0
  - @secondlayer/shared@6.18.0

## 1.12.1

### Patch Changes

- 756b5c9: Keep mempool txs the node drops as `StaleGarbageCollect` (its own memory-pressure GC) instead of hard-deleting them — one node's aggressive GC was draining the mempool to near-empty. Genuine drops (RBF, replace-across-fork, problematic) are still honored; stale-GC'd txs clear via eviction-on-confirmation or the retention sweep.
- eb28345: Let the mempool table accumulate to a useful depth instead of capping near-empty. The retention sweep is a backstop (confirm + genuine-drop are the primary eviction), so its default window goes 24h → 72h (still `MEMPOOL_RETENTION_HOURS`-tunable) — past the node's own GC horizon — and the leader-gated sweep now logs `mempool depth` at info level so accumulation is observable in prod.
- Updated dependencies:
  - @secondlayer/sdk@6.5.0

## 1.12.0

### Minor Changes

- 4b96a8a: Add mempool (pending transactions) to the Index API.

  The indexer now persists unconfirmed transactions from the Stacks node's `/new_mempool_tx` observer callback (deriving the txid from raw_tx), evicts them on confirmation (block ingest) or drop (`/drop_mempool_tx`), and sweeps stuck rows. The Index API serves them at `GET /v1/index/mempool` (filter by `sender`/`type`, cursor-paginated) and `GET /v1/index/mempool/:tx_id` — full pending-transaction documents (fee/nonce/post-conditions decoded from raw_tx), minus the block-anchored fields, plus `received_at`. Mempool reads are never cacheable (volatile). New SDK client: `index.mempool` (`list`/`walk`/`get`).

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.4.0
  - @secondlayer/shared@6.14.0

## 1.11.0

### Minor Changes

- 982f2bb: Add a wrong/empty Postgres volume guard. `checkChainDataIntegrity` flags the case where the chain tip is high but the deep history it implies is missing — the signature of a container recreated against a fresh/empty data dir. The indexer logs a loud `DB INTEGRITY ALERT` on startup (fail-closed with `REQUIRE_INTEGRITY=true`), and `/public/status` now reports `chainIntegrity` and degrades the top-level status on failure (without marking a core service down). Closes the blind spot where the DB read "healthy" on freshness while serving an empty volume.

### Patch Changes

- d5471e8: Consolidate the duplicated dataset row-normalization helpers (`nullableInt` and the TIMESTAMPTZ→ISO `block_time` coercion) into `datasets/_shared/row.ts`, replacing per-query copies across the pox-4, sBTC, and BNS dataset queries. No behavior change.
- 73d12c4: pox-4 calls and BNS name/namespace/marketplace dataset exports now filter `canonical = true`, matching the sBTC/stx datasets; previously fork-side rows left behind by the mark-non-canonical-in-place reorg model leaked into the published Parquet datasets.
- Updated dependencies:
  - @secondlayer/sdk@6.1.0
  - @secondlayer/shared@6.13.0

## 1.10.0

### Minor Changes

- 655db50: Add exclusion and multi-value filters to the Streams events firehose. `not_types` excludes event types, and `contract_id`, `sender`, and `recipient` now accept comma-separated lists (matching any value). Exposed on `GET /v1/streams/events`, the SDK (`events.list/consume/stream` accept `notTypes` and `string | string[]` filters), and the `sl streams events`/`consume` CLI (`--not-types`, `--sender`, `--recipient`, comma lists on `--contract-id`).

  No new indexes: `not_types` narrows the existing `type IN (...)` set and the list filters reuse the same range-bounded `events.data` access path as the single-value filters, so the query plan is unchanged.

- a930331: Add opt-in payload validation with a dead-letter log on ingest. When `STREAMS_PAYLOAD_VALIDATION=true` (default off), each event's decoded payload is checked against the minimal shape its type requires; malformed payloads are recorded in a new `dead_letter_events` table (migration 0085) with a reason. The event itself is still persisted — chain data is never dropped — so this is a diagnostic log, not a gate. Default-off keeps the ingest hot path lean.

### Patch Changes

- d738192: Harden leader election against split-brain on connection reset. The heartbeat now verifies the advisory lock is still held by the current backend (via `pg_locks`) instead of a plain `SELECT 1`, so a transparent driver reconnect — which silently drops the session-scoped lock — is detected within one heartbeat and the instance relinquishes, instead of two instances both believing they're leader.
- 8f129ab: Align the Streams bulk-dump publisher with the burn-confirmation finality boundary used by the Streams read path. The publisher now derives the finalized range from `finalizedBurnHeight` → `getFinalizedStacksHeight` (BTC confirmations, default 6) instead of the legacy 144-Stacks-block lag, so dumps and live reads agree on what is final. Replaces the `STREAMS_BULK_FINALITY_LAG_BLOCKS` env (now ignored on the streams path) with `STREAMS_BULK_BTC_CONFIRMATIONS`. The dataset exporters are unchanged.
- Updated dependencies:
  - @secondlayer/sdk@6.0.0
  - @secondlayer/shared@6.12.0

## 1.9.0

### Minor Changes

- 54de9cd: Extract block ingestion into an in-process `ingestNewBlock` (new `ingest.ts`). The tip-follower and auto-backfill now ingest directly instead of self-POSTing to `localhost:PORT/new_block`, which was wrong behind a load balancer and a single point of failure. The HTTP `/new_block` route is now a thin wrapper. Prep for running multiple indexer instances.
- 4607d53: Gate the singleton background loops (integrity, tip-follower, all dataset publishers, contract registry) behind leader election. Opt-in via `INDEXER_LEADER_ELECTION=true`: exactly one instance runs the loops while the HTTP ingest server runs on every instance, making it safe to run multiple indexers. Default off preserves single-instance behavior.
- e9401ee: Add a Postgres advisory-lock leader-election primitive (`withLeaderLock`). Exactly one indexer process holds the lock (on a dedicated long-lived connection) and runs leader-only work; standbys poll and take over if the leader exits or its connection dies. Backend is injectable for testing.
- 0fab6c1: Preserve reorged rows instead of destroying them. On a reorg that reuses a height with a new block hash, the indexer now copies the orphaned transactions/events into new `transactions_archive` / `events_archive` tables (migration 0084) before replacing the height, tagged with the displaced block hash. The main tables stay canonical-only so all readers are unaffected, while the raw log is preserved and queryable — honoring the immutable-log guarantee. A redelivery of the same block is not a reorg and is not archived.
- c8e7c41: Add burn-block-anchored finality helpers. `@secondlayer/shared` exposes `DEFAULT_BTC_CONFIRMATIONS` + `finalizedBurnHeight()`, and the indexer adds `getFinalizedStacksHeight()` to map the burn-confirmation boundary to the highest finalized Stacks height. Post-Nakamoto finality is anchored to Bitcoin confirmations rather than a fixed Stacks-block lag.
- 48a8b08: Streams events now support `sender`, `recipient`, and `asset_identifier` filters on `/v1/streams/events` (and the SDK `events.list`/`consume`/`stream`), matching Index's principal/asset filters. They apply as exact-match predicates on the raw event payload, so event types lacking the field simply don't match — the firehose narrows naturally. Closes the query-parity gap with Index.

### Patch Changes

- bfa74db: Centralize the Streams cursor codec in `@secondlayer/shared` (`encodeStreamsCursor`, `decodeStreamsCursor`, `EMPTY_RANGE_EVENT_INDEX_SENTINEL`). The API and indexer now delegate to one implementation instead of three near-identical copies, so encode/decode and the empty-range sentinel can't drift between products.
- Updated dependencies:
  - @secondlayer/sdk@5.9.0
  - @secondlayer/shared@6.11.0

## 1.8.0

### Minor Changes

- 74c59ab: Ingest replaces transactions/events per block height. The `new_block` handler now deletes existing `transactions`/`events` at the block height before re-inserting (extracted into a testable `persistBlock()`), so a reorged height no longer accumulates orphaned duplicate `(block_height, tx_index)` rows — the upstream cause of the Streams cursor collisions that wedged the L2 decoders (#46). The cursor-dedupe in `writeDecodedEvents` stays as defense-in-depth.

### Patch Changes

- f195618: Fix L2 decoder wedge: de-dupe decoded events by cursor before the upsert. A reorged height with stale duplicate transactions can produce two events sharing one Streams cursor in a single batch, which fails the `decoded_events` ON CONFLICT upsert ("cannot affect row a second time") and loops the decoder indefinitely. `writeDecodedEvents` now keeps the last occurrence per cursor.

## 1.7.0

### Minor Changes

- 4657c71: Index now serves `stx_lock` (stacking lock) events via `GET /v1/index/events?event_type=stx_lock`. The locked principal maps to `sender`, the locked uSTX to `amount`, and `unlock_height` rides in `payload` (`{ unlock_height }`) — filterable by `sender`. SDK adds `decodeStxLock` / `isStxLock` + `DecodedStxLock` types and the `IndexStxLock` client variant. No migration: reuses the existing `decoded_events.payload` jsonb column.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.5.0

## 1.6.0

### Minor Changes

- 81fc2d8: Index now decodes and serves Clarity `print` events. `GET /v1/index/events?event_type=print` returns each print's `topic`, the Clarity `value` decoded to JSON (uints as strings, buffers as `0x…` hex, tuples as objects), and the canonical `raw_value` hex — filterable by `contract_id`.

  SDK adds `decodePrint` / `isPrint` and the `DecodedPrint` types (depends on `@secondlayer/stacks` for Clarity decoding). A nullable `payload` JSONB column is added to `decoded_events` to hold decoded values that don't fit the flat transfer columns. The indexer runs a `print` decoder; the API registry and OpenAPI expose it.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.2.0
  - @secondlayer/shared@6.8.0

## 1.5.0

### Minor Changes

- 239e2f2: Index now decodes and serves STX transfers, mints, and burns for tokens. `GET /v1/index/events` accepts `event_type` of `stx_transfer`, `stx_mint`, `stx_burn`, `ft_mint`, `ft_burn`, `nft_mint`, and `nft_burn` alongside the existing transfer types.

  SDK adds `decodeStxTransfer`, `decodeStxMint`, `decodeStxBurn`, `decodeFtMint`, `decodeFtBurn`, `decodeNftMint`, `decodeNftBurn` (plus their decoded types, `is*` guards, and the `DecodedEventColumns` helper) and widens `DecodedEventRow` to the full set. The indexer runs a decoder per new type; the API registry and OpenAPI expose them with per-type filters.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.1.0

## 1.4.3

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.0.0

## 1.4.2

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@4.0.0

## 1.4.1

### Patch Changes

- 3f81aa6: Datasets publisher now writes `latest.json` to the family-root alias path (`<prefix>/<dataset>/latest.json`) in addition to `<prefix>/<dataset>/manifest/latest.json`. Quickstart snippets that say "latest.json per family" — the intuitive URL — now work without rewriting docs. Marketing parquet snippet (`apps/web` parquet-snippet component) updated to a manifest-based DuckDB query (recommended, no LIST permission needed) plus a glob fallback with `SET allow_asterisks_in_http_paths = true`; the previously documented glob-only quickstart failed on the R2 dev domain.
- d1ea07b: Publisher now refreshes `latest.json` on every tick — even when the latest finalized range's parquet already exists in R2. Previously `latest.json` only updated when a new parquet was written, so it drifted behind reality for families with no new data (showed an older range despite recent parquets being live in R2). New `manifestOnly` mode in `exportDatasetRange` re-derives the manifest locally and uploads only the JSON; the byte-identical existing parquet stays in place.
- 3da36df: Reorg + data model polish:

  - Streams event rows now include `canonical: true` so clients can write type-safe reorg-aware code. (Field is optional in the SDK type to preserve backwards compatibility.)
  - Index `/v1/index/ft-transfers` and `/v1/index/nft-transfers` row projections now include `block_time` (ISO 8601 UTC, sourced via subquery on the canonical block).
  - Streams cursor-less default window tightened from `tip - 1 day` (~17280 blocks) to `tip - 1000 blocks` (~80 min) so first-touch responses surface recent data instead of stale events ~17k blocks behind tip. Indexer-style backfill consumers should pass `from_height=0` or an explicit cursor as before.
  - `microblock_hash` field on events deferred — requires a `blocks` table schema change; tracked separately.

- Updated dependencies:
  - @secondlayer/shared@6.4.1

## 1.4.0

### Minor Changes

- 6ec2143: Add parquet exporters for `pox-4/calls`, `bns/name-events`, `bns/namespace-events`, `bns/marketplace-events`. Each ships behind its own `*_PUBLISHER_ENABLED` flag (no auto-on). Register the four new slugs in the `/v1/datasets/*` manifest map.

  Refactors: extract `datasets/_shared/exporter.ts`, `scheduler.ts`, `parquet.ts` so adding new families is now a ~5-file, column-driven addition rather than a copy-paste of the sBTC pattern. Existing sBTC + STX-transfers families switched to the shared factories; output byte-identical.

  Add `bun run --filter @secondlayer/indexer datasets:backfill <slug> --from <block> --to <block>` to walk historical ranges and upload.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.4.0

## 1.3.13

### Patch Changes

- 7b43cb3: loosen `nearTip` threshold from 60s → 300s. Under the AND-with-OR health logic shipped same-cycle, a sparse-but-keeping-up decoder (sBTC, BNS-V2 during quiet windows) would falsely flag unhealthy any time its checkpoint drifted more than a few blocks behind tip while no events matched its filter. 5 min tolerates normal block-time variance + sparse-event arrival without masking truly stuck decoders, which sit hours behind tip.

## 1.3.12

### Patch Changes

- aac8f1f: fix two L2 decoder health bugs that surfaced during the 2026-05-12 BNS backfill experiment.

  (1) `getL2DecoderHealth` reported `status: ok` for decoders stuck in error-retry loops. The `runDecoder` `finally` block bumps `checkpoint.updated_at` every iteration as a liveness ping — `checkpointRecent` was true even when the decoder was failing every fetch. Treated heartbeat as sufficient. Now treat it as necessary: status is healthy only when the heartbeat is recent AND there's a real-work signal (`nearTip` or `writesRecent`). Decoder stuck mid-history with no writes now correctly reports unhealthy in ~5 min instead of forever.

  (2) `lag_seconds` returned ~1.78B (~56 years) when checkpoint moves backwards onto a block whose row in the `blocks` table has `timestamp = 0` (a historical bulk-import artifact). Added a defensive `timestamp > 0` guard; returns `null` for the unmeasurable case, matching the existing "no checkpoint yet" shape that dashboards already handle.

- Updated dependencies:
  - @secondlayer/sdk@3.5.4

## 1.3.11

### Patch Changes

- d14b6b5: default sbtc decoder to enabled — flip `SBTC_DECODER_ENABLED` from opt-in (`=== 'true'`) to opt-out (`!== 'false'`) and bump docker-compose default to `:-true`. The `/v1/datasets/sbtc/events` endpoint is public, so the decoder that fills it ships on by default. OSS users on chains without sBTC can still disable with `SBTC_DECODER_ENABLED=false`.
- 321ebca: split sbtc decoder into registry + token, narrow filter to avoid socket timeouts

  `l2.sbtc.v1` previously fetched `print` + `ft_transfer/mint/burn` events across all contracts with `batchSize: 500` and no server-side filter, mirroring the unfiltered scan bug BNS already fixed — the upstream socket closes mid-response on long-running historical scans. Split into two decoders backed by one source file:

  - `l2.sbtc.v1` — registry `print` events on `<network>.sbtc-registry`, writes `sbtc_events`
  - `l2.sbtc_token.v1` (new checkpoint) — `ft_transfer/mint/burn` on `<network>.sbtc-token`, writes `sbtc_token_events`

  Each uses `batchSize: 100` and a server-side `contractId` filter selected via `STACKS_NETWORK`. `/public/status` reports both via `status.ts` mapping. `getEnabledL2DecoderNames` and the health-module `readLatestDecodedAt` switch surface the new decoder too. Existing `l2.sbtc.v1` checkpoint preserved.

- Updated dependencies:
  - @secondlayer/sdk@3.5.2

## 1.3.10

### Patch Changes

- 7f4a5a2: cap empty-range cursor sentinel at int4 max so the next fetch doesn't 500

  The earlier sentinel `Number.MAX_SAFE_INTEGER` overflowed Postgres `integer` (int4) when used as a query parameter against `stream_event_index`, so the very fetch that was supposed to advance past an empty filtered range threw `value "9007199254740991" is out of range for type integer` and pinned the decoder.

- 55848a6: fix decoder freeze when server-side filter eliminates every event in scanned range

  `readCanonicalStreamsEvents` advances `next_cursor` past `toHeight` instead of returning `null` for empty filtered scans — fixes BNS/FT decoders that pinned at previous cursor and spun forever in `consume()`.

  `runDecoder` passes `maxEmptyPolls: 1` so `consume()` returns periodically and the liveness ping keeps `l2_decoder_checkpoints.updated_at` fresh.

  Status route drops unimplemented `reorgs.last_24h`.

- ed100d3: fix nft decoder default to apply server-side types filter

  `consumeNftTransferDecodedEvents` was passing `types: opts?.types` (undefined by default), so the streams query scanned every event type in the cursor range and timed out the API on big backlogs — leaving the NFT decoder stuck on its previous cursor. Now defaults to `["nft_transfer"]`, mirroring the FT decoder.

## 1.3.9

### Patch Changes

- 9a31a08: fix(l2-decoder): liveness ping bumps checkpoint updated_at every poll

  The healthcheck reported "unhealthy" when a decoder finished its work and quietly polled at-tip with no new events to process. The deploy script gated on health and bailed mid-recreate. Each runDecoder iteration now bumps `l2_decoder_checkpoints.updated_at` (without touching `last_cursor`) so `checkpoint_recent` becomes a true liveness signal: "process alive and looking" not "process found new rows."

## 1.3.8

### Patch Changes

- 89f053b: fix(bns): read nested `{name: {name, namespace}}` shape from on-chain emit

  The on-chain BNS-V2 contract emits the FQN as a nested tuple — `name = {name: <buff>, namespace: <buff>}` — not as flat sibling keys on the print payload. The decoder was reading flat keys and silently producing zero rows for every name event. It now prefers the nested shape and falls back to flat keys for legacy fixtures.

## 1.3.7

### Patch Changes

- 9346a8d: fix(decoders): use `raw_value` hex when decoding streams print payloads

  `decodeClarityPayload` in the BNS and sBTC decoders read `payload.value`, expecting a hex-shaped object. The streams API returns a structured `{Tuple: {data_map: ...}}` representation in `value` (which the decoder then passed through, undecoded), with the canonical hex form in a separate `raw_value` field. Net effect: BNS read events without producing any rows; sBTC would have hit the same path if the in-DB decoder were ever turned on. Decoders now prefer `raw_value` and fall back to the structured form for test fixtures.

## 1.3.6

### Patch Changes

- c71a9bb: fix(bns): reduce streams consume batch from 500 → 100

  The streams print-event query uses a jsonb predicate on `data->>'contract_identifier'` that lacks an index. At limit=500 over a multi-thousand-block backfill window the query takes >5s and Bun's fetch closes the socket before the response arrives. limit=100 returns in ~2s on prod and lets the decoder make steady forward progress while the underlying index work is queued.

## 1.3.5

### Patch Changes

- 3c53cb4: fix(streams): pipe contractId through events.consume / events.stream

  The streams events consumer had no way to push a server-side `contract_id` filter into the events fetch — only `types` was forwarded. On a backfill from a stale checkpoint that translates to "scan every print event in the cursor range across every contract," which on mainnet hit socket-close timeouts and stalled the BNS decoder. SDK `events.consume` / `events.stream` now accept `contractId` and forward it to the API; the BNS decoder uses it for the BNS-V2 mainnet contract.

- Updated dependencies:
  - @secondlayer/sdk@3.5.1

## 1.3.4

### Patch Changes

- f041151: fix(api): public status surfaces every enabled L2 decoder

  `/public/status.index.decoders[]` was hardcoded to `[ft, nft]` even when sbtc/pox4/bns were running. The list now derives from the same `*_DECODER_ENABLED` env flags the indexer reads, via a re-exported `getEnabledL2DecoderNames()` from `@secondlayer/indexer/l2/health`.

## 1.3.3

### Patch Changes

- a5da1d6: fix(streams): include `contract_event` in print-event mapping

  Print events were only mapped from the legacy `smart_contract_event` DB type. The upstream node renamed to `contract_event` around block 7828030 on mainnet, leaving every print-event consumer (BNS decoder, anything else that subscribes via `types: ["print"]`) seeing zero events for the entire post-rename range. The streams events reader now selects both DB labels and treats them identically — same payload shape, same `contract_identifier` resolution.

## 1.3.2

### Patch Changes

- b3004b8: fix(indexer): pox4 decoder Invalid Date crash + l2 health reports all enabled decoders

  - pox4 decoder was crashing every poll on `new Date(r.block_time)` because pg returns `blocks.timestamp` (bigint epoch-seconds) as a string of digits, which `new Date(string)` parses as a date _string_ → Invalid Date. Coerce via `Number()` and multiply to ms.
  - `getL2DecodersHealth()` defaulted to a hardcoded `[ft, nft]` list, hiding sbtc/pox4/bns from `/public/status` and the indexer's progress log even when their `*_DECODER_ENABLED` flags were set. Default now derives from those env flags.
  - Adds temporary `bns_decoder.batch` log to count received vs. matched events for diagnosing why bns writes zero rows on prod; removed in a follow-up patch.

## 1.3.1

### Patch Changes

- ba6a2f8: Fix l2-decoder unhealthy on container restart for PoX-4 and BNS decoders. Both now bump their checkpoint `updated_at` timestamp at decoder startup (before entering the consume loop) so the health endpoint reports `checkpoint_recent: true` immediately. Without this, fresh containers showed unhealthy status until the first tick wrote a checkpoint — which for BNS-V2 prints (sparse) could take many minutes.

  Also adds a first-enable seed for BNS: when no checkpoint exists, seed it to the latest canonical block before subscribing. Mirrors the existing PoX-4 first-enable seed and prevents BNS from sitting silent waiting for its first batch.

## 1.3.0

### Minor Changes

- 4cf176f: Add BNS Foundation Dataset — closes the 5-dataset shelf alongside STX Transfers, sBTC, PoX-4, and Network Health.

  **Decoder** (`l2.bns.v1`): subscribes to BNS-V2 contract print events, dispatches on three discriminator keys (`topic` for names, `status` for namespaces, `a` for marketplace), writes into 3 event tables and maintains 2 current-state projections (`bns_names`, `bns_namespaces`). Gated on `BNS_DECODER_ENABLED`.

  **API** (`/v1/datasets/bns/*`): six endpoints — `name-events`, `namespace-events`, `marketplace-events`, `names`, `namespaces`, `resolve?fqn=alice.btc`. Cursor pagination on event endpoints; current-state lookups against the projections.

  **Marketing**: `/datasets/bns` detail page, BNS flipped to "shipped" on the dataset index. Mainnet-only for v0; BNS-V1 historical data and subdomain resolution out of scope.

## 1.2.1

### Patch Changes

- f9eea00: Fix PoX-4 decoder showing as unhealthy during the long quiet windows between cycle-prep events. When the decoder catches up to tip with no pox-4 txs in range, it now advances the checkpoint to the latest canonical block (or bumps `updated_at` if already at tip) so the health endpoint's `checkpoint_recent` predicate stays true. Without this, the L2 decoder service container would flap to unhealthy status whenever no pox-4 calls had landed in the past 5 minutes — common given pox-4 activity is sparse outside cycle transitions.

## 1.2.0

### Minor Changes

- 1b7a5b3: Add PoX-4 transaction-result decoder (`l2.pox4.v1`). Reads canonical successful pox-4 contract calls from the local transactions table, decodes args + result via Clarity deserialization, writes to `pox4_calls`. Mainnet-only; forward-only ingestion (auto-seeds checkpoint to tip on first enable). Covers all 12 supported PoX-4 functions: stack-stx/extend/increase, delegate-stx, revoke-delegate-stx, delegate-stack-stx/extend/increase, stack-aggregation-commit/commit-indexed/increase, set-signer-key-authorization. Gated on `POX4_DECODER_ENABLED`.

## 1.1.0

### Minor Changes

- 4768a60: Add sBTC parquet publishers (events + token-events) under `stacks-datasets/mainnet/v0/sbtc/{events,token-events}/`. Single `SBTC_PUBLISHER_ENABLED` flag gates both. Manifest registry now exposes `sbtc-events` + `sbtc-token-events` slugs.

## 1.0.7

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.0.0

## 1.0.6

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@5.0.0
  - @secondlayer/stacks@2.0.1

## 1.0.5

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@2.0.0
  - @secondlayer/shared@4.1.1

## 1.0.4

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.0.0
  - @secondlayer/stacks@1.0.1

## 1.0.3

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`8f2d720`](https://github.com/ryanwaits/secondlayer/commit/8f2d72038c28aca7bd91efb4b0c93f72bac469d3), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8), [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64)]:
  - @secondlayer/shared@3.0.0
  - @secondlayer/stacks@1.0.0

## 1.0.3-alpha.0

### Patch Changes

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2)]:
  - @secondlayer/shared@3.0.0-alpha.0
  - @secondlayer/stacks@1.0.0-alpha.0

## 1.0.2

### Patch Changes

- Updated dependencies [[`ebea60d`](https://github.com/ryanwaits/secondlayer/commit/ebea60da47f6fd12d1052166aa929951f5a0cb2b), [`7567649`](https://github.com/ryanwaits/secondlayer/commit/756764942865fbcc6d98608861abfbda2e175a86), [`26c090c`](https://github.com/ryanwaits/secondlayer/commit/26c090ce6290ddc5cf42ea8b72e87e80c1a3e786), [`416f7c4`](https://github.com/ryanwaits/secondlayer/commit/416f7c4a53bcc7c96362f23c19e9b715622819d7), [`2605a4f`](https://github.com/ryanwaits/secondlayer/commit/2605a4fb3b558c942cddef2955709088f1c67450)]:
  - @secondlayer/shared@2.0.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50), [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01), [`696124e`](https://github.com/ryanwaits/secondlayer/commit/696124e115dc64d88eede394bbf422eb9a514849)]:
  - @secondlayer/shared@1.1.0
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

- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7), [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689), [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f)]:
  - @secondlayer/shared@1.0.0

## 0.4.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.12.0

## 0.4.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.11.0

## 0.4.1

### Patch Changes

- fix(subgraphs): expose resultHex in contract_call handler payload

  Adds `resultHex` (raw hex string) to the contract_call event payload so handlers can store the unmodified transaction result. Previously only the decoded Clarity object was available, causing `String(result)` to produce `[object Object]`.

  fix(indexer): normalize Hiro API function_args to hex strings

  Parser fallback now extracts `.hex` from `{hex,repr,name,type}` objects returned by the Hiro API, ensuring function_args are stored as hex strings consistently across all backfill sources.

## 0.4.0

### Minor Changes

- feat: add workflows support across packages

  - @secondlayer/sdk: add workflows client
  - @secondlayer/cli: add `sl workflows` commands
  - @secondlayer/mcp: add workflow tools for AI agents
  - @secondlayer/indexer: add tx repair script for missing function_args and raw_result

## 0.3.5

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.10.0

## 0.3.4

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.9.0

## 0.3.3

### Patch Changes

- Updated dependencies [[`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757)]:
  - @secondlayer/shared@0.8.0

## 0.3.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.7.0

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.6.0
  - @secondlayer/stacks@0.2.2

## 0.3.0

### Minor Changes

- 4b716bd: Rename "views" product to "subgraphs" across entire codebase. Package `@secondlayer/views` is deprecated in favor of `@secondlayer/subgraphs`. All types, functions, API routes, CLI commands, and DB tables renamed accordingly.

### Patch Changes

- Updated dependencies [4b716bd]
  - @secondlayer/shared@0.5.0

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.4.0
  - @secondlayer/stacks@0.2.0

## 0.2.0

### Minor Changes

- 04e4a49: Local-first block sourcing: tip-follower, integrity auto-backfill, and bulk-backfill try local DB before Hiro remote. Parser stores tx_index, API decode fallback now opt-in via ENABLE_TX_DECODE_FALLBACK.

### Patch Changes

- Updated dependencies [48e42ba]
- Updated dependencies [a070de2]
  - @secondlayer/shared@0.3.0
  - @secondlayer/stacks@0.1.0

## 0.1.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.4
  - @secondlayer/shared@0.2.3

## 0.1.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.3
  - @secondlayer/shared@0.2.2

## 0.1.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.2
  - @secondlayer/shared@0.2.1
