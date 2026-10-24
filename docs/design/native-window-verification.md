# 선택한 Linux X11 외부 창의 제품 검증

2026-10-21 실제 제품 경로 **7/7을 통과**했다. 현재 캔버스·비트맵 수명 구현도 [전체 7/7 통과](evidence/2026-10-21-linux-native-product-canvas.json)했으며 [단계 원본](evidence/2026-10-21-linux-native-product-canvas-flow.json)과 [현재 파일 해시](evidence/2026-10-21-linux-native-product-canvas-manifest.json)를 보존한다. 이전 Linux 능력 시험과 달리 별도 `apps/native-host`, Rust 서버·CLI, 변경하지 않은 `apps/desktop/main.cjs`의 실제 Linux Electron 앱과 두 번째 로그인 브라우저를 연결했다. [최초 제품 원본](evidence/2026-10-21-linux-native-product.json), [최초 단계](evidence/2026-10-21-linux-native-product-flow.json), [최초 파일 해시](evidence/2026-10-21-linux-native-product-manifest.json)와 [앞선 수명 수리 후 7/7 원본](evidence/2026-10-21-linux-native-product-current.json)도 그대로 남긴다. [화면](../screenshots/product-native-window-2026-10-21/README.md)은 별도 테스트 데이터이며 Pen 원본이 아니다.

## 구현과 실행 범위

기존 Electron 44.9.2의 `desktopCapturer`·sandbox renderer와 `xdotool`을 재사용했다. 제품이 추가한 부분은 exact 창 등록, 공통 캔버스 권한을 적용하는 Rust proxy, 개인/팀 공유와 단일 입력 담당자 정책, 정적 PNG 게시다. 새 npm 런타임 의존성이나 X11 입력·영상 엔진을 추가하지 않았다. [운영 절차와 고지](../../deploy/native-host/README.md)를 따른다.

운영자가 호스트의 loopback에서 X11 창 ID·PID·정확한 제목을 확인해 명시적으로 등록한다. 이 정보와 PID 시작 시각은 호스트 메모리에만 존재한다. GUI/CLI에는 표시 이름과 임의 등록 ID만 반환한다. 등록은 창 열기를 예약할 때 한 번 소비되며, 재시작 후 등록과 세션은 0개다. 같은 OS 창에 두 실행 세션을 연결하지 않는다. 일반 데스크톱 앱의 캡처 권한은 넓히지 않았다.

### 현재 소스의 등록 수명 후속

고정 `ca6e3676…` 이미지의 기존 제품 시험과 1시간 시험에는 실행당 16회 누적 등록 제한이 있다. 이후 현재 소스는 소비한 등록을 map에서 정리해 **현재 미사용 등록 16개**, **현재 세션·열기 예약 합계 4개**를 유지하도록 수리했다. 이전 ID는 현재 창이 사용 중이거나 세션 한도에 도달했어도 404이며, 명시적으로 재등록한 새 UUID만 사용할 수 있다. open 실패도 ID를 소비하고 자원을 정리한다. 잘못된 오브젝트 ID는 열기 전에 거부하며 그 미사용 등록은 보존한다. 권한 회수·스트림 생존·동일 창 예약 정책은 바꾸지 않았다.

등록 수명 수리 시점의 순수 정책 13개와 운영자 등록 인자 전달을 포함한 `task test:native-host` 14개가 통과했다. 정상 연결/닫기와 실패 뒤 명시 재등록을 각각 32회 반복하고, 미사용 16개·세션/예약 4개 상한·404 재사용 거부·동시 예약·할당한 capture 정리를 확인한 단위 회귀다. [RED 6실패·GREEN 13개·부모 Task 14개의 원문과 hash](evidence/native-registration-2026-10-21/manifest.json)를 보존했다. 이후 추가한 open lifetime/helper의 전체 검사는 별도 수리 근거다.

[실제 현재 소스의 등록·캡처·해제 32회](evidence/2026-10-21-native-registration.json)는 `0f5ff8c6`에서 통과했다. 고정 `ca6e3676…` 이미지에 새 host 소스를 읽기 전용으로 연결한 별도 실행이며 기존 1시간 이미지 자체를 바꾸지 않았다. 매회 새 UUID로 실제 720×480 JPEG를 열고 디코딩해 파랑 `[37,89,211,255]`을 확인했으며 이전 ID는 사용 중·해제 후 모두 404였다. 매회 해제 뒤 현재 세션과 실제 capture 창은 0개였고, 양쪽 앱의 정상 exit0·PID 소멸·private fixture 및 컨테이너 정리와 `changedSources: []`를 확인했다. 내용은 고정된 자기 테스트 창이므로 같은 JPEG hash가 반복되는 것이 예상값이며 새 입력·공유 반영이나 두 GUI 전체 회귀로 확대하지 않는다.

앞선 `21b24413`은 32회 캡처를 확인했으나 SDK 객체 폐기 후 재조회한 cleanup 검사 때문에 전체 실패다. `96a1d1d3`과 `f181aa4d`는 실패 주입의 open 응답 대기에서 멈춰 0회이며, 최종 32회 성공에 합치지 않았다. 모든 [외부/내부 실행 원본과 단위 로그 12개](evidence/native-registration-2026-10-21/manifest.json)는 byte 동일 사본이다. `0f`의 실패 취소는 로드 중, `f181`의 미완료는 로드 후였다는 차이를 보존했다. 이어 [로드 완료 후 진행 중 요청 취소와 기존 32회 정상 경로](evidence/native-registration-2026-10-21/post-load-manifest.json)도 `c4764241`에서 통과했고 제품 host 소스 hash는 `0f`와 같았다. 취소 수리의 세부 조건과 시각은 아래 별도 단락에서 구분한다. 이 짧은 등록 시험은 새 1시간 시험·메모리 누수 부재·입력 focus helper의 실행 검증이 아니다.

서버는 기존 자체 계정과 현재 캔버스 역할을 검사하고 별도 호스트 자격정보로 요청한다. 호스트는 기본 개인 화면, 생성한 서버/프로젝트 관리자의 명시적 공유, 편집자 중 입력 담당자 한 명을 적용한다. 권한 변경은 대기 요청보다 먼저 적용하고 각 큐 실행·프레임 반환·XTest dispatch 직전에 다시 검사한다. 스트림이 종료되면 PID가 살아 있어도 입력을 거부한다. 운영자의 창 등록·OS 입력·공유 설정은 문서 undo에 포함하지 않는다. **팀 문서에 PNG 게시**로 생성한 첨부와 문서 변경은 기존 저장·권한·동기화 계약을 사용한다.

## 실제 확인한 흐름

