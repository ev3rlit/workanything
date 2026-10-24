# IDE의 기기 브라우저 어댑터 — HTTP snapshot 자원 필터

확인일: 2026-10-24 backend, 2026-10-25 React/Electron 연결. 상태: **backend와 선택 기기 UI를 구현하고 실제 Chromium·Electron에서 확인**. 기본 정적 iframe과 이 기기 브라우저 경로의 실행 근거를 섞지 않는다. 이 기록은 [기획](README.md)의 대체 문서가 아니라 실제 구현 경계와 실행 결과다.

## 연결한 코드

- [live_browser.rs](../../../crates/wa-server/src/live_browser.rs): 기존 기기 인증·문서 권한·브라우저 HTTP API에 IDE runtime 보기의 선택적 모드를 추가했다.
- [content_host.rs](../../../crates/wa-server/src/content_host.rs): 기존 Rust 소유 Chromium·임시 프로필·CDP·캡처·입력 경로에 HTTP snapshot 자원 필터를 추가했다. 별도 브라우저 엔진이나 프로세스 실행 writer를 만들지 않았다.
- [device.rs](../../../crates/wa-server/src/device.rs): 문서 접근 회수의 기존 종료 경로를 유지하고, viewer 전환에서는 새 관리형 snapshot 세션만 종료한다. 일반 browser 세션의 기존 실행 정책은 바꾸지 않는다.
- [실행 검사](../../../crates/wa-server/src/content_host_tests.rs): 실제 기기 HTTP API와 Chromium을 사용한다. 정본/인증 서버와 정적 소스 제공자는 격리된 fixture이며 실제 팀 설치·다중 사용자 검증으로 집계하지 않는다.

제품에서 `app.device`가 있는 경로는 `content_host::browser_rpc`를 사용한다. `apps/browser-host`의 Node/Playwright RPC를 자동으로 띄우거나 직접 연결하지 않는다. 운영 서버에서 기기 서비스 없이 기존 관리자 fallback을 사용하는 경로는 제품에 제공하지 않는다.

## 명시적으로 연결하는 설정과 요청

기기 프로세스의 환경에 `WA_IDE_HOST_ORIGIN=http://localhost:4792`처럼 정확한 전용 정적 호스트 origin을 설정해야 한다. 기본값은 없다. `127.0.0.1` 앱 origin, 임의 localhost 포트, 사설 IP 대역이나 원격 주소 전체를 허용 목록으로 만들지 않는다. 기기 실행 자체의 승인·작업 폴더 범위·현재 계정·기기 키도 기존 계약대로 필요하다.

CLI와 Electron 모두 정확한 origin 한 개를 기기 프로세스에 전달한다. Electron의 기존 환경 whitelist에 검증한 `WA_IDE_HOST_ORIGIN`만 선택적으로 더했으며 업로드 키·BrowserHost 키·임의 환경을 전달하지 않는다. `serverEnvironment()`나 origin 설정만으로 실행 승인을 만들지 않는다.

기존 `POST /api/canvases/{canvas}/runtime/browsers` 요청의 예시는 다음과 같다. URL과 capability는 실행 중 메모리의 값이며 공유 문서에 쓰는 설정이 아니다.

```json
{
  "objectId": "runtime-view-id",
  "url": "http://localhost:4792/r/<64hex-capability>/index.html",
  "width": 640,
  "height": 400,
  "isolation": {
    "kind": "snapshot-only",
    "snapshotId": "<64hex-sha256>",
    "projectId": "managed-project-id",
    "entryId": "main",
    "profileId": "static",
    "profileVersion": 1
  }
}
```

`kind: snapshot-only`는 API 모드 식별이다. 제품에 표시하는 정확한 범위는 **HTTP snapshot 자원 필터**이며 OS 전체 네트워크 격리라는 뜻이 아니다.

서버는 `device::authorize`의 `require_owner`와 문서 쓰기 권한을 확인한다. `objectId`는 해당 문서의 `ide-view`·runtime이어야 하며 같은 프로젝트의 entry·web-static v1 profile·삭제되지 않은 UTF-8 HTML 파일에 대응해야 한다. 다른 코드 보기나 일반 browser를 이 필터의 IDE 정본처럼 사용할 수 없다. 기존 browser/preview 요청은 `isolation` 없이 원래 경로를 유지한다.

브라우저 시작 전 전용 호스트의 entry에 자격 증명 없는 HEAD를 보낸다. 리다이렉트를 따르지 않으며 `X-WA-IDE-Snapshot`이 요청한 SHA-256과 같고 HTML·sandbox·frame/worker/form 차단 정책이 있는지 검사한다. 정적 호스트의 별도 업로드/관리 키나 앱 token을 Chromium에 주입하지 않는다.

반환하는 state와 capture에는 snapshot·project·entry·profile 식별과 필터 상태를 넣는다. raw 실행 URL·publicUrl·탭 URL은 비워 capability 경로가 일반 브라우저의 “주소를 문서에 저장” 기능으로 넘어가지 않게 한다. 이 모드의 HTML/자산 가져오기도 거부하며 정본은 프로젝트 파일 보기로 연다.

