"""ROSMASTER A1 driver for the dashboard, talking to rosbridge on the Jetson over Tailscale.

Wired in by server/main.py (env ROSMASTER_HOST, default 100.104.187.39). Source copy: "ROSMaster A1/driver/".

Uses roslibpy (pure Python, no ROS install needed on the dashboard server).
"""
from __future__ import annotations

import collections
import threading
import time
from typing import Any

import roslibpy
from roslibpy.comm import RosBridgeClientFactory

try:  # when copied into server/devices/
    from .base import CommandError, RosmasterDevice
except ImportError:  # when run on its own for testing, from anywhere
    import pathlib
    import sys
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[2]))  # AWS-Dashboard folder
    from server.devices.base import CommandError, RosmasterDevice

# Limits from the Yahboom docs / dashboard UI
MAX_LINEAR = 1.0      # m/s
MAX_ANGULAR = 1.0     # rad/s
CMD_TIMEOUT = 0.5     # s: robot is stopped if no velocity arrives for this long
SCAN_POINTS = 360     # LiDAR ranges sent to the browser (downsampled)

SUBSCRIPTIONS = {
    # topic: (message type, throttle ms)
    "/voltage": ("std_msgs/Float32", 500),
    "/edition": ("std_msgs/Float32", 2000),
    "/vel_raw": ("geometry_msgs/Twist", 100),
    "/imu/data_raw": ("sensor_msgs/Imu", 100),
    "/imu/mag": ("sensor_msgs/MagneticField", 200),
    "/joint_states": ("sensor_msgs/JointState", 200),
    "/scan": ("sensor_msgs/LaserScan", 200),
}


RosBridgeClientFactory.set_max_delay(10)  # retry the robot at least every 10 s


def _clamp(v: float, lim: float) -> float:
    return max(-lim, min(lim, float(v)))


