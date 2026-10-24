# Rust 기기 실행

`wa-device`는 egui 앱이 소유하는 Rust 실행 프로세스의 시작·인증·중계·종료를 관리한다. 문서 owner는 기존 협업 서버이고, 실행 프로세스는 앱을 실행한 기기에서 `wa-server --device-authority` 모드로 시작한다. 새 경로에는 React·Electron·Node gateway가 필요하지 않다. 기존 클라이언트 소스와 명령은 보존한다.

egui의 오브젝트별 개인 연결·늦은 응답·캔버스 실제 결과와 해제 경계는 [개인 binding과 수명](../../docs/design/rust-device-bindings.md)을 따른다. 서비스와 작업 루트만 공통이며 PTY·DB·코드·파일/Git·브라우저/창·HTTP/가져오기 상태는 오브젝트마다 분리한다.

## 연결과 수명

앱은 로그인 후 `DeviceConfig`에 협업 URL, 현재 token, 개인 profile 경로, 선택한 작업 폴더, 같은 배포의 `wa-server` 경로를 전달해 `DeviceService::start`를 명시 호출한다. 이 호출만으로 문서의 오브젝트를 실행하거나 폴더·DB를 다시 연결하지 않는다. 시작 실패·권한 실패는 다른 서버의 실행으로 대체하지 않는다.

- 서버 URL과 사용자 ID의 해시별 profile에 UUID와 단일 실행 잠금만 저장한다. 같은 논리 오브젝트 ID의 폴더·DB·세션은 각 프로세스의 메모리에 따로 존재한다.
- 협업 bearer를 실제 `/api/me`로 확인해 소유자를 고정한 뒤, 임의 포트의 loopback endpoint를 연다. 각 요청은 bearer와 별도의 256bit 기기 key를 함께 요구한다. 매 요청의 현재 프로젝트 참여 상태를 협업 서버에서 다시 확인한다.
- token·key·CLI descriptor는 private 임시 폴더의 0600 파일이다. OS 비밀 저장소에는 저장하지 않는다. 재시작 시 직접 로그인·연결·실행하며 이전 개인 세션을 복구하지 않는다. Windows ACL·실기는 후속 항목이다.
- UI는 `DeviceService`를 단독 소유하고, 작업 스레드에 `service.client()`의 `DeviceClient` 복사본을 넘긴다. 로그아웃·연결 해제·앱 종료의 `shutdown()`은 복사한 핸들까지 회수하고, 자식 stdin을 닫아 PTY·코드·DB·콘텐츠 세션을 정리한다. 임시 인증 파일도 제거한다.
- 프로젝트 회수·로그아웃·서버 접근 실패는 개인 세션을 중지한다. 공유 수신·재접속·앱 재시작은 명령 실행을 승인하지 않는다.

CLI는 `task cli -- --server URL --device-descriptor PRIVATE_PATH runtime ...`으로 같은 실행 서비스를 사용한다. 개인 bearer 설정은 기존 CLI 설정 절차를 따른다. descriptor가 없으면 `DEVICE_REQUIRED`를 반환하고 협업 서버에서 대신 실행하지 않는다. descriptor 경로는 앱의 기기 연결 화면에서 확인한다.

## 실행 API

기본 경로는 기기 endpoint의 `/api/canvases/{canvas}/runtime`다. 개인 실행은 viewer도 가능하다. 공유 문서 쓰기·결과 게시·프로젝트 관리는 기존 역할을 유지한다. 다른 사용자의 파일·프로세스·비밀은 기기 key만 있거나 같은 프로젝트라는 이유로 열리지 않는다.

