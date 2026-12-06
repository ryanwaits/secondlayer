---
"@secondlayer/cli": patch
---

`bootstrap` and `repair` now fill `state_write_principals` for the `state_writes` heights they load, and clear it for the heights they replace.
