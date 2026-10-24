# 실제 Linux 입력기와 native 창 검증

2026-10-21, 실제 Linux OS 입력기와 제품 공동 편집을 [4개 경로](evidence/2026-10-21-linux-ime.json)로 검증했다. 독립 Linux arm64 Docker VM/container의 X11/Xvfb에 표시되는 Chromium 156.0.8078.4, IBus 1.5.27-5·Hangul 1.5.4-2, GTK3 입력 모듈과 xdotool/XTest를 사용했다. OS의 두벌식 엔진이 `gksrmf` 키 위치를 `ㅎ→하→한 / ㄱ→그→글`로 조합했다. `imeSetComposition`, DOM composition 이벤트 합성, 한글 문자열 붙여넣기로 대체하지 않았다. 물리 키보드나 사람이 입력한 증거로 해석하지 않는다.

Alice는 실제 표시되는 X11 Chromium 창에서 OS 입력기를 사용하고, Bob은 별도 headless Chromium·계정·브라우저 저장소로 같은 문서를 편집한다. 두 물리 컴퓨터·WAN·macOS/Windows 입력기의 시험은 아니다. Linux 컨테이너의 디스플레이만 사용했으며 호스트 입력 소스·권한·기존 창·기존 서버와 데이터는 변경하지 않았다.

## 입력과 공동 편집 결과

| 실제 제품 경로 | 확인한 결과 |
| --- | --- |
| Markdown 끝에서 조합, 이모지 앞쪽의 원격 prefix | 조합 중 update 수신, 로컬 입력 유지, 종료 후 두 Y.Text/CodeMirror/서버 일치 |
| Code의 동일 조합 시작 index에 원격 삽입 | 초기 `ㅎ` 중복을 고친 뒤 `LEFT\|원격-한글RIGHT` 수렴, 실제 ArrowRight 후 `!` 위치 확인 |
| Mermaid 원문의 한글 선택 범위를 OS 키로 대체 | 기존 선택 영역 제거, 한글 commit·원격 prefix 보존, 한글 선택 후 추가 원격 prefix의 UTF-16 위치 이동 보존 |
| 실제 조합 중 offline→재인증 sync 대기→권한 회수 | viewer가 즉시 적용되고, 대기한 이전 editor sync를 처리한 후에도 읽기 전용과 cached role 유지; 두 사용자 `원격-BASEㅎ` 수렴 |

각 본문에서 native `compositionstart/update/end`, `beforeinput/input`, `Process` 키, 실제 커서·선택, 양쪽 binding의 Y.Text와 서버 저장값을 읽었다. CodeMirror 접근은 검증 도구의 읽기 전용 관찰이며 제품이 비공개 DOM 필드에 의존하지 않는다. 이벤트의 `isTrusted`를 원문 그대로 기록했다. 이 Chromium/IBus 경로에서 start/update와 실제 키·input은 true이고 일부 end는 false였다. 값만으로 실행 출처를 과장하지 않는다.

후속 [원격 HTTP 진입 검사](evidence/2026-10-21-insecure-origin.json)는 더 최신 생산 웹의 별도 진단이다. 실제 `isSecureContext=false`·`crypto.randomUUID=undefined` 환경에서 제품이 HTTPS/localhost 안내를 표시하고 편집기 0개·브라우저 API 요청 0개인 것을 확인했다. 초기 시험의 원격 HTTP 주소에서 로컬 문서 변경이 전송되지 않던 환경 문제를 명확하게 알린다. 보안 해제나 polyfill로 우회하지 않으며, 이 진단을 실제 IME 경로의 재실행으로 집계하지 않는다. [화면](../screenshots/product-linux-insecure-origin-2026-10-21/README.md)을 보관했다.

실제 ArrowRight는 조합 확정 뒤 다음 문자로도 이동한다. 따라서 중간 입력 시험의 최종 `R!IGHT` 또는 `-!뒤`는 그 OS 키의 커서 이동을 확인한 결과다. 이모지는 OS 문자 이동 횟수와 CodeMirror의 UTF-16 위치를 구분해 비교했다. [제품 화면과 원본 hash](../screenshots/product-linux-ime-2026-10-21/README.md)를 함께 확인한다.

## 초기 실패와 제품 수정 계약

