# core-server

Consolidated core host: Chain Postgres 17 + WAL-G to Cloudflare R2 + pruned
bitcoind + stacks-node + event-proxy on one OVH Eco US/CA box. Replaces the
separate db-server and node-server hosts.

## Disk layout (ZFS, compression=zstd)

- `md0` — 100 GB RAID1 ext4 on `/`. OS + `postgres-platform` (control-plane DB)
  + Caddy + `workload-host-ca.crt`.
- NVMe0 → pool `znode`, mountpoint `/zdata/node`:
  `recordsize=16K`, `compression=zstd`, `atime=off`. Holds bitcoind +
  stacks-node chainstate.
- NVMe1 → pool `zdb`, mountpoint `/zdata/db`:
  `recordsize=8K`, `compression=zstd`, `atime=off`, `logbias=throughput`.
  Holds Chain Postgres data + WAL spool.

Cap ZFS ARC to 8 GB so it does not starve Postgres/Stacks:
`echo "options zfs zfs_arc_max=8589934592" > /etc/modprobe.d/zfs.conf`

## Bootstrap

1. `cp .env.example .env` and fill (chmod 600). Keep `POSTGRES_BIND` on
   loopback or the docker bridge gateway IP, never public.
2. Copy `bitcoin.conf` into `$BITCOIN_DATA_DIR`, then
   `chown -R 1000:1000 $BITCOIN_DATA_DIR`.
3. `docker compose up -d bitcoind` and wait for pruned IBD (~12-24h).
4. `docker compose up -d postgres walg-backup`. WAL-G writes to R2 bucket `secondlayer-db-backups`, prefix `pg-core-v2-enc`; the `WALG_B2_*` variable names predate the move to R2 and carry any S3-compatible endpoint.
5. `docker compose up -d stacks-node event-proxy`.

The event-proxy buffers stacks-node events and forwards them to the indexer's
published port on `host.docker.internal:3700`; the indexer firewall restricts
that port to `127.0.0.1` + the docker bridge subnet.
