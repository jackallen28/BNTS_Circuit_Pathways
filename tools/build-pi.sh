#!/usr/bin/env bash
# Builds the Circuit Pathways download for Raspberry Pi: the program (64-bit Raspberry Pi OS) and its installer, in
# dist/circuitpathways-pi-VERSION.tar.gz. Run it on any computer with Go 1.24:
#
#     bash tools/build-pi.sh            # arm64 only (every Pi 3, 4, 5 and Zero 2 W on 64-bit Raspberry Pi OS)
#     ARCHES="arm64 amd64" bash tools/build-pi.sh   # also a PC version (for trying the installer on a PC)
#
# Copy the .tar.gz to each student Pi (a USB stick is fine), then on the Pi:
#     tar xzf circuitpathways-pi-*.tar.gz && cd circuitpathways-pi && sudo bash install.sh
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION="$(tr -d '[:space:]' < VERSION)"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo "")"
ARCHES="${ARCHES:-arm64}"
OUT="dist/circuitpathways-pi"
rm -rf "$OUT" && mkdir -p "$OUT/courses"
for arch in $ARCHES; do
  echo "Building linux/$arch..."
  CGO_ENABLED=0 GOOS=linux GOARCH="$arch" go build -trimpath -ldflags "-s -w -X main.Version=$VERSION -X main.Commit=$COMMIT" \
    -o "$OUT/circuitpathways-linux-$arch" ./cmd/circuitpathways
done
cp tools/install.sh "$OUT/install.sh"
cp tools/update.sh "$OUT/update.sh"
cp tools/install-light-monitor.sh "$OUT/install-light-monitor.sh"
cp content/courses/*.json "$OUT/courses/"   # the same courses that are built in, as examples for teachers to copy
cat > "$OUT/README.txt" <<README_END
Circuit Pathways $VERSION${COMMIT:+ (build $COMMIT)}: for a student's own Raspberry Pi

1. On the Pi (a Raspberry Pi 5 is ideal; 64-bit Raspberry Pi OS with the desktop; on the internet for this
   first set-up only), open a Terminal in this folder and run:

       sudo bash install.sh

   It installs Circuit Pathways, the tools for uploading to Arduino and ESP boards (about 1.5 GB), and Pi Link
   (so Python programs run on the Pi's own pins). Then log out and in again.

2. Circuit Pathways opens by itself. The student types their name and class, picks their microcontroller, and
   starts: Free play, Getting started projects, or a course.

3. A teacher's own courses are single .json files. The student picks "Add course", then "Add a course file",
   and chooses the file on a USB stick. The courses in the courses/ folder here are examples to copy.
   Check a course file first:   circuitpathways course check my-course.json
   (A school that looks after many Pis can copy course files into /var/lib/circuitpathways/system-courses
   instead: every student sees them in Add course. The examples here keep the ids of the built-in courses:
   give a copy its own id first.)

   The Light Monitor showcase (a Grove light sensor and OLED screen on the Base Hat; docs/pilight.md)? Run this instead:

       sudo bash install-light-monitor.sh

   Installing with apt instead? Use the circuitpathways_VERSION_arm64.deb from the same release.

Full guide: docs/pi.md in the Circuit Pathways repository.
README_END
tar -C dist -czf "dist/circuitpathways-pi-$VERSION.tar.gz" circuitpathways-pi
ls -la "dist/circuitpathways-pi-$VERSION.tar.gz" "$OUT"
