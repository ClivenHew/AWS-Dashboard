#!/usr/bin/env bash
# Clone the repo and start the service. Run after the deploy key is added on GitHub:
#   bash install-app.sh git@github.com:ClivenHew/AWS-Dashboard.git
set -euo pipefail
REPO="$1"
[ -d ~/field-ops/.git ] || git clone "$REPO" ~/field-ops
cd ~/field-ops
python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
sudo systemctl enable --now field-ops field-ops-update.timer
sleep 2
systemctl --no-pager status field-ops | head -5
curl -s http://127.0.0.1:8080/api/auth; echo
