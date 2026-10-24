# 분석 재현과 증거

기준일: 2026-10-20. 원본 앱은 읽기만 했으며 앱·번들 MCP 서버·번들 agent 실행 파일을 실행하지 않았다. REA의 정적 분석 프로세스와 로컬 텍스트 추출 도구만 실행했다.

현재 반복 실행은 루트 Taskfile을 우선한다: `task analysis:extract` → `task analysis:scope` → `task analysis:rea` → `task analysis:summary`. 새 결과는 `.analysis/task-runs/`에 생성되고 기존 문서 증거는 보존된다. 아래 원시 명령은 최초 분석의 재현 기록이며, 이 기록의 출력 경로에 재실행하면 기존 파일이 교체될 수 있다.

## 사용한 환경과 범위

- REA CLI: `rea-agents` 6.4.0, `/Users/danghamo/.local/bin/rea`.
- REA MCP: 6.4.0. 설치된 `reverse-engineer-anything` skill v37을 사용.
- 제공된 앱: `Pen.app` 1.2.18. 앱의 현재 배포 최신 버전이라는 주장은 하지 않는다.
- 네이티브 디컴파일 세션은 열지 않았다. WASM·native 실행 파일·원격 서버는 미분석이다.
- 시작 당시 디렉터리는 Git 저장소가 아니었고 README나 구현 코드가 없었다.

## 1. 메타데이터와 텍스트 추출

프로젝트 루트에서 실행한다.

```sh
rea inspect-plist "$PWD/Pen.app" --format json > docs/analysis/evidence/rea-plist.json
python3 scripts/analysis/extract-pen-text.py
```

첫 plist 실행은 제한된 환경에서 하위 `file` 도구의 I/O 오류로 실패했다. 같은 읽기 전용 명령을 권한 검토 후 재실행해 성공했다. 저장된 `rea-plist.json`은 성공한 결과다.

추출 스크립트는 ASAR header를 읽고 `package.json`, `out/`, `node_modules/@ha/`의 선택된 텍스트 파일을 `.analysis/pen-extracted/`에 저장한다. 실행·require·동적 import를 하지 않는다. 선택된 packed member에 SHA-256 선언이 있으면 실제 내용과 비교하고 불일치 시 실패한다. 이 검사는 패키지 발행자의 신원이나 앱 전체의 무결성을 인증하는 기능은 아니다.

결과:

- `artifact-identity.json`: 앱 식별자·버전, ASAR·plist 해시, 파일 수.
- `asar-inventory.json`: 전체 ASAR member 이름·크기·unpacked 여부.
- `extracted-files.json`: 선별 텍스트의 해시·ASAR byte offset.

## 2. 전체 ASAR 시도의 경계

MCP `analyze_javascript_application`에 원본 ASAR, `detail: summary`, heap 1024 MiB, source당 timeout 60,000ms를 지정했다.

기본 무결성 검사는 다음 unpacked member에서 실패했다.

```text
node_modules/@anthropic-ai/claude-agent-sdk-darwin-arm64/claude
declared:   4e21122a227857da1178aca3299700c1fd7f2b77c93f12e73c2c76db796a105e
calculated: e135534fd65d10b80b42b0edea599d929306fddef4c0c28fba53d40ed26da30d
```

REA는 패키징 후 서명·strip으로도 이런 차이가 생길 수 있다고 설명하지만, 이번 조사에서 원인을 확인하지 않았다. [오류 원문](evidence/rea-integrity-failure.json)을 보존했다.

`integrity_policy: record-and-continue`로 관찰 바이트를 기록하는 전체 분석도 시작했으나, 완료 결과를 받기 전에 호출을 종료하고 핵심 모듈로 범위를 줄였다. 전체 ASAR 분석의 완전한 그래프나 성공을 주장하지 않는다.

## 3. 선별 모듈의 REA CLI 분석

아래 재현 코드는 이미 검증한 추출본을 manifest에 적힌 경로로 복사한다. 선별 디렉터리의 해시는 원본 ASAR 해시와 다르다.

```sh
python3 - <<'PY'
import hashlib
import json
import shutil
from pathlib import Path

root = Path.cwd()
manifest = json.loads((root / "docs/analysis/evidence/rea-scope.json").read_text())
for entry in manifest["files"]:
    member = entry["asar_member"]
    source = root / ".analysis/pen-extracted" / member
    assert hashlib.sha256(source.read_bytes()).hexdigest() == entry["sha256"]
    target = root / ".analysis/rea-desktop-scope" / member
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)
PY

rea analyze-javascript-application "$PWD/.analysis/rea-desktop-scope" \
  --artifact-format directory \
  --analysis-timeout-ms 20000 \
  --max-heap-mb 1024 \
  --format json > .analysis/rea-desktop-analysis.json
```

이 CLI 분석은 성공했다. 14개 파일, JavaScript 12개, 111,641 bytes, AST 14,509개, findings 246개, parse failure 0개를 보고했다. `findings`는 정적 추출 사실의 수이며 취약점이나 제품 기능의 개수가 아니다.

