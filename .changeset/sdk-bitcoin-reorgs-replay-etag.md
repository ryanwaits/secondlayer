---
"@secondlayer/sdk": patch
---

Bitcoin consumers poll `chain=bitcoin` reorgs and keep the `btc:` cursor tag on rewind. `events.replay` returns the last completed dump file when aborted and polls reorgs on idle pages. `decode` throws on unknown event types, etag caches are scoped per credential, and `desc:` cursors are checked for backward movement.
