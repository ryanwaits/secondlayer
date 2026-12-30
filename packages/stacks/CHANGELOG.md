# @secondlayer/stacks

## 7.4.3

### Patch Changes

- d1fee20: Emit nested `{ tuple: { ... } }` print schemas in `subgraphs create` / `add --from-contract`, fall back to contract ABI sources (SIP-010, SIP-009, or public `contract_call` functions) in `subgraphs add` when a contract has no print events, omit nested `package.json` generation in `subgraphs scaffold` inside existing projects, support `order` (`asc` | `desc`) on `index.contractCalls.list`, clarify `ctx.upsert` `uniqueKeys` JSDoc, and replace the ES private `#code` field on `BaseError` so emitted `.d.ts` files compile without `skipLibCheck`.

## 7.4.2

### Patch Changes

- 26492f2: Support comma-separated Esplora failover URLs with bounded per-endpoint timeouts in Bitcoin RPC fallback.

## 7.4.1

### Patch Changes

- 17b3445: Classify Esplora fallback timeouts as `"timeout"` instead of `"aborted"`, and route `jev` classifier calls directly to TypeSafe (`api.typesafe.ai`) when `TYPESAFE_API_KEY` is set.

## 7.4.0

### Minor Changes

- d7a36b8: `client.pox5.getTotalSbtcStaked()` reads pox-5 `get-total-sbtc-staked`: custodied sBTC across all bonds, without L1 lockups.

### Patch Changes

- dec125e: `getTotalSbtcStakedForBond` documents that it returns every sat bonded to the bond, custodied sBTC and L1 lockups together.
- a029999: Nakamoto header parsers reject versions above 1 instead of misparsing them. Archive key registries and signed manifests accept an optional `signature_algorithm` and fail closed on anything other than `ed25519`; emitted manifest bytes are unchanged. PoX-5 Bitcoin address parsing enforces bech32 for witness v0 and bech32m for v1, and accepts valid all-uppercase SegWit addresses.

## 7.3.0

### Minor Changes

- 255d677: Add optional `esploraUrl` (`BITCOIN_ESPLORA_URL`) fallback with txid hash verification to `bitcoinRpcCall` for pruned Bitcoin nodes.

## 7.2.3

### Patch Changes

- 0087bec: Wire serializers reject overflowing and negative integers, non-20-byte c32 hashes, malformed contract principals and unknown post-condition principal types. `bytesToAscii` decodes large strings in chunks, and `parseUnits`/`formatUnits` require integer decimals. Nonce reconciliation resets by compare-and-set so in-flight reservations survive, `postgresStore` creates its table once and tolerates concurrent creation, `sponsorTransaction` releases its nonce on any failure, the reconciler stops cleanly and never overlaps, and `hiroNonceSource` ignores already-confirmed gaps.

## 7.2.2

### Patch Changes

- 3861f9b: Harden Clarity tuple and length-prefixed string deserialization bounds and serialize `memoryStore().reset()` with in-flight reservations.

## 7.2.1

### Patch Changes

- aeeaf0c: The WalletConnect pairing QR code now scans. The generator placed the second copy of its format information one module off, which shifted the data, and it left out the version information and the full alignment grid that versions 7 to 10 need. A pairing URI is version 8.

## 7.2.0

### Minor Changes

- 2cd6b34: `@secondlayer/stacks/bitcoin` exports `bitcoinRpcCall`, a Bitcoin Core JSON-RPC transport (Basic auth, optional timeout, typed `BitcoinRpcError` / `BitcoinRpcTransportError` whose messages never carry the node URL or credentials), and `bitcoinRpcConfigFromEnv`. `bitcoinRpcSource` uses it; its errors are unchanged except that a network failure no longer echoes the underlying fetch error text.

## 7.1.0

### Minor Changes

- f88f30f: Contract deploys leave the Clarity version out unless you pass `clarityVersion`, so the contract deploys at the epoch's version (Clarity 6 today, was a pinned Clarity 4). Stacks epoch 4.1 rejects every deploy that names a version; `clarityVersion` is deprecated.

## 7.0.0

### Major Changes

- fb999c2: sBTC deposits carry `recipient`, `fee` and `max_fee`. `recipient` is the Stacks principal the deposit minted sBTC to; before, the deposit's `sender` was always null. Breaking: the `sbtc_deposit` trigger and `on.sbtcDeposit` filter on `recipient` (was `sender`) and drop `requestId`; the deposit webhook payload drops `request_id`; `IndexSbtcDeposit` replaces `sender` and `recipient_btc_*` with `recipient`, `fee` and `max_fee`, and `sbtc.deposits.list` filters on `recipient`.

## 6.6.1

### Patch Changes

- 6d05d00: Clarity values are checked where they are built and written: `serializeCV` refuses a uint outside u128 or an int outside i128, `stringAsciiCV` refuses non-ASCII characters and strings past 1 MB, `hexToBytes` rejects a string that is not hex (it read `1g` as `1`), and `intToBigInt("")` throws instead of returning 0.

## 6.6.0

### Minor Changes

- 51f7f6c: `callContract` and the multisig client's `callContract` take `args`, like `readContract` and `simulateCall`. `functionArgs` still works and is deprecated. New `verifyMessage({ message, signature, publicKey })`; `verifyMessageSignature` is deprecated.
- 7847c03: `createWalletClient` now uses the address for its chain when the account comes from a local key, so `privateKeyToAccount(key)` works on testnet and devnet without `addressVersion`. Provider accounts are unchanged.

## 6.5.4

### Patch Changes

- f68684e: Remove unused tuning env vars in favor of fixed values, the no-op `verification` runtime module, the unreachable sBTC venue registry, finished one-time scripts, and the retired monthly tier values from the `api_keys.tier` type.

## 6.5.3

### Patch Changes

- 620be24: Package homepages, keywords and descriptions point at the docs.

## 6.5.2

### Patch Changes

- a119960: `toStreamsParams()` called without `extra` now returns the plain Streams params shape. The default was `Record<string, never>`, which intersected an index signature onto the result, so a literal of the same shape (or a `toEqual` against it under `@types/bun` 1.4.3) failed to type-check.

## 6.5.1

### Patch Changes

- 53a8012: `deserializeTransaction` reads a multisig public-key field flagged uncompressed (id `0x01`) as 33 bytes, matching consensus. Such transactions (e.g. mainnet block 57628) previously failed with a buffer underflow.

## 6.5.0

### Minor Changes

- 2562474: `getSignersAddress` returns the sBTC peg format active at the Bitcoin height: v1 `p2tr(aggregate pubkey)` below 972,295 and the v2 `tr(NUMS_V2, multi_a(threshold, signer/0/0, …))` from the registry signer set at and above it. With no options it reads the node's burn tip; pass `{ version }`, `{ burnBlockHeight }` or, off mainnet, `{ v2ActivationBurnHeight }`. A registry aggregate key must start with `0x02`/`0x03`: the v2 marker `0xFF || block hash` throws `SbtcV2MarkerError` from `getSignersPublicKey`, and `publicKeyToP2trAddress` rejects any other 33-byte prefix. New: `getSignerSet`, `deriveSbtcV2PegOutput`, `deriveSbtcSigningKey`, `assertRegistryAggregateKey`, `SBTC_V2_SIGNING_BURN_HEIGHT_MAINNET`, `SBTC_V2_INTERNAL_KEY`; `taprootTweakPubkey` takes an optional merkle root. Off mainnet, `getSignersAddress()` with no options now throws until you pass `version` or `v2ActivationBurnHeight`.

## 6.4.1

### Patch Changes

- af310c0: `classifyContract` now recognizes ABIs straight from a Stacks node, which spell read-only access `read_only`. Before, no node ABI matched any SIP standard by shape.

## 6.4.0

### Minor Changes

- 1b8999a: `print_event` triggers and subgraph print sources take `where`: equality on top-level keys of the decoded print tuple, spelled as the contract prints them (`where: { signer: [...] }`). An array is any-of (max 20), keys AND (max 10). Values match the field's JSON form: principals `SP…`, uints as decimal strings, bools `"true"`/`"false"`, buffers `0x…`.

  print_event `topic` now filters; before, it was ignored on webhooks and you received every print from the contract. (Production check at release prep: 0 active webhooks set `topic` on a `print_event` trigger.)

  `deserializeCV` builds principals straight from their bytes instead of re-validating the address it just encoded, roughly halving decode time for principal-heavy values.

