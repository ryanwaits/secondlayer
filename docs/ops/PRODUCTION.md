# Production topology

| Host | Role | Compose dir | Notes |
|---|---|---|---|
| app-server | API (x2), indexer, decoder, Caddy, platform Postgres, Redis, WAL-G | `docker/prod/` (`docker-compose.yml:docker-compose.hetzner.yml`) | AX52. Chain DB moved to db-server (2026-11-22). |
| db-server | Chain Postgres over WireGuard (`SOURCE_DATABASE_URL`) | `docker/hosts/db-server/` | AX162-1. Backed up via WAL-G. |
| node-server | stacks-node (`sl-4.1.0` fork), bitcoind | `docker/hosts/node-server/` | AX162-S. Pushes event-observer firehose to indexer. |
| workload-host | Per-account hosted stacks (Caddy + `packages/workload` gateway) | `docker/workload-host/` | Hosted subgraphs and webhooks. |

## Operational rules

1. **SSH direct:** `ssh app-server`, `ssh node-server`, `ssh db-server` (no jump host).
2. **Deploy via `docker/scripts/deploy.sh` only.** Its `APP_SERVICES` allow-list never touches Postgres.
3. **Keep `COMPOSE_FILE=docker-compose.yml:docker-compose.hetzner.yml` pinned in `.env`** on app-server; running base compose alone attaches empty named volumes.
4. **Verify coverage with `count(*)` + sample height probes, never `min`/`max` alone.** Run the read-only production sweep with `bun scripts/ops/prod-smoke.ts`.
5. **Recreate `postgres-platform` deliberately** and `docker restart` all dependents (including `walg-backup-platform`) to clear cached DNS pools.
6. **Node fork rollbacks:** stock `stacks-core:4.1.0` panics on custom VM keys, so rolling back off `sl-4.1.0` also requires setting `events_keys = ["*"]`. Never extract a Hiro chainstate tarball into a collecting node's `STACKS_DATA_DIR` (skips Clarity execution).
7. **Live table rewrites:** run `packages/indexer/src/live-rewrite.ts --table <name>` (`prepare` -> `copy` -> `index` -> `verify` -> `preflight`), then deploy a migration calling `swapLiveRewrite`.
