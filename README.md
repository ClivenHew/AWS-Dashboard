# Cantilever Field Ops dashboard

Web dashboard for the site robots and the Trimble S9 HP. Four pages:

1. **System overview** (`#/overview`): all devices at a glance, site map, latest resection, alerts, Stop all.
2. **Unitree AS2 quadruped** (`#/quadruped`): map, cameras, telemetry, E-stop, teleop, stance, docking.
3. **S9 HP total station** (`#/total-station`): follows the Linux S9HP `main.py` menu (100-310, 400 resection, 900 readings, 999 restart, 1000 close). The S9 can be connected through either robot's Jetson, over Bluetooth or RS232.
4. **ROSMASTER A1** (`#/rosmaster`): LiDAR, depth camera, ROS 2 telemetry topics, Ackermann drive on `/cmd_vel`, servos, buzzer.

No device drivers are connected yet, so every panel shows an empty or "not connected" state.
The end goal is to host this on AWS; `web/config.js` (`apiBase`) and `ALLOWED_ORIGINS` already let the page and the backend live on different hosts.

```
server/            FastAPI backend
  main.py          REST commands, /ws WebSocket, serves web/
  devices/base.py  QuadrupedDevice, TotalStationDevice, RosmasterDevice interfaces
web/               the UI (plain HTML/CSS/JS, no build step); config.js sets the backend URL
run.ps1, run.sh    start scripts (Windows / Linux)
```

## Run it on your PC (Windows)

Needs Python 3.10 or newer.

```powershell
cd C:\Users\clive\OneDrive\Desktop\Scripts\AWS-Dashboard
powershell -ExecutionPolicy Bypass -File .\run.ps1
```

Open http://127.0.0.1:8080.

Once the robot is connected, teleop uses W/A/S/D and Q/E (or the on-screen pad), and **Esc** anywhere triggers the E-stop.

## Run it on the Jetson

```bash
git clone https://github.com/ClivenHew/AWS-Dashboard.git && cd AWS-Dashboard
./run.sh                    # localhost only
HOST=0.0.0.0 ./run.sh       # reachable on the LAN / tailnet IP directly
```

## Reach it over Tailscale

1. Install Tailscale on the Jetson and log in:
   `curl -fsSL https://tailscale.com/install.sh | sh` then `sudo tailscale up`.
2. Install Tailscale on your workstation and log in with the same account.
3. In the Tailscale admin console (DNS page), turn on **MagicDNS** and **HTTPS Certificates**.
4. On the Jetson, keep the dashboard on localhost (`./run.sh`) and run:
   `sudo tailscale serve --bg 8080`
   This publishes `https://<jetson-name>.<your-tailnet>.ts.net` to your tailnet only, with a real TLS certificate.
   The WebSocket goes through it too. `tailscale serve status` shows it, `tailscale serve reset` removes it.
5. Open that URL from the workstation (or your phone with Tailscale on).

Do **not** use `tailscale funnel` for this: Funnel exposes it to the public internet.
Only devices in your tailnet can reach Serve, and the dashboard has no login of its own yet,
so tailnet access is the access control. Use Tailscale ACLs if others join the tailnet.

To start it on boot, run `run.sh` from a systemd service (to add later).

## Safety

The web E-stop is a software command sent over the network. It is **not** a replacement for the
robot's hardware E-stop or the handheld remote. Keep those within reach during field work.

## Hooking up real hardware (next)

Implement the three classes in `server/devices/base.py` and assign them to `quadruped`, `s9` and `rosmaster` in `server/main.py`.
The UI does not change.

## API

| Method | Path | Body |
|---|---|---|
| GET | `/api/state` | `{quadruped, s9, rosmaster}` (each `null` until connected) |
| POST | `/api/quadruped/{estop,reset_estop,teleop,go_home,stand,sit,dock,undock}` | `teleop`: `{"enabled": true}` |
| POST | `/api/s9/connect` | `{"host": "quadruped"\|"rosmaster", "link": "bluetooth"\|"rs232", "port": "/dev/rfcomm0"}` |
| POST | `/api/s9/{restart,close,tilt_on,tilt_off,target_dr,laser_on,laser_off,target_prism,search,stop,measure,change_face,print_readings}` | – |
| POST | `/api/s9/target_multitrack` | `{"target_id": 1}` |
| POST | `/api/s9/search_window` | `{"x": 20, "y": 10}` |
| POST | `/api/s9/set_ha`, `/api/s9/turn` | `{"deg": 0}`, `{"ha": 90, "va": 90}` |
| POST | `/api/s9/resection` | `{"date": "2026-12-07", "op": 1, "xp": 2, "p3": 3}` |
| POST | `/api/rosmaster/{stop,buzzer,servo}` | `{"on": true}`, `{"s1": 90, "s2": 50}` |
| POST | `/api/stop_all` | – |
| WS | `/ws` | server pushes state 5×/s; client sends `{"type":"velocity","target":"quadruped"\|"rosmaster","vx","vy","wz"}` |
