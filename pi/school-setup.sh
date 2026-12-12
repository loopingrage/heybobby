#!/usr/bin/env bash
set -eu
cd "$HOME/bobby"
if [[ ${1:-} == --install ]]; then
  desktop=$(xdg-user-dir DESKTOP || echo "$HOME/Desktop")
  mkdir -p "$desktop" "$HOME/.local/share/applications"
  chmod +x school-setup.sh
  cat > "$HOME/.local/share/applications/bobby-school.desktop" <<ENTRY
[Desktop Entry]
Type=Application
Name=School Calendar Setup
Comment=Select approved school calendars for automatic Homework updates
Exec="$HOME/bobby/school-setup.sh"
Terminal=true
Icon=x-office-calendar
Categories=Utility;
ENTRY
  install -m 755 "$HOME/.local/share/applications/bobby-school.desktop" "$desktop/School Calendar Setup.desktop"
  exit 0
fi
echo "For a parent • Only connect an account if the school permits desktop calendar access."
echo "Your school login stays with the desktop account manager. Enable Calendar only."
read -r -p "Enter 1 to set up or 2 to disconnect and remove school data. Enter cancels. " action
case "$action" in
  1) /usr/bin/python3 bobby_calendar.py --setup || echo "Setup incomplete." ;;
  2) /usr/bin/python3 bobby_calendar.py --disconnect ;;
  *) exit 0 ;;
esac
read -r -p "Press Enter to close." _
