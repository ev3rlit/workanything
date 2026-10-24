# Rust 클라이언트 전환 기록

**2026-10-23 보존 상태:** 주 클라이언트 개발은 React/Electron으로 변경했다. 이 문서는 2026-10-22 이후 Rust 구현·검증의 기록으로 보존하며, 아래 전체 전환 목표를 현재 실행 지시로 적용하지 않는다. 기존 앱·crate·프로필·데이터·명령·근거는 유지한다. 현재 요구와 계속 적용하는 기기 실행·DB 범위는 [TODO](../../TODO.md)·[TODO_V2.MD](../../TODO_V2.MD)를 따른다. 미완료 항목을 완료로 바꾸지 않는다.

기준일: 2026-10-22. **구현·검증 진행 중이며 전체 전환 완료가 아니다.** 기존 앱과 과거 근거는 보존한다. [전체 요구](../../TODO_V2.MD), [기존 요구별 대응표](rust-feature-matrix.md)의 미완료 항목을 함께 추적한다.

## 실행과 저장 경계

`task rust:run -- --server http://127.0.0.1:4780 --profile /absolute/private/profile`로 새 egui 앱을 실행한다. 두 인스턴스는 서로 다른 프로필을 사용한다. 기존 `task dev`, `task desktop:run`은 React/Electron 실행 경로다. Rust 앱은 React 화면이나 Node gateway를 시작하지 않는다. 협업 서버가 먼저 실행되어 있어야 하며 원격 연결은 HTTPS를 사용한다.

앱의 **내 기기 연결**에서 작업 폴더 범위를 선택하고 실행 서비스를 켠다. 이 서비스는 현재 로그인한 참여자의 기기에 별도 Rust 프로세스로 실행된다. viewer도 자기 기기 자원을 사용하지만 문서 변경·결과 게시는 기존 역할을 따른다. DB 원격 연결에는 작업 폴더가 필요 없다. DB 탭에서 PostgreSQL/MySQL/SQLite와 TLS를 선택하고 연결·테이블·행·읽기 전용 SQL을 조회한다. 개인 결과는 검토 후 별도 공유 동작으로 게시한다.

비밀번호·DSN·로그인 token은 메모리만 사용한다. 기기 descriptor는 임시 private 파일이며 앱 종료·로그아웃·연결 해제 시 서비스와 함께 회수한다. 문서 사본·설정은 별도 프로필에 저장한다. 접속된 문서나 앱 재시작으로 명령을 자동 실행하지 않는다. 코드 실행은 현재 소스 revision과 digest를 검토한 후 시작한다.

## 패키지

| 패키지 | 책임 |
| --- | --- |
| `wa-core` | 기존 문서·공통 명령·검증. Yrs 0.24/UTF-16 계약 유지 |
| `wa-client` | Rust 인증·WebSocket·Yrs 부분 변경·개인 undo·presence·오프라인 private 저장 |
| `wa-canvas` | 계층·레이아웃·경로·컴포넌트의 파생 계산과 휴대 가능한 입출력 |
| `wa-render` | resvg 이미지·SVG·HTML·벡터 PDF, 선택 범위와 원문 metadata 분리 |
| `wa-material` | 별도 `wa-material-worker`의 Naga GLSL·wgpu Metal/Vulkan, 기한·수명 제한 |
| `wa-import` | HTML5/CSS·SVG·Figma 입력을 편집 가능한 노드로 변환 |
| `wa-webview` | 콘텐츠 전용 Wry 세션, 확장 bridge, 별도 IdP 인증 창 |
| `wa-db` | 실제 SQLx PostgreSQL/MySQL와 rusqlite 조회, SQL 검증·한도·취소 |
| `wa-device` | 기기 서비스 수명, 좁은 인증 요청과 셀프호스팅 relay |
| `wa-server` | 협업 저장 owner·ACL·기기 실행 모드. 실행 자원과 협업 저장 분리 |
| `wa-cli` | 같은 문서·기기 계약의 자동화 |
| `wa-desktop` (`apps/rust-desktop`) | egui UI·캔버스·본문·결과표·설정·기기 연결 |

## 라이브러리 선택

Rust 1.88과 함께 컴파일되는 `egui/eframe/egui_extras 0.33.3`, `egui_code_editor 0.2.21`, `egui_commonmark 0.22.0`, `egui_dock 0.18.0`, `egui-snarl 0.9.0`을 고정했다. Mermaid는 `mermaid-rs-renderer 0.3.1`로 SVG를 만든다. crate metadata와 배포 소스의 라이선스는 MIT 또는 MIT/Apache-2.0이며 전체 잠금 의존성은 `task rust:licenses`로 조회한다. 컴파일 성공은 각 라이브러리의 기능 동등성·실제 UI 검증을 의미하지 않는다.

