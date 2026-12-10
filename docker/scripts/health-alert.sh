#!/usr/bin/env bash
# Dumb prod health check → Slack. Replaces the AI ops agent as the single
# alert channel. Two independent tiers:
#
#   WARN     — curl the public status endpoint (non-200, or any service it
#              reports `unavailable`), check compose for unhealthy/exited
#              containers, and check Caddy's access log for a /v1 route family
#              mostly answering 5xx. Pages once per problem (a new problem
#              during an open incident pages too), all-clear on recovery.
#              Container state is a proxy signal and goes through slack-gate;
#              an unavailable service or a mostly-5xx route is customers
#              getting errors, so it --force pages.
#   CRITICAL — the actual product invariant: is the canonical chain tip
#              advancing. Tip unchanged for 15+ minutes (3 runs at the 5-min
#              cadence; Stacks blocks target ~5-10s, so 15 minutes of zero
#              progress is unambiguous) pages, and RE-PAGES every 30 minutes
#              while the stall is outstanding — an 8-hour incident is ~16
#              pages, not 1. A tip that cannot be read at all (postgres down)
#              is itself a CRITICAL page, not a script crash.
#
# Requires SLACK_WEBHOOK_URL (read from /opt/secondlayer/docker/prod/.env via the
# systemd unit's EnvironmentFile). Two state files, one per tier, so a
# standing WARN and a standing CRITICAL are tracked and cleared independently.
# WARN pages go through slack-gate (Jev). CRITICAL stall pages --force.
# Optional HEALTH_HEARTBEAT_URL is pinged every run so an external dead-man
# service notices when this host stops running the check.
set -uo pipefail

# shellcheck source=lib/post-slack.sh
. "$(dirname "$0")/lib/post-slack.sh"

COMPOSE_DIR="${COMPOSE_DIR:-/opt/secondlayer/docker/prod}"
STATUS_URL="${HEALTH_STATUS_URL:-https://api.secondlayer.tools/public/status}"
CADDY_CONTAINER="${CADDY_CONTAINER:-secondlayer-caddy-1}"
# A /v1 route family (first three path segments, e.g. /v1/index/runes) with at
# least this many requests in the last 5 min, at least half of them 5xx.
# 2026-10-22..28 hosted Runes answered 500 on every read for days and nothing
# paged: the status endpoint said healthy and no check looked at 5xx.
FIVEXX_MIN_REQUESTS=10

HEALTH_STATE_DIR="${HEALTH_STATE_DIR:-/var/run}"
WARN_STATE_FILE="${HEALTH_WARN_STATE_FILE:-$HEALTH_STATE_DIR/secondlayer-health-alert-warn.state}"
CRITICAL_STATE_FILE="${HEALTH_CRITICAL_STATE_FILE:-$HEALTH_STATE_DIR/secondlayer-health-alert-critical.state}"

# Ingest-progress tuning. 900s (15m) before a first CRITICAL page; 1800s
# (30m) between re-pages while the stall is outstanding.
CRITICAL_STALL_SECONDS=900
CRITICAL_REPAGE_SECONDS=1800
# A stall where the stacks node is at the same tip is upstream of ingest
# (usually a chain-wide stall; mainnet has had 8-48m ones). It pages as
# UPSTREAM, and escalates to CRITICAL on the first re-page past 60m, in case
# it is our node that is stuck rather than the network.
UPSTREAM_ESCALATE_SECONDS=3600

# deploy.sh holds this flock while it restarts services. WARN pages wait while
# it is held, for at most DEPLOY_QUIET_SECONDS from the deploy's start, so a
# restart blip stays quiet and a hung deploy still pages. deploy.sh restamps
# the lock's mtime on exit, so WARN also waits DEPLOY_SETTLE_SECONDS after a
# deploy ends while Caddy and the api come back. CRITICAL never waits.
DEPLOY_LOCK_FILE="${DEPLOY_LOCK_FILE:-${DATA_DIR:-/opt/secondlayer/data}/deploy.lock}"
DEPLOY_QUIET_SECONDS=1200
DEPLOY_SETTLE_SECONDS=120

# An unreachable status endpoint (curl 000) is retried before it counts: a
# check that lands on a Caddy restart paged RED at 2026-12-03T17:45Z.
STATUS_ATTEMPTS=3
STATUS_RETRY_DELAY="${HEALTH_STATUS_RETRY_DELAY:-10}"

