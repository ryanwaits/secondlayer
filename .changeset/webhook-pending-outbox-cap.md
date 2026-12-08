---
"@secondlayer/shared": patch
"@secondlayer/subgraphs": patch
---

Cap each webhook's pending outbox rows (`WEBHOOK_MAX_PENDING_OUTBOX`, default 50000) across live evaluators and replays, backed by a partial index on pending rows per webhook.
