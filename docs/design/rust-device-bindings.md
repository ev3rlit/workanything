# Rust 기기 오브젝트의 개인 연결과 수명

[최신 macOS 실제 42경로](evidence/2026-10-22-rust-device-frozen-macos.json)는 2026-10-22에 server·CLI·검증기를 임시 sibling 디렉터리에 고정한 뒤 실행했다. viewer의 개인 실행과 문서 쓰기 거부, 타인 known-ID/회수·PTY 자식 정리, SQLite·기기 확장·에이전트/미디어 worker·격리 Chromium·HTML/Figma 가져오기와 탈퇴/종료를 확인했다. 이 API 검증을 egui 포인터 조작·Linux X11 장시간·MySQL/PostgreSQL 엔진 검증으로 합산하지 않는다. 직접 `target/debug` 경로를 사용한 앞선 `.analysis/task-runs/rust-device-20261022T004124Z.json`도 보존하며, 새 결과가 실제로 별도 실행한 근거다.

기준일: 2026-10-22. 기존 React/Electron과 협업 프로토콜을 보존하고, 새 egui 앱의 실행은 `wa-device`가 소유하는 별도 Rust 프로세스에서 수행한다. 일반 브라우저나 협업 서버 관리자의 `--workspace-root`를 개인 실행의 대체 경로로 사용하지 않는다. 프로젝트 viewer도 자기 기기에서 실행하지만 문서 쓰기와 타인 기기의 제어 권한은 별도로 검사한다.

## 앱에서 사용

캔버스에 해당 오브젝트를 놓고 선택한 뒤 **내 기기 연결·실행**을 연다. 기기 연결은 사용자가 명시적으로 시작한다. 터미널·코드·파일/Git에는 승인된 작업 폴더와 오브젝트별 폴더 연결이 필요하다. DB의 PostgreSQL/MySQL 원격 연결은 작업 폴더 없이 TLS·계정을 검토해 연결한다. 테이블 탐색·행 정렬/필터/페이지·읽기 전용 SQL 실행과 취소는 해당 오브젝트의 개인 결과로 남는다. 결과를 문서에 쓰는 동작은 별도의 공유 버튼과 기존 문서 쓰기 권한을 요구한다.

터미널은 개인 셸 시작 후 ANSI 화면·입력·resize·선택/복사·스크롤을 제공한다. 소유자는 관찰할 사용자와 단일 입력 담당자를 명시하고 회수할 수 있다. 타인 기기의 공유 터미널은 별도 관찰 상태이며, 해당 카드를 삭제하거나 관찰을 닫아도 소유자의 프로세스를 종료하지 않는다. 알고 있는 세션 ID만으로 관찰·입력·resize·종료를 허용하지 않는다.

브라우저·외부 창·HTTP/OpenAPI·가져오기에는 오브젝트마다 별도의 URL, 헤더, 선택 세션, 응답, 이미지와 원본 초안을 보관한다. 브라우저는 개인 Chromium 프로필에서만 스크립트를 실행한다. 외부 창은 Linux X11의 정확한 창/PID/시작 시각을 등록한 경우에만 연결하고, 연결 해제는 원래 앱을 종료하지 않는다. HTTP 쓰기 요청, 코드 실행, 원본 가져오기와 게시에는 각각의 명시 동작이 필요하다.

## 저장하지 않는 상태

`DevicePanel`의 서비스·기기 루트만 공통이며 `ObjectBinding`은 `objectId`마다 고유한 메모리 token, workspace ID, PTY, DB 연결/job, 코드 검토/실행, 파일/Git 결과와 `RuntimeContent`를 갖는다. 선택 변경은 실행하지 않는다. 비동기 응답은 `canvas + binding token + request key`로 원래 연결에만 적용한다. 삭제 후 같은 ID로 새 오브젝트를 만들어도 이전 token의 결과를 적용하지 않고, 뒤늦게 만들어진 세션은 해제한다. 같은 연결의 DB 해제·PTY 종료 이후 도착한 오래된 poll도 폐기한다.

