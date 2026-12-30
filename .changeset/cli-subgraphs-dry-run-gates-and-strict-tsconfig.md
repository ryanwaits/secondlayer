---
"@secondlayer/cli": patch
---

Run repair-mode, shared-tier cross-block read (`ctx.findOne`/`ctx.findMany`), and `--tip-first` replayability gates during `subgraphs deploy --dry-run`, and invoke `tsc --noEmit -p <tsconfig.json>` for `--strict` when a project `tsconfig.json` is present.
