---
"@secondlayer/subgraphs": minor
"@secondlayer/sdk": minor
"@secondlayer/cli": minor
---

Print schemas group prints by `action` when the tuple has no `topic`, and each entry carries `discriminant: "topic" | "action"`. `subgraphs create --from-contract` writes typed `where: { action }` sources for those contracts instead of a catch-all table.
