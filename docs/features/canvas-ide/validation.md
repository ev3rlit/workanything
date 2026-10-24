# 캔버스 IDE 구현·검증 기록

확인일: 2026-10-24~25. 이번 IDE 경로에 새로 실행한 결과다. 과거 Progressive UI·개인 작업·기기 실행 성공을 IDE 완료 근거로 재사용하지 않았다. 구현·범위는 [구현 기록](implementation.md), 공급 식별은 [고정 의존성](dependencies.md)을 따른다. 실행 중 동결한 소스·binary·production marker와 이후 기능의 source delta를 구분한다.

## 단위·타입·빌드

- `task test:rust -- -p wa-core`: IDE agent 문맥 후속까지 23개 통과. 공통 UTF-16 한글/emoji 파일 수정·reload, schema/path/중복/비밀 필드 거부, 삭제/깨진 참조와 readonly dependency 경계를 확인했다.
- `task test:web`: 2026-10-25 CSS 원문 helper checkpoint에서 42개 파일·272개 테스트 통과. 파일 정본·보기·rename/tombstone·stale CAS, CSV/JSON·private 초안·도킹·portable/source ZIP·언어 도구·진단 후속 포함. 계속 구현 중인 기능의 이후 결과는 별도 실행을 따른다.
- `task test:cli`: 일반 단위 15개·HTTP 계약 13개·기존 streaming 4개 통과. 기본 sandbox의 bind EPERM은 허용된 실행에서 재확인했고, 실패를 통과로 바꾸기 위해 소스를 고치지 않았다.
- `task desktop:test`: HTTP error code 보존까지 46개 회귀 통과. 실제 Electron 입력 검사는 별도다.
- `task lint:web`, `task build:web`: 타입 검사와 production 빌드 통과. 빌드는 실제 Electron/협업/자체 설치 성공을 뜻하지 않는다.
- `task test:ide-host`: HTTP snapshot digest/자산 범위/Origin·키·Host/구문 진단/중지 및 준비 중 실제 AbortController 취소의 예산 정리 2개 통과.
- `task build:services`: 새 IDE core를 포함한 서버·CLI 빌드 통과.
- `task test:server`: 로컬 HTTP·PTY를 허용한 실행에서 기존 서버 88개 회귀 통과. 기본 sandbox의 86통과/2실패는 loopback 리스닝·PTY 프로세스 조회 제한으로 분리했고 소스를 바꾸지 않고 재실행했다.
- `task rust:lint:package -- -p wa-core`: 기존 병행 변경 `progressive_ui.rs:202`의 `nonminimal_bool` 경고로 실패. 해당 변경을 되돌리거나 이 결과를 통과로 바꾸지 않았다. `task check` 전체 성공은 아직 보고하지 않는다.

## 실제 파일·실행 브라우저

명령: `task test:web:e2e -- canvas-ide-runtime.e2e.ts`, 최초 2개와 JSON/실행 원본 ZIP 후속을 포함한 **3개 통과**. 최초 원본 `.analysis/product-tests/runs/2026-10-24T13-33-34-163Z-19157-93bd9c09/`, JSON 후속 `.analysis/product-tests/runs/2026-10-24T13-36-00-012Z-20535-7f569960/`, 실행 ZIP 후속 `.analysis/product-tests/runs/2026-10-24T13-51-05-788Z-30221-c5231aeb/`, [보존 화면·JSON](../../screenshots/canvas-ide-2026-10-24/README.md).

환경은 macOS ARM64·Node 22.16.0·Chromium 156.0.8078.4, 1440×1000, 새 개인 IndexedDB, Vite 개발 모듈과 별도 `localhost` 정적 호스트다. 앱·실행 주소, 소스 SHA-256, 파일 ID, snapshot ID를 JSON에 기록했다. 같은 기기의 loopback이며 지연/트래픽 제한을 가하지 않았다. 생산 웹이나 실사용 성능 측정이 아니다.

확인한 경로:

1. 실제 file Y.Text→CSV 표→같은 파일 코드→새 snapshot 실행, 상대 JS import·CSS·SVG 이미지·CSV fetch. 표의 가격 변경이 코드와 실제 DOM에 반영됐다.
2. source syntax 오류의 정확한 파일/행/열, 이전 정상 화면·snapshot의 오래됨 표시, 앱 재열기 후 파일 ID와 내용 유지·실행 자동 시작 없음.
3. opaque iframe에서 parent DOM·localStorage·cookie 접근 거부. iframe source/nonce/run/snapshot 메시지 경계, Escape 초점 복귀, 로컬 view-only 전환 시 iframe 종료.
4. 초기 `throw Error` 뒤 load/ready가 와도 실행 오류 상태 유지. 독립 리뷰에서 발견한 오류 상태 덮어쓰기를 재현해 회귀로 고정했다.
5. 고정 Three.js 프로젝트의 실제 WebGL·WASD 이동, 같은 CSV의 speed/maxHp 변경, 사용자 CSS와 HUD JavaScript 변경. 게임과 별도 HUD entry가 같은 수정 파일을 읽었다.
6. canvas PNG 캡처, 실제 WebGL context 손실 진단, 중지/재시작. 독립 HUD iframe 390px에서 체력 입력·가로 넘침 없음.
7. 게임 모델이 없는 상품 웹을 같은 file/view/profile 경로로 실행하고 CSV 가격 변경으로 합계 209,000→217,000 반영.
8. 실제 JSON 파일의 숫자 표 편집→정본, 검색 결과에서 live CodeMirror 정확한 3행 이동, 원문 변경 후 stale 결과 쓰기 차단, rename/삭제/복원 후 동일 file ID·보기 참조, 잘못된 JSON 원문 보존.
9. canvas 고정 결과의 source ZIP을 실제 첨부로 저장하고 기대한 snapshot ID와 확인. 원본 API가 차단된 새 Chromium 개인 저장소의 빈 프로젝트에 UI로 ZIP을 가져와 23파일·바이너리 6바이트·profile lock을 새 ID로 복원한 뒤 같은 수정 Three.js·CSV 속도·HUD 코드를 실제 실행. 원본 API 요청 0회와 과거/새 snapshot ID 분리를 기록.

추가 실행 `.analysis/product-tests/runs/2026-10-24T15-33-43-796Z-70375-3b041c74/`에서도 3개가 통과했다. 한글 JS 파일명의 실제 실행 오류를 URL 디코딩해 정확한 file path로 연결했고, 잘못된 CSV speed를 프로젝트 코드가 진단할 때 원문/이전 고정 PNG를 보존·구분하고 값을 수정해 새 실행으로 복구했다. 게임 의미는 예제 코드가 검증하며 제품 코어에는 넣지 않았다.

위 검사는 실제 제품 컴포넌트를 test harness에 배치한 결과다. 실제 전체 CanvasView·Electron·생산 성능·별도 설치는 아래의 다른 실행 근거로 확인했다. 예제 소스만 materialize한 독립 Chromium 검사도 IDE 통합과 구분했다.

## 실제 두 사용자·CLI·서버 복구

명령: `task test:web:e2e -- canvas-ide-collaboration.e2e.ts`, **1개 통과**. 최초 원본 `.analysis/product-tests/runs/2026-10-24T13-30-49-873Z-17448-ff54d431/ide-collaboration/evidence.json`, portable bundle 후속까지 포함한 최신 원본은 `.analysis/product-tests/runs/2026-10-24T13-36-05-246Z-20670-288a5aa9/ide-collaboration/evidence.json`이다. owner/revoked-peer 화면과 서버·CLI·브라우저·소스 해시를 남겼다. 새 저장소·실제 Rust 서버·독립 Chromium context 두 개를 사용했다. 같은 기기 loopback, 1440×1000, 인위적 지연 없음, offline은 Chromium context offline으로 재현했다.

코드의 양쪽 동시 변경, offline CSV 표/텍스트 변경과 재접속 수렴·기존 CRLF 보존, 사용자별 undo가 상대 변경을 유지함, stale 셀 좌표 쓰기 거부, private 복구 초안의 browser reload 보존, 실제 CLI apply의 같은 writer 사용을 확인했다. viewer 쓰기는 서버가 403으로 거부했고 권한 회수 뒤 원문·복구본을 남겼다. 서버 재시작 후 파일·참조 복구와 정지 백업→새 데이터 디렉터리 restore→재열기도 통과했다.