## 6.3.0

### Minor Changes

- 7b30d57: bitcoinRpcSource reads Bitcoin Core's error body; sources throw BitcoinSourceError with a code

## 6.2.2

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.

## 6.2.1

### Patch Changes

- cbe0950: Documentation only: every `on.*` filter builder and validator in `@secondlayer/stacks/filters` now has a short description.

## 6.2.0

### Minor Changes

- 680401a: `verifyBlock` checks a block's transactions and names its writes by default.

  - verify: new `txs` link between `signatures` and `witness`: every transaction in the block body parses, and the txids hash to the header's tx merkle root (`tx-root-mismatch` otherwise). `result.transactions` holds `{ txid, raw }` per transaction. Epoch 2.x blocks, and a source that serves the header only, skip it with a note. `txMerkleRoot` and `blockTransactions` are exported.
  - verify: **new default.** The diff's writes are always named from the source's `getStateWrites` when it has any; `SecondlayerProofSource` now reads them from the free, rate-limited `/v1/proofs/writes/{height}` instead of the metered `/v1/index/state-writes`. A source with no writes for the block (404 or empty, as on the hosted API until its node delivers `state_writes`) or one that errors leaves the diff proven but unnamed with a note, never a failure. `result.writes` holds the named rows; each named `diff.writes` entry carries its proven `value`. `rows: true` now only adds the metered `vm_events` check.
  - verify: `BlockVerification` also reports the authenticated header's `blockHash`, `consensusHash` and `timestamp`.
  - cli: `secondlayer verify block` prints the `txs` line, names writes without `--rows`, and `--rows` only adds the `vm_events` check. `--json` lists transactions as txids.
  - stacks: `splitTransactions(bytes, count)` splits back-to-back serialized transactions into each one's exact bytes.

## 6.1.2

### Patch Changes

- connect: unwrap the JSON-RPC envelope Leather returns from `request()` (and surface envelope errors as `JsonRpcError`), so `connect()` returns `addresses` with Leather as with Xverse.

## 6.1.1

### Patch Changes

- c6d9f3e: Adds `MAINNET_PREPARE_CYCLE_LENGTH`, pox-5's reward-cycle prepare-phase length in burn blocks, for callers computing cycle freeze points without a node connection.

## 6.1.0

### Minor Changes

- b8528a0: Persist opt-in node `vm_events`. Index/Streams/subgraphs/webhooks take the five stored types. The node array order is the second clock (`ordinal` column is derived on insert). Classic Streams 1.0 cursor unchanged. Inner calls are `nested_contract_call`.

  Clock isolation: Streams cache keys include the resolved clock; VM Index reads clamp to the source tip; empty VM scans return the bounded empty-range sentinel; VM pages overlap reorgs by height; fork flip-back reconstructs node-shaped vm_events. Typed subgraph VM payloads preserve raw hex. SDK infers VM row types and forwards `txId`. OpenAPI declares the new Index filters.

  Re-mined txs last-writer-wins on persist columns. Archive the old transaction (block hash + execution fields) before moving ownership. VM deletes are height-only. `/blocks` and `/transactions` windows follow the ingest tip; envelope `block_height` stays decoded. VM HTTP subgraphs read that ingest tip. Classic `toStreamsParams()` stays Streams 1.0 vocab; VM members use `{ clock: "vm" }`. Bounded VM reads refuse inverted ranges. SDK `events.list` classic overloads exclude `clock: "vm"`; an unresolved clock returns the wire union. OpenAPI `tx_id` is VM-only.

  VM Index and Streams resume pages report checkpoint reorgs when matching events disappear, the next match is later, or the source tip rewinds. Rollbacks use block heights, independently of the classic reorg ordinal.

### Patch Changes

- Run on Bun 1.4.2. Bun 1.3.10 held `Connection: close` sockets open for its ~12s idle timeout when a handler awaited, so the node waited ~12s per observer POST. `@secondlayer/stacks` builds CJS without code splitting (Bun 1.4 rejects it); exports are unchanged.

## 6.0.0

### Major Changes

- 1026a01: Remove `@secondlayer/stacks/tools` and `/tools/btc`. Use `@secondlayer/mcp`.

## 5.1.3

### Patch Changes

- d1fdf46: Docs moved to stacks.secondlayer.tools.

## 5.1.2

### Patch Changes

- eb787f8: `getContract` no-arg read/call/buildCall methods no longer require a dummy `{}`.

## 5.1.1

### Patch Changes

- 1c840af: `getNonce` percent-encodes the address and throws `MalformedResponseError` when `/v2/accounts` omits `nonce`, matching `getBalance` / `getAccountInfo`.
- 12c57a6: `readContract` throws `ReadContractError` (`code: READ_CONTRACT_ERROR`) when `/v2/contracts/call-read` answers `okay: false`, and `MalformedResponseError` when `okay` is true but `result` is missing. Same message as before (the node cause). Exported from `@secondlayer/stacks`.

## 5.1.0

### Minor Changes

- d2889e1: Add `@secondlayer/stacks/simnet`: a `simnet()` transport so `getContract` and public/wallet actions run against Clarinet simnet. Optional peer of that entry only — the root SDK still does not load clarinet-sdk.

## 5.0.1

### Patch Changes

- `normalizeAbi` no longer drops `fungible_tokens`, `non_fungible_tokens`, `implemented_traits`, or `defined_traits`. Losing them meant a scaffolded SIP-010/SIP-009 subgraph fell back to a bare contract id for `assetIdentifier`, which matches zero rows, and left the token/trait type extractors resolving to `never`.

## 5.0.0

### Major Changes

