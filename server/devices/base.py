"""Device interfaces the dashboard talks to.

The web layer only calls these methods. Hooking up real hardware means writing
one class per device that implements them; server/main.py and the UI stay the same.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any


class CommandError(Exception):
    """Raised when a device refuses or fails a command. The message is shown in the UI."""


class QuadrupedDevice(ABC):
    """Unitree AS2 quadruped with its Jetson Orin NX dock."""

    @abstractmethod
    def snapshot(self) -> dict[str, Any]:
        """mode, stance, docked, estop, online, battery, charging, temperature, speed,
        uptime, heartbeat_ms, pose{x,y,yaw}, localized, jetson{cpu,gpu,mem,temp}."""

    @abstractmethod
    async def estop(self) -> None: ...
    @abstractmethod
    async def reset_estop(self) -> None: ...
    @abstractmethod
    async def set_teleop(self, enabled: bool) -> None: ...
    @abstractmethod
    async def velocity(self, vx: float, vy: float, wz: float) -> None: ...
    @abstractmethod
    async def go_home(self) -> None: ...
    @abstractmethod
    async def stand(self) -> None: ...
    @abstractmethod
    async def sit(self) -> None: ...
    @abstractmethod
    async def dock(self) -> None: ...
    @abstractmethod
    async def undock(self) -> None: ...


class TotalStationDevice(ABC):
    """Trimble S9 HP. Mirrors the menu of the Linux S9HP main.py.

    It is reached over Bluetooth or RS232 from the Jetson of either the quadruped
    or the ROSMASTER (host = "quadruped" | "rosmaster").
    """

    @abstractmethod
    def snapshot(self) -> dict[str, Any]:
        """state, host, link, port, init{serial,handshake,auth,challenge,init,stream},
        stream_t, ha, va, sd, ha_adj, sighting, trunnion, face, motion, search,
        prism_locked, tilt_comp, target, target_id, search_window{x,y},
        corrections{optical_coll_ha, optical_coll_va, tracker_coll_ha, tracker_coll_va,
        trunnion_axis, carrier_wavelength, refractive_index, pressure},
        measurements[...], resection, resection_settings."""

    @abstractmethod
    async def connect(self, host: str, link: str, port: str) -> None: ...
    @abstractmethod
    async def restart(self) -> None: ...            # 999
    @abstractmethod
    async def close(self) -> None: ...              # 1000
    @abstractmethod
    async def tilt_comp(self, on: bool) -> None: ...                 # 100 / 110
    @abstractmethod
    async def target_direct_reflex(self) -> None: ...                # 120
    @abstractmethod
    async def laser(self, on: bool) -> None: ...                     # 130 / 140
    @abstractmethod
    async def search_window(self, x: float, y: float) -> None: ...   # 150
    @abstractmethod
    async def target_prism_advanced(self) -> None: ...               # 160
    @abstractmethod
    async def target_multitrack(self, target_id: int) -> None: ...   # 170
    @abstractmethod
    async def search(self) -> None: ...                              # 180
    @abstractmethod
    async def stop(self) -> None: ...
    @abstractmethod
    async def measure(self) -> dict[str, Any]: ...                   # 190
    @abstractmethod
    async def set_ha(self, deg: float) -> None: ...                  # 200
    @abstractmethod
    async def turn(self, ha: float, va: float) -> None: ...          # 300
    @abstractmethod
    async def change_face(self) -> None: ...                         # 310
    @abstractmethod
    async def resection(self, date: str, op: int, xp: int, p3: int) -> dict[str, Any]: ...  # 400
    @abstractmethod
    async def print_readings(self) -> None: ...                      # 900


class RosmasterDevice(ABC):
    """Yahboom ROSMASTER A1. Talks to the rosmaster_control program on its Jetson with
    numbered high-level commands (100 drive, 110 stop, 120 move, 200/210 buzzer, 300 servos, 400 camera)."""

    @abstractmethod
    def snapshot(self) -> dict[str, Any]:
        """online, driver_node, voltage, edition, vel{x,wz}, imu{accel{x,y,z},gyro{x,y,z}},
        mag{x,y,z}, joints[...], mode, link_ok, sensors{}, scan{hz, angle_min, angle_increment, ranges[]}."""

    def camera(self, view: str) -> bytes | None:
        """Latest JPEG for "colour" or "depth", or None."""
        return None

    async def move(self, distance: float, speed: float) -> None:
        raise CommandError("Move is not supported by this driver.")

    @abstractmethod
    async def cmd_vel(self, linear_x: float, angular_z: float) -> None: ...
    @abstractmethod
    async def stop(self) -> None: ...
    @abstractmethod
    async def buzzer(self, on: bool) -> None: ...
    @abstractmethod
    async def servo(self, s1: int, s2: int) -> None: ...
