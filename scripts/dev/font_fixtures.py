#!/usr/bin/env python3
"""Regenerate tiny WOFF container fixtures; not used by the product runtime."""
from pathlib import Path
import hashlib
import json
import shutil
import struct
import subprocess
import zlib

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "crates/wa-canvas/third_party/fonts"


def padded(value):
    return (value + 3) & ~3


def base128(value):
    out = [value & 127]
    value >>= 7
    while value:
        out.insert(0, (value & 127) | 128)
        value >>= 7
    return bytes(out)


def main():
    source = (OUTPUT / "demo.ttf").read_bytes()
    count = struct.unpack_from(">H", source, 4)[0]
    tables = []
    for index in range(count):
        tag, checksum, offset, length = struct.unpack_from(">4sIII", source, 12 + index * 16)
        tables.append((tag, checksum, source[offset:offset + length]))
    sfnt_size = 12 + 16 * count + sum(padded(len(data)) for _, _, data in tables)
    body, directory = bytearray(), bytearray()
    for tag, checksum, data in tables:
        packed = zlib.compress(data, 9)
        packed = packed if len(packed) < len(data) else data
        directory += struct.pack(">4sIIII", tag, 44 + 20 * count + len(body), len(packed), len(data), checksum)
        body += packed
        body += bytes(padded(len(body)) - len(body))
    woff = struct.pack(">4s4sIHHIHHIIIII", b"wOFF", source[:4], 44 + len(directory) + len(body), count, 0, sfnt_size, 1, 0, 0, 0, 0, 0, 0) + directory + body
    (OUTPUT / "demo.woff").write_bytes(woff)
    compressor = shutil.which("brotli")
    if not compressor:
        raise SystemExit("fixture 재생성에만 brotli CLI가 필요합니다. 제품/검증은 고정 fixture를 사용합니다.")
    directory = bytearray()
    for tag, _, data in tables:
        # Explicit tags and the null transform preserve the original table data.
        directory += bytes([255 if tag in (b"glyf", b"loca") else 63]) + tag + base128(len(data))
    packed = subprocess.run([compressor, "-q", "5", "-c"], input=b"".join(data for _, _, data in tables), capture_output=True, check=True).stdout
    length = padded(48 + len(directory) + len(packed))
    woff2 = struct.pack(">4s4sIHHIIHHIIIII", b"wOF2", source[:4], length, count, 0, sfnt_size, len(packed), 1, 0, 0, 0, 0, 0, 0) + directory + packed
    woff2 += bytes(length - len(woff2))
    (OUTPUT / "demo.woff2").write_bytes(woff2)
    names = ["demo.ttf", "demo.woff", "demo.woff2", "LICENSE-MIT", "LICENSE-APACHE"]
    lock = {
        "source": "https://crates.io/api/v1/crates/ttf-parser/0.25.1/download",
        "sourceFile": "tests/fonts/demo.ttf",
        "license": "MIT OR Apache-2.0",
        "generator": "task rust:font:fixtures",
        "brotli": subprocess.run([compressor, "--version"], capture_output=True, text=True, check=True).stdout.strip(),
        "files": {name: {"bytes": (OUTPUT / name).stat().st_size, "sha256": hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest()} for name in names},
    }
    (OUTPUT / "source-lock.json").write_text(json.dumps(lock, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("tiny TTF → WOFF1/WOFF2 fixture 및 source-lock 갱신 (전체 글리프·CJK 검증 아님)")


if __name__ == "__main__":
    main()
