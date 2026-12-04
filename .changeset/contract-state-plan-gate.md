---
"@secondlayer/shared": minor
"@secondlayer/sdk": minor
"@secondlayer/cli": minor
---

Hosted webhooks and subgraphs on contract state need the Contract state plan: exports `STATE_TRIGGER_TYPES` and `hasStateTrigger`, the SDK throws `ContractStatePlanRequiredError` on the 402, and the CLI prints the upgrade link.
