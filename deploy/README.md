# deploy: setting up and updating the AWS server

What this folder is: the scripts that were run on the Lightsail server (Ubuntu 24.04) to install
the dashboard, plus the script that keeps it up to date. You do not run these on your PC.

| File | When it runs | What it does |
|---|---|---|
| `setup-server.sh` | Once, by hand, on a new server | Installs Python, Git, Caddy (HTTPS) and Tailscale; writes the Caddy and systemd files |
| `install-app.sh` | Once, by hand, after setup | Downloads the repo to `~/field-ops`, installs the Python packages, starts the services |
| `update.sh` | Every 2 minutes, by the `field-ops-update.timer` | If GitHub `main` has new commits: downloads them, installs packages, restarts the app |

The full step-by-step story is in `docs/AWS-Web-Server-Step-by-Step.pptx` (project files).
