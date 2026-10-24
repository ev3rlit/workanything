# Pen.app 정적 분석

분석일: 2026-10-20. 대상: 사용자가 제공한 `Pen.app` 1.2.18, bundle ID `dev.pencil.desktop`.

## 결론

Pen은 Electron 데스크톱 호스트, Skia/WebGL 캔버스, 캔버스에 배치하는 실제 브라우저 웹뷰, 구조화된 `.pen` 문서, MCP·에이전트 연결을 조합한다. WorkAnything에는 **프레임의 선택과 내부 조작 분리, 문서와 실행 상태 분리, 공통 문서 명령을 통한 자동화**가 유용한 참고점이다.

이 분석은 앱을 실행한 사용성 평가나 완전한 역공학이 아니다. 앱 번들·문서·선별 코드에 대한 정적 분석이다. 사람 간 실시간 협업, 서버 동작, 오프라인 병합은 검증하지 않았다.

## 대상과 조사 방법

| 항목 | 확인값 |
| --- | --- |
| 앱 | Pen / `dev.pencil.desktop` / 1.2.18 |
| package 진입점 | `out/main.js` |
| 앱 설명 | `Desktop app for pen.dev` |
| 파일 연결 | `.pen`, `Pencil Design File` |
| URL scheme | `pencil` |
| ASAR 크기 | 235,862,899 bytes |
| ASAR inventory | 20,784개 파일 항목 |
| 직접 추출한 텍스트 | 앱 `out/`, `@ha` 패키지, package metadata의 389개 파일 |
| REA | CLI·MCP 6.4.0, reverse-engineer-anything skill v37 |

대상 전체 ASAR의 SHA-256:

```text
6faaaf51626805f37818da3d6a3a8af89be004b8e915042f8725d3aa9a2eb439
```

`Info.plist`의 ElectronAsarIntegrity 값 `5c79df…ec177`은 **ASAR header JSON의 해시**와 일치했다. 전체 ASAR 파일 해시와 비교해 불일치라고 판단하면 안 된다.

REA CLI로 plist를 조사했고, MCP로 전체 ASAR 분석을 시도했다. 기본 무결성 검사는 unpacked Claude 실행 파일의 선언 해시와 실제 해시가 달라 중단됐다. `record-and-continue`로 전체 분석을 시작했지만 완료 결과를 받기 전에 범위를 축소했다. 이 전체 실행의 그래프나 커버리지는 결과로 주장하지 않는다. 이후 핵심 데스크톱·브라우저 IPC·저장·MCP 관련 14개 파일을 해시 검증 후 별도 디렉터리에 놓고 REA CLI로 분석했다.

14개 파일은 111,641 bytes이며 전체 앱을 대표하는 완전한 코드 그래프가 아니다. 렌더러의 큰 번들과 패키지 문서는 별도로 직접 읽었다. [분석 재현](reproduction.md), [대상 식별](evidence/artifact-identity.json), [REA 선별 범위](evidence/rea-scope.json), [무결성 오류 원문](evidence/rea-integrity-failure.json)을 함께 봐야 한다.

REA가 반환한 [요약 Evidence](evidence/rea-desktop-summary.json)의 parent ID는 `ev_870bf0ef466827d8d6853497627dd7077bb763aab36c0ec87edb147ff03d10f4`다. JavaScript 12개를 파싱했고 parse failure는 0개다. context bridge API 4개, IPC operation 5개, literal channel 3개, sender check 관찰 1개를 보고했다. application coverage는 `partial`, semantic coverage는 `unknown`이며 semantic unknown 3,506개가 남는다. 런타임 등록이나 권한 정책의 완전성을 입증하는 수치가 아니다.

## 확인된 구조

```mermaid
flowchart LR
    Agent["외부 agent / MCP client"] --> Bridge["번들 MCP 서버<br/>stdio"]
    Bridge --> Socket["로컬 socket transport"]
    Socket --> Manager["IPCDeviceManager"]
    Manager --> Host["Electron desktop host"]
    Host <-->|ipc-message| Renderer["문서 renderer"]
    Renderer --> Canvas["Skia / WebGL canvas"]
    Renderer --> Browser["Electron webview<br/>CSS transform / clip"]
    Host --> Storage[".pen 저장 / backup"]
    Browser --> LocalSession["로컬 persistent browser session"]
```

