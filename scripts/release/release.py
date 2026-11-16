#!/usr/bin/env python3
"""Native Electron releases. Task owns sequencing; this file never creates/pushes tags."""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATE = ROOT / ".analysis/release/state.json"
OUTPUT = ROOT / "dist/releases"
TARGETS = {"darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"}
DESKTOP_TARGETS = {"darwin-arm64", "win32-x64"}
REQUIRED = {("desktop", target) for target in DESKTOP_TARGETS} | {("cli", target) for target in TARGETS}
RUST = "1.88.0"


def run(args, *, capture=False, env=None, cwd=ROOT):
    command = [str(item) for item in args]
    # Resolve npm.cmd on Windows without a shell command string.
    command[0] = shutil.which(command[0]) or command[0]
    result = subprocess.run(command, cwd=cwd, env=env, check=True,
                            stdout=subprocess.PIPE if capture else None,
                            text=True, encoding="utf-8")
    return result.stdout.strip() if capture else None


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def version_from_tag(tag):
    if not re.fullmatch(r"v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?", tag):
        raise ValueError("태그는 v1.2.3 또는 v1.2.3-rc.1 형식이어야 합니다.")
    if "-" in tag:
        for part in tag.split("-", 1)[1].split("."):
            if part.isdigit() and len(part) > 1 and part.startswith("0"):
                raise ValueError("숫자 prerelease 식별자는 0으로 시작할 수 없습니다.")
    return tag[1:]


def identity():
    tag = os.environ.get("WA_RELEASE_TAG") or os.environ.get("GITHUB_REF_NAME", "")
    version = version_from_tag(tag)
    commit = run(["git", "rev-parse", "HEAD"], capture=True)
    if run(["git", "rev-parse", f"refs/tags/{tag}^{{commit}}"], capture=True) != commit:
        raise ValueError("태그가 현재 HEAD 커밋을 가리키지 않습니다.")
    expected = os.environ.get("GITHUB_SHA")
    if expected:
        if not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", expected):
            raise ValueError("이벤트 SHA 형식이 올바르지 않습니다.")
        # Annotated tags may identify a tag object; compare the peeled commits.
        if run(["git", "rev-parse", "--verify", f"{expected}^{{commit}}"], capture=True) != commit:
            raise ValueError("이벤트 커밋과 체크아웃 커밋이 다릅니다.")
    if run(["git", "status", "--porcelain", "--untracked-files=normal"], capture=True):
        raise ValueError("릴리즈는 변경·미추적 소스가 없는 커밋에서만 빌드합니다.")
    return {"tag": tag, "version": version, "commit": commit}


def native_target():
    os_name = {"Darwin": "darwin", "Linux": "linux", "Windows": "win32"}[platform.system()]
    arch = {"aarch64": "arm64", "arm64": "arm64", "amd64": "x64", "x86_64": "x64"}[platform.machine().lower()]
    target = f"{os_name}-{arch}"
    if target not in TARGETS:
        raise ValueError(f"릴리즈 대상에 없는 호스트: {target}")
    expected = os.environ.get("WA_RELEASE_TARGET")
    if expected and expected != target:
        raise ValueError(f"runner 아키텍처 불일치: {target} != {expected}")
    return os_name, arch, target


def setup():
    run(["rustup", "toolchain", "install", RUST, "--profile", "minimal", "--component", "clippy,rustfmt"])
    run(["npm", "ci"])
    playwright = ["node", "node_modules/playwright/cli.js", "install"]
    if platform.system() == "Linux":
        playwright.append("--with-deps")
    run([*playwright, "chromium"])


