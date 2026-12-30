---
"@secondlayer/subgraphs": patch
---

Resolve same-file hoisted `schema` and `sources` bindings (including `as const`, `satisfies`, and `defineSchema`) in the AST extractor and bundler stub, and enable declaration splitting so `TypedSubgraphContext` and `WriteRow` share one type identity across `@secondlayer/subgraphs` and `@secondlayer/subgraphs/testing`.
