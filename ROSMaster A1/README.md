# ROSMaster A1

Notes and reference files for connecting the Yahboom ROSMASTER A1 to this dashboard.

**The robot-side program now lives in its own repository:
`Jetson-Orin-Nano-Control-of-ROSMaster-A1`.** Set the Jetson up with the step-by-step guide in
that repository's README. The dashboard sends it numbered high-level commands (case 100 drive,
110 stop, 120 move, 200/210 buzzer, 300 servos, 400 camera) and gets back status, LiDAR and
camera images. It no longer reads the robot's ROS topics directly.

```
Dashboard server (AWS)  --Tailscale, port 9090-->  rosbridge on the Jetson  -->  rosmaster_control main.py
server/devices/rosmaster_driver.py                 /dashboard/command, /dashboard/status, /dashboard/scan, camera JPEGs
```

## Folders

| Folder | What it is | Status |
|---|---|---|
| `driver/` | Reference copy of the dashboard's ROSMASTER driver | Live copy is `server/devices/rosmaster_driver.py` |
| `jetson/` | First setup: rosbridge on its own (`rosbridge.service`) | **Replaced** by the new repository. Disable `rosbridge.service` on the Jetson (step 1 of the new guide) |