| 자원 | 경로와 경계 |
| --- | --- |
| 작업 폴더 | `/workspaces` 연결/목록, `/{id}` 해제, `/{id}/files` 목록, `/{id}/file?path=` 읽기. 상대 경로·canonical 범위를 확인한다. 파일 저장은 PUT의 `confirm`과 기존 파일 `expectedSha256`를 요구한다 |
| PTY | `/terminals` 생성·목록, `/{id}` 출력/종료, `/input`·`/resize`. `/access {userId,allow}`로 관찰을 명시 허용하고 `/control {userId}`로 단일 입력 담당자를 지정한다. 다른 사람의 입력에는 기존 쓰기 역할도 필요하다 |
| 코드 | `/code/preview`가 현재 원문·언어·작업 폴더·revision·digest와 실행 파일 SHA256을 고정한다. `/code/{id}/start`는 해당 검토와 확인을 다시 검사한다. `/cancel`·deadline·출력 한도, DELETE 기록 해제, `/publish`의 별도 문서 쓰기 검사로 연결한다 |
| Git | `/git/{workspace}`의 `status/log/branches/files/diff`, `target=commits/worktree`, `path/oldPath`로 개인 checkout/하위 폴더/worktree를 읽는다. HEAD 고정·rename/삭제·미추적 분리와 기존 출처 snapshot 계약을 유지한다 |
| DB | `/connections`에 `wa-db::ConnectionConfig`로 SQLite/MySQL/PostgreSQL을 연결한다. `/catalog`·`/columns`·`/rows`·`/query`와 `/db-jobs` 취소·조회, `/access` 명시 공유, DELETE 연결 해제를 제공한다. URL/비밀번호는 저장·반환·공유하지 않는다. 원격 DB에는 작업 폴더를 요구하지 않는다. 기존 `/databases` SQLite API도 보존한다 |
| HTTP·HTML | `/http`·`/html`을 사용자가 명시 요청한다. 요청은 기기의 localhost·네트워크에서 수행하고 결과는 자동 게시하지 않는다 |
| HTML·Figma 변환 | `/imports`에서 HTML 원문/URL/승인 작업 폴더/소유 브라우저 DOM/Figma JSON을 개인 작업으로 변환한다. 실제 CDP 측정과 편집 가능한 노드·상대 CSS/이미지/폰트·원문·누락 경고를 보존한다. `/source` 원본은 개인 열람이며, `/assets`의 별도 검토·편집 권한 검사 뒤 공유 자산과 공통 UI 변경으로 게시한다. [사용법·한도](../../docs/design/rust-imports.md) |
| 브라우저 | `/browsers`의 Rust 콘텐츠 host가 설치된 Chromium을 별도 임시 프로필로 제어한다. 쿠키·localhost·탭·입력·JPEG/PNG·DOM 요소 선택·프리뷰 소스 표식, 명시적 공유·단일 입력 담당·회수를 연결한다 |
| 외부 창 | Linux X11에서 `/native-windows/registrations` POST에 `{windowId,pid,title,label,confirmation:"register-exact-window"}`를 전달한다. PID 시작 시각까지 고정한 일회 등록만 세션으로 소비한다. x11rb가 그 창만 캡처하고 `xdotool`의 고정 인자 호출이 명시 입력을 수행한다. root/데스크톱 캡처는 등록하지 않으며 해제 시 원래 앱을 종료하지 않는다 |
| 에이전트·미디어 | `/workers/profile`에 검토한 개인 JSON과 `allowProcess`·`confirm`으로 등록하고, `/workers`에 정확한 `runId`/`jobId`·`configDigest`·`confirm`으로 기존 Rust CLI worker를 시작한다. GET/DELETE worker 조회·중지, DELETE `/workers/profile/{id}`로 비밀 설정과 worker를 해제한다. viewer도 개인 준비·실행·검토를 하고, 문서 적용은 기존 쓰기 권한을 요구한다 |
| 확장 | `/extensions/grants`에서 owner·기기·canvas·object·패키지 SHA·요청 digest를 고정한 개인 승인/실행/회수를 제공한다. SDK의 `http.get`, `workspace.read`, 검토한 `code.run`, 읽기 전용 `db.query`만 좁은 native bridge를 통과한다. iframe에는 기기 key나 무제한 IPC를 전달하지 않는다. [bridge 검증과 실제 포인터 조작의 구분](../../docs/design/rust-extension-device.md)을 따른다 |

공유 live 세션의 중계는 협업 서버의 `/devices`가 담당한다. 등록·poll·응답과 pending 큐는 메모리·TTL·본문 크기·동시 요청 수로 제한하며 백업하지 않는다. 중계는 생성·폴더 연결·명령 실행 API를 허용하지 않는다. 세션 소유 기기가 현재 역할과 명시 grant를 검사하고, 서버도 응답 반환 직전에 참여 상태를 재검사한다.

기기 DB 연결은 연결 확인 중인 요청을 포함해 최대 128개다. 연결을 확인하기 전에 자리를 예약하고 실패·해제·프로젝트 회수 때 돌려준다. 같은 사용자의 SQL 작업은 여러 연결에 나눠 요청해도 동시에 4개까지만 허용한다. `wa-db`의 연결별 조회 한도와 별도로 기기 API에서 한도를 검사하고 작업 등록을 같은 잠금 안에서 수행한다.

