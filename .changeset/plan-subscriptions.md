---
"@secondlayer/shared": minor
---

`accounts` gains `plan`, `plan_subscription_id` and `plan_updated_at`, and the database exports `ACCOUNT_PLANS` and the `AccountPlan` type. A paid plan subscription sets the plan; `account_tier` stays an ops override.