| 단계 | 결과 |
| --- | --- |
| 명시적 등록과 서버 경계 | 자신의 별도 테스트 창만 등록했다. 무인증 호스트 요청과 일반 편집자의 등록 목록 접근을 거부했다. |
| 기본 개인 화면 | 실제 Electron 앱에서 720×480 JPEG를 디코딩했다. 고정 원본 파랑 `[37,89,214]`에 대해 화면 `[37,89,211]`을 읽었다. 다른 사용자는 화면·세션 접근 403이었다. 실제 CLI 파일은 8,831byte·0600이었다. |
| 팀 공유와 단일 담당자 | 두 로그인 화면에서 같은 창의 프레임을 읽었다. 비담당자는 OS 입력 403, 담당자 이전 후 기존 담당자도 403이었다. 실제 XTest 문자 10회의 `isTrusted`와 창의 `owner-peer` 값을 확인했다. |
| 입력 이후 원격 화면 | 실제 OS 입력이 창의 파랑 패치를 초록으로 바꿨다. 양쪽 앱이 `[36,163,118,255]`를 각각 11:31:42.727Z·42.830Z에 디코딩했다. 같은 CLI JPEG SHA-256도 `59f110…`에서 `b3127f…`로 바뀌고 11,781byte가 됐다. 고정 이미지만 읽고 라이브 반영으로 보고하지 않았다. |
| OS 포인터와 역할 회수 | 포인터를 다른 자신의 창에 둔 뒤 실제 CLI wheel 요청이 선택 창에 trusted wheel을 보내 스크롤했고 다시 복원했다. 편집자를 뷰어로 바꾸자 입력을 거부했다. 권한 재부여 후 입력 모드는 자동으로 살아나지 않았다. |
| 지연 게시와 공유 회수 | 실제 첨부 POST를 지연시키고 입력 담당자를 바꿨을 때 문서 snapshot 패치가 없었다. 라이브 공유 회수는 동료의 프레임과 입력을 차단했다. 별도의 명시적 PNG 게시는 17,512byte 첨부를 공통 문서에 저장했고 CLI PNG는 0600 개인 파일로 저장했다. |
| 종료·재시작·정적 출력 | 원본 창 종료, 호스트 중단 안내, 재시작 후 등록/세션 0개와 이전 세션 404를 확인했다. 두 앱은 게시한 PNG를 계속 디코딩했다. 실제 Electron `will-download`의 completed와 파일 바이트를 확인했고 HTML에는 내장 PNG와 정적 화면 경고가 있었다. |

위 표의 최초 실행은 `task verify:native-window`이며 원본 실행 디렉터리는 `.analysis/product-runs/2026-10-21T11-31-16-924Z-native-window-b00abed2/`다. 11:31:16.926Z부터 11:31:48.649Z까지 실행했고 `changedSources: []`였다. Linux arm64 이미지 `sha256:ca6e3676865c0b4dc3417a048bcf2aae31dafc364e3f283b67c862e412c36379`, 생산 웹 manifest SHA `6484fc4b624b4f273ede779afd5ca82cec6442da188d0d8633730f571dcfa6ee`를 고정했다. Docker는 non-root, network:none, 읽기 전용 root, cap-drop ALL, no-new-privileges와 기존 seccomp를 사용했다. 자신의 격리 Xvfb 외에는 접속·캡처·입력하지 않았다.

수명·초점 확인·등록 수명 수리를 포함한 앞선 실행은 `.analysis/product-runs/2026-10-21T13-00-37-580Z-native-window-d753130c/`다. 제품 단계는 13:00:48.209Z부터 13:01:04.185Z까지 7/7을 통과했고 `changedSources: []`였다. 불변 이미지 `sha256:8e5214021d995a6e70d839e7b88c4c2c539e56717c4b30a3edabb8a6f1de8dc6`에 해당 Rust/CLI·생산 웹·데스크톱과 선택 호스트를 고정했다. 이 후속도 같은 격리 조건의 실제 두 앱·입력·권한·PNG·HTML 시험이며 장시간 통과로 확대하지 않는다.

현재 캔버스 수명 후속은 `.analysis/product-runs/2026-10-21T13-48-04-466Z-native-window-fdd517de/`, 불변 이미지 `sha256:7b7a8c9861fc1ab9780d76add3f037741ba0a59cf3d1b06485edc965949d581e`다. 전체 7단계·exit0·`changedSources: []`를 확인했다. 실제 깨진 JPEG 응답을 주입해 비트맵 디코딩을 실패시켰을 때 라이브 캔버스를 1×1로 정리하고 입력 모드를 끄는 경로도 통과했다. 실제 GUI wheel 관측 약849ms 동안 입력 POST와 원본 창의 wheel 증가가 모두 0이었고, 정상 프레임 복구 후 입력 모드는 자동 재활성되지 않았다. 저장한 PNG와 HTML 출력은 라이브 캔버스와 별도 이미지로 계속 디코딩했다.

이 이미지로 장기 스트리밍을 시작한 뒤 별도 데스크톱 종료 gate 결함을 수리하고 있다. 고정 이미지·그 안의 main·원격 모드 스트리밍은 그대로 유지하며 최신 종료 gate나 최신 macOS 패키지의 검증으로 확대하지 않는다. 이 시험의 마지막 앱 정리는 명시적 테스트 `app.exit()` 경로이며 일반 앱 종료 검증과 구분한다. 독립된 Taskfile·진단 도구 변경도 불변 실행 이미지의 코드 변경으로 취급하지 않는다.

입력 관측 순서를 고친 뒤 [현재 canonical 소스의 전체7/7](evidence/2026-10-21-linux-native-product-canonical.json)을 `234d585a`에서 다시 통과했다. 불변 이미지 `5bd8af69…`는 `main.cjs` SHA `99820118…`, 생산 웹·NativeHost·Rust/CLI와 새 검증기 `25d3747a…`를 고정했고 `changedSources: []`였다. [별도 원본6개와 해시](evidence/2026-10-21-linux-native-product-canonical-manifest.json)는 앞선 캔버스 제품 근거를 덮어쓰지 않는다. 현재 main을 포함했다는 사실과 macOS 종료 gate의 실제 실행 검증은 구분하며, 이 Linux 제품 시험도 명시적 테스트 종료 경로다.

## 실패를 통해 고친 경계

