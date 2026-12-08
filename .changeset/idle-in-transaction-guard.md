---
"@secondlayer/shared": patch
"@secondlayer/indexer": patch
---

Pooled connections end transactions left idle for 10 minutes, so a leaked transaction can no longer stall vacuum. The archive export opts out.
