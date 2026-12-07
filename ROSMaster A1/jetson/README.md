# jetson: rosbridge on the ROSMASTER A1

> **Replaced (7 Dec 2026).** rosbridge is now started by the rosmaster_control program from the
> repository `Jetson-Orin-Nano-Control-of-ROSMaster-A1`. Follow that repository's README instead,
> and disable this service: `sudo systemctl disable --now rosbridge`. Kept here for reference.

What this folder is: the files and steps that make the ROSMASTER's ROS 2 topics reachable by the
dashboard. You do all of this by hand on the Jetson (keyboard and screen, or RustDesk).
Nothing here is copied to the Jetson automatically.

| File | Goes to | What it does |
|---|---|---|
| `start_rosbridge.sh` | `~/start_rosbridge.sh` on the Jetson | Loads ROS 2 and the Yahboom workspace, then starts rosbridge on port 9090 |
| `rosbridge.service` | `/etc/systemd/system/rosbridge.service` | Starts the script at every boot and restarts it if it stops |

This works the same way as the Ackman driver auto-start you already have (`start_ackman.sh` +
`ackman.service`).

Lines starting with `$` are commands: type them without the `$`. Open a terminal with Ctrl+Alt+T.

---

## Step 1: Check the robot is ready

```
$ systemctl status ackman          # should say: active (running). Press q to leave.
$ tailscale ip -4                  # should print 100.104.187.39
$ ros2 topic list                  # should include /voltage, /cmd_vel, /Buzzer, /Servo
```

If `ros2 topic list` shows nothing, the terminal's `ROS_DOMAIN_ID` does not match the driver (62).
Check with `echo $ROS_DOMAIN_ID`.

## Step 2: Install rosbridge

The Jetson needs internet (the 4G router) for this.

```
$ sudo apt update
$ sudo apt install -y ros-humble-rosbridge-suite
```

It asks for the Jetson's password once. If apt says it cannot find the package, run
`sudo apt update` again and check the 4G router is online.

## Step 3: Find your Yahboom workspace path

The start script needs the same workspace line your Ackman script uses:

```
$ grep source ~/start_ackman.sh
source /opt/ros/humble/setup.bash
source /home/jetson/yahboomcar_ros2_ws/yahboomcar_ws/install/setup.bash
```

Write down the second line. It is needed so rosbridge understands the Yahboom `/Servo` message.

## Step 4: Try rosbridge by hand

```
$ source /opt/ros/humble/setup.bash
$ source <your workspace setup.bash from step 3>
$ export ROS_DOMAIN_ID=62
$ ros2 launch rosbridge_server rosbridge_websocket_launch.xml address:=100.104.187.39 port:=9090
```

Look for a line like `Rosbridge WebSocket server started on port 9090`. Leave it running.

Now check it from a computer that has Tailscale on (your laptop). In PowerShell:

```
PS> Test-NetConnection 100.104.187.39 -Port 9090
TcpTestSucceeded : True
```

`True` means it works. Go back to the Jetson and press Ctrl+C to stop rosbridge.

`address:=100.104.187.39` makes rosbridge listen on the Tailscale address only, so devices on
the robot's 4G/Wi-Fi network cannot reach it. Only devices on your Tailscale account can.

## Step 5: Create the start script

```
$ nano ~/start_rosbridge.sh
```

Paste the contents of `start_rosbridge.sh` from this folder. Change the `WORKSPACE=` line to your
path from step 3 if it is different. Save with Ctrl+O, Enter, then exit with Ctrl+X.

Make it runnable and test it:

```
$ chmod +x ~/start_rosbridge.sh
$ ~/start_rosbridge.sh
```

You should see the same `started on port 9090` line as in step 4. Press Ctrl+C.

## Step 6: Create the boot service

```
$ sudo nano /etc/systemd/system/rosbridge.service
```

Paste the contents of `rosbridge.service` from this folder. If your Jetson user is not `jetson`,
change `User=` and the path in `ExecStart=`. Save (Ctrl+O, Enter) and exit (Ctrl+X).

## Step 7: Switch it on

```
$ sudo systemctl daemon-reload
$ sudo systemctl enable --now rosbridge
$ systemctl status rosbridge         # should say: active (running). Press q to leave.
```

Watch the live log if something looks wrong (Ctrl+C to leave):

```
$ journalctl -u rosbridge -f
```

## Step 8: Reboot test

```
$ sudo reboot
```

After it comes back (give it a minute for Tailscale to connect):

```
$ systemctl status rosbridge         # active (running)
$ ros2 node list                     # includes /rosbridge_websocket and /driver_node
```

And from the laptop again: `Test-NetConnection 100.104.187.39 -Port 9090` gives `True`.

When step 8 passes, tell Claude. The Jetson side is then done.

---

## Troubleshooting

| What you see | Why | Fix |
|---|---|---|
| `Cannot assign requested address` in the log | Tailscale was not connected yet at boot | Nothing: the service retries every 5 s. Check `tailscale status` |
| `TcpTestSucceeded : False` from the laptop | rosbridge not running, or laptop not on Tailscale | `systemctl status rosbridge`; check the laptop's Tailscale app shows Connected |
| `Package 'rosbridge_server' not found` | Step 2 did not finish | Redo step 2 |
| `/Servo` errors later in the dashboard | Workspace not sourced in the script | Fix the `WORKSPACE=` line, then `sudo systemctl restart rosbridge` |
| Status shows `failed` | Script error | `journalctl -u rosbridge -n 50` shows the reason |

## Stop or remove it

```
$ sudo systemctl stop rosbridge                 # stop until next boot
$ sudo systemctl disable --now rosbridge        # stop and don't start at boot
$ sudo rm /etc/systemd/system/rosbridge.service && sudo systemctl daemon-reload   # remove
```

## Safety

rosbridge has no password of its own. Anyone on your Tailscale account can read the topics and
drive the robot through it, so keep the Tailscale account to your own devices. Keep the robot's
remote and physical power switch within reach during tests.
