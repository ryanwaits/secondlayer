---
"@secondlayer/subgraphs": minor
"@secondlayer/cli": minor
---

Single-contract call, map and variable sources are typed in the editor without an `abi` or casts. `subgraphs test` and `subgraphs dev` write the fetched ABIs to `secondlayer-abis.d.ts` beside the subgraph file, and `@secondlayer/subgraphs` reads them through the new `ContractAbis` interface.
