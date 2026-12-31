# @secondlayer/cli

## 24.10.4

### Patch Changes

- 1761f45: Retry HTTP 429 in `IndexHttpClient`, deduplicate `walkTargets()` per `(eventType, contractId)`, use `order=desc` for recent `contract_call` tests, eliminate root `@secondlayer/subgraphs` DB-import side effects under `bun test`, and update the blank subgraph starter comment to `ctx.upsert()`.
- Updated dependencies [1761f45]
  - @secondlayer/shared@23.7.4
  - @secondlayer/subgraphs@9.0.1

## 24.10.3

### Patch Changes

- Updated dependencies [0de32e7]
  - @secondlayer/subgraphs@9.0.0
  - @secondlayer/sdk@21.7.2

## 24.10.2

### Patch Changes

- 6bb5113: Run repair-mode, shared-tier cross-block read (`ctx.findOne`/`ctx.findMany`), and `--tip-first` replayability gates during `subgraphs deploy --dry-run`, and invoke `tsc --noEmit -p <tsconfig.json>` for `--strict` when a project `tsconfig.json` is present.
- abee72c: Persist derived contract ABIs inside `subgraphs test` cassettes so `--offline` replays without network calls, and display `increment`/`upsert`/`update` operations alongside FT/NFT/STX IN keys in `subgraphs preview`.
- 9e5a74e: Surface API `details.hint` on `AuthError`, add hosted guidance to loopback transport errors (including Streams), distinguish trial/invalid/missing credentials in `secondlayer whoami`, make `context` and `doctor` diagnostics hosted-aware, and add `--asset-identifier` and `--fields` parity to `secondlayer index ft-transfers` (plus `--fields` on `nft-transfers` and `events`).
- d1fee20: Emit nested `{ tuple: { ... } }` print schemas in `subgraphs create` / `add --from-contract`, fall back to contract ABI sources (SIP-010, SIP-009, or public `contract_call` functions) in `subgraphs add` when a contract has no print events, omit nested `package.json` generation in `subgraphs scaffold` inside existing projects, support `order` (`asc` | `desc`) on `index.contractCalls.list`, clarify `ctx.upsert` `uniqueKeys` JSDoc, and replace the ES private `#code` field on `BaseError` so emitted `.d.ts` files compile without `skipLibCheck`.
- Updated dependencies [9e5a74e]
- Updated dependencies [0a89f83]
- Updated dependencies [f1d8990]
- Updated dependencies [d1fee20]
- Updated dependencies [7c0e15b]
  - @secondlayer/shared@23.7.3
  - @secondlayer/sdk@21.7.1
  - @secondlayer/subgraphs@8.8.3
  - @secondlayer/stacks@7.4.3

## 24.10.1

### Patch Changes

- b0a0043: Use `resolveHostedAuth()` in `StacksApiClient` so `SECONDLAYER_API_KEY` works without a browser login session and omit empty `Bearer` headers on keyless loopback requests.

## 24.10.0

### Minor Changes

- cad0c99: Add single-subgraph read-only API keys (`allowed_subgraph` column and `--subgraph <name>` flag on `secondlayer keys create`).

### Patch Changes

- Updated dependencies [5400e26]
- Updated dependencies [cad0c99]
  - @secondlayer/subgraphs@8.8.1
  - @secondlayer/shared@23.7.0

## 24.9.0

### Minor Changes

- 121939d: Catch uncaught CLI errors cleanly without raw stack traces, accept stored login sessions on hosted subgraphs and webhooks commands, allow zero-env `subgraphs create --from-contract` via the public print-schema route, and emit JSON on `subgraphs delete --json` 404s.
- 9f23f4f: Add `--dedicated` flag to `secondlayer subgraphs deploy` and `placement` option on `subgraphs.deploy(...)` to request dedicated per-account stack placement (`?placement=dedicated`), and format shared-tier limit errors (`SHARED_SUBGRAPH_LIMIT`, `SHARED_BACKFILL_LIMIT`, `SHARED_PURE_HANDLER_REQUIRED`) with a `--dedicated` next-step hint.

### Patch Changes

- Updated dependencies [9f23f4f]
- Updated dependencies [4442649]
- Updated dependencies [12d3cd6]
  - @secondlayer/sdk@21.7.0
  - @secondlayer/subgraphs@8.8.0
  - @secondlayer/shared@23.6.0

## 24.8.0

### Minor Changes

- 21cc0ca: Single-contract call, map and variable sources are typed in the editor without an `abi` or casts. `subgraphs test` and `subgraphs dev` write the fetched ABIs to `secondlayer-abis.d.ts` beside the subgraph file, and `@secondlayer/subgraphs` reads them through the new `ContractAbis` interface.

### Patch Changes

- Updated dependencies [21cc0ca]
- Updated dependencies [6bb07e1]
- Updated dependencies [7e085b6]
- Updated dependencies [c716b64]
- Updated dependencies [dec125e]
- Updated dependencies [d7a36b8]
- Updated dependencies [a029999]
- Updated dependencies [d1105cd]
- Updated dependencies [43be90d]
  - @secondlayer/subgraphs@8.7.0
  - @secondlayer/shared@23.5.2
  - @secondlayer/stacks@7.4.0
  - @secondlayer/verify@0.6.9

## 24.7.1

### Patch Changes

- 1fdf60f: `bootstrap` and `repair` now fill `state_write_principals` for the `state_writes` heights they load, and clear it for the heights they replace.
- Updated dependencies [f6a709e]
- Updated dependencies [24e05d9]
  - @secondlayer/shared@23.5.0
  - @secondlayer/sdk@21.3.0

## 24.7.0

### Minor Changes

- 4008155: `secondlayer verify block latest` proves the chain tip minus 3 blocks, read from the API's keyless `/v1/proofs/tip` (or from `--node`).

### Patch Changes

- 46289fa: `sl codegen prints` types `where: { action }` sources as runtime sees them: `topic: 'print'` with the `action` literal first in `data`, one group per source. Exports `topicsForPrintSource`, `isActionGroup`, `ACTION_PRINT_TOPIC` and `PrintSourceSelector`.
- f4a3ff2: Webhooks gain the pause reason `plan` and the health `paused_plan`: a hosted webhook that reads contract state pauses when the account's Contract state plan ends. A plan pause is never counted as a down receiver. Shared adds `pauseStateWebhooksForPlan` and `accounts.plan_lapse_pending_at`. The SDK doctor reports the `plan` issue with the resubscribe and resume steps, and the CLI names it.
- Updated dependencies [46289fa]
- Updated dependencies [f4a3ff2]
- Updated dependencies [09a59cb]
  - @secondlayer/subgraphs@8.6.0
  - @secondlayer/shared@23.4.0
  - @secondlayer/sdk@21.2.0

## 24.6.0

### Minor Changes

- 79e6936: Hosted webhooks and subgraphs on contract state need the Contract state plan: exports `STATE_TRIGGER_TYPES` and `hasStateTrigger`, the SDK throws `ContractStatePlanRequiredError` on the 402, and the CLI prints the upgrade link.
- 6c4a228: Print schemas group prints by `action` when the tuple has no `topic`, and each entry carries `discriminant: "topic" | "action"`. `subgraphs create --from-contract` writes typed `where: { action }` sources for those contracts instead of a catch-all table.

### Patch Changes

- Updated dependencies [79e6936]
- Updated dependencies [6c4a228]
  - @secondlayer/shared@23.3.0
  - @secondlayer/sdk@21.1.0
  - @secondlayer/subgraphs@8.5.0

## 24.5.1

### Patch Changes

- 017c432: `subgraphs create` run inside `subgraphs/` writes there instead of `subgraphs/subgraphs/`, and its next step is `subgraphs test --recent 25`.
- Updated dependencies [bec5279]
  - @secondlayer/subgraphs@8.4.1

## 24.5.0

### Minor Changes

- 9cfba4c: Archive blocks, transactions and events are free and need no account. `state_writes` partitions need the Contract state plan: other accounts get 402 `contract_state_plan_required`, and `secondlayer bootstrap` and `repair` skip them with one line. The SDK drops `archive.quote()` and its price fields, and `archive.fetch()` works without a key. The CLI stops quoting, prices and credit hints for archive fetches. The unused `archive_fetches` table and its types are removed from `@secondlayer/shared`.

### Patch Changes

- Updated dependencies [9cfba4c]
- Updated dependencies [7cc96c2]
  - @secondlayer/shared@23.1.0
  - @secondlayer/sdk@21.0.0

## 24.4.1

### Patch Changes

- Updated dependencies [b908b4a]
- Updated dependencies [142e82c]
- Updated dependencies [e8bd9bf]
- Updated dependencies [1fe93fb]
  - @secondlayer/shared@23.0.0
  - @secondlayer/subgraphs@8.4.0
  - @secondlayer/sdk@20.6.1

## 24.4.0

### Minor Changes

- e1652ee: Account keys carry a scope (`read-only`, `builder` or `admin`) and an optional monthly spend cap. `secondlayer keys create --scope read-only --cap 25` makes one, and `keys list` shows both. A key past its own cap answers `402 key_spend_cap_reached`, which `BillingPausedError` now recognizes; other keys on the account keep working.
- 29a7a3d: `POST /v1/webhooks/simulate` runs chain triggers over up to 1,000 past blocks with the live matcher and returns the `chain.<type>.apply` envelopes they would have produced, without creating a webhook or sending anything. `sl.webhooks.simulate()` and `secondlayer webhooks simulate --trigger <json> [--from <h> --to <h> | --recent <n>] [--limit <n>] [--json]` call it. `@secondlayer/subgraphs/runtime/simulate` exports the matcher run, and `@secondlayer/shared/schemas/webhooks` exports the request schema and result types.

### Patch Changes

- 1155626: `@secondlayer/bundler` and `@secondlayer/scaffold` now ship inside `@secondlayer/subgraphs` as the `./bundler` and `./scaffold` subpaths, with the same exports. The standalone packages are no longer published. `secondlayer subgraphs scaffold --functions` now uses the shared scaffold, so registry-shaped ABIs are normalized before they are emitted.
- 243a4f9: Credit packs now include $250 and $500, for `secondlayer credits buy --pack` and `secondlayer credits refill --pack`. Auto-refill checks every 2 minutes and retries a declined card once before turning off.
- Updated dependencies [c309cbf]
- Updated dependencies [1155626]
- Updated dependencies [962f4a3]
- Updated dependencies [243a4f9]
- Updated dependencies [e1652ee]
- Updated dependencies [29a7a3d]
  - @secondlayer/shared@22.1.0
  - @secondlayer/subgraphs@8.3.0
  - @secondlayer/sdk@20.6.0

## 24.3.1

### Patch Changes

- 3637efd: The `secondlayer` skill drops `dash` and the generated reference prose. It points at the docs pages and package `AGENTS.md` files instead.
- Updated dependencies [3637efd]
  - @secondlayer/shared@22.0.0
  - @secondlayer/sdk@20.5.6
  - @secondlayer/subgraphs@8.2.1

## 24.3.0

### Minor Changes

- 2ac6a9d: `subgraphs deploy`, `status`, `test`, `preview`, `create`, `reindex`, `backfill`, `stop`, `delete` and `webhooks create` take `--json`. `subgraphs test` takes `--recent <n>`, reports handler errors and determinism, and tests state sources without a block range. `webhooks test --post` no longer needs a signing secret, `context` reads `SECONDLAYER_API_KEY`, and install and type-check use your package manager.

### Patch Changes

- Updated dependencies [3cd24df]
- Updated dependencies [ec33088]
- Updated dependencies [c4ef41d]
- Updated dependencies [c4ef41d]
  - @secondlayer/shared@21.0.4
  - @secondlayer/subgraphs@8.2.0
  - @secondlayer/verify@0.6.8

## 24.2.5

### Patch Changes

- 2e6e8fd: `config set` reads the stored config without environment overrides and writes it atomically through a temp file and rename. Session writes use a unique temp file so concurrent writers in one process cannot collide.
- cd31c83: Prevent `INSTANCE_TOKEN` from being sent to hosted `api.secondlayer.tools` and enforce directory containment on restore manifest file paths.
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
- Updated dependencies [1e6c0f7]
  - @secondlayer/shared@21.0.2
  - @secondlayer/sdk@20.5.5
  - @secondlayer/subgraphs@8.1.25
  - @secondlayer/scaffold@1.6.5
  - @secondlayer/stacks@7.2.3
  - @secondlayer/verify@0.6.7

## 24.2.4

### Patch Changes

- 0a8f7f9: `sl repair` rejects `--to-block` below `--from-block`, matching `sl verify` and `sl archive quote`.

## 24.2.3

### Patch Changes

- c8a2eae: Point the README's docs link at the consolidated Subgraphs page.
- Updated dependencies [c8a2eae]
- Updated dependencies [c8a2eae]
- Updated dependencies [c8a2eae]
- Updated dependencies [7c197dc]
  - @secondlayer/sdk@20.5.3
  - @secondlayer/shared@21.0.1
  - @secondlayer/subgraphs@8.1.23

## 24.2.2

### Patch Changes

- 4d936ab: `vm_events` rows are keyed to their transaction by `(block_height, tx_index)`. `VmEventsTable` drops `tx_id` and `created_at` and gains `tx_index`; public Index and Streams rows still return `tx_id` and `tx_index`.
- Updated dependencies
- Updated dependencies [61f2a1b]
- Updated dependencies [61f2a1b]
- Updated dependencies [4d936ab]
  - @secondlayer/shared@21.0.0
  - @secondlayer/subgraphs@8.1.22
  - @secondlayer/sdk@20.5.2

## 24.2.1

### Patch Changes

- cf37cd2: Restrict browser launch URLs to `https:` (or loopback `http:`) and avoid `cmd.exe` shell parsing on Windows.
- Updated dependencies [489bc9e]
- Updated dependencies [b8f416c]
- Updated dependencies [2d0d724]
- Updated dependencies [3861f9b]
- Updated dependencies
  - @secondlayer/shared@20.0.0
  - @secondlayer/stacks@7.2.2
  - @secondlayer/subgraphs@8.1.21
  - @secondlayer/sdk@20.5.1

## 24.2.0

### Minor Changes

- c9c63b1: Add `keys create [--name <name>]` and `keys revoke <ref>`. `create` prints the new secret once. `revoke` asks first (`-y` skips; a non-TTY without `-y` exits 1) and warns when the key was your CLI login or `SECONDLAYER_API_KEY`.

### Patch Changes

- Updated dependencies [ec129fd]
- Updated dependencies [ec129fd]
- Updated dependencies [ec129fd]
  - @secondlayer/bundler@0.7.4
  - @secondlayer/shared@19.2.0
  - @secondlayer/subgraphs@8.1.17

## 24.1.2

### Patch Changes

- 3bd52dc: `sl verify --counts` and `sl repair` count child rows with a plain count instead of building a range digest, so busy ranges no longer hit Postgres's 1 GB string limit.
- Updated dependencies [3bd52dc]
  - @secondlayer/shared@19.1.1

## 24.1.1

### Patch Changes

- be2a69b: Describe Index as decoded, Streams as exactly what the node emitted, and the five VM types as contract state.
- Updated dependencies [be2a69b]
  - @secondlayer/sdk@20.1.1

## 24.1.0

### Minor Changes

- 64d6488: `index events` takes the contract state types (`nested_contract_call`, `var_set`, `map_set`, `map_insert`, `map_delete`) with `--function-name`, `--caller`, `--map`, `--var-name` and `--tx-id`, and `streams events` / `streams consume` take `--clock vm` for contract state in block order.

## 24.0.3

### Patch Changes

- Updated dependencies [2cd6b34]
- Updated dependencies [22c0320]
- Updated dependencies [e7cde08]
  - @secondlayer/stacks@7.2.0
  - @secondlayer/shared@19.0.0
  - @secondlayer/sdk@20.0.0
  - @secondlayer/subgraphs@8.1.15

## 24.0.2

### Patch Changes

- Updated dependencies [edd8a2d]
- Updated dependencies [4d2c815]
- Updated dependencies [e68a8e5]
- Updated dependencies [850de0b]
- Updated dependencies [7cec65b]
  - @secondlayer/shared@18.0.0
  - @secondlayer/subgraphs@8.1.12
  - @secondlayer/sdk@19.0.2

## 24.0.1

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

## 24.0.0

### Major Changes

- ae54b39: Remove the dedicated PoX-4 decoder and `/v1/index/stacking`. The SDK drops `index.stacking` and its `IndexStackingAction`/`Stacking*` types, the CLI drops `secondlayer index stacking`, and shared drops `isPox4DecoderEnabled`, the `POX4_DECODER_ENABLED` flag and the `pox4_calls` table types (migration 0206 drops the table). pox-4 is retired; read its history from `/v1/index/contract-calls?contract_id=SP000000000000000000002Q6VF78.pox-4` or Streams filtered by that `contract_id`.

### Patch Changes

- Updated dependencies [ae54b39]
- Updated dependencies [e30852f]
  - @secondlayer/sdk@18.0.0
  - @secondlayer/shared@17.0.0
  - @secondlayer/subgraphs@8.1.10

## 23.5.3

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/shared@16.0.0
  - @secondlayer/stacks@7.0.0
  - @secondlayer/sdk@17.0.0
  - @secondlayer/subgraphs@8.1.9
  - @secondlayer/scaffold@1.6.4
  - @secondlayer/verify@0.6.4

## 23.5.2

### Patch Changes

- e0ca3bd: An account's `email` is typed `string | null` (an account minted before sign-up has none). `login` names such an account by its id, and `ContextAccount.email` in the SDK and the MCP `account_whoami` result can be null.
- c6711d3: One bad or email-less login no longer wipes every saved login: the session file is read slot by slot, a session is validated before it is written, and an account with no email is a valid login. Config and session files now resolve the same home directory (`HOME` first).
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

## 23.5.1

### Patch Changes

- 6d20962: `credits refill` help says changing auto-refill needs a signed-in session, not an API key.
- Updated dependencies [cd9d3c7]
- Updated dependencies [c86c54a]
  - @secondlayer/shared@15.3.2
  - @secondlayer/sdk@16.3.2

## 23.5.0

### Minor Changes

- bab6973: One account credential resolver across the CLI and MCP server: `resolveIdentity` and `resolveAccountUrl` are exported from the SDK. When both `SECONDLAYER_API_KEY` and a saved `secondlayer login` session exist, the key now wins everywhere. Previously credits, keys and `whoami` preferred the session while webhooks and subgraphs preferred the key, so one terminal could act on two accounts. Unset the key to act as the logged-in account. `login`, `logout`, `keys` and every authed command now share one session slot keyed by the account URL; a session saved under another hosted URL is adopted into it on first read and the old entry is left in place. The MCP server reads the account URL from `SL_CREDITS_API_URL` (or the older `ARCHIVE_OPS_API_URL`), the same as the CLI.

  `secondlayer subgraphs dev` no longer overlaps deploys: saves during a deploy collapse into one re-run after it settles. `secondlayer subgraphs status --watch` now exits non-zero with the reason when the subgraph is in `error` or paused for billing, instead of polling forever.

