# React 개인 저장·공통 명령 검증

2026-10-23 React/Electron 개인 작업 구현에서 수행한 현재 경로의 검증이다. 요구사항과 완료 조건은 [개인 작업 명세](../design/react-personal-workspace.md)를 따른다. 과거 egui·Rust 전용 UI 검증은 이 문서의 통과 근거에 포함하지 않는다.

## 저장 방식과 선택 이유

- 브라우저는 별도 개인 IndexedDB에 프로젝트·캔버스·첨부·안정 작업자·뷰포트·명시적 팀 전송 의도를 보관한다. 문서별 Yjs 저장과 팀 endpoint/계정별 캐시를 분리한다. 기존 팀 캐시를 개인 작업에 표시하지 않는다.
- 개인 문서도 기존 `DocumentSession`의 Yjs 변경·사용자별 undo·IME 수신 대기열을 사용한다. 저장 transaction 완료를 확인하기 전에는 저장됨을 표시하지 않는다. IndexedDB 거부·quota 실패에서도 메모리를 유지하고 재시도·첨부 포함 내보내기 경로를 제공한다.
- Electron의 정본은 별도 IndexedDB writer가 아니라 기존 Rust 공통 코어를 사용하는 앱 전용 저장 owner다. 제한된 IPC로 문서/첨부를 읽고, 합치고, 검증하고, 저장한다. 기기 실행 승인은 개인 저장 권한과 분리한다.
- CLI의 같은 작업자가 만든 명령은 owner의 command cursor·actor별 delta를 받아 기존 UndoManager에 독립 명령으로 적용한다. 최초 snapshot과 외부 작업자의 변경은 자기 undo에 넣지 않는다. 100개 페이지 이후의 전체 state 적용 순서도 회귀로 검사한다.
- 정규 `workanything-canvas-info` 오브젝트의 `canvas-info` 종류·`workanything.canvas-info.v1` namespace·Y.Text를 확인한 뒤, 저장 성공에 대응하는 앞 500 Unicode codepoint만 목록 설명으로 투영한다. 원문은 자르지 않는다. 설명 메타데이터 저장 실패도 저장 실패로 남긴다. Electron은 owner의 투영 결과만 받아 중복 writer를 만들지 않는다.
- 미설치 확장 원문은 보존한다. 개인 브라우저의 update/replaceData는 본문·kind·contentVersion·고유 data 변경을 거부하고 위치·크기·제목·공통 namespace 주석, import, 삭제/undo는 허용한다. Electron·CLI의 정본 검증은 Rust owner가 담당한다.

## 실행한 근거

| 검증 | 결과와 경계 | 원본 |
| --- | --- | --- |
| 실제 Chromium IndexedDB 6개 | 문서/첨부/작업자/뷰포트 재열기, 준비된 앱에서 네트워크 단절 편집, 최초 SecurityError 복구, 본문/첨부 quota 실패와 재시도, endpoint별 캐시/원래 origin의 legacy 이행, 다른 탭 삭제 후 열린 메모리 보존/재생성 거부, 설명 투영 quota 실패와 복구 통과 | [실행 결과](../../.analysis/product-tests/runs/2026-10-22T17-56-23-829Z-83054-60dcd81b/results.json) |
| 웹 단위 회귀 | 20개 파일 134개 통과. IPC 에러 본문, 저장 ACK/변경 버전 경합, IME 대기, CLI 102개 명령 페이지와 자기 undo, 미설치 확장 보호, 비밀 없는 계정 변경 통지, 프레임 헤더 allowlist 포함 | `task test:web` (2026-10-23 03:13 KST 실행) |
| TypeScript | 현재 저장·scope·패널 변경 타입 검사 통과 | `task lint:web` |
| 실제 Electron 개인 에이전트 6개 | 네이티브 실행 승인, 실제 IPC/CLI 프로필 등록, stdio 및 HTTP fixture 모델 요청→명시 실행→diff 검토→선택 적용→자기 undo, HTTP 429의 원문 보존/자동 대체 없음, namespace ID 삭제 통과 | [실행 결과](../../.analysis/personal-agents/runs/2026-10-22T17-41-56-650Z-22b88947-electron/report.json) |
| 실제 Electron 계정·기기 수명 4개 | 로그인 시 기존 개인 PID/승인 유지, 개인 화면을 숨긴 뒤 팀 A 기기 연결 유지, A→B 로그인 뒤 새 실행 요청 전에 이전 팀 PID 종료/팀 재승인 gate, B viewer의 본인 기기 JS 실행 성공과 공유 결과 UI 차단/API 403/문서 불변 통과 | [실행 결과](../../.analysis/personal-runtime/runs/2026-10-22T18-22-05-805Z-4cf16d5d-identity/report.json) |