초기 production 웹(`2026-10-21T07:51:16.011Z`)에서 조합 시작점에 원격 삽입이 도착하면 기존 `ㅎ`가 남아 `LEFT|원격-ㅎ한글RIGHT`가 되는 실제 오류를 재현했다. 원본은 `.analysis/product-runs/2026-10-21T08-26-16-561Z-linux-ime-afa9954e/`다. Bob presence만 차단해 remote caret widget이 0인 독립 진단에서도 같았으므로 커서 장식만의 문제가 아니었다. CodeMirror 6.43.15의 DOM 조합 범위를 touching하는 변경은 조합 text node 재사용을 중단하며, 다음 OS preedit가 새 조합으로 들어왔다. Android 한정 EditContext 경로는 이 Linux 시험에서 사용하지 않았다. 기존 CDP 시험은 이 실제 OS 경계를 재현하지 못했던 별도 근거로 보존한다.

제품은 표준 Yjs update를 재작성하거나 부분 merge하지 않는다. `CollaborativeText`의 공개 `EditorView.composing`·`hasFocus`와 native DOM 이벤트로 `DocumentSession`의 수신 경계를 유지한다.

- native 조합 시작부터 최종 input과 CodeMirror→Y.Text 반영이 끝날 때까지 sync/update/ack/presence를 수신 순서대로 보관한다. 이 동안 로컬 입력·개인 undo·기기 저장·서버 전송은 기존 경로를 사용한다.
- compositionend와 마지막 input 이후 32ms의 작업 경계를 두고 공개 editor 상태를 다시 확인한다. 같은 키에서 다음 음절 조합이 시작되면 대기를 이어간다. 원격 변경을 조합 중 적용했다고 표시하거나 해당 revision의 peer-applied를 미리 보내지 않는다.
- role/error/회수는 즉시 처리한다. 대기한 sync의 과거 role이 나중 권한 변경을 덮지 않게 permission generation을 비교한다. 기존 socket 교체·이전 callback 무시·closed/denied 처리와 로컬 복구 사본을 유지한다.
- 큐는 512개·보수적 문자열/parsed 크기 8MiB·30초로 제한한다. 넘으면 큐와 해당 연결을 닫고 로컬 Y.Doc/undo/IndexedDB를 보존한다. 입력 종료 또는 초점 해제의 안전한 경계에서 다시 인증·state-vector 동기화한다. 서버 원본을 삭제하거나 OS 조합 종료를 합성하지 않는다.
- end가 누락되면 250ms마다 공개 editor가 더 이상 focused composition이 아닌지만 확인한다. 여전히 조합 중이면 강제 적용하지 않고 대기 한도와 재동기화 안내를 따른다. blur/destroy에서도 마지막 native 입력이 정리되는 작업 경계를 유지한다.

`imeInbox.test.ts`의 4개 회귀는 종료/마지막 input/다음 음절 순서, 개수·byte·시간 상한, 누락된 end와 destroy, unmount 뒤 들어온 메시지의 순서를 확인한다. 실제 OS 4개 경로와 단위 테스트는 검증 층위가 다르다. 해당 수정 뒤 `task lint`, `task test:web` 13파일·88테스트와 `task build`가 통과했다. 다른 기존 제품 회귀와 최종 배포는 각 실행 근거를 따른다.

## Linux native capability와 제품 지원의 구분

후속 [실제 Linux WorkAnything 제품 통합 7경로](linux-desktop-verification.md)는 별도 실행이다. 현재 main.cjs·생산 웹·Linux Rust/CLI의 BrowserPanel 이미지 합성과 OS 입력을 검증했으며 아래 standalone capability의 결과를 제품 지원으로 바꾸어 집계한 것이 아니다.

[별도 native 결과](evidence/2026-10-21-linux-native.json)는 네트워크 없는 Linux X11/Xvfb에서 Electron 44.9.2·Chromium 152.0.7977.167의 능력을 확인한 것이다. 비root·read-only·cap-drop·no-new-privileges·기존 seccomp와 Electron sandbox를 유지했다.

자신이 만든 유일한 창의 native ID·고유 제목과 실제 표시/초점을 확인한 뒤 그 source만 선택했다. xdotool/XTest의 실제 OS 키 이벤트가 `linux-os-input`으로 입력됐고, desktopCapturer/getDisplayMedia에서 720×480의 첫 OS 영상 frame을 실제 decode했다. 그 캡처를 별도 native 창에서 125% 확대·overflow clip·상위 레이어 가림·focus/hit test·PNG snapshot으로 합성했다. Node bridge는 renderer에 노출하지 않았다. OS 영상의 RGB 색상 변환 차이는 최대 7/255였고, 원본 renderer screenshot을 비교 기준으로만 사용했다. [원본 이미지 2장](../screenshots/product-linux-native-2026-10-21/README.md)을 보존한다.

