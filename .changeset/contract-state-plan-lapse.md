---
"@secondlayer/shared": minor
"@secondlayer/sdk": minor
"@secondlayer/cli": patch
---

Webhooks gain the pause reason `plan` and the health `paused_plan`: a hosted webhook that reads contract state pauses when the account's Contract state plan ends. A plan pause is never counted as a down receiver. Shared adds `pauseStateWebhooksForPlan` and `accounts.plan_lapse_pending_at`. The SDK doctor reports the `plan` issue with the resubscribe and resume steps, and the CLI names it.
