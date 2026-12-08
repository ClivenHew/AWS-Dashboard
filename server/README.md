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

## One driver at a time (ROSMASTER)

Several people can have the dashboard open at once, but only one of them can drive the
ROSMASTER. `main.py` keeps a "driving lock":

- Clicking **Enable driving** asks the server for the lock (`rm_claim` on the WebSocket).
  If nobody holds it, you get it. If someone else does, the button shows
  "Driving: controlled by another user" and your drive pad is greyed out.
- Speed commands from anyone who does not hold the lock are ignored.
- The lock is freed when the driver turns driving off (`rm_release`), presses Stop or Esc,
  closes the tab, or sends nothing for 3 seconds. The robot is told to stop when the driver leaves.
- Everyone can still watch, press Stop, use the buzzer, servos and "move a distance".

On the server it runs as the systemd service `field-ops`. After a change, check it with
`systemctl status field-ops` and `journalctl -u field-ops -n 50`.
