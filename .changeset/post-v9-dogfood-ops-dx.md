---
"@secondlayer/shared": patch
"@secondlayer/subgraphs": patch
"@secondlayer/cli": patch
---

Retry HTTP 429 in `IndexHttpClient`, deduplicate `walkTargets()` per `(eventType, contractId)`, use `order=desc` for recent `contract_call` tests, eliminate root `@secondlayer/subgraphs` DB-import side effects under `bun test`, and update the blank subgraph starter comment to `ctx.upsert()`.
