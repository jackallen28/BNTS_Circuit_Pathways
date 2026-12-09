#!/usr/bin/env bash
# Install-Circuit-Pathways-Arduino.sh: one file that installs Circuit Pathways for Arduino (ArduinoPath, its
# simulator and the Arduino courses) on a Raspberry Pi (64-bit Raspberry Pi OS) or a Linux computer (64-bit Intel
# or AMD, or 64-bit Arm), for the person running it. It holds the program inside itself
# (built by tools/build-arduino-app.sh). Double-click it and choose "Execute in Terminal", or in a Terminal run:
#     bash ~/Downloads/Install-Circuit-Pathways-Arduino.sh
#     bash ~/Downloads/Install-Circuit-Pathways-Arduino.sh uninstall
# It installs into your own home folder; it only asks for your password to let you upload to boards (the dialout
# group) or to install Chromium, and asks you first. Settings for testing: CP_TOOLS=no (no Arduino tools),
# CP_START=no (don't open it at the end), CP_ASK=no (answer no to every question).
set -uo pipefail

SELF="$(readlink -f "$0")"
NAME="Circuit Pathways for Arduino"

pause() { if [[ -t 0 && "${CP_ASK:-}" != "no" ]]; then echo; read -r -p "Press Enter to close this window. " _ || true; fi; }
ask() { # ask "question" -> 0 for yes
  [[ "${CP_ASK:-}" == "no" || ! -t 0 ]] && return 1
  local a; read -r -p "$1 [Y/n] " a || return 1
  [[ -z "$a" || "$a" =~ ^[Yy] ]]
}

# Opened by double-click with no window? Open one and run again inside it.
if [[ ! -t 0 && -z "${CP_IN_TERMINAL:-}" && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  export CP_IN_TERMINAL=1
  for term in lxterminal x-terminal-emulator gnome-terminal konsole xfce4-terminal xterm; do
    command -v "$term" >/dev/null 2>&1 || continue
    case "$term" in
      gnome-terminal) exec gnome-terminal -- bash "$SELF" "$@" ;;
      *) exec "$term" -e bash "$SELF" "$@" ;;
    esac
  done
fi

if [[ $EUID -eq 0 ]]; then
  echo "Please run this as yourself, not with sudo: it installs into your own home folder." >&2
  pause; exit 1
fi

LIB="$HOME/.local/lib/circuitpathways-arduino"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}/circuitpathways-arduino"
APPS="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
ICONS="${XDG_DATA_HOME:-$HOME/.local/share}/icons/hicolor/scalable/apps"
BIN="$HOME/.local/bin"
DESKTOP="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
[[ "$DESKTOP" == "$HOME" ]] && DESKTOP="$HOME/Desktop"

echo "== $NAME =="
echo

if [[ "${1:-}" == "uninstall" ]]; then
  pkill -x circuitpathways -u "$(id -u)" 2>/dev/null # (only this person's copy; the program's name exactly)
  rm -rf "$LIB" "$BIN/circuitpathways-arduino" "$APPS/circuitpathways-arduino.desktop" \
         "$ICONS/circuitpathways-arduino.svg" "$DESKTOP/circuitpathways-arduino.desktop"
  echo "$NAME is removed."
  if [[ -d "$DATA" ]] && ask "Also delete its Arduino tools and log ($DATA)?"; then
    rm -rf "$DATA" "$HOME/snap/chromium/common/circuitpathways-arduino"
    echo "Deleted. (Students' work was kept in the app's own browser window, which is now gone too.)"
  else
    echo "Kept $DATA (the Arduino tools and the app's browser window, with students' work). Delete it to remove everything."
  fi
  pause; exit 0
fi

case "${CP_MACHINE:-$(uname -m)}" in
  aarch64|arm64) ARCH=arm64 ;;
  x86_64|amd64) ARCH=amd64 ;;
  *)
    echo "Sorry: $NAME needs a 64-bit computer: a Raspberry Pi 4 or 5 with 64-bit Raspberry Pi OS, or a 64-bit" >&2
    echo "Linux computer. This one says $(uname -m)." >&2
    pause; exit 1 ;;
esac

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
START="$(awk '/^__PAYLOAD_BELOW__$/ { print NR + 1; exit }' "$SELF")"
if ! tail -n +"$START" "$SELF" | tar xz -C "$WORK"; then
  echo "Sorry: this file looks damaged. Download it again." >&2
  pause; exit 1
fi

