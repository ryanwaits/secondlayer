# Secondlayer systemd units

Install the backup + health units on the production host.

## Units

| Unit | Purpose | Cadence |
|---|---|---|
| `secondlayer.service` | boot: `compose up -d` the prod stack in `docker/prod`; deploy.sh installs it (file update only, never restarted) | at boot |
| `secondlayer-firewall.service` | re-applies the indexer :3700 firewall; deploy.sh installs + restarts it | at boot, every deploy |
| `secondlayer-health-alert.{service,timer}` | two independent tiers: WARN (curl `/public/status` + `docker compose ps`, one alert per incident, all-clear on recovery) and CRITICAL (canonical tip advancing — the product invariant; tip unchanged 15+ min pages, then re-pages every 30 min while the stall is outstanding, distinct all-clear on recovery; a tip that cannot be read at all is itself a CRITICAL page; if the stacks node is at the same tip it pages UPSTREAM instead — chain-wide stall — escalating to CRITICAL past 60m) | every 5 min |
| `secondlayer-offhost-watch.{service,timer}` | runs on a host other than the API host (workload-host after the OVH cutover): curls `/public/status`, pages after 2 failed runs, re-pages every 30 min, all-clear on recovery | every 5 min |
| `secondlayer-floor-audit.{service,timer}` | run `floor-audit.ts` in the decoder container → Slack if any decoder regressed below its genesis baseline or shipped unbaselined (one alert per incident, all-clear on recovery) | daily at 06:00 |
| `secondlayer-staging-health.{service,timer}` | run `scripts/ci/staging-health.ts` on the host → Slack on stale/misshapen tip data: service states, decoder lag bands, streams lag, dumps freshness, observer-journal failures/stalls, zero-timestamp blocks (one alert per incident, all-clear on recovery) | every 30 min |
| `secondlayer-canonical-audit.{service,timer}` | run `archive/canonical-audit.ts` in the indexer container bounded genesis→finalized (`STACKS_EXPECTED_TO_BLOCK=auto`) → Slack unless the canonical chain is complete, gap-free, link-consistent, duplicate-free; report JSON preserved under `$DATA_DIR/archive/audits/` (one alert per incident, all-clear on recovery) | daily at 06:30 |
| `secondlayer-integrity-alert.{service,timer}` | live `/health/integrity` `gaps_unfillable` \| `chain_unlinked` → Slack `--force` (one page per incident, `--recovery` on healthy); `gaps_detected` / `degraded` do not page; curl/JSON failure stays quiet | every 5 min |
| `secondlayer-witness-check.{service,timer}` | `secondlayer verify block <h> --rows` (released CLI, throwaway `oven/bun` container) on 6 random blocks, half from the last 10k, half from all history: Bitcoin anchor, signatures, txs, state witness vs state root, every state write vs the witness diff, vm_events rows vs the diff. Broken link pages `--force`; no block checkable pages; one page per incident, all-clear on recovery. Key `OPS_CHECK_API_KEY` (internal account `ops-checks@`); reports in `/var/log/secondlayer-witness-check/` (7 days) | hourly at :20 |
| `secondlayer-archive-publish.{service,timer}` | full archive cycle: export → upload → promote `latest.json` → refresh status, each step gating the next; Slack on failure (one alert per incident, all-clear on recovery) | twice weekly, Wed + Sun 08:00 |
| `secondlayer-archive-status.{service,timer}` | refresh `status.json` only — the archive's liveness signal, which must keep moving between publishes so consumers can tell "nothing new to publish" from "the publisher died" | hourly |

The two archive units are production, not monitoring: `archive-publish` is what
keeps the public archive moving (published once, it falls ~7-9k blocks behind
per day), and `archive-status` keeps its freshness signal honest between
publishes.

`archive-publish` runs each stage in an `archive-job` one-off (`compose run`,
profile `jobs`: indexer image and env, own container), so recreating the
indexer never kills an export. `deploy.sh` waits for the publish only when the
deploy carries a migration (DDL can't take its locks under the export's
hours-long snapshot), up to `ARCHIVE_PUBLISH_WAIT_TIMEOUT_SECONDS`.

The publish cadence and the freshness thresholds in `status.json` are one
setting in two files and must be changed together. `DEFAULT_MAX_SECONDS_SINCE_PROMOTION`
(5 days) has to exceed the longest healthy gap between promotions (4 days, on
the Wed + Sun schedule) or the archive reports `stale` on a healthy week — which
is what happened on 2026-08-15, when a weekly timer was paired with a 48-hour
objective. It also has to stay under a full missed cycle, so a skipped run still
pages.

The five health units answer different questions and none subsumes another:
`health-alert` is liveness (does the API answer, are containers up),
`staging-health` is freshness/shape at the TIP, `floor-audit` is decoded-plane
completeness down to GENESIS, `canonical-audit` is canonical-chain integrity
(gaps, parent links, duplicates) from genesis to the finality boundary — the
check that would have caught the 2026-08-11 fork-point corruptions in hours
instead of months, `integrity-alert` is the live `/health/integrity` page for
`gaps_unfillable` \| `chain_unlinked` (distinct from daily `canonical-audit`).
`gaps_detected` / `degraded` do not page. `--force` skips Jev; no gateway key
is required for this unit.

