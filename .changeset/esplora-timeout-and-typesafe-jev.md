---
"@secondlayer/stacks": patch
"@secondlayer/shared": patch
---

Classify Esplora fallback timeouts as `"timeout"` instead of `"aborted"`, and route `jev` classifier calls directly to TypeSafe (`api.typesafe.ai`) when `TYPESAFE_API_KEY` is set.
