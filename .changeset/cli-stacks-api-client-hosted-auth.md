---
"@secondlayer/cli": patch
---

Use `resolveHostedAuth()` in `StacksApiClient` so `SECONDLAYER_API_KEY` works without a browser login session and omit empty `Bearer` headers on keyless loopback requests.