캔버스의 개인 미리보기는 `Content` 메모리에만 전달한다. 실제 터미널 그리드, DB 행, 코드/파일/Git 응답과 브라우저/창 프레임을 표시하며, 공통 명령이나 Yrs 상태에 넣지 않는다. ANSI 미리보기는 상위 128열·56행으로 제한하고 원래 PTY의 크기·입력·선택·IME를 바꾸지 않는다. 화면 밖의 브라우저/창 사진 요청은 중지하지만 프로세스·DB job·PTY 상태와 보안 수명 검사는 유지한다.

삭제·오브젝트의 개인 연결 해제는 해당 소유 세션만 정리한다. DB 연결 해제는 진행 조회를 취소하고 연결/결과 핸들을 제거한다. 코드 DELETE는 실행 취소와 검토 기록 해제를 함께 수행한다. 브라우저/창은 그 binding에서 직접 만든 세션만 종료하고 관찰한 외부 세션은 건드리지 않는다. 가져오기 원본/job은 취소·폐기한다. 로그아웃·기기/문서 scope 변경·앱 종료는 서비스와 복제한 요청 핸들을 회수한다.

token/key/descriptor는 0700 임시 폴더의 0600 파일이며 자동 복구하지 않는다. 앱 소유자의 SIGKILL도 자식 stdin EOF로 처리하고 알려진 세 파일만 지운다. 같은 폴더의 알 수 없는 파일이나 사용자 작업 파일은 삭제하지 않는다. 서비스와 코드/worker의 소유 process group만 종료하며, 임의 악성 프로그램을 봉쇄하는 OS sandbox라고 주장하지 않는다. Windows ACL·실기 검증은 승인된 후속 항목이다.

기기 서비스 시작 자체도 비동기이므로 `DeviceStart`는 캔버스와 시작 UUID를 함께 전달한다. 연결 해제·로그아웃은 UUID를 무효화하고, 완료 시 현재 API의 authority·사용자와 descriptor를 다시 대조한다. 불일치한 성공 결과는 즉시 종료하고 이전 로그인 오류도 현재 화면에 덮어쓰지 않는다.

## 보존한 Electron 클라이언트

`task desktop:run`의 **연결 설정… → 개인 기기 실행**에서 작업 폴더를 선택하고 이번 앱 세션의 실행을 명시적으로 켠다. 승인은 설정 파일에 저장하지 않는다. 인증된 사용자의 첫 실행 요청에서 `wa --server AUTHORITY device serve --profile PATH`를 시작하며, token과 폴더는 첫 stdin JSON 줄로만 전달한다. 이 CLI가 동일한 `wa-device::DeviceService`와 Rust relay를 소유한다. 새 egui 앱은 이 Node 경로를 사용하지 않는다.

