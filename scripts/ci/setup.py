#!/usr/bin/env python3
"""Explicit Task entry points for the existing CI prerequisites; no product build."""
from __future__ import annotations

import platform
import shlex
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
RUST = "1.88.0"
LINUX_LIBRARIES = (
    "pkg-config", "libgtk-3-dev", "libwebkit2gtk-4.1-dev", "libxkbcommon-dev",
    "libwayland-dev", "libudev-dev", "libegl1-mesa-dev",
)


def run(args):
    command = [str(value) for value in args]
    command[0] = shutil.which(command[0]) or command[0]
    print("+ " + shlex.join(command), flush=True)
    subprocess.run(command, cwd=ROOT, check=True, shell=False)


def setup():
    run(["rustup", "toolchain", "install", RUST, "--profile", "minimal", "--component", "clippy,rustfmt"])
    run(["rustup", "default", RUST])
    if platform.system() == "Linux":
        run(["sudo", "apt-get", "update"])
        run(["sudo", "apt-get", "install", "-y", "--no-install-recommends", *LINUX_LIBRARIES])


def browser():
    run(["node", ROOT / "node_modules/playwright/cli.js", "install", "--with-deps", "chromium"])


def main(args=None):
    args = sys.argv[1:] if args is None else args
    actions = {"setup": setup, "browser": browser}
    if len(args) != 1 or args[0] not in actions:
        raise ValueError("task ci:setup 또는 task ci:browser:install로 실행하세요.")
    actions[args[0]]()


if __name__ == "__main__":
    main()
