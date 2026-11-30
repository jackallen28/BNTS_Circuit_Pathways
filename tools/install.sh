#!/usr/bin/env bash
# Circuit Pathways: set up THIS Raspberry Pi as a student's own computer.
#
# Run it once, from the folder you unpacked the download into, on a Raspberry Pi 5 (or 4, 400, 3 or Zero 2 W)
# with 64-bit Raspberry Pi OS with the desktop:
#     sudo bash install.sh
#
# After that, Circuit Pathways opens by itself when the student logs in. It needs no school server, no class
# codes and no internet: everything a student does is saved on this Pi. (The internet is only needed while
# this installer runs, to fetch the Python and board tools.)
#
# Settings go after "sudo", for example:  sudo CP_TOOLS=no bash install.sh
#   CP_TOOLS=no       skip the board tools (a 1.5 GB download). PiPath and the simulators work, but "Upload to my
#                     board" in ArduinoPath doesn't. Add them later with:  sudo circuitpathways -setup -warm -tools /opt/circuitpathways
#   CP_AUTOSTART=no   don't open Circuit Pathways when the student logs in
#   CP_RUN=no         PiPath can control the pins, but can't run students' Python programs on this Pi
#   CP_NAME="Pi 7"    a label for this Pi (no student names)
# To remove it all:   sudo bash install.sh uninstall
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TOOLS="${CP_TOOLS:-yes}"
NAME="${CP_NAME:-$(hostname)}"
PORT=8080
ROOT="${CP_PREFIX:-}"   # only for testing: install into this folder instead of the real system
APP=/usr/local/lib/circuitpathways/circuitpathways

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nSorry: %s\n' "$*" >&2; exit 1; }

if [[ -z "$ROOT" && "$(id -u)" != 0 ]]; then die "run this with sudo:  sudo bash install.sh"; fi

if [[ "${1:-}" == uninstall ]]; then
  [[ -z "$ROOT" ]] || die "uninstall is only for a real install"
  say "Removing Circuit Pathways from this Pi"
  command -v pilink >/dev/null && pilink uninstall || true
  systemctl disable --now circuitpathways 2>/dev/null || true
  rm -f /etc/systemd/system/circuitpathways.service
  rm -rf /usr/local/lib/circuitpathways /etc/circuitpathways /opt/circuitpathways
  systemctl daemon-reload
  userdel circuitpathways 2>/dev/null || true
  echo "Removed. Students' saved work is in Chromium on this Pi (not removed). The Pi's course folder /var/lib/circuitpathways was kept:"
  echo "  delete it too with:  sudo rm -rf /var/lib/circuitpathways"
  exit 0
fi

MACHINE="${CP_MACHINE:-$(uname -m)}"
case "$MACHINE" in
  aarch64|arm64) BIN="$HERE/circuitpathways-linux-arm64" ;;
  x86_64|amd64) BIN="$HERE/circuitpathways-linux-amd64" ;;
  *) die "this Pi runs 32-bit Raspberry Pi OS. Circuit Pathways needs 64-bit Raspberry Pi OS (Pi 3, 4, 5 or Zero 2 W)." ;;
esac
[[ -f "$BIN" ]] || die "$(basename "$BIN") isn't next to this script. Unpack the whole download first."
NAME="$(printf '%s' "$NAME" | tr -cd 'A-Za-z0-9 -' | cut -c1-24)"
NAME="${NAME:-Raspberry Pi}"

say "Installing Circuit Pathways"
install -d "$ROOT/usr/local/lib/circuitpathways" "$ROOT/var/lib/circuitpathways"
rm -f "$ROOT/usr/local/bin/circuitpathways"   # (an older launcher, remade below by Pi Link's installer)
install -m 755 "$BIN" "$ROOT$APP"
if [[ -z "$ROOT" ]]; then
  id circuitpathways >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin circuitpathways
fi

# This Pi's own Pi Link key (made and kept on this Pi): it is how PiPath's page finds the app that runs on the pins.
KEY="$("$ROOT$APP" pi-key -data "$ROOT/var/lib/circuitpathways")" || die "couldn't make this Pi's key"
if [[ -z "$ROOT" ]]; then chown -R circuitpathways: /var/lib/circuitpathways; chmod 755 /var/lib/circuitpathways; fi

TOOLFLAG=""
if [[ "$TOOLS" == yes ]]; then
  say "Installing the board tools for uploading to Arduino and ESP boards (about 1.5 GB: this takes a while)"
  install -d "$ROOT/opt/circuitpathways"
  if "$ROOT$APP" -setup -warm -tools "$ROOT/opt/circuitpathways"; then
    TOOLFLAG="-tools /opt/circuitpathways"
    [[ -z "$ROOT" ]] && chown -R circuitpathways: /opt/circuitpathways
  else
    printf '\nNote: the board tools could not be installed (is this Pi on the internet?).\nEverything else works. Try again later with:  sudo circuitpathways -setup -warm -tools /opt/circuitpathways\n'
  fi
fi
if [[ -z "$TOOLFLAG" && -d "$ROOT/opt/circuitpathways/bin" ]]; then TOOLFLAG="-tools /opt/circuitpathways"; fi

UNIT="[Unit]
Description=Circuit Pathways on this Pi
After=network.target

[Service]
User=circuitpathways
ExecStart=$APP -addr 127.0.0.1:$PORT -data /var/lib/circuitpathways $TOOLFLAG
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths=/var/lib/circuitpathways
PrivateTmp=true

[Install]
WantedBy=multi-user.target"
install -d "$ROOT/etc/systemd/system"
printf '%s\n' "$UNIT" > "$ROOT/etc/systemd/system/circuitpathways.service"
if [[ -z "$ROOT" ]]; then
  say "Starting Circuit Pathways on this Pi (it starts by itself every time the Pi turns on)"
  systemctl daemon-reload
  systemctl enable --now circuitpathways
  systemctl restart circuitpathways
fi

say "Installing Pi Link (so PiPath runs students' programs on this Pi's own pins) and the desktop shortcut"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
"$ROOT$APP" pi-installer -server "http://localhost:$PORT" -key "$KEY" > "$TMP/pilink.sh"
CP_NAME="$NAME" CP_PREFIX="$ROOT" bash "$TMP/pilink.sh"

if [[ -z "$ROOT" ]]; then
  # Uploading to a board over USB (the browser's Web Serial) needs the student's login to be in the "dialout" group.
  for h in /home/*; do
    [[ -d "$h" ]] || continue
    u="$(stat -c %U "$h")"
    id "$u" >/dev/null 2>&1 && usermod -a -G dialout "$u" 2>/dev/null || true
  done
fi

printf '\n=====================================================\n'
printf '  This Pi is ready.\n\n'
printf '  Log out and in again (or restart the Pi) once, so\n'
printf '  uploading to a board over USB is allowed.\n'
printf '  Then Circuit Pathways opens by itself. If not: open\n'
printf '  "Circuit Pathways" from the desktop or the Pi menu.\n\n'
printf '  Everything a student does is saved on this Pi.\n'
printf '  Reset menu: on the start screen.\n'
printf '=====================================================\n'
