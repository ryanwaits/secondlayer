---
"@secondlayer/cli": patch
"@secondlayer/subgraphs": patch
"@secondlayer/stacks": patch
"@secondlayer/sdk": patch
---

Emit nested `{ tuple: { ... } }` print schemas in `subgraphs create` / `add --from-contract`, fall back to contract ABI sources (SIP-010, SIP-009, or public `contract_call` functions) in `subgraphs add` when a contract has no print events, omit nested `package.json` generation in `subgraphs scaffold` inside existing projects, support `order` (`asc` | `desc`) on `index.contractCalls.list`, clarify `ctx.upsert` `uniqueKeys` JSDoc, and replace the ES private `#code` field on `BaseError` so emitted `.d.ts` files compile without `skipLibCheck`.
