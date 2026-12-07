# ROSMaster A1

Everything needed to connect the Yahboom ROSMASTER A1 to the web dashboard.
Status (7 Dec 2026): rosbridge set up on the Jetson by Cliven; the driver is wired into the
dashboard (`server/devices/rosmaster_driver.py`, enabled in `server/main.py`) and pushed with
Cliven's go-ahead.

## How the connection works

```
Dashboard server (AWS, field-ops-aws)  --Tailscale-->  ROSMASTER A1 Jetson (rosmastera1, 100.104.187.39)
   driver/rosmaster_driver.py               port 9090    rosbridge (jetson/) <-> ROS 2 topics
                                                          /driver_node (Ackman_driver_A1)
```

* **rosbridge** is a standard ROS 2 package. It runs on the Jetson and lets a program on another
  computer read and publish ROS 2 topics through a WebSocket (port 9090).
* The AWS server reaches it over Tailscale, so no port is opened on the 4G router or the internet.
* The driver on the dashboard side reads `/voltage`, `/edition`, `/vel_raw`, `/imu/data_raw`,
  `/imu/mag`, `/joint_states`, `/scan` and publishes `/cmd_vel`, `/Buzzer`, `/Servo`.

## Folders

| Folder | What it is | Where it runs |
|---|---|---|
| `jetson/` | Step-by-step guide, start script and boot service for rosbridge | On the ROSMASTER Jetson, set up by hand |
| `driver/` | Reference copy of the dashboard's ROSMASTER driver (Python) | The live copy is `server/devices/rosmaster_driver.py` |

## Order

1. Do every step in `jetson/README.md` on the Jetson.
2. The dashboard server connects to rosbridge by itself and retries every 10 s while the robot is off.
