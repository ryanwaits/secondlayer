#!/bin/bash
set -euo pipefail

# Ensure PATH includes essential directories (fixes broken .bashrc on some systems)
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${HOME:-/root}/.bun/bin:${PATH:-}"

# Verify critical commands exist
for cmd in git docker curl; do
	if ! command -v $cmd &> /dev/null; then
		echo "ERROR: $cmd not found in PATH"
		exit 1
	fi
done

# Two-stage bootstrap. Bash buffers short scripts at invocation time, so if we
# pull + reset + continue in the same process, the rest of this file runs with
# the OLD buffered content against the NEW compose/migration files on disk.
# Pull first, then exec ourselves — the fresh process re-reads the file.
if [ "${DEPLOY_REEXECED:-0}" != "1" ]; then
	cd /opt/secondlayer
	git fetch origin main
	git reset --hard origin/main
	export DEPLOY_REEXECED=1
	exec bash /opt/secondlayer/docker/scripts/deploy.sh
fi

# Host timers run bun against this checkout (slack-gate → `ai`, staging-health).
# Images ship their own node_modules; git reset above does not install. Without
# this, host `ai` sat at 6.0.167 after 7.0.105 landed, `experimental_evaluate`
# crashed at import, and every page fail-opened past Jev.
# Do not pass --production: `ai` is a root devDependency used at host runtime.
install_host_js_deps() {
	local bun_bin="${BUN_BIN:-}"
	if [ -z "$bun_bin" ]; then
		if [ -x /root/.bun/bin/bun ]; then
			bun_bin=/root/.bun/bin/bun
		else
			bun_bin="$(command -v bun || true)"
		fi
	fi
	if [ -z "$bun_bin" ] || [ ! -x "$bun_bin" ]; then
		echo "WARN: bun not found; host scripts will fail-open without Jev"
		return 0
	fi
	echo "📦 bun install --frozen-lockfile (host scripts)"
	(cd /opt/secondlayer && "$bun_bin" install --frozen-lockfile --ignore-scripts)
	# Smoke-import the API the shared classifier calls (experimental_decide, ai 7.0.133+).
	(cd /opt/secondlayer && "$bun_bin" -e 'import { experimental_decide } from "ai"')
}

install_host_js_deps

DOCKER_DIR=/opt/secondlayer/docker

# Host env files live beside their compose (docker/prod, docker/hosts/testnet).
# Moves a pre-regroup file once and leaves a link at the old path, which the
# installed systemd units still read.
move_env_beside_compose() {
	local old="$1" new="$2"
	if [ -f "$old" ] && [ ! -L "$old" ] && [ ! -e "$new" ]; then
		mv "$old" "$new"
		ln -s "$new" "$old"
		echo "📦 moved $old -> $new (link left at old path)"
	fi
}
move_env_beside_compose "$DOCKER_DIR/.env" "$DOCKER_DIR/prod/.env"
move_env_beside_compose "$DOCKER_DIR/testnet/.env" "$DOCKER_DIR/hosts/testnet/.env"
[ -f "$DOCKER_DIR/prod/.env" ] || { echo "ERROR: $DOCKER_DIR/prod/.env missing, refusing to deploy" >&2; exit 1; }

# The boot unit for this stack. File update only: restarting it would run its
# ExecStop (compose down).
if ! cmp -s "$DOCKER_DIR/systemd/secondlayer.service" /etc/systemd/system/secondlayer.service 2>/dev/null; then
	cp "$DOCKER_DIR/systemd/secondlayer.service" /etc/systemd/system/secondlayer.service && systemctl daemon-reload
fi

cd "$DOCKER_DIR/prod"
COMPOSE="docker compose -f docker-compose.yml -f docker-compose.hetzner.yml"
# This deploy owns only its own compose project. Other projects share the
# host (the Bitcoin plane runs as `secondlayer-bitcoin`, with its own `migrate`
# service), so raw `docker` cleanup must filter on the project label.
COMPOSE_PROJECT=$($COMPOSE config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["name"])')

# Force-remove this project's one-off (`compose run`) containers, optionally
# only one service's.
remove_oneoffs() {
  docker ps -a -q \
    --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
    --filter "label=com.docker.compose.oneoff=True" \
    ${1:+--filter "label=com.docker.compose.service=$1"} \
    | xargs -r docker rm -f 2>/dev/null || true
}

