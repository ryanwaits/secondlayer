---
"@secondlayer/shared": major
"@secondlayer/sdk": patch
"@secondlayer/subgraphs": patch
---

Removed the `./insights`, `./insights/thresholds` and `./schemas/insights` exports from `@secondlayer/shared`. The webhook doctor thresholds now live at `@secondlayer/shared/webhooks/thresholds`. The subgraphs runtime no longer runs the insights loop.