- b1cad80: `/tools` and `/tools/btc` are deprecated in favour of `@secondlayer/mcp`; they still import until the next major but get no new tools. `ai` and `zod` move from dependencies to optional peer dependencies, so a project that only reads contracts installs neither and a project that imports either tools entry installs both itself. The tools themselves are patched while they last: `readContract` and `getTransaction` return Clarity results through `cvToJSON` (uint/int as decimal strings) instead of crashing on a bigint; every principal, contract id, function name, txid and block hash input is validated before a request is built, and the actions percent-encode path segments (`getBalance`, `getAccountInfo`, `getBlock`, `getAccountHistory`, `readContract`, the extended tx source), so a model-supplied value cannot steer a request to another route; `estimateFee` reports `source: "min"` with the relay minimum when the node has no estimate instead of zeros, fills missing tiers from the nearest lower one and reports `tiers` (how many the node returned); `getBlock` with no arguments returns one block object instead of the list envelope (SDK action too); `estimateFee` decodes hex without Node `Buffer`; the bare exports are the factory bound to the default client, which now also reads `STACKS_NETWORK`, `STACKS_NODE_RPC_URL` and `SL_API_URL`. Every `BaseError` carries a stable string `code` (`HTTP_REQUEST_ERROR`, `TIMEOUT_ERROR`, ...) derived from its `name` field, so it survives minified class names, and it also appears in `toJSON()`.

  BREAKING: `ContractCallError` and `ReadOnlyCallError` are removed (nothing ever threw them). `JsonRpcError.code` (the wallet's numeric JSON-RPC code) is renamed `rpcCode`; `code` is now the string `JSON_RPC_ERROR`. `cvToJSON` normalizes a buffer value that already carries `0x` instead of double-prefixing it.

- 0e443a3: Transport and nonce hardening: one `timeout` now covers headers and body, so a stalled response rejects with a new `TimeoutError` (`method`, `url`, `timeout`, `attempt`) instead of hanging, and a rejected fetch never leaves a live timer behind; `RequestOptions.signal` cancels a request from the caller's side and is never retried; `HttpRequestError` carries `url` and `method`. Broadcasts go out once (`retryCount: 0`) and a timed-out broadcast asks the node for the tx before failing. `resolveFee` returns `{ fee, tier }`, floors only on `NoEstimateAvailable` and rethrows every other estimator failure. `NonceStore.release(key, nonce)` (memory, Redis, Postgres) hands a nonce back when a send fails before the node accepts it, so `FeeTooLow` or an estimator outage no longer strands later transactions; `contract.buildCall` reads the confirmed nonce instead of consuming the manager. `multicall` caps reads in flight (`concurrency`, default 8). A canonical-only status source stretches `droppedGracePeriod` to the wait timeout.

  BREAKING: `indexSource`/`indexTxSource` go through the client transport (retries, timeout, typed errors) and no longer accept `fetchImpl`. The hosted `https://api.secondlayer.tools` default is gone: `baseUrl` defaults to the transport URL, and a missing URL, a Hiro transport, or a host that answers `/v1/index` with a non-JSON 404 rejects with `IndexSourceConfigError` (exported) instead of degrading to the confirmed nonce; a `baseUrl` on another host gets the transport's retry and timeout policy only, never its `apiKey` or `fetchOptions`. `apiKey` is now sent as `Authorization: Bearer` instead of `x-api-key`, matching what the instance accepts.

### Minor Changes

- 54decd0: Core correctness: tuple fields serialize in the node's byte order so SIP-018 hashes match `to-consensus-buff?`; the Clarity deserializer caps nesting at 64 levels, checks declared list and tuple counts against the bytes left, and every short read throws `SerializationError` instead of returning NaN; `Cl.principal` and `parseContractId` reject extra dot segments and undecodable addresses through `parsePrincipal`; `parseUnits`/`parseStx` refuse exponent-form numbers, empty strings and silent rounding with a descriptive `RangeError`; legacy Bitcoin addresses passed to `pox` now fail on a bad base58check checksum (one decoder shared with `pox5`, one `base58CheckEncode` in `bitcoin`); `apiKey` no longer appears on `transport.config`; `HttpRequestError.details` is capped at 4KB; `@scure/base` is declared as a dependency.

## 4.3.2

### Patch Changes

- 531a5e9: PoX-5 `parseBtcAddress` verifies Base58Check on legacy P2PKH/P2SH instead of accepting any 25-byte decode.
- 4a1c8d7: `formatBtcAddress` encodes legacy P2PKH/P2SH with `@scure/base` and portable `doubleSha256` instead of `Bun.CryptoHasher`.

## 4.3.1

### Patch Changes

- cc1c486: Annotate BtcAddress for bunup isolatedDeclarations (TS9013).

## 4.3.0

### Minor Changes

- bf9af7f: Prepare-aware pox-5 bond status and distribution-cycle inverses. `bondPhaseAtHeight` is unchanged.
- 4a92474: PoX-5 earned-reward reads and admin actions (`set-bond-admin`, `set-pause-admin`, `pause-rewards`). `pause-rewards` is irreversible.
- 06661a8: PoX-5 eligibility preflights (`eligibleStake`, `eligibleRegisterForBond`, `eligibleUnstake`, `eligibleUnstakeSbtc`, `eligibleClaimRewards`, `eligibleGrantSignerKey`, admin). Uncovered: `validate-stake!` trait and L1 merkle/script/amount/header checks.
- aaf1a87: pox-5 L1 P2WSH reclaim (locktime and early-exit spends). Import from `@secondlayer/stacks/pox5`. Adds `@scure/btc-signer`.
- 4e16447: Map SIP-044 SpvProof onto pox-5 L1LockupOutput (14-sibling cap).
- 064413e: One-call pox-5 L1 register metadata plus script guards for unlock height 0 and uncompressed pubkeys.
- 3fd9bf1: PoX-5 signer calldata encoder and Bitcoin address parse/stringify (SIP-005 pox-addr tuples).

## 4.2.0

### Minor Changes

- 6aa8b40: Add getDataVar node read for private contract data-vars via GET /v2/data_var.

## 4.1.0

### Minor Changes

- 1d656b4: Close stacks.js 7.4–7.6 holes in the unfrozen slice: Pc.ustxToLock / willPerformPox\*, NFT maybe-sent, originator PC mode, SIP-018 hash (and hashStructuredData), pox-5 error codes + /v2/pox sbtcContract, default Clarity4 deploys.

## 4.0.0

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

## 3.3.1

### Patch Changes

- 43a0a62: Point the testnet sBTC constants at the live deployment. The testnet reset
  retired the previous address, so every testnet sBTC call resolved to a contract
  that no longer exists.

## 3.3.0

### Minor Changes

- One principal parser for the package. `parsePrincipal` and `CONTRACT_NAME_REGEX` are now exported from `@secondlayer/stacks/utils`, and both the ABI guards (`isPrincipal`, `isStandardPrincipal`, `isContractPrincipal`) and the filter validators (`isPrincipal`, `assertPrincipalish`, `assertContractId`) use it.

  This closes two validation holes that were live in opposite directions: the ABI guards accepted principals with more than one dot segment (`SP….token.extra`), and the filter validators accepted contract names that break the Clarity grammar (`SP….9bad`, over-long names) — the latter producing a silent zero-row query rather than the throw the asserts exist for. Contract names containing `_` are now accepted, which the ABI guards previously rejected despite being legal.

## 3.2.0

### Minor Changes

- eb8dafc: Sprint of filter-surface convergence, without unifying what should not unify (see the new ADR, docs/internal/charter/index-vs-streams.md).

  Aliases both directions: `/v1/streams/events` accepts `event_type=<single>` (folds into `types`), `/v1/index/events` accepts `types=<single>` — two or more values are refused naming the reason (Index pagination is keyed per event type). CLI mirrors: `sl streams events --event-type`, `sl index events --types`.

  Streams filter parity: the top-level `consume()` iterator accepts the labelled `filters` map (the page-handler `events.consume` always did), and `replay()` narrows its LIVE TAIL with `types`/`notTypes`/`filters` — the dump phase stays all-type by design (block-partitioned parquet).

  Top-level `types` now narrows at compile time: `list`/`stream`/`consume` with a literal `types: ["ft_transfer"]` return rows typed as exactly those union members, matching what labels and Index reads already did. `StreamsEventsEnvelope` and `StreamsBatch` are row-generic; `StreamsEventOfTypes` is exported.

  `@secondlayer/stacks`: `factory` (dynamic address discovery — a router plus pools created after you deploy) is now part of the canonical filter vocabulary on `contract_call` and `print_event` members. `toSubgraphSource()` keeps it; every other projection throws naming it Subgraphs-only, so it can never silently widen or vanish. Deferred deliberately: `maxAmount` and `contractId` on ft/nft members await verification of the subscriptions delivery-side matcher — adding schema fields a matcher ignores would create silent no-op filters, the bug class this vocabulary exists to kill.

## 3.1.0

### Minor Changes

- 0fff1ab: Three filter-union fixes from the cross-surface audit: renames stop masquerading as capability gaps, and one runtime 400 becomes a projection-time throw.

  `on.stxLock({ lockedAddress }).toIndexParams()` now projects to `sender` — the Index normalizes stx_lock's locked address INTO the `sender` column, so refusing the field was wrong. Same for `on.contractCall({ caller }).toContractCallsParams()`: the endpoint filters by tx sender, which IS the caller. Both Streams throws stay — the raw payload key there really is `locked_address`.

  `trait` together with `contractId` now throws at projection time naming the fix ("the Index treats them as mutually exclusive — drop one, or use a subgraph source, which ANDs the pair") instead of reaching the server as a 400. Every other Index-unexpressible input already behaved this way.

  The projection param shapes now declare what the projections always passed through: `contractId` is `string | readonly string[]` on the Index, contract-calls, and Streams fragments — destructuring a contract set no longer types as a lone string. And the wildcard refusal message no longer claims wildcards are "Subscriptions-only": Subgraph sources support them too, and always did.

## 3.0.1

### Patch Changes

- 0773b4c: Two silent-wrong-results fixes from the filter-surfaces audit.

  `streams.events.stream({ filters })` now actually forwards the labelled OR-groups. The param was declared and the underlying iterator supported it, but the client never passed it through — a caller narrowing with labels got the FULL unfiltered firehose, billed per row, with no error. `list`, `consume`, and `subscribe` were unaffected.

  `@secondlayer/stacks`: wildcards inside a `contractId` array are now refused at projection time like scalar wildcards always were. The guard checked only scalar values, so `on.print({ contractId: ["SP….pool-*"] }).toIndexParams()` reached the wire as a literal `IN ('SP….pool-*')` — the silent zero-row match the filter union exists to kill. Subgraph sources keep wildcard support, unchanged.

## 3.0.0

### Major Changes

- 4369792: **Breaking:** `on` is now the chain-event filter union at the root of `@secondlayer/stacks`, not a second set of factories.

  The name previously held an older namespace keyed on snake_case database column names and typed `Record<string, FilterClause>` — so a typo in a column name compiled and silently matched nothing. It had no consumers. It is removed, along with the `Filter`, `FilterClause`, `FilterOperator`, `FilterPrimitive`, `SubscriptionFilterSpec`, `BnsAction`, `FactoryTarget`, and `PoxFunction` types it exported.

  `import { on } from "@secondlayer/stacks"` now gives you the typed union — per-event-type fields, and explicit projections onto each surface (`.toIndexParams()`, `.toStreamsParams()`, `.toChainTrigger()`, `.toSubgraphSource()`). It is the same object as `@secondlayer/stacks/filters`; both paths are supported.

  If you used the old `on.transferTo(...)` / `on.bnsName(...)` / `on.poxStack(...)` factories, build the equivalent filter with `on.ftTransfer({ … })` etc. and project it onto the surface you're calling.

  SDK: `events.walk({ fields })` now narrows its yielded row type the way `events.list` already did — it forwards `fields` to the wire, so without the overload it yielded stripped rows while the type promised every column. The callable `index.events({ fields })` shorthand narrows too. `events.consume` no longer accepts `fields`: the consume loop never forwarded it, so it type-checked and was then silently dropped.

## 2.22.0

### Minor Changes

- 12d1d6b: Subgraph handlers can read contract state. `readContractAt(ctx, contractId, abi, options)` returns the ABI's camelCased read-only methods — same shape as `getContract`, minus `call`, since a handler indexes the chain and never writes to it.

  Every read is pinned to the block being processed via its `index_block_hash`, so a handler stays a pure function of its block and a reindex produces byte-identical rows. A block whose id was never persisted throws rather than falling back to the node's tip. Results are memoized in Postgres (`chain_read_cache`, keyed on the block id so a reorg-replaced block can't inherit the orphaned fork's answer); `cache: "contract-constant"` resolves a value once for the contract instead of once per block, which is what makes a full backfill affordable.

  Needs `STACKS_NODE_RPC_URL` on the subgraph processor — the node you already run, no new service. `SUBGRAPH_CHAIN_READ_CONCURRENCY` (default 4) bounds concurrent node reads.

  Also:

  - `@secondlayer/stacks`: `readContract` accepts a `tip` to evaluate against a specific block; `buildFunctionArgs`, `isResponseOutput`, `clarityValueToJSUntyped`, and the `UnwrapResponse` type are exported for building typed call layers.
  - Index `/v1/index/blocks` rows carry `index_block_hash`.
  - `createTestContext(schema, { reads })` stubs chain reads by `"<contract>.<function-name>"`, so handler unit tests stay offline; an unstubbed read throws naming the key.
  - The `sip-010-balances` starter labels tokens with their real symbol and decimals, and hoists its schema with `defineSchema`.

## 2.21.1

### Patch Changes

- 94c0e81: `ContractCallSpec` and `PrintEventSpec` accept a contract SET (`string | readonly string[]`), matching the subgraphs filter. `toChainTrigger()` throws for a set rather than silently taking the first entry — a chain trigger targets one contract, so watching a fraction of what the filter says would be worse than a loud error. Index and Subgraphs projections carry the set through.

## 2.21.0

### Minor Changes

- 14e0968: `normalizeAbi` / `normalizeAccess` / `normalizeType` now ship from `@secondlayer/stacks/clarity` (they were CLI-only). A raw Hiro API or Clarinet SDK ABI — `buffer` instead of `buff`, `read_only` instead of `read-only`, function outputs wrapped as `{ type: … }` — can be normalized anywhere, without the CLI installed, before it reaches anything that types off it.

  `PrintFieldType` in `@secondlayer/stacks/filters` widens to match the subgraphs `PrintField` vocabulary (nested tuples, lists, optional fields), so a filter carrying a nested `prints` declaration still round-trips through `toSubgraphSource()`. New `PrintScalarType` export for the scalar-only subset.

## 2.20.1

### Patch Changes

- 39ba91e: `fromSubgraphSource` now returns `ChainEventFilter<SubgraphMemberType>` (the non-sBTC members), so `toSubgraphSource()` and the other projections are visible on its result — previously the full-union instantiation collapsed the conditional projection methods and the round-trip failed to typecheck. New `SubgraphMemberType` / `SubgraphSourceSpec` exports.

## 2.20.0

### Minor Changes

- b4930cd: New `@secondlayer/stacks/filters` subpath — the canonical chain-event filter vocabulary. One chain event was spelled five different ways across Index, Streams, Subgraphs, and Subscriptions (with three incompatible `minAmount` types among them); `on.*` is now the single spelling, projected explicitly to each surface:

  ```ts
  import { on } from "@secondlayer/stacks/filters";

  const usdc = on.ftTransfer({ assetIdentifier: USDC, minAmount: 1_000_000n });

  sl.index.events.list(usdc.toIndexParams({ limit: 100 })); // pull
  sl.streams.events.consume({ ...usdc.toStreamsParams(), onBatch }); // stream
  sl.subscriptions.create({ name, url, triggers: [usdc.toChainTrigger()] }); // push
  defineSubgraph({ sources: { usdc: usdc.toSubgraphSource() } }); // index
  ```

  - A surface a member can't reach is a **missing method** (compile error): the five `sbtc_*` types have only `toChainTrigger()`, `contract_call` has `toContractCallsParams()` instead of `toIndexParams()`.
  - A field a surface can't express **throws at projection time** (`trait` on Streams, `minAmount` on Index reads, wildcards outside Subscriptions) — never a silent zero-row or over-wide match.
  - Amounts are `bigint` in the vocabulary and stringify at exactly one place (`toChainTrigger()`), so a spread bigint can never reach `JSON.stringify`.
  - Filters validate at construction: a contract id passed as an asset identifier, or a malformed principal, fails immediately with a message naming the fix.
  - `prints`/`abi` literals are preserved through `toSubgraphSource()`, so `defineSubgraph` handler narrowing survives.
  - `DECODED_EVENT_TYPES` now lives here (the leaf of the dependency graph); `@secondlayer/shared` re-exports it unchanged. `isPrincipal`/`assertPrincipalish` and friends are exported for standalone use.
  - The older snake_case row-filter factories under the root `on` export are deprecated in favor of this module and will be removed in the next major.

  Round-trip property tests gate this in CI: every member with every field set must satisfy the server's strict trigger schema, and every production subgraph source must survive `toSubgraphSource(fromSubgraphSource(f))` unchanged.

## 2.19.2

### Patch Changes

- 025779e: `fetchWithRetry` now honors a server-sent `Retry-After` header (delta-seconds or HTTP-date) on 429/503 instead of always using the linear backoff. Values above 60s fall back to the normal backoff so a transport-level retry never stalls for minutes.

## 2.19.1

### Patch Changes

- 64d75ff: Fix `POX5_ACTIVATION_BURN_HEIGHT_MAINNET` being typed as `unknown` in 2.19.0. Aliasing it to `EPOCH_4_ACTIVATION_BURN_HEIGHT_MAINNET` left the declaration without an explicit annotation, so the `.d.ts` emitter fell back to `unknown` and any arithmetic or numeric comparison against the constant failed to typecheck. It is annotated explicitly again and resolves to the `960230` literal, as it did in 2.18.0.

## 2.19.0

### Minor Changes

- 43e003d: Add `EPOCH_4_ACTIVATION_BURN_HEIGHT_MAINNET` (Bitcoin burn block 960,230) in a new `epochs.ts`, re-exported from `@secondlayer/stacks/bitcoin`. Epoch 4.0 carries both SIP-044 (the native Bitcoin SPV built-ins / Clarity 6) and SIP-045 (`pox-5` Bitcoin Staking) — one fork, one height — so the bitcoin and pox5 modules now resolve it from a single constant instead of each carrying their own. Only mainnet has a fixed height; on other networks read it from the node (`getPox5Activation`) or pass it explicitly.
- 5838f14: `@secondlayer/stacks/bitcoin`: `verifyBitcoinPayment` now resolves the published reference `spv-adapter` on mainnet when `contract` is omitted — `SPV_ADAPTER_CONTRACTS.mainnet` points at `SP2M1DE95TS0QBM4K893X6ST49FFJ53CCX9CYWNVY.spv-adapter`, the read-only wrapper over the SIP-044 built-ins deployed at Stacks Epoch 4.0. Testnet is deliberately absent: Stacks testnet has no Epoch 4.0, so the built-ins do not exist there and callers must pass an explicit `contract`; the thrown error now says so instead of advising callers to wait for activation.

## 2.18.0

### Minor Changes

- 4e572d6: Add `POX5_EVENT_TOPICS` / `Pox5EventTopic` and `POX5_CONTRACT_ID_MAINNET` to the pox5 module — the 19 print-event topic strings emitted by `pox-5.clar` (verified against stacks-core 4.0.1) and the fully-qualified mainnet boot contract id, for event decoders and monitors.

## 2.17.0

### Minor Changes

- Route pox5 through typed `getContract` with a committed, drift-guarded ABI.

  - All 13 wallet actions and 12 reads now run through a curated 25-function pox-5 ABI (`pox5/abi.ts`), machine-extracted from the boot contract and pinned by a simnet drift test — a stacks-core contract change fails the build, not your integration.
  - Every action's arguments are checked at compile time (wrong name or type is a `tsc` error), and every public function gains `buildCall` for unsigned-transaction flows. Wallet payloads are byte-identical (14 simnet pin tests unmodified).
  - **Breaking**: the 12 individual `client.pox5.*` reads return JS-mapped values instead of `ClarityValue` — `uint` → `bigint`, tuples → camelCase objects, `null` for absent optionals, response ok auto-unwrapped. `getStakerState` still returns raw `ClarityValue` fields. pox5 shipped days ago and pre-activation, so real-world impact is minimal.

## 2.16.0

### Minor Changes

- Add typed `cvTo*` narrowing helpers, memoize transaction serialization, and preserve `_multisig` through wallet round-trips.

  - New helpers `cvToBigInt`, `cvToString`, `cvToBuffer`, `cvToBoolean`, `cvToPrincipal` narrow a `ClarityValue` to a typed primitive or throw a descriptive error. `cvToJSON`/`cvToValue` are unchanged — the helpers are opt-in.
  - `serializeTransaction` is memoized per transaction object (`WeakMap`), removing redundant serializations across multisig and sponsored signing flows. Wire bytes are unchanged; in-place mutations (`setUnsignedFee`, and fee estimation in `getContract`'s `buildCall` and the multisig client decorator) invalidate the cache.
  - `_multisig` is now a typed optional field on `StacksTransaction`, preserved across provider-wallet round-trips via `serializeTransactionWithMeta` and an optional `meta` param on `deserializeTransaction`. Multi-sig auto-detection no longer breaks after `stx_signTransaction` returns a fresh transaction.
  - Tests: nonce reconciler tests run on a deterministic injected clock (no real timers).

## 2.15.1

### Patch Changes

- Harden node response parsing, validate AI tool inputs, and add 78 characterization tests.

  - `getAccountInfo`/`getBalance`: guard against `null` node responses
  - `estimateFee`: validate node response shape before mapping
  - `connect/request`: use real `isClarityValue` guard from `clarity/bridge`
  - `tools/btc`: strict Bitcoin address regex + URL-encode before interpolation
  - `tools/fee`: hex format validation + try/catch around deserialization
  - Tests: `Pc` builder, all AI tools, account derivation vectors, request guard

## 2.15.0

### Minor Changes

- 2586ebe: PoX-5 Bitcoin Staking (SIP-045) — new `@secondlayer/stacks/pox5` module, pinned against the final contract in stacks-core 4.0.0 (Epoch 4.0 activates at Bitcoin block 960,230, ~2026-07-29).

  - `pox5()` client extension: 13 wallet actions (`setupBond`, `registerForBond` with sBTC or proven-L1-lockup paths, `stake`, `stakeUpdate`, `unstake`, `unstakeSbtc`, `announceL1EarlyExit`, rewards, signer grants) that inherit fee tiers, nonce management, and typed broadcast errors; 12 curated reads plus `getStakerState()` — a staker's whole position in one batched multicall.
  - Chain-reported activation gating: `isActive()` / `getActivation()` read `/v2/pox` `contract_versions` — no hardcoded heights, integrations shippable before the fork.
  - Off-chain L1 tooling that works pre-activation: `buildLockupScript` / `buildLockupAddress` (CLTV + early-exit witness script, network-aware p2wsh incl. regtest), SIP-018 signer grants (`computeSignerGrantHash`, `signSignerGrant` in RSV order, `verifySignerGrant`), and cycle/bond-phase math anchored on chain parameters.
  - Verification: script and grant-hash ports are byte-compared against the actual pox-5 boot contract read-onlys in Clarinet simnet (Epoch 4.0), and every wallet action is pinned against the boot contract interface — name, arity, and argument types — through the real build→sign→broadcast path.

## 2.14.1

### Patch Changes

- `HttpRequestError` and `MalformedResponseError` (added in the last release) are now re-exported from the package root — they were reachable via `./errors` internals but missing from `@secondlayer/stacks`'s curated root export list.

## 2.14.0

### Minor Changes

- Transport and action surface consolidation:

  - HTTP transport now throws a typed `HttpRequestError` (carries `status`) on any non-2xx response, instead of silently returning the error body as if it succeeded. Also now retries on `429` (previously only 5xx and network errors retried). **Behavior change**: code that previously read a 404/401 response body directly off `client.request(...)` will now see a thrown `HttpRequestError` instead — `getTransaction`/`waitForTransactionReceipt` and `sendTransaction`'s broadcast-rejection handling already account for this.
  - New actions: `getContractSource` (`/v2/contracts/source`, node-RPC only), `getRawBlock` (`/v2/blocks/{height}`, raw node RPC — distinct from `getBlock`'s Hiro extended-API shape), `getAccountHistory`, `getMempoolStats`, `getNftHoldings` (promoted from the AI-tools layer into real SDK actions, also available via `client.*`).
  - New `MalformedResponseError` thrown by `getBalance`, `getAccountInfo`, `getMapEntry`, `getBlockHeight`, `getBurnBlockHeight` when a node response is missing an expected field, instead of failing with an opaque native error.
  - BNS `canRegister`/`getZonefile` no longer swallow network/transport failures into a misleading "available"/`null` result — only a contract-level `(err ...)` response (name genuinely unresolved) is treated that way now.

## 2.13.0

### Minor Changes

- 837dfc5: Bitcoin address derivation + network-aware sBTC signers address.

  - `mnemonicToBitcoinKeys(mnemonic, { type: 'p2wpkh' | 'p2tr', network?, accountIndex?, changeIndex?, addressIndex? })` derives the paired BTC account from the same mnemonic as your Stacks account — BIP84 (`bc1q…`) and BIP86 (`bc1p…`) paths, validated against the official test vectors. Pure derivation, zero new dependencies.
  - New `@secondlayer/stacks/bitcoin` helpers: `publicKeyToP2wpkhAddress`, `publicKeyToP2trAddress`, and `taprootTweakPubkey` (BIP341 key-path tweak). `BitcoinNetwork` gains `'regtest'` (`bcrt` hrp + testnet version bytes).
  - sBTC extension: `client.sbtc.getSignersPublicKey()` reads the current signer-set aggregate key from `sbtc-registry`; `client.sbtc.getSignersAddress()` derives the signers' taproot deposit address, network-aware from `client.chain` (mainnet `bc1p…`, testnet `tb1p…`, devnet `bcrt1p…`) — verified against the live mainnet signers wallet.
  - `formatBtcAddress` accepts an optional `network` param (default mainnet, back-compat) for testnet/regtest withdrawal-event decoding.

## 2.12.0

### Minor Changes

- Transaction lifecycle upgrades: fee tiers, confirmation waits, typed rejections.

  - `fee` on `transferStx`/`callContract`/`deployContract`/`sponsorTransaction` now accepts `'min' | 'low' | 'mid' | 'high'` alongside exact amounts. `'min'` is the minimum relay fee (1 uSTX/byte, computed offline); estimation failures fall back to `'min'` instead of throwing — or, for `sponsorTransaction`, broadcasting a doomed 0-fee tx. Fee tiers with provider (wallet) accounts throw, since the wallet sets its own fee.
  - New `waitForTransactionReceipt` and `getTransaction` public actions (also on `client.*`): poll until mined with N confirmations, decoded Clarity result on the receipt, typed `TransactionAbortedError` / `TransactionDroppedError` / `WaitForTransactionTimeoutError` rejections, reorg-tolerant confirmation counting. Status sources are pluggable — default reads `/extended/v1/tx` on the transport host; `indexTxSource()` reads Secondlayer's index and gets the chain tip in the same response.
  - `sendTransaction` gains `wait?: boolean | number`; x402 `sponsorAndBroadcast` gains the same, so settlement can await the payment landing.
  - `BroadcastError.reason` is now a literal union of all 26 stacks-node rejection strings, with `reasonData` and `txid` attached. Nonce-conflict detection matches typed reasons exactly before falling back to message sniffing.

## 2.11.0

### Minor Changes

- Typed contract client upgrades:

  - `TypedAbi` brand (`@secondlayer/stacks/clarity`): codegen fuses named per-function type aliases onto the generated ABI const; `getContract` resolves the brand so hovers and type errors show `TokenTransferArgs`-style aliases instead of expanded conditional types. Un-branded `as const` ABIs keep working via structural inference. New type exports: `TypedAbi`, `ContractTypes`, `AbiTypesOf`.
  - `contract.buildCall.*`: build unsigned contract-call transactions for wallet-signs-later flows — never broadcasts; `publicKey` defaults to the client account, fee/nonce auto-resolved when omitted. New exports: `ContractBuildCallOptions` (`/actions`), `publicKeyToAddress` (`/utils`).
  - `jsToClarityValue`: pre-built ClarityValues pass through anywhere (escape hatch); buff args accept hex strings (0x optional), tagged `{ type: 'ascii' | 'utf8' | 'hex', value }` objects, `Uint8Array`, or a `BufferCV`. New export: `isClarityValue` (`/clarity`).
  - Fix: read-method return types for `(response ok err)` outputs now unwrap to the `ok` type — previously the `{ok}|{err}` union could collapse to `unknown`.

## 2.10.0

### Minor Changes

- SIP-045 staking/pox post-condition wire support: decode/encode 0x03 Staking and 0x04 PoX post-conditions, fail loud on unknown PC asset types instead of misaligning the reader, add `ClarityVersion.Clarity6`, `PoxConditionCode`, and `staking-postcondition`/`pox-postcondition` builder types (stacks.js 7.5.0-compatible naming, byte-identical wire encoding).

## 2.9.1

### Patch Changes

- d469df4: `@secondlayer/stacks/bitcoin`: `verifyBitcoinPayment`'s `contract` is now optional — it resolves the reference `spv-adapter` from `SPV_ADAPTER_CONTRACTS` for the target network (throws a guided error until one is deployed at Epoch 4.0). Adds `getSpvAdapter(network)` and `spvAdapterPrincipal(ref)` accessors so the adapter principal lives in one place.

## 2.9.0

### Minor Changes

- ceca96d: Add `@secondlayer/stacks/bitcoin` — trust-minimized Bitcoin SPV primitives for the SIP-044 (Clarity 6) native built-ins. Off-chain proof construction (`parseBitcoinTx`, `buildMerkleProof`, `buildTxProof` with trustless `bitcoinRpcSource`/`esploraSource`/`fallbackProofSource`), Clarity codecs (`encodeMerkleProofArgs`, `decodeTxOutput`, `parseOutputScript`), the verifier binding (`bitcoinVerifier`, `isClarity6Active`), and the high-level `verifyBitcoinPayment` action. The off-chain surface works today against live Bitcoin data; on-chain verification requires Clarity 6 / Epoch 4.0.

## 2.8.1

### Patch Changes

- 33037d9: Validate principal/contract inputs at the wallet-action boundary: transferStx checks `to`, callContract validates the contract id before both the provider and local paths, and deployContract checks `contractName`. Malformed input now fails fast with a clear message instead of being forwarded to the wallet or surfacing a cryptic encoder error.

## 2.8.0

### Minor Changes

- 5dfd9f0: Nonce coordination (`createNonceManager`, `redisStore`/`postgresStore`, mempool-aware sources) is now a supported primitive for multi-broadcast and smart-wallet backends — no longer part of the frozen wallet-half.

### Patch Changes

- ef887b2: Harden nonce manager: reconciler no longer leaks unhandled rejections from a throwing onError callback; getNonce throws a clear error on a malformed node response.

## 2.7.0

### Minor Changes

- ef12c7c: Add mempool-aware nonce sources and silent-drop reconciliation.

  The default `jsonRpcSource` reads only the confirmed nonce; these additions fold pending (mempool) txs into the next-nonce computation and self-heal silently-dropped txs. The gap-filling core is generic and the pending source is pluggable — you are never locked to any one provider.

  - `mempoolAwareSource({ getPending, getConfirmed? })` — gap-filling core; bring your own pending-nonce fetch. Returns the lowest free nonce ≥ confirmed (fills gaps, unlike `possible_next_nonce` which strands them). Degrades to the confirmed floor if `getPending` fails.
  - `indexSource({ baseUrl?, apiKey? })` — prebuilt over Secondlayer's `/v1/index/mempool` (configurable `baseUrl`, keyless by default). Note: our mempool is a go-forward single-node observed view.
  - `hiroNonceSource({ baseUrl })` — off-the-shelf, non-Secondlayer source over Hiro's `/extended/v1/address/{address}/nonces`; fills the lowest detected gap first.
  - `reconcileNonce(manager, { client, address, source })` + `startNonceReconciler(...)` — periodically reconcile a tracked nonce against an authoritative source, healing drift that produces no broadcast error (dropped/GC'd mempool tx, or chain advancing past the local view). Single-writer: run the reconciler in one process. Adds `peek` to `NonceManager`/`NonceStore`.
  - `nextFreeNonce(confirmed, pending)` exported for direct use.

  The defaults remain node-agnostic with zero Secondlayer dependency; all mempool-awareness is opt-in.

## 2.6.0

### Minor Changes

- 3c87bdf: Add `createNonceManager` for mempool-safe sequential nonces across rapid broadcasts.

  Wallet actions (`transferStx`, `callContract`, `deployContract`, `sponsorTransaction`, multisig) now resolve nonces through an optional client-level `nonceManager` instead of always reading the confirmed `/v2/accounts` nonce — so broadcasting many transactions back-to-back from one account no longer collides (`ConflictingNonceInMempool`).

  - `createNonceManager({ source?, store? })` — viem-style manager with `consume`/`reset`.
  - `jsonRpcSource()` — node-agnostic confirmed-nonce floor (default; no Hiro dependency).
  - `memoryStore()` — in-memory, per-address-serialized allocation (default; single-process).
  - `redisStore({ redis })` / `postgresStore({ sql })` — durable, cross-process stores for multi-builder / smart-wallet-as-a-service deployments. The atomic reserve lives in the datastore (Redis `EVAL`/`INCR`, Postgres upsert under a row lock), so it doubles as the cross-process lock and survives restarts. Dependency-injected — pass your own `Bun.redis`/`Bun.sql` client; no global `Bun` reference.
  - On a nonce-conflict broadcast rejection, the manager resets and re-syncs to the confirmed floor (dropped-tx / reorg recovery).

  Wire it via `createWalletClient({ ..., nonceManager: createNonceManager() })`. Passing an explicit `nonce` still bypasses the manager.

## 2.5.2

### Patch Changes

- 543f0a4: Consolidate duplicate `biome-ignore` comments in `tools/` (no behavior or API change).

## 2.5.1

### Patch Changes

- 2132e2e: Scrub remaining references to the removed Datasets surface from READMEs, templates, and code comments.
- 7a9a0d2: README marks the wallet half (connect, walletconnect, subscriptions, bns, pox, stackingdao) as frozen — shipped and working, no further investment, removal possible in a future major. The data-path modules (clarity, actions, transactions, utils) are unaffected.

## 2.5.0

### Minor Changes

- 8f2de58: Add `@secondlayer/stacks/x402` settlement primitives for the x402 payment rail: `buildExactTransfer` (exact-amount, Deny-mode post-conditioned, sponsored origin-only transfer for STX or SIP-010, challenge nonce bound to the ≤34-byte memo) and `sponsorAndBroadcast` (sponsor-sign a payer's origin-signed tx and POST it to `/v2/transactions`, so the payer never holds STX).

### Patch Changes

- 49ce0e9: Fix sponsored-transaction signing: the initial-sighash sponsor sentinel used `signer = hash160(zero public key)` instead of the spec's 20 zero bytes (an empty-address hash160). That altered the origin's sighash, so every sponsored transaction was rejected by Stacks nodes with `SignatureValidation`. The sentinel now matches `@stacks/transactions`, verified by a new reference-vector test asserting byte-identical serialization (and proven end-to-end by a devnet sponsored broadcast). Unblocks the gasless x402 settlement path.
- 389976a: Fix x402 native-STX payments: a `TokenTransfer` payload cannot carry post-conditions (Stacks consensus rejects it with "TokenTransfer transactions do not support post-conditions"), so `buildExactTransfer` no longer attaches one for STX — exactness is already inherent in the signed amount+recipient. `verifyPayment` now derives the payer from the origin spending condition (works for STX, which has no post-condition to read it from) and only requires the Deny-mode FT post-condition for SIP-010. Proven by a devnet end-to-end: the sponsored STX transfer mined with the payer paying 0 gas and the sponsor paying the fee.

## 2.4.0

### Minor Changes

- fbdd5ae: Single-source the SIP trait vocabulary. Export `TRAIT_STANDARDS` from `@secondlayer/stacks/clarity` and derive `SipStandard` from it; the CLI `ScaffoldTrait` type and `--trait` validation now reference it instead of re-hardcoding `sip-009|sip-010|sip-013`. Add a `secondlayer://traits` MCP resource listing the standards so agents can discover the valid `contracts_find` / scaffold trait values. (The `scaffold_from_trait` tool + scaffold-generator consolidation are a separate follow-up.)

## 2.3.0

### Minor Changes

- 0c3ba82: Add ORM codegen and contract trait discovery.

  `sl subgraphs generate <file> --target prisma|drizzle` emits a typed ORM schema for a subgraph's tables — point it at your BYO database for a fully-typed Prisma/Drizzle client with relations (`@relation` / `relations()`), inferred row types, and FK constraints that mirror the deployed DDL. Kysely is supported via `kysely-codegen` against your database.

  Contract trait discovery adds a contract registry that statically classifies deployed contracts against SIP-009/010/013 (by ABI shape inference and declared `impl-trait`s) and exposes `GET /v1/contracts?trait=sip-010&conformance=declared|inferred|any` to find every conforming contract.

## 2.2.1

### Patch Changes

- 229c297: Add license, repository, and homepage metadata plus a bundled LICENSE file; drop src from clarity-docs npm files.

## 2.2.0

### Minor Changes

- 9a4c8d3: feat(stacks): add `on.*` filter factories for typed subscription specs

  Six typed factories that produce `SubscriptionFilterSpec` objects (just `{subgraphName, tableName, filter}`) for `@secondlayer/sdk` subscriptions:

  - `on.transferTo(target, recipient, opts?)` — match transfers into an address
  - `on.sip010Transfer(target, asset?, opts?)` / `on.sip009Transfer(target, asset?, opts?)` — token-class sugar
  - `on.bnsName(target, action?, opts?)` — BNS-V2 name lifecycle (`new-name`, `transfer-name`, `renew-name`, `burn-name`, `new-airdrop`)
  - `on.poxStack(target, fn?, opts?)` — PoX-4 stacking calls
  - `on.sbtcDeposit(target, opts?)` / `on.sbtcWithdrawal(target, opts?)` — sBTC lifecycle

  The first arg is `{subgraph, table}` — factories don't assume Foundation Datasets are subscribable; bring your own subgraph (see `sl subgraphs new --template <slug>`). Pure addition, no breaking changes.

## 2.1.1

## 2.1.0

## 2.0.1

## 2.0.0

### Major Changes

- Move typed trigger helpers from `@secondlayer/stacks/triggers` to `@secondlayer/subgraphs/triggers`.

  `@secondlayer/stacks` no longer exports `./triggers` and no longer depends on `@secondlayer/subgraphs`.

## 1.0.1

### Patch Changes

- Doc prose cleanup (multisig "flows") and triggers index nit.

- Updated dependencies []:
  - @secondlayer/subgraphs@1.1.0

## 1.0.0

### Major Changes

- [`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Inline `EventTrigger`; drop `@secondlayer/workflows` dependency. Declaring stable (1.0) alongside the product pivot — stacks is the agent-native chain SDK going forward.

- [`8f2d720`](https://github.com/ryanwaits/secondlayer/commit/8f2d72038c28aca7bd91efb4b0c93f72bac469d3) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Strip all workflow-runner-only code.

  - Removed `broadcast()`, `broadcastContext`, `BroadcastOptions/Result/Runtime` — was tied to the AsyncLocalStorage-bound workflow runner that no longer exists.
  - Removed `TxRejectedError`, `TxTimeoutError`, `TxSignerRefusedError`, `TxRejectionReason` — broadcast-only error classes.
  - Removed `tx.transfer/contractCall/deploy/multiSend` intent builders + `TxIntent` types — intent shapes for workflow handlers.
  - Removed `/ui` subpath + all json-render atoms (`address`, `amount`, `blockHeight`, `bnsName`, `nftAsset`, `principal`, `token`, `txStatus`, `defineCatalog`, `atomComponentMap`) — was for `step.render()` only.
  - Removed `/ui/schemas` subpath + its Zod schema exports.
  - Dropped React + @json-render peer deps (no longer needed).

  For transaction broadcasts from receiver code, use `buildTokenTransfer`, `buildContractCall`, `buildContractDeploy` from `@secondlayer/stacks/transactions` — standalone, no runtime context required.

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

### Patch Changes

- Updated dependencies [[`281ab8c`](https://github.com/ryanwaits/secondlayer/commit/281ab8c05b88255b22d5f5e2585ce3cd88f77ff3), [`d16a3dd`](https://github.com/ryanwaits/secondlayer/commit/d16a3dd64e12d9c683ca4c5dcbb2c44837bdd5c6), [`1fe6d2b`](https://github.com/ryanwaits/secondlayer/commit/1fe6d2b168dba2e634bf87b69f155f25ad94a127), [`e7d93b3`](https://github.com/ryanwaits/secondlayer/commit/e7d93b3e054cd9e2656dfa1202c90b08ac5e7fa8)]:
  - @secondlayer/subgraphs@1.0.0

## 1.0.0-beta.1

### Major Changes

- Strip all workflow-runner-only code.

  - Removed `broadcast()`, `broadcastContext`, `BroadcastOptions/Result/Runtime` — was tied to the AsyncLocalStorage-bound workflow runner that no longer exists.
  - Removed `TxRejectedError`, `TxTimeoutError`, `TxSignerRefusedError`, `TxRejectionReason` — broadcast-only error classes.
  - Removed `tx.transfer/contractCall/deploy/multiSend` intent builders + `TxIntent` types — intent shapes for workflow handlers.
  - Removed `/ui` subpath + all json-render atoms (`address`, `amount`, `blockHeight`, `bnsName`, `nftAsset`, `principal`, `token`, `txStatus`, `defineCatalog`, `atomComponentMap`) — was for `step.render()` only.
  - Removed `/ui/schemas` subpath + its Zod schema exports.
  - Dropped React + @json-render peer deps (no longer needed).

  For transaction broadcasts from receiver code, use `buildTokenTransfer`, `buildContractCall`, `buildContractDeploy` from `@secondlayer/stacks/transactions` — standalone, no runtime context required.

## 1.0.0-alpha.0

### Major Changes

- Inline `EventTrigger`; drop `@secondlayer/workflows` dependency. Declaring stable (1.0) alongside the product pivot — stacks is the agent-native chain SDK going forward.

### Patch Changes

- Updated dependencies []:
  - @secondlayer/subgraphs@1.0.0-alpha.0

## 0.3.0

### Minor Changes

- [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 2.5: fix `util is not defined` when bundling `step.render` workflows.

  **Root cause:** `zod` and `zod/v4` resolve to different physical files in `node_modules`. A user workflow that imports `z` from `zod` alongside internal schemas importing from `zod/v4` produced two Zod copies in the bundled handler; esbuild left the first copy's `util` identifier unscoped.

  **Fix:**

  - All Stacks atom schemas now import `z` from `zod` (matching the user's natural `import { z } from "zod"`) so the bundler sees one module.
  - New `@secondlayer/stacks/ui/schemas` subpath — React-free Zod schemas + a pass-through `defineCatalog` helper. Workflow authors import from `/ui/schemas`; only the dashboard imports `/ui` (which pulls React + `@json-render/react`).
  - `step.render` now accepts either a raw `RawCatalogDefinition` (`{ components, actions? }`) or a pre-built `@json-render/core` `Catalog`. The runner wraps raw definitions into a real `Catalog` at render time via its own `@json-render/*` install — keeping json-render entirely out of the user bundle.

  **New bundler regression test:** `bundleWorkflowCode` now covers a workflow that imports `defineCatalog` + atom schemas from `@secondlayer/stacks/ui/schemas` and asserts it bundles + evaluates cleanly.

  **Runtime dep bump:** `@secondlayer/workflow-runner` moves `@json-render/core` + `@json-render/react` from devDependencies to dependencies so raw catalog definitions can be hydrated.

- [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 2: json-render integration + Stacks UI atoms.

  **New step primitive:**

  - `step.render(id, catalog, { model, prompt, system?, context? })` — AI generates a json-render catalog-validated spec. Runner derives a Zod schema from `catalog.zodSchema()`, passes it to AI SDK `generateObject`, validates the result with `catalog.validate()`, and returns `{ spec, usage }`.

  **Stacks UI pillar (`@secondlayer/stacks/ui`):**

  - 8 atom components: `Address`, `Amount`, `TxStatus`, `Principal`, `BnsName`, `NftAsset`, `BlockHeight`, `Token`
  - Each atom exports `{ props: ZodType, render: React.FC }` for use in both json-render catalogs and direct React rendering
  - `defineCatalog` + `schema` re-exported from `@json-render/*` so authors only import from one place
  - `atoms` registry + `atomComponentMap` helper for `createRenderer()` dashboard wiring

  **Dashboard:**

  - Workflow run detail (`apps/web/src/app/platform/workflows/[name]/runs/[runId]/page.tsx`) now dispatches on `stepType === "render"` — uses `<WorkflowRenderOutput>` client component (json-render `createRenderer` with Stacks atoms) instead of raw JSON `<pre>`. Unknown component types fall through to the raw output.
  - New step type colors: `render`, `generateObject`, `generateText`, `tool`.

  **Package plumbing:**

  - `@secondlayer/stacks` adopts JSX (`tsconfig.json: "jsx": "react-jsx"`) and exposes a new `./ui` bunup entry + package subpath export
  - `@json-render/core` + `@json-render/react` added as optional peer dependencies of both `@secondlayer/stacks` and `@secondlayer/workflows`

  **Known limitation (deferred to a later sprint):** bundling a user workflow that imports `@secondlayer/stacks/ui` directly can produce duplicate Zod copies whose second pass references a bare `util` identifier esbuild doesn't re-scope, causing `Module evaluation failed: util is not defined` at deploy-time. Workaround: keep catalog definitions outside the bundled handler (inline Zod schemas only) until the bundler is taught to dedupe the nested copies or json-render publishes an unbundled entry.

- [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 3: Stacks SDK pillar (tools, triggers, tx builders).

  **New subpaths on `@secondlayer/stacks`:**

  - **`/tools`** — 12 AI-SDK-compatible read tools: `getStxBalance`, `getAccountInfo`, `getBlock`, `getBlockHeight`, `readContract`, `estimateFee`, `bnsResolve`, `bnsReverse`, plus Hiro-extended reads `getTransaction`, `getAccountHistory`, `getMempoolStats`, `getNftHoldings`. Each is a `tool()` from `ai@^6` with a Zod input schema and typed execute. Both bare exports (zero-config, uses `STACKS_RPC_URL` / `STACKS_CHAIN` env) and a `createStacksTools(client)` factory for custom clients.

  - **`/tools/btc`** — 5 Bitcoin read tools via mempool.space: `btcConfirmations`, `btcBalance`, `btcUtxos`, `btcFeeEstimate`, `btcBlockHeight`. Override the endpoint with `BTC_MEMPOOL_URL`.

  - **`/triggers`** — typed `on.*` helpers for all 13 `SubgraphFilter` variants (`stxTransfer`, `stxMint`, `stxBurn`, `stxLock`, `ftTransfer`, `ftMint`, `ftBurn`, `nftTransfer`, `nftMint`, `nftBurn`, `contractCall`, `contractDeploy`, `printEvent`). Each returns a `TypedEventTrigger<TEvent>` whose phantom `__event` marker drives handler-event inference in `defineWorkflow`.

  - **`/tx`** — `tx.transfer`, `tx.contractCall`, `tx.deploy`, `tx.multisend`. Factory functions returning `TxIntent` objects — unsigned descriptions of what to broadcast. The `broadcast()` primitive (Sprint 4) consumes these, resolves fee/nonce/signer, and submits.

  **`defineWorkflow` now infers handler event type** from the trigger's phantom `__event` marker. A workflow triggered by `on.stxTransfer(…)` sees `event: StxTransferEvent` (with typed `sender`, `recipient`, `amount`, `tx`) in the handler — no casting needed. Untyped triggers (`{ type: "schedule" }`, raw filter literals) continue to see `Record<string, unknown>` as before.

  **Bundler regression coverage:** new test exercises a workflow that imports from `/triggers` + `/tx` + uses the narrowed handler event. Proves the Sprint 2.5 util-bug fix holds across the Sprint 3 surface.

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

- [`696124e`](https://github.com/ryanwaits/secondlayer/commit/696124e115dc64d88eede394bbf422eb9a514849) Thanks [@ryanwaits](https://github.com/ryanwaits)! - Workflows v2 — Sprint 6 polish + release readiness.

  **Fee estimation (runner):** `broadcast()` now drives the default fee off the Stacks node's `/v2/fees/transaction` estimate when `maxFee` isn't supplied. Uses the "medium" tier; falls back to the 10k µSTX default if the estimate endpoint fails. Workflow authors who pass `maxFee` retain the hard ceiling; authors who omit it get realistic fees automatically.

  **Docs:** `/workflows` marketing page gets small Broadcast + Budgets sections with end-to-end examples. `awaitConfirmation: true` documented inline in the broadcast example. Replaces the earlier "Coming soon" placeholder. Kept terse and code-heavy — no sprawl.

  **Deferred to a v2.1 polish:**

  - Dashboard burn-down UI for budgets — counters are tracked + enforced today; dashboard visibility is cosmetic (CLI and API can surface the same data)
  - In-dashboard secret rotation UI — CLI (`sl secrets rotate`) remains the primary path

  This sprint is the final v2 commit before publishing. Migrations `0033` – `0036` all outstanding; `SECONDLAYER_SECRETS_KEY` required in Hetzner env (already set per 2026-04-17).

- Updated dependencies [[`4f1c7ea`](https://github.com/ryanwaits/secondlayer/commit/4f1c7eaa9242295972404174b24049c54d6b7a50), [`e88b5ce`](https://github.com/ryanwaits/secondlayer/commit/e88b5cedd6385ce26884b4f7f0d68ed917686955), [`7e1cf3d`](https://github.com/ryanwaits/secondlayer/commit/7e1cf3d4048b310c036ae30dac0d76f06d712375), [`48aea1e`](https://github.com/ryanwaits/secondlayer/commit/48aea1eebe01b09e89d4f600b8e22c5709a32ef1), [`7922498`](https://github.com/ryanwaits/secondlayer/commit/79224983a68e5eb44a2213a39f806eba227d37e3), [`9d5f68b`](https://github.com/ryanwaits/secondlayer/commit/9d5f68b46f334e4984bd1bea21d9de6de335cf01)]:
  - @secondlayer/workflows@1.1.0
  - @secondlayer/subgraphs@0.11.7

## 0.2.2

### Patch Changes

- Fix SIP-005 wire format: post condition field order, TokenTransfer memo encoding, buffer underflow guards, add missing TenureChangeCause/ClarityVersion variants.

## 0.2.1

### Patch Changes

- Fix duplicate export of `combineMultiSigSignatures` caused by dynamic import creating a separate bunup chunk. Replaced with static import.

## 0.2.0

### Minor Changes

- Convert contract method names from kebab-case to camelCase for better TypeScript ergonomics (e.g. `contract.read.getBalance()` instead of `contract.read["get-balance"]()`). Clean up unused imports and fix test types.

## 0.1.0

### Minor Changes

- a070de2: Support all 9 Stacks transaction payload types in deserializer/serializer. Fixes "Unknown payload type: 4" error during genesis sync by adding Coinbase, CoinbaseToAltRecipient, PoisonMicroblock, TenureChange, and NakamotoCoinbase.

## 0.0.4

### Patch Changes

- Fix `.extend()` chaining losing previous extensions. Calling `.extend(pox()).extend(bns())` now correctly preserves all extensions.

## 0.0.3

### Patch Changes

- Return `null` instead of throwing when BNS names don't exist. Fixes `resolveName`, `getPrimaryName`, and `getNameId` to catch `ContractResponseError` for not-found cases.

## 0.0.2

### Patch Changes

- Fix extension type inference in built .d.ts files. `bns()`, `pox()`, and `stackingDao()` now emit full method types instead of `{}` after `.extend()`.
