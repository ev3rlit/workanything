# React 도킹 구현과 실행 기록

확인일: 2026-10-24. 범위: **개인·팀 웹 도킹 구현, 실제 두 사용자 및 Electron 개인 파일 재열기**. IDE 전체 기능 및 도킹의 전체 입력·성능 인수와 구분한다.

## 구현과 선택

`flexlayout-react` **0.11.1**을 정확한 버전으로 설치했다. [공식 저장소](https://github.com/caplin/FlexLayout)의 React 18/19 peer 지원·MIT 라이선스와 [실제 API](https://caplin.github.io/FlexLayout/demos/v0.11/typedoc/index.html)의 model/actions·탭 이동·직렬화·최대화·ARIA 키보드 구조를 비교했다. [Dockview](https://dockview.dev/docs/core/overview/)도 비교했으며, 이번에는 React/ReactDOM 외 런타임 의존성이 없고 배치를 명시적인 `Model`·`Actions`로 제어하는 FlexLayout을 선택했다. npm 메타데이터와 설치된 패키지의 타입·라이선스를 직접 확인했고 새 범용 도킹 엔진은 만들지 않았다. 번들 배포에 포함하는 [MIT 원문](../../../apps/web/public/licenses/flexlayout-react-MIT.txt)을 보존한다.

- [DockWorkspace](../../../apps/web/src/DockWorkspace.tsx)는 개인·팀 작업의 여러 캔버스·탐색·레이어·속성을 도킹 엔진에 연결한다. 탭 드래그, 1영역·2분할·4분할, 크기 변경, 최대화·복귀와 키보드로 실행 가능한 배치 메뉴를 제공한다. 문서함과 캔버스 재열기 제어는 모든 탭을 닫아도 남는다.
- 문서별 `DocumentSession`과 Editor 컨트롤러를 탭의 표시 수명에서 분리했다. canvas DOM을 안정적인 portal 대상에 유지하며 탭 합치기·닫기·숨기기로 정본·undo·저장을 중복 생성하지 않는다. 탭을 닫은 세션은 이 작업 공간을 떠날 때까지 보관한다. 문서함 이동과 삭제 전에 열린 세션 모두의 개인 저장을 기다린다.
- 캔버스 선택·도구·카메라는 Editor/CanvasView에 남는다. 마지막으로 활성화한 캔버스만 전역 단축키·실행 요청의 `active` 문맥을 얻고 속성·레이어가 그 대상을 따른다. 레이어에서 소스 캔버스로 초점을 돌릴 때도 해당 portal 대상을 사용한다.
- [개인 배치 형식](../../../apps/web/src/docking.ts)은 `version: 1`과 논리 캔버스 ID·탭·그룹·비율만 저장한다. 문서 내용·인증 토큰·기기 경로·실행 상태를 넣지 않는다. `authScope`로 개인/서버/계정을 분리하고 작은 창과 넓은 창의 배치를 별도로 보관한다. 좁은 창은 캔버스와 도구를 탭으로 전환한다.
- 잘못된 JSON/버전·깊이·노드 수·중복 ID·음수/0 비율·알 수 없는 패널은 기본 배치로 복구한다. 허용하지 않는 config·popup 속성은 읽지 않는다. 최초 손상 원문은 해당 배치 키의 `.recovery`에 보존한다. 접근 불가/삭제된 참조는 문서 내용을 표시하지 않는 안내를 제공한다.
- 팀 편집기도 같은 도킹 경로에 연결했다. 프로젝트 목록의 임시 공백이나 다른 프로젝트 선택을 삭제로 해석하지 않고, 이미 열린 세션과 논리 목록을 유지한다. 복원된 탭이 현재 목록 밖에 있으면 같은 서버·계정의 ACL 확인 API와 인증된 WebSocket 동기화를 거친 뒤 내용을 표시한다. 권한이 확인된 열린 세션은 오프라인 편집을 유지하며 권한 회수에서는 본문을 숨기고 원래 scope의 복구본을 보존한다. 새 앱이 완전히 오프라인인 상태에서 권한을 새로 판정하는 경로는 이 실행으로 지원했다고 표시하지 않는다.
- 비활성 캔버스는 selection을 비우고 editing/cursor를 `null`로 정리하며 Yjs awareness selection도 지운다. 원격 내용 수신·저장은 계속한다. 같은 문서의 여러 보기·독립 카메라·속성 고정·확장 도구 레지스트리는 후속이다.

## 새 실행 근거

`task lint:web`과 `task test:web`를 실행했다. 2026-10-24의 단위 테스트는 33개 파일·233개 테스트가 통과했으며 이 중 [도킹 테스트](../../../apps/web/src/docking.test.ts)는 직렬화·손상 방어·범위 분리·불필요한 config 제거를 확인한다. 이후 병행 IDE 변경의 테스트 수는 별도 최종 결과를 따른다.

[브라우저 회귀](../../../apps/web/tests/docking.e2e.ts)는 테스트 전용 Vite origin과 새 Chromium 프로필·개인 IndexedDB, 1440×1000 화면에서 캔버스 4개·포스트잇 2개를 사용한다. 새 계정·팀 서버·AI 연결은 사용하지 않는다. 네 캔버스의 교차 편집, 활성 캔버스에만 적용되는 undo, 탭 닫기/재열기, 새로고침 후 내용과 배치 복원, 800px 창의 별도 배치와 넓은 배치 보존을 확인했다.

2026-10-24의 `.analysis/product-tests/runs/2026-10-24T13-29-19-597Z-16484-7ba9b1c5/`에서 **새 브라우저 테스트 2개가 통과**했다. 실제 포인터로 탭을 다른 캔버스 중앙에 끌어 합치고 네 영역으로 복원했으며, 분할 경계를 끌어 비율 저장의 변경을 확인했다. 별도 새 프로필에서 손상 JSON을 넣고 기본 배치·원문 복구본·문서 내용 보존을 확인했다. Playwright의 단일 `dragTo` 호출은 overlay가 생성된 뒤 `dragover/drop` 없이 끝났으므로 native 이벤트를 추적하고 여러 포인터 이동을 거치는 실제 드래그로 바꾸어 검사했다.

첫 화면 검토에서는 초기 캔버스가 탐색 그룹에 붙어 중앙 빈 그룹이 남는 결함을 발견했다. 현재 캔버스를 기본 중앙 탭으로 만들고, 이후 열기도 기존 캔버스/중앙 그룹을 우선하며 빈 그룹을 정리하도록 수정했다. 수정 후 각 캔버스의 실제 폭이 300px보다 큰지 브라우저 회귀에 추가했다. [화면 비교](../../screenshots/docking-layout-2026-10-24/README.md)를 보존한다.

새 실행 명령은 현행 `task test:web:e2e`를 사용하며 테스트 선택은 `WA_TASK_ARGS=apps/web/tests/docking.e2e.ts`로 전달한다. 테스트 서버의 loopback bind가 기본 sandbox에서 `EPERM`으로 거부되어 승인된 실행 환경에서 재실행했다. 첫 환경 거부는 제품 테스트 통과로 집계하지 않았다.

추가로 `task build:web` 후 **실제 Electron 44.9.2의 production 화면**에서 [개인 도킹·IDE 파일 smoke](../../screenshots/canvas-ide-electron-2026-10-24/README.md)를 통과했다. 새 전용 프로필·별도 production preview·실제 개인 저장 owner/debug 서버와 CLI를 사용했다. UI로 네 캔버스를 생성/이름 변경하고 4분할·최대화한 뒤 일반 웹 예제의 JS·CSV와 새 텍스트 파일을 편집했다. 종료 후 같은 프로필로 재시작해 file ID·파일 내용 16개와 4분할 복원을 확인했다. `WA_ELECTRON_E2E=1 WA_TASK_ARGS=apps/web/tests/canvas-ide-electron.e2e.ts task test:web:e2e`의 새 결과는 1개 테스트 통과이며, `.analysis/product-tests/runs/2026-10-24T13-36-40-795Z-21087-da45aeba/canvas-ide-electron/result.json`에 build marker·바이너리 SHA-256·버전·종료 전후 owner snapshot을 보존한다. 실제 OS IME와 실행 host는 이 smoke에 포함하지 않는다.

팀 연결 후 [전체 앱 두 사용자 회귀](../../../apps/web/tests/docking-collaboration.e2e.ts)를 새 서버와 독립 Chromium context에서 실행했다. 다른 사용자 배치 독립, 동시 본문 수렴·개인 undo, 프로젝트 전환 후 기존 세션 유지, 현재 목록 밖 탭의 재열기, 비활성 presence 정리, 오프라인/재접속, viewer·권한 회수·서버 재시작·명시적 재연결을 확인했다. 회수된 문서의 로컬 Yjs update를 읽어 원문 보존도 별도로 확인했다. `.analysis/product-tests/runs/2026-10-24T13-48-34-549Z-28719-9b22d970/`에서 팀 회귀 1개와 기존 개인 도킹 2개가 함께 통과했다. [화면·환경·범위](../../screenshots/docking-collaboration-2026-10-24/README.md)를 보존한다. 같은 시점의 `task lint:web` 및 웹 단위 37개 파일·251개 테스트도 통과했다.

## 남은 인수 조건

- DOCK-01~05: 개인·팀 웹 경로가 구현되었지만 드래그 취소/Escape·최소 크기·긴 탭·저장 실패·실제 OS 한글 IME와 전환 경계의 더 넓은 입력 검사가 필요하다. 브라우저 단위 상태 검사를 실제 입력 검사로 부풀리지 않는다.
- DOCK-06: 개인 Electron 종료/재실행·파일 보존 smoke와 웹 두 사용자 수렴·재접속·오프라인 복구·권한 회수·서버 재시작·배치 독립을 확인했다. 팀 Electron의 전체 입력·창/디스플레이 변경, 단일/2/4분할의 동일 조건 성능 측정과 별도 설치는 남아 있다.
- DOCK-07~08: 동일 문서의 여러 보기와 도구 등록/비활성/제거 계약은 미구현이다. 현재는 캔버스당 하나의 도킹 보기만 제공한다.

위 제한을 이유로 루트의 도킹 전체 체크와 DOCK-06을 완료로 표시하지 않는다. IDE는 별도 TODO와 실행 근거로 관리한다.
