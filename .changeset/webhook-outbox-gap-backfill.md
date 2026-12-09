---
"@secondlayer/subgraphs": patch
"@secondlayer/shared": patch
---

Matches a webhook skips while its pending outbox is at the cap are recorded as a block-range gap and delivered once the queue drains, instead of being dropped.
