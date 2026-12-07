# server/devices: device drivers

What this folder is: the code that lets the dashboard talk to each piece of hardware.
`main.py` only calls the methods defined in `base.py`, so a driver can be added or swapped
without changing the web pages.

| File | Device | Status |
|---|---|---|
| `base.py` | Interfaces for all three devices (what each driver must provide) | - |
| `rosmaster_driver.py` | Yahboom ROSMASTER A1, through rosbridge on its Jetson over Tailscale | Switched on (7 Dec 2026) |
| (none yet) | Unitree AS2 quadruped | Waiting for the SDK details |
| (none yet) | Trimble S9 HP total station | To be written around the Linux S9HP scripts |

The ROSMASTER's Jetson-side setup and a reference copy of its driver are in `../../ROSMaster A1/`.
