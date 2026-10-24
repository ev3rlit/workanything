#!/usr/bin/env python3
"""Product tasks. Use argument arrays and repository-local dependency caches."""
from __future__ import annotations

import json
import os
import re
import shlex
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "apps/web"


def environment():
    result = os.environ.copy()
    result["CARGO_HOME"] = str(ROOT / ".cache/cargo")
    result["npm_config_cache"] = str(ROOT / ".cache/npm")
    return result


def run(args, cwd=ROOT, *, echo=True):
    command = [str(value) for value in args]
    # Resolve npm.cmd on Windows without creating a shell command string.
    command[0] = shutil.which(command[0]) or command[0]
    if echo:
        print("+ " + shlex.join(command), flush=True, file=sys.stderr)
    subprocess.run(command, cwd=cwd, env=environment(), check=True, shell=False)


def web_script(name, *, optional=False):
    manifest = WEB / "package.json"
    if not manifest.is_file():
        raise ValueError("apps/web/package.json이 없습니다.")
    scripts = json.loads(manifest.read_text(encoding="utf-8")).get("scripts", {})
    if name not in scripts:
        if optional:
            print(f"SKIP: 웹 {name} script 없음 (해당 검증을 통과한 것은 아닙니다.)")
            return
        raise ValueError(f"웹 {name} script가 없습니다.")
    run(["npm", "run", name], cwd=WEB)


def dependencies(which="all"):
    if which in {"all", "rust"}:
        run(["cargo", "fetch"])
    if which in {"all", "web"}:
        run(["npm", "ci" if (ROOT / "package-lock.json").exists() else "install"])


def validate(name):
    commands = {
        "fmt": ["fmt", "--all", "--", "--check"],
        "format": ["fmt", "--all"],
        "lint": ["clippy", "--workspace", "--all-targets", "--", "-D", "warnings"],
        "test": ["test", "--workspace"],
        "build": ["build", "--workspace"],
        "release": ["build", "--workspace", "--release"],
    }
    run(["cargo", *commands[name]])
    if name in {"fmt", "format"}:
        scripts = json.loads((ROOT / "package.json").read_text(encoding="utf-8")).get("scripts", {})
        candidates = ["fmt"] if name == "fmt" else ["fmt:fix", "fmt:write"]
        available = next((script for script in candidates if script in scripts), None)
        if available:
            run(["npm", "run", available])
        else:
            web_script("fmt" if name == "fmt" else "fmt:fix", optional=True)
    else:
        web_script("build" if name == "release" else name, optional=name == "test")


def server_args(extra):
    return ["--bind", os.environ.get("WA_BIND", "127.0.0.1:4780"),
            "--data-dir", os.environ.get("WA_DATA_DIR", str(ROOT / "var")),
            "--web-dir", os.environ.get("WA_WEB_DIR", str(WEB / "dist")), *extra]


def server(extra):
    run(["cargo", "run", "-p", "wa-server", "--", *server_args(extra)])


def doctor():
    if sys.version_info < (3, 11):
        raise ValueError("Python 3.11 이상이 필요합니다.")
    requirements = [("rustc", (1, 88)), ("node", (22, 13))]
    for name, minimum in requirements:
        result = subprocess.run([name, "--version"], env=environment(), capture_output=True,
                                text=True, encoding="utf-8", check=True)
        print(result.stdout.strip())
        match = re.search(r"(\d+)\.(\d+)", result.stdout)
        if not match or tuple(map(int, match.groups())) < minimum:
            raise ValueError(f"{name} 최소 버전은 {minimum[0]}.{minimum[1]}입니다.")
    run(["cargo", "--version"])
    run(["npm", "--version"])
    for path in [ROOT / "Cargo.toml", ROOT / "package.json", WEB / "package.json"]:
        if not path.is_file():
            raise ValueError(f"제품 manifest가 없습니다: {path.relative_to(ROOT)}")
    print("OK: 제품 빌드 도구 확인. 설치·테스트·협업 검증 결과는 아닙니다.")


def deployment(action, extra):
    args = ["docker", "compose", "-f", "deploy/compose.yml"]
    if action == "deploy:check":
        run([*args, "config", "--quiet"])
        tls_environment = environment()
        tls_environment.setdefault("WA_DOMAIN", "canvas.example.com")
        tls_environment.setdefault("WA_ACME_EMAIL", "admin@example.com")
        subprocess.run([*args, "-f", "deploy/compose.tls.yml", "config", "--quiet"],
                       cwd=ROOT, env=tls_environment, check=True)
        print("OK: Compose·TLS 예제의 설정 구문. image build·daemon 실행·TLS 접속은 별도 검증입니다.")
    elif action == "deploy:build":
        run([*args, "build", *extra])
    elif action == "deploy:up":
        run([*args, "up", "-d", *extra])
    elif action == "deploy:tls":
        run([*args, "-f", "deploy/compose.tls.yml", "up", "-d", *extra])
    elif action == "deploy:stop":
        run([*args, "stop", *extra])
    else:
        raise ValueError(f"알 수 없는 배포 task: {action}")


def development(extra):
    """Run the API and Vite together; terminate both process groups on exit."""
    run(["cargo", "build", "-p", "wa-server"])
    executable = ROOT / "target/debug" / ("wa-server.exe" if os.name == "nt" else "wa-server")
    children = []
    try:
        for args, cwd in [([str(executable), *server_args(extra)], ROOT),
                          (["npm", "run", "dev"], WEB)]:
            children.append(subprocess.Popen(args, cwd=cwd, env=environment(),
                                             start_new_session=os.name != "nt"))
        print(f"앱 http://127.0.0.1:{os.environ.get('WA_DEV_PORT', '5173')} · API http://{os.environ.get('WA_BIND', '127.0.0.1:4780')} · Ctrl+C로 종료", flush=True)
        while all(child.poll() is None for child in children):
            time.sleep(0.3)
        failed = next((child.returncode for child in children if child.returncode), 1)
        raise subprocess.CalledProcessError(failed, "dev child process")
    finally:
        for child in children:
            if child.poll() is None:
                if os.name == "nt":
                    child.terminate()
                else:
                    os.killpg(child.pid, signal.SIGTERM)
        for child in children:
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                if os.name == "nt":
                    child.kill()
                else:
                    os.killpg(child.pid, signal.SIGKILL)
                child.wait()