def prepare():
    if os.environ.get("CARGO_TARGET_DIR") or os.environ.get("CARGO_BUILD_TARGET"):
        raise ValueError("릴리즈는 host target/release를 사용합니다. CARGO_TARGET_DIR/CARGO_BUILD_TARGET을 해제하세요.")
    value = identity()
    _, _, value["target"] = native_target()
    if OUTPUT.exists() and any(OUTPUT.iterdir()):
        raise ValueError("dist/releases가 비어 있지 않습니다. 이전 산출물을 별도 보관한 뒤 다시 실행하세요.")
    write_json(STATE, value)
    print(json.dumps(value))


def archive_bundle(bundle, output, os_name):
    if os_name == "win32":
        with zipfile.ZipFile(output, "x", compression=zipfile.ZIP_DEFLATED) as archive:
            for file in sorted(bundle.rglob("*")):
                if file.is_file():
                    archive.write(file, file.relative_to(bundle.parent).as_posix())
    else:
        # Preserve macOS framework symlinks and Unix executable permissions.
        with tarfile.open(output, "x:gz", dereference=False) as archive:
            archive.add(bundle, arcname=bundle.name)


def verify_bundle(manifest):
    os_name, arch, _ = native_target()
    if (manifest["platform"], manifest["arch"]) != (os_name, arch):
        raise ValueError("현재 호스트에서 실행할 수 없는 패키지입니다.")
    bundle = Path(manifest["appPath"])
    resources = bundle / ("Contents/Resources" if os_name == "darwin" else "resources")
    for name in ["wa-server", "wa"]:
        filename = name + (".exe" if os_name == "win32" else "")
        binary = resources / "bin" / filename
        if digest(binary) != manifest["sources"][f"target/{manifest['rustProfile']}/{filename}"]:
            raise ValueError("패키지 내 Rust 바이너리 hash 불일치")
        run([binary, "--help"], capture=True)
    for name, metadata in manifest["web"].items():
        file = resources / "web" / name
        if file.stat().st_size != metadata["bytes"] or digest(file) != metadata["sha256"]:
            raise ValueError("패키지 내 웹 파일 hash 불일치")
    print(f"OK: bundled Rust --help/hash, {len(manifest['web'])} web files ({os_name}/{arch})")
    return bundle


def verify_local_bundle():
    value = os.environ.get("WA_DESKTOP_MANIFEST")
    if not value:
        raise ValueError("확인할 WA_DESKTOP_MANIFEST 절대 경로가 필요합니다.")
    verify_bundle(read_json(Path(value)))


