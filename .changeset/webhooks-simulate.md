---
"@secondlayer/shared": minor
"@secondlayer/subgraphs": minor
"@secondlayer/sdk": minor
"@secondlayer/cli": minor
---

`POST /v1/webhooks/simulate` runs chain triggers over up to 1,000 past blocks with the live matcher and returns the `chain.<type>.apply` envelopes they would have produced, without creating a webhook or sending anything. `sl.webhooks.simulate()` and `secondlayer webhooks simulate --trigger <json> [--from <h> --to <h> | --recent <n>] [--limit <n>] [--json]` call it. `@secondlayer/subgraphs/runtime/simulate` exports the matcher run, and `@secondlayer/shared/schemas/webhooks` exports the request schema and result types.