기존 서버 URL·localPort·userData 및 origin을 바꾸지 않기 위해 Electron session의 HTTP(S) protocol handler가 번들 UI만 제공하고 협업 API·WebSocket은 원래 서버로 보낸다. 원래 origin의 localStorage/IndexedDB를 유지한다. 기기 runtime 경로만 로컬 Rust endpoint로 전달하고, 개인 key는 main process에서만 붙인다. 다른 출처·불투명 iframe은 Electron의 Chromium 제공 `request.initiatorOrigin`이 현재 authority와 정확히 같지 않으면 거부한다. HTTP 헤더만으로 출처를 판단하지 않는다. 이 API는 고정한 Electron 44.9.2에 제공된다. [공식 protocol 계약](https://www.electronjs.org/docs/latest/api/protocol/#protocolhandlescheme-handler)과 [session.fetch의 handler 우회 계약](https://www.electronjs.org/docs/latest/api/session/#sesfetchinput-init)을 따른다.

로그아웃·서버/폴더 변경·실행 해제는 CLI stdin을 닫아 Rust 서비스와 relay를 회수한다. 앱 자체가 SIGKILL되더라도 stdin EOF가 같은 수명을 닫는다. 협업 서버 operator 폴더를 암묵적으로 실행하지 않으며, 일반 브라우저의 실행 요청은 기기 실행 서비스 필요 오류와 연결 안내를 받는다. viewer의 개인 실행과 문서 쓰기 권한은 분리한다.

## 파일·Git 경계

파일 저장은 현재 SHA256, 명시 `confirm`, 1MiB bounded read, 앱 내부 동시 쓰기 잠금, 임시 파일 fsync와 최종 원본 확인을 사용한다. 같은 SHA로 경합한 두 앱 요청 중 하나만 성공하며 기존 mode를 유지한다. 비협조적인 외부 편집기가 최종 확인과 rename 사이에 쓰는 것을 운영체제의 완전한 CAS로 봉쇄하지는 못한다.

Git은 읽기 전용 `status/log/branches/files/diff`를 제공한다. `target=commits`의 HEAD는 한 번 관찰한 commit으로 고정한다. `target=worktree`는 관찰 HEAD 대비 index+작업 트리의 추적 파일 변경이며, 미추적 파일명은 별도 배열이다. 파일 내용 전체를 원자적으로 고정한 스냅샷을 의미하지 않는다. 연결 폴더의 하위 경로·한국어·공백·rename의 old/new 경로를 literal 인자로 전달하고 `--relative`로 범위를 유지한다. clean/process filter, 외부 diff, textconv, pager, hook과 fsmonitor의 실행을 끈다. push·reset·checkout 같은 쓰기 API는 추가하지 않는다.

## 확장과 개인 픽셀

확장은 [좁은 승인 bridge](rust-extension-device.md)를 통해 `http.get`, `workspace.read`, 검토한 `code.run`, 읽기 전용 `db.query`를 제안한다. 소유 기기·캔버스·오브젝트·현재 패키지 전체 지문·정확한 요청 digest를 고정하고 실행/회수를 명시한다. 비밀 헤더·연결 ID·경로는 개인 실행 설정이며 iframe에 기기 key나 범용 shell을 열지 않는다. 문서 편집은 기존 manifest/서버 권한을 그대로 사용한다. MCP는 구현 범위에서 제외한다.

캔버스와 GPU는 같은 제한된 `WidgetRaster` PNG를 개인 미리보기 입력으로 사용한다. 위젯의 own body와 디자인 자식을 구분하고 회전·상위 클립·그룹 효과를 한 번 합성한다. `render_export_with_previews`는 개인 widget 배열을 받지 않는다. 공유는 검토한 `effectSnapshot` PNG를 명시 게시한 경우뿐이며, GPU 실패 시 내보내기는 이미 공유한 인증된 PNG와 상태 경고를 사용한다. [Shader·정적 fallback 경계](rust-materials.md)를 함께 따른다.

## 검증 범위

`device_panel::tests`는 오브젝트 전환·늦은 PTY/DB 응답·삭제/동일 ID 재생성·해제 후 응답 폐기·로그아웃 초기화를 검사한다. `runtime_content::tests`는 두 오브젝트의 URL/비밀 헤더/HTTP 응답 channel 분리와 폐기된 수명을, `terminal_view::tests`는 ANSI bounded snapshot이 원래 그리드를 변경하지 않음을 검사한다. 이들은 실제 GUI 포인터 조작을 대신하지 않는다.

`task verify:rust-device`와 `verify:rust-device:linux`는 새 서버·CLI·기기 실행 바이너리를 사용한 별도 실제 API 검증이다. 실제 프로세스·PTY·DB·Chromium·소유 X11 창, 명시 grant와 권한 회수, worker 자손 종료, 원본 가져오기와 파일 CAS를 확인한다. Linux의 source archive/바이너리 hash와 실행별 JSON을 보존하며, 과거 Node/Electron 결과나 한 호스트의 두 프로세스를 두 물리 기기 검증으로 표시하지 않는다. 최신 실행 근거와 새 egui 조작 결과는 [전환 기록](rust-transition.md)에서 구분해 추적한다.

[Linux 실제 42경로](evidence/2026-10-22-rust-device-linux-object-runtime.json)와 [개별 결과](evidence/2026-10-22-rust-device-linux-object-runtime-cases.json)는 고정한 `verify_device`·서버·CLI 바이너리와 격리 X11 실행의 근거다. 새 Electron `device serve` 명령을 추가하기 전 snapshot이므로 그 명령의 검증으로 재사용하지 않는다. `verify_device`와 `verify_material`은 Cargo example 출력 이름이 충돌하지 않도록 별도로 명명한다.

[후속 macOS 기기 41경로](evidence/2026-10-22-rust-device-object-runtime-macos.json)는 Electron helper와 PTY 세션 종료 보완 뒤 새 서버·CLI 바이너리를 사용했다. 별도 사용자/기기 권한·회수, owner SIGKILL, 실제 PTY/SQLite/HTTP/검토 코드·확장 capability4종·agent/media CLI 자손 수명·Chromium·HTML/Figma 가져오기·파일 CAS를 다시 실행했다. MySQL/PostgreSQL 실제 엔진 검증과 egui 포인터 조작은 별도 근거다.

[macOS 실제 42경로](evidence/2026-10-22-rust-device-owned-pty-macos.json)는 같은 전체 경로에 HUP 무시 background 작업의 명시 DELETE 종료와 무관한 서버 세션 프로세스 보존까지 추가했다. 추가 fixture의 초기 POST `/stop` 오류는 실제 API 계약 DELETE로 수정했으며, 그 오류를 기기 서비스 장애로 보고하지 않는다.

[빌드 freshness 보강 뒤 Linux 43경로](evidence/2026-10-22-rust-device-fresh-linux.json)와 [개별 결과](evidence/2026-10-22-rust-device-fresh-linux-cases.json)는 target cache의 `sharing=locked`를 확보하고 VM 안에서 frozen 제품 파일의 mtime를 올린 뒤 실제 core/canvas/DB/import/device/CLI/server 재컴파일을 거쳤다. PTY background 종료와 무관한 세션 보존, 실제 X11 등록/입력/이미지, 나머지 전체 API 경로를 다시 통과했다. 해당 실행 폴더의 source archive·Dockerfile·`build.log`·binary hash를 함께 보존한다. 이후 첨부 MIME과 이미지 decoder 예산 보완은 별도 source 변경이며 이 snapshot의 통과를 그 변경에 자동 적용하지 않는다.

[보존한 Electron의 실제 Rust 연결 9경로](evidence/2026-10-22-electron-rust-device.json)는 별도 프로필의 실제 Electron renderer·새 Rust 서버/CLI/기기 프로세스를 실행했다. 원래 origin·IndexedDB 유지, 기본 실행 off, 일반 브라우저의 operator fallback 거부, viewer 개인 PTY/파일/resize와 문서403, 유효 bearer를 가진 불투명 iframe 거부, logout과 parent SIGKILL 뒤 helper/descriptor/실행 중 background 작업 종료를 확인했다. 폴더 선택과 종료 확인 dialog 응답은 이 소유 테스트 앱에서 mock했으며 실제 포인터나 키보드 조작의 증거는 아니다. 서버/CLI/웹 manifest와 Electron main/gateway 소스 hash를 기록했다.

이 검증에서 header만으로 출처를 판정한 초기 구현의 실제 iframe 거부 실패와, foreground/shell group만 종료해 HUP을 무시하는 background 작업이 남은 실패를 확인하고 수정했다. 후자는 정확한 PTY 세션의 `getsid/getpgid`로 확인한 그룹만 종료하며 반복 stop은 무효화한다. 현재 서버 세션의 무관한 sleep 프로세스를 보존하는 실제 회귀도 추가했다. `.analysis/task-runs/electron-device-2026-10-21T22-24-56-473Z-8f3aa00e/report.json`과 `electron-device-2026-10-21T22-32-36-141Z-725b60ce/report.json`의 실패 원본은 보존한다. 같은 호스트의 이 결과를 별도 물리 기기나 Windows 검증으로 확대하지 않는다.
