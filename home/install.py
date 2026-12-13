"""Installer run over parent SSH. Secrets arrive on stdin only."""
import json
import os
from pathlib import Path
import pwd
import subprocess
import sys
import tempfile

os.umask(0o077)
user = pwd.getpwnam(os.environ["SUDO_USER"])
if not user.pw_uid:
    raise ValueError("Expected Pi desktop user")
folder = Path("/etc/bobby-home")
units = Path("/etc/systemd/system")
service = units / "bobby-home@.service"
listener = units / "bobby-home.socket"
config = folder / "home.json"
script = folder / "controller.py"


def write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as f:
        f.write(data)
    os.replace(f.name, path)


def systemctl(*args):
    subprocess.run(["/usr/bin/systemctl", *args], check=True, timeout=15)


data = json.load(sys.stdin)
if data.get("remove"):
    if listener.exists():
        systemctl("disable", "--now", listener.name)
        systemctl("stop", "bobby-home@*.service")
    for path in (config, script, service, listener):
        path.unlink(missing_ok=True)
    systemctl("daemon-reload")
    sys.exit(0)

folder.mkdir(mode=0o700, exist_ok=True)
if folder.is_symlink() or folder.stat().st_uid!=0:
    raise ValueError("Invalid home directory")
folder.chmod(0o700)
write(script, data["script"])
write(config, json.dumps(data["config"]))
write(listener, f"""[Unit]
Description=Bobby local home controls
[Socket]
ListenStream=/run/bobby-home.sock
SocketUser={user.pw_uid}
SocketMode=0600
Accept=yes
MaxConnections=1
RemoveOnStop=yes
[Install]
WantedBy=sockets.target
""")
write(service, """[Unit]
Description=Bobby fixed home action
[Service]
DynamicUser=yes
LoadCredential=home.json:/etc/bobby-home/home.json
LoadCredential=controller.py:/etc/bobby-home/controller.py
ExecStart=/usr/bin/python3 -I %d/controller.py
StandardInput=socket
StandardOutput=socket
StandardError=null
RuntimeMaxSec=20
NoNewPrivileges=yes
ProtectSystem=strict
ProtectHome=yes
PrivateTmp=yes
PrivateDevices=yes
RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX
CapabilityBoundingSet=
""")
systemctl("daemon-reload")
systemctl("enable", "--now", listener.name)
