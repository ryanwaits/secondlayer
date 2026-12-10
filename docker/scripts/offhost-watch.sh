#!/usr/bin/env bash
# Off-host uptime watcher. Runs every 5 min on a host other than the API host
# (workload-host after the OVH cutover) so a dead API host still pages: every
# other alert is a systemd timer on the API host and dies with it.
#
# Curls the public status endpoint (up to 3 attempts, retrying only on 000).
# Pages --force after 2 failed runs in a row, re-pages every 30 min while the
# outage stands, and posts an all-clear on recovery.
#
# Env: OFFHOST_STATUS_URL, OFFHOST_STATE_FILE, OFFHOST_RETRY_DELAY,
# OFFHOST_HOST_LABEL, SLACK_WEBHOOK_URL (from the systemd EnvironmentFile).
set -uo pipefail

# shellcheck source=lib/post-slack.sh
. "$(dirname "$0")/lib/post-slack.sh"

STATUS_URL="${OFFHOST_STATUS_URL:-https://api.secondlayer.tools/public/status}"
STATE_FILE="${OFFHOST_STATE_FILE:-/var/lib/secondlayer-offhost-watch.state}"
RETRY_DELAY="${OFFHOST_RETRY_DELAY:-10}"
HOST_LABEL="${OFFHOST_HOST_LABEL:-$(hostname)}"
ATTEMPTS=3
REPAGE_EVERY=6

state_get() {
  local file="$1" key="$2"
  [ -f "$file" ] || { printf ''; return 0; }
  awk -F= -v k="$key" '$1==k{v=$2} END{print v}' "$file" 2>/dev/null || true
}

http_code="000"
for attempt in $(seq 1 "$ATTEMPTS"); do
  http_code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 15 "$STATUS_URL" || true)
  [ -n "$http_code" ] || http_code="000"
  [ "$http_code" = "000" ] && [ "$attempt" -lt "$ATTEMPTS" ] || break
  sleep "$RETRY_DELAY"
done

fails=$(state_get "$STATE_FILE" fails)
paged=$(state_get "$STATE_FILE" paged)
[ -n "$fails" ] || fails=0
[ -n "$paged" ] || paged=0

if [ "$http_code" = "200" ]; then
  if [ "$paged" = "1" ]; then
    post_slack "✅ api.secondlayer.tools reachable again from $HOST_LABEL" --recovery
  fi
  rm -f "$STATE_FILE"
  exit 0
fi

fails=$((fails + 1))
if [ "$fails" -eq 2 ] || { [ "$fails" -gt 2 ] && [ $(((fails - 2) % REPAGE_EVERY)) -eq 0 ]; }; then
  post_slack "🚨 OFF-HOST: api.secondlayer.tools unreachable from $HOST_LABEL for ~$(((fails - 1) * 5))m (HTTP $http_code). The API host may be down; its own alerts cannot fire." --force
  paged=1
fi
mkdir -p "$(dirname "$STATE_FILE")"
printf 'fails=%s\npaged=%s\n' "$fails" "$paged" > "$STATE_FILE"
exit 1
