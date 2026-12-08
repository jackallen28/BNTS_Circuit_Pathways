#!/usr/bin/env bash
# Install-Light-Monitor.sh: one file that installs the Circuit Pathways Light Monitor showcase on a Raspberry Pi.
# It holds the program and the installer inside itself (built by tools/build-light-monitor-app.sh).
# Double-click it in the file manager and choose "Execute in Terminal Emulator", or in a Terminal run:
#     bash ~/Downloads/Install-Light-Monitor.sh
set -uo pipefail

SELF="$(readlink -f "$0")"

pause() { if [[ -t 0 ]]; then echo; read -r -p "Press Enter to close this window. " _ || true; fi; }

# Opened by double-click with no window? Open one and run again inside it.
if [[ ! -t 0 && -z "${CP_IN_TERMINAL:-}" ]]; then
  for term in lxterminal x-terminal-emulator xterm; do
    if command -v "$term" >/dev/null 2>&1; then
      export CP_IN_TERMINAL=1
      exec "$term" -e bash "$SELF" "$@"
    fi
  done
fi

echo "== Circuit Pathways: Light Monitor showcase =="
echo

if [[ "$(uname -s)" != "Linux" || "$(uname -m)" != "aarch64" ]] && [[ -z "${CP_MACHINE:-}" ]]; then
  echo "Sorry: this is for a Raspberry Pi running 64-bit Raspberry Pi OS (this computer says $(uname -m))." >&2
  pause; exit 1
fi

if [[ $EUID -ne 0 ]]; then
  echo "This needs the Pi's administrator password once."
  exec sudo -E bash "$SELF" "$@"
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
START="$(awk '/^__PAYLOAD_BELOW__$/ { print NR + 1; exit }' "$SELF")"
if ! tail -n +"$START" "$SELF" | tar xz -C "$WORK"; then
  echo "Sorry: this file looks damaged. Copy it to the Pi again." >&2
  pause; exit 1
fi

cd "$WORK/circuitpathways-pi" || { pause; exit 1; }
bash install-light-monitor.sh "$@"
code=$?
echo
if [[ $code -eq 0 ]]; then
  echo "All done. Restart the Pi once (Menu > Shutdown > Reboot) so the screen and sensor connection switch on."
else
  echo "The install did not finish (code $code). Read the message above, fix it, and run this file again." >&2
fi
pause
exit "$code"
__PAYLOAD_BELOW__
