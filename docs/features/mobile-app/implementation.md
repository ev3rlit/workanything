# iPad 공통 코어 실험 기록

2026-11-16. 기준은 `51318523d5321dc79924097439f89afddbe2cee5` 이후 작업 트리에 있던 iPad 우선 README/TODO다. MA-01·01a·01b와 최소 MA-01c만 다룬다. 기존 설치·릴리즈·스킬 변경을 보존했고 Electron 전환, 릴레이, 원격 에이전트는 추가하지 않았다.

## 판단과 비교

**Tauri를 다음 실기 실험 후보로 유지한다. 제품 채택·출시 순서는 아직 확정하지 않는다.** 이번 실험은 메모 본문·위치, 이미지 조회, 미지원 오브젝트 보존을 대상으로 한다. 전체 CanvasView나 모든 오브젝트를 모바일에 이식한 결과가 아니다.

| 후보 | 기존 코드 재사용 경로 | 추가 비용·검증 경계 |
| --- | --- | --- |
| Tauri 2 + React | DOM/CSS·CodeMirror·Yjs와 Rust 라이브러리를 invoke로 연결 | 이번 구현 후보. WKWebView 입력·접근성·수명·메모리 실기 인수가 남음 |
| Capacitor + React | 같은 웹 편집기를 WebView에 탑재 가능 | Rust 저장을 Swift 플러그인/FFI로 연결하는 어댑터가 추가로 필요. 이번에 구현·실행하지 않음 |
| React Native | 순수 TS 문서 로직 일부 재사용 가능 | DOM/CSS와 CodeMirror를 native View/TextInput으로 그대로 실행할 수 없음. WebView를 섞거나 편집 UI를 다시 구현해야 함. 이번에 구현·실행하지 않음 |
| SwiftUI/UIKit | iPad 입력·파일·접근성 API에 직접 접근 | Rust FFI와 UI 재구현 비용. 기존 Electron React 경로와 별도 UI를 유지해야 함. 이번에 구현·실행하지 않음 |

