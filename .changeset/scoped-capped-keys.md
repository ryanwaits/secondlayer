---
"@secondlayer/shared": patch
"@secondlayer/cli": minor
---

Account keys carry a scope (`read-only`, `builder` or `admin`) and an optional monthly spend cap. `secondlayer keys create --scope read-only --cap 25` makes one, and `keys list` shows both. A key past its own cap answers `402 key_spend_cap_reached`, which `BillingPausedError` now recognizes; other keys on the account keep working.
