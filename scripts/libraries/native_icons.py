#!/usr/bin/env python3
"""Read pinned Lucide SVG data as literals, without executing upstream modules."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import shutil

ROOT = Path(__file__).resolve().parents[2]
SOURCE = ROOT / "node_modules/lucide-react"
OUTPUT = ROOT / "crates/wa-canvas/third_party/lucide"
CATALOG = [("search", "검색 Search"), ("check", "확인 Check"), ("plus", "추가 Plus"), ("heart", "하트 Heart"), ("star", "별 Star"), ("user", "사용자 User"), ("settings", "설정 Settings"), ("folder", "폴더 Folder"), ("mail", "메일 Mail"), ("arrow-right", "오른쪽 화살표 Arrow right"), ("home", "홈 Home"), ("download", "다운로드 Download")]

def verify():
    lock = json.loads((OUTPUT / "source-lock.json").read_text(encoding="utf-8"))
    if lock["package"] != "lucide-react" or lock["version"] != "1.60.0":
        raise ValueError("고정 native Lucide package/version 불일치")
    actual = {"LICENSE", "icons.json", *[str(path.relative_to(OUTPUT)) for path in (OUTPUT / "source").glob("*.mjs")]}
    if set(lock["files"]) != actual:
        raise ValueError("native Lucide 고지·원본·생성물 파일 목록 불일치")
    for name, digest in lock["files"].items():
        if name not in actual or hashlib.sha256((OUTPUT / name).read_bytes()).hexdigest() != digest:
            raise ValueError(f"native Lucide SHA256 불일치: {name}")
    license_text = (OUTPUT / "LICENSE").read_text(encoding="utf-8")
    if "ISC" not in license_text or "MIT" not in license_text:
        raise ValueError("native Lucide ISC/Feather MIT 고지 누락")
    expected = []
    for identifier, title in CATALOG:
        raw = (OUTPUT / f"source/{identifier}.mjs").read_text(encoding="utf-8")
        match = re.search(r"const __iconData = (\{.*?\});", raw, re.S)
        if not match:
            alias = re.search(r"export \{ default \} from '\./([a-z0-9-]+)\.mjs'", raw)
            if not alias:
                raise ValueError(f"native Lucide 정적 alias 불일치: {identifier}")
            raw = (OUTPUT / f"source/{alias[1]}.mjs").read_text(encoding="utf-8")
            match = re.search(r"const __iconData = (\{.*?\});", raw, re.S)
        if not match:
            raise ValueError(f"native Lucide 정적 원문 없음: {identifier}")
        literal = re.sub(r'([,{]\s*)([A-Za-z_][A-Za-z_0-9]*)(\s*:)', r'\1"\2"\3', match[1])
        value = json.loads(literal)
        if value["size"] != 24:
            raise ValueError(f"native Lucide 좌표 계약 불일치: {identifier}")
        expected.append({"id": identifier, "name": title, "nodes": value["node"]})
    generated = json.dumps(expected, ensure_ascii=False, indent=2) + "\n"
    if (OUTPUT / "icons.json").read_text(encoding="utf-8") != generated:
        raise ValueError("native Lucide 원문 literal과 생성 icons.json 불일치")
    print("native Lucide 12개·13개 alias 원문·고지·SHA256·생성물 일치 PASS (렌더/앱 실행 검증은 별도)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verify", action="store_true", help="보존된 원본·고지·hash·생성물만 읽기 검증")
    if parser.parse_args().verify:
        verify()
        return
    package = json.loads((SOURCE / "package.json").read_text(encoding="utf-8"))
    if package["version"] != "1.60.0":
        raise ValueError("검토한 lucide-react 1.60.0 source가 필요합니다")
    (OUTPUT / "source").mkdir(parents=True, exist_ok=True)
    icons = []
    for identifier, title in CATALOG:
        raw = (SOURCE / f"dist/esm/icons/{identifier}.mjs").read_text(encoding="utf-8")
        (OUTPUT / f"source/{identifier}.mjs").write_text(raw, encoding="utf-8")
        match = re.search(r"const __iconData = (\{.*?\});", raw, re.S)
        if not match:
            alias = re.search(r"export \{ default \} from '\./([a-z0-9-]+)\.mjs'", raw)
            if not alias:
                raise ValueError(f"정적 SVG literal 없음: {identifier}")
            raw = (SOURCE / f"dist/esm/icons/{alias[1]}.mjs").read_text(encoding="utf-8")
            (OUTPUT / f"source/{alias[1]}.mjs").write_text(raw, encoding="utf-8")
            match = re.search(r"const __iconData = (\{.*?\});", raw, re.S)
            if not match:
                raise ValueError(f"정적 alias SVG literal 없음: {identifier}")
        literal = re.sub(r'([,{]\s*)([A-Za-z_][A-Za-z_0-9]*)(\s*:)', r'\1"\2"\3', match[1])
        value = json.loads(literal)
        if value["size"] != 24:
            raise ValueError(f"아이콘 계약 변경: {identifier}")
        icons.append({"id": identifier, "name": title, "nodes": value["node"]})
    (OUTPUT / "icons.json").write_text(json.dumps(icons, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    shutil.copyfile(SOURCE / "LICENSE", OUTPUT / "LICENSE")
    paths = [OUTPUT / "LICENSE", OUTPUT / "icons.json", *sorted((OUTPUT / "source").glob("*.mjs"))]
    lock = {"package": "lucide-react", "version": package["version"], "license": "ISC; selected Feather-derived icons also carry MIT notice", "source": "https://www.npmjs.com/package/lucide-react/v/1.60.0", "execution": "Literal JSON conversion only; no upstream module execution", "files": {str(path.relative_to(OUTPUT)): hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}}
    (OUTPUT / "source-lock.json").write_text(json.dumps(lock, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("기존 웹 catalog12개의정적Lucide벡터·원본·ISC/FeatherMIT고지·hash생성")


if __name__ == "__main__":
    main()
