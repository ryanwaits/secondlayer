#!/usr/bin/env bash
# Source-restrict the published indexer port to the Stacks node + the internal
# docker network.
#
# Why this exists: the indexer's ingest endpoints (/new_block, /new_burn_block,
# /new_mempool_tx, ...) have no application-layer auth — they trust the node's
# event-observer delivery. Docker publishes the port on 0.0.0.0 AND bypasses UFW
# (Docker manages the iptables FORWARD chain directly, so UFW's INPUT rules never
# apply to container traffic). Without this, the ingest API is reachable — and
# writable — from the public internet.
#
# DOCKER-USER is the one chain Docker guarantees it will not overwrite, so the
# drop lives there. Docker recreates DOCKER-USER *empty* when the daemon starts,
# so this is re-applied on boot by secondlayer-firewall.service (After=docker).
#
# Idempotent: deletes any existing copies, then re-inserts in the correct order.
set -uo pipefail

PORT="${INDEXER_PORT:-3700}"
# INDEXER_PORT is a compose publish spec, so it may carry a bind IP (0.0.0.0:3700).
PORT="${PORT##*:}"
case "$PORT" in
'' | *[!0-9]*)
	echo "firewall-indexer: invalid INDEXER_PORT: ${INDEXER_PORT:-}" >&2
	exit 1
	;;
esac
DOCKER_NET="${INDEXER_DOCKER_NET:-172.18.0.0/16}"

# Single source of truth: derive the allowed node IP from STACKS_NODE_RPC_URL
# (e.g. http://37.27.171.220:20443 -> 37.27.171.220) so it can't drift from the
# host the indexer actually talks to. INDEXER_ALLOW_IP overrides; static default
# is the last resort.
NODE_IP="${INDEXER_ALLOW_IP:-}"
if [ -z "$NODE_IP" ] && [ -n "${STACKS_NODE_RPC_URL:-}" ]; then
	NODE_IP="$(printf '%s' "$STACKS_NODE_RPC_URL" | sed -E 's#^https?://([^:/]+).*#\1#')"
fi
# Loopback aliases must become a literal IP: iptables -s cannot take a hostname
# (host DNS does not resolve container names like host.docker.internal).
case "$NODE_IP" in
	127.0.0.1 | localhost | host.docker.internal)
		NODE_IP="127.0.0.1"
		;;
esac
# Only trust a host extracted from STACKS_NODE_RPC_URL if it is a dotted-quad;
# anything else clears back to the static fallback rather than feeding iptables
# a hostname.
if ! printf '%s' "$NODE_IP" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$'; then
	NODE_IP=""
fi
NODE_IP="${NODE_IP:-37.27.171.220}"

iptables -D DOCKER-USER -p tcp --dport "$PORT" -s "$NODE_IP" -j RETURN 2>/dev/null || true
iptables -D DOCKER-USER -p tcp --dport "$PORT" -s "$DOCKER_NET" -j RETURN 2>/dev/null || true
iptables -D DOCKER-USER -p tcp --dport "$PORT" -j DROP 2>/dev/null || true

# Allows first, so a re-run never drops the node's deliveries. A failed insert
# must fail the unit: reporting success here left the port public for months.
iptables -I DOCKER-USER 1 -p tcp --dport "$PORT" -s "$DOCKER_NET" -j RETURN || exit 1
iptables -I DOCKER-USER 1 -p tcp --dport "$PORT" -s "$NODE_IP" -j RETURN || exit 1
iptables -I DOCKER-USER 3 -p tcp --dport "$PORT" -j DROP || exit 1

# Read back what we inserted: a rule that isn't there leaves the port public.
for spec in \
	"-p tcp --dport $PORT -s $NODE_IP -j RETURN" \
	"-p tcp --dport $PORT -s $DOCKER_NET -j RETURN" \
	"-p tcp --dport $PORT -j DROP"; do
	# shellcheck disable=SC2086 # word-split the spec on purpose
	if ! iptables -C DOCKER-USER $spec 2>/dev/null; then
		echo "firewall-indexer: rule missing after insert: $spec" >&2
		exit 1
	fi
done

ipv6_disabled() {
	local flag="${IPV6_DISABLE_FILE:-/proc/sys/net/ipv6/conf/all/disable_ipv6}"
	[ -r "$flag" ] && [ "$(cat "$flag" 2>/dev/null)" = "1" ]
}

if ! ipv6_disabled; then
	if ! command -v ip6tables >/dev/null 2>&1; then
		echo "firewall-indexer: ip6tables unavailable while IPv6 is enabled" >&2
		exit 1
	fi

	NODE_IPV6="${INDEXER_ALLOW_IPV6:-}"
	if [ -n "$NODE_IPV6" ]; then
		ip6tables -D DOCKER-USER -p tcp --dport "$PORT" -s "$NODE_IPV6" -j RETURN 2>/dev/null || true
	fi
	ip6tables -D DOCKER-USER -p tcp --dport "$PORT" -j DROP 2>/dev/null || true

	if [ -n "$NODE_IPV6" ]; then
		ip6tables -I DOCKER-USER 1 -p tcp --dport "$PORT" -s "$NODE_IPV6" -j RETURN || exit 1
		ip6tables -I DOCKER-USER 2 -p tcp --dport "$PORT" -j DROP || exit 1
		ip6_specs=(
			"-p tcp --dport $PORT -s $NODE_IPV6 -j RETURN"
			"-p tcp --dport $PORT -j DROP"
		)
	else
		ip6tables -I DOCKER-USER 1 -p tcp --dport "$PORT" -j DROP || exit 1
		ip6_specs=(
			"-p tcp --dport $PORT -j DROP"
		)
	fi

	for spec in "${ip6_specs[@]}"; do
		# shellcheck disable=SC2086 # word-split the spec on purpose
		if ! ip6tables -C DOCKER-USER $spec 2>/dev/null; then
			echo "firewall-indexer: ip6tables rule missing after insert: $spec" >&2
			exit 1
		fi
	done
fi

echo "firewall-indexer: port $PORT (mainnet 3700, testnet 3701 post-DNAT) restricted to $NODE_IP + $DOCKER_NET"
