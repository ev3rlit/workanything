#!/usr/bin/env python3
"""Taskfile helpers. Standard library only; never execute through a shell."""
from __future__ import annotations

import hashlib
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[2]
LOCK = ROOT / "reference/sources.lock.json"
RUNS = ROOT / ".analysis/task-runs"
STATE = RUNS / "latest.json"


def read_json(path: Path):
    content = path.read_text(encoding="utf-8")
    if "\ufffd" in content:
        raise ValueError(f"{path}: Unicode replacement character")
    return json.loads(content)


def write_json(path: Path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(args, cwd=ROOT, *, capture=False):
    return subprocess.run(args, cwd=cwd, check=True, text=True, encoding="utf-8",
                          stdout=subprocess.PIPE if capture else None,
                          stderr=subprocess.PIPE if capture else None)


def git(path: Path, *args):
    return run(["git", "-C", str(path), *args], capture=True).stdout.strip()


def owned_path(base: Path, relative: str):
    candidate = (base / relative).resolve()
    if candidate == base.resolve() or not candidate.is_relative_to(base.resolve()):
        raise ValueError(f"경로가 허용 범위를 벗어납니다: {relative}")
    return candidate


def projects():
    data = read_json(LOCK)
    if data.get("format_version") != 1:
        raise ValueError("지원하지 않는 reference lock 형식입니다.")
    for project in data["projects"]:
        owned_path(ROOT / "reference", str(Path(project["path"]).relative_to("reference")))
        if not re.fullmatch(r"[0-9a-f]{40}", project["commit"]):
            raise ValueError(f"고정된 전체 commit SHA가 필요합니다: {project['name']}")
    return data["projects"]


def optional_reference(target: Path, missing_references: list[Path]):
    return any(target == path or target.is_relative_to(path) for path in missing_references)


def optional_local_artifact(target: Path):
    """Only ignored run/build originals may be absent from a clean checkout."""
    roots = [ROOT.resolve() / relative for relative in (
        ".analysis", "apps/desktop/dist", "apps/rust-desktop/dist", "apps/web/dist",
    )]
    return any(target == root or target.is_relative_to(root) for root in roots)


def docs_check():
    files = sorted([*ROOT.glob("*.md"), *(ROOT / "docs").rglob("*.md"),
                    *(ROOT / "deploy").rglob("*.md"), *(ROOT / "skills").rglob("*.md"),
                    *(ROOT / "reference").glob("*.md")])
    missing_references = [ROOT / item["path"] for item in projects()
                          if not (ROOT / item["path"]).exists()]
    errors, skipped_links, skipped_artifacts, json_examples = [], 0, 0, 0
    for path in files:
        try:
            source = path.read_text(encoding="utf-8")
            if "\ufffd" in source:
                errors.append(f"{path.relative_to(ROOT)}: Unicode replacement character")
        except UnicodeError as error:
            errors.append(f"{path.relative_to(ROOT)}: {error}")
            continue
        fence, fence_length, language, block, prose = None, 0, "", [], []
        for number, line in enumerate(source.splitlines(), 1):
            match = re.match(r"^\s{0,3}(`{3,}|~{3,})(.*)$", line)
            if fence:
                if match and match[1][0] == fence and len(match[1]) >= fence_length and not match[2].strip():
                    if language == "json":
                        try:
                            json.loads("\n".join(block))
                            json_examples += 1
                        except json.JSONDecodeError as error:
                            errors.append(f"{path.relative_to(ROOT)}:{number}: JSON 예시: {error}")
                    fence, block = None, []
                else:
                    block.append(line)
            elif match:
                fence, fence_length = match[1][0], len(match[1])
                language, block = match[2].strip().lower(), []
            else:
                prose.append((number, re.sub(r"`+[^`]*`+", "", line)))
        if fence:
            errors.append(f"{path.relative_to(ROOT)}: 닫히지 않은 코드 펜스")
        for number, line in prose:
            for match in re.finditer(r"!?\[[^\]]*\]\((<[^>]+>|[^\s)]+)(?:\s+[^)]*)?\)", line):
                href = match[1].removeprefix("<").removesuffix(">")
                parts = urlsplit(href)
                if parts.scheme or parts.netloc or not parts.path:
                    continue  # Network URLs and in-document anchors are not fetched.
                target = (path.parent / unquote(parts.path)).resolve()
                if target.exists():
                    continue
                if optional_reference(target, missing_references):
                    skipped_links += 1
                    continue
                if optional_local_artifact(target):
                    skipped_artifacts += 1
                    continue
                errors.append(f"{path.relative_to(ROOT)}:{number}: 없는 로컬 링크: {href}")
    json_files = sorted([*(ROOT / "docs").rglob("*.json"), LOCK])
    for path in json_files:
        try:
            read_json(path)
        except (UnicodeError, json.JSONDecodeError) as error:
            errors.append(f"{path.relative_to(ROOT)}: {error}")
    if skipped_links:
        print(f"SKIP: 미클론 레퍼런스에 속한 링크 {skipped_links}개 (task refs:clone으로 복원)")
    if skipped_artifacts:
        print(f"SKIP: 선택적 로컬 산출물 링크 {skipped_artifacts}개 "
              "(.analysis 및 apps/{desktop,rust-desktop,web}/dist; 선별 docs 근거는 계속 검사)")
    if errors:
        raise ValueError("문서 검사 실패:\n" + "\n".join(errors))
    print(f"OK: Markdown {len(files)}개, JSON 파일 {len(json_files)}개, JSON 예시 {json_examples}개")
    print("범위: UTF-8·인라인 로컬 링크 존재·코드 펜스·JSON; 외부 URL/앵커 대상은 미검사")


def verify_project(project, path=None):
    path = path or ROOT / project["path"]
    errors = []
    if not (path / ".git").exists():
        return [f"{project['name']}: Git checkout이 아닙니다: {path}"]
    if git(path, "rev-parse", "--show-toplevel") != str(path.resolve()):
        return [f"{project['name']}: 저장소 경계가 다릅니다: {path}"]
    head, origin = git(path, "rev-parse", "HEAD"), git(path, "remote", "get-url", "origin")
    if head != project["commit"]:
        errors.append(f"HEAD {head} != lock {project['commit']}")
    if origin != project["origin"]:
        errors.append(f"origin {origin} != lock {project['origin']}")
    if git(path, "status", "--porcelain", "--untracked-files=normal", "--ignore-submodules=none"):
        errors.append("working tree가 dirty입니다 (untracked 포함)")
    expected = {entry["path"]: entry for entry in project.get("submodules", [])}
    actual = {}
    for line in git(path, "submodule", "status", "--recursive").splitlines():
        match = re.match(r"^([ +\-U]?)([0-9a-f]{40})\s+(\S+)", line)
        if not match:
            errors.append(f"서브모듈 상태를 읽을 수 없습니다: {line}")
            continue
        actual[match[3]] = match[2]
        if match[1] in {"+", "-", "U"}:
            errors.append(f"초기화·commit·충돌 서브모듈 오류: {line}")
    if actual != {name: entry["commit"] for name, entry in expected.items()}:
        errors.append("서브모듈 경로/commit 목록이 lock과 다릅니다")
    for name, entry in expected.items():
        subpath = owned_path(path, name)
        if not (subpath / ".git").exists():
            errors.append(f"서브모듈 미초기화: {name}")
        elif git(subpath, "remote", "get-url", "origin") != entry["origin"]:
            errors.append(f"서브모듈 origin 불일치: {name}")
    return [f"{project['name']}: {error}" for error in errors]


def refs_verify():
    errors, present, missing = [], 0, 0
    for project in projects():
        path = ROOT / project["path"]
        if not path.exists():
            print(f"SKIP: {project['name']} 미클론 (task refs:clone으로 복원)")
            missing += 1
            continue
        found = verify_project(project)
        errors.extend(found)
        present += 1
        if not found:
            print(f"OK: {project['name']} {project['commit']} (origin·clean·submodules 일치)")
    if errors:
        raise ValueError("레퍼런스 검사 실패:\n" + "\n".join(errors))
    print(f"검사 완료: {present}개 존재, {missing}개 SKIP; 네트워크 미사용")


def refs_status():
    for project in projects():
        path = ROOT / project["path"]
        if not path.exists():
            print(f"MISSING: {project['name']} (lock {project['commit']})")
        else:
            print(f"{project['name']}: HEAD {git(path, 'rev-parse', 'HEAD')}")
            print(f"  lock {project['commit']}; origin {git(path, 'remote', 'get-url', 'origin')}")
            status = git(path, "status", "--short", "--ignore-submodules=none")
            print(f"  {status or 'clean'}")
            for line in git(path, "submodule", "status", "--recursive").splitlines():
                print(f"  submodule {line}")


def refs_clone():
    manifest = projects()
    # Inspect every existing checkout before making any network call or mutation.
    errors = []
    for project in manifest:
        if (ROOT / project["path"]).exists():
            errors.extend(verify_project(project))
    if errors:
        raise ValueError("기존 checkout을 변경하지 않습니다:\n" + "\n".join(errors))
    for project in manifest:
        target = ROOT / project["path"]
        if target.exists():
            print(f"OK: {project['name']} 이미 lock과 일치")
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        temporary = Path(tempfile.mkdtemp(prefix=f".{project['name']}-clone-", dir=target.parent))
        try:
            run(["git", "clone", "--no-checkout", "--depth", "1", "--", project["origin"], str(temporary)])
            probe = subprocess.run(["git", "-C", str(temporary), "cat-file", "-e", project["commit"] + "^{commit}"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            if probe.returncode:
                run(["git", "-C", str(temporary), "fetch", "--depth", "1", "origin", project["commit"]])
            run(["git", "-C", str(temporary), "checkout", "--detach", project["commit"]])
            run(["git", "-C", str(temporary), "submodule", "update", "--init", "--recursive", "--depth", "1"])
            errors = verify_project(project, temporary)
            if errors:
                raise ValueError("\n".join(errors))
            # Refuse a target created by another process while we were cloning.
            if target.exists():
                raise ValueError(f"다른 작업이 생성한 경로를 보존합니다: {target}")
            temporary.rename(target)
            print(f"OK: {project['name']} lock commit 복원 완료")
        finally:
            if temporary.exists():
                shutil.rmtree(temporary)


def state():
    return read_json(STATE) if STATE.exists() else {}


def remember(key, path):
    data = state()
    data[key] = str(path.relative_to(ROOT))
    write_json(STATE, data)


def previous(key, fallback):
    relative = state().get(key, fallback)
    path = owned_path(ROOT / ".analysis", str(Path(relative).relative_to(".analysis")))
    if not path.exists():
        raise ValueError(f"입력이 없습니다: {path}. 앞 단계의 task를 먼저 실행하세요.")
    return path


def new_run(prefix):
    RUNS.mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(prefix=prefix + "-", dir=RUNS))


def analysis_extract():
    if not (ROOT / "Pen.app/Contents/Resources/app.asar").is_file():
        raise ValueError("로컬 Pen.app의 app.asar가 없습니다. 앱을 실행하지 않습니다.")
    destination = new_run("extract")
    spec = importlib.util.spec_from_file_location("pen_text_extract", ROOT / "scripts/analysis/extract-pen-text.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    # Reuse the existing read-only extractor, redirecting every generated file.
    module.DEST, module.EVIDENCE = destination / "pen-extracted", destination / "evidence"
    module.main()
    remember("extracted", module.DEST)
    print(f"새 추출본: {module.DEST.relative_to(ROOT)}; 기존 문서 증거는 보존했습니다.")


def analysis_scope():
    source = previous("extracted", ".analysis/pen-extracted")
    entries = read_json(ROOT / "docs/analysis/evidence/rea-scope.json")["files"]
    # Validate the entire input before copying any selected file.
    for entry in entries:
        content = owned_path(source, entry["asar_member"]).read_bytes()
        if hashlib.sha256(content).hexdigest() != entry["sha256"] or len(content) != entry["bytes"]:
            raise ValueError(f"REA scope의 해시·크기 불일치: {entry['asar_member']}")
    destination = new_run("scope")
    for entry in entries:
        target = owned_path(destination, entry["asar_member"])
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(owned_path(source, entry["asar_member"]), target)
    remember("scope", destination)
    print(f"OK: {len(entries)}개 파일 해시·크기 검증; 새 scope {destination.relative_to(ROOT)}")


def rea_to_file(args, destination):
    if not shutil.which("rea"):
        raise ValueError("REA CLI가 없습니다. 기존 문서는 유지됩니다; 설치 후 task를 다시 실행하세요.")
    # New exclusive output; failure never replaces the last successful state.
    with destination.open("x", encoding="utf-8") as output:
        subprocess.run(["rea", *args, "--format", "json"], cwd=ROOT, check=True,
                       text=True, encoding="utf-8", stdout=output)
    evidence = read_json(destination)
    if not isinstance(evidence, dict) or "error" in evidence or "code" in evidence:
        raise ValueError(f"REA가 Evidence 대신 오류 응답을 반환했습니다: {destination}")
    if (not isinstance(evidence.get("evidence_id"), str) or not evidence["evidence_id"]
            or not isinstance(evidence.get("operation"), str) or not evidence["operation"]
            or not isinstance(evidence.get("normalized_result"), dict)):
        raise ValueError(f"REA Evidence 필수 구조가 없습니다: {destination}")


def analysis_rea():
    scope = previous("scope", ".analysis/rea-desktop-scope")
    destination = new_run("rea") / "analysis.json"
    rea_to_file(["analyze-javascript-application", str(scope), "--artifact-format", "directory",
                 "--analysis-timeout-ms", "20000", "--max-heap-mb", "1024"], destination)
    remember("analysis", destination)
    print(f"새 REA Evidence: {destination.relative_to(ROOT)}")


def analysis_summary():
    evidence = previous("analysis", ".analysis/rea-desktop-analysis.json")
    destination = new_run("summary")
    request = destination / "request.json"
    write_json(request, {"source": {"kind": "inline", "evidence": read_json(evidence)},
                         "view": {"kind": "summary"}})
    result = destination / "summary.json"
    rea_to_file(["inspect-analysis-view", str(request)], result)
    remember("summary", result)
    print(f"새 REA 요약: {result.relative_to(ROOT)}; 기존 docs/analysis/evidence/는 보존했습니다.")


def doctor():
    required, optional = ("task", "python3", "git"), ("rea", "rustc", "cargo", "docker")
    missing = []
    for name in (*required, *optional):
        location = shutil.which(name)
        print(f"{'OK' if location else 'MISSING'}: {name}: {location or '(없음)'}"
              + (" [선택 도구]" if name in optional else " [필수 도구]"))
        if not location and name in required:
            missing.append(name)
    print(f"Python: {sys.version.split()[0]} (UTF-8 파일 입출력 명시)")
    if sys.version_info < (3, 11):
        missing.append("Python 3.11+ (Pen 추출 스크립트 포함)")
    print(f"Rust 제품: {'Cargo.toml 존재' if (ROOT / 'Cargo.toml').exists() else '미구현: 루트 Cargo.toml 없음'}")
    print(f"Pen 분석 입력: {'존재' if (ROOT / 'Pen.app').exists() else '선택 입력 없음'}")
    if missing:
        raise ValueError("필수 도구 없음: " + ", ".join(missing))
    print("OK: 문서·레퍼런스 검사 환경. 선택 도구 누락은 제품 기능 검증 결과가 아닙니다.")


def rust(command):
    if not (ROOT / "Cargo.toml").is_file():
        raise ValueError("Rust 제품 미구현: 루트 Cargo.toml이 없습니다. 이 명령은 성공 처리하지 않습니다.")
    if not shutil.which("cargo"):
        raise ValueError("cargo가 없습니다. Rust toolchain을 준비하세요.")
    args = {"fmt": ["fmt", "--all", "--", "--check"],
            "lint": ["clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
            "test": ["test", "--workspace"], "build": ["build", "--workspace"]}
    run(["cargo", *args[command]])


COMMANDS = {"doctor": doctor, "docs-check": docs_check, "refs-status": refs_status,
            "refs-verify": refs_verify, "refs-clone": refs_clone,
            "analysis-extract": analysis_extract, "analysis-scope": analysis_scope,
            "analysis-rea": analysis_rea, "analysis-summary": analysis_summary}


def main():
    try:
        if len(sys.argv) != 2:
            raise ValueError("이 스크립트는 task <이름>으로 실행하세요.")
        command = sys.argv[1]
        if command.startswith("rust-") and command[5:] in {"fmt", "lint", "test", "build"}:
            rust(command[5:])
        elif command in COMMANDS:
            COMMANDS[command]()
        else:
            raise ValueError(f"알 수 없는 명령: {command}")
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        if isinstance(error, subprocess.CalledProcessError) and error.stderr:
            print(error.stderr.strip(), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
