---
"@secondlayer/shared": patch
---

Public API reads against the chain database now stop after 30 seconds and return a 503 QUERY_TIMEOUT error instead of tying up the database.
