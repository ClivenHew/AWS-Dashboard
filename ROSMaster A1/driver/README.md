# driver: the dashboard's ROSMASTER A1 driver (reference copy)

What this folder is: a copy of `server/devices/rosmaster_driver.py`, the code the dashboard server
uses to talk to the ROSMASTER A1. The live copy is in `server/devices/`; change that one.

It talks only to the rosmaster_control program on the Jetson (repository
`Jetson-Orin-Nano-Control-of-ROSMaster-A1`), through rosbridge over Tailscale at
`100.104.187.39:9090`:

| Direction | Topic | What |
|---|---|---|
| sends | `/dashboard/command` | Numbered commands: 100 drive, 110 stop, 120 move, 200/210 buzzer, 300 servos, 400 camera view; plus a heartbeat 4 times a second |
| receives | `/dashboard/status` | Voltage, speed, IMU, magnetometer, joints, mode, link, sensor rates |
| receives | `/dashboard/result` | Outcome of each command, shown in the dashboard's alerts |
| receives | `/dashboard/scan` | LiDAR ranges for the LiDAR plot |
| receives | `/dashboard/camera/colour/compressed`, `/dashboard/camera/depth/compressed` | JPEG frames, only while someone has the ROSMASTER page open |

The robot checks every command and runs the safety stop itself.
