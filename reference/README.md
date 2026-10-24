# Rust 레퍼런스 프로젝트

확인일: 2026-10-20. 사용자가 지정한 세 저장소를 기본 브랜치 `main`의 shallow clone(`--depth 1`)으로 가져왔다. 각 폴더는 독립된 Git 저장소이며, WorkAnything의 의존성으로 연결하지 않았다. 원본 checkout은 수정하지 않았고 설치·빌드·앱 실행은 하지 않았다.

현재 원격 주소, 정확한 commit, 서브모듈 상태는 [sources.lock.json](sources.lock.json)에 기록했다. 아래 내용은 이 checkout의 manifest·문서·선별 소스에 대한 초입 조사다. 실행 성능이나 협업 완성도를 검증한 결과는 아니다.

2026-10-21 후속 [오브젝트·확장 구조 조사](../docs/research/object-model-and-extensions.md)에서는 FigCraft의 실제 WASM widget, Desigma의 browser panel plugin, OpenPencil/Jian의 typed 모델·협업 제한을 더 자세히 확인했다. 이 후속 조사도 읽기 전용 소스·공식 문서 조사이며 실행 검증은 아니다.

## 가져온 저장소

| 프로젝트 | 로컬 경로 | 고정한 commit | 확인한 구성 |
| --- | --- | --- | --- |
| [FigCraft](https://github.com/storytold/figcraft) | [figcraft/](figcraft/) | `594dc8c6cf50a03b6d88abce877794f286f759b9` | Rust workspace, egui/eframe UI, tiny-skia CPU 캔버스, CLI·MCP·협업 모듈 |
| [Desigma](https://github.com/deepfounder-ai/desigma) | [desigma/](desigma/) | `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | Rust workspace, egui/eframe UI, tiny-skia CPU 및 별도 wgpu 렌더러, MCP |
| [OpenPencil](https://github.com/ZSeven-W/openpencil) | [openpencil/](openpencil/) | `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | Rust editor/core/hosts, native Skia, WASM·CanvasKit 웹 구성, CLI·MCP·skills·협업 모듈 |

OpenPencil의 현재 소스는 Rust 제품이다. 과거 TypeScript 에디터를 현재 구조로 설명하지 않는다. [현재 AGENTS.md](openpencil/AGENTS.md), [workspace manifest](openpencil/Cargo.toml)와 실제 `crates/`를 기준으로 확인했다.

## FigCraft에서 먼저 읽을 곳

| 경로 | WorkAnything에 참고할 내용 |
| --- | --- |
| [crates/doc/src/node.rs](figcraft/crates/doc/src/node.rs) | 노드의 공통 속성과 디자인별 데이터 |
| [crates/engine/src/lib.rs](figcraft/crates/engine/src/lib.rs) | `Session::execute` 명령·undo·실패 rollback 경계 |
| [crates/mcp/src/backend.rs](figcraft/crates/mcp/src/backend.rs) | headless engine과 열린 데스크톱 연결을 추상화 |
| [crates/collab/](figcraft/crates/collab/), [crates/collab-net/](figcraft/crates/collab-net/), [apps/figcraft-server/](figcraft/apps/figcraft-server/) | 문서 변경, WebSocket 전송, 서버 저장의 분리 |
| [crates/ui-egui/src/canvas.rs](figcraft/crates/ui-egui/src/canvas.rs), [crates/render/src/lib.rs](figcraft/crates/render/src/lib.rs) | 뷰포트·입력과 실제 문서 렌더링의 경계 |

UI·CLI·MCP에서 같은 engine session을 호출하는 소스를 확인했다. 협업은 서버 순서에 따른 변경 처리와 optimistic client, 재연결을 다루는 코드가 있다. 이를 Automerge/Yjs 기반이라고 단정하지 않는다. eframe 창에 wgpu를 쓰더라도 조사한 문서 캔버스 픽셀 생성은 tiny-skia CPU 경로다.

## Desigma에서 먼저 읽을 곳

| 경로 | WorkAnything에 참고할 내용 |
| --- | --- |
| [crates/desigma-doc/src/node.rs](desigma/crates/desigma-doc/src/node.rs) | Frame·Sticky·Connector·Table·CodeBlock 등 디자인/보드 노드 |
| [crates/desigma-engine/src/edit.rs](desigma/crates/desigma-engine/src/edit.rs) | 드래그 중 변경을 하나의 undo 단위로 확정 |
| [crates/desigma-app/src/canvas/](desigma/crates/desigma-app/src/canvas/) | Pan·Move·Resize·Rotate 등 입력 상태 |
| [crates/desigma-render/](desigma/crates/desigma-render/), [crates/desigma-gpu/](desigma/crates/desigma-gpu/) | CPU tile cache·viewport와 별도 GPU renderer 경계 |
| [crates/desigma-mcp/src/server.rs](desigma/crates/desigma-mcp/src/server.rs) | 파일·문서 단위 agent 도구와 세션 |

MCP는 격리된 문서 세션을 편집하고 저장하는 구조이며 열린 데스크톱 에디터에 붙는 방식은 미지원으로 명시되어 있다. 앱 실행 인자와 screenshot 옵션은 있지만 이를 범용 문서 CRUD CLI와 동일시하지 않는다. 보드 투표 모델은 [session.rs](desigma/crates/desigma-doc/src/session.rs)에서 single-user라고 설명한다. 댓글·투표가 있다는 이유로 다인 실시간 협업을 지원한다고 판단하지 않는다.

## OpenPencil에서 먼저 읽을 곳

| 경로 | WorkAnything에 참고할 내용 |
| --- | --- |
| [op-editor-core/src/command.rs](openpencil/crates/op-editor-core/src/command.rs), [state.rs](openpencil/crates/op-editor-core/src/state.rs) | `EditorCommand`와 공통 `EditorState` |
| [op-host-native/](openpencil/crates/op-host-native/), [op-host-web/](openpencil/crates/op-host-web/) | native Skia와 웹 호스트의 분리 |
| [op-cli/](openpencil/crates/op-cli/), [op-mcp/](openpencil/crates/op-mcp/) | CLI·MCP 계약과 host 연결 |
| [op-ai-skills/](openpencil/crates/op-ai-skills/) | skill metadata 읽기·조합·예산 관리 |
| [op-collab/](openpencil/crates/op-collab/), [op-collab-host/](openpencil/crates/op-collab-host/) | transport 없는 프로토콜과 owner/guest 실행 상태 |

렌더링 기반 `vendor/jian`, 창 처리 기반 `vendor/casement`, 에이전트 기반 `vendor/agent`는 부모가 고정한 commit으로 초기화했다. 이들은 [`.gitmodules`](openpencil/.gitmodules)에 선언된 공개 저장소다.

협업 프로토콜·host 코드는 존재하지만 [op-collab README](openpencil/crates/op-collab/README.md)는 production ticket issuer/provider와 실제 두 장치 검증을 별도 조건으로 설명한다. 로컬 clone만으로 production 협업이 동작한다고 보장하지 않는다. [crates/CLAUDE.md](openpencil/crates/CLAUDE.md)는 과거 경로가 남은 부분을 경고하므로 실제 파일과 함께 읽는다.

## 라이선스 파일의 구분

| 프로젝트 | 루트 선언 | 별도로 확인할 파일 |
| --- | --- | --- |
| FigCraft | `MIT OR Apache-2.0` | [LICENSE-MIT](figcraft/LICENSE-MIT), [LICENSE-APACHE](figcraft/LICENSE-APACHE), [NOTICE](figcraft/NOTICE), 별도 [브랜드 자산 조건](figcraft/docs/brand/LICENSE-brand.txt) |
| Desigma | `MIT OR Apache-2.0` | [LICENSE-MIT](desigma/LICENSE-MIT), [LICENSE-APACHE](desigma/LICENSE-APACHE), [아이콘 라이선스](desigma/crates/desigma-app/assets/icons/lucide/LICENSE) |
| OpenPencil | `MIT` | [LICENSE](openpencil/LICENSE), [op-auth-bridge NOTICE](openpencil/crates/op-auth-bridge/NOTICE), 각 vendor의 라이선스 |

OpenPencil의 `op-auth-bridge/prebuilt/`는 NOTICE에서 별도 출처의 private artifact로 구분한다. 루트 라이선스 하나가 모든 브랜드·자산·vendor·prebuilt 파일을 포괄한다고 취급하지 않는다. 현재는 구조 참고용 checkout이며 우리 제품 코드로 가져온 파일은 없다.

## 활용 순서

1. **공통 명령과 자동화:** FigCraft의 Session과 MCP backend를 먼저 비교한다.
2. **노드·보드·입력:** Desigma의 노드 종류와 edit transaction을 비교한다.
3. **Rust 호스트·CLI·skills 분리:** OpenPencil의 core/host/MCP 경계를 비교한다.
4. **협업:** FigCraft와 OpenPencil의 서버·owner/guest 모델을 비교하고, 우리 오프라인 편집 요구와 맞는지 검증한다.
5. **상호작용 웹 프레임:** 세 프로젝트의 디자인 캔버스 구조만으로 해결됐다고 보지 않고, 브라우저 합성 실험을 별도로 진행한다.

현재 [Tauri·native UI 후보](../docs/design/architecture.md)를 자동으로 확정하거나 변경하지 않는다. [노드·창 후보 목록](../docs/design/canvas-node-catalog.md)의 요구를 놓고 비교할 자료로 사용한다.

## checkout 관리

루트에서 `task refs:status`로 상태를 보고 `task refs:verify`로 lock과 비교한다. 누락된 checkout은 `task refs:clone`으로 고정 commit과 서브모듈을 복원한다. 이 task는 기존 dirty·commit·origin 불일치를 발견하면 멈추며 자동 reset하지 않는다. 미클론 checkout은 로컬 검증에서 SKIP으로 표시한다.

각 프로젝트의 `.git`은 유지한다. WorkAnything의 루트 `.gitignore`는 세 checkout 폴더만 제외하며, 이 안내와 `sources.lock.json`은 보존한다. 따라서 앞으로 WorkAnything을 Git으로 관리하더라도 참조 저장소 전체를 실수로 포함하지 않게 한다.

shallow clone에는 과거 전체 이력이 없다. 이력이 필요할 때 해당 저장소에서 `git fetch --unshallow`를 사용한다. 업데이트할 때는 변경사항을 확인하고, 검토한 commit과 이 인덱스를 함께 갱신한다. 자동 업데이트는 설정하지 않았다.
