# 관리형 외부 JavaScript의 개인 기기 디버거

확인일: 2026-10-25. 범위는 관리형 `web-static v1` snapshot을 명시적으로 연 **내 기기 브라우저의 외부 `.js`·`.mjs`**다. 실행 위치의 기본값은 기존 브라우저이며, 디버거를 쓰려면 원래의 개인 기기 실행 승인과 정확한 정적 호스트 origin 설정이 필요하다. 이 문서는 구현과 새 실행 기록이다. production Linux 자체 설치 checkpoint·전체 IDE·사용자 평가의 완료를 뜻하지 않는다.

## 구현과 소스 연결

[서버 디버거](../../../crates/wa-server/src/content_debugger.rs)는 기존 동기 CDP 연결의 [Chrome Debugger 프로토콜](https://chromedevtools.github.io/devtools-protocol/tot/Debugger/)을 사용한다. JavaScript 해석기나 별도 런타임을 만들지 않았다. 명령은 [live_browser](../../../crates/wa-server/src/live_browser.rs)의 기존 `/canvases/{canvas}/runtime/browsers/{session}/actions`에서 `type: "debug"`로 전달한다. 각 요청은 현재 문서 쓰기 권한·기기 owner·원래 native 승인 경계를 다시 확인한다. 일반 Browser·Preview와 직접 iframe에는 이 디버거를 연결하지 않는다.

연결 요청은 실행 당시의 전체 snapshot을 보내며 서버는 정해진 JSON 필드 순서로 snapshot ID와 UTF-8 파일 SHA-256을 다시 계산한다. 현재 세션의 project·entry·profile·entryPath와 같아야 한다. `Debugger.scriptParsed`의 주소가 이 실행의 정확한 자원 prefix 안에 있고 `hasSourceURL`이 없을 때만 후보로 받아들인다. 이어 `Debugger.getScriptSource`로 읽은 실제 원문의 SHA-256이 snapshot 파일과 같을 때만 script ID를 file ID·상대 경로·원문 digest에 연결한다. 주소만으로 중단점을 설정하지 않는다.

중단점 추가는 이 검사를 통과해 **현재 로드된 script 인스턴스**에만 적용한다. 같은 파일·행·열의 중복은 거부한다. 현재 canonical file의 project·path·UTF-8 원문이 달라지거나 삭제되면 이전 위치에 새 중단점을 적용하지 않는다. 기존 중단점과 스택은 이전 소스로 표시하며 새 실행에서 다시 연결한다. 실행 project·entry·file·profile의 재연결은 기존 Node/native run을 중지하고 실행 동의를 초기화한다. 같은 파일의 원문 편집과 기존 watch 동작은 유지한다.

[디버거 UI](../../../apps/web/src/CanvasIdeDebugger.tsx)는 Runtime에서 사용자가 펼칠 때만 읽는다. 파일·행·열로 중단점을 추가/제거하고, 일시 중지·계속 실행·다음 줄·함수 안/밖으로 이동을 제공한다. 중단 때 호출 스택의 함수를 선택하면 local·closure·script·global 등 Chrome이 제공한 범위와 지역 변수를 읽는다. 중첩 객체는 사용자가 요청한 경우에만 펼친다.

변수는 [Runtime.getProperties](https://chromedevtools.github.io/devtools-protocol/tot/Runtime/#method-getProperties)의 own properties와 `generatePreview: false`를 사용한다. getter/setter는 접근자라고 표시하고 자동 평가하지 않으며 Proxy는 펼치지 않는다. 임의 표현식·조건식·변수 쓰기·코드 교체 API를 제공하지 않는다. 원문·범위·변수 값·call frame/object ID·중단점은 개인 실행 수명에만 있고 공유 문서·source ZIP에 저장하지 않는다. 화면의 source 지시는 상대 경로·file ID·digest·snapshot으로 하며 실행 cap 주소는 표시하지 않는다.

## API와 수명

| 작업 | 필수 추가 필드·효과 |
| --- | --- |
| `attach` | 당시 `snapshot`; 실제 source SHA를 검증하고 private debugger 생성 |
| `state` | 현재 `snapshotId`; 스택·파일 최신성·중단점 상태 |
| `breakpoint` | `snapshotId`, `fileId`, `path`, `digest`, 1부터 세는 `line`·`column` |
| `removeBreakpoint` | `snapshotId`, 이 실행의 논리 `breakpointId` |
| `pause` | `snapshotId`; 실제 Chrome의 일시 중지 |
| `resume`·`stepOver`·`stepInto`·`stepOut` | `snapshotId`, 현재 `pauseId`; 이전 중단 상태는 거부 |
| `frame` | `snapshotId`, 현재 `pauseId`·`frameId`; 스택 범위와 지역 변수 |
| `properties` | `snapshotId`, 현재 `pauseId`와 이미 전달한 `objectId`만 허용 |
| `detach` | `snapshotId`; Debugger를 해제하고 private mapping·변수 참조 정리 |

Chrome 155의 [독립 적합성 실험](../../../.analysis/canvas-ide-debugger-backend-2026-10-25/debugger-fit.json)에서 중단된 JS의 `Runtime.evaluate`는 순수 DOM 메타데이터 조회도 응답하지 않았고, 실행 입력의 ACK도 resume까지 지연될 수 있었다. 따라서 디버깅 중 state는 `Page.getFrameTree`·`Page.getNavigationHistory`로 읽으며 DOM 평가·요소 pick·탐색·element capture는 차단한다. 전체 viewport JPEG/PNG는 그대로 제공한다. 입력 처리 중 pause 이벤트가 오면 기존 CDP 요청 루프가 mutex를 반환하고, 이미 시작한 입력의 release는 큐에 넣어 step/resume을 막지 않는다. 중단 중 새 프로젝트 입력은 거부하고 UI를 편집 모드로 돌린다.

UI 상태 poll은 750ms이며 진행 중인 작업과 겹치지 않는다. 기존 native frame은 최대 2fps다. 기존 `BrowserPanel`의 단일 surface·입력 record를 그대로 사용한다. 디버거 접기/해제는 현재 연결을 해제한다. stop·다시 실행·watch·창 숨김·문서/기기 권한 회수는 해당 Node/native run과 private debugger를 정리한다. 이전 run·pause·object ID는 새 실행에서 재사용할 수 없다.

## 새 실행 근거

명시 실행 명령은 다음과 같다. 테스트는 별도 개인 프로필·임시 source·동결한 서버/CLI를 사용하며 운영자 문서를 바꾸지 않는다.

```sh
WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-debugger.e2e.ts canvas-ide-device.e2e.ts
WA_IDE_BACKEND_ARTIFACT_DIR=.analysis/canvas-ide-debugger-backend-NEW task test:server -- snapshot_browser_device_authority_fetch_isolation_capture_stop_and_revoke -- --ignored --nocapture
```

개발 Electron 44.9.2/renderer Chrome 152와 별도 실제 Chrome 155를 사용했다. [첫 실제 UI 원본](../../../.analysis/product-tests/runs/2026-10-24T15-46-47-746Z-82123-da673e13/canvas-ide-debugger/result.json)에서 CanvasView의 native 마우스 클릭으로 외부 JS 6행을 중단하고 input=7·base=8·total=32를 읽었다. 객체 속성을 펼쳐도 getter 호출은 0이었으며 다음 줄에서 total=34가 됐다. resume·중단점 제거·해제/재연결·canonical source 수정 후 UI와 backend의 이전 위치 거부·새 snapshot 재시작·중단 중 전체 PNG·native 승인 회수를 확인했다. 실행 cap·기기 ID·변수 참조가 공유 문서에 없었고 page error는 0개였다.

그 뒤 [수명 보강 UI 실행](../../../.analysis/product-tests/runs/2026-10-24T15-50-21-257Z-85256-441d1aa5/canvas-ide-debugger/result.json)은 **1개 통과, 37.6초**였다. compact pane에 변수와 범위를 배치하고 중단 상태의 명시 stop·실제 main-window hide·복원 후 재실행도 확인했다.

최종 [debugger JSON](../../../.analysis/product-tests/runs/2026-10-24T15-51-48-745Z-86669-e2243be1/canvas-ide-debugger/result.json)과 [기존 native 회귀 JSON](../../../.analysis/product-tests/runs/2026-10-24T15-51-48-745Z-86669-e2243be1/canvas-ide-device/result.json)은 위 두 E2E **2개 통과, 총 1.3분**의 근거다. 디버거 33.5초·기존 native 회귀 45.1초이며 시작/종료 소스 SHA와 실행별 동결 바이너리 SHA를 보존했다. 실행 profile 재연결 때 이전 Node/native 세션이 모두 정리되고 네트워크 실행 동의가 초기화되는 것까지 확인했다. 일반 Browser/Preview 입력·IME·캡처/당시 source ZIP·watch·창 수명과 승인 회수도 같은 소스에서 재검사했다. [개선 전후 실제 화면](../../screenshots/canvas-ide-debugger-2026-10-25/README.md)은 원본을 덮어쓰지 않고 따로 보존했다.

[새 backend 원본](../../../.analysis/canvas-ide-debugger-backend-2026-10-25/snapshot-backend-result.json)은 실제 Chrome 155·loopback 문서 권한 fixture에서 **1개 통과, 10.94초**였다. timer JS의 pause 뒤 state/JPEG frame RPC가 끝났고, 문서 role을 viewer로 바꾸자 debug 요청이 403이며 중단된 snapshot 세션이 종료됐다. 같은 기기의 일반 Browser는 유지됐고 IDE debugger 요청을 거부했다. 기존 HTTP 외부 자원 수신 0건·상대 모듈/CSV/SVG·접근 회수 종료도 같은 새 실행에서 확인했다.

snapshot 원문·메타데이터 위조/변경과 sourceURL·이전 run prefix·Proxy 비확장 단위 검사는 2개 통과했다. 서버 전체는 loopback/PTY 실행이 가능한 환경에서 94개 통과, 실제 Chrome 검사는 기본 1개 ignored이며 위 명시 명령으로 별도 통과했다. `task build:services`, `task lint:web`, scoped `task rust:lint:package -- -p wa-server --no-deps`를 별도로 실행했다. source 이후에 추가된 checkout 테스트의 실패는 해당 기능 소유자에게 전달했으며 디버거 통과 근거로 숨기지 않는다.

## 진단의 원문 연결 후속 checkpoint

위 native/디버거 실행의 Runtime SHA는 `0acf74351695d09d0ffd4328186beca9a979de4615433ad4a29a0e064196dcce`다. 이후 종합 작업에서 첫 compile 실패는 실행 중인 snapshot이 없고, 이전 정상 실행 뒤의 실패는 정상 snapshot을 가리켜 진단 위치가 열리지 않는 결함을 발견했다. Runtime에 검사한 candidate snapshot을 private 진단별로 결속하고, runtime 오류에는 실제 active snapshot을 결속했다. CSS·debugger 소스 이동도 같은 snapshot/file/body 계약을 따른다. `reveal`은 해당 snapshot의 project·file ID·원문과 새 view ID를 전달하며 현재 원문이 그 뒤 바뀐 경우 기존 stale 보호를 유지한다. 미확인 파일의 링크는 비활성화하고 전체 snapshot·연결 키·실행 권한은 공유 문서에 쓰지 않는다.

짧은 실행 보기에서 설정과 빈 frame이 진단 목록을 0 높이로 줄여 실제 클릭을 가로막는 것도 확인해, 진단 목록만 축소하지 않고 기존 140px 한도와 부모 스크롤을 유지했다. Runtime 후속 SHA는 `ee437261b802e9147951c1636eb6ac801e505c29f14253aef0fced7b7383c3fb`다. `task test:web:e2e -- canvas-ide-runtime.e2e.ts -g '구문 진단은 첫 실패'`의 [새 원본 JSON](../../../.analysis/product-tests/runs/2026-10-24T15-58-28-063Z-90573-48a7ba8e/ide-diagnostic-source-snapshot.json)은 **1개 통과, 2.8초**다. 첫 실패 원문의 3행 실제 클릭·정상 화면 보존 뒤 새 실패 원문의 4행 클릭·진단 후 원문 변경 stale 거부·미확인 파일 링크 비활성·공유 objects에 private sourceSnapshot 없음까지 확인했다. 이 source 후속을 이전 native checkpoint나 Linux 이미지의 완료 근거와 섞지 않는다.

같은 후속 소스의 `task test:web:e2e -- canvas-ide-runtime.e2e.ts`는 **5개 통과, 22.7초**였다. [실행 원본](../../../.analysis/product-tests/runs/2026-10-24T16-01-15-299Z-92265-b892afcd/ide-diagnostic-source-snapshot.json)과 같은 디렉터리의 CSV·Three.js·archive·CSS 근거를 보존했다. 사용자 CSV 원문 오류/복구·같은 파일의 게임/HUD·context 손실·ZIP 복원·일반 웹·JSON 표/검색·CSS 원문 검토·새 진단 위치를 확인했다. HUD entry 변경과 빈 프로젝트의 archive 복원은 실행 대상이 바뀌므로 테스트도 동의를 다시 명시적으로 선택한다. 이전 테스트의 자동 동의 유지 가정으로 제품 권한을 완화하지 않았다.

## 남은 제한

TS/TSX·inline HTML·source map·async stack 확장·예외 중단·조건부 중단점·watch expression·값 수정·Wasm은 제공하지 않는다. 나중에 같은 파일을 query가 다른 URL 등으로 새로 로드한 script 인스턴스에는 기존 중단점을 자동 재배치하지 않으며 연결 후 로드/SHA 확인을 마친 현재 인스턴스에 다시 추가해야 한다. 파일당 1,000,000바이트, snapshot text 16MiB/512파일, script 512개·중단점 64개·변수 참조 2,000개·속성 200개 제한을 둔다.

native 모드의 HTTP 자원 필터는 OS 전체 네트워크 격리가 아니다. 2fps·키 누르기 유지 미지원·native JS console 진단 미전송·직접 iframe 디버거 미지원과 [기기 브라우저의 원래 제한](browser-backend.md)을 유지한다. 별도 Linux 설치 checkpoint와 실제 다인 협업 전체, 장시간 메모리/성능·하드웨어 GPU/OS IME·IDE-PROOF를 이 개발 경로의 성공으로 완료 표시하지 않는다.
