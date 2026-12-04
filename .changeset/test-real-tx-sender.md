---
"@secondlayer/subgraphs": patch
---

`subgraphs test` fills `ctx.tx` from the row's submitting transaction (`tx_sender`, `tx_status`, ...) instead of a placeholder sender, and fails when a row has no tx context.
