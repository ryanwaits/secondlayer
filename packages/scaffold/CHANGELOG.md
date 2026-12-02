# @secondlayer/scaffold

## 1.6.5

### Patch Changes

- 74ab90f: Subgraph, token, and trait scaffolds escape chain-derived strings and quote non-identifier keys, so Clarity names such as `is-ready?` produce valid code. Zero-argument functions get a `sender` column that matches their handler.
- Updated dependencies [4116846]
- Updated dependencies [0087bec]
  - @secondlayer/subgraphs@8.1.25
  - @secondlayer/stacks@7.2.3

## 1.6.4

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/stacks@7.0.0
  - @secondlayer/subgraphs@8.1.9

## 1.6.3

### Patch Changes

- Updated dependencies [ee0bb74]
  - @secondlayer/subgraphs@8.0.0

## 1.6.2

### Patch Changes

- Updated dependencies [fe0bdd7]
  - @secondlayer/subgraphs@7.0.0

## 1.6.1

### Patch Changes

- Updated dependencies [5897379]
  - @secondlayer/subgraphs@6.0.0

## 1.6.0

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

- Updated dependencies [bc2eae8]
- Updated dependencies [3a8267b]
  - @secondlayer/subgraphs@5.0.0

## 1.5.7

### Patch Changes

- Updated dependencies [d80f5f1]
- Updated dependencies [1026a01]
  - @secondlayer/subgraphs@4.3.4
  - @secondlayer/stacks@6.0.0

## 1.5.6

### Patch Changes

- 96a49d9: Print sources can declare a static `materialize` block (`{ from }` / `fromTx` / `fromBlock`) instead of a handler for 1:1 identity maps. Validate enforces materialize XOR handler, `from` keys ⊆ prints, and table/column existence. Runner and `probeHandlers` desugar materialize to inserts. Print-scaffold emits materialize (no `ctx.insert` handlers) for named topics.
- fd2e282: MCP subgraphs_scaffold prefers observed print-schema topics; falls back to SIP-010/009 token transfers then ABI contract_call. Token/trait scaffolds live in @secondlayer/scaffold (asset_identifier is text; optional balances via ctx.increment).
- Updated dependencies [27cb488]
- Updated dependencies [96a49d9]
- Updated dependencies [d27a2be]
- Updated dependencies [1d02c9e]
- Updated dependencies [bda7edb]
- Updated dependencies [2bf7dfe]
  - @secondlayer/subgraphs@4.2.0

## 1.5.5

### Patch Changes

- Updated dependencies [b1cad80]
- Updated dependencies [54decd0]
- Updated dependencies [0e443a3]
  - @secondlayer/stacks@5.0.0
  - @secondlayer/subgraphs@4.1.1

## 1.5.4

### Patch Changes

- Updated dependencies [6206048]
  - @secondlayer/stacks@4.0.0
  - @secondlayer/subgraphs@4.0.1

## 1.5.3

### Patch Changes

- Updated dependencies
  - @secondlayer/subgraphs@4.0.0

## 1.5.2

### Patch Changes

- Fix principal conversion in generated contract interfaces. A principal argument carrying more than one dot segment (`SP….token.extra`) was silently truncated to `SP….token` and called the wrong contract; it now throws. Contract names containing `_` are now accepted — they are legal Clarity, but the inlined validation regex rejected them, making those contracts unusable through generated code.

  Existing generated files keep the old behavior until `secondlayer generate` re-runs.

- Updated dependencies
  - @secondlayer/stacks@3.3.0

## 1.5.1

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/subgraphs@3.23.1

## 1.5.0

### Minor Changes

- 20db707: One codegen verb, and scaffolds that emit typed handlers.

  - **`sl codegen contracts | subgraph <file> | index | client <name> | prints <file>`** replaces six entry points under three verbs. Every subcommand takes `-o/--output`, and `--target` means the same thing with the same default (`kysely`) everywhere — previously `sl subgraphs codegen -o db.ts` wrote Prisma while the muscle-memory-identical `sl index codegen -o db.ts` wrote Kysely. The old paths keep working and print a deprecation notice; they retain their original defaults so existing scripts don't silently change output. They are removed in the next major.
  - **Scaffolds emit the `as const` ABI and reference it from the source**, so handlers read named, typed arguments (`event.input.tokenId`) instead of positional `event.args[0] as bigint`. The MCP scaffold inlines it in its single text blob. Both paths normalize the ABI first — emitting a raw one verbatim produced an `as const` that silently failed the `AbiContract` constraint and degraded typing without a word.
  - **Generated row types are aliases over the emitted schema** (`InferTableRow<typeof _schema…>`), not a second hand-written type map. The local map answered `uint` with `number` while the runtime client answered `bigint`: the generated interface did not compile against the client it shipped beside, and truncated `uint128` above 2^53. A new test pins that no generator maps `uint` to a JS `number`.
  - **The print scaffold honors `always_present`**, emitting `{ type, optional: true }` for fields not seen on every sampled event — it used to drop the flag while `--payloads` honored it, so the same schema produced two different answers about optionality. Generated files are stamped with the sample size and block range, because `prints` is inferred, not guaranteed.

