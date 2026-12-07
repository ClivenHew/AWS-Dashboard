"""ROSMASTER A1 driver for the dashboard: high-level commands only.

The robot runs the rosmaster_control program (repository Jetson-Orin-Nano-Control-of-ROSMaster-A1).
This driver reaches it through rosbridge on the Jetson, over Tailscale, and uses only:

  sends     /dashboard/command   {"case": "100", ...} numbered commands, plus a heartbeat 4 times a second
  receives  /dashboard/status    robot state (5 Hz)
            /dashboard/result    outcome of each command (shown in the dashboard's alerts)
            /dashboard/scan      LiDAR ranges
            /dashboard/camera/colour/compressed, /dashboard/camera/depth/compressed  JPEG frames

The robot checks every command and runs the safety stop itself.
"""
from __future__ import annotations

import base64
import itertools
import json
import threading
import time
from typing import Any, Callable

import roslibpy
from roslibpy.comm import RosBridgeClientFactory

try:  # when in server/devices/
    from .base import CommandError, RosmasterDevice
except ImportError:  # when run on its own for testing, from anywhere
    import pathlib
    import sys
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))
    from server.devices.base import CommandError, RosmasterDevice

RosBridgeClientFactory.set_max_delay(10)  # retry the robot at least every 10 s

HEARTBEAT_S = 0.25        # robot stops if it hears nothing for 1.5 s
STATUS_MAX_AGE = 2.0      # robot shown offline if status is older than this
CAMERA_RENEW_S = 2.0      # repeat case 400 this often while someone watches
CAMERA_IDLE_S = 3.0       # stop asking for frames when nobody fetched one for this long


