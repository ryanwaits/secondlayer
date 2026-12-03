---
"@secondlayer/mcp": minor
---

The hosted MCP server (`api.secondlayer.tools/mcp`) now serves `subgraphs_list`, `subgraphs_status`, `subgraphs_query`, `webhooks_list` and `webhooks_deliveries`, read-only, with browser sign-in or an account key. Hosted reads never start a stopped stack. `subgraphs_test` and `subgraphs_deploy` stay on the local server.
