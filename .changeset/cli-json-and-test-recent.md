---
"@secondlayer/cli": minor
---

`subgraphs deploy`, `status`, `test`, `preview`, `create`, `reindex`, `backfill`, `stop`, `delete` and `webhooks create` take `--json`. `subgraphs test` takes `--recent <n>`, reports handler errors and determinism, and tests state sources without a block range. `webhooks test --post` no longer needs a signing secret, `context` reads `SECONDLAYER_API_KEY`, and install and type-check use your package manager.