| 원본 | 관찰과 조치 |
| --- | --- |
| [처음 제품 연결 실패](evidence/2026-10-21-linux-native-product-capture-initial.json), [권한 상세 진단](evidence/2026-10-21-linux-native-product-display-permission-initial.json) | 등록은 통과했으나 로컬 receiver의 display-media 요청을 deny-all permission handler가 거부했다. Electron은 이 요청을 `mediaTypes: []`로 전달했다. 명시적 요청 진행 중의 정확한 로컬 main frame만 허용하고 실제 display handler가 선택 창·video 요청·오디오 없음까지 확인한다. 카메라/마이크 요청은 계속 거부한다. |
| [wheel의 다른 창 전달](evidence/2026-10-21-linux-native-product-scroll-initial.json) | `windowactivate`만으로는 포인터 아래의 다른 창에 wheel이 갔다. 같은 dispatch에서 선택 창 내부로 포인터를 옮긴 후 wheel을 보낸다. 동일 최소 진단은 target scrollY 0에서 120으로 바뀌었고 최종 실제 CLI 경로도 통과했다. |
| [공유 체크박스](evidence/2026-10-21-linux-native-product-share-initial.json) | API 공유는 성공했으나 비동기 응답 전에 controlled checkbox가 잠시 false로 돌아갔다. 기존 BrowserPanel의 pending 표시 패턴으로 클릭 상태와 실패 복원을 맞췄다. |
| [HTML 시험의 이벤트 대기](evidence/2026-10-21-linux-native-product-export-initial.json) | 제품은 내장 PNG가 있는 HTML을 생성했지만 시험이 브라우저 download 이벤트를 기다렸다. 기존 owner 검증과 같은 Electron session의 `will-download`·completed·실제 파일 검사로 시험을 고쳤다. 이 단계는 제품 export 수정으로 집계하지 않는다. |
| [준비 중 첫 흰 프레임](evidence/2026-10-21-linux-native-product-pixel-initial.json) | 최초 디코딩 프레임 `[246,246,244,255]`에 단발 색상 검사가 실패했다. 검증 도구는 같은 `(100,220)`·720×480·RGB 허용16·불투명255를 최대10초 동안 확인하며 모든 시각·픽셀과 프레임 교체를 기록한다. 흰색을 허용하거나 창을 앞으로 옮기지 않는다. 현재 실행의 처음 파랑은 약20ms에 확인했고, OS 입력 뒤 파랑에서 초록으로 바뀐 새 프레임은 약552ms에 관측했다. 특정 실패의 준비 지연 원인을 이 후속만으로 확정하지 않는다. |

최초 제품 연결까지의 중간 진단과 실패 원본 12회는 삭제하거나 성공으로 바꾸지 않았다. 최소 호스트 진단의 통과는 전체 제품 통과와 구분하며 전체 원본 7단계에만 제품 PASS를 붙인다. 최초 공개 JSON 7개는 원본과 바이트가 같고, 자격정보 형태 검사에서 일치 0개였으며 테스트용 계정·창만 포함하는지 검토했다. 앞선 수명 후속의 JSON·이미지 7개와 현재 캔버스 후속 6개도 별도 manifest로 exact byte·해시를 확인했다. 최초 정책·Task 인자 전달 검사는 9개였고, 현재 정책·인자·초점·준비 수명·단일 캡처 버퍼 회귀는 별도 `task test:native-host` 30개다. 실험했던 readback 힌트의 31개 통과 로그는 과거 실험으로 남기고 현재 소스의 검사 수와 구분한다.

## 캡처 준비 취소와 종료

[수리 전 실제 원본](evidence/native-registration-2026-10-21/f181aa4d-native-registration.json)은 캡처 receiver가 `did-finish-load`를 낸 뒤 실제로 파괴됐는데도 연결 RPC가 15초 동안 응답하지 않은 실패다. `getDisplayMedia`와 `video.play` 중 어느 내부 promise가 남았는지는 확정하지 않았다. 확인한 제품 결함은 receiver 수명이 끝났을 때 준비 요청과 정책 예약을 끝내는 경로가 없었다는 점이다.

현재 `main.cjs`의 준비 작업은 표준 Promise·timer와 Electron의 공개 `closed`·`render-process-gone` 이벤트를 사용하는 `open-lifetime.cjs`에 속한다. 창 소스 탐색부터 스트림 준비까지 한 번의 10초 제한을 적용한다. receiver 종료는 `NATIVE_OPEN_CANCELLED`, 제한 초과는 `NATIVE_OPEN_TIMEOUT` HTTP 400으로 끝내고 자신의 receiver만 정리한다. 취소 이후 늦게 끝난 탐색은 창을 만들지 못하고, 늦게 끝난 스트림 준비는 세션을 반환하지 못한다. display-media callback은 살아 있는 자기 receiver와 진행 중인 요청을 확인한 후 `mainFrame`을 읽는다. 실패한 일회용 등록 ID는 404이며 새 명시 등록이 필요하다. 일반 데스크톱의 권한이나 미디어 엔진은 바꾸지 않았다.

닫힘·렌더러 종료·탐색 제한·늦은 스트림 완료·이미 닫힌 receiver·정상 소유권 이전의 단위 회귀 6개가 통과했다. [같은 종료 주입 절차의 후속 원본](evidence/native-registration-2026-10-21/0f5ff8c6-native-registration.json)은 요청 시작 약118ms 뒤 HTTP 400·`NATIVE_OPEN_CANCELLED`를 받았고 receiver·세션·등록이 각각 0개였다. 실제 파괴 후 응답은 약3ms였으며, 이 후속의 파괴 직전은 로딩 중이었다. 이전 원본의 로드 완료 후 파괴와 위상이 같다는 주장은 하지 않는다. 이어서 새 UUID를 명시 등록해 32회 실제 720×480 JPEG를 디코딩하고 닫았으며, 매번 소비 ID 재사용 404와 receiver 0개를 확인했다. 두 테스트 앱은 정상 종료 0과 PID 소멸을 확인했고 `changedSources: []`였다. [원본 경로와 파일 해시](evidence/native-registration-2026-10-21/manifest.json)를 보존한다. 이 짧은 호스트 수명 시험은 Rust proxy·두 앱 전체나 1시간 스트리밍 검증을 대신하지 않는다.

위상 차이는 [별도의 로드 완료 후 실제 종료 시험](evidence/native-registration-2026-10-21/c4764241-native-registration.json)으로 확인했다. 공개 `did-finish-load` 뒤 `setImmediate`에서 정확한 자기 receiver만 닫았고, 파괴 직전 로딩 두 값은 false였으며 HTTP 요청이 아직 진행 중임을 확인했다. 이벤트에서 파괴 전 관측까지 0.807ms, 실제 파괴에서 HTTP 400 본문까지 2.191ms였고 코드는 `NATIVE_OPEN_CANCELLED`였다. receiver·세션·등록 0개, 소비 ID 404와 이어진 32회 실제 JPEG 디코딩·닫기, 두 앱 정상 종료도 통과했다. 이 [후속 파일 해시](evidence/native-registration-2026-10-21/post-load-manifest.json)는 이전 실패·성공 원본 manifest와 분리해 보존한다. 미디어 API를 대체하거나 패치한 시험이 아니다.

## 남은 제한

검증한 OS 범위는 Linux X11의 별도 테스트 앱 창이다. XTest는 OS 입력이지만 물리 키보드나 모든 외부 프로그램의 입력 호환성 검증은 아니다. 실제 X11 디스플레이에서 다른 로컬 앱이 초점을 바꿀 수 있으며 OS에 이미 전달한 단일 명령은 되돌리지 못한다. 렌더러·호스트가 정확한 프레임을 받는 경로를 확인했으며 화면 전송 상한 2fps를 물리 디스플레이 FPS 측정으로 보고하지 않는다. 빠른7단계와 아래 별도 실제1시간 시험의 이미지·검증기·범위를 구분한다.

