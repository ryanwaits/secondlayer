---
"@secondlayer/shared": patch
---

Add single-pass `findGapsAndMissingCount` integrity query to avoid scanning `blocks` twice per integrity cycle.
