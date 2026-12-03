---
"@secondlayer/shared": minor
---

`SHARED_WEBHOOK_STACK=true` replaces `TESTNET_WEBHOOK_STACK`. New `isSharedWebhookStack()`; `isTestnetWebhookStack()` is now a shared stack whose `STACKS_NETWORK` is `testnet`, and `isWebhookAccountScoped()` covers every shared stack.