IndexedDB의 legacy 이행 회귀는 서버의 권한 응답을 fixture WebSocket으로 공급한 저장 계층 검사다. 실제 서버 ACL/협업 검증은 별도 개인 작업 UI 검증 근거와 함께 판단한다. 초기 네트워크에서 앱 파일을 받는 기능과 오프라인 페이지 재설치는 검증하지 않았다. 이미 준비된 앱의 오프라인 문서 편집·저장만 확인했다.

에이전트 검증은 소스에서 실행한 Electron 셸과 동결한 production 웹을 사용했다. 등록 단계의 파일 선택·동의 응답만 fixture로 대체했고 실제 IPC·CLI 검증·앱 전용 프로필 저장·작업자 프로세스는 실행했다. 모델 응답은 명시적인 로컬 stdio/HTTP 프로토콜 fixture이며 사용자 구독·외부 유료 모델 호출 성공을 의미하지 않는다.

계정·기기 수명 검증은 별도 프로필의 정상 register API로 명시적인 협업 fixture 계정 A/B를 만들었다. 개인 작업을 위해 가짜 협업 계정을 만드는 제품 동작은 없다. 실제 계정 설정 UI에서 로그인하고, 앱에 붙은 실제 기기 프로세스의 PID와 owner를 확인했다. 초기 실행에서는 숨겨진 개인 native-window 오브젝트의 주기적 조회가 팀 A 실행을 끊는 결함을 재현했다. `ActivityGate`로 숨은 실행 surface를 정지한 뒤 동일 fixture를 재검증했다. 세션·문서·선택·뷰포트·undo는 유지한다. [개선 전 실패](../../.analysis/personal-runtime/runs/2026-10-22T18-15-28-597Z-0b269011-identity/report.json)와 [개선 후 통과](../../.analysis/personal-runtime/runs/2026-10-22T18-22-05-805Z-4cf16d5d-identity/report.json)를 구분한다.

## 레퍼런스 비교

소스를 복사하지 않고 변경·undo 경계만 비교했다. 외부 앱을 실행해 검증한 근거로 취급하지 않는다.

| 프로젝트와 고정 commit | 확인한 파일 | 적용한 점과 차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | `reference/figcraft/crates/engine/src/lib.rs`의 `Session::execute` | 명령 검증·실패 rollback·단일 undo 경계 참고. WorkAnything은 기존 Rust 코어와 SQLite transaction을 사용한다. |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | `reference/desigma/crates/desigma-engine/src/edit.rs`의 transaction commit | 구조·속성 변경을 하나의 사용자 명령으로 묶는 방식 참고. React 문서는 기존 Yjs UndoManager를 유지한다. |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | `reference/openpencil/crates/op-editor-core/src/state.rs`의 문서 교체 및 undo 포함 교체 | 초기 기준 snapshot과 사용자가 요청한 외부 명령을 구분하는 점 참고. 개인 CLI 변경은 전체 문서 교체가 아니라 actor가 붙은 delta로 받아 자기 명령만 undo한다. |

## 반복 실행

`task lint:web`, `task test:web`를 실행한다. 실제 저장 검사는 별도 개발 앱을 띄운 뒤 `WA_TEST_URL=http://127.0.0.1:<포트> task test:web:e2e -- personalPersistence.e2e.ts`로 실행한다. 실제 Electron 에이전트는 생산 웹과 서비스 바이너리를 준비한 뒤 `task verify:personal-agents -- --electron`을 사용한다. 웹 production 빌드는 동시에 실행하지 않고 완료 manifest가 있는 결과 하나를 동결한다.
