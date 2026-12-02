---
"@secondlayer/shared": patch
"@secondlayer/subgraphs": patch
---

Chain webhook reorg rollbacks match on the header block hash, and `StreamsReorgRow` gains `old_block_hash`. Subgraph reorgs restore each row once from its earliest pre-image, rewind a reindexing cursor with the revert, and `ctx.upsert` without a matching `uniqueKeys` throws. The sBTC evaluator bounds on `decode.sbtc.v1`, every settlement trigger on a webhook is evaluated, generated index and constraint names stay within 63 bytes, and local `registerSubgraph` is atomic.
