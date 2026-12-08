"""Field dashboard backend: serves the web UI, a REST command API and a telemetry WebSocket.

Run (from the repo root):
    python -m uvicorn server.main:app --host 0.0.0.0 --port 8080
"""
from __future__ import annotations

import asyncio
import contextlib
import os
import time
import uuid
from collections import deque
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import auth
from .devices.base import CommandError, QuadrupedDevice, RosmasterDevice, TotalStationDevice

WEB_DIR = Path(__file__).resolve().parent.parent / "web"
PUSH_HZ = 5
# When the UI is hosted elsewhere (e.g. S3/CloudFront), list its origin here, comma-separated.
ALLOWED_ORIGINS = [o for o in os.environ.get("ALLOWED_ORIGINS", "").split(",") if o]

# ---------------------------------------------------------------- event log
events: deque[dict[str, Any]] = deque(maxlen=500)
_event_seq = 0


def log(level: str, source: str, message: str) -> None:
    global _event_seq
    _event_seq += 1
    events.append({"id": _event_seq, "t": time.time(), "level": level, "source": source, "msg": message})


# ---------------------------------------------------------------- devices
# Devices without a driver stay None and their panels show "not connected".
quadruped: QuadrupedDevice | None = None
s9: TotalStationDevice | None = None
rosmaster: RosmasterDevice | None = None

# ROSMASTER A1: the rosmaster_control program on its Jetson (repository
# Jetson-Orin-Nano-Control-of-ROSMaster-A1), reached through rosbridge over Tailscale.
# Only numbered high-level commands go to the robot; see server/devices/rosmaster_driver.py.
# Set ROSMASTER_HOST=off to disable, or to another address/name to point elsewhere.
ROSMASTER_HOST = os.environ.get("ROSMASTER_HOST", "100.104.187.39")
ROSMASTER_PORT = int(os.environ.get("ROSMASTER_PORT", "9090"))
if ROSMASTER_HOST.lower() != "off":
    from .devices.rosmaster_driver import RosmasterBridge

    rosmaster = RosmasterBridge(ROSMASTER_HOST, ROSMASTER_PORT, on_event=lambda level, source, msg: log(level, source, msg))


def _online(snap: dict[str, Any]) -> dict[str, Any] | None:
    # A driver that can't reach its device reports online=False; the UI shows that as "not connected".
    return snap if snap.get("online", True) else None


def state() -> dict[str, Any]:
    return {
        "t": time.time(),
        "quadruped": quadruped.snapshot() if quadruped else None,
        "s9": s9.snapshot() if s9 else None,
        "rosmaster": _online(rosmaster.snapshot()) if rosmaster else None,
    }


@contextlib.asynccontextmanager
async def lifespan(_: FastAPI):
    log("info", "system", "Dashboard backend started")
    if rosmaster is not None:
        log("info", "rosmaster", f"Connecting to rosbridge at {ROSMASTER_HOST}:{ROSMASTER_PORT} over Tailscale")
    yield


app = FastAPI(title="Cantilever Field Ops", lifespan=lifespan)


@app.middleware("http")
async def require_login(request: Request, call_next):
    """Every /api/ route except login needs a valid token (when login is configured)."""
    path = request.url.path
    if request.method != "OPTIONS" and path.startswith("/api/") and path not in ("/api/login", "/api/auth"):
        header = request.headers.get("authorization", "")
        token = header[7:] if header.lower().startswith("bearer ") else None
        if not auth.verify(token):
            return JSONResponse({"detail": "Login required."}, status_code=401)
    return await call_next(request)


# CORS goes on last so it wraps the login check (401 replies still carry CORS headers).
if ALLOWED_ORIGINS:
    app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_methods=["*"], allow_headers=["*"])


class Login(BaseModel):
    username: str
    password: str


@app.get("/api/auth")
async def auth_status():
    return {"login_required": auth.enabled()}


@app.post("/api/login")
async def login(body: Login):
    await asyncio.sleep(0.5)  # slow down guessing
    token = auth.check_login(body.username, body.password)
    if not token:
        log("warning", "system", "Failed login attempt")
        raise HTTPException(401, "Wrong username or password.")
    log("info", "system", f"{body.username} logged in")
    return {"token": token}



