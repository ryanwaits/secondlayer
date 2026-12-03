---
"@secondlayer/shared": minor
"@secondlayer/sdk": major
"@secondlayer/cli": minor
---

Archive blocks, transactions and events are free and need no account. `state_writes` partitions need the Contract state plan: other accounts get 402 `contract_state_plan_required`, and `secondlayer bootstrap` and `repair` skip them with one line. The SDK drops `archive.quote()` and its price fields, and `archive.fetch()` works without a key. The CLI stops quoting, prices and credit hints for archive fetches. The unused `archive_fetches` table and its types are removed from `@secondlayer/shared`.