기존 [macOS ScreenCaptureKit blocked 결과](evidence/2026-10-21-native-macos-own-dynamic.json)는 유지한다. macOS·Windows·Wayland/PipeWire 지원이나 Linux 배포 설치 프로그램을 이 결과로 통과 처리하지 않는다. 따라서 TODO의 외부 OS 창 항목 전체 체크 여부는 원래 조건과 미검증 플랫폼을 함께 유지한다.

## 별도 장시간 실행

빠른 7단계 검증의 색상·좌표·권한·입력·저장 기준은 유지하며, 준비 프레임은 위의 제한된 관측으로 확인한다. `scripts/native-window/soak-run.mjs`는 지정한 전체 제품 통과 보고서의 불변 Linux 이미지와 제품 소스를 재사용하고 별도 시험 fixture·계측만 읽기 전용으로 연결한다. 기본 보고서는 공개 canonical `234d585a`/`5bd8af69…`이며 새 실행은 `--proof`로 보고서를 명시할 수 있다. 최초 `ca6e…` 이미지는 Windows HOME fallback 수정 전 CLI이고 이후 `8e5214…`·`5bd8af69…`는 그 소스를 포함하지만 Windows 실행 검증으로 보고하지 않는다.

```sh
task verify:native-window:soak:start -- --smoke --proof docs/design/evidence/2026-10-21-linux-native-product-canonical.json  # 별도 실제60초
task verify:native-window:soak:start -- --diagnostic --proof docs/design/evidence/2026-10-21-linux-native-product-canonical.json  # 별도 실제300초
task verify:native-window:soak:start -- --memory-diagnostic --proof docs/design/evidence/2026-10-21-linux-native-product-canonical.json  # 별도 실제600초, 3/10분 역할별 메모리
task verify:native-window:soak:start -- --proof docs/design/evidence/2026-10-21-linux-native-product-canonical.json          # 실제3600초
task verify:native-window:soak:status
task verify:native-window:soak:status -- --run .analysis/product-runs/RUN_DIRECTORY
task verify:native-window:soak:memory          # 소유한 실행의 RSS·threads·cgroup 읽기
task verify:native-window:soak:memory -- --fds # 필요한 때만 제한된 FD/smaps 읽기
task verify:native-window:soak:collect         # 종료 결과와 로그 수집, 해당 컨테이너 정리
task verify:native-window:soak:stop            # 명시적 중단은 stopped이며 통과가 아님
```

진행 중인 같은 시험이 있으면 중복 시작을 거부한다. `status`는 Docker 상태를 확인하고, 수집 후 컨테이너가 없을 때는 `containerMissing: true`, `liveVerified: false`와 저장한 종료 결과를 구분해 반환한다. Docker 관측 오류를 살아 있는 시험의 부재로 취급해 자동 재시작하지 않는다. 준비 단계의 `elapsedSeconds: 0`이나 smoke 통과를 1시간 통과로 세지 않는다.

이 시험은 실제 CLI/XTest 입력, 두 앱의 Response 복사본에서 읽은 JPEG 바이트·SHA 변화, 실제 디코딩한 두 색상 패치, 주기적인 역할·공유 회수와 재접속, 프로세스 RSS 및 cgroup 메모리를 별도로 계측한다. 계측 과정에서 Playwright의 `response.body()`가 길이0을 반환한 관찰은 보존하고, 이미지가 실제 디코딩된 사실과 이를 혼동하지 않았다. 이후 계측은 실제 앱의 fetch 응답을 clone해 JPEG signature·바이트·SHA를 읽고 원본 응답은 변경하지 않는다.

고정 Playwright SDK는 main frame에 focus emulation을 기본 활성화하므로 `document.hasFocus()`만으로 OS 초점을 입증할 수 없다. 장기 시험은 두 Electron 페이지의 emulation을 명시적으로 끄고 정확한 자기 창의 X11 active ID, 창 기하와 DOM 관찰을 함께 기록한다. `document.activeElement`는 해당 문서 안의 입력 대상이며 OS 전경 창과 별개다. 이 구분은 기존 실제 XTest 입력, 명시적으로 확인한 OS 창 ID, CLI 프레임 바이트의 증거를 무효로 바꾸지 않는다.

### 장기 시험의 첫 중단과 초점 속성 대기

첫 실제 3600초 목표 실행은 [1140.450초의 실패 상태](evidence/2026-10-21-linux-native-soak-initial-progress.json)로 보존한다. [원본 보고서](evidence/2026-10-21-linux-native-soak-initial.json), [15초 주기 표본](evidence/2026-10-21-linux-native-soak-initial-samples.ndjson), [19회의 실제 CLI 입력 결과](evidence/2026-10-21-linux-native-soak-initial-rounds.ndjson), [Docker 종료 상태](evidence/2026-10-21-linux-native-soak-initial-state.json)를 성공으로 바꾸지 않았다. 직전까지 양쪽 앱의 새 JPEG와 픽셀이 반영됐고 권한 회수·재공유와 15분 시점의 동료 reload도 통과했다. 19분 시점의 다음 입력 전에 `xdotool getactivewindow`가 `_NET_ACTIVE_WINDOW` 부재 오류를 반환해 입력을 거부했다. 잘못된 창에 입력한 실패와 구분한다.

이 원본만으로 창 관리자 종료와 순간적인 EWMH 속성 부재 중 어느 것이 원인이었는지는 확정하지 않는다. 마지막 커널 표본의 `oom_kill`은 0이었고 Docker의 OOMKilled도 false였지만, 종료된 tmpfs에서 실패 순간의 창 관리자 로그를 소급 복구할 수 없었다. 마지막 메모리 표본의 cgroup peak는 고정한 3GiB 상한에 도달했고 `max` 압력 이벤트도 있었으므로 낮은 메모리 사용이나 1시간 안정성을 주장하지 않는다. 후속 실행은 실패 cleanup 전에 커널·창 관리자·Xvfb 관측을 먼저 저장한다.

좁은 수리는 기존 `xdotool`을 그대로 사용한다. 한 번의 activation 뒤 알려진 속성 부재만 최대400ms 추가 조회하고, 매 조회에서 대상·실제 스트림·입력 권한을 다시 검사한다. 다른 활성 창, 권한 회수, 죽은 대상과 다른 실행 오류는 기다리지 않고 거부한다. activation 확인과 실제 dispatch 앞의 확인은 같은 대기 예산을 공유하며 OS 문자·키·클릭 명령은 재전송하지 않는다.

