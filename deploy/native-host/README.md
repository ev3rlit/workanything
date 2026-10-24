# 선택한 Linux X11 창 연결

제품 이미지의 Electron 의존성은 이 폴더의 `package.json`과 `package-lock.json`에 고정한다. 2026-10-24 폐기된 검증 환경에서 두 파일을 내용 변경 없이 옮겼으며, 제품 Dockerfile은 이 경로를 직접 사용한다.

**2026-10-24 명령 정리:** 사용자 요청으로 `verify` 계열 및 전용 검증 준비·수집 태스크를 제거했다. 아래의 해당 명령과 실행 결과는 과거 기록으로 보존하며, 현재 실행 가능한 명령은 루트 Taskfile의 `task --list`를 기준으로 한다. 일반 빌드·테스트·운영 명령은 유지한다.

NativeWindow는 운영자가 현재 실행 중인 OS 창을 명시적으로 등록한 뒤 협업 캔버스에 연결하는 선택 기능이다. 일반 데스크톱 앱의 권한을 넓히지 않는다. 별도 Electron 44.9.2 호스트의 sandbox renderer가 선택한 창의 OS 스트림을 받고, Rust 서버가 인증한 JPEG 프레임과 형식이 제한된 입력을 중계한다. 화면은 기본적으로 생성자 개인에게만 보인다. 서버 관리자이면서 프로젝트 관리자인 생성자만 팀 공유와 입력 담당자 변경을 할 수 있다. 현재 캔버스의 편집 권한과 호스트의 단일 입력 담당자 조건을 모두 만족해야 OS 입력을 보낸다.

현재 지원 경로는 **전용 Linux X11 세션**이다. macOS·Windows·Wayland/PipeWire 지원으로 확대 해석하지 않는다. X11의 전역 초점은 같은 디스플레이의 다른 앱과 경쟁할 수 있다. 호스트는 각 XTest dispatch 직전에 대상 PID의 시작 시각, X11 창 PID와 초점 및 현재 입력 권한을 재확인한다. 이미 OS에 전달한 단일 입력 명령은 되돌리지 못한다. 개인 데스크톱 전체를 무인 제어하는 경로로 사용하지 않는다.

## 실행과 등록

필요 구성은 Node 22.13 이상, 루트 workspace에 고정한 Electron 44.9.2, Linux X11, `xdotool`이다. npm workspace는 새 런타임 의존성을 추가하지 않는다. `xdotool`은 셸 코드 없이 `execFile` 인자 배열로 호출한다.

서버와 별도 호스트에 같은 `WA_NATIVE_WINDOW_HOST_TOKEN`을 private 환경/secret으로 제공한다. 운영자 로컬 등록용 `WA_NATIVE_WINDOW_OPERATOR_TOKEN`은 서로 다른 32byte 이상 값이어야 하며 서버나 문서에 넣지 않는다. 기존 외부 프로세스 실행과 같이 서버의 `--workspace-root` opt-in이 필요하다.

```sh
# 전용 X11 세션의 별도 터미널. 값은 private 환경/secret에서 제공한다.
export WA_NATIVE_WINDOW_OPT_IN=1
export WA_NATIVE_WINDOW_BIND=127.0.0.1:4789
task native:host

# 서버에는 host URL/token만 제공한다. operator token은 전달하지 않는다.
export WA_NATIVE_WINDOW_HOST_URL=http://127.0.0.1:4789
task run -- --workspace-root /srv/workanything/workspaces
```

등록은 호스트와 같은 장치의 loopback에서만 가능하다. 운영자가 직접 선택한 창의 X11 ID, PID와 정확한 제목을 로컬에서 확인한 뒤 다음 명령을 실행한다. 이 값들은 공유 캔버스에 저장하거나 동료에게 전달하지 않는다.

```sh
# XID/PID/TITLE은 운영자가 확인한 대상 창 값이다.
task native:register -- --window "$XID" --pid "$PID" --title "$TITLE" --label "팀과 볼 테스트 창"
```

