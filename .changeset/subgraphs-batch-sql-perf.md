---
"@secondlayer/subgraphs": patch
---

Batch `ctx.increment` and webhook outbox writes and avoid per-block full-table `COUNT(*)` scans in the shared runner.