이 과정에서 원격 셀 변경을 local dirty로 오인해 표가 갱신되지 않던 UI 결함을 발견해 수정했다. 두 사용자의 실제 표·코드 화면으로 재검사했다. 신규 키보드 입력의 줄바꿈을 파일별 CRLF로 통일하는 정책은 미구현이다. 대형 바이너리 동시 변경과 서로 다른 물리 기기의 검사는 이 결과로 완료하지 않는다.

`canvas-ide-runtime-collaboration.e2e.ts`는 같은 실제 서버/프로젝트/파일에서 두 사용자의 run ID/URL/nonce·입력·메모·Escape 초점·watch 승인·중지/재시작·viewer/revoke 독립을 확인했다. 원본 `.analysis/product-tests/runs/2026-10-24T14-02-56-700Z-35689-274f5196/ide-runtime-collaboration/evidence.json`, 1개 통과·browserErrors 0이다. 앱 cookie 불변·opaque storage 차단·runtime cookie 전송 0, 실행 비밀과 개인 입력이 CRDT/WAzip에 없음을 확인했다. 공유 operator key의 신뢰한 정적 호스트라는 범위를 유지한다.

선택 project/file/view와 전체 문서의 WAzip을 원본 API가 차단된 새 Chromium 개인 저장소의 두 canvas에 복원했다. 원본 ID를 새 ID로 치환하고 file/entry/profile lock·삭제 tombstone·문서 보기·바이너리 6바이트를 보존했다. source API 요청은 0회이며 파일 본문에 asset 주소처럼 보이는 문자열도 자동 치환하지 않는다. 고정 결과의 과거 snapshot ID는 원본 참조로 남기지만 당시 전체 실행 입력이 번들에 없을 수 있음을 import에서 안내한다. 따라서 portable 파일 roundtrip과 과거 실행 전체 재현·별도 OS 설치는 구분한다.

## 실제 Electron 개인 저장

`task test:web:e2e -- canvas-ide-electron.e2e.ts`, **1개 통과**. production 웹·실제 Electron·Rust 개인 owner·새 전용 프로필을 사용했다. 네 캔버스 생성/rename·4분할/최대화, 일반 웹 예제 설치, JS 한글 주석·CSV 가격·새 txt 파일 입력, 저장 후 종료·같은 프로필 재시작에서 파일 ID/전체 내용·4분할 복원을 확인했다. runtime 실행·OS 실제 한글 IME·팀 도킹·권한·성능은 별도다. [실제 화면과 환경](../../screenshots/canvas-ide-electron-2026-10-24/README.md), 원본 `.analysis/product-tests/runs/2026-10-24T13-36-40-795Z-21087-da45aeba/canvas-ide-electron/result.json`을 따른다.

## 직접 붙여넣기와 한도 초과 복구

`task test:web:e2e -- canvas-ide-editor-limits.e2e.ts`의 새 실제 Chromium 검사 1개가 통과했다. `.analysis/product-tests/runs/2026-10-24T13-41-48-760Z-24397-ab9ed1d9/ide-editor-limits/evidence.json`에 환경·소스·결과가 있다. 1,000,001바이트 ClipboardEvent를 실제 CodeMirror가 처리할 때 기존 정본·두 보기·클립보드 원문을 유지하고 인라인 오류를 표시한다. 로컬 read-only dispatch를 거부하며 Yjs remote annotation은 필터로 분기시키지 않는다.

이미 한도를 넘은 복구 원문은 탐색에서 사라지지 않고 두 보기에서 읽고 축소·다운로드/portable 내보내기를 할 수 있다. 새 canonical 저장·snapshot에는 크기 검사를 적용한다. 원문을 줄인 뒤 저장·재열기도 확인했고 browserErrors는 0이었다. 이 검사는 실제 OS 클립보드·IME 전체 인수와 구분한다.

## 실제 CanvasView·기기 브라우저·창 수명

`WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-device.e2e.ts`: 실제 Electron·개인 owner·승인한 CLI 기기 서비스·실제 Chrome에서 1개 통과(43.7초). `.analysis/product-tests/runs/2026-10-24T15-04-58-715Z-60272-28d55692/canvas-ide-device/result.json`과 [실제 화면](../../screenshots/canvas-ide-device-2026-10-25/README.md)을 보존했다. 시작/종료 제품 10파일 SHA가 같았으며 CLI/서버는 실행 전에 복사해 고정했다. 일반 Browser/Preview·승인 회수도 확인했다.

