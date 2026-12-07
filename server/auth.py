"""Login for the dashboard.

The password is never stored in plain text: `python -m server.set_password` writes a
salted PBKDF2 hash and a random signing secret to `server/auth.json` (not in git).
If that file does not exist, login is switched off (handy for local development).

After login the browser holds a signed token (12 h). REST calls send it as
`Authorization: Bearer <token>`, the WebSocket as `?token=<token>`.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path

AUTH_FILE = Path(os.environ.get("DASHBOARD_AUTH_FILE", Path(__file__).with_name("auth.json")))
TOKEN_TTL = 12 * 3600
_ITER = 300_000


def _load() -> dict | None:
    try:
        return json.loads(AUTH_FILE.read_text())
    except FileNotFoundError:
        return None


def enabled() -> bool:
    return _load() is not None


def hash_password(password: str, salt: bytes) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), salt, _ITER).hex()


def write_credentials(username: str, password: str) -> None:
    salt = secrets.token_bytes(16)
    data = {
        "username": username,
        "salt": salt.hex(),
        "hash": hash_password(password, salt),
        "secret": secrets.token_hex(32),
    }
    AUTH_FILE.write_text(json.dumps(data))
    with __import__("contextlib").suppress(Exception):
        os.chmod(AUTH_FILE, 0o600)


def check_login(username: str, password: str) -> str | None:
    """Return a token if the credentials are right, else None."""
    cfg = _load()
    if cfg is None:
        return None
    ok_user = hmac.compare_digest(username, cfg["username"])
    ok_pass = hmac.compare_digest(hash_password(password, bytes.fromhex(cfg["salt"])), cfg["hash"])
    if not (ok_user and ok_pass):
        return None
    payload = base64.urlsafe_b64encode(json.dumps({"u": username, "exp": int(time.time()) + TOKEN_TTL}).encode()).decode()
    sig = hmac.new(cfg["secret"].encode(), payload.encode(), hashlib.sha256).hexdigest()
    return f"{payload}.{sig}"


def verify(token: str | None) -> bool:
    cfg = _load()
    if cfg is None:
        return True  # login switched off
    if not token or "." not in token:
        return False
    payload, sig = token.rsplit(".", 1)
    good = hmac.new(cfg["secret"].encode(), payload.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, good):
        return False
    try:
        data = json.loads(base64.urlsafe_b64decode(payload.encode()))
    except Exception:
        return False
    return data.get("exp", 0) > time.time()
