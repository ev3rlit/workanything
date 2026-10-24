#!/usr/bin/env python3
"""Explicit, optional CPU dependency/model installation into repository-private cache."""
from __future__ import annotations
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx"
MD5 = "8e83ca70e441ab06c318d82300c84806"
SHA256 = "309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, default=ROOT / ".cache/media")
    args = parser.parse_args()
    directory = args.directory.resolve()
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    env = os.environ.copy()
    env["UV_CACHE_DIR"] = str(ROOT / ".cache/uv")
    uv = shutil.which("uv")
    if not uv:
        raise ValueError("uv를 먼저 설치하세요. 서버·수동 편집에는 필요하지 않습니다.")
    python = directory / "venv/bin/python"
    if not python.exists():
        subprocess.run([uv, "venv", "--python", "3.13", str(directory / "venv")], env=env, check=True)
    lock = ROOT / "scripts/media/requirements.lock"
    if not lock.is_file():
        raise ValueError("고정된 scripts/media/requirements.lock이 필요합니다. 임의 최신 의존성을 설치하지 않습니다.")
    subprocess.run([uv, "pip", "sync", "--python", str(python),
                    "--require-hashes", str(lock)], env=env, check=True)
    model_dir = directory / "models"
    model_dir.mkdir(exist_ok=True)
    model = model_dir / "u2netp.onnx"
    if not model.exists():
        temporary = model.with_suffix(".download")
        try:
            with urllib.request.urlopen(MODEL_URL, timeout=60) as response, temporary.open("wb") as target:
                count = 0
                while data := response.read(65536):
                    count += len(data)
                    if count > 8 * 1024 * 1024:
                        raise ValueError("u2netp model download limit")
                    target.write(data)
            if hashlib.md5(temporary.read_bytes()).hexdigest() != MD5 or hashlib.sha256(temporary.read_bytes()).hexdigest() != SHA256:
                raise ValueError("upstream model checksum mismatch")
            temporary.rename(model)
        finally:
            temporary.unlink(missing_ok=True)
    model_bytes = model.read_bytes()
    if hashlib.md5(model_bytes).hexdigest() != MD5 or hashlib.sha256(model_bytes).hexdigest() != SHA256:
        raise ValueError("existing model checksum mismatch; existing file preserved")
    profile = {"id": "local-cpu-media", "label": "로컬 CPU · 배경 제거·벡터화", "kind": "worker",
        "operations": ["remove-background", "vectorize"], "engine": "rembg2.0.80-u2netp/vtracer0.6.12",
        "device": "사용자 장치 CPU", "usageCost": "local-compute", "command": str(python),
        "args": [str(ROOT / "scripts/media/worker.py")],
        "env": {"U2NET_HOME": str(model_dir), "REMBG_HOME": str(model_dir),
                "OMP_NUM_THREADS": "2", "OPENBLAS_NUM_THREADS": "2"},
        "files": [{"path": str(ROOT / "scripts/media/worker.py"), "sha256": hashlib.sha256((ROOT / "scripts/media/worker.py").read_bytes()).hexdigest()},
                  {"path": str(model), "sha256": hashlib.sha256(model_bytes).hexdigest()}]}
    profile_path = directory / "cpu-profile.json"
    profile_path.write_text(json.dumps(profile, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    profile_path.chmod(0o600)
    manifest = {"model": {"url": MODEL_URL, "bytes": len(model_bytes), "sha256": hashlib.sha256(model_bytes).hexdigest(), "upstreamMd5": MD5},
        "requirementsLockSha256": hashlib.sha256(lock.read_bytes()).hexdigest(),
        "packages": json.loads(subprocess.check_output([uv, "pip", "list", "--python", str(python), "--format", "json"], env=env)),
        "profile": str(profile_path), "automaticModelDownload": False, "mandatoryForEditing": False}
    (directory / "installation.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"ok": True, "profile": str(profile_path), "modelBytes": len(model_bytes)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
