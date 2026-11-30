#!/bin/bash
# Builds CircuitPath for Linux as a .deb (Raspberry Pi OS 64-bit by default):
#   tools/linuxdeb/build.sh [version] [arch]      e.g. tools/linuxdeb/build.sh 0.4.0 arm64
# Output: dist/circuitpath_<version>_<arch>.deb. Needs Go and dpkg-deb.
# The board tools aren't built in (they're big): install them once for every
# user with  sudo circuitpath-tools avr,esp8266  (see docs/raspberry-pi.md).
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION=${1:-$(tr -d ' \r\n' < VERSION)}
ARCH=${2:-arm64}
case "$ARCH" in arm64|amd64) ;; *) echo "arch must be arm64 or amd64" >&2; exit 1 ;; esac
tree=build/linuxdeb/circuitpath
rm -rf "$tree" && mkdir -p "$tree/DEBIAN" "$tree/usr/lib/circuitpath" "$tree/usr/bin" \
  "$tree/usr/share/applications" "$tree/usr/share/icons/hicolor/scalable/apps" dist
CGO_ENABLED=0 GOOS=linux GOARCH=$ARCH go build -trimpath \
  -ldflags "-s -w -X circuitpath.Version=$VERSION" -o "$tree/usr/lib/circuitpath/circuitpath" ./cmd/circuitpath
install -m 755 tools/linuxdeb/circuitpath "$tree/usr/bin/circuitpath"
install -m 755 tools/linuxdeb/circuitpath-tools "$tree/usr/bin/circuitpath-tools"
install -m 644 tools/linuxdeb/circuitpath.desktop "$tree/usr/share/applications/circuitpath.desktop"
install -m 644 ui/img/favicon.svg "$tree/usr/share/icons/hicolor/scalable/apps/circuitpath.svg"
size=$(du -sk "$tree" | cut -f1)
cat > "$tree/DEBIAN/control" <<CTL
Package: circuitpath
Version: $VERSION
Architecture: $ARCH
Maintainer: BNTS Digital Technologies <bnts@localhost>
Section: education
Priority: optional
Installed-Size: $size
Recommends: chromium | chromium-browser
Homepage: https://github.com/jackallen28/BNTS_Circuit_Pathways
Description: CircuitPath: learn Arduino and ESP coding, step by step
 A tutor for Arduino C++ on real boards (Uno, Nano, NodeMCU, ESP32), with a
 wiring wizard and a simulator. Made for Banyule Nillumbik Tech School.
 Everyone's work stays on this computer, in their own account.
CTL
find "$tree" -type d -exec chmod 755 {} +
dpkg-deb --root-owner-group -Zxz --build "$tree" "dist/circuitpath_${VERSION}_${ARCH}.deb" >/dev/null
echo "built dist/circuitpath_${VERSION}_${ARCH}.deb"
