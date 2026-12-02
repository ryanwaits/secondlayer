# Secondlayer OSS — one-box self-host

Postgres + one Secondlayer container. Optional bundled Stacks / Bitcoin.

## App services (external node)

- Mainnet, full history: 4 GB RAM, 600 GB SSD
- Testnet/devnet: 4 GB RAM, 80 GB SSD

Mainnet is the large one: the reference index measures ~500 GB at 8.77M blocks
(~250 GB of blocks/transactions/events, the rest decoded). Budget ~3 GB per
100k blocks for core datasets, ~6 GB with a broad decoder set.

## Full stack (bitcoind + stacks-node)

- Floor: 96 GB RAM, 2.5 TB NVMe
- Recommended: 128 GB RAM, 3 TB NVMe

The chain dominates: Stacks chainstate alone measures 1.3 TB, plus bitcoind,
plus the index above.

The runtime enforces these floors at start and refuses to boot below them.
`SECONDLAYER_ALLOW_UNDERSIZED=true` downgrades the refusal to a warning, so a
box that is already undersized can still be restarted.

## Bitcoin/Runes follower (`bitcoin` profile)

The `runes` service migrates its own database (`bitcoin`, separate from
`${POSTGRES_DB:-secondlayer}`) then follows the Bitcoin tip forever, decoding
Runes activity. It needs a Bitcoin node with `txindex=1` — either the bundled
`bitcoind` (add `--profile full-node`) or an external one via the
`BITCOIN_RPC_*` vars in `.env`.

- Memory: 22 GB limit. `follow` runs with Bun's `--smol` flag, which keeps its
  in-memory Runes state around 7-12 GB (18.2 GB without it). A full backfill
  from empty completes under the limit with the default flush interval (100
  blocks between DB flushes during catch-up); a higher `FLUSH_INTERVAL`
  trades memory for fewer, larger flushes and can OOM in the dense
  840,000-900,000 range.
- Upgrades: existing installs get the `bitcoin` database created automatically
  by the `runes` service's first `migrate` run — no manual step. (A brand-new
  install instead gets it from postgres's own init script, provisioned the
  first time `postgres` starts; either path lands in the same place.) The
  Postgres role needs `CREATEDB` for this — the default oss `postgres`
  service's superuser role already has it; `migrate` fails with a one-line fix
  if a custom, more restricted role doesn't. Also note: a schema migration can
  run long against a large database (minutes to hours) — `follow` doesn't
  start until it finishes, which is expected, not a hang.
- When this profile isn't running (or hasn't caught up yet), the `bitcoin`
  database still exists but is empty; `secondlayer`'s `/v1/index/runes/*`
  reads degrade to a "not configured" note instead of erroring.

## Quick start

```bash
cp .env.example .env                 # set POSTGRES_PASSWORD
secondlayer init --network mainnet
cat .env.local >> .env

docker compose pull                  # ghcr images; `up --build` builds this checkout instead
docker compose up -d
secondlayer observer --mode indexer --endpoint secondlayer:3700
secondlayer bootstrap --against <manifest>
secondlayer verify all --against <manifest>
```

API: `http://127.0.0.1:3800`. Observer: `127.0.0.1:3700`.

| Setup | `COMPOSE_PROFILES` in `.env` |
| --- | --- |
| External Stacks node | unset |
| Bundled Stacks + bitcoind | `full-node` |
| Bitcoin/Runes follower (external bitcoind) | `bitcoin` |
| Bitcoin/Runes follower + bundled bitcoind | `full-node,bitcoin` |

Required non-secrets: `NETWORK`, `DATABASE_URL` (compose sets it), `NODE_MODE`, `DATA_DIR`, `API_PORT`, `INDEXER_PORT`. Secrets come from `secondlayer init`.

