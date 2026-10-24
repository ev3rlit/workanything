#!/usr/bin/env python3
"""Read selected ASAR text members without executing the application."""
import hashlib
import json
import plistlib
import struct
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
APP = ROOT / "Pen.app"
ARCHIVE = APP / "Contents/Resources/app.asar"
DEST = ROOT / ".analysis/pen-extracted"
EVIDENCE = ROOT / "docs/analysis/evidence"
TEXT_SUFFIXES = {".js", ".mjs", ".ts", ".mts", ".json", ".html", ".md"}


def members(node, prefix=""):
    for name, value in node.get("files", {}).items():
        path = prefix + name
        if "files" in value:
            yield from members(value, path + "/")
        else:
            yield path, value


def digest_file(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def main():
    EVIDENCE.mkdir(parents=True, exist_ok=True)
    extracted = []
    with ARCHIVE.open("rb") as stream:
        _, header_size, _, json_size = struct.unpack("<4I", stream.read(16))
        raw_header = stream.read(json_size)
        header = json.loads(raw_header)
        data_start = 8 + header_size
        inventory = list(members(header))
        for name, entry in inventory:
            selected = name == "package.json" or (
                name.startswith(("out/", "node_modules/@ha/"))
                and Path(name).suffix in TEXT_SUFFIXES
            )
            if not selected or entry.get("unpacked") or "offset" not in entry:
                continue
            if Path(name).is_absolute() or ".." in Path(name).parts:
                raise ValueError(f"Unsafe member path: {name}")
            offset = data_start + int(entry["offset"])
            stream.seek(offset)
            content = stream.read(entry["size"])
            if len(content) != entry["size"]:
                raise ValueError(f"Incomplete member: {name}")
            digest = hashlib.sha256(content).hexdigest()
            integrity = entry.get("integrity", {})
            declared = integrity.get("hash")
            if declared and integrity.get("algorithm") != "SHA256":
                raise ValueError(f"Unsupported integrity algorithm: {name}")
            if declared and digest != declared:
                raise ValueError(f"Integrity mismatch: {name}")
            output = DEST / name
            output.parent.mkdir(parents=True, exist_ok=True)
            output.write_bytes(content)
            extracted.append({
                "path": name, "bytes": len(content), "sha256": digest,
                "declared_sha256_matches": digest == declared if declared else None,
                "asar_offset": offset,
            })
    plist_path = APP / "Contents/Info.plist"
    with plist_path.open("rb") as stream:
        plist = plistlib.load(stream)
    identity = {
        "app": str(APP), "version": plist["CFBundleShortVersionString"],
        "bundle_id": plist["CFBundleIdentifier"],
        "asar_bytes": ARCHIVE.stat().st_size, "asar_sha256": digest_file(ARCHIVE),
        "asar_header_json_sha256": hashlib.sha256(raw_header).hexdigest(),
        "plist_sha256": digest_file(plist_path),
        "asar_member_count": len(inventory), "extracted_text_count": len(extracted),
        "scope": "Selected packed text members only; no target execution.",
    }
    outputs = {
        "extracted-files.json": extracted,
        "asar-inventory.json": [
            {"path": name, "size": entry.get("size"),
             "unpacked": entry.get("unpacked", False)}
            for name, entry in inventory
        ],
        "artifact-identity.json": identity,
    }
    for name, value in outputs.items():
        (EVIDENCE / name).write_text(json.dumps(value, indent=2) + "\n")
    print(json.dumps(identity, indent=2))


if __name__ == "__main__":
    main()
