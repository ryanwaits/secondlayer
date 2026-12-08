---
"@secondlayer/verify": patch
"@secondlayer/shared": patch
"@secondlayer/stacks": patch
---

Nakamoto header parsers reject versions above 1 instead of misparsing them. Archive key registries and signed manifests accept an optional `signature_algorithm` and fail closed on anything other than `ed25519`; emitted manifest bytes are unchanged. PoX-5 Bitcoin address parsing enforces bech32 for witness v0 and bech32m for v1, and accepts valid all-uppercase SegWit addresses.