### Patch Changes

- 58fb8ef: Subgraph status is now one state machine (`active`, `reindexing`, `error`) with a database CHECK. A halted subgraph stays `error` until a redeploy or a reindex: live commits and a running reindex no longer undo it. A reorg now reaches a subgraph that is mid-reindex and rewinds rows past the fork. A billing pause is `billingPausedCode` on the subgraph summary and health (it no longer lives in `lastError`), and a subgraph halted after repeated block failures says so in `lastError`. `syncState` (`@secondlayer/shared/schemas`) is the one derivation of synced, catching up, reindexing and error. The unused `paused` status and `expires_at` column are removed.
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

## 23.4.3

### Patch Changes

- 62f2185: A read refused with `402 { error: "rows_limit_reached" }` (a signed-out docs key that has read its 100,000 rows) now raises `BillingPausedError` with that code, like the other billing refusals, instead of a plain 402. The CLI's hint for it points at making a lasting key instead of adding credits.
- Updated dependencies [62f2185]
  - @secondlayer/shared@15.2.1

## 23.4.2

### Patch Changes

- 2f02560: Require `@secondlayer/verify` 0.6.3 or later, which rejects MARF proofs with an extra leaf step.
- Updated dependencies [2f02560]
  - @secondlayer/subgraphs@8.0.4

## 23.4.1

### Patch Changes

- `logout` no longer warns `Server logout failed (VALIDATION_ERROR)` when the saved login is a key from `login --with-token`: it removes the key from this machine and says the key stays active. The deploy warning for a genesis backfill now names a `startBlock` set in the file instead of saying there is none.
- Updated dependencies
  - @secondlayer/subgraphs@8.0.2

## 23.4.0

### Minor Changes

- 4936559: `subgraphs deploy` no longer needs `@secondlayer/subgraphs` installed next to the file, and no longer blocks on an uncommitted source file: it warns instead. `--allow-uncommitted` now just silences that warning.

### Patch Changes

- 51f7f6c: `callContract` and the multisig client's `callContract` take `args`, like `readContract` and `simulateCall`. `functionArgs` still works and is deprecated. New `verifyMessage({ message, signature, publicKey })`; `verifyMessageSignature` is deprecated.
- Updated dependencies [51f7f6c]
- Updated dependencies [7847c03]
  - @secondlayer/stacks@6.6.0

## 23.3.0

### Minor Changes

- 9854ab9: `secondlayer devnet connect` now runs the one-box Secondlayer runtime, the same image as the self-host compose, and pulls it before starting. Webhooks and decoded Index reads now work on devnet, deliveries are signed with a local dev key, and the stack runs on Apple Silicon. `devnet logs` services are now `secondlayer` and `postgres`.

### Patch Changes

- Updated dependencies [9854ab9]
  - @secondlayer/shared@15.0.1

## 23.2.1

### Patch Changes

- f7bb7aa: When a saved login is rejected, the error now says so and points to `secondlayer login`, instead of suggesting `SECONDLAYER_API_KEY`, which a saved login overrides.

## 23.2.0

### Minor Changes

- 4bfb877: An `sk-sl_*` key passed as `apiKey` selects the hosted API, and any other explicit key stays local, so an instance token is never sent to the hosted API. The CLI now follows the same rule as the SDK and MCP. An asleep stack's 503 is not `retryable`, and the CLI says how to start it. MCP tools reject unknown arguments instead of dropping them.

### Patch Changes

- Updated dependencies [4bfb877]
  - @secondlayer/sdk@16.2.0

## 23.1.0

### Minor Changes

- aeb66b8: Add `keys list` and `keys rotate`. Rotating the key your CLI login uses saves the new key.

## 23.0.0

### Major Changes

- 7988cee: Config now stores only `network`, and `config set` rejects other keys. Remove `SL_API_PORT`, `SL_INDEXER_PORT`, `SL_DATA_DIR` and the `SL_PLATFORM_API_URL` alias, the `whoami` project field, and `chainIdValid` from `doctor --json`.

### Patch Changes

- Updated dependencies [910c35a]
- Updated dependencies [ae074dd]
  - @secondlayer/sdk@16.0.0
  - @secondlayer/shared@15.0.0
  - @secondlayer/subgraphs@8.0.1

## 22.3.4

### Patch Changes

- Updated dependencies [ee0bb74]
  - @secondlayer/subgraphs@8.0.0
  - @secondlayer/bundler@0.7.3
  - @secondlayer/scaffold@1.6.3
  - @secondlayer/sdk@15.5.2

## 22.3.3

### Patch Changes

- 5c751ea: Load typescript from node_modules instead of bundling it: smaller dist, no build-machine path in the published CLI. Scaffolded subgraphs set a start block, and deploy warns when there is none.
- 620be24: Package homepages, keywords and descriptions point at the docs.
- Updated dependencies [620be24]
- Updated dependencies [a04c854]
  - @secondlayer/sdk@15.5.1
  - @secondlayer/verify@0.6.1
  - @secondlayer/subgraphs@7.7.3
  - @secondlayer/stacks@6.5.3

## 22.3.2

### Patch Changes

- API: `?limit=` is validated the same way on every index and streams read; malformed values like `10abc`, `1.5` or `1e3` now return 400 instead of being coerced. CLI, MCP and shared: key and credits hints link to `/account/keys` and `/account/credits` again.
- Updated dependencies
  - @secondlayer/shared@14.0.2

## 22.3.1

### Patch Changes

