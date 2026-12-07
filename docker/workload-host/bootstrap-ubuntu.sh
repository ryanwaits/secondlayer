#!/usr/bin/env bash
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }
[ "$(uname -m)" = "x86_64" ] || { echo "unsupported arch: $(uname -m); tenant.compose.yml pins linux/amd64 + runsc" >&2; exit 1; }

: "${APP_SERVER_IP:?set APP_SERVER_IP (core server IPv4, no CIDR suffix) before running}"
: "${OPERATOR_IP:?set OPERATOR_IP (operator IPv4/CIDR) before running}"

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

export DEBIAN_FRONTEND=noninteractive

apt-get update
apt-get install -y apt-transport-https ca-certificates curl gnupg unattended-upgrades iptables-persistent ufw
dpkg-reconfigure -f noninteractive unattended-upgrades

# Docker CE + Compose plugin (official Docker apt repo).
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin

# gVisor runsc (registered runtime, not default).
curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
echo "deb [signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" > /etc/apt/sources.list.d/gvisor.list
apt-get update
apt-get install -y runsc

cat > /etc/docker/daemon.json <<'EOF'
{
  "runtimes": {
    "runsc": {
      "path": "/usr/bin/runsc"
    }
  }
}
EOF

systemctl restart docker

# UFW inbound firewall (replaces the Hetzner Cloud Firewall).
ufw default deny incoming
ufw default allow outgoing
ufw allow from "$OPERATOR_IP" to any port 22 proto tcp
ufw allow from "$APP_SERVER_IP" to any port 443 proto tcp
ufw --force enable

# Egress firewall + persistence across reboots.
install -m 0755 "$SCRIPT_DIR/docker-user-egress.sh" /opt/workload-host/docker-user-egress.sh
APP_SERVER_IP="$APP_SERVER_IP" /opt/workload-host/docker-user-egress.sh

cat > /etc/systemd/system/workload-egress-firewall.service <<EOF
[Unit]
Description=Apply workload-host DOCKER-USER and WORKLOAD-INPUT egress rules
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
Environment=APP_SERVER_IP=$APP_SERVER_IP
ExecStart=/opt/workload-host/docker-user-egress.sh
RemainAfterExit=yes

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable workload-egress-firewall.service

# Root-only tenant directory the provisioner expects.
mkdir -p /opt/secondlayer-workload/tenants
chmod 700 /opt/secondlayer-workload/tenants

echo "bootstrap complete; verify with:"
echo "  docker run --rm --runtime=runsc hello-world"
echo "  iptables -S DOCKER-USER"
echo "  iptables -S WORKLOAD-INPUT"
echo "  ufw status"
