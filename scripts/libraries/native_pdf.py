#!/usr/bin/env python3
"""Freeze the existing PDF content engine as data; never run upstream code."""
import hashlib
import json
from pathlib import Path
import shutil
import sys

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "node_modules/pdfjs-dist"
OUTPUT = ROOT / "crates/wa-webview/third_party/pdfjs"


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def verify():
    lock = json.loads((OUTPUT / "source-lock.json").read_text(encoding="utf-8"))
    for name, expected in lock["files"].items():
        path = (OUTPUT / name).resolve()
        if not path.is_relative_to(OUTPUT) or digest(path) != expected:
            raise ValueError(f"PDF engine source lock mismatch: {name}")
    print(f"PDF.js {lock['version']} engine/source notices: {len(lock['files'])} hashes verified")


def main():
    if "--verify" in sys.argv:
        verify()
        return
    package = json.loads((SOURCE / "package.json").read_text(encoding="utf-8"))
    if package["version"] != "6.4.299" or package["license"] != "Apache-2.0":
        raise ValueError("Reviewed pdfjs-dist 6.4.299 Apache-2.0 package required")
    lockfile = json.loads((ROOT / "package-lock.json").read_text(encoding="utf-8"))
    locked = lockfile["packages"]["node_modules/pdfjs-dist"]
    if locked["version"] != package["version"]:
        raise ValueError("npm source lock mismatch")
    paths = [SOURCE / "LICENSE", SOURCE / "package.json", SOURCE / "legacy/build/pdf.min.mjs", SOURCE / "legacy/build/pdf.worker.min.mjs"]
    for directory in ["cmaps", "standard_fonts", "wasm"]:
        paths.extend(p for p in (SOURCE / directory).rglob("*") if p.is_file() and not p.name.startswith("quickjs-eval"))
    files = {}
    for path in sorted(paths):
        name = path.relative_to(SOURCE)
        target = OUTPUT / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(path, target)
        files[str(name)] = digest(target)
    lock = {"package": "pdfjs-dist", "version": package["version"], "source": locked["resolved"], "integrity": locked["integrity"], "license": "Apache-2.0 and bundled CMap/font/codec notices", "usage": "Isolated PDF page content only. Rust owns controls, comments, permissions and document changes. PDF scripting engine is not included.", "files": files}
    (OUTPUT / "source-lock.json").write_text(json.dumps(lock, indent=2, ensure_ascii=False)+"\n", encoding="utf-8")
    verify()


if __name__ == "__main__":
    main()