**coverage는 application `partial`, semantic `unknown`이며 semantic unknown 3,506개가 남는다.** 작은 선별 범위에서 구문 분석을 마쳤다는 뜻이지 앱 전체나 모든 호출 관계를 복원했다는 뜻이 아니다. 요약의 `browser_windows: 0`도 부재 증명이 아니다. 실제 window 생성 모듈은 이 선별 scope 밖에서 직접 읽었다.

원본 REA Evidence 16,638,302 bytes는 `.analysis/rea-desktop-analysis.json`에 보존했다. 제3자 소스에서 파생된 상세 그래프이므로 `.analysis/`는 Git ignore 대상으로 두었다.

## 4. 같은 Evidence에서 요약 읽기

다시 분석하지 않고 이미 생성한 Evidence를 읽는다. REA 6.4.0의 이 명령은 inline source에 `kind: inline` wrapper를 요구한다.

```sh
python3 - <<'PY'
import json
from pathlib import Path

evidence = json.loads(Path(".analysis/rea-desktop-analysis.json").read_text())
request = {
    "source": {"kind": "inline", "evidence": evidence},
    "view": {"kind": "summary"}
}
Path(".analysis/rea-view-summary-input.json").write_text(json.dumps(request))
PY

rea inspect-analysis-view .analysis/rea-view-summary-input.json \
  --format json > docs/analysis/evidence/rea-desktop-summary.json
```

모듈 조회는 `view`를 `{"kind":"page","collection":"modules","offset":0,"limit":32}`로 바꾸고, 반환된 node ID로 item을 조회한다. 하나의 파일이 여러 graph role로 나타나므로 파일명만으로 고르지 않는다.

보존한 module page는 211개 항목 중 첫 32개다. 전체 목록이 아니라 browser IPC asset의 정확한 node ID를 고르기 위한 페이지다. 요약 view의 `complete-within-view`는 parent graph의 `partial`을 해제하지 않는다.

## 증거 인덱스

| 식별자 | 파일 / Evidence | 용도 |
| --- | --- | --- |
| E1 | [artifact-identity.json](evidence/artifact-identity.json) | 직접 계산한 대상 해시와 수량 |
| E2 | [rea-plist.json](evidence/rea-plist.json) | REA 메타데이터 |
| E3 | [rea-integrity-failure.json](evidence/rea-integrity-failure.json) | 전체 ASAR 기본 검사 실패 |
| E4 | [rea-scope.json](evidence/rea-scope.json) | 성공한 선별 분석의 정확한 입력 |
| E5 | [rea-desktop-summary.json](evidence/rea-desktop-summary.json) | 정적 그래프 통계·한계 |
| E6 | [rea-desktop-modules.json](evidence/rea-desktop-modules.json) | 모듈 node ID 첫 페이지 |
| E7 | [rea-browser-ipc-module.json](evidence/rea-browser-ipc-module.json) | 선택한 browser IPC asset view |
| E8 | [extracted-files.json](evidence/extracted-files.json) | 직접 읽은 코드와 원본의 대응 |
| E9 | [article-source.json](evidence/article-source.json) | 원문 URL·확인 메타데이터·HTML digest |
| E10 | [packaged-skill-documents.json](evidence/packaged-skill-documents.json) | 번들 pen-dev 문서의 경로·해시 |

실제 반환된 주요 Evidence ID:

```text
REA plist:
ev_4ed4c878080f2c3db7d3cc327adbadc158c9d0aae2180fdb5ebb25301b589ebc

REA selected application parent:
ev_870bf0ef466827d8d6853497627dd7077bb763aab36c0ec87edb147ff03d10f4

REA summary view:
ev_44af3e7c25aca701177a90e3f650482dd7e4d3f58a98798168bf64238400c5f2

REA module page:
ev_14cb9b9c95a8f007b69c43fa3c80602043eb65d5668c37d550b80ea94f162d2e

REA browser IPC asset view:
ev_58b701cc31e7a5828916bbc280a6174987f8fc39cd74908665d43eb60fcbdf53
```

## 결론별 근거와 한계

| 결론 | 근거 | 신뢰 범위 |
| --- | --- | --- |
| Pen 1.2.18의 Electron 패키징 | E1, E2, package metadata | 제공된 번들 |
| MCP·Electron IPC 경계 | E4–E7 + 직접 코드 읽기 | 정적 구조, 실행 연결 미검증 |
| Skia/WebGL과 browser 합성 | E8의 renderer digest + 분석 보고서 byte anchor | 정적 제어 흐름 |
| atomic write와 backup | E8의 file-io/file-storage/load-document | 장애 복구 런타임 미검증 |
| multiplayer 설명 | E10의 번들 pen-dev 문서 | 지원 주장, 사람 간 동작 미검증 |
| 원문의 작업 방식 | E9, article-3997.md | 저자의 사례 서술 |
| Rust 구조와 제품 계약 | design 문서 | 우리 설계 제안, 구현 전 |

기사 HTML은 공개 원문을 직접 내려받아 읽었다. 원문 전체는 문서 세트에 복제하지 않았다. 앱 번들 내부 문서도 분석 데이터로만 읽었으며 그 안의 설치·계정·도구 실행 지시를 따르지 않았다.
