#!/usr/bin/env bash
# Moves the workload host's own checkout to the commit app-server reports as
# deployed, rebuilds, restarts `secondlayer-workload`, and rolls back if the
# new process doesn't come up healthy. Runs from OUTSIDE the service being
# replaced (systemd timer, see secondlayer-workload-upgrade.timer).
#
# Tenant stacks are upgraded separately by the service itself
# (packages/workload/src/upgrade.ts); this only covers the service's code and
# the tenant compose file it reads from the same checkout.
#
# Flow: target sha = app-server GET /health image_sha; current = checkout
# HEAD. Equal -> no-op. Dirty tree -> refuse. If nothing the service depends
# on changed, just move HEAD (no restart). Otherwise install, build, restart,
# then poll /healthz until it reports the target sha. Any failure after
# checkout restores the previous sha and records the target in
# $WORKLOAD_STATE_DIR/bad-sha so it isn't retried until a newer sha is
# deployed.
#
# Egress firewall: every run, after the checkout has settled on its final sha
# (no-op, plain HEAD move, upgrade or rollback), docker-user-egress.sh from
# the checkout is re-applied if its sha256 differs from
# $WORKLOAD_STATE_DIR/egress_applied_sha256, so rule changes land without
# re-provisioning. APP_SERVER_IP / APP_SERVER_IPV6 come from the env, then
# the env file, else are resolved from APP_SERVER_URL's host (getent; IPv6
# may be empty). A failed or unresolvable apply leaves the hash unrecorded
# (retried next run) and fails the run, without touching the service.
#
# Usage (normally via the timer):
#   docker/workload-host/workload-self-upgrade.sh
#
# Overridable via env (defaults are the production layout):
#   WORKLOAD_CHECKOUT_DIR     /opt/secondlayer-workload/src
#   WORKLOAD_ENV_FILE         /opt/secondlayer-workload/workload.env
#                             (APP_SERVER_URL, GATEWAY_PORT, APP_SERVER_IP,
#                             APP_SERVER_IPV6 are read from it unless already
#                             set in the environment)
#   WORKLOAD_STATE_DIR        /var/lib/secondlayer-workload
#   WORKLOAD_UPGRADE_LOCK     /run/secondlayer-workload-upgrade.lock
#   WORKLOAD_HEALTH_URL       http://127.0.0.1:${GATEWAY_PORT:-8080}/healthz
#   WORKLOAD_HEALTH_TIMEOUT   60 (seconds)
#   WORKLOAD_IDLE_TIMEOUT     180 (seconds to wait for /healthz busy=false
#                             before restarting; proceeds on timeout)
#
# Clear a recorded bad sha: rm $WORKLOAD_STATE_DIR/bad-sha

set -euo pipefail

export PATH="$PATH:/root/.bun/bin"

CHECKOUT="${WORKLOAD_CHECKOUT_DIR:-/opt/secondlayer-workload/src}"
ENV_FILE="${WORKLOAD_ENV_FILE:-/opt/secondlayer-workload/workload.env}"
STATE_DIR="${WORKLOAD_STATE_DIR:-/var/lib/secondlayer-workload}"
LOCK_FILE="${WORKLOAD_UPGRADE_LOCK:-/run/secondlayer-workload-upgrade.lock}"
HEALTH_TIMEOUT="${WORKLOAD_HEALTH_TIMEOUT:-60}"
IDLE_TIMEOUT="${WORKLOAD_IDLE_TIMEOUT:-180}"
BAD_SHA_FILE="$STATE_DIR/bad-sha"
LAST_SEQ_FILE="$STATE_DIR/last_deploy_sequence"
EGRESS_HASH_FILE="$STATE_DIR/egress_applied_sha256"
SERVICE="secondlayer-workload"
# Paths the running service depends on; a diff outside these needs no restart.
RELEVANT_PATHS=(packages/workload packages/platform packages/shared packages/stacks docker/workload package.json bun.lock)

log() { echo "workload-self-upgrade: $*"; }

git() { command git -C "$CHECKOUT" "$@"; }