class RosmasterBridge(RosmasterDevice):
    def __init__(self, host: str = "100.104.187.39", port: int = 9090):
        self._lock = threading.Lock()
        self._data: dict[str, Any] = {}
        self._stamps: dict[str, collections.deque] = {t: collections.deque(maxlen=20) for t in SUBSCRIPTIONS}
        self._last_cmd = 0.0
        self._moving = False
        self.ros = roslibpy.Ros(host=host, port=port)
        # Topics are created once. roslibpy sends the subscribe/advertise as soon as the link is up
        # and re-sends it after every reconnect, so nothing has to be redone here.
        self._cmd_vel = roslibpy.Topic(self.ros, "/cmd_vel", "geometry_msgs/Twist")
        self._buzzer = roslibpy.Topic(self.ros, "/Buzzer", "std_msgs/Bool")
        self._servo = roslibpy.Topic(self.ros, "/Servo", "yahboomcar_msgs/ServoControl")
        for topic, (mtype, throttle) in SUBSCRIPTIONS.items():
            t = roslibpy.Topic(self.ros, topic, mtype, throttle_rate=throttle, queue_length=1)
            t.subscribe(lambda msg, topic=topic: self._on_msg(topic, msg))
        threading.Thread(target=self._connect, daemon=True).start()
        threading.Thread(target=self._watchdog, daemon=True).start()

    # ---------- connection ----------
    def _connect(self) -> None:
        try:
            self.ros.run(timeout=10)
        except Exception:
            pass  # robot offline: roslibpy keeps retrying in the background (max every 10 s)

    def _on_msg(self, topic: str, msg: dict) -> None:
        now = time.monotonic()
        with self._lock:
            self._stamps[topic].append(now)
            self._data[topic] = (now, msg)

    def _watchdog(self) -> None:
        # If the browser stops sending velocity (tab closed, network drop), stop the robot.
        while True:
            time.sleep(0.1)
            if self._moving and time.monotonic() - self._last_cmd > CMD_TIMEOUT:
                self._publish_twist(0.0, 0.0)
                self._moving = False

    # ---------- state ----------
    def _get(self, topic: str, max_age: float = 3.0):
        item = self._data.get(topic)
        if not item or time.monotonic() - item[0] > max_age:
            return None
        return item[1]

    def _hz(self, topic: str) -> float:
        s = self._stamps[topic]
        if len(s) < 2 or time.monotonic() - s[-1] > 3.0:
            return 0.0
        return (len(s) - 1) / (s[-1] - s[0]) if s[-1] > s[0] else 0.0

    def snapshot(self) -> dict[str, Any]:
        if not self.ros.is_connected:
            return {"online": False, "driver_node": False}
        with self._lock:
            volt = self._get("/voltage")
            ed = self._get("/edition", max_age=1e9)
            vel = self._get("/vel_raw")
            imu = self._get("/imu/data_raw")
            mag = self._get("/imu/mag")
            js = self._get("/joint_states")
            scan = self._get("/scan")
            hz = {t: round(self._hz(t), 1) for t in SUBSCRIPTIONS}
        out: dict[str, Any] = {
            "online": True,
            # /voltage only arrives while Ackman_driver_A1 is running, so use it as the driver check
            "driver_node": volt is not None,
            "voltage": volt["data"] if volt else None,
            "edition": ed["data"] if ed else None,
            "vel": {"x": vel["linear"]["x"], "wz": vel["angular"]["z"]} if vel else None,
            "imu": {"accel": imu["linear_acceleration"], "gyro": imu["angular_velocity"]} if imu else None,
            "mag": mag["magnetic_field"] if mag else None,
            "joints": [{"name": n, "position": p} for n, p in zip(js.get("name", []), js.get("position", []))] if js else None,
            "topic_hz": hz,
            "scan": None,
        }
        if scan:
            ranges = scan.get("ranges") or []
            step = max(1, len(ranges) // SCAN_POINTS)
            out["scan"] = {
                "hz": hz["/scan"],
                "angle_min": scan["angle_min"],
                "angle_increment": scan["angle_increment"] * step,
                # rosbridge sends inf/nan as null; keep them null
                "ranges": [r if isinstance(r, (int, float)) else None for r in ranges[::step]],
            }
        return out

    # ---------- commands ----------
    def _need(self) -> None:
        if not self.ros.is_connected:
            raise CommandError("ROSMASTER is not connected (rosbridge unreachable).")

    def _publish_twist(self, lx: float, az: float) -> None:
        if self.ros.is_connected:  # never queue a command while offline
            self._cmd_vel.publish(roslibpy.Message({
                "linear": {"x": lx, "y": 0.0, "z": 0.0},
                "angular": {"x": 0.0, "y": 0.0, "z": az},
            }))

    async def cmd_vel(self, linear_x: float, angular_z: float) -> None:
        self._need()
        lx, az = _clamp(linear_x, MAX_LINEAR), _clamp(angular_z, MAX_ANGULAR)
        self._publish_twist(lx, az)
        self._last_cmd = time.monotonic()
        self._moving = lx != 0.0 or az != 0.0

    async def stop(self) -> None:
        self._need()
        self._publish_twist(0.0, 0.0)
        self._moving = False

    async def buzzer(self, on: bool) -> None:
        self._need()
        self._buzzer.publish(roslibpy.Message({"data": bool(on)}))

    async def servo(self, s1: int, s2: int) -> None:
        self._need()
        s1, s2 = int(s1), int(s2)
        if not (0 <= s1 <= 180 and 0 <= s2 <= 100):
            raise CommandError("Servo range: s1 0-180, s2 0-100.")
        self._servo.publish(roslibpy.Message({"s1": s1, "s2": s2}))


if __name__ == "__main__":
    # Quick read-only test from any computer on Tailscale:
    #   pip install roslibpy
    #   python rosmaster_driver.py
    import json
    rm = RosmasterBridge()
    for _ in range(10):
        time.sleep(1)
        snap = rm.snapshot()
        if snap.get("scan"):
            snap["scan"]["ranges"] = f"{len(snap['scan']['ranges'])} values"
        print(json.dumps(snap, default=str)[:400])
