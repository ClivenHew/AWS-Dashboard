#!/usr/bin/env bash
# Run the dashboard on the Jetson (or any Linux box).
# HOST=0.0.0.0 makes it reachable from other machines, including over Tailscale.
set -euo pipefail
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q -r requirements.txt
exec .venv/bin/python -m uvicorn server.main:app --host "${HOST:-127.0.0.1}" --port "${PORT:-8080}"