# Refuse to deploy against husk databases or a de-bound overlay (the
# bind-vs-named-volume drift class). See scripts/preflight-data.sh.
"$DOCKER_DIR/scripts/preflight-data.sh"

# Install/refresh the indexer port firewall (source-restricts the publicly
# published 3700 to the Stacks node — the ingest endpoints have no app-layer
# auth). The live rule survives normal deploys (docker daemon isn't restarted)
# but not reboots, so a systemd oneshot re-applies it After=docker.service.
# Idempotent. Fatal is safe: this runs before any container changes, so
# stopping here leaves the running stack as it was.
install_indexer_firewall() {
	local unit="$DOCKER_DIR/systemd/secondlayer-firewall.service"
	local dest=/etc/systemd/system/secondlayer-firewall.service
	chmod +x "$DOCKER_DIR/scripts/firewall-indexer.sh" 2>/dev/null || true
	if ! cmp -s "$unit" "$dest" 2>/dev/null; then
		cp "$unit" "$dest" && systemctl daemon-reload
	fi
	systemctl enable secondlayer-firewall.service >/dev/null 2>&1 || true
	# restart re-runs the oneshot's ExecStart → re-applies the rules now.
	systemctl restart secondlayer-firewall.service || {
		echo "ERROR: indexer firewall unit failed; see: journalctl -u secondlayer-firewall.service" >&2
		return 1
	}
}
install_indexer_firewall || {
	echo "ERROR: indexer ingest firewall not applied; refusing to deploy (the ingest port would be public). Running containers are unchanged." >&2
	exit 1
}

# Snapshot vars supplied by the deploy invocation (CI workflow env or manual
# operator export) BEFORE sourcing .env. `record_successful_deploy` persists
# these keys into .env at the end of every successful deploy, so once a deploy
# has run on this host the .env values are baked-in and would silently
# override anything the next deploy passes in. Treat .env as defaults, not
# higher-priority overrides.
_DEPLOY_IMAGE_OWNER_OVERRIDE="${DEPLOY_IMAGE_OWNER:-}"
_DEPLOY_IMAGE_TAG_OVERRIDE="${DEPLOY_IMAGE_TAG:-}"
_DEPLOY_SHA_OVERRIDE="${DEPLOY_SHA:-}"

if [ -f .env ]; then
	set -a
	# shellcheck disable=SC1091
	source .env
	set +a
fi

# Re-apply overrides on top of .env defaults. Empty override means "fall back
# to whatever .env or builtin defaults produced."
[ -n "$_DEPLOY_IMAGE_OWNER_OVERRIDE" ] && DEPLOY_IMAGE_OWNER="$_DEPLOY_IMAGE_OWNER_OVERRIDE"
[ -n "$_DEPLOY_IMAGE_TAG_OVERRIDE" ] && DEPLOY_IMAGE_TAG="$_DEPLOY_IMAGE_TAG_OVERRIDE"
[ -n "$_DEPLOY_SHA_OVERRIDE" ] && DEPLOY_SHA="$_DEPLOY_SHA_OVERRIDE"
unset _DEPLOY_IMAGE_OWNER_OVERRIDE _DEPLOY_IMAGE_TAG_OVERRIDE _DEPLOY_SHA_OVERRIDE

APP_SERVICES="api indexer decoder caddy"
# api recreates separately (rolling, replica-by-replica behind Caddy) so its
# cached read plane never goes fully dark on a code-only deploy. Everything else
# recreates in bulk.
APP_SERVICES_NO_API="indexer decoder caddy"
DEPLOY_IMAGE_OWNER="${DEPLOY_IMAGE_OWNER:-secondlayer-labs}"
DEPLOY_IMAGE_TAG="${DEPLOY_IMAGE_TAG:-${DEPLOY_SHA:-latest}}"
DEPLOY_STATE_DIR="${DEPLOY_STATE_DIR:-/opt/secondlayer/data/deploy}"
DB_MAINTENANCE_LOCK_FILE="${DB_MAINTENANCE_LOCK_FILE:-${DATA_DIR:-/opt/secondlayer/data}/db-maintenance.lock}"
DB_MAINTENANCE_LOCK_TIMEOUT_SECONDS="${DB_MAINTENANCE_LOCK_TIMEOUT_SECONDS:-2700}"
# Monotonic across deploys and rollbacks (a rollback is a newer deploy of an
# older image). api `/health` reports it so the workload host only ever moves
# tenants forward. Always fresh: never inherited from `.env`.
DEPLOY_SEQUENCE="$(date +%s)"
export DEPLOY_IMAGE_OWNER DEPLOY_IMAGE_TAG DEPLOY_SEQUENCE