def main():
    if len(sys.argv) < 2:
        raise ValueError("task <이름>으로 실행하세요.")
    action = sys.argv[1]
    # Task passes raw CLI arguments as environment data, never shell program text.
    extra = [*sys.argv[2:], *shlex.split(os.environ.get("WA_TASK_ARGS", ""))]
    if action == "doctor":
        doctor()
    elif action == "native-register":
        run(["node", "apps/native-host/register.mjs", *extra])
    elif action.startswith("deploy:"):
        deployment(action, extra)
    elif action in {"deps", "deps:rust", "deps:web"}:
        dependencies(action.partition(":")[2] or "all")
    elif action == "deps:web:add":
        if not extra or any(not re.fullmatch(r"(?:@[a-z0-9._-]+/)?[a-z0-9._-]+@\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9._-]+)?", spec) for spec in extra):
            raise ValueError("검토한 package@정확한버전을 지정하세요. 태그·범위·URL·추가 npm 옵션은 받지 않습니다.")
        run(["npm", "install", "--save-exact", "--workspace", "@workanything/web", *extra])
    elif action in {"fmt", "format", "lint", "test", "build", "release"}:
        if extra:
            raise ValueError(f"{action}에는 추가 인자를 받지 않습니다.")
        validate(action)
    elif action in {"server", "run"}:
        if action == "run" and not (WEB / "dist/index.html").is_file():
            raise ValueError("웹 빌드가 없습니다. task build를 먼저 실행하세요.")
        server(extra)
    elif action == "dev":
        development(extra)
    elif action == "web":
        run(["npm", "run", "dev", "--", *extra], cwd=WEB)
    elif action == "ci-record":
        run(["node", ROOT / "scripts/ci/record.mjs", *extra])
    elif action == "rust-build":
        run(["cargo", "build", "--workspace", *extra])
    elif action == "rust-test":
        run(["cargo", "test", *extra] if extra else ["cargo", "test", "--workspace"])
    elif action == "browser-test":
        run(["npm", "run", "test:e2e", "--", *extra])
    elif action == "web-build":
        web_script("build")
    elif action == "web-lint":
        web_script("lint")
    elif action == "web-format-files":
        if not extra or any(not (ROOT / value).resolve().is_relative_to(WEB) or Path(value).suffix not in {".ts", ".tsx", ".css", ".json"} for value in extra):
            raise ValueError("apps/web 아래의 명시적인 ts·tsx·css·json 파일을 지정하세요.")
        run(["npm", "exec", "prettier", "--", "--write", *extra])
    elif action == "client-format-files":
        roots = [WEB, ROOT / "apps/desktop", ROOT / "apps/native-host"]
        if not extra or any(not any((ROOT / value).resolve().is_relative_to(root) for root in roots) or Path(value).suffix not in {".ts", ".tsx", ".js", ".cjs", ".mjs", ".css", ".html", ".json"} for value in extra):
            raise ValueError("보존한 web/desktop/native-host의 명시적인 소스 파일을 지정하세요.")
        run(["npm", "exec", "prettier", "--", "--write", *extra])
    elif action == "rust-format-files":
        roots = [ROOT / "crates", ROOT / "apps/rust-desktop"]
        if not extra or any(not any((ROOT / value).resolve().is_relative_to(root) for root in roots) or Path(value).suffix != ".rs" for value in extra):
            raise ValueError("crates 또는 apps/rust-desktop 아래의 명시적인 Rust 파일을 지정하세요.")
        run(["rustfmt", "--edition", "2021", "--config", "skip_children=true", *extra])
    elif action == "web-test":
        web_script("test")
    elif action == "media-setup":
        run(["python3", ROOT / "scripts/media/setup.py", *extra])
    elif action == "media-lock":
        run(["python3", ROOT / "scripts/media/lock.py", *extra])
    elif action == "server-test":
        run(["cargo", "test", "-p", "wa-server", *extra])
    elif action == "cli":
        try:
            # cargo run repeats program arguments on a nonzero exit, including --token.
            # Compile without user input, then invoke the binary directly.
            run(["cargo", "build", "--quiet", "-p", "wa-cli", "--bin", "wa"], echo=False)
            executable = ROOT / "target/debug" / ("wa.exe" if os.name == "nt" else "wa")
            run([executable, *extra], echo=False)
        except subprocess.CalledProcessError as error:
            # Preserve the CLI exit code and JSON stdout without echoing sensitive arguments.
            raise SystemExit(error.returncode) from None
    elif action in {"backup", "restore", "diagnose"}:
        run(["cargo", "run", "-p", "wa-server", "--", "--data-dir",
             os.environ.get("WA_DATA_DIR", str(ROOT / "var")), action, *extra])
    elif action == "e2e":
        entry = ROOT / f"scripts/tests/{action}.mjs"
        if not entry.is_file():
            raise ValueError(f"{entry.relative_to(ROOT)}가 없습니다. 검증을 성공 처리하지 않습니다.")
        run(["node", entry, *extra])
    else:
        raise ValueError(f"알 수 없는 제품 task: {action}")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit(130)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        raise SystemExit(error.returncode if isinstance(error, subprocess.CalledProcessError) else 1)
