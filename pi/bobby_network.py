"""Device-only networking. The desktop user owns all NetworkManager changes."""
import hashlib
import json
import os
import pwd
from pathlib import Path
import subprocess
import sys
import threading
import time

AUTO = Path.home() / ".config/heybobby/auto-weather"
joining = threading.Lock()


def network():
    rows = subprocess.check_output(["nmcli", "-t", "-f", "TYPE,UUID", "con", "show", "--active"],
                                   timeout=3, text=True).splitlines()
    for kind in ("802-3-ethernet", "802-11-wireless"):
        for row in rows:
            if row.startswith(kind + ":"):
                return hashlib.sha256(row.encode()).hexdigest()[:24]
    return ""


def city_area():
    import requests
    from bobby_local import point
    response = requests.get("https://ipwho.is/?fields=success,latitude,longitude,city,region_code",
                            timeout=7, allow_redirects=False)
    response.raise_for_status()
    data = response.json()
    if data.get("success") is not True:
        raise ValueError("No estimate")
    lat, lon = point([data["latitude"], data["longitude"]])
    label = ", ".join(x for x in (data.get("city"), data.get("region_code")) if isinstance(x, str))
    return dict(latitude=round(lat, 1), longitude=round(lon, 1), label=label[:60])


def desktop(payload):
    # Use the active user's NetworkManager permissions even after an SSH deployment.
    # No secrets in argv, the journal, or the returned error.
    env = dict(os.environ, XDG_RUNTIME_DIR=f"/run/user/{os.getuid()}")
    env["DBUS_SESSION_BUS_ADDRESS"] = "unix:path=" + env["XDG_RUNTIME_DIR"] + "/bus"
    p = subprocess.run(["systemd-run", "--user", "--wait", "--quiet", "--pipe",
                        "/usr/bin/python3", str(Path(__file__).resolve())],
                       input=json.dumps(payload).encode(), capture_output=True,
                       timeout=42, check=True, env=env)
    return json.loads(p.stdout)


def handle(action, body):
    if action == "network":
        return dict(network=network(), automatic=AUTO.exists())
    if action == "automatic":
        if body["enabled"] is True:
            AUTO.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            AUTO.touch(mode=0o600)
        elif body["enabled"] is False:
            AUTO.unlink(missing_ok=True)
        return dict(automatic=AUTO.exists())
    if action == "city":
        current = network()
        if not current or current != body["network"] or not AUTO.exists():
            raise ValueError()
        area = city_area()
        if current != network() or not AUTO.exists():
            raise ValueError()
        return dict(area=area)
    if action == "scan":
        return desktop({})
    if action == "join":
        pw = body["password"]
        if not isinstance(pw, str) or not 8 <= len(pw.encode()) <= 63 or not pw.isprintable():
            raise ValueError()
        if not joining.acquire(False):
            raise ValueError()
        try:
            return desktop(dict(id=body["id"], password=pw))
        finally:
            joining.release()
    raise ValueError()


def desktop_main(payload):
    import dbus
    bus = dbus.SystemBus()
    nm = "org.freedesktop.NetworkManager"
    root = "/org/freedesktop/NetworkManager"

    def interface(path, kind):
        return dbus.Interface(bus.get_object(nm, path), kind)

    def props(path, kind):
        return interface(path, "org.freedesktop.DBus.Properties").GetAll(nm + kind)

    manager = interface(root, nm)
    dev = next(d for d in manager.GetDevices() if props(d, ".Device")["DeviceType"] == 2)
    wifi = interface(dev, nm + ".Device.Wireless")
    if not payload:
        try:
            wifi.RequestScan({})
            time.sleep(2)
        except dbus.DBusException:
            pass  # NetworkManager throttles repeated scans. Use its recent results.
    active = props(dev, ".Device.Wireless")["ActiveAccessPoint"]
    options = {}
    for path in wifi.GetAccessPoints():
        try:
            ap = props(path, ".AccessPoint")
            ssid = bytes(ap["Ssid"]).decode()
        except (dbus.DBusException, UnicodeDecodeError):
            continue
        if not ssid or not ssid.isprintable():
            continue
        flags = int(ap["RsnFlags"])
        security = "wpa-psk" if flags & 0x100 else "sae" if flags & 0x400 else ""
        key = hashlib.sha256(bytes(ap["Ssid"]) + security.encode()).hexdigest()[:24]
        item = dict(name=ssid, id=key, strength=int(ap["Strength"]), connected=active == path,
                    supported=bool(security))
        if key not in options or (item["connected"], item["strength"]) > options[key][:2]:
            options[key] = (item["connected"], item["strength"], item, path, security)
    if not payload:
        return dict(networks=[x[2] for x in sorted(options.values(), key=lambda x:x[:2], reverse=True)])
    connected, _, item, path, security = options[payload["id"]]
    if connected or not security:
        raise ValueError()
    name = item["name"]
    settings = dbus.Dictionary({
        "connection": {"id": name, "type": "802-11-wireless",
                       "permissions": dbus.Array(["user:" + pwd.getpwuid(os.getuid()).pw_name + ":"], signature="s")},
        "802-11-wireless": {"ssid": dbus.ByteArray(name.encode()), "mode": "infrastructure"},
        "802-11-wireless-security": {"key-mgmt": security, "psk": payload["password"]},
    }, signature="sa{sv}")
    # Persist only after NetworkManager reports an activated connection.
    profile, connection, _ = manager.AddAndActivateConnection2(settings, dev, path, {"persist": "memory"})
    saved = interface(profile, nm + ".Settings.Connection")
    try:
        for _ in range(60):
            state = props(connection, ".Connection.Active")["State"]
            if state == 2:
                saved.Save()
                return dict(ok=True)
            if state >= 3:
                break
            time.sleep(.5)
        raise ValueError()
    except Exception:
        saved.Delete()
        raise


if __name__ == "__main__":
    try:
        print(json.dumps(desktop_main(json.load(sys.stdin))))
    except Exception:
        sys.exit(1)
