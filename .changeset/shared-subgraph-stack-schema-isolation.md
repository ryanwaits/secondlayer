---
"@secondlayer/shared": minor
---

Add shared subgraph stack mode helpers (`isSharedSubgraphStack`, `isSubgraphAccountScoped`), account-scoped PostgreSQL schema and role naming helpers (`pgSchemaNameForAccount`, `pgRoleNameForAccount`), shared-tier limit constants (`SHARED_SUBGRAPH_LIMITS`), and drop the global `subgraphs_name_unique` constraint in favor of `(name, account_id)` uniqueness.
