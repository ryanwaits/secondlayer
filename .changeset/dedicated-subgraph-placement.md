---
"@secondlayer/cli": minor
"@secondlayer/sdk": minor
---

Add `--dedicated` flag to `secondlayer subgraphs deploy` and `placement` option on `subgraphs.deploy(...)` to request dedicated per-account stack placement (`?placement=dedicated`), and format shared-tier limit errors (`SHARED_SUBGRAPH_LIMIT`, `SHARED_BACKFILL_LIMIT`, `SHARED_PURE_HANDLER_REQUIRED`) with a `--dedicated` next-step hint.
