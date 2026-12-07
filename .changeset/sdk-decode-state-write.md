---
"@secondlayer/sdk": minor
---

Add `decodeStateWrite(row)`: decodes a state write by key kind into a map entry, data var, token balance or supply, NFT owner, account nonce or STX balance, and returns `{ kind: "other" }` for chain bookkeeping and malformed rows.
