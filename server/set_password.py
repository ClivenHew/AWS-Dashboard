"""Set (or change) the dashboard login. Run on the server:

    .venv/bin/python -m server.set_password

Then restart the dashboard service. Existing sessions are logged out.
"""
import getpass

from .auth import AUTH_FILE, write_credentials

if __name__ == "__main__":
    user = input("Username: ").strip()
    pw = getpass.getpass("Password (min 10 characters): ")
    if len(pw) < 10:
        raise SystemExit("Too short. Nothing changed.")
    if pw != getpass.getpass("Repeat password: "):
        raise SystemExit("Passwords differ. Nothing changed.")
    write_credentials(user, pw)
    print(f"Saved to {AUTH_FILE}. Restart the dashboard: sudo systemctl restart field-ops")
