#!/usr/bin/env bash
# One-time setup of the Lightsail server (Ubuntu 24.04). Run as the default 'ubuntu' user:
#   bash setup-server.sh <domain> <amplify-origin>
#   e.g. bash setup-server.sh 13-55-1-2.sslip.io https://main.d1abc.amplifyapp.com
# Installs Python, Caddy (automatic HTTPS) and Tailscale, creates a read-only GitHub deploy key,
# and installs the systemd units. Clone + start happens in install-app.sh once the key is added.
set -euo pipefail
DOMAIN="$1"; ORIGIN="$2"

sudo apt-get update -y
sudo apt-get install -y python3-venv python3-pip git caddy curl
curl -fsSL https://tailscale.com/install.sh | sh

# read-only deploy key for the private repo
mkdir -p ~/.ssh && chmod 700 ~/.ssh
[ -f ~/.ssh/field_ops_deploy ] || ssh-keygen -t ed25519 -N "" -C "field-ops-aws deploy" -f ~/.ssh/field_ops_deploy
cat > ~/.ssh/config <<CFG
Host github.com
  IdentityFile ~/.ssh/field_ops_deploy
  IdentitiesOnly yes
  StrictHostKeyChecking accept-new
CFG
chmod 600 ~/.ssh/config

# Caddy: HTTPS reverse proxy to the app (certificate from Let's Encrypt, renewed automatically)
sudo tee /etc/caddy/Caddyfile >/dev/null <<CADDY
$DOMAIN {
    reverse_proxy 127.0.0.1:8080
}
CADDY
sudo systemctl restart caddy

# app service
sudo tee /etc/systemd/system/field-ops.service >/dev/null <<UNIT
[Unit]
Description=Cantilever Field Ops dashboard backend
After=network-online.target tailscaled.service
[Service]
User=ubuntu
WorkingDirectory=/home/ubuntu/field-ops
Environment=ALLOWED_ORIGINS=$ORIGIN
ExecStart=/home/ubuntu/field-ops/.venv/bin/python -m uvicorn server.main:app --host 127.0.0.1 --port 8080
Restart=always
[Install]
WantedBy=multi-user.target
UNIT

# auto-update: pull from GitHub every 2 minutes, restart only if something changed
sudo tee /etc/systemd/system/field-ops-update.service >/dev/null <<UNIT
[Unit]
Description=Pull latest dashboard code from GitHub
[Service]
Type=oneshot
User=ubuntu
ExecStart=/bin/bash /home/ubuntu/field-ops/deploy/update.sh
UNIT
sudo tee /etc/systemd/system/field-ops-update.timer >/dev/null <<UNIT
[Unit]
Description=Check GitHub for dashboard updates
[Timer]
OnBootSec=1min
OnUnitActiveSec=2min
[Install]
WantedBy=timers.target
UNIT
echo "ubuntu ALL=(root) NOPASSWD: /bin/systemctl restart field-ops" | sudo tee /etc/sudoers.d/field-ops >/dev/null
sudo systemctl daemon-reload

echo
echo "=== Add this public key to GitHub (repo Settings > Deploy keys, read-only) ==="
cat ~/.ssh/field_ops_deploy.pub
