#!/usr/bin/env bash
# Circuit Pathways: set up THIS Raspberry Pi for students.
#
# Two ways to get here:
#   * the download (circuitpathways-pi-VERSION.tar.gz): unpack it and run, on the Pi:   sudo bash install.sh
#   * the Debian package (circuitpathways_VERSION_arm64.deb): sudo apt-get install -y ./circuitpathways_*.deb
#     (the package's own install script runs this file for you, with CP_PACKAGED=yes: no questions, no apt inside)
#
# After that, Circuit Pathways opens by itself when anyone logs in to the Pi's desktop. It needs no school server,
# no class codes and no internet: everything a student does is saved on this Pi. (The internet is only needed while
# this installer fetches the board tools.)
#
# SETTINGS. Put them in /etc/default/circuitpathways (one  CP_NAME=value  per line; it is made for you the first
# time, and never overwritten), or in front of the command:   sudo CP_TOOLS=no bash install.sh
#   CP_TOOLS=no       skip the board tools (a big download). PiPath and the simulators work, but "Upload to my
#                     board" in ArduinoPath doesn't. Add them later:  sudo circuitpathways tools install
#   CP_FAMILIES=avr,esp32   which boards' tools to install: avr, esp8266, esp32 (default: all; ESP32 is about 1 GB)
#   CP_AUTOSTART=no   don't open Circuit Pathways when someone logs in
#   CP_RUN=no         PiPath can control the pins, but can't run students' Python programs on this Pi
#   CP_NAME="Pi 7"    a label for this Pi (no student names)
#   CP_SHARED=yes     many students (each with their own login) share this Pi: Reset never deletes course files
#   CP_EDITION=smartbin   the Smart Bin showcase: a full-screen guided tour of Circuit Pathways with a real smart bin
#                     (asks for no name; Arduino, ESP or Raspberry Pi; docs/smartbin.md). It is a desktop icon: it
#                     doesn't open by itself (CP_AUTOSTART=yes would make it)
#   CP_EDITION=pilight    the Light Monitor showcase: a full-screen guided tour for a Pi with a Grove Base Hat, a Grove light
#                     sensor (port A0) and a Grove OLED screen (an I2C port; docs/pilight.md). Also an icon, not
#                     opening by itself. It switches on the Pi's I2C bus (and the "i2c" group lets it use it).
#                     CP_OLED=ssd1306 if the screen is the 0.96 inch one (the default is the 1.12 inch sh1107).
#   CP_DIALOUT=no     don't add the Pi's existing users to the "dialout" group (USB boards). A classroom system that
#                     makes each student's account adds that group itself.
# To remove it all (the .deb does this for you when it is removed):   sudo bash install.sh uninstall
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${CP_PREFIX:-}"   # only for testing: install into this folder instead of the real system
PACKAGED="${CP_PACKAGED:-no}"
SETTINGS="${CP_SETTINGS:-$ROOT/etc/default/circuitpathways}"
PORT=8080

say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nSorry: %s\n' "$*" >&2; exit 1; }