worker 프로필의 실행 파일은 canonical 경로와 SHA256으로 고정하며 시작 때와 CLI의 실제 spawn 직전에 재검사한다. 도구 인자·환경·실행 경로는 기기의 0600 임시 프로필에만 저장하고, 협업 서버에는 기존 CLI가 허용한 안전한 adapter/provider metadata만 등록한다. 프로필 ID는 협업 URL·사용자·기기·캔버스·도구 종류로 구분한다. 해제 응답은 개인 파일 제거와 서버 metadata 회수 확인을 따로 표시한다.

CLI의 별도 모델·미디어 process group은 부모 pipe lease에 등록한다. 취소·프로젝트 회수·로그아웃·기기 프로세스 종료로 stdin이 닫히면 CLI guardian이 해당 그룹과 자손을 종료한다. spawn과 등록은 같은 짧은 잠금으로 보호해 종료와 생성의 경합을 막는다. 다른 세션이나 사용자의 프로세스에는 신호를 보내지 않는다. 임의로 세션을 벗어나는 악성 프로그램을 봉쇄하는 OS sandbox는 아니다. 기기 서비스의 Tokio worker thread는 2개로 제한해 여러 참여자 인스턴스가 CPU 수만큼 스레드를 중복 생성하지 않도록 한다.

## 콘텐츠 엔진과 라이브러리

Chromium은 사용자가 설치한 엔진을 발견하거나 `WA_CHROMIUM_BINARY`로 지정한다. `--no-sandbox`로 자동 완화하지 않는다. 새 Chromium의 profile·제어·인증·수명은 Rust가 소유하며, 사용자 콘텐츠의 JavaScript는 Chromium 안에서만 실행한다. `wry`의 앱 내 웹 콘텐츠 표시와 협업용 격리 브라우저 세션의 화면 중계는 목적이 다르다. 제품 UI·권한·문서 정책을 JS에 위임하지 않는다.

CDP WebSocket은 기존 네트워크 라이브러리 `tungstenite 0.29.0`을 사용한다. X11은 `x11rb 0.13.2`, 이미지 인코딩은 기존 `image 0.25.10`, PTY는 기존 `portable-pty 0.9.0`을 사용한다. tungstenite·x11rb의 고정 crate manifest는 `MIT OR Apache-2.0`이다. Chromium의 배포 조건은 별도이며 이 패키지가 브라우저 엔진 바이너리를 번들하지 않는다. 프로세스 실행과 X11은 OS sandbox가 아니므로 허용한 도구 자체의 시스템 권한은 유지된다.

공식 계약은 [CDP Page](https://chromedevtools.github.io/devtools-protocol/tot/Page/), [CDP Input](https://chromedevtools.github.io/devtools-protocol/tot/Input/), [tungstenite](https://docs.rs/tungstenite/0.29.0/tungstenite/), [x11rb](https://docs.rs/x11rb/0.13.2/x11rb/)를 따른다. 기존 자체 `apps/browser-host/engine.mjs`·`apps/native-host/policy.cjs`의 기능과 공개 응답을 대응시켰으며 원본을 보존했다.

구조 비교는 고정 레퍼런스 FigCraft `594dc8c6…`의 `crates/mcp/src/backend.rs`에서 렌더링 관찰과 엔진 명령을 구분하는 경계를, OpenPencil `d155cd08…`의 `crates/op-host-native/src/context/provider.rs`에서 플랫폼 수명과 thread 제약을 확인했다. 코드를 제품으로 복사하지 않았으며 MCP는 구현 대상에서 제외한다. 레퍼런스 소스 존재나 placeholder는 실행 검증으로 세지 않는다.

## 검증

`task test:rust -- -p wa-server -p wa-cli -p wa-device`, `task rust:lint:package -- -p wa-server -p wa-cli -p wa-device`, `task verify:rust-device`가 새 Rust 실행 경로를 검사한다. `task verify:rust-device:linux`는 현재 소스를 별도 Linux 이미지로 고정해 자체 Xvfb의 정확한 테스트 창까지 검사한다. 두 물리 기기·egui 화면 조작·원격 DB 실기는 이 package의 loopback API 시험과 별도다. 새 결과의 소스 해시와 실제 통과 범위는 각 `.analysis/task-runs/rust-device*` 보고서에 기록하며, 과거 Node/Electron 검증을 재사용하지 않는다.
