#!/usr/bin/env bash
# Installs the Light Monitor showcase on this Raspberry Pi: a Grove light sensor and a Grove OLED screen on the Base Hat.
# In the folder you unpacked, run:   sudo bash install-light-monitor.sh
# (It is install.sh with the showcase's settings: CP_EDITION=pilight, no Arduino tools. See docs/pilight.md.)
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ -f "$HERE/install.sh" ]] || { echo "Sorry: install.sh isn't next to this script. Unpack the whole download first." >&2; exit 1; }
export CP_EDITION=pilight CP_TOOLS="${CP_TOOLS:-no}" CP_AUTOSTART="${CP_AUTOSTART:-no}"
exec bash "$HERE/install.sh" "$@"