이 그림은 코드와 설정에서 복원한 정적 관계다. 실제 요청을 보내 통신 성공을 관찰한 그림은 아니다.

### 데스크톱과 문서 경계

`package.json`은 Electron main 진입점을 지정한다. `out/main.js`는 단일 인스턴스 잠금, `.pen` 파일 인자 처리, 에디터용 protocol 등록과 `PenApp.initialize`를 수행하는 코드를 담는다.

`out/app.js`는 `MCPTransport`, `IPCDeviceManager`, 에이전트 생성 함수를 연결한다. `IPCElectron`은 특정 `webContents.id`의 `ipc-message`만 받아 전달하며 renderer 종료·navigation 시 pending 요청을 거절한다.

근거: `package.json:5`, `out/main.js:69–97,99–173`, `out/app.js:89–91,202–204`, `out/ipc-electron.js:7–38`.

### 캔버스와 live browser의 합성

`desktop-resource-device.js`는 BrowserWindow에 `webviewTag: true`, `contextIsolation: true`, `nodeIntegration: false`를 설정한다. 렌더러는 `document.createElement("webview")`를 사용하고, absolute DOM 컨테이너에 캔버스 카메라와 노드의 world transform을 CSS matrix로 적용한다.

캔버스는 Skia의 `GetWebGLContext`, `MakeWebGLContext`, `MakeOnScreenGLSurface` 경로를 사용한다. live browser 영역에서는 `BlendMode.Clear`로 캔버스에 해당 모양의 빈 영역을 만들고 웹뷰를 보인다. 비활성 상태는 snapshot으로 그린다. Pixi 관련 문자열이 있다는 사실만으로 주 캔버스 엔진을 Pixi라고 부르지 않았다.

근거: `out/desktop-resource-device.js:143–154`; `out/editor/assets/index.js`의 UTF-8 byte offset 502918 (`createWebview`), 1640306 (`class u5e`), 3529419 (`createContext`), 2251584 (`canPunchHole`).

### 선택, 포커스, 성능

브라우저 노드 하나를 선택하면 `wake()`, 나머지는 `freeze()` 경로로 전환한다. 실제 입력은 `isInteracting && isLive`에서 허용한다. Escape는 브라우저 picker 취소 또는 프레임 조작 종료로 연결되고, Ctrl/Meta+wheel은 host로 전달된다.

비활성 웹뷰는 일정 기간 보존한 뒤 정리한다. 조사한 상수와 코드에서는 최근 5개 보존, 30초 주기 검사, 5분 idle 정리가 보인다. 이 숫자는 이 버전의 구현 관찰이지 우리 앱의 성능 목표나 실제 측정 결과가 아니다.

근거: `index.js` byte 1667054 (`handleSelectionChange`), 1667554 (`handleStartInteraction`), 1670901 (`applyActivePointerEvents`), 1640154 부근 idle 정책; `browser-node-ipc.js:457–480`; `browser-node-preload.js:4–25,38–49`.

### 문서 모델

번들 `pen-dev/pen-schema.md`의 Document 계약은 version `2.21`이다. frame/group, 도형과 path/text, note/prompt/context, icon/script/browser/ref를 자식으로 담는다. frame은 layout과 clip을 가진 컨테이너이고, `ref`는 재사용 객체를 참조한다.

browser payload에는 URL, device preset ID, zoom, scroll X/Y가 들어간다. script는 상대 JS URI와 입력을 가지며 `.pen` 노드 배열을 생성하는 계약이다. shader는 WebGL fragment shader와 mouse/time 입력을 문서화한다.

전용 Swagger·Mermaid·코드 편집기·Git worktree 타입은 **조사한 public schema 목록에서는 확인되지 않았다.** browser나 script로 구현 가능할 수 있다는 추론과 제품의 전용 지원은 구분한다.

근거: 번들 `pen-dev/pen-schema.md:160–220`, `scripts-and-shaders.md:5–11,45–64`.

### 저장과 복구

`FileStorage.write`는 `writeFileAtomic`으로 저장한다. 임시 파일 생성, 내용 쓰기와 sync, rename, 디렉터리 sync 경로가 있다. 기존 파일 mode와 symlink 대상 처리도 포함한다.

