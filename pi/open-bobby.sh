#!/usr/bin/env bash
# Reopen the display without interrupting a running assistant.
set -eu
cd "$HOME/bobby"
if [[ ${1:-} == --install ]]; then
  desktop=$(xdg-user-dir DESKTOP || echo "$HOME/Desktop")
  apps="$HOME/.local/share/applications"
  mkdir -p "$desktop" "$apps"
  chmod +x open-bobby.sh
  cat > "$apps/open-bobby.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=Open Bobby
Comment=Return to Bobby Dex in fullscreen
Exec="$HOME/bobby/open-bobby.sh"
Icon=audio-speakers
Terminal=false
Categories=Utility;
ENTRY
  install -m 755 "$apps/open-bobby.desktop" "$desktop/Open Bobby.desktop"
  exit 0
fi

export XDG_RUNTIME_DIR=${XDG_RUNTIME_DIR:-/run/user/$(id -u)}
export WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-wayland-0}
export DISPLAY=${DISPLAY:-:0}
exec 9>"$XDG_RUNTIME_DIR/open-bobby.lock"
flock -n 9 || exit 0
ready() { curl -fs --max-time 2 http://localhost:8080/api/state >/dev/null; }
if ! ready; then
  if ! pgrep -u "$USER" -f '^[^ ]*python[^ ]* (-u )?[^ ]*bobby_server[.]py( |$)' >/dev/null; then
    nohup "$PWD/venv/bin/python" -u "$PWD/bobby_server.py" 9>&- >>bobby.log 2>&1 </dev/null &
  fi
  for i in {1..30}; do ready && break; sleep 1; done
  ready || { notify-send Bobby "Could not start Bobby. Check ~/bobby/bobby.log"; exit 1; }
fi
pgrep -u "$USER" -f '^[^ ]*chrom.*--app=http://localhost:8080' >/dev/null && exit 0
chrome=$(command -v chromium-browser || command -v chromium)
nohup "$chrome" --kiosk --app=http://localhost:8080 \
  --no-first-run --noerrdialogs --disable-infobars --disable-session-crashed-bubble \
  --autoplay-policy=no-user-gesture-required 9>&- >>kiosk.log 2>&1 </dev/null &
sleep 1
