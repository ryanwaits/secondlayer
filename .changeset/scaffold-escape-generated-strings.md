---
"@secondlayer/scaffold": patch
---

Subgraph, token, and trait scaffolds escape chain-derived strings and quote non-identifier keys, so Clarity names such as `is-ready?` produce valid code. Zero-argument functions get a `sender` column that matches their handler.