### Patch Changes

- Updated dependencies [14e0968]
- Updated dependencies [0fa238a]
  - @secondlayer/stacks@2.21.0
  - @secondlayer/subgraphs@3.21.0

## 1.4.1

### Patch Changes

- b7d0b5b: Scaffolded handlers now read fields that exist on the payload. `generateSubgraphCode` emitted `event.<argName>`, which does not exist on any payload — every generated column silently inserted `undefined`. Contract-call handlers now read positional `event.args[i]` (typed `event.input.*` lands with ABI-carrying sources); print handlers read `event.data.<camelName>`. The MCP `scaffold_from_contract` tool also no longer treats `abi.maps` (define-map storage) as print-event topics — sources pinned to map names matched zero events forever. Scaffold emit paths are now regression-gated by a test that type-checks the generated source with tsc.
- Updated dependencies [a4a7699]
  - @secondlayer/subgraphs@3.20.0

## 1.4.0

### Minor Changes

- Generated contract interfaces now emit named per-function type aliases (`TokenTransferArgs`, `TokenTransferResult`), a `<Contract>Types` bundle, and brand the ABI const with `TypedAbi<typeof abi, Types>` so `getContract` surfaces the aliases in hovers and errors. Method signatures use the aliases for the object-form overload.

  Fixes: generated imports now target real `@secondlayer/stacks` subpaths (`/clarity`, `/utils`) — the previous root imports of `Cl`/`validateStacksAddress` did not resolve; map accessors no longer call `.toString('hex')` on `serializeCV`'s already-hex result.

### Patch Changes

- Updated dependencies
- Updated dependencies [bb550ea]
  - @secondlayer/stacks@2.11.0
  - @secondlayer/subgraphs@3.19.6

## 1.3.0

### Minor Changes

- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

### Patch Changes

- Updated dependencies [ab8360d]
- Updated dependencies [05b1b12]
  - @secondlayer/subgraphs@3.14.0

## 1.2.0

### Minor Changes

- 5cc0823: Make generated contract-state readers point at your own node, configurably. Each generated map/var/constant reader now accepts `{ apiUrl }` and honors `STACKS_NODE_RPC_URL`, with precedence `apiUrl > STACKS_NODE_RPC_URL > network default` (the public API default is kept for zero-config use). Repoint the CLI's mainnet/testnet ABI fetch off the platform-dead `/api/node` proxy to the SecondLayer contract registry (`/v1/contracts/:id?include=abi`), which works in prod.

## 1.1.0

### Minor Changes

- 8866c4e: Add `generate_contract_interface` — generate a typed TypeScript contract client (typed methods + map/var/constant readers) from a deployed contract's ABI (fetched from the registry). The interface generator and its shared Clarity codegen utils (clarity-conversion, type-mapping, generator-helpers) now live in `@secondlayer/scaffold` and are consumed by both the CLI (`sl generate`, via re-export shims — no behavior change) and the new MCP tool, single-sourcing the logic.
- ac68f8d: Add `scaffold_from_trait` — generate a deploy-ready subgraph that indexes every contract conforming to a SIP trait (sip-009 → nft_transfer source, sip-010/sip-013 → ft_transfer), no specific contract needed. The trait-scoped generator now lives in `@secondlayer/scaffold` as `generateTraitSubgraph`, single-sourced so the CLI `sl subgraphs scaffold --trait` and the MCP `scaffold_from_trait` tool emit identical output.

## 1.0.7

### Patch Changes

- aa9fe86: Add a package README for the npm listing.

## 1.0.6

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/subgraphs@3.2.1

## 1.0.5

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@3.0.0

## 1.0.4

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@2.0.0

## 1.0.3

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@1.3.3

## 1.0.2

### Patch Changes

- Remove workflow residuals from scaffold output; add regression test.

- Updated dependencies []:
  - @secondlayer/subgraphs@1.1.0

## 1.0.1

### Patch Changes

- Updated dependencies [[`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6), [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8)]:
  - @secondlayer/subgraphs@1.0.0

## 1.0.1-alpha.0

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@1.0.0-alpha.0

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

- [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Introduce `@secondlayer/scaffold`: single home for browser-safe code generation. Hosts the existing `generateSubgraphCode` (moved out of MCP, deduped from `apps/web`) plus a new `generateWorkflowCode` that emits compilable `defineWorkflow()` source from a typed intent (event/stream/schedule/manual trigger, ordered steps, optional delivery target).
  - `@secondlayer/workflows/templates`: six seed templates (`whale-alert`, `mint-watcher`, `price-circuit-breaker`, `daily-digest`, `failed-tx-alert`, `health-cron`), each a compilable source string with `id`, `name`, `description`, `category`, `trigger`, and `prompt`. Helpers `getTemplateById` and `getTemplatesByCategory` mirror the subgraph templates API.
  - MCP: new `workflows_scaffold` (typed codegen), `workflows_template_list`, and `workflows_template_get` tools. The `secondlayer://templates` resource now returns both subgraph and workflow templates tagged with a `kind` discriminator.

### Patch Changes

- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883)]:
  - @secondlayer/workflows@1.0.0
  - @secondlayer/subgraphs@0.11.6