deploy_lock_age() {
  echo $(( $(date +%s) - $(stat -c %Y "$DEPLOY_LOCK_FILE" 2>/dev/null || echo 0) ))
}

deploy_in_progress() {
  [ -f "$DEPLOY_LOCK_FILE" ] || return 1
  [ "$(deploy_lock_age)" -lt "$DEPLOY_QUIET_SECONDS" ] || return 1
  flock -n "$DEPLOY_LOCK_FILE" true 2>/dev/null
  [ $? -eq 1 ]
}

deploy_settling() {
  [ -f "$DEPLOY_LOCK_FILE" ] || return 1
  [ "$(deploy_lock_age)" -lt "$DEPLOY_SETTLE_SECONDS" ]
}

INDEXER_CONTAINER="${INDEXER_CONTAINER:-secondlayer-indexer-1}"
NODE_CONTAINER="${NODE_CONTAINER:-secondlayer-stacks-node-1}"
PG_SERVICE="${PG_SERVICE:-postgres}"

state_get() {
  local file="$1" key="$2"
  [ -f "$file" ] || { printf ''; return 0; }
  awk -F= -v k="$key" '$1==k{v=$2} END{print v}' "$file" 2>/dev/null || true
}

state_write() {
  local file="$1" tip="$2" first_seen="$3" last_page="$4"
  {
    printf 'tip=%s\n' "$tip"
    printf 'first_seen_epoch=%s\n' "$first_seen"
    printf 'last_page_epoch=%s\n' "$last_page"
  } > "$file" 2>/dev/null || true
}

# ---------------------------------------------------------------------------
# WARN tier: public status endpoint, 5xx rate, compose container health.
# Each problem carries a key; the state file holds the keys already paged.
# ---------------------------------------------------------------------------
problems=()
keys=()
force=""

status_body=$(mktemp)
for attempt in $(seq 1 "$STATUS_ATTEMPTS"); do
  http_code=$(curl -s -o "$status_body" -w "%{http_code}" --max-time 15 "$STATUS_URL" || true)
  [ -n "$http_code" ] || http_code="000"
  [ "$http_code" = "000" ] && [ "$attempt" -lt "$STATUS_ATTEMPTS" ] || break
  sleep "$STATUS_RETRY_DELAY"
done
if [ "$http_code" != "200" ]; then
  problems+=("status endpoint $STATUS_URL returned $http_code")
  keys+=("status")
