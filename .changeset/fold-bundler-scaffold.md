---
"@secondlayer/subgraphs": minor
"@secondlayer/cli": patch
"@secondlayer/mcp": patch
---

`@secondlayer/bundler` and `@secondlayer/scaffold` now ship inside `@secondlayer/subgraphs` as the `./bundler` and `./scaffold` subpaths, with the same exports. The standalone packages are no longer published. `secondlayer subgraphs scaffold --functions` now uses the shared scaffold, so registry-shaped ABIs are normalized before they are emitted.
