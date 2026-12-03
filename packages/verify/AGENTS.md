# @secondlayer/verify — notes for coding agents

Facts that are load-bearing. Everything else you can infer from the types.

## 1. A failed link is a result, never a throw

`verifyBlock(height, { source })` returns `ok: false` with `failures`; the first
entry is the first broken link (`step` and `code`). Check `result.ok` before
trusting `stateRoot`, `diff` or `writes`. A source that is down or lies yields
`unavailable` or a mismatch code, never a pass.

## 2. The chain of links

At or above the checkpoint:

```
checkpoint -> Bitcoin headers (proof of work) -> burn block -> signer set (MARF proof)
           -> header signatures (70% of signer weight) -> tx merkle root
           -> state witness (state root) -> state diff
```

Below the checkpoint no signatures are needed: the block id is derived from the
checkpoint (parent links, or one MARF proof) and the header must hash to it.
The steps are `ancestry`, `block`, `bitcoin`, `burn`, `signer-set`,
`signatures`, `txs`, `witness`, `names` and `rows`, plus `bitcoin-tx`.

## 3. Options

| Option | Effect |
| --- | --- |
| `source` | Required. `SecondlayerProofSource` (hosted API, no key) or `NodeRpcProofSource` for your node |
| `checkpoint` | Defaults to `MAINNET_CHECKPOINT`, which is trusted as-is |
| `rows: true` | Also proves indexed `vm_events` rows against the diff. Bills as Index rows, so it needs an `apiKey` on the source |
| `onStep` | Called once per link as it passes |

Reuse one `BlockVerifier` for many blocks: it keeps the synced Bitcoin headers
and proven signer sets.

## 4. Bitcoin transactions

`new BlockVerifier({ source }).verifyBitcoinTx(txid, { expect: { address, amount } })`
proves the transaction is in the checkpoint's Bitcoin chain and, with `expect`,
that one output pays that address and amount. It does not run any contract call.

## 5. What is and is not committed

- Proven: the header, the block's transactions (the merkle root binds each
  transaction's bytes), and every state key the block wrote. Names for the
  writes come from `state_writes`; without them writes are proven but unnamed
  and `notes` says so.
- Not proven: print events and transaction results (Stacks headers do not
  commit to them), and which transaction made which write.

## More

- Docs: <https://www.secondlayer.tools/docs/verification>
- CLI: `secondlayer verify block <height|index_block_hash>`
