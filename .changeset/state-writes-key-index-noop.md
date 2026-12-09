---
"@secondlayer/shared": patch
---

Migration 0244 no longer builds the per-key `state_writes` index: some keys exceed the btree row limit, so the build fails. Contract state snapshots go back to the previous query.
