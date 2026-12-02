---
"@secondlayer/verify": patch
---

`verifyBitcoinTx` rejects a proof for a different txid than requested, and `verifyBlock({ rows: true })` checks rows only against the block's named writes and reports `missing-row` for any var or map write with no row.