CanvasView에서 실행 전 투명 cover의 객체 드래그, 명시 입력 시작, Space/Arrow와 조합 중 Escape 유지·일반 Escape 복귀·좌표 중복 변경 0, native 마우스/텍스트 입력, PNG와 당시 source ZIP 저장, watch/구문 오류의 마지막 정상 화면, 명시 중지/준비 취소를 실제로 수행했다. 이는 OS 한글 입력기 자체를 테스트했다는 뜻은 아니다.

실제 Mac Electron에서 window.hide/minimize 상태가 바뀌어도 document.hidden과 hide 이벤트가 갱신되지 않는 경우를 계측했다. main window의 읽기 전용 상태를 기존 이벤트와 500ms 변경 감지로 보내며, preload는 hidden bool만 알린다. 새 IDE run만 Node/native 양쪽 정리하고 settings 창 숨김은 main run을 중지하지 않는다. PTY/DB/일반 브라우저 권한을 넓히지 않았다. 저장 버튼을 덮던 선택 도구 문제도 캡션 배치를 바꾸고 실제 마우스로 재검사했다.

## 생산 성능과 언어·에이전트 도구

[성능 원본과 측정 정의](../docking-layout/performance.md)는 같은 4문서·각100개 오브젝트, 생산 marker·새 프로필·80개 trusted 입력을 비교한다. 단일/2/4분할의 정본 적용 p50은 모두 0.30ms, paint 기회 p95는 31.61/32.31/66.10ms였다. 물리 표시나 원격 사용자 지연이 아니다. 실제 Three.js 1/2개·화면 밖 Node/iframe 0개·재시작도 관찰했으며 GPU는 SwiftShader 소프트웨어 렌더링이었다. 하드웨어 GPU 이용률/VRAM·장시간 사용자 과제 평가는 남는다.

[JS/TS 언어 도구](language-tools.md)는 실제 LanguageService·worker의 개발/생산 UI, 정의/참조/진단/자동완성·rename/CAS/undo·두 actor 변경 보존과 종료를 확인했다. 실제 [기존 모델·CLI·skill·확장 제안](agents.md)은 별도 2개 E2E로 조회→변경 제안→검토→같은 file/peer 반영을 확인했다. 라이브러리 설치나 구문 강조를 이 결과로 대신하지 않았다.

## 독립 리뷰와 남은 경계

별도 에이전트가 source를 검토하고 초기 throw→ready, 대문자 `.CSS`, 준비 중 HTTP 취소 누수, iframe 외부 자기 탐색을 실제로 재현했다. 초기 오류 상태·CSS loader·취소 run 정리를 수정하고 새 테스트로 확인했다. 속성 패널의 동일 runtime 중복 mount를 제거하고 local view-only를 실행 중지 의존성에 포함했다.

**현재 CSP만으로 자기 iframe의 외부 주소 탐색을 차단할 수 없다.** 기본 정적 프로필은 신뢰한 프로젝트 코드와 명시적인 외부 요청 허용을 요구한다. [기기 브라우저](browser-backend.md)는 React/Electron 제어·HTTP Fetch interception·권한/종료를 확인했지만 OS 전체 네트워크 차단은 아니다. WebRTC UDP는 그 HTTP 필터 범위 밖이며 UI에 제한을 표시한다. 직접 브라우저는 canvas PNG, 선택한 기기 브라우저는 viewport PNG를 지원한다. 당시 모든 소스·바이너리 ZIP 보존/복원/재실행은 새 개인 저장소에서 확인했다.

별도 Linux 이미지·볼륨의 정적 IDE 자체 설치/차단/복원은 해당 source checkpoint의 별도 실행 기록으로 판정한다. 이후 디버거·checkout·CSS 속성 왕복 같은 소스 후속을 이전 이미지의 완료 근거로 재사용하지 않는다. 실제 OS IME·하드웨어 GPU·장시간 사용자 평가, 개발 중인 Git/디버거/시안 왕복과 전체 IDE-PROOF는 TODO에 남긴다.
