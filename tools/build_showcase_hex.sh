#!/usr/bin/env bash
# Builds the showcase program, ready to put on an Arduino Uno: firmware/smartbin_showcase/smartbin_showcase.hex.
# The Windows app (and `circuitpathways showcase flash`) put this file straight on the bin, with no Arduino tools.
# Run it after changing smartbin_showcase.ino, and commit both. A Go test checks the .hex was built from this .ino.
#
#   CIRCUITPATHWAYS_TOOLS=DIR bash tools/build_showcase_hex.sh          # DIR: made by `circuitpathways tools install`
#   bash tools/build_showcase_hex.sh --check                            # is the .hex up to date? (needs the tools too)
set -euo pipefail
cd "$(dirname "$0")/.."
tools="${CIRCUITPATHWAYS_TOOLS:?set CIRCUITPATHWAYS_TOOLS to a folder of Arduino tools (circuitpathways tools install)}"
fw=firmware/smartbin_showcase
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/smartbin_showcase"
cp "$fw/smartbin_showcase.ino" "$work/smartbin_showcase/"
"$tools/bin/arduino-cli" --config-file "$tools/arduino-cli.yaml" compile -b arduino:avr:uno \
  --output-dir "$work/out" "$work/smartbin_showcase" >"$work/log" 2>&1 || { cat "$work/log"; exit 1; }
sum="$(sha256sum "$fw/smartbin_showcase.ino" | cut -d' ' -f1)"
if [ "${1:-}" = "--check" ]; then
  cmp -s "$work/out/smartbin_showcase.ino.hex" "$fw/smartbin_showcase.hex" || { echo "smartbin_showcase.hex is out of date: run bash tools/build_showcase_hex.sh"; exit 1; }
  [ "$(cat "$fw/smartbin_showcase.hex.source")" = "$sum" ] || { echo "smartbin_showcase.hex.source is out of date"; exit 1; }
  echo "smartbin_showcase.hex is up to date"
  exit 0
fi
cp "$work/out/smartbin_showcase.ino.hex" "$fw/smartbin_showcase.hex"
echo "$sum" >"$fw/smartbin_showcase.hex.source"
grep -E "Sketch uses|Global variables" "$work/log" || true
echo "wrote $fw/smartbin_showcase.hex"