# Settings from the file count unless the command line already gave one. (Read as plain NAME=value lines: the file
# is never run as a script.)
load_settings() {
  local line k v
  [[ -r "$SETTINGS" ]] || return 0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%%#*}"
    [[ "$line" =~ ^[[:space:]]*(CP_[A-Z_]+)=(.*)$ ]] || continue
    k="${BASH_REMATCH[1]}"; v="${BASH_REMATCH[2]}"
    v="${v#"${v%%[![:space:]]*}"}"; v="${v%"${v##*[![:space:]]}"}"
    v="${v#\"}"; v="${v%\"}"; v="${v#\'}"; v="${v%\'}"
    [[ -n "${!k+x}" ]] || export "$k=$v"
  done < "$SETTINGS"
}
load_settings

TOOLS="${CP_TOOLS:-yes}"
FAMILIES="${CP_FAMILIES:-all}"
EDITION="${CP_EDITION:-}"
[[ "$EDITION" == "" || "$EDITION" == smartbin || "$EDITION" == pilight ]] || die "CP_EDITION must be smartbin or pilight, or left out (it is '$EDITION')"
export CP_EDITION="$EDITION"
# The showcases are an icon on the desktop beside the Pi's other apps: they never open by themselves.
[[ -z "$EDITION" ]] || export CP_AUTOSTART="${CP_AUTOSTART:-no}"
NAME="${CP_NAME:-$(hostname)}"
if [[ "$PACKAGED" == yes ]]; then
  APP=/usr/lib/circuitpathways/circuitpathways
  SHARED="${CP_SHARED:-yes}"
  DIALOUT="${CP_DIALOUT:-no}"
  export CP_GROVE="${CP_GROVE:-no}"
else
  APP=/usr/local/lib/circuitpathways/circuitpathways
  SHARED="${CP_SHARED:-no}"
  DIALOUT="${CP_DIALOUT:-yes}"
fi
export CP_PACKAGED="$PACKAGED"

for pair in "CP_TOOLS=$TOOLS" "CP_AUTOSTART=${CP_AUTOSTART:-yes}" "CP_RUN=${CP_RUN:-yes}" "CP_SHARED=$SHARED" "CP_DIALOUT=$DIALOUT"; do
  case "${pair#*=}" in yes|no) ;; *) die "${pair%%=*} must be yes or no (it is '${pair#*=}')" ;; esac
done
[[ "$FAMILIES" =~ ^(all|(avr|esp8266|esp32)([,+ ](avr|esp8266|esp32))*)$ ]] || die "CP_FAMILIES must be all, or some of avr, esp8266, esp32 (for example avr,esp32)"

if [[ -z "$ROOT" && "$(id -u)" != 0 ]]; then die "run this with sudo:  sudo bash install.sh"; fi

# systemd isn't running while an image is being built (a chroot) or in a container: units are then only enabled
have_systemd() { [[ -z "$ROOT" && -d /run/systemd/system ]]; }
quiet_systemctl() { [[ -z "$ROOT" ]] && command -v systemctl >/dev/null && systemctl "$@" >/dev/null 2>&1 || true; }

if [[ "${1:-}" == uninstall ]]; then
  [[ -z "$ROOT" ]] || die "uninstall is only for a real install"
  say "Removing Circuit Pathways from this Pi"
  command -v pilink >/dev/null && pilink uninstall || true
  quiet_systemctl disable --now circuitpathways
  rm -f /etc/systemd/system/circuitpathways.service
  rm -rf /opt/circuitpathways /usr/local/lib/circuitpathways
  [[ "$PACKAGED" == yes ]] || rm -rf /etc/circuitpathways
  quiet_systemctl daemon-reload
  if [[ "$PACKAGED" != yes ]]; then userdel circuitpathways 2>/dev/null || true; fi
  echo "Removed. Students' saved work is in each student's Chromium on this Pi (not removed). The course folders in /var/lib/circuitpathways were kept:"
  echo "  delete them too with:  sudo rm -rf /var/lib/circuitpathways"
  exit 0
fi

if [[ "$PACKAGED" == yes ]]; then
  [[ -x "$ROOT$APP" ]] || die "$APP isn't there: is the circuitpathways package installed?"
  rm -rf "$ROOT/usr/local/lib/circuitpathways"   # an older download's copy: the package's one is used now
else
  MACHINE="${CP_MACHINE:-$(uname -m)}"
  case "$MACHINE" in
    aarch64|arm64) BIN="$HERE/circuitpathways-linux-arm64" ;;
    x86_64|amd64) BIN="$HERE/circuitpathways-linux-amd64" ;;
    *) die "this Pi runs 32-bit Raspberry Pi OS. Circuit Pathways needs 64-bit Raspberry Pi OS (Pi 3, 4, 5 or Zero 2 W)." ;;
  esac
  [[ -f "$BIN" ]] || die "$(basename "$BIN") isn't next to this script. Unpack the whole download first."