문서 URI를 해시한 backup 경로를 사용하며, 열 때 파일·backup의 수정 시각과 내용을 비교한다. 더 새로운 backup이면 복구 상태로 읽는 코드가 있다. 디스크 가득 참·권한·읽기 전용 등의 실패 결과를 구분한다.

이는 crash recovery를 고려한 설계 증거다. 실제 전원 차단·강제 종료 복구 테스트를 한 것은 아니다.

근거: `out/file-io.js:94–126`, `out/file-storage.js:18–46,73–95`, `out/load-document.js:42–95`.

### MCP와 스킬

번들 설정은 MCP 서버 실행 파일을 `stdio`로 등록한다. `@ha/mcp/dist/index.mjs`는 `~/.pencil/socket/pencil-${appName}.sock` 로컬 경로, `agent_connected`, `tool_request`, `tool_response` 처리를 담는다. 여러 CLI 도구와 연결되는 설정이 있다는 사실은 Pen 자체의 범용 CLI가 있다는 뜻은 아니다.

`DesktopMCPAdapter`에는 Claude Code, Codex, Gemini, OpenCode, Kiro 등의 통합 대상이 있다. 별도 `SkillsManager`는 skill 목록 조회·custom skill 등록·원격 bundle 갱신 경로를 담는다. 이번 조사에서 설정 변경이나 스킬 설치를 실행하지 않았다.

번들 문서상 `execute`는 Insert/Copy/Update/Replace/Move/Delete, Get/Export/TakeScreenshot 등의 API를 노출한다. 실패한 snippet의 변경을 rollback하고 수정 실행하는 계약이 적혀 있다. browser 도구는 DOM 요소 읽기, screenshot, CDP, canvas import를 설명한다. 해당 API의 실제 실행 성공과 sandbox 강도는 검증하지 않았다.

근거: `@ha/mcp/dist/index.mjs:30–44,240–318`, `out/desktop-mcp-adapter.js:25–51`, `out/skills-manager.js:50–85,95–125`; 번들 `pen-dev/execute.md:3–23,29–80`, `whiteboard.md:22–27`.

## 멀티플레이와 브라우저 공유에 대한 제한

번들 `pen-dev/SKILL.md:35`는 collaborative multiplayer 환경이라고 설명한다. 그러나 이번 코드 조사에서는 사람 간 문서 동기화 전송·CRDT·오프라인 병합 구현을 확인하지 못했다. **문서의 설명을 실제 검증된 다인 협업으로 올려 말할 수 없다.**

아래 상태를 혼동하지 않는 것이 중요하다.

| 확인한 코드 | 해석할 수 있는 범위 |
| --- | --- |
| 고정 `persist:pencil-browser-view` partition | 같은 로컬 Electron session 사용 |
| `commitSession`의 URL·scroll 업데이트 | 브라우저 상태 일부를 문서 변경/undo로 기록 |
| screenshot preview 저장 | 로컬 preview 자산 생성 |
| frame subscription → 현재 renderer IPC | 렌더 합성을 위한 이미지 공급 |
| agent presence ring/cursor | 에이전트의 페이지 조작 표시 |

이것들은 다른 사용자의 cookie, 인증, DOM, 입력, 탭 이력 공유를 입증하지 않는다. browser `deviceId`는 responsive device preset이며 호스트 장치 ID와도 다른 개념이다.

snapshot feed는 400ms 간격, 최대 폭 1024, JPEG quality 70으로 현재 renderer에 전달되고, live browser와 filtering shader가 겹칠 때 활성화되는 코드다. 이 흐름을 협업 화면 스트리밍이라고 부를 근거는 없다.

근거: `index.js` byte 499629 (partition), 1645213 (`commitSession`), 1654897 (`persist`), 1673467 (`handleSnapshotTick`), 1674039 (`handleSnapshotFrame`); `browser-node-ipc.js:284–318,358–374,403–453`; `browser-node-capture.js:688–699,769–773`.

