#!/usr/bin/env python3
"""Package the independent Rust desktop without copying the React/Electron app."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import platform
import plistlib
import secrets
import shutil
import subprocess
import time
from datetime import datetime, timezone

ROOT=Path(__file__).resolve().parents[2]
BINARIES=["wa-desktop","wa-server","wa","wa-script-worker","wa-material-worker"]

def source_hashes():
    files=[ROOT/"Cargo.toml",ROOT/"Cargo.lock",ROOT/"apps/rust-desktop/Cargo.toml",Path(__file__).resolve(),ROOT/"apps/rust-desktop/PACKAGE.md"]
    for folder in ["crates","apps/rust-desktop/src","apps/web/public/libraries"]:
        files.extend(path for path in (ROOT/folder).rglob("*") if path.is_file() and "target" not in path.parts and path.name!=".DS_Store")
    return {str(path.relative_to(ROOT)):hashlib.sha256(path.read_bytes()).hexdigest() for path in sorted(set(files))}

def main():
    env=os.environ.copy();env["CARGO_HOME"]=str(ROOT/".cache/cargo")
    stamp=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")+"-"+secrets.token_hex(4)
    evidence=ROOT/".analysis/task-runs"/f"rust-package-{stamp}"
    evidence.mkdir(parents=True)
    sources=source_hashes()
    frozen=evidence/"source"
    for relative,expected in sources.items():
        target=frozen/relative
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(ROOT/relative,target)
        if hashlib.sha256(target.read_bytes()).hexdigest()!=expected:
            raise RuntimeError(f"소스 복사 중 파일이 바뀌었습니다: {relative}")
    if source_hashes()!=sources:
        raise RuntimeError("소스 복사 중 workspace가 바뀌었습니다. 다시 실행하세요.")
    env["CARGO_TARGET_DIR"]=str(ROOT/"target")
    command=["cargo","build","--release","--locked","-p","wa-desktop","-p","wa-server","-p","wa-cli","-p","wa-canvas","-p","wa-material","--bins"]
    print(f"빌드 로그: {evidence/'build.log'}",flush=True)
    began=time.monotonic()
    with (evidence/"build.log").open("w",encoding="utf-8") as log:
        build=subprocess.run(command,cwd=frozen,env=env,stdout=log,stderr=subprocess.STDOUT)
    after=source_hashes()
    changed=sorted(path for path in sources.keys()|after.keys() if sources.get(path)!=after.get(path))
    frozen_after={relative:hashlib.sha256((frozen/relative).read_bytes()).hexdigest() for relative in sources}
    build_report={"command":command,"cwd":str(frozen.relative_to(ROOT)),"exitCode":build.returncode,"elapsedSeconds":time.monotonic()-began,"sourcesStableAcrossBuild":frozen_after==sources,"checkoutChangesDuringBuild":changed,"beforeSourceSha256":sources,"afterFrozenSourceSha256":frozen_after}
    (evidence/"build.json").write_text(json.dumps(build_report,ensure_ascii=False,indent=2),encoding="utf-8")
    if build.returncode:
        raise RuntimeError(f"Rust release 빌드 실패: {evidence/'build.log'}")
    if frozen_after!=sources:
        raise RuntimeError("빌드 중 고정 소스가 바뀌었습니다. 이 결과는 패키징하지 않습니다.")
    output=ROOT/"apps/rust-desktop/dist"/stamp
    output.mkdir(parents=True)
    mac=platform.system()=="Darwin"
    app=output/"WorkAnything Rust.app" if mac else output/"workanything-rust"
    binary_dir=app/"Contents/MacOS" if mac else app/"bin"
    resources=app/"Contents/Resources" if mac else app/"share"
    binary_dir.mkdir(parents=True);resources.mkdir(parents=True)
    manifest={"builtAt":stamp,"platform":platform.platform(),"architecture":platform.machine(),"binaries":{},"reactElectronRequired":False,"notarized":False}
    manifest["sourceSha256"]=sources
    manifest["buildEvidence"]=str(evidence.relative_to(ROOT))
    manifest["rustc"]=subprocess.check_output(["rustc","--version"],text=True).strip()
    for name in BINARIES:
        suffix=".exe" if platform.system()=="Windows" else ""
        source=ROOT/"target/release"/(name+suffix)
        shutil.copy2(source,binary_dir/(name+suffix))
        manifest["binaries"][name]=hashlib.sha256(source.read_bytes()).hexdigest()
    if mac:
        with (app/"Contents/Info.plist").open("wb") as f:
            plistlib.dump({"CFBundleIdentifier":"dev.workanything.rust","CFBundleExecutable":"wa-desktop","CFBundleName":"WorkAnything Rust","CFBundleVersion":"0.1.0","CFBundleShortVersionString":"0.1.0","CFBundlePackageType":"APPL","NSHighResolutionCapable":True,"NSLocalNetworkUsageDescription":"사용자가 지정한 자체 협업 서버와 내 기기의 실행 서비스에 연결합니다."},f)
    # Package only the reviewed library data; upstream source/licenses remain intact.
    library=frozen/"apps/web/public/libraries"
    if library.exists():shutil.copytree(library,resources/"libraries")
    shutil.copy2(frozen/"Cargo.lock",resources/"Cargo.lock")
    shutil.copy2(frozen/"apps/rust-desktop/PACKAGE.md",resources/"README.md")
    for crate in ["wa-canvas", "wa-webview"]:
        third_party=frozen/f"crates/{crate}/third_party"
        if third_party.exists():shutil.copytree(third_party,resources/f"third-party-source/{crate}")
    metadata=json.loads(subprocess.check_output(["cargo","metadata","--format-version","1","--locked"],cwd=frozen,env=env))
    notices=resources/"licenses";notices.mkdir()
    licenses=[]
    for package in metadata["packages"]:
        name=f"{package['name']}-{package['version']}"
        licenses.append({"name":package["name"],"version":package["version"],"license":package.get("license"),"repository":package.get("repository")})
        base=Path(package["manifest_path"]).parent
        files={p for glob in ["LICENSE*","NOTICE*","COPYING*"] for p in base.glob(glob) if p.is_file()}
        if package.get("license_file"):files.add(base/package["license_file"])
        if files:
            dest=notices/name;dest.mkdir()
            for file in files:
                if file.is_file():shutil.copy2(file,dest/file.name)
        if package.get("license") and "MPL" in package["license"]:
            caches=list((ROOT/".cache/cargo/registry/cache").glob(f"*/{name}.crate"))
            if caches:
                source=resources/"third-party-source";source.mkdir(exist_ok=True);shutil.copy2(caches[0],source/caches[0].name)
    (resources/"dependencies.json").write_text(json.dumps(licenses,ensure_ascii=False,indent=2),encoding="utf-8")
    if mac:
        libraries={}
        for name in BINARIES:
            linkage=subprocess.check_output(["otool","-L",str(binary_dir/name)],text=True)
            libraries[name]=linkage.splitlines()[1:]
            for line in libraries[name]:
                dependency=line.strip().split(" (",1)[0]
                if not dependency.startswith(("/usr/lib/","/System/Library/")):
                    raise RuntimeError(f"패키지에 포함되지 않은 비시스템 라이브러리: {name}: {dependency}")
        manifest["dynamicLibraries"]=libraries
        subprocess.run(["codesign","--force","--deep","--sign","-",str(app)],check=True)
        subprocess.run(["codesign","--verify","--deep","--strict",str(app)],check=True)
        manifest["signing"]="ad-hoc; not notarized"
    manifest["buildBinaries"]=manifest["binaries"]
    manifest["binaries"]={name:hashlib.sha256((binary_dir/(name+(".exe" if platform.system()=="Windows" else ""))).read_bytes()).hexdigest() for name in BINARIES}
    (output/"manifest.json").write_text(json.dumps(manifest,ensure_ascii=False,indent=2),encoding="utf-8")
    (evidence/"package.json").write_text(json.dumps({"status":"packaged","app":str(app.relative_to(ROOT)),"manifest":str((output/"manifest.json").relative_to(ROOT)),"manifestSha256":hashlib.sha256((output/"manifest.json").read_bytes()).hexdigest()},ensure_ascii=False,indent=2),encoding="utf-8")
    print(json.dumps({"app":str(app),"manifest":str(output/"manifest.json")},ensure_ascii=False,indent=2))

if __name__=="__main__":main()
