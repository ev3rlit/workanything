# 도킹 레이아웃의 현재 소스와 참고 근거

확인일: 2026-10-24. 범위: **로컬 소스·문서의 정적 확인**. 새 도킹 제품 구현, 외부 라이브러리 조사·선정, Unity/Warp 실행 관찰은 수행하지 않았다.

이 문서는 착수 전 정적 조사 기록이다. 이후 React 개인 도킹 구현·FlexLayout 선정과 새 브라우저 근거는 [구현 기록](implementation.md)에서 구분해 관리한다.

## 1. 원자료와 결정

- 사용자 요구: 탭을 끌어 오른쪽 2열 또는 4분할로 배치하고, 여러 캔버스와 속성을 원하는 위치에서 사용한다.
- 후속 결정: 도킹과 VS Code 같은 IDE 기능은 피처 폴더를 분리하며 도킹을 우선한다.
- [개인 작업 계약](../../design/react-personal-workspace.md): 로그인 없는 지속 가능한 개인 저장과 명시적 팀 공유, 계정/서버 전환의 보존 경계.
- [오브젝트 UX 평가](../../design/object-ux-review.md): 실제 화면·입력·상태별 평가와 개선 후 재검증.
- [기존 Rust 도킹 기록](../../design/rust-dock-layout.md): 보존하는 Rust 앱의 배치·개인 저장·복구 설계. React 구현의 완료 근거로 사용하지 않는다.

## 2. 현재 WorkAnything 소스

| 경로 | 이번에 확인한 사실 | 새 기능에 적용할 점 |
| --- | --- | --- |
| [App.tsx](../../../apps/web/src/App.tsx), `Editor` | 캔버스별 `DocumentSession` 생성·정리, 선택 상태, 좌측 탐색·중앙 `CanvasView`·우측 `Inspector`를 한 편집기에서 관리 | 보기 이동과 문서 세션 수명의 분리, 활성 문맥에 따른 속성 연결 |
| [PersonalWorkspace.tsx](../../../apps/web/src/PersonalWorkspace.tsx) | 개인 프로젝트·캔버스 목록과 현재 `canvas` 선택을 관리 | 여러 열린 캔버스와 활성 보기 상태를 표현할 구조 필요 |
| [CanvasView.tsx](../../../apps/web/src/CanvasView.tsx) | 카메라·도구·본문 편집 상태와 영역 크기 관찰, 캔버스 ID 기준 개인 카메라 저장, 선택 presence 전송 | 분할 크기 반영, 다중 보기의 저장 키·초점·presence 충돌 방지 |
| [document.ts](../../../apps/web/src/document.ts), `DocumentSession` | Y.Doc·UndoManager·awareness·저장소·연결 수명 소유 | 패널 재배치가 정본·저장·동기화를 중복 생성하거나 폐기하지 않도록 통합 |

소스 구조의 확인과 실제 실행 성공은 구분한다. 진행 중인 다른 사용자 변경을 포함한 작업 트리를 읽었으며, 이 문서 작성에서 제품 소스를 수정하지 않는다.

## 3. 고정 레퍼런스의 선별 비교

[레퍼런스 안내](../../../reference/README.md)를 먼저 읽고 아래 파일을 비교했다. commit은 이번에 로컬 HEAD와 [source lock](../../../reference/sources.lock.json)을 대조했다. 외부 checkout은 수정·설치·빌드·실행하지 않았다.

| 프로젝트·commit | 확인한 파일과 사실 | 적용할 점·차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | [engine lib.rs](../../../reference/figcraft/crates/engine/src/lib.rs): 공통 `Session::execute`와 문서 변경·undo의 명령 경계 | 도킹 UI를 추가해도 문서 변경 계약을 우회하지 않는다. 도킹 배치 자체는 개인 UI 상태이며 문서 명령과 구분한다. 이 파일로 도킹 지원을 확인한 것은 아니다. |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [edit.rs](../../../reference/desigma/crates/desigma-engine/src/edit.rs): 드래그 중 원래 상태를 보관하고 최종 변경을 undo 가능한 batch로 구성 | 확정·취소의 경계를 참고한다. 문서 오브젝트 드래그 구현이므로 패널 배치 저장이나 협업 보장을 그대로 적용하지 않는다. |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [state.rs](../../../reference/openpencil/crates/op-editor-core/src/state.rs): 정본 문서와 선택·도구·뷰포트·UI 상태를 구분 | 문서 정본과 보기·배치를 분리한다. 해당 구조 자체가 동일 문서의 여러 보기나 React 도킹을 제공한다는 뜻은 아니다. |

원본 구조를 참고했으며 코드를 복사하지 않았다. 라이브러리/소스 재사용을 선택하는 시점에는 실제 대상 파일·자산의 라이선스와 고지를 별도로 확인한다.

## 4. 구현 전 추가 조사

- React 도킹 라이브러리의 공식 문서·실제 API·라이선스·유지보수·의존성·접근성·저장 호환을 비교한다.
- 현재 React 버전·Electron 환경에서 CanvasView, IME, iframe/미리보기, 터미널의 크기·초점·재부모화 동작을 작은 제품 통합으로 확인한다.
- 다중 보기에서 정본·선택·undo·presence·개인 카메라 저장의 수명을 구체화한다.
- 위 조사를 기록한 뒤 도구와 저장 형식을 결정한다. 기존 Rust의 `egui_dock` 선택을 React의 기술 선택으로 일반화하지 않는다.