이 결과는 WorkAnything에서 임의 외부 앱 창의 권한·스트리밍·다인 입력 담당을 구현했다는 뜻이 아니다. 일반 제품 창의 줌·clip 비교와 native child WebView의 동작도 별개다. 이전 [macOS Electron own-window 시험](evidence/2026-10-21-native-window.json)은 권한 granted 뒤에도 이미지/decoded frame을 얻지 못한 blocked 결과로 유지한다. 그 Electron 경로를 재시도하지 않았으며 아래 공개 macOS 프레임워크 시험과 구분한다. Windows, Wayland/PipeWire, 모든 GPU·실장치·장시간 스트리밍은 미검증이다.

## macOS AppKit·ScreenCaptureKit 자체 창의 별도 진단

2026-10-21 19:21·19:25·19:30 KST에 macOS 26.2(25C56) arm64·Swift 6.3.2에서 Electron을 거치지 않는 still·정적 stream·동적 stream을 각각 실행했다. 공개 AppKit으로 만든 일회용 640×400 본문 창의 PID·`NSWindow.windowNumber`·고유 제목을 모두 대조했다. 세 실행 모두 자기 프로세스의 창은 1개였고 `isVisible`·`SCWindow.isOnScreen`·active가 true, minimized가 false였다. keyWindow는 false였다. `CGPreflightScreenCaptureAccess`도 true였으며 권한 요청·변경은 하지 않았다.