등록 도구는 credential·query가 없는 `127.0.0.1` 또는 `[::1]` URL만 받고 redirect를 거부한다. 기본 주소는 `http://127.0.0.1:4789`이며 별도 로컬 포트는 `WA_NATIVE_WINDOW_LOCAL_URL`로 지정한다. 등록 ID는 유효한 입력·한도·동일 창 검사를 통과해 열기를 예약할 때 한 번 소비된다. 실제 열기 실패·연결 종료 후에도 이전 ID는 404이며 새로 명시적으로 등록해야 한다. 잘못된 오브젝트 ID나 한도·중복으로 열기 전에 거부한 요청은 창을 열지 않고 미사용 등록을 유지한다. 등록 응답에는 무작위 등록 ID와 운영자가 정한 표시 이름만 있다. 등록하지 않은 창의 목록이나 썸네일은 제품 UI/CLI에 노출하지 않는다. 캡처 소스를 찾을 때 사용하는 OS 창 메타데이터 열거는 호스트 내부에 한정하며 픽셀 크기 0의 조회로 수행한다.

앱에서 **외부 OS 창** 오브젝트를 추가하고 속성 패널에서 등록한 창을 선택한 뒤 **개인 창 연결**을 누른다. 팀 공유 체크박스가 공개 범위를 변경한다. 같은 OS 창은 하나의 세션에만 연결하며, 입력 담당자가 된 편집자 한 명만 캔버스의 입력 모드와 문자 입력을 사용한다. 공유 회수는 대기 큐를 우회해 즉시 적용되며 기존 대기 요청도 실행 직전에 다시 검사한다. 대기 요청은 세션당 최대 8개, 대기 기한은 5초다. 현재 세션과 열기 대기 예약은 합계 최대 4개, 현재 미사용 등록은 최대 16개다. 소비한 등록 기록은 보관하지 않으므로 닫고 새 UUID로 다시 등록하는 누적 횟수는 이 한도를 소모하지 않는다. 창 크기는 1920×1440, 프레임 최대 2fps다. 이는 화면 전달 상한이며 물리 디스플레이 FPS 측정이 아니다.

**팀 문서에 PNG 게시**는 그 시점의 화면을 프로젝트 첨부와 공통 문서에 저장한다. 라이브 공유를 회수하거나 창을 종료해도 게시한 PNG는 문서에 남는다. 게시 중 입력 권한이나 세션이 바뀌면 최신 상태를 다시 확인해 문서 패치를 취소한다. 업로드가 이미 끝난 참조 없는 첨부는 기존 서버 첨부 정리 정책을 따른다. HTML/Bundle 출력에는 명시적으로 게시한 정적 PNG만 들어가며 실행 창·호스트 자격정보는 들어가지 않는다.