제한 검색은 `browser-node-ipc.js`, `browser-node-capture.js`, `browser-node-preload.js`, `desktop-resource-device.js`, `editor/assets/index.js` 전체에서 수행했다. `Y.Doc`, `yjs`, `crdt`, `automerge`, `multiplayer`, `collaboration`, `WebSocket`, `RTCPeerConnection` 문맥을 확인했다. 발견된 일부 문자열은 encoded data, Sentry 타입 목록, Tiptap의 일반 오류 처리였다. 서버나 미조사 native/WASM 코드까지 부재를 증명한 결과는 아니다.

## 확인 수준과 남은 질문

| 질문 | 결과 | 다음에 필요한 증거 |
| --- | --- | --- |
| 앱 identity와 패키징 | 확인 | 제공된 버전에 한정 |
| 캔버스에 실제 브라우저를 넣는 방법 | 정적 코드 확인 | 입력·합성 런타임 검증 |
| 문서 모델·프레임 계약 | 코드·번들 문서 확인 | 저장 파일 round-trip |
| 파일 저장·복구 | 정적 코드 확인 | 중단·손상 복구 실험 |
| MCP transport·agent 통합 | 정적 코드 확인 | 연결·도구 호출 시나리오 |
| Pen의 독립 범용 CLI | 미확인 | 별도 배포·CLI 구현 조사 |
| 사람 간 실시간 공동 편집 | 번들 문서 주장만 확인 | 두 계정·두 장치 시나리오와 서버 증거 |
| 오프라인 병합·권한 | 미확인 | 동기화·권한 계약 및 실행 검증 |
| 원격 브라우저 세션 공유 | 미확인 | 호스트·viewer 사이 전송과 제어 증거 |
| native MCP/WASM 내부 | 미분석 | 필요한 기능에 한정한 후속 분석 |

문서 내부에도 버전 차이가 있다. Document는 `2.21`, script annotation 예시는 `@schema 2.11`이다. `Document.imports`가 있어도 component guide는 cross-file component reference를 지원하지 않는다고 설명한다. 별개 기능인지 문서 drift인지 확인하지 않은 상태에서 하나의 일관된 계약이라고 단정하지 않는다.

추가 근거(2026-10-20): 이후 읽은 [공식 CLI 문서](https://docs.pen.dev/for-developers/pen-cli)는 별도 headless `@pen.dev/cli`를 설명한다. 위 표의 “미확인”은 이 앱 번들의 정적 조사 범위에 한정하며, 공식 문서까지 CLI가 없다고 결론 내린 것이 아니다. [CLI 문서 요약](../reference/pen-dev/pages/features/pen-cli.md)에 현재 계약과 제한을 기록했다. 공식 [공유 문서](../reference/pen-dev/pages/workflows/sharing.md)의 설명은 스냅샷 게시·갱신이며 사람 간 실시간 공동 편집을 추가로 입증하지 않는다.

## WorkAnything 설계에 가져갈 것

1. 좌표·본문·소스 연결을 가진 공통 프레임 모델과 안정된 객체 ID.
2. 캔버스 조작과 내부 콘텐츠 조작의 명확한 전환.
3. live 실행 상태와 문서 상태, 정적 snapshot의 분리.
4. 원자적 저장·복구와 구조화된 실패 결과.
5. 데스크톱·CLI·MCP가 함께 사용하는 조회·변경 계약.

WorkAnything의 협업 프로토콜과 Rust 구조는 별도로 설계해야 한다. 특히 Electron `<webview>`의 CSS 변형과 GPU 합성이 Tauri의 OS WebView에서도 같다고 가정하지 않는다. [아키텍처](../design/architecture.md)의 첫 기술 검증에서 이 차이를 확인한다.

원본 코드 위치는 ASAR member 기준이다. [추출 스크립트](../../scripts/analysis/extract-pen-text.py)를 실행하면 같은 경로가 로컬 `.analysis/pen-extracted/` 아래에 생성된다. 모든 선별 파일의 해시·archive offset은 [extracted-files.json](evidence/extracted-files.json)에 기록한다. minified 파일은 line 대신 byte offset과 함수 anchor를 함께 사용했다.

`pen-dev` 문서 경로는 `Pen.app/Contents/Resources/app.asar.unpacked/out/skills/pen-dev/` 기준이다. [번들 문서 해시](evidence/packaged-skill-documents.json)를 별도로 보존했다.