[실제 격리 X11 fault 원본](evidence/2026-10-21-linux-native-focus-readiness.json)과 [단계 결과](evidence/2026-10-21-linux-native-focus-readiness-flow.json)는 **진단 5/5 통과**다. 자기 디스플레이에서 실제 속성을 제거·복원한 뒤 문자 `R`을 한 번 보냈고, 영구 부재·다른 실제 활성 창·호스트 입력 권한 회수·선택 창 종료에서는 0회였다. 영구 부재의 431.3ms는 호스트 상태 조회 등을 포함한 실제 왕복이며 속성 대기 예산400ms와 구분한다. 이 검사는 기존 Linux 실행 이미지 위에 현재 호스트 소스를 읽기 전용으로 연결한 helper·OS 통합 진단이다. Rust proxy·두 앱 전체나 원래 19분 실패 원인 해결의 증거로 확대하지 않는다. [공개 원본 해시](evidence/2026-10-21-linux-native-focus-readiness-manifest.json)를 함께 보존한다.

### 현재 이미지의 렌더러 충돌 중단

현재 전체 7/7을 통과한 `8e5214…` 이미지의 새 3600초 목표 실행도 [181.447초에 실패](evidence/2026-10-21-linux-native-soak-renderer-initial.json)했다. 정확한 실행은 `.analysis/product-runs/2026-10-21T13-02-28-570Z-native-window-soak-d3b960bd/`이며 같은 컨테이너를 재시작하지 않았다. 3회의 실제 CLI 입력과 양쪽 표시를 완료했고, 다음 입력의 원격 표시를 기다리던 운영자 Electron 페이지가 `Target crashed`를 반환했다. [165초까지의 표본](evidence/2026-10-21-linux-native-soak-renderer-initial-samples.ndjson)은 운영자 JPEG 338개·5,026,814byte/디코딩304회, 동료 JPEG 304개·4,581,605byte/디코딩303회와 양쪽의 변화하는 픽셀을 기록했다. 충돌 뒤 운영자 페이지의 계측 전역을 읽지 못해 [최종 진행 파일](evidence/2026-10-21-linux-native-soak-renderer-initial-progress.json)의 운영자 바이트가 0으로 표시된 값은 이전 수신 기록을 무효로 만들지 않는다.

이번에는 [cleanup 전 실제 관측](evidence/2026-10-21-linux-native-soak-renderer-initial-observation.json)을 저장했다. Xvfb·Openbox는 살아 있었고 active 창 조회도 성공했다. cgroup 현재 메모리는 2,351,583,232byte, peak는 2,965,733,376byte였으며 3GiB 상한에서 `max`·`oom`·`oom_kill`은 모두 0이었다. [Docker 종료 상태](evidence/2026-10-21-linux-native-soak-renderer-initial-state.json)는 exit1·OOMKilled false였다. 이 값만으로 GPU·공유 메모리·Chromium 내부 실패 원인을 확정하지 않는다. 종료 코드·공유 메모리 사용·렌더러 공개 종료 이벤트의 추가 진단이 필요하며, 메모리 제한 증가나 자동 재시작으로 실패를 덮지 않는다. [6개 원본 사본의 해시](evidence/2026-10-21-linux-native-soak-renderer-initial-manifest.json)를 보존하며 1시간 검증은 여전히 미완료다.

### 버퍼 수명과 단계별 자원 진단

[A/B/C 집계](evidence/2026-10-21-native-buffer.json)와 [25개 원본 사본·해시](evidence/native-buffer-2026-10-21/manifest.json)를 보존한다. 같은 `8e5214…` 제품 이미지·자기 창·3GiB·SHM 1GiB·PID 384 한도에서 각각 실제300초를 실행했다. A는 요청마다 새 캔버스, B는 receiver당 단일 캔버스/context와 실제 크기 변경 때만 resize, C는 B에 표준 readback 힌트를 더한 별도 진단이다. B/C는 명시한 현재 호스트 소스만 읽기 전용으로 덧붙였고 이미지·UI·프레임 주기를 바꾸지 않았다. 세 실행 모두 양쪽 새 JPEG·색 변화·실제 CLI 입력5회·PNG 게시·호스트 재시작 보존을 통과했으며 원래 렌더러 충돌은 재현되지 않았다.

| 진단 | 실제 기간 | cgroup peak | `/dev/shm` peak |
| --- | --- | --- | --- |
| A: 요청마다 캔버스 | 300.029초 | 2,981,560,320byte | 1,070,292,992byte |
| B: 단일 캔버스 | 300.206초 | 2,456,915,968byte | 1,070,292,992byte |
| C: readback 힌트 추가 | 300.057초 | 2,442,145,792byte | 1,072,390,144byte |