연결 준비는 OS 소스 탐색부터 스트림 시작까지 최대 10초다. 준비 중 캡처 receiver가 닫히거나 렌더러가 종료되면 `NATIVE_OPEN_CANCELLED`, 제한을 넘으면 `NATIVE_OPEN_TIMEOUT` HTTP 400을 반환한다. 자신의 준비 창과 예약을 정리하고 이미 소비한 등록 ID를 되살리지 않는다. 앱이나 CLI에서 실패가 보이면 원본 창 상태를 확인한 뒤 새 UUID로 명시적으로 재등록한다. 취소 뒤 늦게 끝난 탐색이나 시작 작업은 새 창·공유 세션을 만들지 않는다. [실제 종료 경합과 후속 검증](../../docs/design/native-window-verification.md#캡처-준비-취소와-종료)을 확인한다.

```sh
task cli -- runtime native-window capabilities
task cli -- runtime native-window registrations --canvas CANVAS_ID
task cli -- runtime native-window create --canvas CANVAS_ID --object OBJECT_ID --registration REGISTRATION_ID
task cli -- runtime native-window list --canvas CANVAS_ID
task cli -- runtime native-window frame SESSION_ID --canvas CANVAS_ID --output frame.jpg
task cli -- runtime native-window snapshot SESSION_ID --canvas CANVAS_ID --output snapshot.png
task cli -- runtime native-window action SESSION_ID --canvas CANVAS_ID --input operation.json
task cli -- runtime native-window close SESSION_ID --canvas CANVAS_ID
```

CLI의 JPEG/PNG 출력은 기본 0600 새 파일이며 문서에 자동 게시하지 않는다. `action`은 `share`, `control`, `click`, `text`, `key`, `scroll`을 받는다. 예: `{"type":"share","shared":true}`. 원본 OS 창이 종료되면 다음 상태 조회에서 종료됨으로 표시하고 입력을 거부한다. 운영자는 연결 해제 또는 CLI `close`로 세션 슬롯을 반납하며, 호스트 재시작은 모든 세션과 등록을 폐기한다. 창 ID·PID·시작 시각·세션·입력 소유권은 공통 문서, 저장 스냅샷과 백업에 포함하지 않으므로 다시 로컬 등록해야 한다.

### 문서 삭제와 캡처 수명

오브젝트만 삭제한 경우에는 원래 캔버스의 운영자가 CLI `list`·`close`로 실행 세션을 관리할 수 있다. 캔버스·프로젝트 삭제는 DB 변경을 먼저 확정하고 별도의 캡처 정리를 요청한다. 호스트 연결 장애가 이미 성공한 문서 삭제를 실패로 바꾸지 않는다. 서버 시작 시와 이후 15초 주기의 단일 reconciliation이 호스트 inventory의 프로젝트·캔버스 ID를 현재 DB와 비교하고, 확실히 삭제됐거나 소속이 달라진 scope만 닫는다. 각 유지보수 RPC는 2초로 제한하며 주기가 밀려도 중첩 실행하지 않는다. DB 조회 오류나 설치 namespace 오류를 문서 삭제로 해석하지 않는다.

정리는 캡처 receiver·스트림·호스트의 세션 슬롯에만 적용한다. 등록한 원본 OS 창과 앱 프로세스는 종료하지 않는다. 정리된 scope에서 이미 시작한 open은 취소 상태를 확인하고 늦게 얻은 receiver를 폐기한다. 호스트 단절로 정리를 전달하지 못한 경우 재접속 후 다음 reconciliation이나 서버 재시작 시 다시 시도한다. 복구 전에 호스트를 재시작하면 기존 세션과 등록은 초기화된다.

서버는 기존 `server_private_config`에 설치 UUID 하나를 보관하고 private 호스트 RPC에만 namespace로 전달한다. 이 UUID는 같은 DB의 서버 재시작·백업 복원에 유지되며 새 DB 설치는 새 UUID를 사용한다. 같은 private host token과 백업 복제본을 동시에 연결하면 같은 논리 설치와 신뢰 경계를 공유한다. 이 구성을 서로 격리된 다중 tenant로 취급하지 않는다. 호스트 inventory는 해당 namespace의 opaque 프로젝트·캔버스 ID와 개수만 반환하며 UI·CLI에 유지보수 endpoint나 다른 설치의 개인 세션을 노출하지 않는다.

이 수명 계약을 도입할 때는 Rust 서버와 NativeHost를 함께 업데이트하고 NativeHost를 재시작한다. 이전 namespace 없는 runtime 세션은 새 namespace의 reconciliation 대상으로 추측하지 않는다. 이 재시작은 기존 문서·자산의 데이터 migration이 아니며 원래 OS 앱을 종료하지 않는다. 실제 삭제·슬롯 회수·단절·재시작 검증은 별도 `task verify:native-window:scope`로 실행한다.

## 의존성과 검증 경계

Electron 44.9.2는 기존 데스크톱과 같은 MIT 라이선스 고정 버전이다. 배포한 Electron의 `LICENSE`와 `LICENSES.chromium.html`을 보존한다. `xdotool`은 검증 이미지의 Debian 패키지를 별도 프로세스로 호출하며 [설치된 1:3.20160805.1-5 패키지의 BSD-3-Clause 원문](notices/xdotool-Debian-copyright)과 [출처·해시](notices/sources.json)를 보존한다. 새 X11/PTY/영상 코덱 또는 입력 엔진을 직접 구현하지 않았다. `apps/native-host/policy.cjs`는 제품의 등록·권한·공유·세션 정책만 담당한다.

`task test:native-host`는 정책 회귀 검사다. 실제 제품 흐름은 `task verify:native-window`가 현재 Rust/CLI 소스와 완료 manifest의 생산 웹, 실제 데스크톱 호스트를 별도 이미지로 고정해 검사한다. 외부 네트워크 없는 Docker의 자기 Xvfb에서 생성한 정확한 테스트 창만 등록한다. 단위 테스트나 일반 빌드 성공은 실제 캡처 성공을 뜻하지 않는다. 실제 실행 결과는 별도의 제품 검증 근거에서 확인한다.

등록 수명 수리는 현재 소스의 계약이다. 앞서 고정한 Linux `ca6e3676…` 이미지와 그 이미지의 1시간 시험은 소비 기록을 포함한 실행당 16회 제한을 갖는다. 해당 이미지를 새 계약의 검증으로 취급하지 않는다. 새 소스의 단위 회귀는 정상·실패 각각 32회 재등록, 미사용 16개와 세션/예약 4개 한도를 확인했다. [실제 현재 소스 overlay의 32회 캡처·해제](../../docs/design/evidence/2026-10-21-native-registration.json)도 별도 짧은 실행에서 통과했다. 원래 32회 후 cleanup 실패와 두 번의 0회 open 대기 실패는 원문에 남기고 최종 성공과 구분했다. 기존 실행 이미지에는 소스 수정이 자동 반영되지 않으며 이 후속을 새 1시간 스트리밍이나 두 GUI 전체 검증으로 일반화하지 않는다.

실제 Linux 제품 경로의 7/7 통과와 초기 실패 원본은 [선택 OS 창 검증](../../docs/design/native-window-verification.md)에 연결한다. macOS·Windows·Wayland/PipeWire와 장기 스트리밍은 별도 미검증 범위로 유지한다.

장기 스트리밍은 별도 `task verify:native-window:soak:start`로 실제3600초 실행한다. 기본 보고서는 공개한 `2026-10-21-linux-native-product-canonical.json`의 불변 `234d585a`/`5bd8af69…` 이미지이며, 새 전체 제품 시험의 이미지를 사용할 때는 `--proof .analysis/product-runs/RUN/native-window.json`을 명시한다. 현재 개발 소스를 기존 이미지에 자동 반영하지 않는다. `--smoke`는 실제60초 예비 시험으로 구분하며, `:status`·`:collect`·`:stop`은 각각 살아 있는 Docker 상태 확인·종료 결과 수집·명시적 중단에 사용한다. [실제3600.056초 결과](../../docs/design/evidence/2026-10-21-linux-native-one-hour.json)는 이 이미지의 단일 선택 창·두 앱·60회 입력·복구·최종 PNG/호스트 재시작을 통과했다. 메모리 성장과 한도, 후속 삭제 수명 수리의 별도 범위는 [검증 문서](../../docs/design/native-window-verification.md)를 따른다.

`task verify:native-window:soak:start -- --memory-diagnostic`는 별도600초 진단이다. 기존 검증기 안에서3분·10분에만 역할/PID별 PSS와 cgroup·swap·home tmpfs를 읽으며 별도 관측 프로세스나 제품 변경이 없다. argv·환경변수·창 내용을 저장하지 않고 누락/권한 오류는 명시적으로 남긴다. [실제 두 관측 결과](../../docs/design/evidence/2026-10-21-native-memory.json)는 검증기·두 UI의 익명 메모리 증가와 제품/관측 wrapper의 미분리 경계를 기록한다. 60초·300초·600초 옵션은 상호 배타적이고 기본3600초와 구분하며600초를1시간 통과로 세지 않는다.

여기에 `--without-body-observer`를 붙이면 브라우저의 응답 clone/arrayBuffer/SHA 관측만 끈다. 이 옵션은600초 진단과만 조합되며 실제 canvas decode·픽셀·freshness·입력/이벤트·PNG/재시작 검사는 유지한다. GUI 본문 byte/hash는0 대신 `null`/미수집으로 기록하고 본문 assertion만 진단 한정 적용 불가로 표시한다.3분/10분에는 Node·UI isolate 힙 숫자를 강제 GC 없이 읽는다. [단일 비교 결과와 한계](../../docs/design/evidence/2026-10-21-native-memory-without-body.json)를 제품의 메모리·트래픽 개선 결과로 취급하지 않는다.
