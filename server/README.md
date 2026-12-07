# server: the dashboard back end

What this folder is: the Python program (FastAPI) that runs on the AWS Lightsail server.
It serves the web pages from `../web/`, checks the login, sends commands to the robots and
pushes live data to the browser 5 times a second.

| File | What it does |
|---|---|
| `main.py` | Web addresses (`/api/...`), the live-data WebSocket (`/ws`), and which device drivers are switched on |
| `auth.py` | Login: checks the password and issues 12-hour sign-in tokens |
| `set_password.py` | Run once on the server to create or change the login: `.venv/bin/python -m server.set_password` |
| `auth.json` | Created by `set_password.py`. Holds the scrambled password. Never on GitHub |
| `devices/` | One driver per robot or instrument (see `devices/README.md`) |

On the server it runs as the systemd service `field-ops`. After a change, check it with
`systemctl status field-ops` and `journalctl -u field-ops -n 50`.
