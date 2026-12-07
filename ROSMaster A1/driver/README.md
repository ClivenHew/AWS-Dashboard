# driver: the dashboard's ROSMASTER A1 driver

What this folder is: the Python code the dashboard server will use to talk to the ROSMASTER A1.
It connects to rosbridge on the Jetson (set up in `../jetson/`) over Tailscale, at
`100.104.187.39:9090`.

**Switched on (7 Dec 2026).** The live copy is `server/devices/rosmaster_driver.py`; this file is a
reference copy kept with the Jetson files. If you change the driver, change the live copy.

| File | What it does |
|---|---|
| `rosmaster_driver.py` | `RosmasterBridge` class: implements `RosmasterDevice` from `server/devices/base.py` |

## What it reads and sends

| Direction | Topic | Shown in the dashboard as |
|---|---|---|
| reads | `/voltage` | Battery voltage. Also used as the "driver running" check |
| reads | `/edition` | Firmware version |
| reads | `/vel_raw` | Measured speed |
| reads | `/imu/data_raw`, `/imu/mag` | IMU accel, gyro, magnetometer |
| reads | `/joint_states` | Joint count |
| reads | `/scan` | LiDAR plot (only if the LiDAR node is running; downsampled to 360 points) |
| sends | `/cmd_vel` | Drive pad / WASD (clamped to 1 m/s and 1 rad/s) |
| sends | `/Buzzer` | Buzzer button |
| sends | `/Servo` | Servo sliders (s1 0-180, s2 0-100) |

Safety: if the browser stops sending drive commands for 0.5 s (tab closed, network drop), the
driver publishes a stop on `/cmd_vel`. This does not replace the robot's remote or power switch.

## Test it from your laptop (read-only, nothing deployed)

Needs the laptop on Tailscale and the Jetson steps done. In PowerShell, from the
`AWS-Dashboard` folder:

```
PS> .\.venv\Scripts\python.exe -m pip install roslibpy
PS> .\.venv\Scripts\python.exe "ROSMaster A1\driver\rosmaster_driver.py"
```

It prints the robot's state once a second for 10 seconds (voltage, speed, topic rates). It only
reads; it sends nothing to the robot.

## How it is switched on

1. `server/devices/rosmaster_driver.py` holds the driver.
2. `requirements.txt` includes `roslibpy`.
3. `server/main.py` creates `RosmasterBridge` for `ROSMASTER_HOST` (default `100.104.187.39`,
   port `ROSMASTER_PORT`, default 9090). Set `ROSMASTER_HOST=off` to disable it.

When the robot or rosbridge is off, the dashboard shows "Not connected" and retries every 10 s.

Tested against a simulated rosbridge (telemetry, drive, auto-stop, buzzer, servo, reconnect).
First test against the real robot: 7 Dec 2026.