- 524db11: Hints point at the Account page sections (/account#keys, /account#usage) instead of the old pages.
- This change was reverted in source on 2026-10-23. The version stays published on npm; the next release ships the earlier links again.
- Updated dependencies [524db11]
  - @secondlayer/shared@14.0.1

## 22.3.0

### Minor Changes

- e2c8ec7: `--order <asc|desc>` on `index events`, `index ft-transfers` and `index nft-transfers`; `desc` reads newest first.

### Patch Changes

- Updated dependencies [01c40f8]
  - @secondlayer/sdk@15.5.0

## 22.2.2

### Patch Changes

- d4a322f: A 402 now links to adding credits (or raising the spend cap) instead of printing a bare `insufficient_credits`.

## 22.2.1

### Patch Changes

- Updated dependencies [d990835]
- Updated dependencies [47f4aa7]
- Updated dependencies [53a8012]
  - @secondlayer/shared@14.0.0
  - @secondlayer/stacks@6.5.1
  - @secondlayer/sdk@15.4.2
  - @secondlayer/subgraphs@7.7.1

## 22.2.0

### Minor Changes

- c2c008e: `secondlayer bootstrap`, `verify` and `repair` handle the `state_writes` archive dataset: bootstrap loads it after blocks, `verify --counts` checks it, and repair rewrites a fixed height's state writes with its block. Archives without `state_writes` behave as before.

### Patch Changes

- Updated dependencies [c2c008e]
- Updated dependencies [c2c008e]
  - @secondlayer/sdk@15.4.1
  - @secondlayer/shared@13.14.0

## 22.1.0

### Minor Changes

- 14f0af8: `sl verify` lists the exact diverging heights per range and a repair command for each range

## 22.0.1

### Patch Changes

- `secondlayer login` checks a saved login with the server and signs in again when it was revoked or expired, a revoked key says "Your saved login was revoked", and the login prompt says the one-time code is for checking in the browser, not copying.

## 22.0.0

### Major Changes

- f312886: `login` and `logout` always sign you in and out of your Secondlayer account; `--credits` is gone, since one account and one credit balance cover rows, your hosted stack and archive fetches. Browser `login` now signs the machine in with a session, like `login --email`, instead of saving an API key, so the Keys tab only lists keys you made. Credit and archive messages say "credits" and point at `secondlayer login`.

## 21.3.0

### Minor Changes

- c655fd2: `login` signs in through your browser: it shows a short code, opens secondlayer.tools, and saves an API key named after the machine once you approve. `login --email` keeps the emailed-code sign-in.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@13.7.0

## 21.2.0

### Minor Changes

- d95acd3: `secondlayer credits usage` shows rows delivered per day (free vs paid) and by source for the last 30 days.

## 21.1.1

### Patch Changes

- 1b8999a: `print_event` triggers and subgraph print sources take `where`: equality on top-level keys of the decoded print tuple, spelled as the contract prints them (`where: { signer: [...] }`). An array is any-of (max 20), keys AND (max 10). Values match the field's JSON form: principals `SP…`, uints as decimal strings, bools `"true"`/`"false"`, buffers `0x…`.

  print_event `topic` now filters; before, it was ignored on webhooks and you received every print from the contract. (Production check at release prep: 0 active webhooks set `topic` on a `print_event` trigger.)

  `deserializeCV` builds principals straight from their bytes instead of re-validating the address it just encoded, roughly halving decode time for principal-heavy values.

- Updated dependencies [dc1ad0c]
- Updated dependencies [1b8999a]
- Updated dependencies [80595ce]
- Updated dependencies [6df9804]
  - @secondlayer/subgraphs@7.2.0
  - @secondlayer/shared@13.1.0
  - @secondlayer/stacks@6.4.0
  - @secondlayer/sdk@15.1.0

## 21.1.0

### Minor Changes

- Deploy fails when a map or variable write source names a map or variable its contract does not define; `verify` names the target the archive has no digests for

### Patch Changes

- Updated dependencies [7b30d57]
- Updated dependencies
- Updated dependencies [318bffb]
  - @secondlayer/stacks@6.3.0
  - @secondlayer/subgraphs@7.1.0
  - @secondlayer/verify@0.6.0

## 21.0.0

### Major Changes

- 535cfbd: Remove `secondlayer setup` and `secondlayer uninstall`. Self-host runs from `docker/oss` with `docker compose`; `init`, `observer`, `bootstrap` and `verify` cover the steps around it. Stop the stack with `docker compose down`.

### Patch Changes

- Updated dependencies [535cfbd]
- Updated dependencies [ee66b19]
  - @secondlayer/shared@13.0.0
  - @secondlayer/sdk@15.0.3
  - @secondlayer/subgraphs@7.0.4

## 20.1.2

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.
- Updated dependencies
  - @secondlayer/sdk@15.0.2
  - @secondlayer/shared@12.1.2
  - @secondlayer/stacks@6.2.2
  - @secondlayer/subgraphs@7.0.3
  - @secondlayer/verify@0.5.4

## 20.1.1

### Patch Changes

- 008ad3b: Self-host compose runs stacks-node 4.0.5 (block-production fixes; chainstate from 4.0.x carries over).
- Updated dependencies [e7f44a9]
- Updated dependencies [f617184]
- Updated dependencies [eb522f5]
- Updated dependencies [cbe0950]
- Updated dependencies [7e873a2]
- Updated dependencies [69dc928]
  - @secondlayer/sdk@15.0.1
  - @secondlayer/shared@12.1.1
  - @secondlayer/stacks@6.2.1
  - @secondlayer/subgraphs@7.0.2
  - @secondlayer/verify@0.5.3

## 20.1.0

### Minor Changes

- d3392ab: Add `index runes` (list, get, balances, activity) and `--chain bitcoin` on `streams events`, `by-tx`, `consume` and `reorgs`.

## 20.0.1

### Patch Changes

- 42a9138: Check a block in your browser on the Verify page and the verification docs. `verifyBlock` takes `onStep` to report each link as it passes, and `describeLinks` turns a result into per-link lines and a verdict. `secondlayer verify block` renders through it, output unchanged.
- Updated dependencies [42a9138]
  - @secondlayer/verify@0.5.0
  - @secondlayer/subgraphs@7.0.1

## 20.0.0

### Major Changes

- fe0bdd7: Webhooks fire on chain events only. Subgraph-row webhooks, their filter, row replay and the receiver scaffolder are removed; see /docs/subgraphs/reading#react-to-your-rows.

### Patch Changes

- Patch dependency advisories: MCP TypeScript SDK 1.32 (OAuth client could send credentials to a server-chosen authorization server) and smol-toml 1.9 (quadratic-time parse).
- d0555af: Subgraph table reads return `next_cursor` on every page that has rows, `null` only when empty; tail with `cursor = next_cursor ?? cursor`. `secondlayer verify subgraph --replay` stops paging on a short page.
- Updated dependencies [fe0bdd7]
- Updated dependencies [d0555af]
  - @secondlayer/shared@12.0.0
  - @secondlayer/subgraphs@7.0.0
  - @secondlayer/sdk@15.0.0
  - @secondlayer/bundler@0.7.1
  - @secondlayer/scaffold@1.6.2

## 19.4.3

### Patch Changes

- eb1a344: `verify block` works without a configured key.
- Updated dependencies [eb1a344]
  - @secondlayer/verify@0.4.0
  - @secondlayer/subgraphs@6.6.2

## 19.4.2

### Patch Changes

- 379ed53: `login` and `logout` show in `--help`. The archive credits errors already point at `secondlayer login --credits`.

## 19.4.1

### Patch Changes

- d15a615: Archive credits errors name the account key first.
- Updated dependencies [61e6a8d]
  - @secondlayer/sdk@14.5.1
  - @secondlayer/shared@11.24.1

## 19.4.0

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

- 680401a: `verifyBlock` checks a block's transactions and names its writes by default.

  - verify: new `txs` link between `signatures` and `witness`: every transaction in the block body parses, and the txids hash to the header's tx merkle root (`tx-root-mismatch` otherwise). `result.transactions` holds `{ txid, raw }` per transaction. Epoch 2.x blocks, and a source that serves the header only, skip it with a note. `txMerkleRoot` and `blockTransactions` are exported.
  - verify: **new default.** The diff's writes are always named from the source's `getStateWrites` when it has any; `SecondlayerProofSource` now reads them from the free, rate-limited `/v1/proofs/writes/{height}` instead of the metered `/v1/index/state-writes`. A source with no writes for the block (404 or empty, as on the hosted API until its node delivers `state_writes`) or one that errors leaves the diff proven but unnamed with a note, never a failure. `result.writes` holds the named rows; each named `diff.writes` entry carries its proven `value`. `rows: true` now only adds the metered `vm_events` check.
  - verify: `BlockVerification` also reports the authenticated header's `blockHash`, `consensusHash` and `timestamp`.
  - cli: `secondlayer verify block` prints the `txs` line, names writes without `--rows`, and `--rows` only adds the `vm_events` check. `--json` lists transactions as txids.
  - stacks: `splitTransactions(bytes, count)` splits back-to-back serialized transactions into each one's exact bytes.

### Patch Changes

- Updated dependencies [49ab850]
- Updated dependencies [680401a]
  - @secondlayer/subgraphs@6.5.0
  - @secondlayer/shared@11.23.0
  - @secondlayer/sdk@14.5.0
  - @secondlayer/verify@0.3.0
  - @secondlayer/stacks@6.2.0

## 19.3.0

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
  - @secondlayer/subgraphs@6.4.0
  - @secondlayer/bundler@0.7.0
  - @secondlayer/shared@11.22.0

## 19.2.2

### Patch Changes

- addfa8b: `verifyBlock` proves blocks below the checkpoint: their id is tied to it by hash (parent links within 16 blocks, else one MARF proof of `__MARF_BLOCK_HEIGHT_TO_HASH::<height>` against the checkpoint's state root), then the header (Nakamoto or epoch 2.x) must hash to that id and the witness to its root. Adds the `ancestry` step and result field, `parseEpoch2Header` and `getEpoch2Header` on both sources. `secondlayer verify block <old height>` shows an `ancestry` link in place of the Bitcoin and signer links.
- Updated dependencies [addfa8b]
  - @secondlayer/verify@0.2.0

## 19.2.1

### Patch Changes

- d81cbc2: First public release of `@secondlayer/verify`: `verifyBlock` and `BlockVerifier` prove a Stacks block from a baked checkpoint (Bitcoin headers, burn binding, signer set and signatures, state witness, named diff, indexed rows) over untrusted sources, `SecondlayerProofSource` (`/v1/proofs`) and `NodeRpcProofSource`. Billed Index reads (`state_writes`, `vm_events`) happen only with `rows: true`. The CLI now depends on the published package instead of bundling it.
- Updated dependencies [d81cbc2]
  - @secondlayer/verify@0.1.0

## 19.2.0

### Minor Changes

- 726d106: `secondlayer verify block <height|index_block_hash>` proves one Stacks block from the checkpoint built into the CLI: Bitcoin headers, burn block, signer set, signatures, state root, and state diff, with `--rows` for the Index rows. `--node` reads blocks and MARF proofs from your node; `--checkpoint` swaps the trusted starting point.

### Patch Changes

- Updated dependencies [00b955a]
- Updated dependencies [b57387b]
- Updated dependencies [eb12745]
- Updated dependencies [f8cb9ee]
  - @secondlayer/shared@11.20.0
  - @secondlayer/sdk@14.3.0

## 19.1.3

### Patch Changes

- 5a02ee2: `subgraphs status` shows "paused: spend cap reached" when a hosted subgraph is waiting on billing.
- Updated dependencies [0ca7fb4]
- Updated dependencies [562a550]
- Updated dependencies [1308f51]
  - @secondlayer/shared@11.19.3
  - @secondlayer/subgraphs@6.3.6

## 19.1.2

### Patch Changes

- ea5f375: Subgraphs help text now covers hosted deploys with SECONDLAYER_API_KEY, hostable sources and startBlock.
- Updated dependencies [ea5f375]
- Updated dependencies [ea5f375]
- Updated dependencies [86745b4]
  - @secondlayer/sdk@14.2.0
  - @secondlayer/subgraphs@6.3.5

## 19.1.1

### Patch Changes

- 8cc8dac: `secondlayer subgraphs deploy` no longer prints a webhook command against api.secondlayer.tools, where subgraph webhooks are not offered.
- Updated dependencies [8cc8dac]
- Updated dependencies [8cc8dac]
  - @secondlayer/subgraphs@6.3.4
  - @secondlayer/shared@11.19.2

## 19.1.0

### Minor Changes

- e93f016: `secondlayer subgraphs` now works against `api.secondlayer.tools` with an `sk-sl_*` account key, so hosted accounts can deploy and manage private subgraphs without running an instance. `@secondlayer/subgraphs` exports `isStreamsIndexEligible`.

### Patch Changes

- Updated dependencies [e93f016]
  - @secondlayer/subgraphs@6.3.3

## 19.0.2

### Patch Changes

- e76dc72: `secondlayer setup` compose sizes the Postgres cache (`POSTGRES_SHARED_BUFFERS`, default 1GB) so a full-chain sync doesn't stall on index reads.
- f8360d6: `secondlayer repair` keeps `vm_events` when it rewrites a range's transactions under a matching block, and reports any rows it had to drop.
- Updated dependencies [5f1c1d5]
- Updated dependencies [da05bec]
  - @secondlayer/subgraphs@6.3.2
  - @secondlayer/shared@11.19.1

## 19.0.1

### Patch Changes

- Updated dependencies [daa256e]
- Updated dependencies [e6ba2b4]
- Updated dependencies [c6d9f3e]
  - @secondlayer/sdk@14.0.0
  - @secondlayer/shared@11.15.2
  - @secondlayer/stacks@6.1.1

## 19.0.0

### Major Changes

- 2354965: Remove the instance web console and `secondlayer console`. Operate with CLI, REST, and MCP.

## 18.1.0

### Minor Changes

- 08b8dde: `repair` now compares local transactions/events row counts against the archive manifest and repairs those ranges on `--apply` even when every block already matches, instead of reporting "nothing to repair." The stale-height hint no longer suggests `bootstrap`, which refuses a database that already holds a completed import.

### Patch Changes

- Updated dependencies [1643f22]
- Updated dependencies [0ed732d]
  - @secondlayer/shared@11.15.1

## 18.0.0

### Major Changes

- 955130c: Receiver credentials (bearer token, basic auth, custom headers) are now write-only. A webhook read (`GET`, create, update, pause, resume, rotate-secret) returns `auth: { type, headerNames, hasSecret }` instead of `authConfig`, so the credential itself is never echoed back through the API, SDK, or CLI. `authConfig` is unchanged on create and update — this only affects what comes back. `secondlayer webhooks get` prints an `Auth` line (e.g. "bearer token (set, hidden), headers: x-team") in place of the old raw JSON dump.

  The dashboard's webhook detail page gets a new Configuration side card: a plain-English read of what a webhook fires on (per-trigger match volume, field-by-field conditions, a warning when an unfiltered trigger is matching — and billing — every event of its type) and where it delivers, plus the config as the CLI/SDK send it. The page also gets a summary line and an always-visible warning for unfiltered triggers. The deliveries table adds an Event column (short tx + event index) so otherwise-identical rows from one block are easy to tell apart, and `GET /:id/activity` adds `byEventType` (7-day counts per trigger/table).

  Fixes two delivery-card bugs: reopening no longer swaps to a different delivery when a 10s poll reshuffles the table underneath it, and a tall Response body no longer squashes the tab row to zero height.

### Patch Changes

- Updated dependencies [955130c]
  - @secondlayer/sdk@13.0.0
  - @secondlayer/shared@11.14.0

## 17.0.3

### Patch Changes

- 507504b: Webhook doctor now runs five deterministic, numbers-only detectors on top of the existing flag checks: rate-limited, down, rejecting, slow, and running behind on delivery. Every issue carries a `severity`, `evidence` (2-4 facts) and an optional `fix` (text, a copyable CLI command, a docs link); `buildDoctorReport` also returns `primary`, the single most severe issue. `secondlayer webhooks doctor` leads with it; the dashboard's detail page rebuilds `DiagnosisPanel` as an insight card with an evidence list and a "how we worked this out" disclosure. The webhooks list shows a one-line, dismissible note per row (paused or circuit-tripped) computed from data it already has, with a once-per-webhook toast for bad/warn cases. `/account/credits` adds a runway estimate and a free-rows heads-up, both numbers only. `WebhookSummary` now types `circuitOpenedAt` (the API already returned it). No model, no history beyond the deliveries window already fetched.
- Updated dependencies [507504b]
  - @secondlayer/sdk@12.3.0
  - @secondlayer/shared@11.12.4

## 17.0.2

### Patch Changes

- 82f427a: Documents `resolveHostedAuth()`'s credential resolution order in the README's Auth section: `SECONDLAYER_API_KEY`, then `INSTANCE_TOKEN`/`--api-key`, then a saved `secondlayer login` session (`~/.secondlayer/session.json`). Explains a report of `webhooks list` succeeding against the merchant host with no `SECONDLAYER_API_KEY` set — a saved session from an earlier login, a real credential, not a missing-auth bug.
- 889e412: `webhooks list`/`get`/`doctor` rendered a chain webhook's Target column as `null.null` (they have no `subgraphName`/`tableName`). A chain webhook now shows its trigger types where the response has them (`get`/`doctor`), else falls back to `chain`; subgraph webhooks are unchanged (`subgraph.table`).
- df5090b: Comment-only cleanup, no behavior change: reworded `packages/platform/src/billing/prices.ts`'s stale "not wired to a caller yet" note for the hosted-stack meters (the workload host flushes them to `/internal/meters`), and stripped `plan-NNN`/`design-fNNN` references from code comments across `shared`, `cli`, `platform`, plus `api`, `indexer`, and `subgraphs` — those numbers point at gitignored local planning docs, meaningless to anyone reading the comment later. Left the `f0NN` audit-finding codes (e.g. `fix-f040`, `f068`) alone — those are backed by permanent, git-tracked docs (`docs/internal/audits/`, package changelogs), a different and legitimate documentation convention.
- Updated dependencies [829ca13]
- Updated dependencies [134b5cc]
- Updated dependencies [df5090b]
  - @secondlayer/subgraphs@6.2.5
  - @secondlayer/shared@11.12.3

## 17.0.1

### Patch Changes

- 46f4326: `secondlayer webhooks doctor` output is unchanged, but its diagnosis logic now comes from `@secondlayer/sdk` (`buildDoctorReport`, `isSuccessDelivery`) instead of a local copy in the CLI.
- Updated dependencies [46f4326]
  - @secondlayer/sdk@12.1.0

## 17.0.0

### Major Changes

- fd87555: `SL_API_URL`, `SL_API_KEY`, and `SL_ARCHIVE_API_KEY` are no longer read or written. Set `SECONDLAYER_API_URL` / `SECONDLAYER_API_KEY` instead. `secondlayer init` now honors `SECONDLAYER_API_URL` (it previously read only the legacy name, so a user who set the canonical var was silently ignored). `secondlayer backup` now includes `SECONDLAYER_API_KEY` in its secrets bundle instead of `SL_API_KEY`, so a backup no longer misses the real hosted key. `secondlayer init` / `setup` write only the canonical names into the generated `.env`. An old install whose `.env` has the instance token only as `SL_API_KEY=<hex>` (no `INSTANCE_TOKEN=` line) gets a new token on the next `secondlayer init` / `setup`; copy that value into `INSTANCE_TOKEN=` first to keep it.

### Patch Changes

- Updated dependencies [fd87555]
- Updated dependencies [fd87555]
  - @secondlayer/sdk@12.0.0
  - @secondlayer/shared@11.10.1

## 16.4.0

### Minor Changes

- 3feac05: `secondlayer setup` no longer installs a native terminal UI — interactive runs ask plain `@inquirer/prompts` questions for whatever `--network`/`--node-mode`/`--against` you didn't pass, working under node as well as Bun. `--against` now defaults to the official archive manifest instead of failing without it.

## 16.3.1

### Patch Changes

- 97aef55: The CLI no longer crashes on install when the optional `@stacks/clarinet-sdk` peer isn't present. Only Clarinet-backed commands need it, and they now say how to install it. Fresh installs also no longer pull a broken `@dsnp/parquetjs` 1.9.x release.

## 16.3.0

### Minor Changes

- ca4fe8d: `secondlayer webhooks` accepts the hosted API (`api.secondlayer.tools`) when `SECONDLAYER_API_KEY` (`sk-sl_*`) is set, for chain webhooks. Without an account key, hosted stays refused as before; self-host is unaffected.

### Patch Changes

- Updated dependencies [1c12bae]
  - @secondlayer/subgraphs@6.1.0

## 16.2.0

### Minor Changes

- ca5990a: `secondlayer subgraphs query` reads `/v1` now: `--offset` is replaced by `--cursor`, and the command prints `next_cursor` below the table when a page is full.

### Patch Changes

- Updated dependencies [5897379]
- Updated dependencies [5897379]
  - @secondlayer/subgraphs@6.0.0
  - @secondlayer/sdk@11.0.0
  - @secondlayer/bundler@0.6.1
  - @secondlayer/scaffold@1.6.1

## 16.1.1

### Patch Changes

- 28f9260: Fix a reorg race where a webhook row claimed (or previously attempted) mid-reorg could be silently deleted instead of rolled back; it's now marked dead and included in `chain.reorg.rollback` instead. Delivery caps (`max_retries`, `timeout_ms`) are now configurable ceilings via `WEBHOOK_MAX_RETRIES_CEILING` and `WEBHOOK_TIMEOUT_MS_CEILING` (self-host defaults unchanged). Add missing SSRF ranges (benchmarking, multicast, reserved/broadcast, IPv6 multicast, NAT64). Replay range is now capped via `WEBHOOK_REPLAY_MAX_BLOCKS` (default unchanged) and returns 409 on a concurrent replay for the same webhook. A chain webhook on an instance without the chain-trigger evaluator running now warns on create, on every read, at plane boot, and in `secondlayer webhooks doctor`.
- Updated dependencies [0818a4c]
- Updated dependencies [28f9260]
  - @secondlayer/shared@11.8.1
  - @secondlayer/subgraphs@5.0.1

## 16.1.0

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

- 124c6b8: Drop the subgraph `visibility` column (migration 0136) and the `visibility` and `owned` fields from subgraph list and detail responses. Nothing read them: publish is gone and self-host decides access by bind and instance token. Generated subgraph specs (`openapi.json`, `schema.json`, `docs.md`) always describe the `/v1/subgraphs` surface; `SubgraphSpecOptions.forcePublicRead` is removed.
- Updated dependencies [124c6b8]
- Updated dependencies [bc2eae8]
- Updated dependencies [3a8267b]
- Updated dependencies [db19a84]
  - @secondlayer/shared@11.8.0
  - @secondlayer/subgraphs@5.0.0
  - @secondlayer/bundler@0.6.0
  - @secondlayer/sdk@10.6.0
  - @secondlayer/scaffold@1.6.0

## 16.0.1

### Patch Changes

- Setup describes `--skip-bootstrap` as indexing from the node's tip. Bootstrap drains the spool past a gap instead of refusing.
- Updated dependencies [368378d]
- Updated dependencies
  - @secondlayer/shared@11.7.1
  - @secondlayer/subgraphs@4.4.1
  - @secondlayer/sdk@10.5.0

## 16.0.0

### Major Changes

- `secondlayer observer` drops `--recovery`. Both modes print `events_keys = ["*"]`, the only set a stock stacks-core accepts. A block the node fails to deliver stays a gap until `secondlayer repair` fills it from the archive.

### Patch Changes

- Updated dependencies
- Updated dependencies [b8528a0]
  - @secondlayer/stacks@6.1.0
  - @secondlayer/shared@11.7.0
  - @secondlayer/subgraphs@4.4.0
  - @secondlayer/sdk@10.4.3

## 15.0.1

### Patch Changes

- 4bdb751: Delete unused CLI local leftovers, shared constants, and dead web exports.
- Updated dependencies [4bdb751]
- Updated dependencies [77c9f72]
  - @secondlayer/shared@11.6.1

## 15.0.0

### Major Changes

- cdaa969: Remove the plugin API (`@secondlayer/cli/plugins`, `plugins: [clarinet()]`). Set `clarinet: true` (or options) on the config. `codegen contracts` still loads Clarinet simnet ABIs.
- fd3172e: Remove frozen `secondlayer local`. Use `secondlayer devnet` for Clarinet, `secondlayer setup` for self-host.
- a6c7dbd: Remove `react()` from `@secondlayer/cli/plugins`. `clarinet()` remains.

### Patch Changes

- d80f5f1: Patch high/critical bun audit findings: next 16.3.5, sharp 0.35.4, js-yaml 3.15.2, smol-toml 1.8.0, esbuild 0.28.2, hono 4.13.7, toml 4.2.0.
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

## 14.3.1

### Patch Changes

- e9a4e09: Removed one-cycle Subscriptions aliases. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*`, and `/api/webhooks` are the only names.
- Updated dependencies [e9a4e09]
  - @secondlayer/sdk@10.4.1
  - @secondlayer/subgraphs@4.3.1
  - @secondlayer/shared@11.5.1

## 14.3.0

### Minor Changes

- 0cbd1d7: Add `secondlayer archive` command group with `latest` and `quote`, wrapping the existing bootstrap/verify/repair verbs under the Archive noun.
- 5f5a61d: Webhooks is the product name for what was Subscriptions. `secondlayer webhooks`, `sl.webhooks`, `webhooks_*` MCP tools and `/api/webhooks` are canonical; the old names keep working for one release cycle and print a deprecation notice. Test-ping deliveries carry `webhook_id`; `subscription_id` is still sent this cycle.

### Patch Changes

- Updated dependencies [d1fdf46]
- Updated dependencies [3a4193d]
- Updated dependencies [5f5a61d]
  - @secondlayer/stacks@5.1.3
  - @secondlayer/shared@11.5.0
  - @secondlayer/subgraphs@4.3.0
  - @secondlayer/sdk@10.4.0

## 14.2.1

### Patch Changes

- 0c35efe: subgraphs create requires --from-contract, --trait, or --blank (stx_transfer starter). New subgraphs add merges another contract's print sources into an existing static file.
- 1d02c9e: subgraphs test camelizes print payloads to match the runtime and fetches contract_call rows from Index.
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

## 14.2.0

### Minor Changes

- c3dc7e7: `SECONDLAYER_API_KEY` is the hosted account key; `init` no longer writes `SL_API_KEY` as an alias of `INSTANCE_TOKEN`.
- 65f370d: Instance commands refuse api.secondlayer.tools. index/streams send SECONDLAYER_API_KEY when pointed at us. whoami prints instance and merchant.

### Patch Changes

- Updated dependencies [99cc81d]
- Updated dependencies [8ea1cff]
  - @secondlayer/shared@11.4.0
  - @secondlayer/sdk@10.3.0

## 14.1.2

### Patch Changes

- 50589f8: Add `client.archive`: load a signed canonical manifest, quote/fetch
  gated partitions, download+sha256, credits balance/checkout/refill.
  OpenAPI documents the existing `/api/archive` and billing routes on
  the platform spec only.
- 15adfe9: Add `sl.archive.verify` (instance `POST /v1/archive/verify`) and
  `sl.instance.status`/`diagnose`. `context()` includes instance
  diagnosis so an empty index names bootstrap. Diagnosis helpers move
  to shared so CLI and SDK share the verdict.
- Updated dependencies [50589f8]
- Updated dependencies [15adfe9]
  - @secondlayer/sdk@10.2.0
  - @secondlayer/shared@11.3.0

## 14.1.1

### Patch Changes

- 5f9afe7: `codegen contracts` no longer redeclares global `--api-key` (Commander bound it to the ancestor, so a Hiro-looking key overwrote INSTANCE_TOKEN). ABI fetch already uses `resolveAuth()`. The missing-output path names `secondlayer codegen contracts … -o/--output`, not the unregistered `generate` verb.
- Updated dependencies [22f8f41]
- Updated dependencies [05b8700]
- Updated dependencies [026c5c4]
  - @secondlayer/sdk@10.1.1
  - @secondlayer/subgraphs@4.1.5

## 14.1.0

### Minor Changes

- 5362b71: Remove the `testing()` codegen plugin. Clarinet simnet tests use `getContract` with `@secondlayer/stacks/simnet`. The `clarinet()` plugin now depends on `@stacks/clarinet-sdk`.

### Patch Changes

- Updated dependencies [d2889e1]
  - @secondlayer/stacks@5.1.0

## 14.0.3

### Patch Changes

- 0ef8483: `secondlayer index events` validates `--event-type` against the shared decoded event vocabulary locally (and lists those types in `--help`) instead of sending a typo or a missing type to the API.

## 14.0.2

### Patch Changes

- `subgraphs scaffold` now camelizes identifiers with the same helper the subgraph runner uses. It previously used a private copy of the runner's data-key regex, which left the hyphen in place for names carrying an uppercase letter after one (`transfer-STX`, `get-BTC-price`) and did not guard a leading digit. That emitted source/handler keys and `event.input.*` accesses that were not valid JavaScript, and the formatter passed them through, so the command wrote a broken file and exited 0.
- Updated dependencies
  - @secondlayer/shared@11.2.1

## 14.0.1

### Patch Changes

- Read Clarity source with a real s-expression parser. `codegen contracts <file.clar>` previously captured only a function's first argument and defaulted unknown types to `uint128`; it now reads every argument with its declared type, keeps real `buff`/`string-ascii`/`string-utf8` lengths, handles nested `optional`/`list`/`response`/`tuple` and trait references, and picks up `define-map`, `define-data-var`, and token definitions. Return types are not written down in Clarity source, so they now generate as `any` instead of a fabricated `bool` — use a deployed contract id or the `clarinet()` plugin for exact returns.
- Updated dependencies
  - @secondlayer/stacks@5.0.1

## 14.0.0

### Major Changes

- 1d991e1: `secondlayer start` is removed. It needed a `DATABASE_URL` that `init` never wrote and printed a compose path that only exists inside a repo checkout; `secondlayer setup` brings the stack up, and a checkout runs `docker compose -f docker/oss/docker-compose.yml --env-file .env.local up -d` directly.

  `setup` now writes `DATABASE_URL` into `.env` (the compose Postgres it just started, on the host port it actually bound) and passes it, with `ARCHIVE_SIGNING_PUBLIC_KEY`, `SL_API_URL`, and `INSTANCE_TOKEN`, to the `bootstrap` and `verify` it shells out to; before, those inherited the shell and restored into the shared dev database. A `SELECT 1` runs before bootstrap so a Postgres that is not up fails in one line, before any archive quote. An operator-edited `DATABASE_URL` survives re-runs; one setup generated itself is rebuilt from the port the re-run binds, so a remapped Postgres port never leaves bootstrap pointed at the old one. `--dir` defaults to `.`.

  `init` reads the global `--api-url` instead of a local copy that Commander silently ignored; `subgraphs scaffold` drops its shadowed, unused `--api-key`. The network vocabulary is `mainnet|testnet|devnet` everywhere (`--help`, README, skill); an unknown `--network` exits 1 with one line, and `STACKS_NETWORK` values the config layer cannot map are named on stderr instead of dropped.

  `uninstall` finds the stack `setup` wrote: `./docker-compose.yml` with `--env-file ./.env`, falling back to the repo compose file; the keys guard now sees `.env` as well as `.env.local`, and any existing env file counts as keys present even without `SECONDLAYER_SECRETS_KEY`, so `--purge --yes` in a setup directory still refuses without `--backup`. The dry run names the compose, env, and keys files it found.

### Minor Changes

- d8f23cd: `bootstrap` resumes a torn import per dataset: blocks, transactions, and events each keep their own high-water mark, so a run that died after the blocks pass loads the transactions and events it never reached instead of calling the restore complete, and a load that finished without writing progress is verified and finalized on re-run rather than refused. `--from-block` restores verify only the ranges they loaded, so a forward-only restore no longer exits divergent over history it declared out of scope. The post-load check now covers blocks, transactions, and events; `--verify blocks` opts down to block identity alone. Against the official archive, presigned URLs are issued in load order and re-issued before they expire, so a charge lands right before its bytes are used.

  `repair --apply` rewrites a fixed block together with its transactions and events from the archive, in one transaction per partition, and re-verifies all three datasets. When the reference has no transactions or events partition for a height, the block is rewritten alone, the height is named with a `bootstrap --from-block H --to-block H` remedy, and the exit is 1, never "re-verified clean".

- 819b66c: Every destructive or metered confirmation now runs through one gate: `-y` skips it, the prompt defaults to no, and without a TTY on stdin the command exits 1 naming `-y` instead of letting an empty pipe answer. `subgraphs deploy` puts its drop-and-reindex prompt behind that gate (before, `echo | deploy` accepted the drop); the uncommitted-source check reads stdin, not stdout. `--json` never stands in for `-y`: `bootstrap` and `repair` without `-y` print `{"code":"CONFIRMATION_REQUIRED","quote":…}` and exit 2 so a script can read the price first, and the `repair --json` report carries `metered`. `subscriptions create` defaults the runtime to `node` once any of `-s/-t/-u` or `--no-scaffold` is given and exits 1 without a TTY when a value would need a prompt, instead of rendering a menu and exiting 0 with nothing created. `subgraphs deploy` accepts a staged file (`git add` is enough); `create`'s `Next:` line and the quickstart show the `git add` step.
- 3ff473b: `secondlayer context` and the `secondlayer://context` resource carry the reason a field is missing. The SDK snapshot now reports `{ value, error? }` per field; the CLI prints the flat snapshot plus an `errors` map with the API's code and status, and the MCP resource replaces a bare `unavailable` sentinel with the failure message when there is one, so an agent can tell an unreachable API from a rejected token.
- 8f0fa33: Archive credits calls (`credits balance`, `credits refill`, and the metered `bootstrap` and `repair` quote and fetch) send the `secondlayer login --credits` session first, then an `sk-sl_` or `ss-sl_` env key; a bare `INSTANCE_TOKEN` is never sent off the box, and a 401 names `secondlayer login --credits` and says when an instance token was ignored. `login --credits` and `logout --credits` log in to and out of the credits API; `credits` and `whoami` target it. `~/.secondlayer/session.json` is now keyed by API URL (`{ sessions: { [url]: session } }`); an old flat file reads as the login for the default credits API. `HOME` is honored when locating the session file.
- 6b253d0: `streams dumps` refuses a manifest path that is absolute, carries `..`, or resolves outside `--to`, streams each file into `<name>.part` while hashing, and renames into place only once the sha256 matches, so an interrupted download leaves a `.part` and never a truncated file under the final name. `backup` and `restore` move the database password out of `pg_dump`/`pg_restore` argv into `PGPASSWORD`, so it no longer shows in `ps`, and drain the child's stdout so a chatty dump cannot deadlock. `subscriptions create` writes `.env` owner-only (0600) on every branch, including when it is seeded from `.env.example`. Help for `--api-key`, `--auth-token`, `--signing-secret`, and `--passphrase` names the env form as the one to prefer, since a flag lands in shell history and `ps`.
- b16afa8: `verify` and `repair` resolve the archive signing key the same way `bootstrap` does: `--public-key`, then `ARCHIVE_SIGNING_PUBLIC_KEY`, then (hosted mode only, over https) the key endpoint on api.secondlayer.tools, then the key built into the release. OSS mode never leaves the machine for a key. Plaintext `http://` key endpoints are never consulted. `latest.json` pointers must carry a snapshot digest, name a `snapshots/<sha256>.json` path, and verify their signature against the resolved key. Partition paths that leave the archive root are refused. `setup` and `init` always write `ARCHIVE_SIGNING_PUBLIC_KEY`.
- 62f361b: `restore --apply` runs `pg_restore` in one transaction and stops on the first error, so a failed restore leaves the target as it was; after the load the canonical block range is checked against the manifest's scope and a short dump exits 1. Backup and restore hash the dump in fixed reads, so a multi-gigabyte bundle no longer needs to fit in one buffer.

  Archive partition fetches in `bootstrap` and `repair` retry three times with backoff on connection resets, timeouts, 429 (honoring `Retry-After`) and 5xx. A link that stays down exits 1 with a re-run hint instead of 2 "refused"; the re-run resumes where the load stopped.

  `streams consume` prints reorgs inline as `{"kind":"reorg",...}` lines and rewinds to the fork point, checkpoints from the loop's own cursor, and rejects a `--max-pages` that is not a positive integer with exit 1 rather than streaming nothing. `subgraphs status --watch` rides out three consecutive failed polls and exits on `sync.status`, not the lifecycle column. `subscriptions test --post --local` times out after 15s.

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

## 13.0.3

### Patch Changes

- 2c03ca9: Note the optional `/extended` view (`EXTENDED_VIEW=1`, :3999) after `secondlayer start`.

## 13.0.2

### Patch Changes

- ce93245: Point subgraph deploy and ABI-fetch 401s at real next steps.

  Deploy now uses the same `handleApiError` path as list/status/query/delete.
  Scaffold/codegen no longer tell you to run `secondlayer auth login`.

- b41a0b7: Stop telling agents Index reads need Build+ or live on a "layer."

  Index `/v1` reads are keyless. Free-tier keys are accepted at the free rate.
  MCP tool descriptions and `secondlayer index --help` now say that instead of
  pointing at a paid plan that does not exist.

- Updated dependencies [071583d]
  - @secondlayer/sdk@9.0.1

## 13.0.1

### Patch Changes

- `secondlayer setup` no longer fails on a busy host port. Preflight now checks the API, indexer, and Postgres ports it's about to publish and routes around anything already taken — a locally-running Postgres on 5432, or another docker-compose stack already holding a port Docker has published elsewhere — before `docker compose up` gets a chance to fail on it with an opaque "port is already allocated". Any port that gets remapped is logged during preflight, and the success summary reflects the actual bound `api` URL.

## 13.0.0

### Major Changes

- 00c009b: Remove every deprecated command alias. There is no shim — the old spellings error out, and each capability now has exactly one door.

  - `subgraphs cancel` → `subgraphs stop`
  - `streams pull` → `streams dumps`
  - `subgraphs codegen` → `codegen subgraph` (or `codegen prints` for `--payloads`)
  - `subgraphs client` → `codegen client`
  - `index codegen` → `codegen index`
  - `contracts generate` / `contracts gen` → `codegen contracts` (the `contracts` group held nothing else, so it is gone too)

  `codegen subgraph` defaults `--target` to `kysely`, the same default every other codegen surface uses — the retired `subgraphs codegen` alias kept `prisma`, so scripts that relied on the implicit default must now pass `--target prisma`.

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

- e419e85: Add `secondlayer setup` — a guided self-host onboarding wizard.

  Replaces the previous five-command, one-manual-copy-paste onboarding path with one command:
  secrets generation, `docker-compose.yml` + `.env` written directly into a target directory (no
  more copying secrets by hand), the stack brought up, the observer stanza printed for an external
  node, and verified history restored and checked.

  Interactive by default (a real terminal UI, built on `@opentui/react`); without a TTY, or with
  `--yes`, it skips the prompts and runs the identical steps from flags — `--network`, `--node-mode`,
  and `--against` (unless `--skip-bootstrap`) are required explicitly in that mode, so an agent can
  drive it exactly as well as a human at a terminal.

  `scripts/oss-bootstrap.ts` is removed — it minted an older account+API-key credential that no
  longer matches how self-hosted instances authenticate.

### Patch Changes

- Updated dependencies [00c009b]
- Updated dependencies [e1df36a]
- Updated dependencies [eed233a]
- Updated dependencies [e1df36a]
  - @secondlayer/sdk@9.0.0
  - @secondlayer/shared@11.0.0
  - @secondlayer/subgraphs@4.0.4

## 12.2.0

### Minor Changes

- ab01982: `secondlayer bootstrap` and `secondlayer repair` now quote and meter partition fetches against the official hosted archive (`archive.secondlayer.tools`): a free price preview prints into the existing plan output, the operator confirms (or passes `-y`, which skips only the prompt, never the quote or the balance check), and only then are partitions fetched through short-lived presigned URLs. Fetching from any other manifest, a mirror, a teammate's box, a local file, stays free and never contacts a Secondlayer server. `secondlayer verify` is unaffected; it never touches partition bytes.

### Patch Changes

- Updated dependencies [3bdff96]
- Updated dependencies [cc511a7]
  - @secondlayer/shared@10.0.1

## 12.1.0

### Minor Changes

- `secondlayer uninstall` tears the stack down without taking your data with it. Containers, networks, and the handler cache go; the index, chainstate, secrets, and backups stay. It dry-runs by default and needs `--apply` to act. `--purge` destroys the volumes too, and refuses to run unless `--backup <dir>` proves the keys exist somewhere else.

  `secondlayer backup` and `secondlayer restore` now close the database pool, so both exit instead of hanging after the work is done.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@10.0.0
  - @secondlayer/sdk@8.0.1
  - @secondlayer/subgraphs@4.0.2

## 12.0.0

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
- Updated dependencies
  - @secondlayer/sdk@8.0.0
  - @secondlayer/stacks@4.0.0
  - @secondlayer/shared@9.0.0
  - @secondlayer/scaffold@1.5.4
  - @secondlayer/subgraphs@4.0.1

## 11.0.0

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

## 10.4.0

### Minor Changes

- `secondlayer console` opens the console for your instance — resolves the URL
  from `SL_API_URL` (or `--url`), checks reachability, and opens the browser;
  `--no-open` prints the URL. `secondlayer start` now hints the console profile.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@7.11.2

## 10.3.2

### Patch Changes

- 435af59: Document the `secondlayer` binary; `sl` stays as a short alias.

## 10.3.1

### Patch Changes

- 69bab4d: Point subscription create/rotate and subgraph deploy copy at the local CLI, not /platform.
- Updated dependencies [5c5fddc]
  - @secondlayer/sdk@6.54.1

## 10.3.0

### Minor Changes

- Add `sl credits buy`, `balance`, and `refill` against the archive merchant API.

### Patch Changes

- Updated dependencies
  - @secondlayer/shared@7.11.1

## 10.2.1

### Patch Changes

- 7b85602: `sl status` and `sl doctor` read `/public/status` on the local instance. MCP no longer registers hosted account tools.

## 10.2.0

### Minor Changes

- be501f6: Default the SDK, CLI, and MCP to the local one-box API (`http://127.0.0.1:3800`). Override with `SL_API_URL`. Archive key fetches stay on the ops URL.
- 4297c87: One-box runtime: lifecycle modules, supervisor, handler isolation, embedded migrate, minimal config, status, backup, upgrade, and guardrails. `sl start` prints the compose command.

### Patch Changes

- Updated dependencies [be501f6]
- Updated dependencies [4297c87]
  - @secondlayer/sdk@6.54.0
  - @secondlayer/shared@7.11.0

## 10.1.0

### Minor Changes

- ed5d295: Add `sl verify all|raw|decode:<name>|subgraph:<name>` plus `--quick/--deep/--anchor` with shared 0/1/2 exits.

### Patch Changes

- 993f1b8: Document top-level `sl init`, `sl bootstrap`, and `sl observer`; drop hidden publish from the command list.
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

## 10.0.0

### Major Changes

- a2a1364: Replace `sl instance init|bootstrap|observer` with top-level `sl init`, `sl bootstrap`, and `sl observer`. `sl init` writes `.env.local` (token, secrets key, webhook signing key) instead of `secondlayer.config.ts`. No alias. Hide hosted login, account, keys, and project commands from help.

### Patch Changes

- 4ded75f: Devnet compose sets LISTEN_HOST=0.0.0.0 and a local INSTANCE_TOKEN so the API can start under the self-host bind rule.
- Updated dependencies [541a849]
- Updated dependencies [7ab92b0]
- Updated dependencies [0011ab2]
- Updated dependencies [6ab9f12]
- Updated dependencies [775c360]
  - @secondlayer/shared@7.9.0

## 9.10.0

### Minor Changes

- dca1886: Move the sBTC faucet under `sl devnet faucet`. It reads your Clarinet project's
  `Devnet.toml` and signs as that deployer, so it belongs with the other devnet
  commands — and a top-level `sl faucet` implied it could serve testnet, which it
  cannot.

## 9.9.0

### Minor Changes

- Add `sl faucet sbtc` to mint mock sBTC on your local devnet. Works because the
  contracts you deployed make you the signer set on your own chain — no Bitcoin,
  no regtest, no hosted dispenser. Refuses any network but devnet.

### Patch Changes

- eb42d3f: `sl bootstrap` now records where the indexer should resume and reports how far
  the chain moved while restoring. A restored instance previously held its full
  history while reporting no progress at all, because nothing wrote the resume
  point and the indexer's own recompute could not create it.
- Updated dependencies
- Updated dependencies [43a0a62]
  - @secondlayer/shared@7.8.0
  - @secondlayer/stacks@3.3.1

## 9.8.0

### Minor Changes

- Add `sl verify`, `sl repair`, and `sl bootstrap` for working with signed
  canonical archives.

  `sl verify` compares your chain data against a signed archive and names any
  height ranges that diverge. It is read-only and nothing leaves your machine —
  only digests are compared — and it checks the full mainnet chain in well under
  a minute. `sl repair` replaces divergent ranges from the archive, dry-run by
  default and refusing any object that does not match its signed digest.
  `sl bootstrap` restores history into an empty instance instead of replaying
  from genesis, showing you both timings before it starts.

  All three accept the archive's `latest.json` directly, and exit with stable
  codes: 0 clean, 1 divergence found, 2 unable to verify.

### Patch Changes

- Updated dependencies
- Updated dependencies [0354546]
  - @secondlayer/subgraphs@3.26.4
  - @secondlayer/shared@7.7.0

## 9.7.0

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

### Patch Changes

- Updated dependencies [b8f32da]
  - @secondlayer/subgraphs@3.26.0

## 9.6.0

### Minor Changes

- 2a30175: Add `functionName` / `--function-name` to filter the mempool read (and walk) to pending calls to one contract function.

### Patch Changes

- Updated dependencies [2a30175]
- Updated dependencies [fc3eb0f]
  - @secondlayer/sdk@6.51.0
  - @secondlayer/subgraphs@3.25.0

## 9.5.0

### Minor Changes

- cdcc768: `sl subgraphs deploy` now refuses a source file that isn't committed to git — prompts to confirm interactively, errors in CI — unless `--allow-uncommitted` is passed; prevents the definition's only copy from ending up solely in the database

## 9.4.1

### Patch Changes

- cc3724f: clarinet: classify signer-manager (SIP-045 boot contract) as system, not project
- Updated dependencies [152fdf3]
- Updated dependencies [20d7116]
  - @secondlayer/subgraphs@3.24.1
  - @secondlayer/bundler@0.4.1

## 9.4.0

### Minor Changes

- eb8dafc: Sprint of filter-surface convergence, without unifying what should not unify (see the new ADR, docs/internal/charter/index-vs-streams.md).

  Aliases both directions: `/v1/streams/events` accepts `event_type=<single>` (folds into `types`), `/v1/index/events` accepts `types=<single>` — two or more values are refused naming the reason (Index pagination is keyed per event type). CLI mirrors: `sl streams events --event-type`, `sl index events --types`.

  Streams filter parity: the top-level `consume()` iterator accepts the labelled `filters` map (the page-handler `events.consume` always did), and `replay()` narrows its LIVE TAIL with `types`/`notTypes`/`filters` — the dump phase stays all-type by design (block-partitioned parquet).

  Top-level `types` now narrows at compile time: `list`/`stream`/`consume` with a literal `types: ["ft_transfer"]` return rows typed as exactly those union members, matching what labels and Index reads already did. `StreamsEventsEnvelope` and `StreamsBatch` are row-generic; `StreamsEventOfTypes` is exported.

  `@secondlayer/stacks`: `factory` (dynamic address discovery — a router plus pools created after you deploy) is now part of the canonical filter vocabulary on `contract_call` and `print_event` members. `toSubgraphSource()` keeps it; every other projection throws naming it Subgraphs-only, so it can never silently widen or vanish. Deferred deliberately: `maxAmount` and `contractId` on ft/nft members await verification of the subscriptions delivery-side matcher — adding schema fields a matcher ignores would create silent no-op filters, the bug class this vocabulary exists to kill.

### Patch Changes

- Updated dependencies [eb8dafc]
  - @secondlayer/sdk@6.47.0
  - @secondlayer/stacks@3.2.0

## 9.3.2

### Patch Changes

- 1294284: New `@secondlayer/sdk/streams/rows` subpath for the per-type guard + decode pairs that return **database row** shapes (`decoded_payload` nested, `source_cursor` carried), as distinct from the flat API rows `decode()` returns.

  They are not going away — building a `decoded_events`-shaped projection is a real use, and it is what our own decoder does. They move here so reaching for the storage shape is deliberate rather than the first thing autocomplete offers. If you are writing a consumer you still want `decode(event)`, or `decoded: true` on `streams.events.consume`, so decoding never appears in your handler.

  The root and `/streams` barrels keep re-exporting them until the next major.

  CLI: `sl subgraphs test` no longer casts its event type through `any`. The source-type lookup is validated against the canonical decoded vocabulary, so a source type the Index API does not serve is skipped rather than reaching the API as a 400.

- Updated dependencies [1294284]
- Updated dependencies [1294284]
  - @secondlayer/shared@7.4.0
  - @secondlayer/sdk@6.42.0

## 9.3.1

### Patch Changes

- Updated dependencies [4369792]
  - @secondlayer/stacks@3.0.0
  - @secondlayer/sdk@6.41.0
  - @secondlayer/scaffold@1.5.1
  - @secondlayer/shared@7.3.1
  - @secondlayer/subgraphs@3.23.1

## 9.3.0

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
  - @secondlayer/subgraphs@3.23.0
  - @secondlayer/stacks@2.22.0

## 9.2.0

### Minor Changes

- 05cfb56: New `sl subgraphs test <file> --from <h> --to <h>` — run a subgraph's handlers against real chain data without deploying.

  Until now the only feedback loop was production, and it showed: three of four production subgraphs shipped broken, one holding 0 rows chain-wide for a whole release because of a three-line field-mapping bug. The verb is `test`, not `replay` — `replay` already means "re-deliver historical rows to a webhook" in two other places in this CLI.

  - The first run records a **cassette**, so later runs replay offline and free (`--offline`). The cassette is keyed by the source filters and the decoder version: change either and it is discarded rather than silently passing against data the subgraph would no longer request.
  - Reads are metered, so a range is required and `--to` defaults to `--from + 100` instead of sweeping the chain. Reading below the free window prints the oldest seekable height instead of a stack trace.
  - If events arrive and the handlers write **nothing**, the command fails — that is the exact shape of the field-mapping bug that ships a 0-row subgraph. An empty range is reported as an empty range, not a failure.

  The `sip-010-balances` starter template no longer types its helper `ctx: any`; it moves balances with `ctx.increment` (atomic, commutative, replay-safe) instead of a read-modify-write. A new test type-checks every shipped template as real code.

### Patch Changes

- Updated dependencies [94c0e81]
- Updated dependencies [94c0e81]
  - @secondlayer/stacks@2.21.1
  - @secondlayer/subgraphs@3.22.0

## 9.1.0

### Minor Changes

- 20db707: One codegen verb, and scaffolds that emit typed handlers.

  - **`sl codegen contracts | subgraph <file> | index | client <name> | prints <file>`** replaces six entry points under three verbs. Every subcommand takes `-o/--output`, and `--target` means the same thing with the same default (`kysely`) everywhere — previously `sl subgraphs codegen -o db.ts` wrote Prisma while the muscle-memory-identical `sl index codegen -o db.ts` wrote Kysely. The old paths keep working and print a deprecation notice; they retain their original defaults so existing scripts don't silently change output. They are removed in the next major.
  - **Scaffolds emit the `as const` ABI and reference it from the source**, so handlers read named, typed arguments (`event.input.tokenId`) instead of positional `event.args[0] as bigint`. The MCP scaffold inlines it in its single text blob. Both paths normalize the ABI first — emitting a raw one verbatim produced an `as const` that silently failed the `AbiContract` constraint and degraded typing without a word.
  - **Generated row types are aliases over the emitted schema** (`InferTableRow<typeof _schema…>`), not a second hand-written type map. The local map answered `uint` with `number` while the runtime client answered `bigint`: the generated interface did not compile against the client it shipped beside, and truncated `uint128` above 2^53. A new test pins that no generator maps `uint` to a JS `number`.
  - **The print scaffold honors `always_present`**, emitting `{ type, optional: true }` for fields not seen on every sampled event — it used to drop the flag while `--payloads` honored it, so the same schema produced two different answers about optionality. Generated files are stamped with the sample size and block range, because `prints` is inferred, not guaranteed.

### Patch Changes

- Updated dependencies [20db707]
- Updated dependencies [14e0968]
- Updated dependencies [0fa238a]
  - @secondlayer/scaffold@1.5.0
  - @secondlayer/stacks@2.21.0
  - @secondlayer/subgraphs@3.21.0

## 9.0.5

### Patch Changes

- 8ff8dcb: `sl subgraphs deploy` now confirms destructive deploys BEFORE sending the request. The prompt previously fired after the server had already dropped and rebuilt the schema, so answering "n" aborted the CLI but the data was already gone. The CLI preflights the same schema diff the server runs and prompts on breaking changes or a startBlock change.
- Updated dependencies [3abd001]
- Updated dependencies [a4a7699]
- Updated dependencies [b7d0b5b]
  - @secondlayer/sdk@6.36.0
  - @secondlayer/subgraphs@3.20.0
  - @secondlayer/scaffold@1.4.1

## 9.0.4

### Patch Changes

- 729cbf7: Security dependency bumps to clear HIGH-severity `bun audit` findings: `esbuild` (cli, arbitrary file read), `kysely` pin (JSON-path injection), `@modelcontextprotocol/sdk` (mcp, transitive fast-uri/path-to-regexp/qs/ip-address/@hono-node-server fixes). Root `overrides` added for `picomatch`, `fast-uri`, `path-to-regexp`, `ws`, `qs`, `@hono/node-server`, `ip-address`, `postcss`, `js-yaml` to pin fixed versions where no direct-dep bump reaches them. No source changes.
- Updated dependencies [729cbf7]
  - @secondlayer/shared@7.0.3
  - @secondlayer/subgraphs@3.19.9

## 9.0.3

### Patch Changes

- Generated `useTransaction`/`useWaitForTransaction` hooks (react plugin) now call `@secondlayer/stacks`'s `getTransaction`/`waitForTransactionReceipt` actions instead of a hand-rolled fetch — richer typed receipts (decoded Clarity result), reorg-tolerant confirmation waits, and typed abort/drop/timeout rejections replace the old manual polling loop. `useWaitForTransaction` gains an optional `{ confirmations }` param.
- Updated dependencies
- Updated dependencies
- Updated dependencies
- Updated dependencies
  - @secondlayer/sdk@6.29.1
  - @secondlayer/shared@7.0.0
  - @secondlayer/stacks@2.14.1
  - @secondlayer/subgraphs@3.19.7

## 9.0.2

### Patch Changes

- Remove dead devnet direct-RPC contract-fetch path from `StacksApiClient` — unreachable from any shipped `sl` command (no command ever resolves `network: 'devnet'` or passes a custom `apiUrl`). Internal cleanup only, no public API change.
- Updated dependencies
  - @secondlayer/stacks@2.14.0

## 9.0.1

### Patch Changes

- 072762b: Fix react plugin generated hooks, which emitted code that didn't compile against the current `@secondlayer/stacks`:

  - Imports now target real subpaths (`Cl` from `/clarity`, `validateStacksAddress` from `/utils`, `PostCondition` from `/postconditions`) instead of the root barrel.
  - `useReadContract` and per-contract read hooks no longer reference `fetchCallReadOnlyFunction` (never existed in the SDK) or the `.read.*` namespace (removed with the actions plugin); they call the generated contract descriptor and an inline `/v2/contracts/call-read` helper, converting results through the ABI output type.
  - `useConnect` matches the SDK's zero-argument `connect()`.
  - `useWaitForTransaction` polling now stops on completion under both react-query v4 (data) and v5 (query object) callback signatures.

## 9.0.0

### Major Changes

- Contract codegen overhaul:

  - BREAKING: removed the `actions()` codegen plugin (`@secondlayer/cli/plugins` no longer exports `actions`/`ActionsPluginOptions`). It emitted imports that no longer resolve against `@secondlayer/stacks`; the generated contract objects and `getContract` cover the same use cases.
  - `sl contracts generate --watch` now works: watches local `.clar` sources, `secondlayer.config.*`, and `Clarinet.toml` + `contracts/`, regenerating on change (debounced; keeps watching on failed runs).
  - `clarinet()` plugin generates typed clients for `[project.requirements]` dependency contracts by default (`includeRequirements: false` to opt out) and classifies contracts deterministically from the manifest — project contracts named like boot contracts (e.g. `pox-helper`) are no longer wrongly skipped.
  - Generated output includes named type aliases per function plus a `TypedAbi`-branded ABI const (see `@secondlayer/stacks` changelog).

### Patch Changes

- Updated dependencies
- Updated dependencies
- Updated dependencies [bb550ea]
- Updated dependencies [bb550ea]
  - @secondlayer/scaffold@1.4.0
  - @secondlayer/stacks@2.11.0
  - @secondlayer/shared@6.41.3
  - @secondlayer/subgraphs@3.19.6

## 8.14.3

### Patch Changes

- Clarinet plugin now warns when Clarinet.toml exists but contracts fail to load, instead of silently generating nothing. Dedupe contract/function include-exclude filters and the default read-only sender address across plugins; remove dead react provider generators.
- Updated dependencies
  - @secondlayer/shared@6.41.1

## 8.14.2

### Patch Changes

- 5bfc9ba: fix(cli): write the session file via temp+rename at mode 0600 so it's never
  briefly world-readable, and narrow an existing wrong-mode file on overwrite
- Updated dependencies [34990a4]
- Updated dependencies
  - @secondlayer/subgraphs@3.19.3

## 8.14.1

### Patch Changes

- Updated dependencies
  - @secondlayer/bundler@0.4.0

## 8.14.0

### Minor Changes

- `sl subgraphs status` now shows an ETA on the reindexing line (`reindexing — 27.6% (2.2M / 8.1M blocks) · est 41m`), and `sl subgraphs deploy` prints the event estimate up front when a reindex starts. Add `sl account update --notify-reindex-complete` / `--no-notify-reindex-complete` to control the new reindex-completion email.

### Patch Changes

- Updated dependencies
- Updated dependencies
  - @secondlayer/shared@6.40.0
  - @secondlayer/subgraphs@3.19.0

## 8.13.0

### Minor Changes

- b7345dc: Chain-subscription replay now covers on-Stacks sBTC peg triggers (deposit, withdrawal create/accept/reject) over a block range; `sl subscriptions replay` warns that the Bitcoin-confirmation settlement trigger (`sbtc_withdrawal_swept_confirmed`) is forward-only and not replayable. Adds chain-subscription creation to the CLI: `sl subscriptions create <name> --url <url> --trigger '<json>'` (repeatable) or `--triggers-file <path>`.

### Patch Changes

- Updated dependencies [b7345dc]
  - @secondlayer/subgraphs@3.18.0

## 8.12.0

### Minor Changes

- 519ab22: Surface the `sl devnet` command (previously hidden/frozen) as the supported local Clarinet devnet loop: `connect`, `status`, `logs`, `down`.

## 8.11.1

### Patch Changes

- x402 payment ledger persists `credit_usd_micros` so the reconciler can credit slow-confirming deposits; `sl billing` status now shows the real free-tier limits instead of a "no limits" message.
- Updated dependencies
  - @secondlayer/shared@6.35.1

## 8.11.0

### Minor Changes

- Trim `sl project` to the single-project model: remove `project create` and `project delete` (accounts are single-project and the project is auto-provisioned by the platform), and update stale hints in `project list`/`get` and `whoami`.

## 8.10.2

### Patch Changes

- 8b7cf33: Fix dumps file downloads 404ing: manifest file paths are bucket-root-absolute while dumpsBaseUrl ends with the dataset prefix — fileUrl now strips the overlap so list() and download() resolve from one base URL (fixes `sl streams pull` and `events.replay` against prod dumps)
- Updated dependencies [8b7cf33]
  - @secondlayer/sdk@6.23.1

## 8.10.1

### Patch Changes

- bcc16bf: create --from-contract / codegen --payloads no longer demand `sl login` — print-schema is an open read, falls back to an anonymous client when no session/key resolves
- Updated dependencies [a285bbb]
  - @secondlayer/subgraphs@3.14.1

## 8.10.0

### Minor Changes

- 05b1b12: empirical print-event schema inference: GET /v1/index/contracts/:id/print-schema derives per-topic payload schemas (exact Clarity types from raw_value, presence rates) from indexed history; `sl subgraphs create --from-contract` scaffolds typed defs with prints maps + nullability comments (--table-per-topic for normalized layout); `sl subgraphs codegen --payloads` emits per-topic .d.ts; deploys warn on handler fields never observed for a source's topics; SDK index.printSchema + MCP index_print_schema; prints accepted by filter validation

### Patch Changes

- Updated dependencies [ab8360d]
- Updated dependencies [05b1b12]
  - @secondlayer/subgraphs@3.14.0
  - @secondlayer/shared@6.32.0
  - @secondlayer/sdk@6.22.0
  - @secondlayer/scaffold@1.3.0

## 8.9.0

### Minor Changes

- 8ac70d7: queue visibility: approximate queue position + event-based progress denominators + ETA on subgraph status (API sync block + CLI rendering); progress flush writes processed_events per operation
- 9ee7879: tip-first deploys: backfillMode "concurrent" (CLI --tip-first) goes live at chain tip immediately and backfills history via a non-destructive background op; breaking redeploys refused pre-mutation; sync integrity reports history_filling while the op runs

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

## 8.8.0

### Minor Changes

- 7a9a0d2: Freeze local-dev command groups (`sl local`, `sl devnet`): hidden from `sl --help` and every invocation now prints a one-line deprecation notice to stderr. Functionality unchanged; the hosted dev loop (`sl subgraphs create/deploy`) is the supported path.

### Patch Changes

- 2132e2e: Scrub remaining references to the removed Datasets surface from READMEs, templates, and code comments.
- Updated dependencies [2132e2e]
- Updated dependencies [7a9a0d2]
  - @secondlayer/sdk@6.21.1
  - @secondlayer/stacks@2.5.1

## 8.7.1

### Patch Changes

- 6fcd653: Print forward-only notice when a free-tier deploy's start block is clamped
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

## 8.7.0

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

## 8.6.4

### Patch Changes

- 5cc0823: Make generated contract-state readers point at your own node, configurably. Each generated map/var/constant reader now accepts `{ apiUrl }` and honors `STACKS_NODE_RPC_URL`, with precedence `apiUrl > STACKS_NODE_RPC_URL > network default` (the public API default is kept for zero-config use). Repoint the CLI's mainnet/testnet ABI fetch off the platform-dead `/api/node` proxy to the SecondLayer contract registry (`/v1/contracts/:id?include=abi`), which works in prod.
- a063b26: Remove the platform's Hiro reliance. The integrity auto-backfill no longer falls back to Hiro's public API for gaps the own DB can't replay (Phase 1 own-stacks-node DB replay stays; unfillable gaps now alert loudly instead of silently calling `api.mainnet.hiro.so`) — the running plane is now Hiro-free. Drop the `api.hiro.so` default from the opt-in `parser.ts` tx-decode fallback (now no-ops unless explicitly pointed at a source), the legacy `HIRO_API_KEY` env fallback in `sl generate` / `sl subgraphs`, the vestigial blank `HIRO_*` env on the api service, and three zero-importer dead `stacks-api*` codegen files (legacy `stacks-node-api.*.stacks.co` URLs). Fix the false `.env.example` "polls Hiro" comment. (Hiro remains only in manual backfill/repair scripts, which aren't running services.)
- Updated dependencies [5cc0823]
- Updated dependencies [c2e4caa]
  - @secondlayer/scaffold@1.2.0
  - @secondlayer/shared@6.28.1

## 8.6.3

### Patch Changes

- 8866c4e: Add `generate_contract_interface` — generate a typed TypeScript contract client (typed methods + map/var/constant readers) from a deployed contract's ABI (fetched from the registry). The interface generator and its shared Clarity codegen utils (clarity-conversion, type-mapping, generator-helpers) now live in `@secondlayer/scaffold` and are consumed by both the CLI (`sl generate`, via re-export shims — no behavior change) and the new MCP tool, single-sourcing the logic.
- ac68f8d: Add `scaffold_from_trait` — generate a deploy-ready subgraph that indexes every contract conforming to a SIP trait (sip-009 → nft_transfer source, sip-010/sip-013 → ft_transfer), no specific contract needed. The trait-scoped generator now lives in `@secondlayer/scaffold` as `generateTraitSubgraph`, single-sourced so the CLI `sl subgraphs scaffold --trait` and the MCP `scaffold_from_trait` tool emit identical output.
- Updated dependencies [8866c4e]
- Updated dependencies [93cf539]
- Updated dependencies [161d558]
- Updated dependencies [ac68f8d]
  - @secondlayer/scaffold@1.1.0
  - @secondlayer/sdk@6.19.0

## 8.6.2

### Patch Changes

- fbdd5ae: Single-source the SIP trait vocabulary. Export `TRAIT_STANDARDS` from `@secondlayer/stacks/clarity` and derive `SipStandard` from it; the CLI `ScaffoldTrait` type and `--trait` validation now reference it instead of re-hardcoding `sip-009|sip-010|sip-013`. Add a `secondlayer://traits` MCP resource listing the standards so agents can discover the valid `contracts_find` / scaffold trait values. (The `scaffold_from_trait` tool + scaffold-generator consolidation are a separate follow-up.)
- Updated dependencies [e9c270c]
- Updated dependencies [9436b6d]
- Updated dependencies [4037871]
- Updated dependencies [fbdd5ae]
  - @secondlayer/sdk@6.18.0
  - @secondlayer/shared@6.28.0
  - @secondlayer/stacks@2.4.0

## 8.6.1

### Patch Changes

- e03ddbd: Render the DROP + rebuild DDL on a refused BYO breaking-change deploy instead of a generic failure.
- Updated dependencies [1c99bd0]
- Updated dependencies [bbd40f7]
- Updated dependencies [e98f20d]
  - @secondlayer/sdk@6.16.0
  - @secondlayer/shared@6.27.0
  - @secondlayer/subgraphs@3.10.0

## 8.6.0

### Minor Changes

- 06b8cc7: `sl subgraphs codegen --target kysely` now emits a Kysely schema (interfaces + `DB` registry) for a subgraph's tables, alongside the existing `prisma`/`drizzle` targets. The previous hard-rejection of `kysely` is removed.
- d557c78: Add `sl index codegen --target prisma|kysely|drizzle|json-schema [--tables …] [--schema …] [--env …]` — generate a typed schema for the public Index domain tables to mirror into your own database.

### Patch Changes

- 1530581: Source the `sl streams` event-type vocabulary from `@secondlayer/shared` (`STREAMS_EVENT_TYPES`) instead of a hand-duplicated literal, so the CLI can't advertise or accept a stale subset of the Streams event types. A drift test locks the two together.
- 5e49f0a: `sl subscriptions test --post` now sends the test delivery via the server endpoint (built for the real format, SSRF-guarded, and logged under deliveries) instead of a client-side standard-webhooks-only POST. Use `--post --local` for the previous client-side behavior.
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

## 8.5.2

### Patch Changes

- 376df72: Update the subscription scaffold template and the `test --post` preview to document the full `<subgraph>.<table>.<created|updated|deleted>` event-type shape, so generated receivers and previews reflect that the verb now tracks the row op rather than always being `created`.
- Updated dependencies [5b7fccf]
- Updated dependencies [fd8503b]
- Updated dependencies [958c883]
- Updated dependencies [b044f39]
- Updated dependencies [015e39d]
- Updated dependencies [434c947]
- Updated dependencies [eccd246]
- Updated dependencies [0424f52]
- Updated dependencies [189e379]
- Updated dependencies [250e910]
- Updated dependencies [f1706c0]
- Updated dependencies [61ef1d4]
  - @secondlayer/subgraphs@3.7.3
  - @secondlayer/sdk@6.10.0
  - @secondlayer/shared@6.23.0

## 8.5.1

### Patch Changes

- 33bba4d: Document the API-key product/scope model in the package READMEs: an `account` key is the owner credential (reads Streams + Index, and is the only key that can mint), while `streams`/`index` keys are scoped reads that cannot mint. Adds the key-mint paths — `sl.apiKeys.create()`, `sl keys create`, and the `account_create_key` MCP tool.
- Updated dependencies [33bba4d]
  - @secondlayer/sdk@6.9.1

## 8.5.0

### Minor Changes

- a777de7: Add an agent orientation snapshot available to every surface, not just MCP. `SecondLayer.context()` (SDK) assembles, concurrently and degrading to `null` per field, the account, live Streams + Index tips, your subgraphs/subscriptions (with a per-status breakdown), and any in-flight reindex operations. The MCP `secondlayer://context` resource now builds on this — so it gains the tips, subscription health, and in-flight operations it lacked — and `sl context` (CLI) prints the same snapshot so non-MCP agents aren't context-starved.
- e0f9499: Agent-reachable, hardened API-key mint. A headless agent holding an account-level (owner) key can now self-provision a SCOPED `streams`/`index` read key via `POST /v1/api-keys` — no dashboard. The minted key is always scoped (never an account/superkey), inherits the account plan's tier, is per-IP rate limited, and is bounded by a per-account active-key ceiling. Surfaced as `sl.apiKeys.create()` (SDK), `sl keys create` (CLI), and the `account_create_key` MCP tool.

  Also closes a privilege-escalation hole on the existing `POST /api/keys`: it accepted any valid credential and did no product check, so a leaked scoped key could mint an account superkey. Minting is now owner-gated (a dashboard session or an `account`-product key), and non-session callers are confined to scoped keys with an inherited tier.

- 4cf2020: Bring the `sl` CLI to parity with the SDK for Index and Streams reads. Adds `sl index canonical`, `sl index blocks` (+ `blocks get <ref>`), `sl index transactions` (+ `transactions get <txId>`), `sl index stacking`, and `sl index mempool` (+ `mempool get <txId>`), plus `sl streams events by-tx <txId>` and `sl streams block-events <heightOrHash>`. List commands page by cursor (one page per call); bulk pagination stays in `sl streams consume`.

### Patch Changes

- Updated dependencies [a777de7]
- Updated dependencies [80433eb]
- Updated dependencies [e0f9499]
- Updated dependencies [a9be0a3]
- Updated dependencies [22725d0]
  - @secondlayer/sdk@6.9.0
  - @secondlayer/shared@6.18.0

## 8.4.3

## 8.4.2

## 8.4.1

### Patch Changes

- 43325d9: Sync package READMEs with the newly added surfaces: SDK datasets/contracts root clients, MCP datasets/index/streams/contracts tools + `secondlayer://context` resource + account update/billing, and CLI `sl index` / `projects delete` / data-products read commands.
- Updated dependencies:
  - @secondlayer/sdk@6.2.1

## 8.4.0

### Minor Changes

- 48f0ab6: Add `sl index` (ft-transfers, nft-transfers, events, contract-calls) so the decoded Index layer has a CLI read path matching `sl datasets` and `sl streams`. Add `sl projects delete <slug>` (alias `rm`) and register `update` as an alias of `sl subgraphs deploy` (deploy is create-or-update).
- 743746c: Accept `--json` on `sl streams` read commands (tip, events, reorgs, canonical) for uniform machine-readable output across all read commands. Streams already emits JSON; the flag documents the contract so an agent can pass it consistently.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.2.0

## 8.3.0

### Minor Changes

- 655db50: Add exclusion and multi-value filters to the Streams events firehose. `not_types` excludes event types, and `contract_id`, `sender`, and `recipient` now accept comma-separated lists (matching any value). Exposed on `GET /v1/streams/events`, the SDK (`events.list/consume/stream` accept `notTypes` and `string | string[]` filters), and the `sl streams events`/`consume` CLI (`--not-types`, `--sender`, `--recipient`, comma lists on `--contract-id`).

  No new indexes: `not_types` narrows the existing `type IN (...)` set and the list filters reuse the same range-bounded `events.data` access path as the single-value filters, so the query plan is unchanged.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@6.0.0
  - @secondlayer/shared@6.12.0

## 8.2.0

### Minor Changes

- 60970ac: Add `sl streams pull --to <dir>`: downloads finalized bulk parquet dumps to a local directory and verifies each file's sha256 against the manifest. Dumps are public, so no API key is needed — pass `--dumps-url` or set `SL_STREAMS_DUMPS_URL`. Supports `--from-block`/`--to-block` range filtering.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.9.0
  - @secondlayer/shared@6.11.0

## 8.1.0

### Minor Changes

- dc5c317: Add a full-stack `sl local restart` that pairs with `local up`/`local down` — it stops then starts the whole local stack (Stacks node + dev services), and accepts the same `--devnet` / `--no-node` / `--no-dev` / `--wait` flags.

  Behavior change: `local restart` previously restarted only the dev services. It now restarts the full stack by default. To get the old in-place dev-services-only restart (which preserves docker containers), use `local restart --no-node`.

## 8.0.0

### Major Changes

- 5b645fb: Subscription commands now authenticate through the same `resolveAuth()` path as every other command (`SL_API_KEY` → stored session, with the global `--api-key` / `--api-url` flags). The bespoke per-command `--service-key` and `--base-url` flags are removed — use `--api-key` / `--api-url` (or `SL_API_KEY` / `SL_API_URL`) instead. This also retires the last code path that still read the deprecated `SL_SERVICE_KEY`, completing the move to a single `SL_API_KEY` credential across the CLI.

## 7.0.1

### Patch Changes

- bc79f53: Docs: fix the `subgraphs create` help examples (they still showed the removed `subgraphs new`) and update the package README to the canonical command surface (`subscriptions create`, `account get`/`update`/`billing`, `contracts generate`, `local up`/`down`, `local db`, `projects`, and `SL_API_KEY`).

## 7.0.0

### Major Changes

- b8c0f4e: Remove the deprecated aliases that were kept for back-compat in the previous release, leaving only the canonical names. Breaking changes:

  - **Commands removed** (use the canonical form): top-level `create` (→ `subscriptions create`), `billing` (→ `account billing`), `generate` (→ `contracts generate`), and `stack` (→ `local up` / `local down`). `account profile` is gone (→ `account get` / `account update`). Verb aliases dropped: `subgraphs new` (→ `create`), `subgraphs stop` (→ `cancel`), `config show`/`clear` (→ `get`/`delete`), `projects current` (→ `get`), `db reset` (→ `truncate`).
  - **Flags removed**: `--preview` (→ `--dry-run`), `--force` as a confirm-skip (→ `-y`/`--yes`; `--force` remains only for genuine overrides like `subgraphs delete`), `--from`/`--to` and `--from-height`/`--to-height` (→ `--from-block`/`--to-block`), `--out` (→ `-o`/`--output`), and `--tail` on `devnet logs` (→ `--lines`).
  - **Env vars**: `SL_SERVICE_KEY` and `SL_STREAMS_API_KEY` are no longer read — use `SL_API_KEY`.

  Also: `subgraphs inspect` is merged into `subgraphs spec <nameOrFile>` (accepts a deployed name or a local `.ts` file), and `local up [--devnet]` / `local down [--devnet]` are the canonical way to run the full local stack or a Clarinet devnet.

## 6.0.0

### Major Changes

- ae666bc: Canonicalize the command grammar toward a consistent `<noun> <verb>` shape, with the previous names kept working as aliases (to be removed in a future major). This is a major release because of these aliased renames plus the flag and `whoami` exit-code changes from the same release.

  - **Resource creation** is now `<noun> create`: `sl subscriptions create` (was `sl create subscription`) and `sl subgraphs create` (alias `new`). The top-level `create` group is deprecated.
  - **Account & billing**: `sl account get` / `sl account update` replace the flag-overloaded `account profile` (kept as a deprecated alias), and billing moves to `sl account billing` (top-level `billing` deprecated).
  - **Codegen**: Clarity→TypeScript generation is now `sl contracts generate` (top-level `sl generate` deprecated; `gen` still works).
  - **Projects**: the noun is pluralized to `sl projects` (alias `project`), and `projects get` replaces `projects current` (aliased). `ls` is now an alias for every `list`.
  - **Verb consistency**: `sl subgraphs get` (alias `status`), `sl subgraphs cancel` (alias `stop`), `rm` as an alias for every `delete`, `sl config get`/`config delete` (aliases `show`/`clear`), and `sl db truncate` (alias `reset`).
  - **Local dev**: database inspection is now nested as `sl local db` (top-level `db` deprecated).

  Deferred to a follow-up: a unified `sl subgraphs generate <types|schema|client>` dispatcher, merging `inspect` into `spec`, and folding `stack`/`devnet` into `local up`/`local up --devnet` (those involve reconciling distinct service-orchestration semantics, not a mechanical rename).

### Minor Changes

- 9fabdc4: Unify CLI authentication and fix a silent prod-routing bug. The endpoint and credential now resolve independently, so `SL_API_URL=http://localhost…` redirects the endpoint while keeping your session token instead of silently hitting production (previously `resolveAuth` required both URL and key while `isOssMode` keyed off URL-only, so they disagreed). One credential precedence chain — `--api-key` flag > `SL_API_KEY` > stored session — applies to every command, including `streams`; `SL_SERVICE_KEY` and `SL_STREAMS_API_KEY` are accepted as legacy aliases. Adds global `--api-key`/`--api-url` flags (inherited by all commands) and `sl login --with-token` for headless/CI setup (`echo "$SL_API_KEY" | sl login --with-token`). `sl whoami` now reports the effective API URL and credential source and exits non-zero when unauthenticated (previously exited 0, which could mask `sl whoami && …` checks).
- 9f081ba: Polish CLI output and discoverability (non-breaking). Color is now gated on the terminal (honors `NO_COLOR`/`FORCE_COLOR` and auto-disables when piped), and status/progress messages are routed to stderr so `--json` and raw data on stdout pipe cleanly into `jq`. Adds `--json` to `whoami`, `billing status`, `config show`, and `project list`/`current`. `sl --help` now groups commands into labeled sections, mistyped commands get "Did you mean…?" suggestions, and the data commands (`subgraphs query`/`reindex`/`backfill`/`scaffold`/`new`, `streams events`/`consume`, `datasets query`, `subscriptions update`/`replay`, `config set`, `generate`) gained `Examples:` blocks. API errors now print actionable next-step hints.
- ce1fbd8: Canonicalize CLI flags toward one consistent vocabulary, keeping old names working as deprecated aliases:

  - Confirm-skip is now `-y`/`--yes` everywhere. `--force` is reserved for genuine overrides (cancel active work / force-delete); where it previously meant "skip prompt" (`subgraphs deploy`, `local node stop`/`restart`) it stays as a deprecated alias for `--yes`.
  - Block ranges are `--from-block`/`--to-block` across `subgraphs reindex`/`backfill` and `streams events`; the old `--from`/`--to` and `--from-height`/`--to-height` remain as deprecated aliases.
  - Output paths use `-o`/`--output` (with `--out` kept as a deprecated alias on `generate`); `subgraphs scaffold` gains the `-k` short for `--api-key`.
  - `--preview` is now a deprecated alias for `--dry-run`.

  Note: a few short flags were disambiguated and are no longer accepted on certain commands — `-f` is reserved for `--follow` (so `local start --foreground`, `local node stop/restart`, and `login --force` lose their `-f` short), and `-n` is reserved for `--lines` (so `devnet status --limit` loses `-n`, and `devnet logs --tail` becomes `--lines` with `--tail` kept as an alias). Use the long-form flags instead.

## 5.10.1

### Patch Changes

- 6a899dc: `sl devnet connect` now wires the local stack so subscriptions are testable against a devnet: it shares one secrets key across the api and subgraph-processor (so the emitter can decrypt a subscription's signing secret) and allows webhook delivery to a localhost receiver (the emitter blocks private egress by default). Deploy a subgraph, create a subscription pointing at your local endpoint, and contract calls on the devnet deliver signed Standard-Webhooks payloads to it.
- Updated dependencies:
  - @secondlayer/sdk@5.8.0
  - @secondlayer/subgraphs@3.5.0

## 5.10.0

### Minor Changes

- bf294c9: Add `sl devnet status` and `sl devnet logs` for the local Clarinet devnet stack. `status` prints a snapshot — service health, ingest tip/lag, deployed subgraphs with table + row counts, and a recent-activity table built from the subgraph rows (with `--watch` to refresh). `logs` tails the stack's container logs (all services or one of indexer/api/subgraph-processor/postgres). Both are node-native.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.7.0
  - @secondlayer/shared@6.10.0

## 5.9.0

### Minor Changes

- e675422: Add `sl devnet connect` and `sl devnet down` to run Secondlayer services against a local Clarinet devnet. `connect` patches your clarinet project's `settings/Devnet.toml` to forward block events to a local indexer, writes a docker compose pinned to the published OSS images, and starts the stack — so `clarinet devnet start` streams straight into subgraphs, datasets, and subscriptions locally.

## 5.8.0

### Minor Changes

- ae8b749: Add a typed Datasets client and `sl datasets` CLI command for the Foundation Datasets (`/v1/datasets/*`) — previously HTTP-only. The SDK `Datasets` client offers uniform `list`/`walk` (cursor) for the event datasets (sBTC, BNS, PoX-4, STX transfers) plus bespoke methods for BNS names/namespaces/resolve and network-health. `sl datasets list` / `sl datasets query <dataset> --filter k=v` query from the terminal. Adds an `address` super-filter to the pox-4 calls dataset that matches a stacker's activity across any role (caller, stacker, or delegate_to).
- 9ef3c7d: `sl subgraphs scaffold` is now standard-aware and emits deploy-ready subgraphs with real handlers (no `// TODO` stubs). It classifies the contract ABI and scaffolds the useful source: a SIP-010 token → an `ft_transfer` source over its asset, SIP-009 → `nft_transfer`, anything else → a single generic `calls` table. New `--functions a,b` scaffolds typed `contract_call` tables for specific functions, and `--trait sip-009|sip-010|sip-013` scaffolds a trait-scoped source that indexes every conforming contract (no contract address needed).

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.6.0
  - @secondlayer/subgraphs@3.4.0

## 5.7.0

### Minor Changes

- 0c3ba82: Add bring-your-own-database support to subgraphs. Deploy with `sl subgraphs deploy <file> --database-url <postgres-url>` to write a subgraph's schema, handler rows, and serving reads to your own Postgres while the managed pipeline still ingests, decodes, matches, and runs your handler. The connection string is stored encrypted at rest and never returned. Handler writes must be idempotent (insert/upsert); reindex is unavailable on BYO subgraphs (re-deploy to rebuild), and deleting a BYO subgraph never drops the schema in your database.
- 3a56127: Disambiguate the code-generation commands so each verb means one output. The top-level `sl generate` (Clarity → TypeScript contract interfaces) drops its `codegen` alias (use `sl generate` or `sl gen`); `codegen` now refers only to `sl subgraphs codegen` (ORM schema). `sl subgraphs generate` (typed query client) is renamed to `sl subgraphs client` — `generate` still works as a deprecated alias.
- 0c3ba82: Add ORM codegen and contract trait discovery.

  `sl subgraphs generate <file> --target prisma|drizzle` emits a typed ORM schema for a subgraph's tables — point it at your BYO database for a fully-typed Prisma/Drizzle client with relations (`@relation` / `relations()`), inferred row types, and FK constraints that mirror the deployed DDL. Kysely is supported via `kysely-codegen` against your database.

  Contract trait discovery adds a contract registry that statically classifies deployed contracts against SIP-009/010/013 (by ABI shape inference and declared `impl-trait`s) and exposes `GET /v1/contracts?trait=sip-010&conformance=declared|inferred|any` to find every conforming contract.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.9.0
  - @secondlayer/stacks@2.3.0
  - @secondlayer/subgraphs@3.3.0

## 5.6.6

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.8.1

## 5.6.5

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@5.0.0

## 5.6.4

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.
- Updated dependencies:
  - @secondlayer/bundler@0.3.7
  - @secondlayer/sdk@4.0.2
  - @secondlayer/shared@6.4.5
  - @secondlayer/stacks@2.2.1
  - @secondlayer/subgraphs@3.2.1

## 5.6.3

### Patch Changes

- c06579a: Scaffold templates now emit typed, cast-free handlers. `contract_call` handlers use the typed `event.functionName`/`event.resultHex` (and note `abi` → `event.input`); `print_event` handlers use the typed `event.topic`/`event.data` and the basic template is a coherent `ft_transfer` example. Matches the typed handlers in `@secondlayer/subgraphs` 3.x.
- Updated dependencies:
  - @secondlayer/subgraphs@3.2.0

## 5.6.2

### Patch Changes

- Updated dependencies:
  - @secondlayer/bundler@0.3.6
  - @secondlayer/sdk@4.0.1
  - @secondlayer/subgraphs@3.0.0

## 5.6.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/subgraphs@2.0.9

## 5.6.0

### Minor Changes

- 48458e5: `sl login` now detects an existing session and asks before re-running the magic-link flow. Pass `-f`/`--force` to skip the check. Non-TTY runs short-circuit with a hint to use `sl logout` or `--force`.

## 5.5.0

### Minor Changes

- 9644e21: feat(cli): `sl subgraphs reindex` now prompts for confirmation by default

  Reindex is destructive — it drops existing rows in the range and reprocesses. Previously it ran silently. Now:

  - TTY: prompts `Reindex subgraph "<name>" for blocks [from, to]? Existing rows in this range will be dropped and reprocessed.` Defaults to **no**.
  - Non-TTY (CI, pipelines): exits non-zero with a hint to use `-y`.
  - New `-y, --yes` flag skips the prompt.

  Matches the existing safety pattern on `sl subgraphs delete`.

## 5.4.10

### Patch Changes

- 71e80cd: chore(deps): bump @secondlayer/sdk to v4

  Pulls in the fix to `verifyWebhookSignature` (now validates the real Standard Webhooks delivery headers). Neither package calls `verifyWebhookSignature` directly, so no consumer-facing behavior changes here.

- Updated dependencies:
  - @secondlayer/sdk@4.0.0

## 5.4.9

### Patch Changes

- b315c90: `sl create subscription --no-scaffold` now actually skips the runtime template directory. The 5.4.8 implementation checked `opts.noScaffold`, but commander parses `--no-scaffold` as `opts.scaffold = false`, so the flag was a silent no-op (template was always copied). Now reads `opts.scaffold === false` at all four branch points.

## 5.4.8

### Patch Changes

- b9e2760: `sl create subscription` accepts `--no-scaffold` to skip copying the runtime template directory into cwd. The subscription is still provisioned via API and the signing secret is printed to stdout for the user to store. Useful for webhook-only setups (e.g. forwarding to an existing receiver, QA scripts, or webhook.site) where the runtime template is just noise.

## 5.4.7

### Patch Changes

- 161106f: Refuse to render the destructive-action confirm prompt on non-TTY stdin. `sl subgraphs delete` and `sl subscriptions delete/rotate-secret/requeue/replay` now check `process.stdin.isTTY` up front; if stdin is a pipe (e.g. `echo |`) or otherwise non-interactive, they print "Interactive prompt unavailable (stdin is not a TTY). Re-run with -y to skip confirmation." and exit 1. The previous catch-after-error path only handled fully-closed stdin and silently auto-accepted the destructive default when given an empty pipe.

## 5.4.6

### Patch Changes

- 0cb0ce3: - `sbtc-flows` and `bns-names` templates: read the print-event payload from `event.topic` + `event.data` (camelized) instead of the non-existent `event.payload`. The old shape silently produced zero rows. `sbtc-flows` also ships with a default `startBlock` so a fresh deploy doesn't backfill from genesis.
  - `sl subgraphs delete <name>` is now idempotent: a second call on an already-deleted subgraph prints a friendly "not found (already deleted?)" message and exits 0, matching `sl subscriptions delete` behavior.
  - `sl subscriptions delete/rotate-secret/requeue/replay` no longer crash with `ExitPromptError` when stdin isn't a TTY; they print "Re-run with -y to skip confirmation." and exit 1, matching `sl subgraphs delete`.
- Updated dependencies:
  - @secondlayer/subgraphs@2.0.8

## 5.4.5

### Patch Changes

- d237649: `sl project create` no longer auto-writes `./.secondlayer/project`. If no global default project is set, the new project becomes the default in `~/.secondlayer/config.json`; otherwise it prints a `sl project use <slug>` hint. `sl project use` now also suggests gitignoring `.secondlayer/`.

## 5.4.4

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.4.3

## 5.4.3

### Patch Changes

- 39af7d3: rename resolve-tenant to resolve-auth; remove dead /api/tenants/me call from whoami

## 5.4.2

### Patch Changes

- 69ef11a: subgraph deploy: detect handler-only changes, add ContractCallEvent type, remove version override flag
- Updated dependencies:
  - @secondlayer/shared@6.4.2
  - @secondlayer/subgraphs@2.0.3

## 5.4.1

### Patch Changes

- a31d857: fix unknown filter ops, limit message consistency, subgraph HTTPS server url, subscription delete not-found

## 5.4.0

### Minor Changes

- 71a1f74: First-touch CLI UX:

  - `sl subgraphs deploy` prints `Dashboard:`, `REST:`, and `Watch:` URLs after success (uses new `deriveBaseUrl` helper).
  - `sl subgraphs deploy` auto-detects missing `@secondlayer/subgraphs` SDK and prompts to install via `bun add`.
  - `sl subgraphs delete` no longer dies with raw `ExitPromptError` when stdin isn't a TTY — prints a friendly hint to use `-y`.
  - `sl create subscription --runtime <bogus>` now errors upfront with valid choices listed, instead of creating a directory then throwing `template dir missing`.
  - All 4 subscription templates (node, inngest, cloudflare, trigger) now ship `.env.example` and get `.env` written on create.
  - Subscription create success block prints dashboard URL + `sl subscriptions resume` hint if the subscription is paused.
  - Inngest template switched from `npx inngest-cli` to `bunx inngest-cli` (works under Bun's postinstall sandbox).
  - Node template README updated to drop the stale "copy .env.example → .env" line (CLI already does it).

- fc8f486: Housekeeping polish:

  - Dropped fictitious typed-key prefixes (`sk-sl_streams_…`, `sk-sl_index_…`) from marketing copy + sandbox placeholder. Real keys are generic `sk-sl_…`; scoped prefixes were doc fiction.
  - Index rate-limit 429 for free tier now returns `{required_tier, upgrade_url}` so blocked users know how to unblock.
  - `sl subgraphs status <name> --watch` polls every 2s, clearing screen between snapshots, exits cleanly when synced.
  - `standard-webhooks.ts` docstring clarified that only `.created` is emitted in v1; `.updated`/`.deleted` are deferred.
  - T8.6 `sl subgraphs logs` deferred — needs server-side log storage.
  - T8.3 broken tenant URL strip is `[infra]`, tracked in ops backlog.

- 305a7ea: Strict query validation across public surfaces — Datasets, Index, Streams, and Subgraphs REST now reject unknown query params with `400 VALIDATION_ERROR` (with "did you mean…" hint) instead of silently ignoring them. `limit=0` is now rejected; `limit` is still capped at 1000. Subgraph REST filter parser now returns `400` (not `500`) on unknown ops like `?col.bogus=X`, and detects misplaced operators like `?col=gt.X`. Adds optional `sl subgraphs deploy --strict` flag to run `tsc --noEmit` against the handler before deploy.

### Patch Changes

- 9f28cd2: Subscription delivery integrity fixes:

  - New migration `0077` loosens `subscription_deliveries.outbox_id` FK from `ON DELETE CASCADE` to `ON DELETE SET NULL`. Outbox cleanup races no longer 23503 the delivery insert, which previously snowballed circuit_failures and auto-paused subscriptions.
  - `sl subscriptions delete <name>` is now idempotent — a second delete prints "already deleted" instead of `500 Server error`.
  - `sl subscriptions get` now shows the backoff curve (30s → 2m → 10m → 1h → 6h → 24h → 72h) alongside Max Retries / Timeout / Concurrency.

- Updated dependencies:
  - @secondlayer/shared@6.4.1
  - @secondlayer/subgraphs@2.0.2

## 5.3.0

### Minor Changes

- f48e3ca: Drop the hidden `sl instance` command family (`create`, `resize`, `suspend`, `resume`, `delete`, `keys`, `db`). These targeted the dedicated per-tenant provisioner and have been hidden + deprecated since the 2026-05-14 shared-rip pivot. `resolve-tenant` retained as a thin session helper for the workload commands.

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@6.4.0

## 5.2.1

### Patch Changes

- 919e2be: Hide `sl instance` from `--help` and drop stale "instance" / "tenant" copy from quickstart, `whoami`, and `project create` next-step hints. Beta runs on the shared platform — no per-account instance to manage. Commands still resolve if invoked explicitly so the dormant path can be re-surfaced when paid tiers return.

## 5.2.0

### Minor Changes

- a9b8c59: Drop tenant client routing. All API calls now go to the platform base URL with the session token directly — no more ephemeral JWT mint, no more per-tenant URLs. Subgraph and subscription commands hit `api.secondlayer.tools` like every other command.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@3.6.0
  - @secondlayer/shared@6.3.4

## 5.1.6

### Patch Changes

- 294d672: `sl login` reverts to the pre-5.1.4 message for everyone — `✓ Logged in` plus `Run 'sl whoami' to see your account status.` No tenant probe, no conditional walkthrough. Fresh users still get clear guidance from `sl whoami` and from contextual errors when they run commands without a tenant.

## 5.1.5

### Patch Changes

- a26de30: `sl login` now only shows the new-user walkthrough for accounts that don't have a tenant yet. Returning users (anyone already provisioned) see the original `Run 'sl whoami' to see your account status.` line — no extra noise on every login. The 5.1.4 patch was over-eager and printed nudges to returning users too; this restores prior behavior for them while keeping the helpful 4-step block for genuinely first-time signups.

## 5.1.4

### Patch Changes

- 976df5c: post-login next-step nudge. After `sl login` succeeds, the CLI now inspects provisioning state (active project in cwd, tenant on account) and prints a tailored block — fresh accounts see the full 4-step path (`sl project create` → `sl instance create` → `sl subgraphs new` → `sl subgraphs deploy`), users with an instance but no project bound get `sl project use <slug>`, etc. Returning users with a fully-set-up account see only `✓ Logged in` plus a one-line "try this next" suggestion. We deliberately don't auto-provision (Launch is $99/mo; plan choice is the user's call), but a fresh user no longer has to read docs to find the next command. 404 from `/api/tenants/me` is treated as the expected "no tenant yet" state rather than a failure.

## 5.1.3

### Patch Changes

- 9cd6b5d: fix `sl subgraphs deploy` returning 404 Not Found against tenants on SDK 3.5.4+. The CLI mints its own ephemeral JWT via `resolveActiveTenant()` and hands it to the SDK, but the SDK's new `requestAtTenant()` tries to re-mint a token against its `baseUrl` — which the CLI was setting to the tenant URL, where `/api/tenants/me/keys/mint-ephemeral` doesn't exist. Now uses the SDK's `tenantBaseUrl` constructor option (added in 3.5.4 for this exact case) to short-circuit the resolver. Bumps SDK dep `^3.3.2 → ^3.5.4`.
- Updated dependencies:
  - @secondlayer/shared@6.3.2

## 5.1.2

### Patch Changes

- 5092494: add `sl billing status` — read-only snapshot of plan, Stripe subscription, trial end, renewal date, and applied discount. Backed by new `GET /api/billing/status` endpoint. Lets customers verify post-checkout that the webhook landed before retrying `sl instance create`.

## 5.1.1

### Patch Changes

- 9a31a08: feat(cli): scaffolded subgraphs ship with a "what to do next" header

  `sl subgraphs new <name> [--template <slug>]` now emits a 5-step header comment at the top of every scaffolded file (edit → deploy → wait for sync → query). Mirrors the `/docs/subgraphs#quickstart` walkthrough so new users don't bounce between the file and the docs to figure out next steps.

## 5.1.0

### Minor Changes

- 9299f44: feat(cli): `sl streams` family — `events`, `consume`, `tip`, `reorgs`, `canonical`

  Mirrors the SDK Streams client. Reads `SL_STREAMS_API_KEY` from env (issue at `/platform/api-keys` with product=streams), supports `SL_API_URL` override for OSS / dev. `sl streams consume` emits one event per line as JSONL with `next_cursor` tracked on stderr — pipe directly into a downstream pipeline.

## 5.0.1

### Patch Changes

- 93a4955: feat(cli): prompt magic-link login on `sl subgraphs deploy` when no session

  Previously, running `sl subgraphs deploy file.ts` against a remote network with no CLI session bailed with a generic 401 deep inside the deploy flow. New `requireAuth()` helper in `packages/cli/src/lib/require-auth.ts` checks for a session and runs the magic-link login flow inline if missing, then resumes the deploy. Local-network deploys are unaffected.

- Updated dependencies:
  - @secondlayer/shared@6.3.1
  - @secondlayer/stacks@2.2.0

## 5.0.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/bundler@0.3.5
  - @secondlayer/sdk@3.3.2
  - @secondlayer/shared@6.0.0
  - @secondlayer/subgraphs@2.0.0

## 4.0.1

### Patch Changes

- Updated dependencies:
  - @secondlayer/shared@5.2.0

## 4.0.0

### Patch Changes

- Updated dependencies:
  - @secondlayer/bundler@0.3.4
  - @secondlayer/sdk@3.3.1
  - @secondlayer/shared@5.0.0
  - @secondlayer/stacks@2.0.1
  - @secondlayer/subgraphs@1.3.3

## 3.6.1

## 3.6.0

### Minor Changes

- f8645e8: Add generated subgraph API specs for OpenAPI, compact agent schemas, and Markdown docs across shared, SDK, CLI, and MCP surfaces.

### Patch Changes

- Updated dependencies:
  - @secondlayer/sdk@3.3.0
  - @secondlayer/shared@4.4.0

## 3.5.6

### Patch Changes

- 2ffce80: Run scaffold dependency installation through Node-compatible process spawning so published CLI builds can invoke `bun install` without relying on the `Bun` global.

## 3.5.5

### Patch Changes

- d3700a3: Install scaffolded subgraph dependencies by default and make instance deletion report successful cleanup reliably.

## 3.5.3

### Patch Changes

- 6b9f7b1: Increase `sl instance create` provisioning wait time to 3 minutes and show a spinner with timeout guidance.
- 6523122: Fix `sl project create <name>` by deriving and sending a project slug and handling the platform API's flat project response.
- 1a3a80d: Harden tenant runtime environment injection, subgraph operation cleanup, subscription scoping, and destructive CLI error handling.
- Updated dependencies [1a3a80d]
  - @secondlayer/subgraphs@1.3.2
  - @secondlayer/shared@4.3.3
  - @secondlayer/sdk@3.2.2

## 3.5.2

### Patch Changes

- [`83988c9`](https://github.com/ryanwaits/secondlayer/commit/83988c9aa9da0cfd9bddeac4d4d7ad4e4368a362) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Remove the confusing Total Events line from subgraph status output.

## 3.5.1

### Patch Changes

- [`2bb1f85`](https://github.com/ryanwaits/secondlayer/commit/2bb1f85fecd9774fbd34b17ff28e876094279208) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Clarify subgraph reindex status output with reindex-aware progress fields and CLI labels.

- Updated dependencies [[`2bb1f85`](https://github.com/ryanwaits/secondlayer/commit/2bb1f85fecd9774fbd34b17ff28e876094279208)]:
  - @secondlayer/shared@4.3.2

## 3.5.0

### Minor Changes

- [`4462afd`](https://github.com/ryanwaits/secondlayer/commit/4462afded306504a9cac1bf4559333bf3d79e6d8) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Stabilize subgraph deploys by importing generated handlers through file URLs,
  evaluating bundled subgraphs from temporary modules instead of data URIs, and
  adding a CLI deploy dry-run preview. ABI scaffolding now reports the actual
  Secondlayer node source and fails quickly when contract fetches are unavailable.

### Patch Changes

- Updated dependencies [[`4462afd`](https://github.com/ryanwaits/secondlayer/commit/4462afded306504a9cac1bf4559333bf3d79e6d8)]:
  - @secondlayer/bundler@0.3.2
  - @secondlayer/subgraphs@1.2.1

## 3.4.0

### Minor Changes

- Add CLI bearer-token subscription auth, deploy-time subgraph startBlock overrides, and MCP deploy startBlock support.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.2.0
  - @secondlayer/sdk@3.2.0

## 3.3.2

### Patch Changes

- Stabilize the CLI build by using one multi-entry bunup config so the published `./plugins` export is emitted under `dist/plugins`.

- Updated dependencies []:
  - @secondlayer/stacks@2.0.0
  - @secondlayer/subgraphs@1.2.0
  - @secondlayer/shared@4.1.1

## 3.3.1

### Patch Changes

- Align subscription create/update request typing with the current SDK contract.

## 3.3.0

### Minor Changes

- Add the agent-native subscription golden path: shared subscription schemas, schema-aware API and CLI validation, first-class `sl subscriptions` lifecycle commands, MCP lifecycle parity, and updated subscription docs.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@4.1.0
  - @secondlayer/sdk@3.1.0

## 3.2.1

### Patch Changes

- Subscription template prose cleanup (Cloudflare Workflows disambiguation, Inngest claim tightened); `resolve-tenant` doc updated for subscriptions surface.

- Updated dependencies []:
  - @secondlayer/sdk@3.0.1
  - @secondlayer/shared@4.0.0
  - @secondlayer/stacks@1.0.1
  - @secondlayer/subgraphs@1.1.0

## 3.2.0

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

### Patch Changes

- [`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Extend the README with a full `sl generate` section covering code generation against local `.clar` files, deployed contracts, and the plugin system (`clarinet`, `actions`, `react`, `testing`). Remove unused `secrets.ts` + `workflows.ts` command stubs that were never registered.

- [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing foundation (Sprint A) — switch from 14-day trial to activity-based auto-pause, org-level billing prep.

  - Migration 0046 drops `tenants.trial_ends_at` + index, adds `tenants.last_active_at timestamptz NOT NULL DEFAULT now()` with index `(plan, last_active_at) WHERE status = 'active'`
  - Migration 0047 adds nullable `tenant_id` to `usage_daily` (+ best-effort backfill for single-tenant accounts), widens the unique key to `(account_id, tenant_id, date)` so Sprint-C Stripe metering can bill per-tenant
  - `TrialExpiredError` + `TRIAL_EXPIRED` code dropped (dead after trial removal)
  - New `bumpTenantActivity(slug)` + `listIdleHobbyTenants(idleSince)` query helpers
  - CLI drops trial-days-left from `sl instance info` and `sl whoami`, drops `TRIAL_EXPIRED` handlers

- [`9f7e3e6`](https://github.com/ryanwaits/secondlayer/commit/9f7e3e6299720c8883b03bbde55bd763d93d576c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing Sprint B — introduce the Hobby (free) plan + Nano compute.

  - New `hobby` PlanId in the provisioner + API routes + CLI. Nano spec: 0.5 vCPU / 512 MB RAM / 5 GB storage.
  - Biased container allocation (60/25/15, PG-heavy) for sub-1GB plans so Postgres's default `shared_buffers` isn't starved.
  - `sl instance create` defaults to `--plan hobby` (zero-friction entry). `sl instance resize` interactive prompt lists Hobby as the first option.
  - Dashboard `ProvisionStart` adds a Hobby card pre-selected by default.
  - Auto-resume on mint-ephemeral: every tenant-scoped CLI command that mints a 5-min JWT now transparently resumes a Hobby tenant that was auto-paused for idleness. Paid-tier manual suspensions (`sl instance suspend`) are never auto-resumed.
  - Dashboard banner copy differentiates Hobby auto-pause ("next CLI command auto-resumes") from paid-tier manual suspension.

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`8f2d720`](https://github.com/ryanwaits/secondlayer/commit/8f2d72038c28aca7bd91efb4b0c93f72bac469d3), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8), [`a74b01d`](https://github.com/ryanwaits/secondlayer/commit/a74b01d04ad901270a8592beef1a04db2250bb64)]:
  - @secondlayer/shared@3.0.0
  - @secondlayer/sdk@3.0.0
  - @secondlayer/stacks@1.0.0
  - @secondlayer/subgraphs@1.0.0
  - @secondlayer/bundler@0.3.1

## 3.2.0-beta.1

### Minor Changes

- Multi-format dispatch + `sl create subscription` scaffolder.

  - `@secondlayer/subgraphs`: 5 new format builders — Inngest events API, Trigger.dev v3 task trigger, Cloudflare Workflows, CloudEvents 1.0 structured JSON, and raw. The emitter dispatches on `subscription.format`; unknown values fall back to `standard-webhooks` with a warning log.
  - `@secondlayer/cli`: `sl create subscription <name> --runtime <inngest|trigger|cloudflare|node>` scaffolds a runtime-specific receiver project (package.json + src + README + tsconfig), then provisions the subscription via the SDK and writes the one-time signing secret into `.env`. Templates live at `packages/cli/templates/subscriptions/<runtime>/` and ship in the npm tarball.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@1.0.0-beta.2

## 3.1.2-alpha.0

### Patch Changes

- [`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Extend the README with a full `sl generate` section covering code generation against local `.clar` files, deployed contracts, and the plugin system (`clarinet`, `actions`, `react`, `testing`). Remove unused `secrets.ts` + `workflows.ts` command stubs that were never registered.

- [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing foundation (Sprint A) — switch from 14-day trial to activity-based auto-pause, org-level billing prep.

  - Migration 0046 drops `tenants.trial_ends_at` + index, adds `tenants.last_active_at timestamptz NOT NULL DEFAULT now()` with index `(plan, last_active_at) WHERE status = 'active'`
  - Migration 0047 adds nullable `tenant_id` to `usage_daily` (+ best-effort backfill for single-tenant accounts), widens the unique key to `(account_id, tenant_id, date)` so Sprint-C Stripe metering can bill per-tenant
  - `TrialExpiredError` + `TRIAL_EXPIRED` code dropped (dead after trial removal)
  - New `bumpTenantActivity(slug)` + `listIdleHobbyTenants(idleSince)` query helpers
  - CLI drops trial-days-left from `sl instance info` and `sl whoami`, drops `TRIAL_EXPIRED` handlers

- [`9f7e3e6`](https://github.com/ryanwaits/secondlayer/commit/9f7e3e6299720c8883b03bbde55bd763d93d576c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Pricing Sprint B — introduce the Hobby (free) plan + Nano compute.

  - New `hobby` PlanId in the provisioner + API routes + CLI. Nano spec: 0.5 vCPU / 512 MB RAM / 5 GB storage.
  - Biased container allocation (60/25/15, PG-heavy) for sub-1GB plans so Postgres's default `shared_buffers` isn't starved.
  - `sl instance create` defaults to `--plan hobby` (zero-friction entry). `sl instance resize` interactive prompt lists Hobby as the first option.
  - Dashboard `ProvisionStart` adds a Hobby card pre-selected by default.
  - Auto-resume on mint-ephemeral: every tenant-scoped CLI command that mints a 5-min JWT now transparently resumes a Hobby tenant that was auto-paused for idleness. Paid-tier manual suspensions (`sl instance suspend`) are never auto-resumed.
  - Dashboard banner copy differentiates Hobby auto-pause ("next CLI command auto-resumes") from paid-tier manual suspension.

- Updated dependencies [[`9fb9990`](https://github.com/ryanwaits/secondlayer/commit/9fb9990e99bbac053f15e6070a8c3c24da0c7c11), [`c201da9`](https://github.com/ryanwaits/secondlayer/commit/c201da96874da2ed34c3ab854b40344dd94d794c), [`5da9026`](https://github.com/ryanwaits/secondlayer/commit/5da9026271e4a3c7832af8c14579c2ad3b414db4), [`0459580`](https://github.com/ryanwaits/secondlayer/commit/04595805ece434021eca8e295c32c14e418d27d8), [`79f04c0`](https://github.com/ryanwaits/secondlayer/commit/79f04c06db14b22b053ac908eb68cbbaaa0d92d2)]:
  - @secondlayer/shared@3.0.0-alpha.0
  - @secondlayer/sdk@3.0.0-alpha.0
  - @secondlayer/stacks@1.0.0-alpha.0
  - @secondlayer/subgraphs@1.0.0-alpha.0
  - @secondlayer/bundler@0.3.1-alpha.0

## 3.1.1

### Patch Changes

- [`ca3feb0`](https://github.com/ryanwaits/secondlayer/commit/ca3feb00f85a58fa899ce873e9d2e0b7828c928c) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Ship a README with the CLI — documents the current command surface (auth, project, instance, subgraphs) + env vars + typed error codes. The npm page previously had no README because `README.md` wasn't in the package's `files` array.

## 3.1.0

### Minor Changes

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
  - @secondlayer/sdk@2.0.0

## 3.0.0

### Major Changes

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

### Patch Changes

- Updated dependencies [[`ebea60d`](https://github.com/ryanwaits/secondlayer/commit/ebea60da47f6fd12d1052166aa929951f5a0cb2b), [`7567649`](https://github.com/ryanwaits/secondlayer/commit/756764942865fbcc6d98608861abfbda2e175a86), [`26c090c`](https://github.com/ryanwaits/secondlayer/commit/26c090ce6290ddc5cf42ea8b72e87e80c1a3e786), [`416f7c4`](https://github.com/ryanwaits/secondlayer/commit/416f7c4a53bcc7c96362f23c19e9b715622819d7), [`2605a4f`](https://github.com/ryanwaits/secondlayer/commit/2605a4fb3b558c942cddef2955709088f1c67450)]:
  - @secondlayer/shared@2.0.0
  - @secondlayer/sdk@1.0.1
  - @secondlayer/subgraphs@0.11.8

## 2.2.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [[`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50), [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01), [`696124e`](https://github.com/ryanwaits/secondlayer/commit/696124e115dc64d88eede394bbf422eb9a514849)]:
  - @secondlayer/workflows@1.1.0
  - @secondlayer/bundler@0.3.0
  - @secondlayer/shared@1.1.0
  - @secondlayer/stacks@0.3.0
  - @secondlayer/subgraphs@0.11.7

## 2.1.0

### Minor Changes

- [`3b6d671`](https://github.com/ryanwaits/secondlayer/commit/3b6d6715bd16a317b8aa22dd6590aec3771b2d4e) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Add `sl workflows templates` subcommand. Run with no arguments to list all built-in workflow templates, or pass an id (e.g. `sl workflows templates whale-alert`) to print that template's source to stdout — pipe it into `workflows/<name>.ts` as a starting point.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/workflows@1.0.1

## 2.0.0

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

- [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7) Thanks [@ryanwaits](https://github.com/ryanwaits)! - - Introduce `@secondlayer/bundler`: shared esbuild + validate helpers (`bundleSubgraphCode`, `bundleWorkflowCode`) with typed `BundleSizeError` and per-kind caps (subgraphs 4 MB, workflows 1 MB). MCP and CLI now consume it instead of inlining esbuild.
  - Persist workflow TypeScript source alongside the compiled handler (`workflow_definitions.source_code`, migration `0030`). `upsertWorkflowDefinition` bumps the patch version on every update and throws `VersionConflictError` when `expectedVersion` does not match the stored row.
  - Extend `DeployWorkflowRequestSchema` and the SDK/CLI deploy path with `sourceCode` + `expectedVersion`, so `sl workflows deploy` populates the new column and surfaces conflict detection.
- Updated dependencies [[`2d61e78`](https://github.com/ryanwaits/secondlayer/commit/2d61e7822ee2b1dee28bdbccf92f1837c0fd05e5), [`b4a4bf1`](https://github.com/ryanwaits/secondlayer/commit/b4a4bf186d59edb29fbde7ffd8d8273d6390c7e9), [`f1b6725`](https://github.com/ryanwaits/secondlayer/commit/f1b67257d9d6eae413ea1f49c779522205a68fc7), [`d332f9c`](https://github.com/ryanwaits/secondlayer/commit/d332f9cb75638ff828ead721ce0e229100fd0e77), [`38e62e7`](https://github.com/ryanwaits/secondlayer/commit/38e62e74e600c353884fc89a5e22b8840a4d2689), [`eaa6115`](https://github.com/ryanwaits/secondlayer/commit/eaa61153f4a4247c42b132e022b5e972d2498883), [`e9c298c`](https://github.com/ryanwaits/secondlayer/commit/e9c298c828770e8ff538b957a7d7f38a7753900f), [`db333b1`](https://github.com/ryanwaits/secondlayer/commit/db333b1ea707516462f034ef13d37e5ff5fa01de)]:
  - @secondlayer/sdk@1.0.0
  - @secondlayer/shared@1.0.0
  - @secondlayer/workflows@1.0.0
  - @secondlayer/subgraphs@0.11.6
  - @secondlayer/bundler@0.2.0

## 1.12.2

### Patch Changes

- simplify gap display in subgraph status output

## 1.12.1

### Patch Changes

- fix(cli): only prompt confirmation for reindex, not fresh deploy

  Fresh deploys (new subgraph, no existing data) no longer show the destructive reindex confirmation prompt. The prompt now only appears when dropping and rebuilding existing data.

## 1.12.0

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
  - @secondlayer/subgraphs@0.11.0
  - @secondlayer/shared@0.12.0
  - @secondlayer/sdk@0.10.2
  - @secondlayer/workflows@0.0.3

## 1.11.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.11.0
  - @secondlayer/subgraphs@0.10.0
  - @secondlayer/sdk@0.10.1
  - @secondlayer/workflows@0.0.2

## 1.11.0

### Minor Changes

- feat: add workflows support across packages

  - @secondlayer/sdk: add workflows client
  - @secondlayer/cli: add `sl workflows` commands
  - @secondlayer/mcp: add workflow tools for AI agents
  - @secondlayer/indexer: add tx repair script for missing function_args and raw_result

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.10.0

## 1.10.1

### Patch Changes

- 885662d: feat(subgraphs): named-object sources with SubgraphFilter discriminated union

  Breaking: sources changed from `SubgraphSource[]` to `Record<string, SubgraphFilter>`. Handler keys are now source names, not derived sourceKey strings. Event data auto-unwrapped via cvToValue. New context methods: patch, patchOrInsert, formatUnits, aggregates.

- Updated dependencies [885662d]
  - @secondlayer/subgraphs@0.9.0
  - @secondlayer/shared@0.10.1
  - @secondlayer/sdk@0.9.1

## 1.10.0

### Minor Changes

- Deploy-resilient reindexing: abort support, auto-resume on startup, graceful shutdown, and `sl subgraphs stop` command.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.10.0
  - @secondlayer/subgraphs@0.8.0
  - @secondlayer/sdk@0.9.0

## 1.9.0

### Minor Changes

- Add 6-digit login code alongside magic link for dual auth (code entry + link click).

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.9.0
  - @secondlayer/sdk@0.8.1
  - @secondlayer/subgraphs@0.7.2

## 1.8.0

### Minor Changes

- [`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Add subgraph gap detection, tracking, and backfill across runtime, API, SDK, and CLI

### Patch Changes

- Updated dependencies [[`e4a6258`](https://github.com/ryanwaits/secondlayer/commit/e4a625854bea486efd62f9ebdf47a0791a850757)]:
  - @secondlayer/shared@0.8.0
  - @secondlayer/subgraphs@0.7.0
  - @secondlayer/sdk@0.8.0

## 1.7.0

### Minor Changes

- Add `subgraphs.backfill()` SDK method and `sl subgraphs backfill` CLI command for non-destructive block range re-processing.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.7.0
  - @secondlayer/subgraphs@0.6.0
  - @secondlayer/shared@0.7.1

## 1.6.8

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.7.0
  - @secondlayer/sdk@0.6.4
  - @secondlayer/subgraphs@0.5.7

## 1.6.7

### Patch Changes

- Updated dependencies []:
  - @secondlayer/shared@0.6.0
  - @secondlayer/stacks@0.2.2
  - @secondlayer/sdk@0.6.3
  - @secondlayer/subgraphs@0.5.6

## 1.6.6

### Patch Changes

- Migrate all zod imports from v3 compat layer to zod/v4 and fix type errors.

- Updated dependencies []:
  - @secondlayer/shared@0.5.1
  - @secondlayer/subgraphs@0.5.5

## 1.6.5

### Patch Changes

- Coerce numeric columns to BigInt in findOne/findMany results so arithmetic works correctly in handlers.

- Updated dependencies []:
  - @secondlayer/subgraphs@0.5.2

## 1.6.4

### Patch Changes

- CLI: bundle updated SDK with query response unwrap fix. Subgraphs: use NUMERIC for uint/int columns to handle Clarity values > bigint max.

- Updated dependencies []:
  - @secondlayer/subgraphs@0.5.1

## 1.6.3

### Patch Changes

- Serialize subgraph source objects to strings before sending to deploy API, fixing "Expected string, received object" error.

## 1.6.2

### Patch Changes

- Route ABI fetches through SecondLayer API proxy instead of Hiro public API.

## 1.6.1

### Patch Changes

- Prefer STACKS_NODE_RPC_URL over Hiro public API for ABI fetches in scaffold/generate commands.

## 1.6.0

### Minor Changes

- 4b716bd: Rename "views" product to "subgraphs" across entire codebase. Package `@secondlayer/views` is deprecated in favor of `@secondlayer/subgraphs`. All types, functions, API routes, CLI commands, and DB tables renamed accordingly.

### Patch Changes

- Updated dependencies [4b716bd]
  - @secondlayer/shared@0.5.0
  - @secondlayer/subgraphs@0.5.0
  - @secondlayer/sdk@0.6.0

## 1.5.1

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.5.0
  - @secondlayer/shared@0.4.0
  - @secondlayer/stacks@0.2.0
  - @secondlayer/views@0.3.0

## 1.5.0

### Minor Changes

- Replace session tokens with API keys as sole CLI credential. Login now creates a `cli-<hostname>` API key via temporary session, logout revokes it server-side, and sessionToken is removed from config.

## 1.4.1

### Patch Changes

- Updated dependencies [48e42ba]
- Updated dependencies [a070de2]
  - @secondlayer/shared@0.3.0
  - @secondlayer/stacks@0.1.0
  - @secondlayer/sdk@0.4.1
  - @secondlayer/views@0.2.4

## 1.4.0

### Minor Changes

- Add `getView()` standalone factory to `@secondlayer/sdk`. Mirrors `getContract()` — accepts a view def + plain options, `SecondLayer`, or `Views` instance; no `SecondLayer` instantiation required for view-only use cases.

  Generated `createClient` from `sl views generate` now takes `options?: { apiKey?: string; baseUrl?: string }` instead of `sl: SecondLayer`.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.4.0

## 1.3.0

### Minor Changes

- Add whoami command, --network global flag, hosted-mode doctor, testnet in setup wizard, shared 401 error handler with auth guidance, replace raw stdin with inquirer in auth login, hide local-only config for hosted users, improve webhook template, fix stale command references, remove duplicate top-level logs command

### Patch Changes

- Updated dependencies []:
  - @secondlayer/sdk@0.3.1

## 1.2.4

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.4
  - @secondlayer/shared@0.2.3
  - @secondlayer/views@0.2.3

## 1.2.3

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.3
  - @secondlayer/shared@0.2.2
  - @secondlayer/views@0.2.2

## 1.2.2

### Patch Changes

- Updated dependencies []:
  - @secondlayer/stacks@0.0.2
  - @secondlayer/shared@0.2.1
  - @secondlayer/views@0.2.1

## 1.2.1

### Patch Changes

- Restructure SDK into subpath exports (`@secondlayer/sdk/streams`, `@secondlayer/sdk/views`). Replace `StreamsClient` with `SecondLayer` class composing `Streams` and `Views` domain clients. Extract `BaseClient` abstract with shared request/auth logic. Default baseUrl to `https://api.secondlayer.io`.

- Updated dependencies []:
  - @secondlayer/sdk@0.3.0

## 1.2.0

### Minor Changes

- Migrate code formatter from Prettier to Biome JS API with import sorting and tabs

## 1.1.0

### Minor Changes

- feat(actions): optional senderKey with STX_SENDER_KEY env var fallback

## 1.0.0

### Major Changes

- BREAKING: Renamed all Stacks/Codegen references to SecondLayer
  - `StacksConfig` → `SecondLayerConfig`
  - `StacksCodegenPlugin` → `SecondLayerPlugin`
  - `StacksReactConfig` → `SecondLayerReactConfig`
  - `StacksProvider` → `SecondLayerProvider`
  - `useStacksConfig` → `useSecondLayerConfig`
  - `createStacksConfig` → `createSecondLayerConfig`
  - Config file: `stacks.config.ts` → `secondlayer.config.ts`

## 0.3.10

### Patch Changes

- Updated dependencies []:
  - @secondlayer/clarity-types@0.5.0

## 0.3.9

### Patch Changes

- fix: consolidated audit fixes - config regex, missing imports, type validation, error handling, code deduplication

- Updated dependencies []:
  - @secondlayer/clarity-types@0.4.2

## 0.3.8

### Patch Changes

- Fix generated code linting: map Clarity `none` type to TypeScript `null` instead of `any`

  This fixes Biome and other linter warnings for response types like `{ ok: null } | { err: bigint }` in generated constant getters.

## 0.3.7

### Patch Changes

- Hardening improvements based on audit findings:
  - Add composite type validation for lists (max length), tuples (required fields), and responses (ok/err shape)
  - Create ABI normalization layer for format compatibility (buffer/buff, read_only/read-only)
  - Enhance principal validation with contract name format checking
  - Consolidate type mapping utilities into shared module
  - Remove @secondlayer/clarity-types dependency from generated code for better DX
  - Inline validation utilities in generated code (CONTRACT_NAME_REGEX)

## 0.3.6

### Patch Changes

- Add composite type validation and consolidate shared utilities

  - Add validation for lists (max length), tuples (required fields), and responses (ok/err shape)
  - Add contract name format validation for principals
  - Create ABI normalization layer for buffer/buff and read_only/read-only compatibility
  - Consolidate toCamelCase implementations into clarity-types
  - Consolidate type mapping utilities into shared module

- Updated dependencies []:
  - @secondlayer/clarity-types@0.4.1

## 0.3.5

### Patch Changes

- Updated dependencies []:
  - @secondlayer/clarity-types@0.4.0

## 0.3.4

### Patch Changes

- Simplify generate command output to single success message

## 0.3.3

### Patch Changes

- Fix contractName to use original kebab-case for API calls while keeping camelCase for JS exports
  - Preserve `_directFile` flag through contract config transformation
  - Extract original contract name from address for API endpoints (vars, constants, maps)
  - Maintains `sbtcToken` for JS imports but uses `sbtc-token` for API URLs

## 0.3.2

### Patch Changes

- Fix lint issues in generated code and improve dependency DX
  - Remove useless else clauses after return statements (noUselessElse)
  - Replace control character regex with charCodeAt for ASCII detection (noControlCharactersInRegex)
  - Add warning when @stacks/transactions peer dependency is missing
  - Add @requires JSDoc tag to generated file header

## 0.3.1

### Patch Changes

- Auto-infer network from contract address prefix (SP/SM = mainnet, ST/SN = testnet) for maps, variables, constants, and read helpers. Network parameter is now optional with explicit override still supported for devnet testing.

## 0.3.0

### Minor Changes

- Add support for contract state (maps, variables, and constants)
  - Generate typed `maps` object with `get()` methods for reading map entries via Hiro API
  - Generate typed `vars` object with `get()` methods for reading data variables
  - Generate typed `constants` object with `get()` methods for reading contract constants
  - Add React hooks for maps (`useContractMapName`), variables (`useContractVarName`), and constants (`useContractConstantName`)
  - Constants hooks use `staleTime: Infinity` since values never change
  - Parse maps and variables from Hiro API contract interface responses

### Patch Changes

- Fix type safety for complex Clarity types in React hooks

  - Fix `mapClarityTypeToTS` to properly handle response, tuple, list, and optional types
  - React hooks now return proper TypeScript types instead of `any` for complex return values
  - Fix PostCondition types (use `PostCondition[]` instead of `any[]`)
  - Add proper parentheses for union types in list contexts (e.g., `(string | null)[]`)

- Updated dependencies []:
  - @secondlayer/clarity-types@0.3.0

## 0.2.5

### Patch Changes

- Fix issue with CommonJS bundling

- Updated dependencies []:
  - @secondlayer/clarity-types@0.2.2

## 0.2.4

### Patch Changes

- Clean up eager imports and heavy deps

- Updated dependencies []:
  - @secondlayer/clarity-types@0.2.1

## 0.2.3

### Patch Changes

- Fix --version flag to read version dynamically from package.json

## 0.2.2

### Patch Changes

- Replace Bun.Glob with fast-glob for Node.js compatibility

## 0.2.1

### Patch Changes

- Fix workspace dependency resolution for @secondlayer/clarity-types

## 0.2.0

### Minor Changes

- Initial monorepo release. The CLI now includes a new testing plugin for Clarinet SDK integration, and type inference is powered by the new @secondlayer/clarity-types package with runtime validation guards and value converters.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/clarity-types@0.2.0
