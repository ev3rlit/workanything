#!/usr/bin/env python3
"""Rust desktop tasks. Arguments are data, never shell programs."""
from __future__ import annotations
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]


def main():
    action = sys.argv[1]
    extra = shlex.split(os.environ.get("WA_TASK_ARGS", ""))
    env = os.environ.copy()
    env["CARGO_HOME"] = str(ROOT / ".cache/cargo")
    commands = {
        "run": ["cargo", "run", "-p", "wa-desktop", "--", *extra],
        "build": ["cargo", "build", "-p", "wa-desktop", "-p", "wa-server", "-p", "wa-cli", "-p", "wa-canvas", "-p", "wa-material", "--bins", *extra],
        "check": ["cargo", "check", "-p", "wa-desktop", *extra],
        "test": ["cargo", "test", "-p", "wa-desktop", *extra],
        "test-package": ["cargo", "test", *extra],
        "client-test": ["cargo", "test", "-p", "wa-client", *extra],
        "db-test": ["cargo", "test", "-p", "wa-db", *extra],
        "fmt": ["cargo", "fmt", "--all", *extra],
        "fmt-package": ["cargo", "fmt", *extra],
        "lint-package": ["cargo", "clippy", *extra, "--all-targets", "--", "-D", "warnings"],
        "lint": ["cargo", "clippy", "--workspace", "--all-targets", "--", "-D", "warnings", *extra],
        "deps": ["cargo", "fetch", *extra],
    }
    if action == "fmt-files":
        paths = [(ROOT / value).resolve() for value in extra]
        if not paths or any(not p.is_relative_to(ROOT) or p.suffix != ".rs" or not p.is_file() for p in paths):
            raise ValueError("workspace의 명시적인 Rust 소스 파일을 지정하세요")
        subprocess.run(["rustfmt", "--edition", "2021", "--config", "skip_children=true", *map(str, paths)], cwd=ROOT, env=env, check=True)
        return
    if action == "run":
        subprocess.run(["cargo", "build", "-p", "wa-server", "-p", "wa-cli", "-p", "wa-canvas", "-p", "wa-material", "--bins"], cwd=ROOT, env=env, check=True)
    if action == "licenses":
        raw = subprocess.check_output(["cargo", "metadata", "--format-version", "1", "--locked"], cwd=ROOT, env=env)
        data = json.loads(raw)
        packages = [{k: p.get(k) for k in ("name", "version", "license", "rust_version", "repository")} for p in data["packages"]]
        print(json.dumps(packages, ensure_ascii=False, indent=2))
        return
    args = commands[action]
    print("+ " + shlex.join(args), flush=True)
    subprocess.run(args, cwd=ROOT, env=env, check=True)


if __name__ == "__main__":
    main()
