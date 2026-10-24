#!/usr/bin/env python3
"""Freeze the actually installed optional CPU environment, including transitive artifact hashes."""
import json
import hashlib
import os
from pathlib import Path
import shutil
import subprocess

ROOT=Path(__file__).resolve().parents[2]
manifest=json.loads((ROOT/".cache/media/installation.json").read_text(encoding="utf-8"))
versions=ROOT/"scripts/media/requirements.in"
versions.write_text("# Exact versions from the verified Python 3.13 macOS arm64 CPU environment.\n"+"\n".join(f'{item["name"]}=={item["version"]}' for item in manifest["packages"])+"\n",encoding="utf-8")
env=os.environ.copy()
env["UV_CACHE_DIR"]=str(ROOT/".cache/uv")
output=ROOT/"scripts/media/requirements.lock"
log=ROOT/".cache/media/requirements-compile.log"
with log.open("wb") as stdout:
    subprocess.run([shutil.which("uv") or "uv","pip","compile",str(versions),"--python",str(ROOT/".cache/media/venv/bin/python"),"--generate-hashes","--output-file",str(output)],env=env,stdout=stdout,check=True)
print(json.dumps({"lock":str(output.relative_to(ROOT)),"sha256":hashlib.sha256(output.read_bytes()).hexdigest(),"packages":len(manifest["packages"]),"compileLog":str(log.relative_to(ROOT))}))
