"""Verify merged offsets, chip/header settings, partition MD5 and app bounds.

Usage: python3 verify_image.py BUILD_DIRECTORY MERGED_BINARY
The BUILD_DIRECTORY is the output of the pinned arduino-cli compile command.
"""
import hashlib
from pathlib import Path
import struct
import sys

build = Path(sys.argv[1])
merged = Path(sys.argv[2]).read_bytes()
assert len(merged) == 4 * 1024 * 1024, 'Expected 4 MiB image'
pieces = [
    (0x0, 'esp32_smart_bin.ino.bootloader.bin'),
    (0x8000, 'esp32_smart_bin.ino.partitions.bin'),
    (0xE000, 'boot_app0.bin'),
    (0x10000, 'esp32_smart_bin.ino.bin'),
]
end = 0
for offset, name in pieces:
    payload = (build / name).read_bytes()
    assert merged[offset:offset + len(payload)] == payload, name
    assert merged[end:offset] == b'\xff' * (offset - end), 'Unexpected gap contents'
    end = offset + len(payload)
    print(f'PASS {name}: {len(payload)} bytes at 0x{offset:x}')
assert merged[end:] == b'\xff' * (len(merged) - end)
for offset in (0x0, 0x10000):
    assert merged[offset] == 0xE9, 'Missing ESP image magic'
    assert merged[offset + 2] == 2, 'Expected DIO flash mode'
    assert merged[offset + 3] == 0x20, 'Expected 4 MB / 40 MHz'
    assert struct.unpack_from('<H', merged, offset + 12)[0] == 5, 'Expected ESP32-C3'
print('PASS ESP32-C3 headers, DIO, 40 MHz, 4 MB')

table = (build / 'esp32_smart_bin.ino.partitions.bin').read_bytes()
partitions = []
md5_seen = False
for pos in range(0, len(table), 32):
    magic = struct.unpack_from('<H', table, pos)[0]
    if magic == 0xEBEB:
        assert table[pos + 16:pos + 32] == hashlib.md5(table[:pos]).digest(), 'Partition MD5'
        md5_seen = True
        break
    if magic == 0xFFFF:
        break
    assert magic == 0x50AA
    _, kind, subtype, offset, size, label, flags = struct.unpack_from('<HBBII16sI', table, pos)
    label = label.rstrip(b'\0').decode()
    assert offset >= 0x9000 and offset + size <= len(merged)
    partitions.append((offset, offset + size, kind, subtype, label))
assert md5_seen, 'Missing partition MD5'
ordered = sorted(partitions)
for prev, nxt in zip(ordered, ordered[1:]):
    assert prev[1] <= nxt[0], 'Overlapping partitions'
app = next(p for p in partitions if p[2] == 0 and p[3] == 0x10)
assert app[0] == 0x10000
assert (build / 'esp32_smart_bin.ino.bin').stat().st_size <= app[1] - app[0]
print('PASS partition MD5, non-overlap, flash bounds and application fit')
print('PASS boot_app0 OTA selector is included at 0xe000')
print('SHA-256', hashlib.sha256(merged).hexdigest())