## 요청과 수명

첫 `Page.navigate` 전에 각 CDP target에서 `Fetch.enable`의 Request 단계 interception을 설정한다. URL과 GET/HEAD/OPTIONS 메서드가 정확한 `http://localhost:PORT/r/<capability>/` 접두사에 속하는 요청만 `Fetch.continueRequest`로 넘긴다. 나머지는 `Fetch.failRequest(BlockedByClient)`로 종료한다. [공식 Fetch 프로토콜](https://chromedevtools.github.io/devtools-protocol/tot/Fetch/)을 사용했다.

독립 실험에서 `Network.setBlockedURLs`는 외부 fetch를 막았지만 main-frame 자기 탐색은 실제 요청이 도달했다. 따라서 그 API만으로 외부 탐색 차단을 완료했다고 표시하지 않는다. 실제 구현은 HTTP 요청을 보내기 전 Fetch 단계에서 판단한다.

현재 CDP는 기존 동기 채널을 유지한다. state·frame·action RPC가 응답을 읽는 동안 대기한 요청을 처리한다. RPC가 없는 유휴 시간에는 요청을 승인하지 않고 pause한다. 따라서 허용한 module·CSV 요청도 다음 pump까지 늦어질 수 있다. 상시 이벤트 엔진이나 고성능 게임 전송을 구현한 것으로 해석하지 않는다.

정적 소스 호스트의 `/runs/{id}` 보존·갱신은 브라우저 세션과 별도 수명이다. 이 backend는 정적 호스트의 관리 키를 받거나 자동 갱신하지 않는다. React의 개인 Run이 source run을 30초마다 갱신하고 browser/source stop을 함께 정리한다. 기존 브라우저의 유휴 정리는 후속 RPC에서 수행된다.

| API | 현재 재사용하는 결과 |
| --- | --- |
| `GET /api/runtime/browser` | 기기 소유·가용성과 `snapshotIsolation` capability |
| `GET /api/canvases/{canvas}/runtime/browsers/{session}/state` | 현재 snapshot·필터 차단 수·제약·권한 상태 |
| `GET /api/canvases/{canvas}/runtime/browsers/{session}/frame` | 인증된 JPEG, 크기·zoom·revision 헤더, 최대 2fps |
| `POST .../{session}/actions`의 `capture` | 실제 브라우저의 PNG와 source snapshot metadata |
| 같은 actions의 mouse·scroll·text·key | 기존 제한 입력. key는 즉시 down/up 한 쌍이며 키 누르기 유지는 미지원 |
| `DELETE .../{session}` | owner가 세션을 제거하고 Chromium 프로세스·프로필 정리 |

새 snapshot 모드는 추가 탭을 열지 않는다. 호스트 CSP가 popup·중첩 frame·worker를 막으며 새 target이 발견되면 닫는다. 문서 접근 회수나 기기 종료는 기존 `content_host::revoke_canvas`와 BrowserProcess Drop을 따른다. viewer 전환은 snapshot 세션만 종료하고 일반 브라우저는 유지한다. 상태 요청 시 owner의 문서 쓰기 권한이 사라졌음을 발견해도 해당 snapshot 실행을 종료한다.

## 새 실행 근거와 제한

명시적 실제 실행 명령:

```sh
WA_IDE_BACKEND_ARTIFACT_DIR=.analysis/canvas-ide-backend-NEW task test:server -- snapshot_browser_device_authority_fetch_isolation_capture_stop_and_revoke -- --ignored --nocapture
```

기본 단위 검사와 달리 이 통합 검사는 Chromium과 loopback 기기 fixture를 실행하므로 `--ignored`로 선택한다. 근거 파일은 새 디렉터리에만 생성하며 기존 파일을 덮어쓰지 않는다. `task build:services`로 서버·CLI 빌드를 별도로 확인한다.

최신 실행의 [JSON](../../../.analysis/canvas-ide-backend-QPIcxB/snapshot-backend-result.json)과 [PNG](../../../.analysis/canvas-ide-backend-QPIcxB/snapshot-backend.png)는 backend 소스 SHA-256과 실제 CDP 브라우저 버전을 포함한다. 상대 모듈·CSV·SVG·캡처, HTTP 외부 fetch·자기 탐색·리다이렉트·popup/frame/worker의 외부 수신 **0건**, 유휴 pause 후 state pump, 명시 stop과 문서 접근 회수를 확인했다. source 호스트에 앱 token·기기 키·쿠키를 보내지 않았고 opaque 문서의 cookie 접근은 SecurityError였으며 앱 preload·Node process·require가 없었다. viewer 전환 때 snapshot 실행은 종료되고 기존 일반 browser는 유지되는 것도 실제 검사했다.

**WebRTC는 HTTP interception 범위 밖이다.** 같은 CSP·sandbox·Fetch 정책의 독립 Chrome 155 실험에서 datachannel의 localhost STUN 수신기에 UDP 3개가 도달했다. HTTP 필터를 모든 외부 네트워크 차단으로 설명하지 않는다. camera/microphone 거부는 datachannel 네트워크 거부와 다르다. 현재 실행의 명시적 네트워크 승인 범위와 이 제한을 표시해야 하며 OS 네트워크 격리나 새 프로필 확장으로 완료 범위를 늘리지 않았다.

## React/Electron 선택 경로와 새 UI 실행 — 2026-10-25

[CanvasIdeRuntime](../../../apps/web/src/CanvasIdeRuntime.tsx)의 기본은 기존 브라우저이며 사용자가 `내 기기 · HTTP 자원 필터`를 선택하면 기존 [BrowserPanel](../../../apps/web/src/BrowserPanel.tsx)의 record·JPEG surface·제한 입력을 재사용한다. 별도 입력 엔진을 복제하지 않았다. 새 Node snapshot 준비 뒤 기기 create·source metadata·첫 frame/state를 확인한 후만 현재 run으로 채택한다. 실패·취소는 provisional browser와 Node run을 정리하고 이전 정상 화면·snapshot을 보존한다.

정본·source ZIP·캡처는 실행 위치를 바꿔도 같은 계약을 사용한다. 기기 PNG는 반환한 session·source snapshot·verification이 당시 source archive와 일치할 때만 보존한다. 실행 URL·업로드 키·기기 세션 ID는 공유 문서와 ZIP에 넣지 않는다. 실제 내보낸 ZIP에서 바이너리 1개와 snapshot ID를 다시 검증했다.

Electron custom protocol을 통과한 `session.fetch`가 원래 자동 Origin을 누락하는 것을 실제로 재현했다. [gateway](../../../apps/desktop/gateway.cjs)는 명시 origin의 정확한 관리 경로에 한해 Chromium의 실제 `initiatorOrigin`이 현재 앱일 때 **없는 Origin만** 복구한다. 기존 다른 Origin은 덮지 않으며 opaque origin·다른 host/port·snapshot 자원 경로·일반 HTTP에 헤더나 키를 자동 삽입하지 않는다. 관리 Authorization도 자동으로 주입하지 않는다. [Electron protocol 원자료](https://www.electronjs.org/docs/latest/api/protocol)의 initiatorOrigin 경계를 사용했다.

편집 모드의 직접 iframe cover는 입력 버튼이 아닌 투명 div다. 포인터를 실제 CanvasView의 오브젝트 이동으로 보내고 상단 입력 버튼으로만 실행 입력을 시작한다. 기기 surface도 같은 방식으로 편집/입력을 구분한다. IME 조합을 먼저 확인해 조합 중 Escape를 종료 신호로 쓰지 않으며 일반 Escape는 입력 버튼으로 초점을 돌린다. 고정 캡처의 저장 동작은 미리보기 위에 배치해 캔버스 선택 도구에 가리지 않게 했다.

실제 macOS Electron에서 native `isVisible`은 바뀌는데 renderer의 `document.hidden`과 `hide` 이벤트는 그대로인 경로가 있었다. main-window의 이벤트와 500ms native 상태 보완 확인이 **변할 때만 hidden bool**을 preload로 보낸다. main frame만 초기 bool을 읽을 수 있고, 늦은 초기 응답은 새 이벤트를 덮지 않으며 구독 해제 뒤 전달하지 않는다. window close에서 timer를 해제하고 unref 처리한다. 설정 창·PTY·DB·일반 browser의 실행 정책을 바꾸지 않고 새 IDE run만 자기 자원을 종료한다. 일반 웹에는 bridge가 없어도 기존 document visibility 경로가 작동한다.

`WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-device.e2e.ts`는 **1개 통과, 43.7초**였다. [실제 CanvasView와 캡처 동작 개선 화면](../../screenshots/canvas-ide-device-2026-10-25/README.md), [최종 원본 JSON](../../../.analysis/product-tests/runs/2026-10-24T15-04-58-715Z-60272-28d55692/canvas-ide-device/result.json)에 소스·바이너리 식별과 조건을 기록했다. 실제 개인 owner·기기 승인·일반 browser/preview 회귀·watch·오류·취소·창 hide/minimize/restore·승인 회수를 확인했다. 설정 창 hide는 main IDE를 종료하지 않았다. Node/native 세션은 정리되었고 앱 종료에 강제 종료를 쓰지 않았다.

이 결과로 RUN-03 전체나 Three.js 기기 입력·시각 품질을 완료 표시하지 않는다. 2fps·키 누르기 유지 미지원·JS 런타임 진단 전송 미지원은 UI에 표시한다. 별도 키 down/up·blur 해제·장기 실행·자원 성능·기기 경로의 별도 셀프호스팅은 추가 범위다. 위 UI 실행은 Vite 개발 모듈이며 production 검증과 분리한다.
