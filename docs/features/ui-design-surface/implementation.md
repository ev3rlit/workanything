# UI 시안 구현 결정과 실행 기록

2026-10-27. 제품 구현과 생산 웹·Electron·실제 macOS IME 인수를 수행했다. UDS-01~12를 이 문서의 실행 범위에서 완료했으며 설계 결정, 자동 테스트, 실제 앱 관찰과 미실행 플랫폼을 구분한다.

## 정본과 렌더링

새 `ui-design` kind의 `data.uiDesign`에 `workanything.ui-design.v1`을 저장한다. HTML/SVG 기본 요소의 ID별 map, 자식 ID, 문구, 속성, Tailwind class, CSS, 모의 액션을 저장한다. 기존 17종 컴포넌트 renderer와 분리하며 기존 `ui-screen`, HTML, IDE를 변환하지 않는다. 요소 ID는 화면 안에서 유일하고 상태 변형에도 유지된다. 필드별 shared map을 사용하는 기존 Yjs/yrs 명령과 사용자별 undo를 재사용한다.

기존 lock의 Tailwind CSS 4.3.3(MIT)을 그대로 사용한다. 정본의 class 목록을 설치된 컴파일러에 전달하며 theme/preflight도 제품 자산으로 번들한다. [공식 클래스 감지 계약](https://tailwindcss.com/docs/detecting-classes-in-source-files)에 따라 완전한 클래스 문자열을 저장한다. [Play CDN](https://tailwindcss.com/docs/installation/play-cdn)은 생산용이 아니므로 사용하지 않는다. 새 의존성·원격 컴파일 서버는 필요하지 않다. 생성 CSS는 캐시이며 원문과 버전 고정 컴파일러가 정본이다.

사용자 CSS의 `@theme`·`@apply`도 같은 컴파일러를 사용한다. 외부 import/plugin/config/source/reference 로딩은 허용하지 않고 필요한 CSS를 원문에 포함한다. 기존 PostCSS·value-parser로 실제 선언의 단위와 URL만 처리해 selector, 따옴표 안의 문구, 폰트 data URL, 접두사가 같은 자산 이름을 훼손하지 않는다. Tailwind의 기존 고정 버전과 MIT 고지는 `docs/features/progressive-ui/dependencies-lock.json`·`third-party-notices.txt`에 이미 보존되어 있다.

상태 변형은 다른 시안의 `baseId`와 요소별 `overrides`, `initialState`만 가진다. 공통 변경은 base에, 명시적 예외는 override에 저장한다. 독립 복제는 정본 전체를 복사한다. 오브젝트 복제와 portable import는 화면 참조를 remap하며, 삭제된 참조는 오류와 복구 대상으로 보존한다.

목적 상태로 이동하면 그 변형이 명시한 시작값만 모의 상태에 적용하고, 뒤로 가기는 그 값만 복원한다. 관심 목록 등 다른 모의 값은 유지한다. 기존 `modal=false`가 목적 변형의 `modal=true`를 덮어 모달이 열리지 않던 실제 실패를 수정하고 인디 과제와 별도 회귀로 확인했다.

개인 보기의 폭은 390/768/1440 preset 및 240~2560 CSS px 직접 입력이다. 캔버스 줌과 분리한다. 콘텐츠 높이·선택 경계는 DOM에서 파생하며 공유 object.height를 갱신하지 않는다. 최대 높이 100000 CSS px, 화면당 4000요소, 깊이 64를 지원 한도로 둔다. 초과·측정 실패는 표시하며 조용히 자르지 않는다.

캔버스의 고정 요소는 높이가 정해진 containing block에 한 번 배치하고 일반 콘텐츠는 그 밖으로 전체 길이를 펼친다. 시안 테스트는 실제 기기 viewport를 사용한다. `vh` 계열은 캔버스·정적 출력의 모델 viewport 높이로 계산하며 선언된 inline style에도 같은 기준을 적용한다. 내부 스크롤은 실제 overflow와 남은 이동량으로 판별하고 선택 outline을 조상 clipping 영역과 교차시킨다. 선택이 내부 스크롤 밖이면 ID를 유지하며 이유를 표시한다. 이미지·글꼴과 프레임 크기가 안정된 뒤 파생 높이를 확정한다. 자산 읽기는 15초, 프레임 자원 준비는 10초 한도와 오류 표시·재시도 경로를 둔다.

## 참고한 원자료

레퍼런스는 읽기 전용 구조 참고이며 코드를 복사하거나 실행하지 않았다.

- FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`, `crates/mcp/src/backend.rs`: headless 문서 조회와 실제 UI attached 조회를 구분한다. 현재 선택은 별도 허용된 UI 연결로 전달해야 한다. MCP는 도입하지 않는다. 루트 MIT/Apache-2.0 고지 확인.
- Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`, `crates/desigma-engine/src/edit.rs`: 변경 전 값을 유지하고 확정 변경을 하나의 undo로 묶는다. WorkAnything은 기존 CRDT 명령과 대상 값 충돌 검사를 사용한다. 루트 MIT/Apache-2.0 고지 확인.
- OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`, `crates/op-editor-core/src/state.rs`: 단일 문서 정본과 선택·viewport·임시 UI 상태를 분리한다. WorkAnything의 선택·기기 보기·모의 입력도 개인 상태로 둔다. 루트 MIT 고지 확인.

## 자산·선택·모의 상태

자산은 `assets` map과 요소의 `attrs.src/poster`에 선언한다. CSS와 Tailwind 이미지·글꼴 URL은 `asset:이름`으로 참조한다. 원문의 문구·모의 입력은 자산 주소와 같아도 변경하지 않는다. 팀 사본·snapshot·portable 경로에서 선언된 참조만 재바인딩한다. 모의 입력·검색·관심 목록·방문 이력은 뷰어 메모리에만 있으며 정본·팀 사본에 저장하지 않는다.

`wa design selection`은 같은 계정/개인 owner에 연결된 열린 창의 내부 선택을 읽는다. 서버의 SQLite TEMP 테이블에 창·문서·오브젝트·요소 ID와 폭만 저장하고 90초 후 만료한다. 브라우저는 20초마다 갱신하며 선택 해제·닫기 때 제거한다. TEMP 데이터는 CRDT·backup에 들어가지 않는다. 매 조회 때 현재 권한과 원문을 재확인한다. 여러 창은 임의 최신값을 고르지 않고 `AMBIGUOUS_SELECTION`으로 목록을 반환한다.

`wa design apply`는 선택 조회 결과와 요청 필드만 받는다. 새 현재 문서를 읽고 해당 필드의 기준값을 검사한 뒤 기존 `Patch`·expectedRevision을 사용한다. 다른 필드는 최신값을 보존하며 요청 필드 충돌·적용 사이 revision 변경은 중단한다. 기본은 공통 정본, 명시적 `--variant`만 상태 예외다. 팀 문서와 Electron 개인 owner에 연결했고, 아래의 브라우저 개인 연결도 실제로 검증했다.

### 브라우저 개인 저장소의 허용된 CLI 연결

사용자가 캔버스에서 일회용 파일을 발급하고 `wa design connect --input <파일>`로 교환한다. 2분·1회 pairing secret과 브라우저 owner secret, CLI capability를 분리한다. CLI 자격은 기존 설정의 0600 원자적 저장을 재사용하며 팀 credentials를 바꾸지 않는다. 명시적 기존 인증이 없는 design 명령만 연결된 창을 기본으로 사용하고, 일반 명령은 `--browser`로 이 경로를 선택한다.

서버의 `browser_design`은 `temp_store=MEMORY`의 TEMP 테이블만 사용한다. 연결당 문서 16MiB, 전체 원문 32MiB, 최대 32개 연결, 요청 한 개 진행·완료 receipt 50개로 제한한다. 비활성 90초 뒤 접근을 거부하고 30초 주기로 만료 레코드를 정리한다. 서버 재시작·명시 해제로 relay가 사라져도 정본은 브라우저 IndexedDB에 남는다. 연결 파일은 재사용할 수 없고 원문·선택·capability가 팀 문서나 backup에 들어가지 않는다.

브라우저의 네트워크 poll은 바뀐 Yjs 원문만 전송한다. 공통 Rust 명령으로 만든 delta를 받되 원래 canvas ID와 기준 state vector가 다르면 적용하지 않는다. 유효하면 기존 `COMMAND_ORIGIN`으로 적용해 사용자 undo에 포함하고 `flushLocal` 뒤 ACK한다. ACK를 받기 전에는 CLI 성공을 반환하지 않는다. 현재 창에 명시적으로 허용한 문맥 조회와 `ui-design` 생성·속성/정본 변경·삭제만 허용하고, 실행 kind 전환·HTML/IDE 변경·다른 metadata 변경은 차단한다. 개인 기기 실행 권한을 부여하지 않는다.

일반 창의 선택은 새로고침에도 같은 창 ID를 쓰고, 복제한 탭의 sessionStorage 충돌은 BroadcastChannel로 분리한다. 분할 캔버스는 활성 pane만 선택을 전달한다. 내부 선택과 보기 폭은 개인 상태다.

### 원문 편집과 출력

원문 편집의 입력은 사용자·서버·canvas·object scope별 개인 초안에 보관한다. 첫 Escape는 초안을 버리지 않으며 닫기·재열기·브라우저 재방문에도 복구한다. 현재 원문과 baseline이 달라지면 덮어쓰지 않는다. 삭제는 ‘임시 원문 버리고 다시 읽기’라는 명시적 동작이다.

PNG/PDF/정적 HTML은 같은 격리 renderer에서 계산된 DOM·스타일·글꼴을 고정한다. 현재 개인 보기 폭으로 초기 상태를 출력하고 모의 입력은 포함하지 않는다. 실제 실행 스크립트나 서비스 호출은 내보내지 않는다. 기존 raster 픽셀/시간 한도를 재사용한다.

전체 길이는 우선 화면 밖 시안도 최대 8개씩 측정하고 파생 캐시에 둔다. 원문·공통 화면·폭 변화로 캐시를 무효화한다. 공유 `height`는 바꾸지 않는다. 화면 밖 iframe에서 requestAnimationFrame이 멈추는 실패를 실제 검사로 발견해 최초 측정은 짧은 합쳐진 timer로 수행한다. [Chrome의 숨김 시각 작업 설명](https://developer.chrome.com/blog/timer-throttling-in-chrome-88)과 [비동기 iframe layout 설명](https://developer.chrome.com/blog/site-isolation)을 참고했으며 실제 브라우저 결과로 재검증했다.

## 검증 기록

2026-10-27 실행. 아래 검사는 기존 사용자 변경이 있는 checkout에서 커밋·푸시 전에 수행했다.

| 검사 | 확인한 범위 |
| --- | --- |
| `task lint:web` | 새 시안·뷰어·테스트 TypeScript 통과 |
| `task test:web` | 58개 파일, 409개 테스트 통과 |
| `task rust:test:package -- -p wa-core -p wa-cli -p wa-server -p wa-canvas` | core 38개, CLI 단위 16개·HTTP 계약 13개·stream 5개, 서버 101개 통과·1개 ignored. localhost 포트 제한으로 sandbox 안의 HTTP 테스트가 실패해 허용된 로컬 실행으로 재검사함 |
| `task rust:test:package -- -p wa-canvas`에 해당하는 동일 batch | canvas 56개·worker 3개 통과 |
| `task rust:lint:package -- -p wa-core -p wa-cli -p wa-server -p wa-canvas` | all-targets clippy, warnings를 오류로 검사해 통과 |
| `task desktop:test` | 기존 Electron 정책·수명·gateway 56개 통과 |
| `task build:web`, `task build:services` | 웹 생산 빌드·Rust 서버/CLI 빌드 통과. 기존 chunk 크기 경고 존재 |
| `task cli -- design --help` | connect/status/disconnect/create/selection/apply 및 `--browser` 실제 parser 확인 |
| `WA_UDS_PRODUCTION=1 task test:web:e2e -- ui-design-surface.e2e.ts` | 최종 생산 빌드 11개 과제 통과, 실패·skip·flaky 0, 49.7초. 고정/스크롤·직접 폭 입력·목적 상태/back 복원 포함 |
| `WA_ELECTRON_E2E=1 task test:web:e2e -- ui-design-electron.e2e.ts` | 최종 소스의 Vite 개발 웹을 실제 Electron에서 실행. 개인 owner 생성·내부 선택 CLI·수정·undo/redo·좁은 창·125% 앱 확대·기기 저장·앱 재실행 1과제 통과, 8.2초 |
| `WA_ELECTRON_E2E=1 WA_CUA_IME_E2E=1 task test:web:e2e -- ui-design-electron.e2e.ts` | 별도 경로·로컬 서명의 실제 Electron에서 CUA 두벌식 조합·Escape·원문 저장·앱 재실행 통과. 입력기 설정 변경 없음. trusted start/update/input과 non-trusted end를 원래 값대로 기록 |
| `task test:web:e2e -- canvas-ide-collaboration.e2e.ts` | 기존 IDE 두 사용자 코드/CSV·개인 undo·충돌·CLI·권한·재시작 회귀 통과 |
| `task test:web:e2e -- team.e2e.ts --grep '팀 문서함'` | 격리 생산 서버에서 기존 발표 순서·선택 발표·따라가기·링크·PDF 회귀 통과 |
| `task fmt` | Rust 전체 포맷 통과. 웹/desktop 전체 포맷은 기존 파일 6개로 실패. 아래 보존 경계 참조 |
| `task docs:check`, `git diff --check` | Markdown 262개·JSON 653개·JSON 예시 9개 및 변경 공백 검사 통과. 외부 URL·문서 앵커 대상은 문서 검사 범위 밖 |

첫 과제는 1440→390→1440 반응형 글자 크기, 2100px보다 긴 페이지의 실제 높이와 공유 height 불변, 내부 제목 클릭→CLI 조회/문구 수정, undo/redo, 발표↔모의 상태 테스트, 편집 선택 복귀·재열기를 확인했다. 초기 테스트는 기존 발표 CSS의 iframe 입력 차단으로 실패했고 새 시안에 한정해 수정한 뒤 통과했다.

두 사용자 과제는 별도 브라우저 context·서로 다른 계정·동일 캔버스다. 모두 오프라인인 상태에서 각각 title/intro를 수정하고 재접속해 수렴했으며 각 사용자 undo가 상대 필드를 보존했다. 390/768 개인 보기·타인 선택 비노출, editor→viewer 회수, 동일 데이터로 서버 재시작 뒤 보존도 확인했다.

추가 실행은 아래의 보존된 run에 있다. 각 `results.json`과 소스·환경 JSON에서 실제 범위를 확인한다. UTC 파일명은 한국 시간 2026-10-27 실행이다.

| 근거 폴더 (`.analysis/product-tests/runs/` 아래) | 범위 |
| --- | --- |
| `2026-10-26T22-28-18-434Z-91331-8ea9e7b9` | 최종 완료 대조에서 현재 서버/CLI·입출력 소스의 기존 IDE 두 사용자 코드/CSV·undo·CLI·권한·재시작/복원 회귀를 다시 실행해 통과 |
| `2026-10-26T22-19-26-753Z-89310-52f34ee6` | 실제 macOS 두벌식 키 입력·조합 중 Escape·내용 보존·저장/재실행 통과. 최종 소스의 Vite 개발 웹과 별도 경로·ad-hoc 서명의 Electron. source hash 불변, `osImeTested: true`, `errors: []` |
| `2026-10-26T22-07-11-414Z-86238-53f1764d` | 최종 생산 웹 11과제. source hash 불변, 실제 CLI·두 계정·브라우저 개인·인디·자산/폰트·팀 사본·backup·정적 출력·성능·분할·HTML·목적 상태/back |
| `2026-10-26T22-08-37-237Z-86629-53792f3d` | 최종 소스의 Vite 개발 웹·실제 macOS Electron 개인 owner·125% 확대·선택/CLI/undo·저장/재실행, `errors: []`. 생산 웹은 별도의 11과제 실행 근거를 사용 |
| `2026-10-26T21-35-33-476Z-79747-705564d7` | 생산 웹 10과제. 보존한 인디 예제·bundle·8장 캡처의 원본 실행 |
| `2026-10-26T21-39-47-763Z-80618-5fd89a90` | 실제 Electron 125% 확대, DPR 1→1.25, CSS viewport 390 유지와 내부 hero-title 선택·CLI·undo·재실행 |
| `2026-10-26T20-16-38-681Z-58013-9b918ace` | 생산 시안 9과제, 두 계정·private bridge·자산/폰트·팀 사본·backup 새 owner·정적 출력·성능·분할·HTML |
| `2026-10-26T20-26-24-608Z-65088-bb3f5b69` | 인디 독립 복제의 자기 참조, 연결 대상 삭제/undo, portable 새 ID 복원 뒤 변형과 상세→목록 전환까지 강화한 실제 과제 |
| `2026-10-26T20-16-52-164Z-58150-b71cf1a5` | 실제 macOS Electron 개인 owner·CLI·undo·저장·재실행, `errors: []` |
| `2026-10-26T18-40-18-980Z-91046-68688a1b` | 기존 IDE 협업/CLI/복구 회귀 |
| `2026-10-26T20-16-02-997Z-57500-d99b7fc3` | 기존 생산 발표/따라가기/PDF 회귀 |
| `2026-10-26T20-57-09-502Z-71364-4708bba1` | 고정 요소·vh·중첩 스크롤 선택/입력, 16개 긴 시안, 자산/폰트 복원 |
| `2026-10-26T21-28-31-123Z-78286-a6514f12` | 직접 폭을 한 글자씩 입력하는 실제 키 이벤트와 반응형 왕복 재검증 |

성능은 최종 생산 run에서 새로운 브라우저 context, viewport 1600×1100, Chromium 156.0.8078.4, loopback·추가 지연 없음, 개인 기기 보기에서 **2,001요소의 공통 화면과 15변형(표시 요소 총 32,016개)**을 대상으로 했다. 탐색 시작→16개 전체 길이 확정은 약 **3.06초**, 목표 15초 이내였다. 서버는 `127.0.0.1:57677`, 앞선 backup 복원 후 `ui-design-86247/restored-owner`의 별도 저장소를 사용했고 해당 프로젝트는 2개 문서다. 측정 중 다른 시험 트래픽은 의도적으로 발생시키지 않았고 Electron 회귀는 이 실행이 끝난 뒤 수행했다. 이 값은 입력→다른 사용자 표시 지연이나 서버 commit 시간의 대체값이 아니며 다른 하드웨어·네트워크로 일반화하지 않는다.

인디 자료는 이번 외부 에이전트가 작성한 새 10화면/상태다. 테스트 재생은 그 파일을 고정 입력으로 사용하며 테스트 중 별도 외부 모델 API를 호출하지 않았다. 실제 CLI 생성·선택·변경 성공과 모델의 자유로운 의도 분기 성공을 구분한다. [독립 디자인 검토](design-review.md)는 세 material 수정과 스킬 안내 직접 회귀의 해결을 확인했으며 전체 OS/기기 인수를 대신하지 않는다.

완료 대조에서 생산 웹 최종 run의 28개 소스/바이너리와 OS IME run의 8개 fingerprint를 현재 파일과 비교해 모두 일치함을 확인했다. 이전 IDE run 이후 입출력 코드와 바이너리가 바뀐 것은 과거 결과로 대신하지 않고 위의 새 IDE 회귀로 확인했다. 2026-10-27 사용자 지시로 기존 미커밋 변경을 포함한 현재 checkout 전체를 커밋·푸시 범위로 확정했다. 이는 다른 피처의 미완료 검증까지 통과로 바꾸는 결정이 아니다.

[인디 예제와 가져오기 안내](examples/README.md), [실제 화면 8장과 원본 해시](../../screenshots/ui-design-surface-2026-10-27/README.md)를 보존했다. 기존 사용자 HTML·IDE·검증 원본을 이 예제로 대체하지 않았다.

`task fmt`가 지적한 `BrowserPanel.tsx`, `html-input.cjs`, `main.cjs`, `personal-preload.cjs`, `html-input.test.cjs`는 HEAD 원문에서도 미준수였다. `progressive-stream.cjs`는 작업 시작 때 이미 사용자 변경이 있던 파일이다. 이 6개를 무관하게 일괄 정리하지 않았다. `main.cjs`의 이번 변경은 개인 선택 IPC 허용 목록 한 줄이며 나머지 원문을 보존했다. 새 시안 소스와 변경한 웹 통합 파일은 지정 formatter를 적용했고 `git diff --check`가 통과했다. 따라서 전체 `task check`가 통과했다고 주장하지 않는다.

## A01~A10 대조

아래의 ‘제품 과제 통과’는 위에 식별한 실행 환경의 범위다. 독립 리뷰의 제한된 `ship`, 스킬 원문 검토, 실제 OS 입력·사용자 평가를 같은 판정으로 합치지 않는다.

| 기준 | 판정과 근거 |
| --- | --- |
| A01 | 제품 과제 통과. 긴 홈/footer·변경 후 높이·전체 보기, 16개 긴 시안·한도/재시도, 고정 요소·내부 스크롤 경계를 생산 E2E에서 확인 |
| A02 | 제품 과제 통과. 같은 정본의 390/768/1440·직접 640 입력, 모바일 수정의 데스크톱 반영, zoom/DPR와 CSS 폭 분리. 물리 모바일 실기는 아님 |
| A03 | 제품 과제 통과. 브라우저 개인·Electron 개인·팀 내부 요소의 실제 CLI 조회/수정, 여러 창 모호함·분할 활성 pane·읽기 전용·숨겨진 선택·키보드/휠. 실제 OS 배율 설정 변경은 아님 |
| A04 | 실제 CLI 적용·undo/redo·요청 외 필드 보존·동일 필드 충돌 거부 통과. 외부 에이전트의 예제 작성과 고정 E2E 재생을 구분하며 임의 외부 모델 응답을 보장하지 않음 |
| A05 | 제품 과제 통과. 10화면/상태·연결 목록, 공통 변형·독립 복제 자기 참조, 목적지 삭제/undo, portable 새 ID 복원 후 전환 |
| A06 | 제품 과제 통과. 문서/다이어그램/시안 혼합 발표, 검색/목록/폼/메뉴/모달·back/reset·목적 상태 복원, 발표/편집 위치 복귀와 기존 따라가기 회귀 |
| A07 | 제품 과제 통과. 개인 재열기·앱 재실행·명시 팀 사본·자산/폰트 포함 portable 새 저장소·backup 새 owner 복원. 모의 입력·선택·연결 비밀정보는 원문과 분리 |
| A08 | 실제 두 계정 과제 통과. 오프라인 필드별 변경·재접속 수렴·각자 undo·선택/폭 격리·권한 회수·서버 재시작 |
| A09 | 제품 과제 통과. 생산 웹·실제 Electron·HTML/IDE·발표/PDF·따라가기·초안 복구·성능·실제 macOS IME 통과. 전체 fmt의 기존 실패는 별도 보존 |
| A10 | 스킬 분기·현재 명령 대조와 이번 에이전트의 신규 시안 작성·CLI 실행 확인. 아래 의도별 대조는 스킬 원문 검토이며 여러 외부 모델의 실시간 응답 평가가 아님 |

스킬은 다음 의도로 대조했다. 명확한 시안은 `ui-design`, 단일 파일 실행 게임은 HTML, 여러 파일/서버 작업은 IDE로 간다. 목적이 없는 ‘게임을 만들어줘’는 의도를 질문한다. 선택한 제목의 명확한 수정은 selection/apply로 바로 반영하고, 모바일 한정 요청은 같은 정본의 breakpoint를 수정한다. 완전히 다른 안을 요청하면 별도 시안을 만든다. 자유 제안을 맡긴 경우 색·글자·배치·이미지·분위기를 제안하며 필수 설문이나 새 AI 계정을 요구하지 않는다. 실제 설치 capability와 help를 사용하고 없는 명령을 가정하지 않는다.

## 실제 OS IME 후속과 실행 한계

초기 macOS 두벌식 IME 검사는 세 번 native focus 단계에서 멈췄다. 기존 Accessibility/postEvent 권한은 확인됐지만 테스트 PID의 `active=false`, `focusedAttributes={}`였고, 대상 확인 없이 키 입력을 보내지 않았다. 당시 기록은 `.analysis/product-tests/runs/2026-10-26T18-26-59-001Z-85725-27e54bd8/ui-design-electron/ime-native-window.json`과 `ime-focus.json`으로 보존한다.

후속 검사에서는 실행 중인 다른 Electron과 구분되는 별도 app 경로·새 개인 프로필을 사용했다. npm Electron 원본의 봉인 자원이 없어 복사본 검사가 실패한 사실을 확인했고, 기존 패키징과 같은 ad-hoc 서명을 테스트 복사본에만 적용했다. CUA에서 정확한 경로와 창 제목을 확인하고 현재 활성 두벌식 입력기로 `gksrmf`를 눌러 `한글`을 조합했다. 이어 `gks` 조합 중 Escape, 편집기·`한글 한` 원문 보존, 저장과 앱 재실행을 확인했다. 복사한 런타임만 정리했고 사용자 앱·프로필·입력기 설정은 변경하지 않았다.

`compositionstart/update/input`과 Escape keydown은 `isTrusted=true`, `compositionend`는 `false`로 관찰됐다. 처음의 trusted end 단언 실패를 보존하고, 종료 플래그를 바꾸거나 직접 CompositionEvent/한글 문자열을 삽입하지 않았다. 실제 OS 키로 단계별 `ㅎ→하→한`, `ㄱ→그→글`이 만들어진 기록과 저장/재실행을 판정 근거로 삼았다. [공개 가능한 이벤트·환경·해시](../../screenshots/ui-design-surface-2026-10-27/macos-ime.json)와 [원본 화면](../../screenshots/ui-design-surface-2026-10-27/macos-native-ime.png)을 보존한다.

Windows·모바일 실기·스크린리더·별도 OS 배율 변경·물리 키보드를 사람이 누른 검사와 서명/공증된 배포본은 이번 실행 근거가 아니다. 기존 후속 인수 항목을 보존한다. 실제 OS IME까지 확인해 UDS-11/12를 완료했으며 전체 저장소의 `task check`나 다른 피처의 미완료 인수를 함께 완료 처리하지 않는다.
