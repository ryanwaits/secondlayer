---
"@secondlayer/sdk": minor
---

`TransactionProof` gains optional `tx_status`: the transaction's result as the Index recorded it. `verifyTransactionProof` does not verify it; the proof binds the transaction, not its result.
