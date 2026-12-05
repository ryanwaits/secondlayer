# Database split: SOURCE vs TARGET

`TABLE_TO_DB` in `packages/shared/src/db/table-plane.ts` is the compile-time exhaustive source of truth (`source` = chain + decoded, `target` = control plane, `both` = `service_heartbeats`).

- `getSourceDb()` -> `SOURCE_DATABASE_URL || DATABASE_URL`
- `getTargetDb()` / `getDb()` -> `TARGET_DATABASE_URL || DATABASE_URL`
- New migrations in `packages/shared/migrations/` must wrap SOURCE DDL in `onChainPlane()` and TARGET DDL in `onControlPlane()` (enforced by `scripts/ci/check-repo-rules.ts`). Never filter the migration set per DB.
