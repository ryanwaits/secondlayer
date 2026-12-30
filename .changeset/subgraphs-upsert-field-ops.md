---
"@secondlayer/subgraphs": major
---

Unify keyed writes into `ctx.upsert` with composable field ops (`add`, `min`, `max`, `once`) and omitted-column preservation on conflict, add `ctx.block` UTC calendar fields (`utcDate`, `utcHour`, `dayTimestamp`) and column-level `unique: true` shorthand, and remove `ctx.increment` from the public `TypedSubgraphContext` surface and `defineSchema` in favor of `as const satisfies SubgraphSchema` and `InferContext<typeof def>`.
