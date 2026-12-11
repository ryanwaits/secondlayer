# Production topology

| Host | Role | Compose dir | Notes |
|---|---|---|---|
| core-server (`15.235.15.138`) | API (x2), indexer, decoder, Caddy, platform Postgres, Redis, WAL-G | `docker/prod/` (`docker-compose.yml:docker-compose.hetzner.yml`) | OVH RISE-1, Beauharnois (BHS). ZFS `zstd` pools `zdb` (Chain Postgres) + `znode` (chainstate). |
| core-server | Chain Postgres 17, WAL-G to `pg-core-v2-enc`, pruned `bitcoind` (`prune=10000`), stacks-node (`sl-4.1.0` fork), `marf-witness`, Runes (`secondlayer-bitcoin`), testnet (`secondlayer-testnet`) | `docker/hosts/core-server/` | Same box as above. Replaces the retired db-server and node-server. |
| workload-host-ovh (`144.217.86.50`) | Per-account hosted stacks (Caddy internal CA + `packages/workload` gateway), `workload-control-pg`, gVisor (`runsc`) tenant stacks | `docker/workload-host/` | OVH VPS-2, Beauharnois (BHS). Runs `secondlayer-workload.service`. Hosted subgraphs and webhooks. |

Retired Hetzner hosts (app-server, node-server, db-server, workload-host `fsn1`, stacks-feeder) are gone; do not reference them.

## Operational rules

1. **SSH direct:** `ssh core-server` (no jump host).
2. **Deploy via `docker/scripts/deploy.sh` only.** Its `APP_SERVICES` allow-list never touches Postgres.
3. **Keep `COMPOSE_FILE=docker-compose.yml:docker-compose.hetzner.yml` pinned in `.env`** on core-server; running base compose alone attaches empty named volumes.
4. **Verify coverage with `count(*)` + sample height probes, never `min`/`max` alone.** Run the read-only production sweep with `bun scripts/ops/prod-smoke.ts`.
5. **Recreate `postgres-platform` deliberately** and `docker restart` all dependents (including `walg-backup-platform`) to clear cached DNS pools.
6. **Node fork rollbacks:** stock `stacks-core:4.1.0` panics on custom VM keys, so rolling back off `sl-4.1.0` also requires setting `events_keys = ["*"]`. Never extract a Hiro chainstate tarball into a collecting node's `STACKS_DATA_DIR` (skips Clarity execution).
7. **Live table rewrites:** run `packages/indexer/src/live-rewrite.ts --table <name>` (`prepare` -> `copy` -> `index` -> `verify` -> `preflight`), then deploy a migration calling `swapLiveRewrite`.

## Alerting

- `secondlayer-health-alert` timer on core-server pages on API, container, and tip-stall failures. Set `HEALTH_HEARTBEAT_URL` and each run also pings an external dead-man heartbeat.
- `secondlayer-offhost-watch` timer on workload-host-ovh curls `/public/status` from outside core-server and pages when the public API is unreachable. See `docker/systemd/README.md`.
