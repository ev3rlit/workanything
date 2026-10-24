# 캔버스 IDE 작업 목록

작성일: 2026-10-24. 상태: **관리형 파일·정적 웹 프로필 구현·새 브라우저/두 사용자 검증, 전체 진행 중**. [명세](README.md)·[구현 선택](implementation.md)·[새 실행 근거](validation.md)와 [Three.js 시연](example-threejs.md)을 함께 읽는다. 루트 [TODO](../../../TODO.md)의 도킹 우선순위를 유지한다. 체크는 명시한 첫 지원 범위이며 전체 IDE 완료와 구분한다.

## A. 계약과 재사용 조사

- [x] IDE-PLAN: 관리형 HTML/CSS/JS·CSV/단순 JSON의 개인/팀 웹 경로를 첫 범위로 확정. Electron·checkout·언어 도구는 별도 인수하며 게임 전용 코어를 만들지 않는다.
- [x] IDE-SOURCE: 기존 owner/명령/CLI/기기/CodeMirror/CSV·세 고정 레퍼런스·공식 도구를 대조하고 [재사용 선택](implementation.md)·[고정 의존성](dependencies.md)을 기록했다.
- [x] CORE-01: project/file/view stable ID·Y.Text·entry/profile·SHA snapshot과 기존 명령/권한/사용자 undo를 정의·검사했다.
- [x] CORE-02: 현재 관리형 사본만 IDE 정본으로 지원. checkout의 기존 기기 API와 이중 정본을 만들지 않으며 가져오기는 명시 사본, 전환/반영은 후속 명령으로 구분했다.
- [x] CORE-03: UTF-8/첨부·크기 한도·lock/profile v1·unknown version 보존·tombstone/깨진 참조/손상 복구 경계를 정의·검사했다.

완료 기준: 원본/보기/실행 상태가 겹치지 않는 계약과 충돌 예시, 데이터 손상·삭제·권한 회수의 처리 방안이 검토 가능하다. 라이브러리와 서비스는 조사 후보·선정·설치·실행 확인을 구분한다.

## B. 공통 파일과 다중 보기

- [ ] FILE-01 / IDE-01: 관리형 탐색/편집/저장·private 셀초안 재열기·원격 원문 충돌은 구현·실행했다. 연결 checkout 외부 변경·파일별 신규 줄바꿈 정책과 전체 보존 인수는 남아 있다.
- [x] FILE-02 / IDE-09: 같은 파일의 여러 코드/문서/표/캔버스 보기가 한 Y.Text와 저장 상태·사용자 undo를 사용한다. 새 브라우저와 두 사용자 경로로 확인했다.
- [x] FILE-03 / IDE-09: UTF-8 CSV와 단순 JSON 배열 표를 실제 file Y.Text에 연결. CSV BOM/인용/구분자/CRLF·invalid 원문·stale CAS·private 초안 복원과 두 사용자 충돌을 확인했다. JSON은 지원하는 단순 배열만 편집하며 포맷 정리를 명시한다.
- [ ] FILE-04 / IDE-07: 문서·UI·데이터·코드·결과의 참조와 이름 변경/이동/삭제 후 복구를 제공한다.
- [x] FILE-05 / IDE-03: 파일/본문 검색·file ID/행/열 이동을 구현하고 live CodeMirror의 실제 3행 선택·원문 변경 후 stale 결과 비활성화를 확인했다.

완료 기준: 파일의 텍스트·표·캔버스 보기가 같은 revision을 읽고, 외부 변경과 미저장 내용이 조용히 덮어써지지 않는다. 캔버스의 독립 코드 블록과 실제 파일의 차이를 사용자가 알 수 있다.

## C. 코드 기반 웹 런타임