`INSTANCE_TOKEN` is required here: the container process listens on `0.0.0.0`
— it has to, or the published port never reaches it — and a bind past loopback
with no token refuses to start. It does not follow that every call needs the
token. `API_PORT` is a publish spec, and compose hands the API that same value
as `API_PUBLISH_ADDR`, so with the default `127.0.0.1:3800` the `/v1` reads
(index, streams, subgraphs alike) stay keyless, and setting `API_PORT` to
`0.0.0.0:3800` makes each of them require `Authorization: Bearer
$INSTANCE_TOKEN`. Writes — `/api/subgraphs`, `/api/webhooks`,
`/api/node`, `/status` — take the token either way, loopback included.

## Clarinet devnet

`docker-compose.devnet.yml` layers devnet settings onto this compose and builds
the checkout. Its header has the commands.

### Reorg smoke

```bash
bun scripts/devnet/reorg-smoke.ts          # --keep leaves it all running
```

Forces a real Stacks reorg on a scratch clarinet devnet and checks the whole
path: indexer, `chain_reorgs`, webhook delivery.

| Step | What happens |
| --- | --- |
| Setup | Builds this checkout as compose project `sl-reorg-smoke`, starts a scratch `clarinet devnet`, subscribes a `stx_transfer` webhook to a receiver on `:18999` |
| Fork | Sends a transfer, then `invalidateblock`s the burn block that elected its tenure and mines a longer burn branch |
| Assert | The `chain_reorgs` row at the transfer's height orphans just that block and names its header hash as `old_block_hash`; the receiver gets `chain.reorg.rollback` naming that height, hash and tx; the canonical block at the height is a new block on the node's chain |

The orphaned tenure is at least two blocks: Nakamoto keeps mempool txs out of
a tenure's first block. The indexer settles it one height at a time, one
`chain_reorgs` row per height.

Needs docker, clarinet 3.x, and free host ports 13700, 13800, 15432, 18999,
18443-18444, 20443-20445, 28332-28333. Takes about 3 minutes after the image
build. Prints PASS or FAIL, then removes the devnet, the compose project and
its volumes.

## Verifying what you pulled

Every published image is signed with [cosign](https://docs.sigstore.dev/) using
keyless (OIDC) signing — there is no long-lived key, and the signing identity is
the workflow that built it. Tagged releases also ship a `checksums.txt`
inventory of the exact image digests, plus its detached signature.

Get `checksums.txt`, `checksums.txt.sig`, and `checksums.txt.pem` from the
GitHub release for the tag (or from the `checksums` artifact on the
corresponding **OSS Images** workflow run).

**1. Verify the inventory**

```bash
cosign verify-blob checksums.txt \
  --signature checksums.txt.sig \
  --certificate checksums.txt.pem \
  --certificate-identity-regexp '^https://github\.com/ryanwaits/secondlayer/\.github/workflows/oss-images\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

`checksums.txt` lists one `<digest>  <image>` pair per service.

**2. Verify the image signature**

```bash
IMAGE=ghcr.io/ryanwaits/secondlayer-api
DIGEST=$(grep " $IMAGE$" checksums.txt | cut -d' ' -f1)

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp '^https://github\.com/ryanwaits/secondlayer/\.github/workflows/oss-images\.yml@refs/tags/v' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com
```

**3. Check the digest you actually pulled**

Tags are mutable; digests are not. Pull by digest, then confirm what landed
locally matches the inventory:

```bash
docker pull "$IMAGE@$DIGEST"
docker image inspect "$IMAGE@$DIGEST" --format '{{index .RepoDigests 0}}'
```

**4. Inspect the SBOM and provenance**

Each image carries an SBOM and max-mode SLSA provenance as OCI attestations, so
you can see what is inside it and what built it:

```bash
cosign download sbom "$IMAGE@$DIGEST"
docker buildx imagetools inspect "$IMAGE@$DIGEST" --format '{{ json .Provenance }}'
```

Third-party images in `docker-compose.yml` (postgres, stacks-core, bitcoind) are
digest-pinned in this repo but signed by their own publishers, not by us — the
pin is what guarantees you get the bytes this release was tested against.
