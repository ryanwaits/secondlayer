---
"@secondlayer/mcp": minor
---

`createServer({ hosted: true, signedOut: true })` registers only the reference resources (`secondlayer://filters`, `secondlayer://column-types`, `secondlayer://traits`), so every resource a signed-out caller lists also reads. `REFERENCE_RESOURCE_URIS` is exported.