[현재 프로세스 전용 API](https://developer.apple.com/documentation/screencapturekit/scshareablecontent/getcurrentprocessshareablecontent%28completionhandler%3A%29)로 조회한 정확한 자기 창 하나만 `SCContentFilter(desktopIndependentWindow:)`에 전달했다. 설치 SDK의 `SCShareableContent.h`는 이 API가 macOS 14.4부터 제공되며 TCC 동의 없이 현재 프로세스가 조회할 수 있는 redacted content임을 설명한다. 전체 디스플레이·다른 앱 창·커서·오디오·자식 창은 캡처 대상으로 요청하지 않았다. 외부 프로세스의 창이나 입력 제어를 검증한 것은 아니다.

| 독립 경로 | 실제 관찰 | 판정 |
| --- | --- | --- |
| [SCScreenshotManager still](evidence/2026-10-21-native-macos-own-still.json) | exact own 창 선택 뒤 `com.apple.ScreenCaptureKit.SCStreamErrorDomain -3811`; PNG 없음. 이 실행에서는 SCStream 단계에 도달하지 않음 | blocked |
| [SCStream만 별도 실행](evidence/2026-10-21-native-macos-own-stream.json) | start 승인·sample callback 40개, 모두 `SCFrameStatus.idle`(raw 1). raw pixel buffer 0개·complete frame 0개로 8초 한도 도달, 이후 정상 stop | blocked |
| [같은 자체 창을 실제 갱신한 SCStream](evidence/2026-10-21-native-macos-own-dynamic.json) | start 승인 뒤 색 배치·카운터 4회 갱신, view/window `displayIfNeeded`와 실제 drawCount 2→3→4→5 확인. callback은 다시 idle 40개·raw pixel 0개·complete frame 0개, 8초 뒤 정상 stop | blocked |

설치 SDK의 `SCError.h`에서 -3811은 `SCStreamErrorInternalError`다. Apple의 [internalError 설명](https://developer.apple.com/documentation/screencapturekit/scstreamerror/internalerror)은 ScreenCaptureKit 내부 실패로 스트림이 시작되지 못하는 경우를 가리킨다. 별도 코드인 사용자 거부(-3801)·잘못된 인자(-3812)·없는 창 목록(-3813)으로 바꾸어 해석하지 않는다. [idle 설명](https://developer.apple.com/documentation/screencapturekit/scframestatus/idle)은 디스플레이가 바뀌지 않아 새 프레임을 생성하지 않은 상태다. 따라서 스트림이 시작 거부되거나 callback이 전혀 없었다고 기록하지 않으며, idle callback을 실제 영상 프레임으로 집계하지 않는다.

정적 화면이어서 idle만 온 것인지 구분하기 위해 마지막 실행에서 시작 승인 약 421·840·1257·1678ms 뒤 자체 NSView를 실제 다시 그렸다. `generation` 1~4와 drawCount 증가를 읽었지만 픽셀 공급을 얻지 못했다. AppKit의 다시 그리기 호출까지 확인한 결과이며 물리 디스플레이의 최종 합성을 측정한 것은 아니다. OS 입력 주입·다른 창·새 캡처 API를 추가하지 않았다.

이 결과로는 Electron의 getDisplayMedia 전달이나 웹 video decode만이 원인이라고 볼 수 없다. 이 호스트의 직접 macOS 캡처 경로에서도 still 내부 실패와 실제 픽셀 미공급을 관찰했고, 자체 AppKit 창의 실제 4회 다시 그리기도 이 상태를 해소하지 못했다. 세부 원인, 모든 macOS의 지원 여부, 임의 외부 앱의 캡처·스트리밍·입력 제어는 확정하지 않는다. WorkAnything 제품 통합과 외부 OS 창 TODO는 미완으로 유지한다. 세 실행 모두 이미지가 없어 새 캡처 화면을 만들지 않았다.

재현 task는 `task verify:native-macos-own`·`task verify:native-macos-stream`·`task verify:native-macos-dynamic`이다. 첫 task는 still 뒤에만 stream을 시작하며, 나머지는 앞선 still 실패를 반복하지 않는 정적·동적 독립 stream 시험이다. 동적 시험은 첫 실제 다시 그리기 뒤의 complete frame만 영상 결과로 받고, frame이 먼저 도착해도 4회 갱신을 수행하도록 한다. AppKit·ScreenCaptureKit·CoreImage·ImageIO의 기존 공개 구현을 사용하고 새 제품 의존성을 추가하지 않았다. 실제 픽셀을 받으면 PNG 재디코드와 네 색 fixture 면적을 검사하도록 준비했으나, 이번 실행에서는 그 검사를 수행할 이미지가 없었다. 웹/renderer 내부 스크린샷을 OS 캡처 근거로 대체하지 않는다.

stream은 5fps·queueDepth 3·640×432로 제한했고 첫 complete frame 8초, 전체 작업 18초, 프로세스 24초, stream 정리 3초 상한을 뒀다. 세 프로세스 모두 exit 0·강제 종료 없음·자체 창 닫힘·private fixture 삭제·실행 중 소스 변경 없음이었다. task 프로세스의 exit 0은 structured 결과의 blocked를 성공으로 바꾸지 않는다. 원본 JSON은 수정 없이 복사했으며 `.analysis/product-runs/`의 경로와 실행 소스 hash는 각 파일에 보존했다. still JSON의 SHA-256은 `617e14cf8b1d56e663b27b63f13a1d892f32137d9237714cdcc9338ef2789d0b`, 정적 stream은 `33bca4805882d26e7828b8cf9b846458d5be81003d6192a93fa2ccbbb9cff6a3`, 동적 stream은 `a519247983631619db517de139d78683a43346275cd89ceb6f456a010c3f0a47`다. 새로운 조건인 동적 갱신 1회 비교 뒤 추가 API·다른 창·권한 변경·반복 시험은 하지 않았다.

## 재현과 참고

검증 전용 설치·보안 경계·라이선스(당시 `../../deploy/verification-ime/README.md`, 2026-10-24 폐기 도구 제거)를 따른다. 이미지와 OS 라이브러리는 제품 배포 의존성에 추가하지 않았다. Rust MSRV는 바꾸지 않았고 optional Electron 검증의 Node 최소 22.12는 기존 22.16이 충족한다. IBus·libhangul·GTK3·Xvfb·Openbox·XTest·Electron의 기존 구현을 재사용하며 제품 고유 코드는 조합 수신 경계와 검증 통합에 한정한다.

[레퍼런스 안내](../../reference/README.md)의 고정 checkout도 읽기 전용으로 비교했다. 다음은 정적 소스 관찰이며 그 프로젝트들의 실제 OS/협업 실행 결과는 아니다. 제3자 코드를 제품으로 복사하지 않았다.

| 고정 프로젝트·파일 | 관찰과 WorkAnything 적용 차이 |
| --- | --- |
| FigCraft `594dc8c6…`의 `crates/ui-egui/src/ime_tests.rs` | egui preedit/commit과 candidate caret를 주입하는 headless 시험; 우리 실제 OS IBus 시험을 대신하지 않는다. |
| Desigma `db4a3cdc…`의 `crates/desigma-app/src/canvas/textsession.rs:608` | preedit 범위를 표시하고 commit에서 교체, 미완 조합이 navigation 키를 소유; 우리 원격 update와 Y.Text 경계를 별도로 검증한다. |
| OpenPencil `d155cd08…`의 `crates/op-host-web/src/canvaskit/mount.rs:526`·`ime_input.rs` | canvas 옆 실제 DOM input이 composition commit을 전달; 우리는 CodeMirror contenteditable와 기존 y-codemirror binding을 유지한다. |
