---
"@secondlayer/shared": patch
---

Accept `ARCHIVE_SIGNING_PUBLIC_KEY`, `BITCOIN_RPC_URL` and `BITCOIN_RPC_USERNAME` in the one-box runtime config. The OSS compose passes them, and the runtime refused to boot with "unknown config".