fi
NAME="$(printf '%s' "$NAME" | tr -cd 'A-Za-z0-9 -' | cut -c1-24)"
NAME="${NAME:-Raspberry Pi}"
export CP_NAME="$NAME"

say "Installing Circuit Pathways"
install -d "$ROOT/var/lib/circuitpathways" "$ROOT/etc/default"
if [[ "$PACKAGED" != yes ]]; then
  install -d "$ROOT/usr/local/lib/circuitpathways"
  install -m 755 "$BIN" "$ROOT$APP"
  [[ -f "$HERE/update.sh" ]] && install -m 755 "$HERE/update.sh" "$ROOT/usr/local/lib/circuitpathways/update.sh"
fi
rm -f "$ROOT/usr/local/bin/circuitpathways"   # (an older launcher, remade below by Pi Link's installer)
if [[ -z "$ROOT" ]]; then
  id circuitpathways >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin circuitpathways
fi

# The settings file: made once, from what applies now, and then left alone (so a classroom system's own survives).
if [[ ! -e "$ROOT/etc/default/circuitpathways" ]]; then
  cat > "$ROOT/etc/default/circuitpathways" <<SETTINGS_END
# Circuit Pathways settings for this Pi. One NAME=value per line. The installer reads this when it runs (on install and
# on every upgrade); CP_SHARED is also read by the service (then: sudo systemctl restart circuitpathways).
CP_TOOLS=$TOOLS
CP_FAMILIES=$FAMILIES
CP_AUTOSTART=${CP_AUTOSTART:-yes}
CP_RUN=${CP_RUN:-yes}
CP_NAME="$NAME"
CP_SHARED=$SHARED
CP_DIALOUT=$DIALOUT
CP_EDITION=$EDITION
SETTINGS_END
  chmod 644 "$ROOT/etc/default/circuitpathways"
fi

# Courses for every student (a classroom system or IT copies .json files here as root): see docs/courses.md.
install -d -m 755 "$ROOT/var/lib/circuitpathways/system-courses"

# This Pi's own Pi Link key (made and kept on this Pi): it is how PiPath's page finds the app that runs on the pins.
KEY="$("$ROOT$APP" pi-key -data "$ROOT/var/lib/circuitpathways")" || die "couldn't make this Pi's key"
if [[ -z "$ROOT" ]]; then
  # the program owns its data, but not the system courses (those are read-only to it: a student's program can't change them)
  find /var/lib/circuitpathways -path /var/lib/circuitpathways/system-courses -prune -o -exec chown circuitpathways: {} +
  chown root:root /var/lib/circuitpathways/system-courses
  chmod 755 /var/lib/circuitpathways
fi

TOOLFLAG=""
if [[ "$TOOLS" == yes ]]; then
  say "Installing the board tools for uploading to Arduino and ESP boards ($FAMILIES; the ESP32 ones are about 1 GB: this takes a while)"
  install -d "$ROOT/opt/circuitpathways"
  if "$ROOT$APP" -setup -warm -families "${FAMILIES//[+ ]/,}" -tools "$ROOT/opt/circuitpathways"; then
    TOOLFLAG="-tools /opt/circuitpathways"
    [[ -z "$ROOT" ]] && chown -R circuitpathways: /opt/circuitpathways
  else
    printf '\nNote: the board tools could not be installed (is this Pi on the internet?).\nEverything else works. Try again later with:  sudo circuitpathways tools install\n'
  fi
fi
if [[ -z "$TOOLFLAG" && -d "$ROOT/opt/circuitpathways/bin" ]]; then TOOLFLAG="-tools /opt/circuitpathways"; fi

UNIT="[Unit]
Description=Circuit Pathways on this Pi
After=network.target

[Service]
User=circuitpathways
EnvironmentFile=-/etc/default/circuitpathways
${EDITION:+Environment=CP_EDITION=$EDITION
SupplementaryGroups=$([[ "$EDITION" == pilight ]] && echo i2c || echo dialout)
}ExecStart=$APP -addr 127.0.0.1:$PORT -data /var/lib/circuitpathways $TOOLFLAG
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
  if have_systemd; then
    say "Starting Circuit Pathways on this Pi (it starts by itself every time the Pi turns on)"
    systemctl daemon-reload
    systemctl enable circuitpathways
    systemctl restart circuitpathways
  else
    quiet_systemctl enable circuitpathways   # no systemd running (an image being built): it starts at the first boot
  fi
