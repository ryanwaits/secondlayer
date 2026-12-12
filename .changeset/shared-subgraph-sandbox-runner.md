---
"@secondlayer/subgraphs": minor
---

Export `WriteOp` and `SubgraphContext.enqueueOps`/`flushWriteOps`, add the lossless sandbox IPC codec (`sandbox-protocol`), an isolated deterministic `node:vm` handler worker (`sandbox-worker`), and the trusted multi-tenant `shared-runner` with storage/row cap enforcement, reorg journal rewind, and per-account `rows.delivered` metering.