echo "1. Putting the program in your home folder..."
pkill -x circuitpathways -u "$(id -u)" 2>/dev/null && sleep 1 # an older copy that is open
mkdir -p "$LIB" "$BIN" "$APPS" "$ICONS" "$DATA"
install -m 755 "$WORK/circuitpathways-arduino/circuitpathways-linux-$ARCH" "$LIB/circuitpathways" || { pause; exit 1; }
install -m 644 "$WORK/circuitpathways-arduino/icon.svg" "$ICONS/circuitpathways-arduino.svg"
cat > "$BIN/circuitpathways-arduino" <<LAUNCH
#!/bin/sh
exec "$LIB/circuitpathways" arduino-app "\$@"
LAUNCH
chmod 755 "$BIN/circuitpathways-arduino"
"$LIB/circuitpathways" version || { echo "Sorry: the program won't run on this computer." >&2; pause; exit 1; }

echo "2. Adding it to the menu and the desktop..."
cat > "$APPS/circuitpathways-arduino.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=$NAME
Comment=Learn Arduino: projects, a simulator, and uploading to your board
Exec=$BIN/circuitpathways-arduino
Icon=$ICONS/circuitpathways-arduino.svg
Terminal=false
Categories=Education;Development;
StartupNotify=true
DESK
chmod 755 "$APPS/circuitpathways-arduino.desktop"
if [[ -d "$DESKTOP" ]]; then
  install -m 755 "$APPS/circuitpathways-arduino.desktop" "$DESKTOP/circuitpathways-arduino.desktop"
  gio set "$DESKTOP/circuitpathways-arduino.desktop" metadata::trusted true 2>/dev/null || true
fi
update-desktop-database "$APPS" 2>/dev/null || true

echo "3. Checking for a browser that can upload to boards (Chromium or Chrome)..."
browser=""
for b in chromium-browser chromium google-chrome google-chrome-stable microsoft-edge; do
  if command -v "$b" >/dev/null 2>&1; then browser="$(command -v "$b")"; break; fi
done
if [[ -z "$browser" ]]; then
  echo "   No Chromium or Chrome. The app still opens in your usual browser, and the simulator works,"
  echo "   but uploading to a real board needs Chromium or Chrome."
  if command -v apt-get >/dev/null 2>&1 && ask "   Install Chromium now (needs your password and the internet)?"; then
    sudo apt-get install -y chromium || sudo apt-get install -y chromium-browser || echo "   That didn't work: install Chromium or Chrome yourself later."
  fi
else
  echo "   Found $browser."
  if [[ "$(readlink -f "$browser")" == /snap/* || "$browser" == /snap/* ]] && command -v snap >/dev/null 2>&1; then
    if ! snap connections chromium 2>/dev/null | grep -q '^raw-usb .*:raw-usb'; then
      echo "   This Chromium is a snap: it needs permission to use USB boards."
      if ask "   Give Chromium that permission now (needs your password)?"; then
        sudo snap connect chromium:raw-usb || echo "   That didn't work. Later, run: sudo snap connect chromium:raw-usb"
      else
        echo "   Later, run: sudo snap connect chromium:raw-usb"
      fi
    fi
  fi
fi

echo "4. Checking you can use USB boards..."
relogin=""
if getent group dialout >/dev/null && ! id -nG | tr ' ' '\n' | grep -qx dialout; then
  echo "   To upload to a board, your account needs to be in the 'dialout' group."
  if ask "   Add it now (needs your password)?"; then
    if sudo usermod -aG dialout "$USER"; then relogin=yes; else echo "   That didn't work. Later, run: sudo usermod -aG dialout $USER"; fi
  else
    echo "   Later, run: sudo usermod -aG dialout $USER  (then log out and in again)"
  fi
else
  echo "   Yes."
fi

if [[ "${CP_TOOLS:-yes}" == "no" ]]; then
  echo "5. Skipping the Arduino tools (CP_TOOLS=no): uploading won't work until you run this again."
elif "$LIB/circuitpathways" tools status -tools "$DATA/tools" 2>/dev/null | grep -q '✓ avr'; then
  echo "5. The Arduino tools are there already."
else
  echo "5. Downloading the Arduino tools (for uploading to boards). This needs the internet, happens once,"
  echo "   and takes a few minutes..."
  if "$LIB/circuitpathways" -setup -warm -families avr -tools "$DATA/tools"; then
    echo "   Done."
  else
    echo "   The Arduino tools didn't download. Everything else works (the simulator, the projects);"
    echo "   to upload to boards, connect to the internet and run this file again."
  fi
fi

echo
echo "All done! Open \"$NAME\" from the desktop or the menu (Programming or Education)."
if [[ -n "$relogin" ]]; then
  echo "Log out and in again (or restart) once, so uploading to boards is allowed."
fi
if [[ "${CP_START:-yes}" != "no" && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  echo "Opening it now..."
  setsid "$BIN/circuitpathways-arduino" >/dev/null 2>&1 < /dev/null &
  sleep 2
fi
pause
exit 0
__PAYLOAD_BELOW__
