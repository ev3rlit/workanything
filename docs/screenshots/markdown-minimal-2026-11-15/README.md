# Markdown 미니멀 편집

2026-11-15 React 웹 후속 변경이다. [현재 동작](../../design/markdown-inline.md)과 구현 테스트 `apps/web/tests/markdown-minimal.e2e.ts`, `apps/web/tests/markdownSlash.test.ts`를 함께 확인한다. 사용자 개인 문서 대신 Playwright의 격리 브라우저 프로필을 사용한다.

상시 서식 줄을 제거하고 `/` 메뉴와 선택할 때만 나타나는 서식 도구로 바꾸었다. 기존 Y.Text·개인 저장과 undo를 사용하며 새 문서 형식이나 자동 변환을 추가하지 않았다.

- [사용자 제공 변경 전 화면](before-user.png): 실제 앱 관찰과 구분하는 요청 원본.
- [본문만 표시](idle-document.png), [오브젝트 본문](idle-object.png), [선택 서식](selection-tools.png), [슬래시 검색](slash-menu.png), [390px·35% 캔버스 메뉴](narrow-slash-menu.png).
- [실행 결과](web-results.json), [소스/원본 SHA-256·실행 환경](manifest.json).

`task build:web`의 TypeScript 검사와 프로덕션 빌드도 통과했다. [빌드 로그](web-build.log)에는 기존 mixed import·큰 chunk·sourcemap 및 의존성 주석 경고가 남아 있다. `task docs:check`의 UTF-8·로컬 링크·코드 펜스·JSON 검사와 `git diff --check`도 통과했다.

저장소의 빌드·설치 로그 사본은 행 끝 공백·탭만 제거했다. 원본은 `.analysis`에 그대로 보존하며 각 manifest의 `logExport`에 원본과 사본의 SHA-256을 기록한다.

웹 단위 67파일 490개와 Playwright 3개 시나리오가 통과했다. 브라우저에서는 한글/영문 검색·방향키/Enter/포인터 선택·강조/undo·단일 삽입 undo·Escape 메뉴 우선 닫기·원문 전환·개인 저장 후 재열기·URL/코드 보호·390px 메뉴 경계를 확인했다. 단위 테스트는 읽기 전용·조합 중 변경 거부·CRLF와 삽입 커서 위치도 검사한다. 스크린샷은 Vite 개발 서버의 Chromium 실행이다. 프로덕션 빌드와 실제 프로덕션 브라우저 실행은 구분한다.

Impeccable detector는 기존 CanvasView 원격 커서 색 `#a13bc3` 한 건만 advisory로 보고했다. 이번 변경의 색상 추가가 아니므로 수정하지 않았다. 초기 브라우저 실패는 최신 프로젝트 홈과 반응형 사이드바에 맞지 않는 테스트 진입 절차를 수정했다. 웹 단위 반복 중 기존 참조 링크 테스트가 한 차례 실패했으며, 해당 구현을 바꾸지 않은 최종 실행은 전체 통과했다.

위 웹 실행 단계에서는 Electron 실기·연결 Markdown의 실제 파일 저장·새 두 사용자 협업·OS 한글 IME를 실행하지 않았다. 기존 2026-10-24 결과를 이번 변경의 통과 근거로 재사용하지 않는다.

## 설치된 Electron 후속 인수

같은 날 사용자 요청으로 `task desktop:install`을 실행해 `/Applications/WorkAnything.app`에 설치했다. Rust release 서버/CLI·production 웹·Electron 44.9.2 macOS ARM64 패키징과 설치 후 ad-hoc 코드 서명 검사가 통과했다. [설치 로그](native-install.log)·[정확한 빌드/설치 식별](native-manifest.json)을 보존한다. 설치된 웹 manifest SHA-256과 이번 패키징 manifest의 값을 대조했다. 설치 전에 같은 경로의 앱은 없었고, 기존에 열려 있던 과거 dist 앱은 정상 종료한 뒤 새 설치 앱을 일반 프로필로 열었다.

[Electron 실행 결과](native-results.json)·[Playwright 결과](native-playwright.json)의 1개 시나리오는 다음 6단계를 통과했다. 실제 설치 실행파일을 실행하고 `app.isPackaged`·실행파일 경로·격리 프로필을 검사했다. 사용자 데이터는 테스트 대상으로 쓰지 않았다. 파일 선택 대화상자의 저장 경로만 fixture로 지정하고, 실제 `.wa` SQLite 파일 생성·Rust owner 저장·다시 읽기는 제품 경로를 사용했다.

1. 상시 도구 없음·슬래시 검색·키보드 제목 추가·정본 원문 확인.
2. 선택할 때만 서식 도구·실제 포인터 굵게 적용·한 번 undo.
3. 포인터 체크 목록 삽입·한 번 undo로 트리거 복원·redo.
4. Escape 메뉴 우선 닫기·Raw 왕복 시 원문 보존·편집 종료 시 도구 숨김.
5. 저장 확인·Electron 프로세스 정상 종료·같은 프로필로 새 프로세스 실행·프로젝트 재열기·원문 완전 일치.
6. 실제 BrowserWindow를 최소 너비 900px로 변경·메뉴 경계·포인터 코드 블록 삽입과 커서 위치.

화면: [슬래시 메뉴](native-slash-menu.png), [선택 서식](native-selection-tools.png), [도구 없는 본문](native-idle-document.png), [재실행 후 복원](native-reopened-document.png), [900px 창](native-narrow-menu.png). renderer 오류는 0건이다. 초기 runner의 웹 개인 홈 가정, 390px native 창 가정, 재열기 뒤 편집 진입 누락은 테스트 절차에서 수정했다. 앱의 최소 너비 900px나 제품 코드는 이 인수를 위해 바꾸지 않았다. 이전 실패 원본 위치도 manifest에 보존한다.

연결 Markdown 원본 파일 저장·새 두 사용자 협업·OS 한글 IME·Windows/Linux 실행은 이 Electron 인수에 포함하지 않는다.