`egui_term 0.1.0`은 egui 0.31과 자체 PTY에 결합되어 있다. egui 버전 중복과 PTY 이중 소유를 피하기 위해 승인된 대안 `alacritty_terminal 0.25.1`의 ANSI 상태 엔진을 사용하고 기기 서비스의 portable-pty만 프로세스를 소유한다. DB 프로토콜·SQL 파서는 직접 구현하지 않는다. 웹 콘텐츠는 콘텐츠 엔진과 앱 정책을 분리하며 BrowserHost/NativeHost와 wry 통합 완료 여부는 대응표에 별도 기록한다.

공식 출처: [egui](https://github.com/emilk/egui), [egui_term manifest](https://docs.rs/crate/egui_term/0.1.0/source/Cargo.toml), [code editor](https://docs.rs/egui_code_editor/0.2.21/egui_code_editor/), [Mermaid renderer](https://github.com/1jehuang/mermaid-rs-renderer).

이미지·텍스트 출력은 `resvg 0.45.1`, 벡터 PDF는 `svg2pdf 0.13.0`과 같은 버전 계열의 `pdf-writer 0.12.1`을 쓴다. OS 한글 폰트와 인증된 팀 폰트의 실제 바이트를 사용하며 외부 URL·로컬 이미지 파일을 renderer가 임의로 읽지 않는다. WOFF/WOFF2는 `wuff 0.2.9`로 크기 제한 뒤 해독하고 원본 첨부는 보존한다. CSS 파싱에 사용한 `cssparser 0.35.0`은 MPL-2.0이므로 해당 원본 소스와 고지를 별도로 보관·패키징한다.

줄 배치는 같은 fontdb를 쓰는 `cosmic-text 0.15.0`으로 처리하고, 압축 이미지 해독 전 한도 검사는 기존 usvg 의존성인 MIT `imagesize 0.13.0`을 재사용한다. 코드 편집기는 기존 라이브러리 lexer에 JavaScript/TypeScript의 어휘 규칙을 연결했으며 의미 분석·타입 검사라고 표시하지 않는다. [이미지·출력 경계와 검증](rust-images-exports.md)에 세부 근거를 기록한다.

발표 UI는 기존 `workanything.presentation.v1` 순서와 presence를 유지한다. 선택한 프레임은 실제 계층·clip을 유지해 출력하고, 선택 Bundle은 컴포넌트 원본·폰트 등 참조 의존성을 함께 보존한다. GPU·Script의 파생 화면과 영속 원문을 구분하며 정적 출력에 개인 실행 세션·자격증명을 추가하지 않는다.

## 현재 새 검증

- [새 전체 workspace 검사](evidence/2026-10-22-rust-workspace-check-initial.json): `task check`의 포맷·lint·단위 테스트·빌드·라이브러리·문서·레퍼런스 3개 검사가 모두 exit 0으로 끝났다. 실행 중 의견 UI·기존 확장 migration 수리와 검증 코드 9파일이 변경되어 전후 입력 hash가 다르다. 따라서 이 기록을 불변인 최종 소스 전체의 완료 근거로 쓰지 않고 변경 경로의 후속 검사와 마지막 전체 검사를 구분한다.

- `task rust:package`는 별도 소스 사본과 입력 hash를 고정하여 독립 release 앱·서버·CLI·Script/GPU worker를 묶는다. 빌드 입력의 불변성과 서명 후 바이너리 hash, 외부 동적 라이브러리 경로·라이선스 고지를 기록한다. macOS ad-hoc 서명이며 notarization은 아니다. `task verify:rust-package -- --manifest /absolute/path/manifest.json`의 CLI·서버·worker 검사와 실제 창 실행·종료·복구는 별도 범위다.

  [최신 패키지 실제 11경로](evidence/2026-10-22-rust-package.json)는 `apps/rust-desktop/dist/20261022T000244Z-d30a06bf/manifest.json`의 고정 소스 436개·서명 후 바이너리 5개·고지·MPL 원본, 별도 서버와 일반 계정 2개의 CLI 부분 편집·서버 재시작·로그아웃, sibling QuickJS와 실제 Metal 8×8 frame·EOF 종료를 확인했다. 실행 후 패키지 바이너리 hash가 그대로다. `wa-desktop --help`는 창이나 프로필을 만들지 않는 경로로만 실행했으며 macOS GUI 검증을 대신하지 않는다.

- [Rust 협업 클라이언트 원시 결과](evidence/2026-10-22-rust-client.json): 독립 Rust 세션과 실제 자체 서버의 동시 부분 변경, 개인 undo, 오프라인 재생성·복구, presence, 권한 회수, 서버 재시작, 기존 Yjs 상호 편집. egui GUI·OS IME의 통과 근거로 사용하지 않는다.
- `task verify:rust-device`: 별도 두 Rust 기기 프로세스의 실제 실행·격리·viewer·명시 공유·입력권·회수·로그아웃/탈퇴. 각 실행은 `.analysis/task-runs/rust-device-*.json`에 저장한다.
- `task verify:rust-db`: 고유 이름의 별도 Docker MySQL/PostgreSQL fixture. 초기 TLS 인증서 오류·종료 대기·metadata 형식 문제의 실패와 수정은 원시 실행별로 보존한다. 최종 실제 엔진 결과와 UI 결과는 구분한다.
- `task verify:rust-ui:prepare`: 별도 서버·두 계정·두 프로필·macOS 앱을 준비하고 binary hash를 고정한다. 이 명령 성공은 UI 검증 성공이 아니다. 실제 UI 입력·화면·서버 readback 검증을 이어서 수행한다.
- `task verify:rust-render`: 새 PNG/JPEG/WebP/SVG/HTML/Bundle/PDF와 2페이지 발표 PDF를 만들고 `pdfinfo`·`pdftoppm`으로 독립 파싱·화면 변환을 확인한다. 2026-10-22 실행의 원시 근거는 `.analysis/task-runs/rust-render-20261021T195908Z-92979e/`이며 두 페이지·한글 텍스트와 첫 페이지 PNG를 확인했다. 실제 데스크톱 내보내기 UI 검증은 별도다.
- `task verify:rust-material`·`verify:rust-material:linux`: 별도 GPU 프로세스의 실제 픽셀·효과 체인·문법 오류·복구·기한을 검사한다. GPU 종류와 소프트웨어 렌더링 여부를 실행별로 기록한다.
- [계정·고정 공유](rust-native-identity.md)의 단위·실제 API 검증과 native OIDC 실기 미통과를 구분한다. Mac 화면 잠금과 fixture 시간 초과는 제품 검증 성공으로 바꾸지 않는다.
- `task rust:soak:start`·`rust:soak:status`: 고정한 Rust 클라이언트·서버로 실제 1시간 연결 차단과 중간 프로필 재열기·서버 재시작·보관 이력 pruning을 검사한다. `.analysis/task-runs/rust-client-soak-20261021T201202Z-111e20/result.json`은 실제 3600.101초, 원격 편집 713회와 원문 복구·명시 사본 게시·개인 undo를 통과했다. 이 실행의 지연은 전송 계층 관측이며 egui 화면 표시 지연으로 보고하지 않는다.
- 코드 참조·확장·문서함의 새 경로는 [코드 참조](rust-code-reference.md), [확장](rust-extensions.md), [문서함](rust-dashboard.md)의 실행별 source hash와 근거를 따른다. API와 순수 UI 상태 테스트, 실제 창 조작을 분리한다.

루트는 Git 저장소가 아니었으며 임의 초기화하지 않았다. 따라서 commit·diff 기반 원본 식별을 주장하지 않고 검증 artifact와 source/binary hash를 기록한다. 기존 앱 패키지 서버 PID 75243과 개인 PostgreSQL PID 86782가 실행 중임을 다시 확인했다. 초기에 관찰한 디버그 서버 PID 28189는 후속 조회에서 없었으며 종료 원인은 확인하지 못했다. 임의 재시작·데이터 변경을 하지 않았고, 새 검증은 고유 폴더·포트·계정·컨테이너에서 실행한다.

## 참고한 실제 소스

FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/ui-egui/src/canvas.rs`에서 viewport·입력·IME preview의 분리를 확인했다. Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-engine/src/edit.rs`는 drag preview와 확정 command의 경계를 참고했다. OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-editor-core/src/command.rs`는 OS에 독립적인 mutation 계약을 비교했다. 소스 구조를 참고했으며 이 프로젝트들을 실행 검증하거나 해당 소스를 복사한 것은 아니다.
