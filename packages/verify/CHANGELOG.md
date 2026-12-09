# @secondlayer/verify

## 0.6.9

### Patch Changes

- a029999: Nakamoto header parsers reject versions above 1 instead of misparsing them. Archive key registries and signed manifests accept an optional `signature_algorithm` and fail closed on anything other than `ed25519`; emitted manifest bytes are unchanged. PoX-5 Bitcoin address parsing enforces bech32 for witness v0 and bech32m for v1, and accepts valid all-uppercase SegWit addresses.
- Updated dependencies [dec125e]
- Updated dependencies [d7a36b8]
- Updated dependencies [a029999]
  - @secondlayer/stacks@7.4.0

## 0.6.8

### Patch Changes

- c4ef41d: Ships `AGENTS.md` with the package.

## 0.6.7

### Patch Changes

- 1e6c0f7: `verifyBitcoinTx` rejects a proof for a different txid than requested, and `verifyBlock({ rows: true })` checks rows only against the block's named writes and reports `missing-row` for any var or map write with no row.
- Updated dependencies [0087bec]
  - @secondlayer/stacks@7.2.3

## 0.6.6

### Patch Changes

- 2a39600: `blockTransactions` and `verifyBlock` reject a block body that repeats a txid. The tx merkle tree pads odd levels, so a repeated last transaction used to hash to the header's root.

## 0.6.5

### Patch Changes

- Move the built-in checkpoint to cycle 147, proven from cycle 144.

## 0.6.4

### Patch Changes

- Updated dependencies [fb999c2]
  - @secondlayer/stacks@7.0.0

## 0.6.3

### Patch Changes

- 4efc92a: Reject MARF proofs with a leaf step anywhere but first. A proof with an extra leaf before the real one verified any value.

## 0.6.2

### Patch Changes

- Describe `MAINNET_CHECKPOINT` in the README without pinned block numbers, so the text stays true as the checkpoint rotates.

## 0.6.1

### Patch Changes

- 620be24: Package homepages, keywords and descriptions point at the docs.
- Updated dependencies [620be24]
  - @secondlayer/stacks@6.5.3

## 0.6.0

### Minor Changes

- 318bffb: verifyBitcoinTx: prove a Bitcoin transaction and its output against the checkpoint chain, offline

### Patch Changes

- Updated dependencies [7b30d57]
  - @secondlayer/stacks@6.3.0

## 0.5.4

### Patch Changes

- Every exported type a method signature names now has a one-line TSDoc summary, so editors and the reference show what each type is. Comments only, no runtime change.
- Updated dependencies
  - @secondlayer/stacks@6.2.2

## 0.5.3

### Patch Changes

- 69dc928: Documentation only: every exported function, proof source and error class now has a short description.
- Updated dependencies [cbe0950]
  - @secondlayer/stacks@6.2.1

## 0.5.2

### Patch Changes

- 3ad8d2e: Checkpoint moves to cycle 144 (Stacks 9,055,251, Bitcoin 967,680), proven from the previous one: checks walk fewer signer sets.

## 0.5.1

### Patch Changes

- README leads with "Trust, and verify."

## 0.5.0

### Minor Changes

- 42a9138: Check a block in your browser on the Verify page and the verification docs. `verifyBlock` takes `onStep` to report each link as it passes, and `describeLinks` turns a result into per-link lines and a verdict. `secondlayer verify block` renders through it, output unchanged.

## 0.4.0

### Minor Changes

- eb1a344: Proofs need no key: `new SecondlayerProofSource()` reads the hosted API anonymously; `apiKey` raises the rate limit and is required only for `rows: true`. Retries 429 after `retry-after`. Runs in browsers.

## 0.3.0

### Minor Changes

- 680401a: `verifyBlock` checks a block's transactions and names its writes by default.

  - verify: new `txs` link between `signatures` and `witness`: every transaction in the block body parses, and the txids hash to the header's tx merkle root (`tx-root-mismatch` otherwise). `result.transactions` holds `{ txid, raw }` per transaction. Epoch 2.x blocks, and a source that serves the header only, skip it with a note. `txMerkleRoot` and `blockTransactions` are exported.
  - verify: **new default.** The diff's writes are always named from the source's `getStateWrites` when it has any; `SecondlayerProofSource` now reads them from the free, rate-limited `/v1/proofs/writes/{height}` instead of the metered `/v1/index/state-writes`. A source with no writes for the block (404 or empty, as on the hosted API until its node delivers `state_writes`) or one that errors leaves the diff proven but unnamed with a note, never a failure. `result.writes` holds the named rows; each named `diff.writes` entry carries its proven `value`. `rows: true` now only adds the metered `vm_events` check.
  - verify: `BlockVerification` also reports the authenticated header's `blockHash`, `consensusHash` and `timestamp`.
  - cli: `secondlayer verify block` prints the `txs` line, names writes without `--rows`, and `--rows` only adds the `vm_events` check. `--json` lists transactions as txids.
  - stacks: `splitTransactions(bytes, count)` splits back-to-back serialized transactions into each one's exact bytes.

### Patch Changes

- Updated dependencies [680401a]
  - @secondlayer/stacks@6.2.0

## 0.2.0

### Minor Changes

- addfa8b: `verifyBlock` proves blocks below the checkpoint: their id is tied to it by hash (parent links within 16 blocks, else one MARF proof of `__MARF_BLOCK_HEIGHT_TO_HASH::<height>` against the checkpoint's state root), then the header (Nakamoto or epoch 2.x) must hash to that id and the witness to its root. Adds the `ancestry` step and result field, `parseEpoch2Header` and `getEpoch2Header` on both sources. `secondlayer verify block <old height>` shows an `ancestry` link in place of the Bitcoin and signer links.

## 0.1.0

### Minor Changes

- d81cbc2: First public release of `@secondlayer/verify`: `verifyBlock` and `BlockVerifier` prove a Stacks block from a baked checkpoint (Bitcoin headers, burn binding, signer set and signatures, state witness, named diff, indexed rows) over untrusted sources, `SecondlayerProofSource` (`/v1/proofs`) and `NodeRpcProofSource`. Billed Index reads (`state_writes`, `vm_events`) happen only with `rows: true`. The CLI now depends on the published package instead of bundling it.