# Services that hold locks on tables migrations mutate. Indexer and decoder
# write L1/L2 tables, so migrations must complete before they restart on new code.
MIGRATION_LOCK_HOLDERS="api indexer decoder"

ARCHIVE_PUBLISH_UNIT="secondlayer-archive-publish.service"
ARCHIVE_PUBLISH_WAIT_TIMEOUT_SECONDS="${ARCHIVE_PUBLISH_WAIT_TIMEOUT_SECONDS:-21600}"
ARCHIVE_PUBLISH_POLL_INTERVAL_SECONDS="${ARCHIVE_PUBLISH_POLL_INTERVAL_SECONDS:-60}"
# shellcheck source=lib/archive-publish-busy.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/archive-publish-busy.sh"
# shellcheck source=lib/indexer-unchanged.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/indexer-unchanged.sh"
# shellcheck source=lib/api-pool.sh
. "$(dirname "${BASH_SOURCE[0]}")/lib/api-pool.sh"

# 2026-09-27 and 2026-09-07: a deploy landed mid-export and stopped or
# recreated secondlayer-indexer-1 (via the migration lock-holder stop, or the
# recreate below) while archive-publish.sh was still `docker exec`'d into it,
# killing the multi-hour export with exit 137. The publish runs twice a week
# for a few hours; a bounded wait here is far cheaper than a corrupted export
# and the exit-137/retry churn it causes. Checked once, before anything below
# can touch indexer — the migration-stop path and the bulk recreate both go
# through this same gate rather than each needing their own.
# 2026-10-14: the gate never waited. The unit is Type=oneshot, which reports
# `activating` while running; `systemctl is-active` exits 3 for that and read
# as idle. archive_publish_busy checks ActiveState instead.
wait_for_archive_publish_idle() {
  if ! archive_publish_busy; then
    return 0
  fi
  echo "⏳ ${ARCHIVE_PUBLISH_UNIT} is running — waiting for it to finish before touching indexer..."
  local waited=0
  while archive_publish_busy; do
    if [ "$waited" -ge "$ARCHIVE_PUBLISH_WAIT_TIMEOUT_SECONDS" ]; then
      echo "ERROR: ${ARCHIVE_PUBLISH_UNIT} still running after ${ARCHIVE_PUBLISH_WAIT_TIMEOUT_SECONDS}s — refusing to touch indexer mid-export"
      return 1
    fi
    sleep "$ARCHIVE_PUBLISH_POLL_INTERVAL_SECONDS"
    waited=$((waited + ARCHIVE_PUBLISH_POLL_INTERVAL_SECONDS))
  done
  echo "✅ ${ARCHIVE_PUBLISH_UNIT} finished — resuming deploy"
  return 0
}

echo "Deploy image owner: ${DEPLOY_IMAGE_OWNER}"
echo "Deploy image tag: ${DEPLOY_IMAGE_TAG}"

# Pull exact CI-built images before stopping services. If GHCR is missing any
# image for this SHA, fail while the current deployment is still running.
# Skip the pull entirely when every required image is already cached locally
# (no-op re-deploys, rollbacks to a recent SHA, CI pre-pull from build-images).
_pull_services=(api indexer decoder migrate)
_expected_images=$($COMPOSE config --images "${_pull_services[@]}" 2>/dev/null | sort -u)
_missing_images=()
while IFS= read -r _img; do
  [ -z "$_img" ] && continue
  docker image inspect "$_img" >/dev/null 2>&1 || _missing_images+=("$_img")
done <<< "$_expected_images"