단일 캔버스는 객체·크기 할당을 제한하는 수리로 유지한다. [표준 readback 옵션](https://html.spec.whatwg.org/multipage/canvas.html#concept-canvas-will-read-frequently)은 `toDataURL` 같은 읽기 경로의 최적화를 알리는 힌트다. 고정 Chromium152의 [CPU raster 선호 코드](https://raw.githubusercontent.com/chromium/chromium/152.0.7977.167/third_party/blink/renderer/core/html/canvas/html_canvas_element.cc)도 [공유 이미지 provider 가능성](https://raw.githubusercontent.com/chromium/chromium/152.0.7977.167/third_party/blink/renderer/modules/canvas/canvas2d/canvas_rendering_context_2d.cc)을 없애지는 않는다. C에서 SHM 개선 근거를 얻지 못해 이 힌트는 제거했다. 인코딩 CPU 비용의 비교 측정이 없으므로 CPU 성능 개선도 주장하지 않는다.

[별도 호스트 단계 진단](evidence/native-buffer-2026-10-21/micro-native-window.json)은 네 단계를 같은 receiver에서 각각 실제60초 실행했다. 영상만 대기할 때와 boolean/constant `executeJavaScript` 반복에서는 SHM 약6.36MB·호스트 renderer의 관련 FD 0개가 유지됐다. 그리기·인코딩 후 JPEG는 renderer 안에서 버리고 metadata만 반환해도 SHM가 약10.56MB에서165.90MB로 늘었다. 이어 실제 프레임 RPC는 이전 할당을 유지한 채 약317.04MB까지 증가했다. 따라서 큰 base64 반환이나 일반 IPC 반복만이 필요한 조건은 아니며, 그리기·인코딩 경로에서 증가를 관측했다. 4,198,400byte 삭제된 공유 파일을 raw720×480 픽셀 버퍼나 GPU 캐시로 단정하지 않는다.

이 단계 진단은 `0d0a2883…` 런타임 이미지 위 현재 호스트 소스만 사용했고 Electron44.9.2·Chromium152.0.7977.167·Linux arm64를 실제 읽었다. 실행 중 독립적으로 수정한 미사용 웹 UI 두 파일은 원래 `changedSources`에 그대로 기록돼 있다. 호스트·fixture·단계 스크립트는 변하지 않았다. A/B/C의 자연 회수와 순차 단계의 잔여 할당을 포함한 관측이며 전체 제품이나 1시간 통과로 바꾸지 않는다.

이 단계 진단은 기반 Linux 검증 이미지가 준비된 환경에서 `task verify:native-window:buffer`로 재현한다. 네 단계에만 최대300초 실행 한도를 주며 기존 전체 7단계와 focus 검사의 180초 한도는 바꾸지 않는다. `soak:memory -- --fds`는 이미 소유권·이미지를 확인한 실행의 별도 읽기 도구다. Node 관측 프로세스도 PID 한도를 사용하므로 장기 실행의 CLI 입력과 겹쳐 반복 호출하지 않는다.

현재 UI는 단일 라이브 캔버스에 `createImageBitmap`을 그린 뒤 `finally.close()`하고, 회수·실패·해제 때 캔버스를 1×1로 정리한다. 새 제품 검증은 실제 draw 완료 counter와 시각, 표시한 캔버스의 픽셀을 직접 읽는다. 이전 img 계측은 매 load마다 별도 관측 캔버스에 복사했으므로 이 오버헤드도 바뀌었다. 후속 메모리 차이를 UI 구현 하나만의 인과 효과로 해석하지 않는다. 일반 앱의 GPU·셰이더·샌드박스 권한은 바꾸지 않았다.

[새 제품 D의 실제300초 원본](evidence/native-buffer-2026-10-21/D-native-soak.json)은 300.152초·exit0·양쪽 JPEG 각553개/8,354,615byte·실제 CLI 입력5회·PNG23,189byte·호스트 재시작 후 두 앱 보존을 통과했다. cgroup peak는 1,423,052,800byte, SHM peak는 567,222,272byte, PID peak는 371/384였고 OOM·PID 제한 거부 이벤트는 0이었다. [275초 FD 관측](evidence/native-buffer-2026-10-21/D-memory-2026-10-21T13-54-40-926Z.json)에서 호스트의 128개 공유 파일은 남았지만 운영자와 동료 renderer는 각각 3개였다. [별도 D 사본·해시](evidence/native-buffer-2026-10-21/D-manifest.json)는 앞선 manifest를 바꾸지 않고 보존한다. 이300초 결과만으로 1시간을 통과 처리하지 않으며, 이후 canonical 이미지의 실제3600초 결과를 아래 별도 근거로 연결한다.

## 45분 실행 실패와 검증기 입력 관측 순서

같은 불변 `7b7a8c98…` 이미지의 [0692608f 원본](evidence/native-input-order-2026-10-21/0692608f-native-soak.json)은 실제2725.962초에 `Deadline actual native value`로 실패했다. round0부터44까지45회 입력과 두 앱의 새 픽셀 반영, 네 번의 공유·역할 회수/재부여, 15분 동료·30분 운영자 재접속은 통과했다. 45분 동료 오프라인/복구 이벤트도 실제9856.983ms로 끝났지만, 이어진 round45의 예상 입력값을 같은15초 한도에 확인하지 못했다. [양쪽 실패 화면](../screenshots/product-native-window-2026-10-21/README.md)은 `round-`와 마지막 완료 명령44를 보여 준다. cleanup 전 원본 DOM·선택 범위·키 행적을 수집하지 않아 그 실행의 정확한 입력 소실 위치는 소급 확정할 수 없다. 최종 PNG 게시·호스트 재시작·3600초 조건까지 진행하지 못했으므로 전체 실패다.

[실패 시점 관측](evidence/native-input-order-2026-10-21/0692608f-failure-observation.json)에서 cgroup peak는1,815,322,624byte/3GiB, SHM 사용량은565,792,768byte/1GiB, PID peak는367/384였으며 OOM·PID 제한 거부·렌더러 종료 이벤트는0이었다. Xvfb·Openbox는 살아 있었다. 양쪽 JPEG 수신은 각각5119개/79,533,566byte와5066개/78,796,484byte였고 clone 오류는0이었다. 이 자원 관측은 이전의3분 renderer 충돌과 구분하며, 45분 실패를 자원 부족으로 단정하지 않는다.

별도 [실제 입력 순서 A/B 진단](evidence/2026-10-21-native-input-order.json)은 자기 Xvfb의 두 창과 현재 NativeHost RPC/XTest를 사용했다. 제품 GUI·Rust CLI 전송·1시간 경로를 대체하는 시험은 아니다. A는 text HTTP200 직후 검증기가 다른 창으로 초점을 옮기고 값 확인을 시작했다. 17번째 시도에서 Ctrl+A의 선택0..8을 확인했는데도 예상 `round-45` 대신 `round`가 남았다. HTTP 응답과 focus 변경 시작은14:51:46.330Z, 마지막 `d` trusted input은46.333Z, blur는46.339Z였고 실제 active XID도 바뀌었다. B는 같은15초 한도 안에서 실제 입력값을 확인한 뒤 초점을 옮겼고24/24회가 일치했다. 매회 click·Ctrl+A·text는 각1회이며 입력 재전송·제품 지연 변경은0이다.

제품 UI는 text 응답 후 자동으로 OS focus를 되돌리지 않는다. 검증기가 즉시 `focusProduct()`를 호출하는 차이에서 부분 입력을 재현했으므로 관측 순서를 수정할 근거는 얻었지만, 원래069의 미수집 키 행적까지 동일했다고 확정하지 않는다. [원본22개와 해시](evidence/native-input-order-2026-10-21/manifest.json)는 실패·진단·스크린샷을 별도로 보존하며 자격정보 형태 검사 일치는0개다. 이 진단은 기반 이미지가 있는 환경에서 `task verify:native-window:input-order`로 재현한다. 3600초 완료 기준과15초 실제 입력값 기준은 유지한다.

검증기는 text1회→기존15초 실제 입력값 확인→제품 focus 순서로만 바꿨고, 실패 시 cleanup 전에 자기 fixture의 값·선택 범위·trusted 키 행적을 제한된 시간에 저장한다. 새 canonical 전체7/7 이미지의 [60초 예비 시험](evidence/native-input-order-2026-10-21/3bc1883c-native-soak.json)은 실제60.164초·6회 입력·공유/역할 회수2회·양쪽 reload·동료 오프라인 복구·PNG22,796byte·호스트 재시작 후 양쪽 정적 화면과 이전 세션404를 통과했다. [별도7개 원본과 해시](evidence/native-input-order-2026-10-21/smoke-manifest.json)는 기존 실패·A/B manifest와 분리한다. 입력 재전송·제품 지연·15초·3600초·자원 제한은 바꾸지 않았으며 이 예비 통과로 1시간을 대신하지 않는다.

이어서 같은 이미지의 [05e762d7 실행](evidence/native-input-order-2026-10-21/05e762d7-native-soak.json)은121.488초에 별도 분기로 실패했다. 이번에는 round2의 실제 값 확인을 이미 통과했고, 보존한 원본 DOM도 `round-2`·선택7..7·trusted 마지막 입력15:05:11.139Z였다. 그 뒤 검증기 `focusProduct()`가 제품 창으로 초점을 옮기고 `xdotool getactivewindow`를 단발 조회했을 때 `_NET_ACTIVE_WINDOW` 속성 부재 code1을 받아 중단됐다. 실패 진단의 재조회는 제품 XID를 읽었고 Xvfb·Openbox는 살아 있었다. cgroup peak1,193,459,712byte·SHM397,185,024byte·PID peak364/384와 OOM·PID 제한 거부0을 확인했다. 제품 입력 실패·원래069의 문자열 누락과 구분하며 [원본16개와 해시](evidence/native-input-order-2026-10-21/focus-query-manifest.json)를 남긴다. 제품 호스트의 기존400ms 속성 준비 정책과 달리 이 검증기는 단발 조회를 사용했다는 차이를 확인했다.

후속 검증기는 제품의 기존 `x11-focus.cjs`를 그대로 재사용한다. 제품 창 활성화는1회이며 정확한 code1·속성 부재만 최대400ms 읽기 대기하고, 다른 XID·다른 오류는 즉시 거부한다. 조회별 시각·원시 결과·소요와 별도 `harness-observer-focus` 단계를 기록한다. 입력 재전송이나 제품 helper 변경은 없다. [현재 검증기의 실제60.173초 예비 시험](evidence/native-input-order-2026-10-21/12b2aacd-native-soak.json)은6회 입력·5개 복구/회수 이벤트·8개 초점 관측·PNG23,062byte·재시작 보존과 exit0/OOM0을 통과했다. [별도 원본8개와 해시](evidence/native-input-order-2026-10-21/focus-smoke-manifest.json)는 실패 원본과 구분하며 3600초 통과를 뜻하지 않는다.

## 실제1시간 연속 실행 통과

[26956073의 요약](evidence/2026-10-21-linux-native-one-hour.json)과 [원본](evidence/native-one-hour-2026-10-21/native-soak.json)은 UTC15:13:38.082부터16:13:38.167까지 **실제3600.055658초**를 통과했다. 불변 `5bd8af69…`의 제품과 별도 동결 검증기 `4c148eb4…`를 사용했고, 같은 선택 창·호스트 프로세스·세션을 연속 유지했다. 컨테이너 실제 종료0·OOMKilled false를 확인한 뒤 수집·정리했다. 시간 가속·입력 재전송·자원 한도 증가·자동 재시작은 없었다.

| 확인 항목 | 실제 결과 |
| --- | --- |
| 실제 입력·원격 표시 | CLI/XTest60회, 매회 실제 값과 두 앱의 새 픽셀 확인. 완료 draw 누적 운영자6491회·동료6437회, 실제 화면 표본240개. |
| 기간 내 JPEG | 운영자6456개/100,666,546byte, 동료6436개/100,363,143byte. 매5초 원본 clock 색과 매분 실제 입력의 command 색 변화를 확인. |
| 회수·재접속 | 공유/역할 회수와 재부여5회, 동료15분·운영자30분 reload, 동료45분 실제9657.353ms 오프라인/복구. 해당 기간 호스트 재시작0회. |
| 메모리·제한 | cgroup 현재930,836,480→1,862,770,688byte, 증가931,934,208byte. peak1,897,242,624byte/3GiB, SHM peak569,581,568byte/1GiB, PID peak369/384. OOM·PID 제한 거부0. |
| 최종 저장·복구 | 명시 게시 PNG24,999byte·720×480, 두 앱 정적 이미지 decode. 호스트 재시작 후 등록/세션0개·이전 세션404·문서 PNG 보존. |

CLI text 호출 시작부터 두 앱의 실제 픽셀 관측까지 중앙값963.147ms·p95 1523.286ms·최대3299.891ms였다. CLI/RPC·초점 확인·polling을 포함한 시험 구간이며 물리 디스플레이 지연이나 일정 FPS 보장으로 보고하지 않는다. 초점 관측62회는 모두 단일 조회로 완료돼, 이1시간에 속성 부재 재조회 분기가 실제 발생했다고 주장하지 않는다. 해당 경계의 이전 실패·단위·fault 근거는 별도로 유지한다.

[18개 원본·로그·이미지의 exact byte 해시](evidence/native-one-hour-2026-10-21/manifest.json)와 [직접 확인한 최종 화면3개](../screenshots/product-native-window-2026-10-21/README.md)를 보존했고 자격정보 형태 검사는0개였다. 메모리 성장은 실제로 있었으므로 무성장·1시간 초과 안정성이나 여러 동시 스트림으로 확대하지 않는다. 이 Linux 단일 선택 창·두 앱의1시간 통과는 Windows·macOS·Wayland, 물리 키보드, 별도 macOS 정상 종료나 아래 삭제 수명 수리를 검증한 것이 아니다.

## 별도 삭제 수명·설치 namespace 후속

[현재 소스의 삭제 수명9경로](evidence/2026-10-21-native-window-scope.json)는 `d3b29a69`의 별도 이미지 `7e97…`에서 통과했다. 실제4개 자기 창의 PID를 유지하며 캔버스·프로젝트 삭제 후 receiver/슬롯 반납, 전송 단절·재접속·서버 재시작의 정리, 설치 namespace와 백업 복원, 진행 중 capture 준비 취소를 확인했다. 원본 OS 창을 종료하는 기능으로 취급하지 않으며 [운영 업그레이드 경계](../../deploy/native-host/README.md)를 따른다. 이 후속 제품 코드는 위 `26956073`의 불변5bd 이미지에 없으므로1시간 결과와 합쳐 최신 소스의 모든 경로를 연속 시험했다고 표현하지 않는다.

## 별도600초 역할별 메모리 진단

[f171e091 요약](evidence/2026-10-21-native-memory.json)은 같은 canonical `234d585a`/`5bd8af69…` 제품·두 앱·3GiB/SHM1GiB/PID384 한도에서 실제600.099562초를 통과했다. 기존60·300·3600초 모드는 그대로이며 새 `--memory-diagnostic`는 별도600초/`oneHourVerified:false`다. 새 Node·Docker exec 관측 프로세스나 제품 코드 변경 없이 기존 검증기에서182.031초와600.229초에만 읽었다. 두 관측의43개 PID 집합은 같았고 필수8역할과 모든 메모리를 읽었으며 누락·권한 오류는0개였다. 미지정13개 PID는 `unknown`으로 남겼고 오류/누락을0으로 채우지 않는다.

3분→10분 cgroup `memory.current`는1,382,207,488→1,498,402,816byte로116,195,328byte 증가했다. `memory.stat`의 anon은116,817,920byte 증가, file은3,153,920byte 감소, kernel은1,859,584byte 증가했다. file에 포함되는 shmem도3,153,920byte 감소했으므로 file과 shmem을 더하지 않는다. 두 시점 swap current/peak와 `/home/node` 사용량은0이었다. 이 값으로 원래1시간의 미수집 swap·개별 PID를 소급 확정하지 않는다.

| 역할 | RSS 변화 | PSS_Anon 변화 | PSS_Shmem 변화 | PSS_File 변화 |
| --- | ---: | ---: | ---: | ---: |
| 검증기 Node | +49.136MB | +49.136MB | 0 | 0 |
| 동료 UI renderer | +30.323MB | +30.167MB | −0.014MB | +0.025MB |
| 운영자 UI renderer | +26.624MB | +29.131MB | −1.106MB | −0.544MB |
| 캡처 renderer | +4.325MB | −1.913MB | +2.775MB | +0.972MB |
| NativeHost main | +1.655MB | +1.307MB | +0.002MB | +0.162MB |
| 운영자 앱 main | −0.078MB | +1.171MB | −1.374MB | +0.145MB |
| 동료 browser main | +0.410MB | +0.279MB | 0 | +0.033MB |
| Rust 서버 | +0.106MB | +0.106MB | 0 | 0 |

표는 decimal MB다. 검증기와 두 UI의 PSS_Anon 증가 합계108,433,408byte는 별도 cgroup anon 증가의 약92.8% 규모다. 이들은 순차 관측이므로 정확한 회계 합계로 취급하지 않는다. 캡처 renderer의 초기 PSS_Shmem524.6MB는10분527.4MB였고 anon은 감소했다. 이번 후반 증가를 캡처 renderer의 계속되는 공유 버퍼 증가로 설명할 근거는 얻지 못했다. 원본13개 미지정 PID의 anon 증가는 합계0.188MB였으며 JSON에 PID·메모리와 나머지 역할도 모두 보존한다.

UI 프로세스에는 제품의 bitmap/draw와 검증기의 `fetch.clone().arrayBuffer()`·crypto SHA·픽셀 관측이 함께 있다. Node의 response 이벤트는 status만 세며 body를 수집하지 않는다. 따라서 이번 결과만으로 UI 제품 누수, 관측 wrapper 누수나 해결을 선언하지 않는다. 캡처·서버보다 검증기/두 UI의 익명 메모리를 먼저 분리할 근거가 생긴 것이다. 후속이 필요하면 제품 변경 전에 검증기 `heapUsed/external/arrayBuffers` 같은 숫자 관측과 wrapper를 분리한 대조를 우선 검토한다. 추가 실험은 이번 진단에서 실행하지 않았다.

관측은 기존 Node 안의 CDP PID 조회와 procfs/cgroup/statfs 읽기2회이며 PID를 추가하지 않았다. 저장 snapshot은8954/8951byte지만 일시적인 문자열·I/O buffer 할당과 CPU/벽시계 비용의 별도 대조 측정은 없다. 이 파일 크기를 메모리 오버헤드 상한이나 무영향 근거로 취급하지 않는다. argv는 process type 분류에 일시 사용 후 버리고, 관측 파일은 역할·PID·메모리 숫자·명시적 오류만 저장한다. [원본12개와 exact byte 해시](evidence/native-memory-2026-10-21/manifest.json),600초/10회 실제 입력·최종 PNG/재시작 검증을 보존하며 원래269의4c source·공개1시간 결과는 바꾸지 않았다.

### 본문 clone 계측만 끈 단일 비교

`task verify:native-window:soak:start -- --memory-diagnostic --without-body-observer`는600초 진단 조합에서만 허용된다. 기본60·300·3600초의 동작과 완료 기준은 유지한다. [d9da149f 원본·비교](evidence/2026-10-21-native-memory-without-body.json)는 같은5bd 제품으로 실제600.200424초·입력10회·관측40회·최종 PNG23,489byte와 호스트 재시작/두 앱 정적 보존을 통과했다. livecanvas decode/clock 픽셀/freshness,60초 입력과 기존 이벤트 스케줄·CLI 파일 검사는 그대로다. 기본 개인 화면의 타 사용자 거부와 분당 담당자 교대·비담당 입력403도 실행했다. 두600초 실행 안에는 별도 계획된 공유/역할 회수 이벤트가0개이며 기존1시간의 회수 검증을 대체하지 않는다.

브라우저의 응답 `clone/arrayBuffer/crypto SHA`만 끄고 Node의 HTTP status 관측은 유지했다. GUI JPEG 본문 수·byte·hash는 `null`/미수집이며 본문 기반 assertion 두 개는 이 진단에서만 적용 불가로 기록했다. 실제 두 앱의 draw 누적은1035/1004회, 기간 HTTP200은1001/1002회였다. CLI가 따로 저장한 프레임의 byte/SHA는 기존대로 읽었다. HTTP200 수를 검증된 JPEG 본문 수나 트래픽 절감으로 보고하지 않는다.

| 3→10분 변화 | 본문 계측 사용 f171 | 본문 계측 미사용 d9 |
| --- | ---: | ---: |
| cgroup anon | +116.818MB | +77.570MB |
| 검증기 PSS_Anon | +49.136MB | +46.252MB |
| 두 UI PSS_Anon 합계 | +59.298MB | +23.831MB |
| 캡처 PSS_Shmem | +2.775MB | +59.564MB |

단위는 decimal MB다. d9의3분 캡처 PSS_Shmem은467.848MB로 f171의524.633MB보다 덜 채워져 있었고,10분에는 두 실행 모두 약527.41MB였다. 따라서 d9의 cgroup 총증가가 더 컸다는 사실을 본문 계측의 효과로 해석하지 않는다. 두 UI의 anon 증가는 더 작았지만0이 아니며, 두 앱의 수신/draw 횟수도 f171의1156/1120회와 달랐다. 단일 회차·순차 관측·워밍업 차이와 새 힙 관측 추가를 포함하므로 정확한 인과율이나 제품 개선을 선언하지 않는다.

이번3분/10분에는 로컬 공식 타입의 `Runtime.getHeapUsage`와 `process.memoryUsage` 스키마를 확인해 숫자만 추가로 읽었다. 미지원 필드는 `null`로 남기며 실제 이 실행에서는 네 UI 필드가 모두 지원됐다. 강제 GC 요청은0이다. 검증기 Node의 heapUsed는67.907→112.089MB(+44.182MB), external은+0.349MB, arrayBuffers는+0.351MB였다. arrayBuffers는 external에 포함되므로 더하지 않는다. 본문 계측이 없어도 Node JS 힙 사용량 증가는 관측됐지만 살아 있는 객체·retainer·미수거 객체의 구분까지 확인한 것은 아니다.

운영자/동료 UI isolate의 usedSize는 각각0.377/0.120MB 감소했고 backingStorageSize는 약+0.010/−0.012MB였다. 이 isolate 숫자만으로 증가한 renderer PSS_Anon의 소유자를 단정하지 않는다. 새 힙 질의 자체의 오버헤드를 분리한 대조도 없다. [설치된 PW wrapper와 고정 Blink 제한의 소스 사실](evidence/2026-10-21-native-observer-source.json)은 별도 정적 근거이며, 이번 메모리 증가 원인을 확정한 측정은 아니다.

[실제 raw12개와 사전 구문/모드 단위 근거2개의 해시](evidence/native-memory-without-body-2026-10-21/manifest.json)를 보존했다. 사전 VM 객체는 배선 검사만 하며 제품 통과 근거로 세지 않는다. 기존 f171/269 원본은 변경하지 않았고 제품 수정·자원 제한 변경·추가 실험은 없었다. 진단600초와1시간 통과를 구분한다.
