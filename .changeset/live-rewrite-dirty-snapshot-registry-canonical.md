---
"@secondlayer/shared": patch
---

Snapshot live-rewrite dirty markers in a repeatable-read transaction so mid-batch writes survive, and exclude orphaned deploys and exhausted-retry ABIs from the registry classified height, which now resets across reorgs.