class RosmasterBridge(RosmasterDevice):
    def __init__(self, host: str = "100.104.187.39", port: int = 9090,
                 on_event: Callable[[str, str, str], None] | None = None):
        self._on_event = on_event or (lambda level, source, msg: None)
        self._lock = threading.Lock()
        self._status: dict[str, Any] | None = None
        self._status_t = 0.0
        self._scan: dict[str, Any] | None = None
        self._scan_t = 0.0
        self._scan_times: list[float] = []
        self._frames: dict[str, tuple[float, bytes]] = {}
        self._camera_view = "off"
        self._camera_wanted_t = 0.0
        self._camera_sent_t = 0.0
        self._ids = itertools.count(1)
        self._was_connected = False

        self.ros = roslibpy.Ros(host=host, port=port)
        self._command = roslibpy.Topic(self.ros, "/dashboard/command", "std_msgs/String")
        roslibpy.Topic(self.ros, "/dashboard/status", "std_msgs/String", queue_length=1).subscribe(self._on_status)
        roslibpy.Topic(self.ros, "/dashboard/result", "std_msgs/String", queue_length=10).subscribe(self._on_result)
        roslibpy.Topic(self.ros, "/dashboard/scan", "std_msgs/String", queue_length=1).subscribe(self._on_scan)
        for view in ("colour", "depth"):
            roslibpy.Topic(self.ros, f"/dashboard/camera/{view}/compressed", "sensor_msgs/CompressedImage",
                           queue_length=1).subscribe(lambda m, view=view: self._on_frame(view, m))

        threading.Thread(target=self._connect, daemon=True).start()
        threading.Thread(target=self._heartbeat, daemon=True).start()

    # ---------- link
    def _connect(self) -> None:
        try:
            self.ros.run(timeout=10)
        except Exception:
            pass  # robot offline: roslibpy keeps retrying in the background

    def _send(self, case: str, **values: Any) -> int:
        if not self.ros.is_connected:
            raise CommandError("ROSMASTER is not connected (robot program unreachable).")
        cid = next(self._ids)
        self._command.publish(roslibpy.Message({"data": json.dumps({"case": case, "id": cid, **values})}))
        return cid

    def _heartbeat(self) -> None:
        while True:
            time.sleep(HEARTBEAT_S)
            connected = self.ros.is_connected
            if connected != self._was_connected:
                self._was_connected = connected
                self._on_event("info" if connected else "warning", "rosmaster",
                               "Connected to the robot program" if connected else "Lost connection to the robot program")
            if not connected:
                continue
            try:
                self._command.publish(roslibpy.Message({"data": '{"case": "hb"}'}))
                now = time.monotonic()
                watching = now - self._camera_wanted_t < CAMERA_IDLE_S
                if watching and now - self._camera_sent_t > CAMERA_RENEW_S:
                    self._send("400", view=self._camera_view)
                    self._camera_sent_t = now
                elif not watching and self._camera_view != "off":
                    self._camera_view = "off"
                    self._send("400", view="off")
            except Exception:
                pass

    # ---------- incoming
    def _on_status(self, msg: dict) -> None:
        try:
            data = json.loads(msg["data"])
        except (ValueError, KeyError):
            return
        with self._lock:
            self._status, self._status_t = data, time.monotonic()

    def _on_result(self, msg: dict) -> None:
        try:
            r = json.loads(msg["data"])
        except (ValueError, KeyError):
            return
        self._on_event("info" if r.get("ok") else "warning", "rosmaster", f"[{r.get('case')}] {r.get('message')}")

    def _on_scan(self, msg: dict) -> None:
        try:
            data = json.loads(msg["data"])
        except (ValueError, KeyError):
            return
        now = time.monotonic()
        with self._lock:
            self._scan, self._scan_t = data, now
            self._scan_times = [t for t in self._scan_times if now - t < 3.0] + [now]

    def _on_frame(self, view: str, msg: dict) -> None:
        try:
            jpeg = base64.b64decode(msg["data"])
        except (KeyError, ValueError, TypeError):
            return
        with self._lock:
            self._frames[view] = (time.monotonic(), jpeg)

    # ---------- state for the UI
    def snapshot(self) -> dict[str, Any]:
        now = time.monotonic()
        with self._lock:
            st = self._status if now - self._status_t < STATUS_MAX_AGE else None
            scan = self._scan if now - self._scan_t < 3.0 else None
            times = list(self._scan_times)
        if not self.ros.is_connected or st is None:
            return {"online": False, "driver_node": False}
        hz = (len(times) - 1) / (times[-1] - times[0]) if len(times) > 1 and times[-1] > times[0] else 0.0
        return {
            "online": True,
            "driver_node": bool(st.get("driverRunning")),
            "voltage": st.get("voltage"),
            "edition": st.get("edition"),
            "vel": st.get("vel"),
            "imu": st.get("imu"),
            "mag": st.get("mag"),
            "joints": st.get("joints"),
            "mode": st.get("mode"),
            "state": st.get("state"),
            "link_ok": st.get("linkOk"),
            "sensors": st.get("sensors"),
            "limits": st.get("limits"),
            "move_progress": st.get("moveProgress"),
            "camera_view": st.get("cameraView"),
            "scan": {**scan, "hz": round(hz, 1)} if scan else None,
        }

    def camera(self, view: str) -> bytes | None:
        """Latest JPEG for the view, and keep asking the robot to stream it."""
        if view not in ("colour", "depth"):
            return None
        self._camera_wanted_t = time.monotonic()
        if view != self._camera_view and self.ros.is_connected:
            self._camera_view = view
            self._camera_sent_t = time.monotonic()
            try:
                self._send("400", view=view)
            except CommandError:
                pass
        with self._lock:
            frame = self._frames.get(view)
        if not frame or time.monotonic() - frame[0] > 3.0:
            return None
        return frame[1]

    # ---------- commands (numbers match main.py on the robot)
    async def cmd_vel(self, linear_x: float, angular_z: float) -> None:
        self._send("100", linear=float(linear_x), angular=float(angular_z))

    async def stop(self) -> None:
        self._send("110")

    async def move(self, distance: float, speed: float) -> None:
        self._send("120", distance=float(distance), speed=float(speed))

    async def buzzer(self, on: bool) -> None:
        self._send("200" if on else "210")

    async def servo(self, s1: int, s2: int) -> None:
        s1, s2 = int(s1), int(s2)
        if not (0 <= s1 <= 180 and 0 <= s2 <= 100):
            raise CommandError("Servo range: s1 0-180, s2 0-100.")
        self._send("300", s1=s1, s2=s2)


if __name__ == "__main__":
    # Read-only check from any computer on Tailscale: pip install roslibpy, then run this file.
    rm = RosmasterBridge(on_event=lambda lvl, src, msg: print(lvl, msg))
    for _ in range(10):
        time.sleep(1)
        snap = rm.snapshot()
        if snap.get("scan"):
            snap["scan"]["ranges"] = f"{len(snap['scan']['ranges'])} values"
        print(json.dumps(snap, default=str)[:400])