# Read one KEY=value line from the env file without sourcing it (it is a
# systemd EnvironmentFile, not guaranteed to be shell-safe).
env_file_value() {
	[ -f "$ENV_FILE" ] || return 0
	sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

# Wait until /healthz reports no tenant upgrade round in flight, so the
# restart doesn't interrupt `docker compose`. Best effort: a missing `busy`
# field (old process) or an unreachable service counts as idle, and a timeout
# proceeds anyway (the service drains its round on SIGTERM).
wait_idle() {
	local deadline=$((SECONDS + IDLE_TIMEOUT)) body
	while [ "$SECONDS" -lt "$deadline" ]; do
		body=$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
		if [[ "$body" != *'"busy":true'* ]]; then
			return 0
		fi
		log "tenant upgrade round in flight, waiting to restart"
		sleep 1
	done
	log "WARNING: still busy after ${IDLE_TIMEOUT}s, restarting anyway"
}

# Checkout, install, build, restart. Returns non-zero on the first failure
# (callers run it in an `if`, where `set -e` does not apply, hence the `&&`s).
# $2 = "wait-idle" (upgrade path only) holds the restart until the service is
# between tenant upgrade rounds; the rollback path restarts immediately.
apply_sha() {
	git checkout --quiet "$1" &&
		(cd "$CHECKOUT" && bun install --frozen-lockfile &&
			bun run build:stacks && bun run build:shared && bun run build:platform) &&
		{ [ "${2:-}" != "wait-idle" ] || wait_idle; } &&
		systemctl restart "$SERVICE"
}

# Poll /healthz until it reports sha $1, up to HEALTH_TIMEOUT seconds.
wait_healthy() {
	local deadline=$((SECONDS + HEALTH_TIMEOUT)) body
	while [ "$SECONDS" -lt "$deadline" ]; do
		body=$(curl -fsS --max-time 5 "$HEALTH_URL" 2>/dev/null || true)
		if [[ "$body" == *"\"sha\":\"$1\""* ]]; then
			return 0
		fi
		sleep 1
	done
	return 1
}

record_deploy_sequence() {
	if [[ "${1:-}" =~ ^[0-9]+$ ]]; then
		mkdir -p "$STATE_DIR"
		printf '%s\n' "$1" >"$LAST_SEQ_FILE"
	fi
}

app_server_host() {
	local host="${APP_SERVER_URL#*://}"
	host="${host%%/*}"
	printf '%s\n' "${host%:*}"
}

# Re-apply docker-user-egress.sh from the checkout when it differs from the
# last successfully applied copy.
converge_egress() {
	local script="$CHECKOUT/docker/workload-host/docker-user-egress.sh"
	local hash applied="" host ipv4 ipv6
	if [ ! -f "$script" ]; then
		log "ERROR: $script missing, egress rules not converged"
		return 1
	fi
	hash=$(sha256sum "$script" | awk '{print $1}')
	if [ -f "$EGRESS_HASH_FILE" ]; then
		applied=$(tr -d '[:space:]' <"$EGRESS_HASH_FILE")
	fi
	if [ "$hash" = "$applied" ]; then
		return 0
	fi

	host=$(app_server_host)
	ipv4="${APP_SERVER_IP:-$(env_file_value APP_SERVER_IP)}"
	if [ -z "$ipv4" ] && [ -n "$host" ]; then
		ipv4=$(getent ahostsv4 "$host" | awk 'NR==1{print $1}') || true
	fi
	if [ -z "$ipv4" ]; then
		log "ERROR: cannot determine APP_SERVER_IP (env, $ENV_FILE, or resolving '$host'), egress rules NOT applied"
		return 1
	fi
	ipv6="${APP_SERVER_IPV6:-$(env_file_value APP_SERVER_IPV6)}"
	if [ -z "$ipv6" ] && [ -n "$host" ]; then
		ipv6=$(getent ahostsv6 "$host" | awk '$1 !~ /^::ffff:/ {print $1; exit}') || true
	fi

	log "applying egress rules ${hash:0:12} (APP_SERVER_IP=$ipv4 APP_SERVER_IPV6=${ipv6:-none})"
	if ! APP_SERVER_IP="$ipv4" APP_SERVER_IPV6="$ipv6" bash "$script"; then
		log "ERROR: docker-user-egress.sh failed, egress rules NOT converged (retrying next run)"
		return 1
	fi
	mkdir -p "$STATE_DIR"
	printf '%s\n' "$hash" >"$EGRESS_HASH_FILE"
	log "egress rules applied ${hash:0:12}"
}

# Everything runs inside main() so bash has parsed the whole script before the
# first checkout: this file lives in the checkout it is about to move.
main() {
	exec 9>"$LOCK_FILE"
	if ! flock -n 9; then
		log "another run is in progress, skipping"
		return 0
	fi

	APP_SERVER_URL="${APP_SERVER_URL:-$(env_file_value APP_SERVER_URL)}"
	GATEWAY_PORT="${GATEWAY_PORT:-$(env_file_value GATEWAY_PORT)}"
	HEALTH_URL="${WORKLOAD_HEALTH_URL:-http://127.0.0.1:${GATEWAY_PORT:-8080}/healthz}"

	# Subshell keeps errexit live inside upgrade (it is ignored in `||`
	# contexts) while still converging egress whatever upgrade returned.
	local status=0
	set +e
	(
		set -e
		upgrade
	)
	status=$?
	set -e
	converge_egress || status=1
	return "$status"
}

upgrade() {
	if [ -z "$APP_SERVER_URL" ]; then
		log "APP_SERVER_URL is not set (env or $ENV_FILE)"
		return 1
	fi

	local health_body target target_seq last_seq current changed
	health_body=$(curl -fsS "$APP_SERVER_URL/health" 2>/dev/null) || true
	target=$(printf '%s\n' "$health_body" |
		sed -n 's/.*"image_sha"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1) || true
	if ! [[ "$target" =~ ^[0-9a-f]{40}$ ]]; then
		log "no valid image_sha from $APP_SERVER_URL/health, skipping"
		return 0
	fi
	target_seq=$(printf '%s\n' "$health_body" |
		sed -n 's/.*"deploy_sequence"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\)[[:space:]]*[,}].*/\1/p' | head -n 1) || true

	last_seq=""
	if [ -f "$LAST_SEQ_FILE" ]; then
		last_seq=$(tr -d '[:space:]' <"$LAST_SEQ_FILE")
	fi
	if [[ "$last_seq" =~ ^[0-9]+$ ]]; then
		if ! [[ "$target_seq" =~ ^[0-9]+$ ]] || [ "$target_seq" -lt "$last_seq" ]; then
			log "skipping $target (deploy_sequence ${target_seq:-missing} < last applied $last_seq)"
			return 0
		fi
	fi

	current=$(git rev-parse HEAD)
	if [ "$current" = "$target" ]; then
		record_deploy_sequence "$target_seq"
		return 0
	fi

	if [ -f "$BAD_SHA_FILE" ] && [ "$(cat "$BAD_SHA_FILE")" = "$target" ]; then
		log "skipping $target (previously failed, see $BAD_SHA_FILE)"
		return 0
	fi

	if [ -n "$(git status --porcelain)" ]; then
		log "refusing to upgrade: $CHECKOUT has local changes"
		return 1
	fi

	git fetch --quiet origin
	if ! git cat-file -e "$target^{commit}" 2>/dev/null; then
		log "target $target not found after fetch, skipping"
		return 0
	fi

	changed=$(git diff --name-only "$current" "$target" -- "${RELEVANT_PATHS[@]}")
	if [ -z "$changed" ]; then
		git checkout --quiet "$target"
		record_deploy_sequence "$target_seq"
		log "$current -> $target (no service changes, no restart)"
		return 0
	fi

	log "upgrading $current -> $target"
	if apply_sha "$target" wait-idle && wait_healthy "$target"; then
		rm -f "$BAD_SHA_FILE"
		record_deploy_sequence "$target_seq"
		log "upgraded to $target"
		return 0
	fi

	log "upgrade to $target failed, rolling back to $current"
	mkdir -p "$STATE_DIR"
	echo "$target" >"$BAD_SHA_FILE"
	if apply_sha "$current" && wait_healthy "$current"; then
		log "ROLLED BACK $target -> $current"
	else
		log "ROLLED BACK $target -> $current (previous sha did not report healthy either, check journalctl -u $SERVICE)"
	fi
	return 1
}

main "$@"
exit $?