# ---------------------------------------------------------------- ROSMASTER driver lock
class DriveLock:
    """Only one dashboard connection may drive the ROSMASTER at a time.

    A browser asks for the lock when you click "Enable driving". Its speed notes are
    passed to the robot only while it holds the lock. The lock is freed when that
    person turns driving off, closes the tab, or sends nothing for TIMEOUT_S seconds.
    Everyone can still watch, use Stop, the buzzer, servos and "move a distance".
    """

    TIMEOUT_S = 3.0

    def __init__(self) -> None:
        self.owner: str | None = None
        self.last = 0.0

    def _expired(self) -> bool:
        return self.owner is not None and time.monotonic() - self.last > self.TIMEOUT_S

    def holder(self) -> str | None:
        if self._expired():
            log("info", "rosmaster", "Driving lock released (driver went quiet)")
            self.owner = None
        return self.owner

    def claim(self, conn: str) -> bool:
        if self.holder() in (None, conn):
            if self.owner != conn:
                log("info", "rosmaster", "Driving enabled by one dashboard user; others are view-only for driving")
            self.owner, self.last = conn, time.monotonic()
            return True
        return False

    def touch(self, conn: str) -> bool:
        if self.holder() == conn:
            self.last = time.monotonic()
            return True
        return False

    def release(self, conn: str) -> bool:
        if self.owner == conn:
            self.owner = None
            log("info", "rosmaster", "Driving lock released")
            return True
        return False


drive_lock = DriveLock()

# ---------------------------------------------------------------- REST
class Cmd(BaseModel):
    on: bool | None = None
    enabled: bool | None = None
    host: str | None = None
    link: str | None = None
    port: str | None = None
    target_id: int | None = None
    x: float | None = None
    y: float | None = None
    deg: float | None = None
    ha: float | None = None
    va: float | None = None
    date: str | None = None
    op: int | None = None
    xp: int | None = None
    p3: int | None = None
    s1: int | None = None
    s2: int | None = None
    distance: float | None = None
    speed: float | None = None


def _need(v, name):
    if v is None:
        raise CommandError(f"Missing '{name}'.")
    return v


def _q() -> QuadrupedDevice:
    if quadruped is None:
        raise CommandError("Unitree AS2 is not connected.")
    return quadruped


def _s9() -> TotalStationDevice:
    if s9 is None:
        raise CommandError("Total station is not connected.")
    return s9


def _rm() -> RosmasterDevice:
    if rosmaster is None:
        raise CommandError("ROSMASTER A1 is not connected.")
    return rosmaster


QUAD_ACTIONS = {
    "estop": lambda c: _q().estop(),
    "reset_estop": lambda c: _q().reset_estop(),
    "teleop": lambda c: _q().set_teleop(bool(_need(c.enabled, "enabled"))),
    "go_home": lambda c: _q().go_home(),
    "stand": lambda c: _q().stand(),
    "sit": lambda c: _q().sit(),
    "dock": lambda c: _q().dock(),
    "undock": lambda c: _q().undock(),
}

S9_ACTIONS = {  # menu numbers from the Linux S9HP main.py
    "connect": lambda c: _s9().connect(_need(c.host, "host"), _need(c.link, "link"), _need(c.port, "port")),
    "restart": lambda c: _s9().restart(),                                   # 999
    "close": lambda c: _s9().close(),                                       # 1000
    "tilt_on": lambda c: _s9().tilt_comp(True),                             # 100
    "tilt_off": lambda c: _s9().tilt_comp(False),                           # 110
    "target_dr": lambda c: _s9().target_direct_reflex(),                    # 120
    "laser_on": lambda c: _s9().laser(True),                                # 130
    "laser_off": lambda c: _s9().laser(False),                              # 140
    "search_window": lambda c: _s9().search_window(_need(c.x, "x"), _need(c.y, "y")),  # 150
    "target_prism": lambda c: _s9().target_prism_advanced(),                # 160
    "target_multitrack": lambda c: _s9().target_multitrack(_need(c.target_id, "target_id")),  # 170
    "search": lambda c: _s9().search(),                                     # 180
    "stop": lambda c: _s9().stop(),
    "measure": lambda c: _s9().measure(),                                   # 190
    "set_ha": lambda c: _s9().set_ha(_need(c.deg, "deg")),                  # 200
    "turn": lambda c: _s9().turn(_need(c.ha, "ha"), _need(c.va, "va")),     # 300
    "change_face": lambda c: _s9().change_face(),                           # 310
    "resection": lambda c: _s9().resection(c.date or "", _need(c.op, "op"), _need(c.xp, "xp"), _need(c.p3, "p3")),  # 400
    "print_readings": lambda c: _s9().print_readings(),                     # 900
}

RM_ACTIONS = {
    "stop": lambda c: _rm().stop(),
    "buzzer": lambda c: _rm().buzzer(bool(_need(c.on, "on"))),
    "servo": lambda c: _rm().servo(int(_need(c.s1, "s1")), int(_need(c.s2, "s2"))),
    "move": lambda c: _rm().move(float(_need(c.distance, "distance")), float(_need(c.speed, "speed"))),
}