- [x] RUN-01 / IDE-10: 정적 HTML/CSS/JS snapshot의 실제 실행, 상대 import·CSS·SVG·CSV·초기 실행 오류와 누락 자원 진단을 확인했다.
- [x] RUN-02 / IDE-04: 첫 web-static v1의 입력 확정/구문 검사·lock·명시 실행·승인 watch·취소·직접/기기 호스트 수명을 연결하고 실제 browser/Electron에서 확인했다. 열기·공유만으로 실행/설치하지 않는다. npm/TSX/native build profile은 이 초기 profile 지원 범위가 아니다.
- [ ] RUN-03 / IDE-10: 분리 hostname·opaque sandbox·snapshot 자원·앱 DOM/storage 차단은 확인. iframe 자기 탐색은 CSP로 차단되지 않으므로 현재 신뢰한 소스·명시 외부 요청 허용 프로필이며 전체 네트워크 격리는 미완료.
- [x] RUN-04 / IDE-05: 정적 프로필의 저장→구문 검사→새 snapshot→실제 화면, 파일/행/열 오류와 이전 정상 결과·오래됨을 표시하고 초기 오류→ready 덮어쓰기 회귀를 검사했다.
- [x] RUN-05 / IDE-11: 사용자 CSS·로컬 vendor/이미지·수정한 HUD JS를 게임과 독립 UI에 반영. 앱 테마를 주입하지 않고 기존 JSON UI 경로를 보존한다.
- [ ] RUN-06 / IDE-12: 캔버스 편집/실행 입력·Escape·IME·키보드·포커스 경계를 검증한다.
- [ ] RUN-07 / IDE-12: 활성/비활성·가시/비가시·도킹 이동의 일시정지·캡처·중지와 여러 실행의 자원 예산을 구현한다.
- [ ] RUN-08 / IDE-12: iframe·worker·GPU·오디오·빌드 프로세스의 종료·오류·재시작·기기 연결 해제 정리를 확인한다.

완료 기준: 고정 시안 캡처가 아닌 실제 코드 실행이며, 화면의 최신성을 source snapshot과 대조할 수 있다. 운영자/사용자의 승인 범위를 넘는 실행·파일 접근·프로젝트 간 상태 공유가 없다.

## D. 대표 시연과 범용성

- [x] DEMO-01: [Three.js 예제](example-threejs.md)의 문서·소스·CSV·게임/HUD/진단 보기와 고정 자산을 한 관리형 프로젝트로 제공한다. 실행은 명시적으로 시작한다.
- [x] DEMO-02: 실제 같은 CSV의 speed/maxHp·HUD JS·CSS 수정이 새 snapshot으로 게임과 독립 390px UI entry에 반영되는 브라우저 흐름을 확인했다.
- [x] DEMO-03: 실제 잘못된 CSV 값·JS 구문 오류의 원문/이전 결과 구분과 복구, WebGL context 손실·중지/재시작·PNG+당시 source ZIP·재열기를 새 IDE 실행에서 확인했다.
- [x] DEMO-04: 일반 웹 상품 CSV·가격·합계를 동일 관리형 file/view/web-static profile로 실행·편집했다.
- [ ] DEMO-05: 실제 작업 과제를 관찰하고 개선 전후 화면·입력과 성능을 남긴다. 목록 작성·배치·기능 검사만으로 UX 완료를 표시하지 않는다.

완료 기준: 게임 수치·규칙이 제품 코어에 들어가지 않고, 일반 웹에서도 파일·데이터·문서·실행의 연결을 재사용한다. 예제 성공은 아래 협업·보존·IDE 확장의 완료를 대신하지 않는다.

## E. 협업·보존·셀프호스팅

