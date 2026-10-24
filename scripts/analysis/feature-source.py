#!/usr/bin/env python3
"""Read bounded UTF-8 source windows without importing or executing Pen code."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXTRACTED = ROOT / ".analysis/pen-extracted"
SKILLS = ROOT / "Pen.app/Contents/Resources/app.asar.unpacked/out/skills"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", help="ASAR member, or pen-dev/... unpacked skill path")
    parser.add_argument("needles", nargs="*", help="literal strings, never regular expressions")
    parser.add_argument("--extracted-root", default=str(EXTRACTED), help="existing extraction directory under .analysis")
    parser.add_argument("--context", type=int, default=300)
    parser.add_argument("--limit", type=int, default=4, help="matches per literal")
    parser.add_argument("--at", type=int, help="zero-based UTF-8 byte offset")
    args = parser.parse_args()
    if not 0 <= args.context <= 12000 or not 1 <= args.limit <= 100:
        parser.error("context must be 0..12000 and limit 1..100")
    extracted = Path(args.extracted_root).resolve()
    if not extracted.is_relative_to((ROOT / ".analysis").resolve()):
        parser.error("extracted-root must be under .analysis")
    base = SKILLS if args.path.startswith("pen-dev/") else extracted
    path = (base / args.path).resolve()
    if not path.is_relative_to(base.resolve()) or not path.is_file():
        parser.error("source must be an existing file under the selected evidence root")
    raw = path.read_bytes()
    raw.decode("utf-8", errors="strict")
    print(f"SOURCE {args.path} bytes={len(raw)} sha256={hashlib.sha256(raw).hexdigest()}")
    if args.at is not None:
        if not 0 <= args.at < len(raw):
            parser.error("offset must be within the file")
        window(raw, args.at, args.at, args.context)
    for needle in args.needles:
        if not needle:
            parser.error("empty literals are not supported")
        encoded = needle.encode("utf-8")
        count, start = raw.count(encoded), 0
        print(f"LITERAL {needle!r} total={count}")
        for _ in range(min(count, args.limit)):
            offset = raw.find(encoded, start)
            window(raw, offset, offset + len(encoded), args.context)
            start = offset + len(encoded)
    if args.at is None and not args.needles:
        parser.error("provide literals or --at")


def window(raw, start, end, context):
    # Clip on byte boundaries, then discard only partial UTF-8 boundary codepoints.
    left, right = max(0, start - context), min(len(raw), end + context)
    text = raw[left:right].decode("utf-8", errors="ignore")
    print(f"  byte={start} line={raw.count(bytes([10]), 0, start) + 1} window={left}:{right}")
    print(text)


if __name__ == "__main__":
    main()