async def _run(table: dict, source: str, action: str, cmd: Cmd):
    fn = table.get(action)
    if not fn:
        raise HTTPException(404, f"Unknown {source} command '{action}'")
    try:
        result = await fn(cmd)
    except CommandError as e:
        log("warning", source, f"{action} refused: {e}")
        raise HTTPException(409, str(e)) from None
    log("info", source, f"{action} ok")
    return {"ok": True, "result": result}


@app.post("/api/quadruped/{action}")
async def quadruped_cmd(action: str, cmd: Cmd | None = None):
    return await _run(QUAD_ACTIONS, "quadruped", action, cmd or Cmd())


@app.post("/api/s9/{action}")
async def s9_cmd(action: str, cmd: Cmd | None = None):
    return await _run(S9_ACTIONS, "s9", action, cmd or Cmd())


@app.post("/api/rosmaster/{action}")
async def rosmaster_cmd(action: str, cmd: Cmd | None = None):
    return await _run(RM_ACTIONS, "rosmaster", action, cmd or Cmd())


@app.get("/api/rosmaster/camera/{view}")
async def rosmaster_camera(view: str):
    """Latest JPEG from the robot's depth camera ("colour" or "depth"). 204 when there is none yet."""
    frame = rosmaster.camera(view) if rosmaster is not None and hasattr(rosmaster, "camera") else None
    if not frame:
        return Response(status_code=204)
    return Response(frame, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.post("/api/stop_all")
async def stop_all():
    """Stop every moving device that is connected. Never raises for a missing device."""
    done = []
    if quadruped is not None:
        with contextlib.suppress(CommandError):
            await quadruped.estop()
            done.append("quadruped")
    if rosmaster is not None:
        with contextlib.suppress(CommandError):
            await rosmaster.stop()
            done.append("rosmaster")
    if s9 is not None:
        with contextlib.suppress(CommandError):
            await s9.stop()
            done.append("s9")
    log("critical" if done else "warning", "system", f"Stop all: {', '.join(done) or 'no devices connected'}")
    return {"ok": True, "result": done}


@app.get("/api/state")
async def get_state():
    return state()


@app.get("/api/map")
async def get_map():
    return None  # no site map loaded yet


@app.get("/api/events")
async def get_events(since: int = 0):
    return [e for e in events if e["id"] > since]


# ---------------------------------------------------------------- WebSocket
@app.websocket("/ws")
async def ws(sock: WebSocket):
    if not auth.verify(sock.query_params.get("token")):
        # Accept first, then close with 4401: if we close before accepting, the browser only
        # sees a generic failure (403) and keeps retrying instead of showing the login box.
        await sock.accept()
        await sock.close(code=4401)
        return
    await sock.accept()
    last_event = 0
    conn = uuid.uuid4().hex  # identifies this browser tab for the driving lock

    async def push():
        nonlocal last_event
        while True:
            new = [e for e in events if e["id"] > last_event]
            if new:
                last_event = new[-1]["id"]
            holder = drive_lock.holder()
            await sock.send_json({"type": "state", "state": state(), "events": new,
                                  "rm_drive": {"mine": holder == conn, "locked": holder is not None and holder != conn}})
            await asyncio.sleep(1.0 / PUSH_HZ)

    async def recv():
        while True:
            msg = await sock.receive_json()
            kind = msg.get("type")
            if kind == "velocity":
                target = msg.get("target")
                with contextlib.suppress(CommandError, ValueError):
                    if target == "quadruped" and quadruped is not None:
                        await quadruped.velocity(float(msg.get("vx", 0)), float(msg.get("vy", 0)), float(msg.get("wz", 0)))
                    elif target == "rosmaster" and rosmaster is not None and drive_lock.touch(conn):
                        await rosmaster.cmd_vel(float(msg.get("vx", 0)), float(msg.get("wz", 0)))
            elif kind == "rm_claim":
                await sock.send_json({"type": "rm_claim", "ok": drive_lock.claim(conn)})
            elif kind == "rm_release":
                if drive_lock.release(conn) and rosmaster is not None:
                    with contextlib.suppress(CommandError):
                        await rosmaster.stop()
            elif kind == "ping":
                await sock.send_json({"type": "pong", "t": msg.get("t")})

    tasks = [asyncio.create_task(push()), asyncio.create_task(recv())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
    except WebSocketDisconnect:
        pass
    finally:
        for t in tasks:
            t.cancel()
        # Tab closed or connection lost while driving: free the lock and stop the robot
        if drive_lock.release(conn) and rosmaster is not None:
            with contextlib.suppress(Exception):
                await rosmaster.stop()


# ---------------------------------------------------------------- static UI
@app.get("/")
async def index():
    return FileResponse(WEB_DIR / "index.html")


app.mount("/", StaticFiles(directory=WEB_DIR), name="web")
