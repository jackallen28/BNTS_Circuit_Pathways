#!/usr/bin/env bash
# Rebuild with Arduino CLI (no Arduino IDE). Install the pinned tools first:
# arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
# arduino-cli core install esp32:esp32@3.3.12 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
# arduino-cli lib install ESP32Servo@3.2.1
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
SMART_BIN_BUILD_DIR=${SMART_BIN_BUILD_DIR:-$PWD/build}
mkdir -p "$SMART_BIN_BUILD_DIR"
arduino-cli compile --fqbn esp32:esp32:esp32c3:CDCOnBoot=cdc,FlashMode=dio,FlashFreq=40,FlashSize=4M,PartitionScheme=min_spiffs \
  --jobs 4 --warnings all --build-path "$SMART_BIN_BUILD_DIR" \
  "$@" "$PWD/esp32_smart_bin"
# This ESP32 core automatically merges bootloader, partitions, boot_app0 and app.
python3 validation/verify_image.py "$SMART_BIN_BUILD_DIR" "$SMART_BIN_BUILD_DIR/esp32_smart_bin.ino.merged.bin"
cd "$SMART_BIN_BUILD_DIR"
python3 - <<'PY'
from pathlib import Path
import hashlib
name = 'esp32_smart_bin.ino.merged.bin'
Path('SHA256SUMS').write_text(hashlib.sha256(Path(name).read_bytes()).hexdigest() + '  ' + name + '\n')
PY
