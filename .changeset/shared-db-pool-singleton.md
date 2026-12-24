---
"@secondlayer/shared": patch
---

Share the DB connection pool registry across bundled package entrypoints via `globalThis` and lower the default idle timeout to 60s.