- [x] COLLAB-01: 실제 두 사용자 코드·CSV 표/원문 동시 수렴·개인 undo·CLI common writer를 확인했다. 대형 바이너리·동시 실행은 별도다.
- [x] COLLAB-02: 새 서버/두 Chromium에서 offline 재접속·viewer 403·권한 회수·private 복구 초안·서버 재시작 후 파일/참조 복구를 확인했다. 별도 설치는 KEEP-02다.
- [x] COLLAB-03: 실제 두 사용자의 같은 source에서 run/nonce·입력·메모·포커스를 독립 유지하고 개별 watch 승인·stop/restart·viewer/revoke의 상대 실행 불변을 확인했다. 실행 URL/key/입력은 CRDT/내보내기에 넣지 않는다. 공동 관찰/제어권 전환은 이 기본 IDE 경로에 제공하지 않는다.
- [x] KEEP-01 / IDE-13: 첫 관리형 정적 프로필의 선택/전체 WAzip·file/view/project ID remap·바이너리·lock·tombstone·결과 참조를 복원했다. 고정 캡처에 당시 모든 source/바이너리 ZIP을 연결하고 원본 API 차단한 새 개인 저장소에서 새 ID·profile/lock으로 복원해 실제 Three.js 재실행까지 확인했다. 장치 비밀/checkout은 포함하지 않으며 별도 설치는 KEEP-02다.
- [x] KEEP-02 / IDE-13: [새 Linux source/lock 이미지·분리한 실행 host·외부 경로 차단·별도 named volume 두 개·production UI 편집/실행/정지 백업/복원](selfhosting-validation.md)을 확인했다. 같은 Mac의 Docker Linux VM이며 다른 물리 장치·새 운영자 평가·그 이후 기능의 설치로 일반화하지 않는다.

완료 기준: 실제 두 사용자 및 별도 설치 환경의 실행 근거가 있다. 빌드 성공·배포 파일·카탈로그 지원 문구로 대체하지 않는다.

## F. 전문 IDE 도구 확장

- [x] DEV-01 / IDE-02: JS/TS(.jsx 제외)의 opt-in TypeScript6 LanguageService worker를 파일 정본에 연결. 자동완성·정의/참조·진단·rename 검토/CAS/1undo·stale·권한·worker 종료/예산, production UI·저장재열기/캐시 후 offline·두 actor 후속변경 보존을 [새 실행](language-tools.md)으로 확인. 제품 CLI7은 유지한다.
- [x] DEV-02 / IDE-05: [승인한 snapshot 기기 브라우저의 raw JS/mjs CDP 디버거](debugger.md)로 중단점·pause/resume/step·locals/stack·getter 자동실행0·실제 script SHA·stale·재접속/종료/hide/revoke를 실제 Electron에서 확인했다. TS/inline/deep source-map/arbitrary expression은 미지원 범위다.
- [x] DEV-03 / IDE-06: [관리형 정본↔별도 checkout의 명시 import/양쪽 원문·Git 문맥/선택 SHA 반영](git-checkout.md), 동명 binding 재지정·외부 변경·권한 충돌·원문/영수증 재시작 보존을 실제 Git/Electron에서 확인했다. 기존 branch/worktree 선택과 조회를 지원하며 자동 생성/checkout/reset/stash/commit·다중 파일 FS 원자성은 제공하지 않는다.
- [x] DEV-04 / IDE-08: 같은 canonical file 문맥·readonly 의존성·명시 source 선택과 CLI 편집제안·새skill·확장 adapter/template을 통합. [실제 기존 로컬 모델의 외부CLI/stdio plugin 제안→앱/CLI 검토→peer 반영](agents.md)을 확인했다. AI는 선택·자동 실행/유료 fallback/MCP는 추가하지 않는다. 새기기 실행은 별도 권한이다.
- [x] DEV-05 / IDE-11: [직접 브라우저의 외부 link CSS·flat/@media 선언](css-source.md)을 요소 선택→기존 선언 검토→같은 Y.Text CAS→watch 실제 색 반영으로 연결했다. stale/복구 초안·선언 주입 거부를 확인하고 inline JS/JSX/중첩·기기 JPEG 화면 등의 미지원 범위를 명시한다.
- [ ] IDE-PROOF: 선택한 프로젝트·언어·환경에서 편집→저장→실행→진단/디버깅→Git 검토→복구를 실제로 수행하고 단계별 결과를 남긴다.

기존 IDE-01~08의 목표는 유지한다. F의 깊은 언어/디버거 기능을 첫 파일·런타임 시연이나 도킹 제공의 선행 조건으로 묶지 않는다. 실행 명령은 현행 Taskfile의 test·lint·check·build·e2e를 사용하고 새 verify 계열 태스크나 Python 스크립트를 만들지 않는다.