`staging-health` previously ran as a `*/30` cron in the `Staging Health` GitHub
workflow. Hosted runners were never assigned to most firings — the job sat
unassigned ~15 min and was cancelled with zero steps run, which paged red while
saying nothing about prod, and only ~4 of 48 daily firings materialized. That
workflow is gone.

Each service sources `/opt/secondlayer/docker/prod/.env` for `DATA_DIR`, and
`SLACK_WEBHOOK_URL` (health-alert + floor-audit + staging-health).
Alert scripts post through `scripts/ops/slack-gate.ts`, which classifies with
the shared classifier (`packages/shared/src/classify`); swap providers with
`CLASSIFIER` (jev | kev | clef | rules). Pages only when
`page_now >= 0.8` and `severity >= 3`, except health-alert CRITICAL and
integrity-alert unfillable/unlinked (`--force`) and all-clears (`--recovery`).
Set `AI_GATEWAY_API_KEY` in `.env`; unset fails open (posts). `deploy.sh`
runs `bun install --frozen-lockfile` on `/opt/secondlayer` so host `ai`
matches the lockfile (`experimental_decide`, AI SDK 7.0.133+). GitHub deploy
Slack fires only on deploy or smoke *failure*.
`staging-health` additionally builds a host-reachable SOURCE DB URL from
`POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` (override the target with
`STAGING_HEALTH_DB_HOSTPORT`, default `127.0.0.1:5432`) and reads the optional
`STAGING_STATUS_API_KEY` to unlock the authorized `/status` checks. It probes
the indexer's `/health/integrity` at `STAGING_INDEXER_URL` (default
`http://127.0.0.1:3700`) and fails on disabled/unavailable/failed receipts or a
pending receipt older than `OBSERVER_JOURNAL_MAX_RECEIVED_SECONDS` (default
900 seconds).

## Install

```bash
sudo cp /opt/secondlayer/docker/systemd/*.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now \
  secondlayer-health-alert.timer \
  secondlayer-floor-audit.timer \
  secondlayer-staging-health.timer \
  secondlayer-canonical-audit.timer \
  secondlayer-integrity-alert.timer \
  secondlayer-archive-publish.timer \
  secondlayer-archive-status.timer
```

### Off-host

`offhost-watch` installs on workload-host, never on the API host (core-server): every other timer dies with the API host. The host needs `curl`, `python3` and a repo checkout at `/opt/secondlayer`.

```bash
cd /opt/secondlayer && git status --short   # must be clean
git fetch && git pull --ff-only
sudo mkdir -p /etc/secondlayer
sudo install -m 600 /dev/null /etc/secondlayer/offhost-watch.env
# add SLACK_WEBHOOK_URL=<same value as the API host prod .env>; never print it
sudo cp docker/systemd/secondlayer-offhost-watch.* /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now secondlayer-offhost-watch.timer
```

Fire drill: run `OFFHOST_STATUS_URL=https://api.secondlayer.tools/public/nope OFFHOST_STATE_FILE=/tmp/ow.state bash docker/scripts/offhost-watch.sh` twice (one Slack page), then once without the override and the same state file (recovery).

Optional heartbeat: set `HEALTH_HEARTBEAT_URL` in the API host `docker/prod/.env`. `health-alert` pings it every run; an external dead-man service (5-min check, about 10-min grace) alerts when pings stop. With both hosts on OVH it is the only provider-independent layer.

### Timer changes

Deploys reset the repo but do not reinstall units. After editing a `.timer` or `.service`, re-copy it and reload:

```bash
sudo cp /opt/secondlayer/docker/systemd/<unit> /etc/systemd/system/
sudo systemctl daemon-reload
systemctl list-timers 'secondlayer-*'
```

## Verify

```bash
systemctl list-timers 'secondlayer-*'
journalctl -u secondlayer-health-alert.service -n 50 --no-pager
journalctl -u secondlayer-floor-audit.service -n 50 --no-pager
journalctl -u secondlayer-integrity-alert.service -n 50 --no-pager
tail -n 50 /var/log/secondlayer-staging-health.log
tail -n 50 /var/log/secondlayer-integrity-alert.log
```

## Manual trigger (test)

```bash
sudo systemctl start secondlayer-health-alert.service
sudo systemctl start secondlayer-floor-audit.service
sudo systemctl start secondlayer-staging-health.service
sudo systemctl start secondlayer-canonical-audit.service
sudo systemctl start secondlayer-integrity-alert.service
sudo systemctl start secondlayer-archive-status.service
sudo systemctl start secondlayer-archive-publish.service   # ~6-7h, exports the full chain
```
