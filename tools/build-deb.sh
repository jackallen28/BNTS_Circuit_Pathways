#!/usr/bin/env bash
# Builds the Debian package(s): dist/circuitpathways_VERSION_arm64.deb (and _amd64.deb for trying it on a PC).
# Run it on any computer with Go 1.24 and dpkg-deb:
#
#     bash tools/build-deb.sh                          # arm64 (every Pi on 64-bit Raspberry Pi OS)
#     ARCHES="arm64 amd64" bash tools/build-deb.sh
#
# Install on a Pi:   sudo apt-get install -y ./circuitpathways_VERSION_arm64.deb
# What it does and its settings: docs/pi.md ("Install with apt") and /etc/default/circuitpathways.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v dpkg-deb >/dev/null || { echo "dpkg-deb isn't installed (it comes with Debian, Ubuntu and Raspberry Pi OS)" >&2; exit 1; }
VERSION="$(tr -d '[:space:]' < VERSION)"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo "")"
ARCHES="${ARCHES:-arm64}"
mkdir -p dist
for arch in $ARCHES; do
  echo "Building circuitpathways_${VERSION}_${arch}.deb..."
  PKG="dist/deb-$arch"
  rm -rf "$PKG" && mkdir -p "$PKG/DEBIAN" "$PKG/usr/lib/circuitpathways" "$PKG/usr/share/circuitpathways/examples/courses" "$PKG/usr/share/doc/circuitpathways"
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags "-s -w -X main.Version=$VERSION -X main.Commit=$COMMIT" \
    -o "$PKG/usr/lib/circuitpathways/circuitpathways" ./cmd/circuitpathways
  install -m 755 tools/install.sh "$PKG/usr/lib/circuitpathways/install.sh"
  install -m 755 tools/update.sh "$PKG/usr/lib/circuitpathways/update.sh"
  cp content/courses/*.json "$PKG/usr/share/circuitpathways/examples/courses/"
  cp docs/pi.md docs/courses.md "$PKG/usr/share/doc/circuitpathways/"
  printf 'Circuit Pathways %s: see pi.md and courses.md here, or the repository'"'"'s docs/.\n' "$VERSION" > "$PKG/usr/share/doc/circuitpathways/README"
  find "$PKG/usr" -type d -exec chmod 755 {} +
  find "$PKG/usr/share" -type f -exec chmod 644 {} +
  SIZE="$(du -sk "$PKG/usr" | cut -f1)"
  sed -e "s/@VERSION@/$VERSION/" -e "s/@ARCH@/$arch/" -e "s/@SIZE@/$SIZE/" tools/deb/control.in > "$PKG/DEBIAN/control"
  install -m 755 tools/deb/postinst tools/deb/prerm tools/deb/postrm "$PKG/DEBIAN/"
  dpkg-deb --root-owner-group --build "$PKG" "dist/circuitpathways_${VERSION}_${arch}.deb" >/dev/null
  rm -rf "$PKG"
  ls -la "dist/circuitpathways_${VERSION}_${arch}.deb"
done