else
  down=$(python3 -c "
import json,sys
b=json.load(open(sys.argv[1]))
print(' '.join(s['name'] for s in b.get('services',[]) if s.get('status')=='unavailable'))" "$status_body" 2>/dev/null || true)
  if [ -n "$down" ]; then
    problems+=("status endpoint reports unavailable: $down")
    for name in $down; do keys+=("unavailable:$name"); done
    force=1
  fi
  gaps=$(python3 -c "
import json,sys
b=json.load(open(sys.argv[1]))
c=(b.get('index') or {}).get('contract_state') or {}
n=c.get('gap_heights') or 0
print(n if n>0 else '')" "$status_body" 2>/dev/null || true)
  if [ -n "$gaps" ]; then
    problems+=("contract state: $gaps canonical blocks have no state writes (see /public/status index.contract_state)")
    keys+=("contract-state-gaps:${#gaps}")
  fi
fi
rm -f "$status_body"

if docker inspect "$CADDY_CONTAINER" >/dev/null 2>&1; then
  failing=$(docker exec "$CADDY_CONTAINER" tail -n 20000 /var/log/caddy/access.log 2>/dev/null | python3 -c "
import sys,json,time,collections
cutoff=time.time()-300; n=collections.Counter(); bad=collections.Counter()
for l in sys.stdin:
  try: r=json.loads(l)
  except Exception: continue
  u=r['request']['uri'].split('?')[0]
  if r['ts']<cutoff or not u.startswith('/v1/'): continue
  k='/'.join(u.split('/')[:4]); n[k]+=1
  if r['status']>=500: bad[k]+=1
print(' '.join('%s:%d/%d'%(k,bad[k],n[k]) for k in sorted(n) if n[k]>=$FIVEXX_MIN_REQUESTS and bad[k]*2>=n[k]))" 2>/dev/null || true)
  if [ -n "$failing" ]; then
    problems+=("mostly 5xx in the last 5m: $failing")
    for route in $failing; do keys+=("5xx:${route%%:*}"); done
    force=1
  fi
fi

if [ -d "$COMPOSE_DIR" ]; then
  bad=$(cd "$COMPOSE_DIR" && docker compose ps --format '{{.Name}} {{.Status}}' 2>/dev/null \
    | grep -Ei 'unhealthy|exited|restarting' || true)
  if [ -n "$bad" ]; then
    problems+=("containers: $(echo "$bad" | tr '\n' '; ')")
    keys+=("containers")
  fi
fi

warn_exit=0
if [ ${#problems[@]} -eq 0 ]; then
  if [ -f "$WARN_STATE_FILE" ]; then
    rm -f "$WARN_STATE_FILE"
    post_slack "✅ secondlayer prod recovered — status 200, all containers healthy" --recovery
  fi
elif deploy_in_progress || deploy_settling; then
  echo "$(date -u +%FT%TZ) deploy in progress or just finished, not paging: $(printf '%s | ' "${problems[@]}")"
else
  warn_exit=1
  msg="🔴 secondlayer prod health: $(printf '%s | ' "${problems[@]}")"
  echo "$(date -u +%FT%TZ) $msg"
  # Page once per problem: only when a key appears that the open incident
  # has not paged yet. (Keying on the incident alone let a deploy blip at
  # 2026-10-28T14:00Z swallow a bitcoin outage five minutes later.)
  new=""
  for k in "${keys[@]}"; do
    grep -qxF "$k" "$WARN_STATE_FILE" 2>/dev/null || new=1
  done
  if [ -n "$new" ]; then
    { cat "$WARN_STATE_FILE" 2>/dev/null; printf '%s\n' "${keys[@]}"; } | sort -u > "$WARN_STATE_FILE.tmp" \
      && mv "$WARN_STATE_FILE.tmp" "$WARN_STATE_FILE"
    post_slack "$msg" ${force:+--force}
  fi
fi

# ---------------------------------------------------------------------------
# CRITICAL tier: canonical tip progress — the actual product invariant.
# ---------------------------------------------------------------------------
# The chain DB the indexer writes: SOURCE_DATABASE_URL when set (a separate
# db host), else the compose postgres service.
default_tip_query() {
  if [ -n "${SOURCE_DATABASE_URL:-}" ]; then
    psql "$SOURCE_DATABASE_URL" -tAc \
      'SELECT max(height) FROM blocks WHERE canonical=true' 2>/dev/null
    return
  fi
  (cd "$COMPOSE_DIR" 2>/dev/null && docker compose exec -T "$PG_SERVICE" \
    psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-postgres}" -tAc \
    'SELECT max(height) FROM blocks WHERE canonical=true') 2>/dev/null
}

# Stacks node tip via /v2/info. The node URL comes from the env, else from the
# indexer container (compose sets it there). Empty output = unknown.
default_node_tip_query() {
  local url="${STACKS_NODE_RPC_URL:-}"
  [ -n "$url" ] || url=$(docker exec "$INDEXER_CONTAINER" printenv STACKS_NODE_RPC_URL 2>/dev/null)
  [ -n "$url" ] || return 0
  curl -s --max-time 10 "${url%/}/v2/info" 2>/dev/null \
    | grep -o '"stacks_tip_height":[0-9]*' | cut -d: -f2
}

node_tip() {
  local raw
  if [ -n "${NODE_TIP_QUERY_CMD:-}" ]; then
    raw=$(eval "$NODE_TIP_QUERY_CMD" 2>/dev/null || true)
  else
    raw=$(default_node_tip_query || true)
  fi
  raw=$(printf '%s' "$raw" | tr -d '[:space:]')
  [[ "$raw" =~ ^[0-9]+$ ]] && printf '%s' "$raw"
}

if [ -n "${TIP_QUERY_CMD:-}" ]; then
  tip_raw=$(eval "$TIP_QUERY_CMD" 2>/dev/null || true)
else
  tip_raw=$(default_tip_query || true)
fi
tip_raw=$(printf '%s' "$tip_raw" | tr -d '[:space:]')

if [[ "$tip_raw" =~ ^[0-9]+$ ]]; then
  tip_value="$tip_raw"
else
  tip_value="unreadable"
fi

now_epoch=$(date +%s)
prev_tip=$(state_get "$CRITICAL_STATE_FILE" tip)
prev_first_seen=$(state_get "$CRITICAL_STATE_FILE" first_seen_epoch)
prev_last_page=$(state_get "$CRITICAL_STATE_FILE" last_page_epoch)
[ -n "$prev_last_page" ] || prev_last_page=0

critical_exit=0

if [ -n "$prev_tip" ] && [ "$tip_value" = "$prev_tip" ]; then
  # Tip unchanged since the last observation (includes "unreadable" repeating
  # while postgres stays unreachable).
  first_seen_epoch="$prev_first_seen"
  [ -n "$first_seen_epoch" ] || first_seen_epoch="$now_epoch"
  stalled_seconds=$(( now_epoch - first_seen_epoch ))

  # An unreadable tip is unambiguous — no grace period. A merely-unchanged
  # numeric tip needs the full stall window to rule out normal block-time
  # jitter (a single 5-min run with no new block is not unusual on its own).
  if [ "$tip_value" = "unreadable" ] || [ "$stalled_seconds" -ge "$CRITICAL_STALL_SECONDS" ]; then
    critical_exit=1
    duration_minutes=$(( stalled_seconds / 60 ))
    upstream=0
    if [ "$tip_value" = "unreadable" ]; then
      critical_body="cannot read canonical tip — postgres unreachable for ${duration_minutes}m.
Archive, decoders, and /v1 status cannot be confirmed."
    else
      node_tip_value=$(node_tip)
      if [ -n "$node_tip_value" ] && [ "$node_tip_value" -le "$tip_value" ]; then
        if [ "$stalled_seconds" -lt "$UPSTREAM_ESCALATE_SECONDS" ]; then
          upstream=1
          critical_exit=0
          critical_body="Stacks chain not advancing — node tip also $node_tip_value, ingest is caught up (${duration_minutes}m).
Likely a chain-wide stall; escalates to CRITICAL after $(( UPSTREAM_ESCALATE_SECONDS / 60 ))m in case it is our node."
        else
          critical_body="Stacks node STALLED — node and canonical tip both $tip_value for ${duration_minutes}m.
Too long for a chain-wide stall; check our node's sync and peers."
        fi
      else
        critical_body="chain ingest STALLED — canonical tip $tip_value unchanged for ${duration_minutes}m (node tip ${node_tip_value:-unknown}).
Archive, decoders, and /v1 are frozen behind it."
      fi
    fi

    if [ "$prev_last_page" -eq 0 ] || [ $(( now_epoch - prev_last_page )) -ge "$CRITICAL_REPAGE_SECONDS" ]; then
      if [ "$upstream" -eq 1 ]; then
        severity="⚠️ UPSTREAM"
      else
        severity="🚨 CRITICAL"
      fi
      critical_msg="${severity}: ${critical_body}
First checks: docker logs $INDEXER_CONTAINER --tail 50
              docker logs $NODE_CONTAINER --tail 20"
      echo "$(date -u +%FT%TZ) $critical_msg"
      post_slack "$critical_msg" --force
      state_write "$CRITICAL_STATE_FILE" "$tip_value" "$first_seen_epoch" "$now_epoch"
    else
      state_write "$CRITICAL_STATE_FILE" "$tip_value" "$first_seen_epoch" "$prev_last_page"
    fi
  else
    state_write "$CRITICAL_STATE_FILE" "$tip_value" "$first_seen_epoch" "$prev_last_page"
  fi
else
  # Tip changed since the last observation, or this is the first run ever.
  was_critical=0
  if [ -f "$CRITICAL_STATE_FILE" ] && [ -n "$prev_last_page" ] && [ "$prev_last_page" != "0" ]; then
    was_critical=1
  fi
  if [ "$was_critical" -eq 1 ] && [ "$tip_value" != "unreadable" ]; then
    baseline="${prev_first_seen:-$now_epoch}"
    recovered_minutes=$(( (now_epoch - baseline) / 60 ))
    allclear_msg="✅ secondlayer chain ingest recovered — canonical tip advancing again (was stalled ${recovered_minutes}m, now at $tip_value)"
    echo "$(date -u +%FT%TZ) $allclear_msg"
    post_slack "$allclear_msg" --recovery
  fi
  rm -f "$CRITICAL_STATE_FILE" 2>/dev/null || true
  state_write "$CRITICAL_STATE_FILE" "$tip_value" "$now_epoch" 0
fi

if [ -n "${HEALTH_HEARTBEAT_URL:-}" ]; then
  curl -fsS --max-time 10 "$HEALTH_HEARTBEAT_URL" >/dev/null 2>&1 || true
fi

final_exit=0
[ "$warn_exit" -eq 1 ] && final_exit=1
[ "$critical_exit" -eq 1 ] && final_exit=2
exit "$final_exit"