def package():
    state = read_json(STATE)
    current = identity()
    os_name, arch, target = native_target()
    if target not in DESKTOP_TARGETS:
        raise ValueError("데스크톱 배포 대상은 macOS ARM64와 Windows x64입니다.")
    if state != {**current, "target": target}:
        raise ValueError("빌드 시작 후 태그·커밋·플랫폼이 변경되었습니다.")
    OUTPUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="workanything-release-") as temporary:
        manifest_path = Path(temporary) / "desktop-build.json"
        env = {**os.environ, "WA_DESKTOP_VERSION": state["version"],
               "WA_DESKTOP_BINARY_PROFILE": "release", "WA_DESKTOP_MANIFEST": str(manifest_path)}
        run(["node", "scripts/dev/desktop.mjs", "package"], env=env)
        manifest = read_json(manifest_path)
        if (manifest["version"], manifest["platform"], manifest["arch"], manifest["rustProfile"]) != (state["version"], os_name, arch, "release"):
            raise ValueError("생성된 패키지의 버전·플랫폼·Rust profile이 다릅니다.")
        bundle = verify_bundle(manifest)
        if identity() != current:
            raise ValueError("패키징 도중 소스가 변경되었습니다.")
        basename = f"workanything-desktop-{state['version']}-{target}"
        filename = artifact_filename("desktop", target, state["version"])
        if os_name == "darwin":
            run(["node", "scripts/release/dmg.mjs", bundle, OUTPUT / filename])
        else:
            archive_bundle(bundle, OUTPUT / filename, os_name)
            with tempfile.TemporaryDirectory(prefix="workanything-unzip-") as extracted:
                with zipfile.ZipFile(OUTPUT / filename) as archive:
                    if archive.testzip() is not None:
                        raise ValueError("Windows ZIP integrity check failed")
                    archive.extractall(extracted)
                extracted_manifest = {**manifest, "appPath": str(Path(extracted) / bundle.name)}
                verify_bundle(extracted_manifest)
                if not (Path(extracted) / bundle.name / "WorkAnything.exe").is_file():
                    raise ValueError("Windows ZIP is missing WorkAnything.exe")
        # Build provenance contains no machine-local absolute paths.
        public_manifest = {key: value for key, value in manifest.items() if key not in {"appPath", "executable"}}
        public_manifest.update(state)
        public_manifest["kind"] = "desktop"
        public_manifest.update({"archive": filename, "sha256": digest(OUTPUT / filename),
                                "bytes": (OUTPUT / filename).stat().st_size,
                                "validation": ["production web manifest hashes", "bundled Rust hashes", *( ["mounted DMG signature and Applications link", "mounted wa-server/wa --help"] if os_name == "darwin" else ["extracted ZIP integrity", "extracted wa-server/wa --help"] )],
                                "limits": ["GUI/OS integration is not tested by this packaging job.",
                                           *( ["macOS uses ad-hoc signing; no Developer ID or notarization.", "DMG installs by dragging WorkAnything.app into Applications."] if os_name == "darwin" else ["Windows archive is portable: extract all files and run WorkAnything.exe.", "Windows Authenticode signing is not provided."] )]})
        write_json(OUTPUT / f"{basename}.json", public_manifest)
        print(f"Release artifact: {OUTPUT / filename}")


def artifact_filename(kind, target, version):
    if kind == "desktop":
        return f"workanything-desktop-{version}-{target}" + (".zip" if target == "win32-x64" else ".dmg")
    return f"workanything-cli-{target}" + (".zip" if target == "win32-x64" else ".tar.gz")


def validate_artifacts(directory, expected):
    manifests = sorted(directory.glob("workanything-*.json"))
    seen, files = set(), []
    for path in manifests:
        value = read_json(path)
        target = value.get("target")
        kind = value.get("kind")
        key = (kind, target)
        if key not in REQUIRED or key in seen:
            raise ValueError("릴리즈 제품·플랫폼이 중복되었거나 지원 대상이 아닙니다.")
        if any(value.get(key) != item for key, item in expected.items()):
            raise ValueError("서로 다른 태그·커밋의 산출물이 섞였습니다.")
        filename = artifact_filename(kind, target, expected["version"])
        suffix = (".zip" if target == "win32-x64" else ".dmg") if kind == "desktop" else (".zip" if target == "win32-x64" else ".tar.gz")
        if value.get("archive") != filename or path.name != filename.removesuffix(suffix) + ".json":
            raise ValueError("예상하지 않은 산출물 이름입니다.")
        archive = directory / filename
        if archive.is_symlink() or not archive.is_file() or archive.stat().st_size != value.get("bytes") or digest(archive) != value.get("sha256"):
            raise ValueError(f"산출물 크기·SHA256 불일치: {filename}")
        seen.add(key)
        files.extend([archive, path])
    if seen != REQUIRED:
        raise ValueError(f"모든 제품·플랫폼이 완료되어야 합니다. 누락: {sorted(REQUIRED - seen)}")
    unexpected = set(directory.iterdir()) - set(files) - {directory / name for name in ["SHA256SUMS", "RELEASE_NOTES.md", "install.sh", "install.ps1"]}
    if unexpected:
        raise ValueError("릴리즈 디렉터리에 예상하지 않은 파일이 있습니다.")
    return sorted(files)