fi

say "Installing Pi Link (so PiPath runs students' programs on this Pi's own pins) and the desktop shortcut"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
"$ROOT$APP" pi-installer -server "http://localhost:$PORT" -key "$KEY" > "$TMP/pilink.sh"
CP_PREFIX="$ROOT" bash "$TMP/pilink.sh"

if [[ -z "$ROOT" && "$DIALOUT" == yes ]]; then
  # Uploading to a board over USB (the browser's Web Serial) needs the student's login to be in the "dialout" group.
  for h in /home/*; do
    [[ -d "$h" ]] || continue
    u="$(stat -c %U "$h")"
    id "$u" >/dev/null 2>&1 && usermod -a -G dialout "$u" 2>/dev/null || true
  done
fi

# The Light Monitor showcase talks to its light sensor and screen over the Pi's I2C bus: switch it on, and let the program
# (which is not root) use it through the "i2c" group. The Pi may need a restart the first time.
if [[ -z "$ROOT" && "$EDITION" == pilight ]]; then
  say "Switching on the Pi's I2C bus, for the light sensor and the screen"
  getent group i2c >/dev/null || groupadd --system i2c
  if command -v raspi-config >/dev/null; then raspi-config nonint do_i2c 0 || printf '\nNote: raspi-config could not switch I2C on. Do it in Raspberry Pi Configuration > Interfaces > I2C.\n'; fi
  printf 'i2c-dev\n' > /etc/modules-load.d/circuitpathways-i2c.conf
  modprobe i2c-dev 2>/dev/null || true
  [[ -e /dev/i2c-1 ]] || printf '\nNote: /dev/i2c-1 is not there yet. Restart the Pi once, and check it with:  circuitpathways pilight status\n'
  # (a rule, in case this Pi has none: the bus is for the "i2c" group)
  [[ -e /etc/udev/rules.d/99-circuitpathways-i2c.rules ]] || printf 'SUBSYSTEM=="i2c-dev", GROUP="i2c", MODE="0660"\n' > /etc/udev/rules.d/99-circuitpathways-i2c.rules
  udevadm control --reload-rules 2>/dev/null || true
  udevadm trigger --subsystem-match=i2c-dev 2>/dev/null || true
fi

# The Smart Bin showcase: put its program on the bin's Arduino now, if the Arduino tools are here and it is plugged in.
if [[ -z "$ROOT" && "$EDITION" == smartbin ]]; then
  if [[ -f /opt/circuitpathways/installed.json ]] && ls /dev/ttyACM* /dev/ttyUSB* >/dev/null 2>&1; then
    say "Putting the showcase program on the bin's Arduino"
    "$APP" showcase flash -tools /opt/circuitpathways || printf '\nNote: the showcase program could not be put on the Arduino. Try again with:  sudo circuitpathways showcase flash\n'
  else
    printf '\nNote: plug the bin'"'"'s Arduino into the Pi, then put the showcase program on it with:  sudo circuitpathways showcase flash\n'
  fi
fi

printf '\n=====================================================\n'
printf '  This Pi is ready.\n\n'
if [[ "$DIALOUT" == yes ]]; then
  printf '  Log out and in again (or restart the Pi) once, so\n'
  printf '  uploading to a board over USB is allowed.\n'
  printf '  Then Circuit Pathways opens by itself. If not: open\n'
else
  printf '  Circuit Pathways opens when anyone logs in. If not: open\n'
fi
printf '  "Circuit Pathways" from the desktop or the Pi menu.\n\n'
printf '  Everything a student does is saved on this Pi.\n'
printf '  Reset menu: on the start screen.\n'
printf '  Is it healthy?   circuitpathways doctor\n'
printf '=====================================================\n'
