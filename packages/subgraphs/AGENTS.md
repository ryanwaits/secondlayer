# @secondlayer/subgraphs — notes for coding agents

Five load-bearing facts. Breaking them often bundles and deploys, then writes
wrong rows.

## 1. A subgraph is one file that imports one package

Deploy bundles a single TypeScript file. The only import it may contain is
`@secondlayer/subgraphs` (`defineSubgraph`, `readContractAt` and types). Any
other import, including `@secondlayer/stacks`, fails the bundle with
`only "@secondlayer/subgraphs" may be imported`. A source that needs a contract
ABI pastes it as a literal object.

## 2. Metadata is static literals

The file holds exactly one `defineSubgraph({ ... })` call. `name`,
`description`, `startBlock`, `backfillMode`, `sources` and `schema` are read
without running your code, so each must be a literal: no variables, spreads,
computed keys or function calls. Anything else throws `SubgraphNotStaticError`
(exported by `@secondlayer/subgraphs/bundler`). `handlers` are kept as source text and are
not evaluated.

## 3. Accumulate with `ctx.increment`, not read-modify-write

A reorg deletes rows at `_block_height >= fork` and reprocesses the fork block,
so handlers must derive state from the block alone.

- `ctx.increment(table, key, { col: delta })` is a commutative `ON CONFLICT`
  add. Deltas are `bigint` or `number` and may be negative. A key column cannot
  be incremented.
- `ctx.upsert(table, key, row)` updates non-key columns on conflict.
- Both throw unless the table declares `uniqueKeys` matching `key` exactly.
- `findOne` and `findMany` see writes queued earlier in the same block.

## 4. Contract state is a source type

| Source `type` | Filters |
| --- | --- |
| `var_set` | `contractId`, `varName` |
| `map_set`, `map_insert`, `map_delete` | `contractId`, `map` |
| `nested_contract_call` | `contractId`, `functionName`, `caller`, `sender` |

With an `abi` the event `value` (and map `key`) arrive decoded. `deploy` and
`test` fill `abi` in for a single concrete `contractId`; otherwise paste it.

## 5. Prove the mapping before you deploy

```bash
secondlayer subgraphs test subgraphs/my-index.ts --recent 25 --json
```

`--recent <n>` runs the handlers over the newest `n` rows per source (or use
`--from <height> --to <height>`). Deploy only when `ok` is true and `written`
is at least 1. The `subgraphs_test` MCP tool runs the same check.

## More

- Docs: <https://www.secondlayer.tools/docs/subgraphs>
- Skill: `bunx skills add ryanwaits/secondlayer`
