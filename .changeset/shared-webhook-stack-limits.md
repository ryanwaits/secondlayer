---
"@secondlayer/subgraphs": minor
---

On a shared webhook stack (`SHARED_WEBHOOK_STACK=true`) the emitter meters each delivery to the webhook's own account and applies per-account limits from the host: an account out of credits or at its spend cap is held, and every other account gets at most its tier's deliveries in flight and per second. `recordDelivery` takes the account id.
