---
"@secondlayer/shared": patch
"@secondlayer/sdk": patch
"@secondlayer/cli": patch
---

Surface API `details.hint` on `AuthError`, add hosted guidance to loopback transport errors (including Streams), distinguish trial/invalid/missing credentials in `secondlayer whoami`, make `context` and `doctor` diagnostics hosted-aware, and add `--asset-identifier` and `--fields` parity to `secondlayer index ft-transfers` (plus `--fields` on `nft-transfers` and `events`).
