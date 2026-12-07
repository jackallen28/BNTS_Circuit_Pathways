#!/usr/bin/env bash
# Builds the Smart Bin showcase for Windows 10 and 11 laptops (touch screens too):
#
#   dist/windows/SmartBinShowcase-VERSION-windows-x64.zip     most laptops (Intel or AMD)
#   dist/windows/SmartBinShowcase-VERSION-windows-arm64.zip   Arm laptops (Snapdragon)
#
# Each zip holds "Smart Bin Showcase.exe" (the program; double-click it), "Read me.txt" and the bin's Arduino program
# (the smartbin_showcase folder: the sketch, the ready-made .hex and how to put it on by hand, from another computer
# if need be; the EXE can put it on the bin itself). That folder is also on its own: ...-arduino-program.zip.
#
# The EXE has the BNTS icon, its version and a manifest (no admin needed, sharp on high-DPI screens) when llvm-rc
# and llvm-cvtres are installed (apt-get install llvm); without them it still works, with Windows' plain icon.
# Usage: bash tools/build-windows.sh        (ARCHES="amd64" for one only)
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="$(tr -d '[:space:]' < VERSION)"
COMMIT="$(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
ARCHES="${ARCHES:-amd64 arm64}"
OUT=dist/windows
rm -rf "$OUT"
mkdir -p "$OUT"
WORK="$(mktemp -d)"
cleanup() { rm -rf "$WORK"; rm -f cmd/circuitpathways/rsrc_windows_*.syso; }
trap cleanup EXIT

find_tool() { # llvm-rc, or llvm-rc-18 and so on
  command -v "$1" 2>/dev/null && return
  ls /usr/bin/"$1"-* /usr/lib/llvm-*/bin/"$1" 2>/dev/null | sort -V | tail -1
}
RC="$(find_tool llvm-rc || true)"
CVTRES="$(find_tool llvm-cvtres || true)"

# the resources: icon, version, manifest
IFS=. read -r V1 V2 V3 _ <<<"$VERSION.0.0.0"
cp assets-src/windows/showcase.ico assets-src/windows/showcase.manifest "$WORK/"
cat > "$WORK/showcase.rc" <<RC
1 ICON "showcase.ico"
1 24 "showcase.manifest"
1 VERSIONINFO
FILEVERSION ${V1:-0},${V2:-0},${V3:-0},0
PRODUCTVERSION ${V1:-0},${V2:-0},${V3:-0},0
FILEOS 0x40004
FILETYPE 0x1
BEGIN
  BLOCK "StringFileInfo"
  BEGIN
    BLOCK "0c0904b0"
    BEGIN
      VALUE "CompanyName", "Banyule Nillumbik Tech School"
      VALUE "FileDescription", "Smart Bin showcase"
      VALUE "FileVersion", "$VERSION"
      VALUE "InternalName", "SmartBinShowcase"
      VALUE "LegalCopyright", "Banyule Nillumbik Tech School. Parts art: Fritzing (CC BY-SA 3.0)"
      VALUE "OriginalFilename", "Smart Bin Showcase.exe"
      VALUE "ProductName", "Circuit Pathways: Smart Bin showcase"
      VALUE "ProductVersion", "$VERSION"
    END
  END
  BLOCK "VarFileInfo"
  BEGIN
    VALUE "Translation", 0x0c09, 1200
  END
END
RC
if [ -n "$RC" ] && [ -n "$CVTRES" ]; then
  (cd "$WORK" && "$RC" /nologo /fo showcase.res showcase.rc)
else
  echo "!! llvm-rc / llvm-cvtres not found: building without the icon and version (apt-get install llvm to add them)"
fi

# the bin's Arduino program, as a sketch folder for the Arduino IDE, ready-made (.hex) and how to put it on by hand
# (the backup way): in every zip, and on its own as SmartBinShowcase-VERSION-arduino-program.zip
FIRMWARE="$(sed -n 's/^const FirmwareVersion = "\(.*\)"/\1/p' internal/showcase/showcase.go)"
mkdir -p "$WORK/smartbin_showcase" "$OUT"
cp firmware/smartbin_showcase/smartbin_showcase.ino firmware/smartbin_showcase/smartbin_showcase.hex "$WORK/smartbin_showcase/"
sed "s/@FIRMWARE@/$FIRMWARE/g" assets-src/windows/upload-it-yourself.txt | sed 's/$/\r/' > "$WORK/smartbin_showcase/Upload it yourself.txt"
printf '%s\n' 'import os, sys, zipfile' 'name = sys.argv[1]' \
  'with zipfile.ZipFile(name + ".zip", "w", zipfile.ZIP_DEFLATED) as z:' \
  '    for root, dirs, files in os.walk(name):' '        dirs.sort()' '        for f in sorted(files):' \
  '            path = os.path.join(root, f)' '            z.write(path, os.path.relpath(path, name))' > "$WORK/zipdir.py"
mkdir -p "$WORK/SmartBinShowcase-$VERSION-arduino-program"
cp -r "$WORK/smartbin_showcase" "$WORK/SmartBinShowcase-$VERSION-arduino-program/"
(cd "$WORK" && python3 "$WORK/zipdir.py" "SmartBinShowcase-$VERSION-arduino-program")
mv "$WORK/SmartBinShowcase-$VERSION-arduino-program.zip" "$OUT/"

for arch in $ARCHES; do
  case "$arch" in
    amd64) machine=x64; name=x64 ;;
    arm64) machine=arm64; name=arm64 ;;
    *) echo "unknown arch $arch"; exit 1 ;;
  esac
  rm -f cmd/circuitpathways/rsrc_windows_*.syso
  if [ -f "$WORK/showcase.res" ]; then
    "$CVTRES" /nologo /machine:"$machine" /out:"cmd/circuitpathways/rsrc_windows_$arch.syso" "$WORK/showcase.res"
  fi
  dir="$WORK/SmartBinShowcase-$VERSION-windows-$name"
  mkdir -p "$dir"
  echo "== building Smart Bin Showcase.exe for Windows ($name)"
  GOOS=windows GOARCH="$arch" CGO_ENABLED=0 go build -trimpath \
    -ldflags "-H windowsgui -s -w -X main.Version=$VERSION -X main.Commit=$COMMIT" \
    -o "$dir/Smart Bin Showcase.exe" ./cmd/circuitpathways
  sed "s/@VERSION@/$VERSION/g" assets-src/windows/README.txt | sed 's/$/\r/' > "$dir/Read me.txt"
  cp -r "$WORK/smartbin_showcase" "$dir/"
  (cd "$WORK" && python3 "$WORK/zipdir.py" "$(basename "$dir")")
  mv "$WORK/$(basename "$dir").zip" "$OUT/"
  cp "$dir/Smart Bin Showcase.exe" "$OUT/SmartBinShowcase-$name.exe"
done
rm -f cmd/circuitpathways/rsrc_windows_*.syso
(cd "$OUT" && sha256sum ./*.zip ./*.exe | sed 's# \./# #' > SHA256SUMS)
ls -la "$OUT"
