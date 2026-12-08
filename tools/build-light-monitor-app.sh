#!/usr/bin/env bash
# Builds dist/Install-Light-Monitor.sh: ONE file for a Raspberry Pi that installs the Light Monitor showcase.
# Copy it to the Pi (Downloads is fine), double-click it, and choose "Execute in Terminal Emulator".
#     bash tools/build-light-monitor-app.sh
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(tr -d '[:space:]' < VERSION)"
ARCHES="${ARCHES:-arm64}" bash tools/build-pi.sh >/dev/null
OUT="dist/Install-Light-Monitor.sh"
cat tools/light-monitor-installer-stub.sh "dist/circuitpathways-pi-$VERSION.tar.gz" > "$OUT"
chmod +x "$OUT"
bash -n tools/light-monitor-installer-stub.sh
ls -la "$OUT"
