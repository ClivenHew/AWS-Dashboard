#!/usr/bin/env bash
# Pull the newest code from GitHub; reinstall deps and restart only when it changed.
set -euo pipefail
cd /home/ubuntu/field-ops
git fetch -q origin
BRANCH=$(git rev-parse --abbrev-ref HEAD)
[ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$BRANCH")" ] && exit 0
git reset -q --hard "origin/$BRANCH"
.venv/bin/pip install -q -r requirements.txt
sudo /bin/systemctl restart field-ops
echo "Updated to $(git rev-parse --short HEAD)"