위 비용 판단은 현재 코드의 import/호스트 경계와 [Tauri 개발 절차](https://v2.tauri.app/develop/), [CLI](https://v2.tauri.app/reference/cli/), [Capacitor iOS 플러그인](https://capacitorjs.com/docs/plugins/ios), [React Native native components](https://reactnative.dev/docs/intro-react-native-components)를 비교한 설계 판단이다. 프레임워크 문서의 지원 선언을 성능·접근성 실측으로 취급하지 않는다. 근거 없는 전체 재사용률 백분율은 산출하지 않았다.

## MA-01a: 실제 경계 조사

| 원자료 | 확인한 결합 | 이번 조치 |
| --- | --- | --- |
| `apps/web/src/document.ts` | Y.Doc/Y.Map/Y.Text·undo·IME 외에 IndexedDB, localStorage, 팀 WebSocket, 개인 bridge를 함께 포함 | 개인 bridge 경로를 재사용. 모바일 단일 owner에서는 CLI 변경 감시용 1.5초 polling을 끔. 팀 경로는 유지 |
| `apps/web/src/personalStore.ts` | 브라우저 IndexedDB 저장과 `workanythingPersonal.call` 전역 bridge 선택 | bridge 타입·설치·조회만 `packages/personal-bridge`로 추출. 기존 이름/호출·projectSession 유지 |
| `apps/web/src/content.tsx` | 텍스트 에디터를 import하면 전체 오브젝트 renderer/IDE 전용 빌드 경계까지 연결 | 같은 `CollaborativeText`를 별도 파일로 이동, 기존 export 유지. 공용 URL 검사도 분리. 편집 구현 복제 없음 |
| `apps/web/src/CanvasView.tsx` | 모든 도구·실행 호스트·발표·디자인·파일 연결과 결합 | 통째로 추출하지 않음. 실험은 작은 배치/터치 이동 셸이며 공통 텍스트 편집기와 DocumentSession을 사용 |
| `crates/wa-server/src/project_files.rs` | `.wa` 형식/무결성/lease와 recent·private DB·HTTP 헤더가 같은 모듈 | 형식·검사·파일 identity/lease만 `wa-project-store`로 추출. registry·헤더·private attach는 서버에 유지 |
| `crates/wa-server/src/personal_owner.rs` | SQLite 기록과 HTTP 권한·이미지 정규화·플러그인·에이전트가 결합 | 스키마와 문서 read/write를 공통화. 기존 권한·명령 receipt·이미지/플러그인 정책·트랜잭션은 서버에 유지 |
| `crates/wa-core` | serde/JSON·Yrs·UUID·URL·SHA·Markdown 모델/검증 | 그대로 의존. Yjs v1 update ↔ Yrs 0.24.0 문서 계약 사용 |
| `wa-client` | blocking HTTP/WebSocket와 계정/협업 수명 | 로컬 실험에 넣지 않음. 모바일 커넥션 완료 근거 없음 |
| `wa-server`, `wa-device`, `wa-db` | 서버 HTTP·PTY/프로세스·기기 실행·외부 DB 드라이버 | 모바일 독립 저장에 불필요하므로 링크하지 않음. 모바일 빌드 가능 여부를 보장하지 않음 |
| `wa-canvas`, `wa-render`, `wa-import`, `wa-material`, `wa-webview` | QuickJS·폰트·이미지·GPU·네이티브 창/프로세스 등 별도 의존 | 이번 모바일 target에 넣지 않음. 전체 crate의 모바일 적합성 검증은 아님 |

공통 TS 패키지와 Rust 저장 라이브러리는 앱을 역참조하지 않는다. 아직 공통 편집기 전체를 `packages/editor`로 옮기지 않았으며 모바일 실험이 웹의 `DocumentSession`/`CollaborativeText`를 직접 import한다. 이 의존을 정식 패키지로 분리하는 일은 실기 후보 판단 이후 필요한 범위에서 진행한다.

### 레퍼런스 비교

원본은 읽기 전용으로 확인했고 코드를 복사하거나 실행하지 않았다.

- FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`, `crates/engine/src/lib.rs`: UI/CLI가 같은 Session 명령을 사용한다. 적용점은 호스트마다 문서 규칙을 복제하지 않는 것. egui 렌더러를 React에 이식하는 근거는 아니다.
- Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`, `crates/desigma-engine/src/edit.rs`: 드래그 중 원본을 기억하고 undo 단위를 확정한다. 실험은 기존 Yjs undo를 유지하고 이동 시작/종료에서 capture를 끊는다.
- OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`, `crates/op-editor-core/src/state.rs`: 정본 문서와 선택·뷰포트·초안을 구분한다. 모바일의 화면 배율과 파일 권한을 공유 문서로 넣지 않는다. 이 소스 확인은 해당 제품의 모바일 실행 증거가 아니다.

## 구현 범위

- `crates/wa-project-store`: 기존 SQLite v1 schema/application ID, 무결성 검사, 문서 read/write, 동일 파일 lease를 공유. 모바일용 `Project`는 create-new 원칙·트랜잭션·synchronous FULL·첨부 SHA-256을 사용한다. 파일 생성은 같은 디렉터리 임시 파일을 no-clobber로 확정한다.
- `apps/mobile/src-tauri`: 별도 실험 앱. 앱 전용 `experiment.wa`만 연다. HTTP 서버·PC 프로세스·릴레이 없이 Rust 저장 어댑터를 호출한다. SQLite 작업은 blocking worker와 단일 owner mutex에서 수행한다.
- 허용 동작은 workspace 조회·문서 read/save·첨부 읽기다. 기존 sticky/text의 본문·위치만 수정한다. 다른 객체·데이터·종류 변경, 임의 경로 열기, plugin/command/기기 실행은 거절한다. 미지원 payload는 지우거나 변환하지 않는다.
- 무로그인 고정 프로젝트/캔버스 fixture만 제공한다. 프로젝트 생성 UI·다중 캔버스 탐색·OS Files 가져오기/내보내기는 미구현이다. 테스트 도구의 정지 후 파일 복사는 OS 파일 앱 인수가 아니다.
- React 텍스트 입력·Yjs undo·저장 순서를 기존 구현으로 재사용한다. 터치 이동·스크롤·버튼 확대/축소는 실험 셸이다. 핀치·Pencil·포인터/키보드 제품 UX 완성으로 표시하지 않는다.
- 정상 저장 문구는 표시하지 않는다. 저장 오류 시 현재 편집을 유지한다. 마지막 네이티브 commit 이전의 debounce/IME 조합 중 입력을 강제 종료까지 복구한다고 보장하지 않는다.

## 의존성·재현

Tauri JS API/CLI 2.12.4(MIT OR Apache-2.0), Rust tauri 2.11.1·tauri-build 2.6.3을 별도 모바일 lock으로 고정했다. 실험 Rust manifest의 MSRV는 1.88이며 기존 앱의 Rust/npm runtime을 바꾸지 않는다. `rusqlite 0.32.1`의 bundled SQLite, fs2 0.4.3, Yrs 0.24.0, tempfile은 기존 workspace에 있던 라이브러리를 재사용한다. Tauri를 루트 Rust workspace에 넣지 않아 Linux CI가 모바일 호스트를 필수 빌드하지 않도록 했다. lock의 전체 의존성 목록과 실제 컴파일 target을 구분한다.

```sh
task mobile:setup
task mobile:icons
task mobile:build
task mobile:ios -- init --ci
task mobile:rust
task test:mobile
task build:services
task build:web
task test:mobile:ui
task mobile:ios -- build --debug --target aarch64-sim --no-sign --ci
```

`mobile:setup`은 의존성과 iOS Rust target을 내려받는다. 이번 실행에서 Tauri `ios init/dev`가 XcodeGen 2.46.0·libimobiledevice 1.4.0_2·ios-deploy 1.12.2와 해당 Homebrew 의존성을 설치/갱신했다. Xcode SDK와 설치된 Simulator runtime도 별도로 맞아야 한다. 서명된 실기 설치나 배포는 위 명령의 결과가 아니다. 아이콘은 기존 Electron SVG에서 생성했다.

## 실행 근거

환경: macOS 26.2(25C56), Apple Silicon, Rust 1.88.0, Node 22.16.0, Xcode 26.5(17F42). 처음에는 iOS 18.5 runtime만 있어 Tauri가 SDK/runtime 불일치를 거절했다. 공식 `xcodebuild -downloadPlatform iOS -buildVersion 26.5 -architectureVariant arm64`로 26.5(23F73) runtime을 설치한 뒤 실행했다. 테스트마다 `.analysis/mobile-app/<run>/`와 새 Electron 프로필을 사용했고 실제 사용자 프로젝트를 열지 않았다.

| 실행 | 결과와 해석 |
| --- | --- |
| `task test:mobile` | 공통 저장 2개 + 같은 모바일 native adapter 1개 통과. 한글·emoji·첨부·opaque 데이터, 중복 owner 거절, 실패 rollback, 손상/미래 버전 원본 보존, 미지원 동작 거절 |
| `task test:server` | 113 통과, 별도 Chromium 연동 1개 ignored. 전체 협업/외부 서버 인수는 아님 |
| `task test:local-projects` | Rust 8개 + Electron 정책 2개 통과. native 저장과 데스크톱 owner가 같은 `.wa`를 열고 문서/첨부를 교환하는 검사 추가 |
| `task lint:web`, `task test:web` | 타입 검사 및 70 파일/510 테스트 통과 |
| `task rust:lint:package -- -p wa-project-store -p wa-server` | warnings를 오류로 처리하는 clippy 통과 |
| `task build:services`, `task build:web` | 현재 서버/CLI·production React 빌드 통과 |
| `task mobile:build` | 공통 React 텍스트 편집기/Yjs 포함 production 빌드 통과. 약 1.19MB 초기 JS, gzip 약 394KB, sourcemap/언어 worker 등을 포함한 dist 약 30MiB. 성능 측정이 아니며 IDE/Markdown 의존을 더 늦게 가져올 여지가 있음 |
| `task mobile:rust` | `aarch64-apple-ios-sim` Rust/Tauri/SQLite 호스트 컴파일 통과. 앱 실행과 구분 |
| `task mobile:ios -- build --debug --target aarch64-sim --no-sign --ci` | bundled frontend를 포함한 Simulator `.app` 빌드 통과. 서명된 실기 앱/IPA/스토어 배포는 아님 |
| `task test:mobile:ui` | Chromium touch emulation → 실제 native Rust adapter 저장 → 네트워크 차단 편집 → owner SIGKILL → 재열기 → 새 Electron 프로필 수정 → native adapter 재열기 통과. 테스트 bridge가 IPC 대신 stdio를 사용하므로 Tauri/WKWebView 인수와 구분 |
| Simulator XCTest | iPad Pro 11-inch M4 / iOS 26.5에서 1개 테스트, 55.189초, 실패 0. 실제 Tauri 앱의 text input·터치 드래그·회전·terminate/launch 후 텍스트 재등장 확인. 테스트 시간은 성능 지표가 아님 |
| Simulator 파일 → Electron | `.analysis/mobile-app/simulator-1794766263510/simulator.wa`를 복사하여 위 E2E 수행. `.analysis/mobile-app/1794766561387/result.json` 통과. Simulator 정본 → Electron 실제 편집 → 같은 native adapter의 한글/첨부/opaque 데이터 보존을 확인 |
| Electron 수정본 → Simulator | 정지된 실험 앱 sandbox에 테스트 도구로 사본을 넣고 같은 XCTest 재실행: 1개/18.883초/실패 0. `.analysis/mobile-app/simulator-1794766701357/result.json`. 최종 SIGKILL 후 사본을 공통 저장 라이브러리로 읽어 `Electron에서 수정한 한글`+`simulator-input`, PNG 해시, opaque payload 일치를 확인(`content-check.json`). OS Files 가져오기/내보내기 UI 인수는 아님 |
| `task test:local-projects:ui` | 기존 Electron 파일 인수 통과: 생성/편집/3캔버스·첨부·사본 격리·실제 CLI·새 프로필 이동·기존 개인 원본 보존. 원본 `.analysis/local-project-files/1794765673670/result.json` |
| `task docs:check` | UTF-8·로컬 링크·펜스·JSON 검사 통과. 선택 로컬 산출물·외부 링크/앵커는 검사 범위가 아님 |

작은 fixture는 프로젝트 1개·캔버스 1개·오브젝트 3개(sticky, image, 미설치 plugin)이며 `.wa`는 57,344 bytes였다. 32×32 PNG는 762 bytes, SHA-256 `d0e07ecaea2511832f716cf8530c907b30625fde2c82d8e0200f812481218076`. 앱 테스트는 로컬 bundled asset 또는 로컬 preview만 사용했고 외부 PC/릴레이는 실행하지 않았다. 브라우저 검사의 네트워크 차단과 실제 iPad 비행기 모드는 다르다.

화면 근거는 [실험 캡처](../../screenshots/mobile-app-2026-11-16/README.md), 소스 SHA-256·왕복 결과·미실행 범위는 [기계 판독 근거](evidence/2026-11-16.json)에 보존한다. 최종 SIGKILL 뒤에도 같은 Simulator 앱을 별도 preview 서버 없이 재실행하고 데스크톱 한글 수정본이 표시됨을 캡처했다. 실제 기기 비행기 모드 인수와는 다르다. `task check` 전체·실제 두 사용자 협업·Android/Windows·실제 iPad를 이번 결과로 통과 표시하지 않는다. 커밋·push·배포는 수행하지 않았다.

### 실험에서 드러난 제약

1. SQLite 파일 자체의 `flock`은 macOS SQLite 잠금과 충돌했다. 기존 서버의 파일 identity 기반 별도 lease 구현을 공통화한 뒤 양쪽 owner 상호 배제/재열기 검사를 통과했다.
2. 에디터의 `content.tsx` import는 미사용 renderer·가상 build 모듈까지 연결됐다. `CollaborativeText`와 URL 함수만 분리했으며 CodeMirror의 IDE 언어 worker build plugin은 기존 것을 재사용했다. 전체 UI가 플랫폼 독립 패키지로 정리됐다는 뜻은 아니다.
3. 데스크톱은 imageSize가 없는 이미지에 크기 메타데이터를 채우고 비율을 보정한다. fixture에 동일한 크기 정보를 명시해 실제 본문 변경·첨부 bytes·opaque 보존을 비교했다.
4. iOS XCTest는 통과했지만 후처리의 `simctl terminate`가 대기했고, 같은 Simulator의 get-container/install도 지연됐다. 정확히 확인한 실험 앱 PID를 SIGKILL하여 파일을 보존하고 실험용 Simulator만 재시작했다. XCTest 통과와 후처리 실패를 구분하며 이 현상을 실기 앱 수명 통과로 해석하지 않는다. 재현 도구는 해당 Simulator의 정확한 bundle ID/PID만 강제 종료하도록 제한했다.

양방향 재현은 위 명령에 `WA_MOBILE_SOURCE=/absolute/simulator.wa task test:mobile:ui`, 그 결과 파일을 `WA_MOBILE_IMPORT=/absolute/mobile.wa task test:mobile:simulator`로 전달한다. 실험 전용 sandbox만 대상으로 하며 교체 전 파일은 해당 run의 `before-import.wa`에 보존한다. 도구의 직접 파일 전달은 제품 기능으로 노출되지 않는다.

## 남은 인수와 사용자 준비

- 실제 iPad가 연결되지 않았고 개발 서명 인증서도 없다. iPad 연결·개발자 모드·신뢰, Xcode의 Apple 개발 팀/서명을 준비한 뒤 실기 실행이 필요하다. 서명 키나 Apple 계정 비밀번호를 저장소에 넣지 않는다.
- 실제 화면 키보드의 한글 조합/후보·삭제·포커스 이동, 외장 키보드·트랙패드·VoiceOver, Split View/Stage Manager·회전 중 입력을 확인해야 한다. Unicode 삽입과 합성 composition 이벤트는 OS 한글 IME 인수가 아니다.
- 실제 기기 비행기 모드·OS 강제 종료·재실행, 저장 실패/디스크 부족·큰 첨부, 보안 범위 파일 접근과 OS Files 왕복, 업데이트 이행이 남았다.
- 오브젝트/문서 규모별 frame time·입력 지연·메모리·배터리는 측정하지 않았다. 작은 fixture의 성공으로 편집 성능이나 전체 앱 적합성을 확정하지 않는다.
- iPhone 편집 범위·Android·출시 순서는 후속 결정이다. 모바일 커넥션 구현/인수는 이번 범위에 포함하지 않는다.