if [ ${#_missing_images[@]} -eq 0 ]; then
  echo "✅ All deploy images for ${DEPLOY_IMAGE_TAG} already present locally — skipping pull"
else
  echo "📥 Pulling ${#_missing_images[@]} missing image(s):"
  printf '   %s\n' "${_missing_images[@]}"
  $COMPOSE pull "${_pull_services[@]}"
fi
unset _pull_services _expected_images _missing_images _img

# Detect whether this deploy actually touches migrations. The full
# stop-holders → terminate-sessions → run-migrate sequence is only needed
# when SQL has changed; for code-only or chore deploys we can skip ~10-30s
# of lock churn and let `compose up -d` do a rolling restart instead.
_prev_sha=""
if [ -f "${DEPLOY_STATE_DIR}/current" ]; then
  _prev_sha="$(cat "${DEPLOY_STATE_DIR}/current" 2>/dev/null || true)"
fi
MIGRATIONS_CHANGED=true
if [ -n "$_prev_sha" ] && [ -n "${DEPLOY_SHA:-}" ] && [ "$_prev_sha" != "$DEPLOY_SHA" ]; then
  if git -C /opt/secondlayer rev-parse --verify "$_prev_sha^{commit}" >/dev/null 2>&1 \
     && git -C /opt/secondlayer rev-parse --verify "$DEPLOY_SHA^{commit}" >/dev/null 2>&1; then
    if [ -z "$(git -C /opt/secondlayer diff --name-only "$_prev_sha" "$DEPLOY_SHA" -- packages/shared/migrations/ 2>/dev/null)" ]; then
      MIGRATIONS_CHANGED=false
    fi
  fi
fi
PREV_SHA="$_prev_sha"
unset _prev_sha

# Always acquire the maintenance lock so two deploys can't race regardless
# of migration state.
mkdir -p "$(dirname "$DB_MAINTENANCE_LOCK_FILE")"
exec 9>"$DB_MAINTENANCE_LOCK_FILE"
echo "🔒 Waiting for DB maintenance lock ${DB_MAINTENANCE_LOCK_FILE}..."
if ! flock -w "$DB_MAINTENANCE_LOCK_TIMEOUT_SECONDS" 9; then
  echo "ERROR: timed out waiting for DB maintenance lock after ${DB_MAINTENANCE_LOCK_TIMEOUT_SECONDS}s"
  exit 1
fi

# Held until this process exits: health-alert.sh mutes its WARN pages while
# services restart (opening the file also stamps its mtime, which bounds the
# mute). The kernel drops the lock if the deploy dies. The exit trap restamps
# the mtime so health-alert.sh also stays quiet while Caddy and the api settle
# just after the deploy ends.
DEPLOY_LOCK_FILE="${DATA_DIR:-/opt/secondlayer/data}/deploy.lock"
exec 8>"$DEPLOY_LOCK_FILE"
flock -n 8 || true
trap 'touch "$DEPLOY_LOCK_FILE" 2>/dev/null || true' EXIT

# An unchanged indexer (same layers, same config, no migration) is left
# running: recreating it restarts identical code for nothing.
KEEP_INDEXER=false
if [ "$MIGRATIONS_CHANGED" = "false" ] && indexer_unchanged; then
  KEEP_INDEXER=true
  echo "✅ indexer unchanged (same image layers and config) — leaving it running"
fi

# The archive publish runs in its own `archive-job` one-off, so recreating the
# indexer no longer touches it. Only a migration waits: DDL needs ACCESS
# EXCLUSIVE on chain tables while the export holds a repeatable-read snapshot
# for hours, and the migration's 30 s lock_timeout would fail the deploy.
if [ "$MIGRATIONS_CHANGED" = "true" ]; then
  wait_for_archive_publish_idle || exit 1
fi

# Force-remove orphan containers from removed/renamed services. These are
# live containers from older deploys whose service no longer exists in the
# compose files — `docker compose stop` misses them. Always safe and cheap.
docker rm -f secondlayer-view-processor-1 2>/dev/null || true

if [ "$MIGRATIONS_CHANGED" = "true" ]; then
  # Stop only the services that hold locks on migrated tables. DDL then acquires
  # ACCESS EXCLUSIVE without racing app or indexer sessions.
  echo "🛑 Stopping lock-holders so migrations can acquire ACCESS EXCLUSIVE..."
  $COMPOSE stop $MIGRATION_LOCK_HOLDERS 2>/dev/null || true

  # Force-remove any zombie one-off migrate containers from prior deploys.
  # If a previous `docker compose run --rm migrate` was killed mid-flight by
  # SSH timeout, the container keeps running and holds kysely's advisory
  # migration lock — new migrate runs then wait forever. Cleanup BEFORE, not
  # after, so the new migrate run starts with a clean slate.
  echo "🧹 Cleaning up stale one-off migrate containers from prior deploys..."
  remove_oneoffs migrate

  # Terminate every remaining session on the DB. Docker stop should have
  # dropped these, but TCP-half-closed connections can linger with pg
  # sessions alive for minutes — and prior diagnostic runs showed ~20 stuck
  # `select * from subgraphs` queries queued behind our ALTER. Killing them
  # now guarantees ACCESS EXCLUSIVE on subgraphs can be acquired immediately.
  # Services auto-reconnect via postgres.js on their next statement after restart.
  echo "🔌 Terminating zombie app sessions on the chain and platform DBs..."
  # Both migration targets, via their URLs from inside the platform postgres
  # container (compose hostnames resolve there; the chain DB may be on its own
  # host). Only the app role's sessions: WAL-G and admin sessions stay up.
  for url in "${SOURCE_DATABASE_URL:-}" "${TARGET_DATABASE_URL:-}"; do
    [ -n "$url" ] || continue
    docker exec secondlayer-postgres-platform-1 psql "$url" -qtAc "
      SELECT count(pg_terminate_backend(pid))
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND usename = current_user
        AND pid <> pg_backend_pid();
    " 2>/dev/null || true
  done

  # Run migrations synchronously — fail fast on error
  $COMPOSE run --rm migrate
else
  echo "✅ No migration files changed between ${PREV_SHA:-unknown}..${DEPLOY_SHA} — skipping stop + migrate"
fi

# Clean up stale one-off containers (from manual `docker compose run` without
# --rm), except a running archive publish.
docker ps -a \
  --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" \
  --filter "label=com.docker.compose.oneoff=True" \
  --format '{{.ID}} {{.Label "com.docker.compose.service"}}' \
  | awk '$2 != "archive-job" { print $1 }' \
  | xargs -r docker rm -f 2>/dev/null || true

# Restart back-end app services in bulk, then roll the api separately.
# NEVER touch stacks-node, postgres.
# decoder and caddy depend on api (service_healthy). Without --no-deps,
# compose recreates every api replica at once here, before the rolling step,
# and in-flight reads fail. When api is down (migration path), deps are fine:
# there is nothing to keep serving yet.
_bulk_services="$APP_SERVICES_NO_API"
if [ "$KEEP_INDEXER" = "true" ]; then
  _bulk_services=""
  for _svc in $APP_SERVICES_NO_API; do
    [ "$_svc" = "indexer" ] || _bulk_services="$_bulk_services $_svc"
  done
fi
if [ -n "$($COMPOSE ps -q api 2>/dev/null)" ]; then
  $COMPOSE up -d --no-build --no-deps --remove-orphans $_bulk_services
else
  $COMPOSE up -d --no-build --remove-orphans $_bulk_services
fi
rolling_recreate_api || { echo "ERROR: api rolling recreate failed"; exit 1; }

# Caddy's Caddyfile is bind-mounted, so `up -d` won't detect file changes
# from the git pull. Restart to pick up Caddyfile edits AND drop any cached
# TLS state from prior configs (a `reload` keeps cert cache, which can
# cause stale on-demand resolutions to outlive the config that requested
# them — bit us during the post-shared-rip Caddyfile collapse).
#
# Validate the new (bind-mounted) Caddyfile against the still-running OLD
# container FIRST — a malformed config would otherwise drop the whole API edge
# on restart. Abort the deploy and leave the current Caddy serving instead.
if docker exec secondlayer-caddy-1 caddy validate \
     --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null 2>&1; then
  docker restart secondlayer-caddy-1 2>/dev/null || \
    echo "⚠️  caddy restart failed (container may be missing)"
else
  echo "ERROR: Caddyfile failed validation — leaving current Caddy config running"
  exit 1
fi

flock -u 9

# Pin .env to the SHA we just rolled to — BEFORE the health gate runs. If a
# subsequent check fails and the script exits non-zero, the containers are
# already running the new tag; .env must reflect that or a future manual
# `docker compose up -d <service>` will silently roll back to whatever .env
# still says. `record_successful_deploy()` adds the state-dir markers at
# end-of-script ONLY on full success — that's intentional, the markers track
# "last verified deploy" separately from "what's running now."
_upsert_env_var() {
  local file="$1"
  local key="$2"
  local value="$3"
  if grep -qE "^${key}=" "$file"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

pin_deploy_env() {
  local env_file="/opt/secondlayer/docker/prod/.env"
  if [ -f "$env_file" ]; then
    _upsert_env_var "$env_file" DEPLOY_IMAGE_OWNER "$DEPLOY_IMAGE_OWNER" || true
    _upsert_env_var "$env_file" DEPLOY_IMAGE_TAG "$DEPLOY_IMAGE_TAG" || true
    _upsert_env_var "$env_file" DEPLOY_SEQUENCE "$DEPLOY_SEQUENCE" || true
    echo "📌 Pinned .env to deploy tag ${DEPLOY_IMAGE_TAG} (containers running new SHA regardless of health-gate outcome)"
  fi
}

pin_deploy_env

# Health check with retry
check_health() {
  local name=$1 url=$2 retries=5 delay=5
  for i in $(seq 1 $retries); do
    if curl -sf "$url" > /dev/null 2>&1; then
      echo "$name: healthy"
      return 0
    fi
    echo "$name: attempt $i/$retries failed, retrying in ${delay}s..."
    sleep $delay
  done
  echo "$name: UNHEALTHY after $retries attempts"
  docker logs secondlayer-${name}-1 --tail 30 2>&1 || true
  return 1
}

check_container_health() {
	local service=$1
	local container="secondlayer-${service}-1" retries=10 delay=6
	for i in $(seq 1 $retries); do
		local health
		health=$(docker inspect "$container" --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' 2>/dev/null || true)
		if [ "$health" = "healthy" ] || [ "$health" = "running" ]; then
			echo "$service: ${health}"
			return 0
		fi
		echo "$service: health=${health:-missing}, attempt $i/$retries, retrying in ${delay}s..."
		sleep $delay
	done
	echo "$service: UNHEALTHY after $retries attempts"
	docker logs "$container" --tail 50 2>&1 || true
	return 1
}

# Run health probes concurrently so a slow service doesn't serialize the others.
# Each function already has its own retry/backoff. Skip the historical `sleep 5`
# warmup — the first probe attempt acts as the initial wait and falls through
# to the retry loop if the service isn't ready yet.
# api has no host port (replicas) — probe live replicas from inside the network.
wait_api_healthy &
_pid_api=$!
check_health indexer http://localhost:3700/health &
_pid_indexer=$!
check_container_health decoder &
_pid_decoder=$!

_health_failed=0
wait "$_pid_api" || _health_failed=1
wait "$_pid_indexer" || _health_failed=1
wait "$_pid_decoder" || _health_failed=1
unset _pid_api _pid_indexer _pid_decoder
if [ "$_health_failed" != "0" ]; then
  echo "ERROR: one or more services failed health check"
  exit 1
fi
unset _health_failed

record_successful_deploy() {
  mkdir -p "$DEPLOY_STATE_DIR"

  local current_path="${DEPLOY_STATE_DIR}/current"
  local previous_path="${DEPLOY_STATE_DIR}/previous"
  local metadata_path="${DEPLOY_STATE_DIR}/last-success.env"
  local current=""

  if [ -f "$current_path" ]; then
    current="$(cat "$current_path")"
  fi

  if [ -n "$current" ] && [ "$current" != "$DEPLOY_IMAGE_TAG" ]; then
    printf '%s\n' "$current" > "$previous_path"
  fi

  printf '%s\n' "$DEPLOY_IMAGE_TAG" > "$current_path"
  {
    printf 'DEPLOY_IMAGE_OWNER=%q\n' "$DEPLOY_IMAGE_OWNER"
    printf 'DEPLOY_IMAGE_TAG=%q\n' "$DEPLOY_IMAGE_TAG"
    printf 'DEPLOY_SHA=%q\n' "${DEPLOY_SHA:-}"
    printf 'DEPLOY_RECORDED_AT=%q\n' "$(date -Iseconds)"
  } > "$metadata_path"

  # NOTE: `.env` is pinned earlier in `pin_deploy_env()`, immediately after
  # `docker compose up -d`. This function only writes the state-dir markers,
  # which represent "last fully-verified deploy" (different concept from
  # "what's currently running").

  echo "Recorded successful deploy state in ${DEPLOY_STATE_DIR}"
}

record_successful_deploy

# Testnet follows the deployed images, detached so it can't affect this deploy.
systemd-run --no-block --collect -p RuntimeMaxSec=600 --unit=secondlayer-testnet-up \
  "$DOCKER_DIR/scripts/testnet-up.sh" "$DEPLOY_IMAGE_OWNER" "$DEPLOY_IMAGE_TAG" 2>/dev/null || true