def collect():
    expected = identity()
    files = validate_artifacts(OUTPUT, expected)
    for name in ["install.sh", "install.ps1"]:
        source, destination = ROOT / name, OUTPUT / name
        if destination.exists() or destination.is_symlink():
            if destination.is_symlink() or not destination.is_file() or destination.read_bytes() != source.read_bytes():
                raise ValueError("설치 스크립트가 현재 태그의 소스와 다릅니다.")
        else:
            shutil.copyfile(source, destination)
        files.append(destination)
    checksums = OUTPUT / "SHA256SUMS"
    checksums.write_text("".join(f"{digest(file)}  {file.name}\n" for file in files), encoding="utf-8")
    (OUTPUT / "RELEASE_NOTES.md").write_text(
        f"WorkAnything {expected['tag']}\n\n소스 커밋: `{expected['commit']}`\n\n"
        "데스크톱: macOS Apple Silicon (ARM64) DMG를 열어 WorkAnything.app을 Applications로 옮기세요.\n"
        "Windows x64 데스크톱: ZIP 전체를 풀고 WorkAnything.exe를 실행하세요. Authenticode 서명은 제공하지 않습니다.\n"
        "CLI: macOS ARM64/Intel, Linux x64, Windows x64용 독립 압축 파일을 제공합니다.\n"
        "SHA256SUMS로 다운로드를 확인할 수 있습니다. 데스크톱에는 서버·CLI가 계속 포함됩니다.\n\n"
        "외부 CLI 설치:\n\n"
        "macOS / Linux:\n```sh\n"
        f"curl -fsSL https://github.com/ev3rlit/workanything-releases/releases/download/{expected['tag']}/install.sh | sh -s -- --version {expected['tag']}\n```\n\n"
        "Windows PowerShell:\n```powershell\n"
        f"& ([scriptblock]::Create((irm 'https://github.com/ev3rlit/workanything-releases/releases/download/{expected['tag']}/install.ps1'))) -Version '{expected['tag']}'\n```\n\n"
        "macOS는 ad-hoc 서명이며 Developer ID 공증을 하지 않았습니다. "
        "OS의 신뢰 확인이 필요할 수 있습니다. 전체 GUI 검증은 이 빌드에 포함되지 않습니다.\n",
        encoding="utf-8")
    print(f"OK: {len(REQUIRED)} product/target packages, {len(files)} files, SHA256SUMS")
    return expected, [*files, checksums]


def publish():
    token = os.environ.get("WA_RELEASE_TOKEN", "")
    if not token:
        raise ValueError("WORKANYTHING_RELEASES_TOKEN secret (WA_RELEASE_TOKEN)이 필요합니다.")
    expected, files = collect()
    repository = os.environ.get("GITHUB_REPOSITORY", "")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository):
        raise ValueError("GITHUB_REPOSITORY=owner/repo가 필요합니다.")
    # The commits API peels annotated tags and uses GH_TOKEN for private repositories.
    remote_commit = run(["gh", "api", f"repos/{repository}/commits/{expected['tag']}", "--jq", ".sha"], capture=True)
    if remote_commit != expected["commit"]:
        raise ValueError("원격 태그가 빌드한 커밋과 다릅니다.")
    # gh creates a draft, uploads all assets, then publishes; failures do not expose a partial release.
    # Public tags point to the distribution README, never the private source history.
    args = ["gh", "release", "create", expected["tag"], *files, "--repo", "ev3rlit/workanything-releases",
            "--target", "main", "--title", f"WorkAnything {expected['tag']}", "--notes-file", OUTPUT / "RELEASE_NOTES.md"]
    if "-" in expected["version"]:
        args.extend(["--prerelease", "--latest=false"])
    run(args, env={**os.environ, "GH_TOKEN": token})


if __name__ == "__main__":
    actions = {"setup": setup, "prepare": prepare, "package": package, "collect": collect, "publish": publish, "verify-bundle": verify_local_bundle}
    try:
        actions[sys.argv[1]]()
    except (ValueError, KeyError, IndexError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(f"Release failed: {error}")
