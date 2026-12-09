#!/usr/bin/env bash
# Builds dist/Install-Circuit-Pathways-Arduino.sh: ONE file that installs Circuit Pathways for Arduino on a
# Raspberry Pi (64-bit) or a Linux computer (64-bit Intel/AMD or Arm). It holds both programs and picks the right
# one. Copy it to the computer, double-click it (or run `bash Install-Circuit-Pathways-Arduino.sh`). docs/arduino-app.md
#     bash tools/build-arduino-app.sh
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(tr -d '[:space:]' < VERSION)"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || true)"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/circuitpathways-arduino" dist
for arch in arm64 amd64; do
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags "-s -w -X main.Version=$VERSION -X main.Commit=$COMMIT" \
    -o "$STAGE/circuitpathways-arduino/circuitpathways-linux-$arch" ./cmd/circuitpathways
done
cp site/img/bnts-mark.svg "$STAGE/circuitpathways-arduino/icon.svg"
bash -n tools/arduino-app-installer-stub.sh
OUT="dist/Install-Circuit-Pathways-Arduino.sh"
{ cat tools/arduino-app-installer-stub.sh; tar czf - -C "$STAGE" circuitpathways-arduino; } > "$OUT"
chmod +x "$OUT"
ls -la "$OUT"
