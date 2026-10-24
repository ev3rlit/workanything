# 디스플레이 이동 시 좌우 패널 복원

2026-10-23 macOS ARM64의 새 Electron 패키지에서 검증했다. 사용자 프로필 대신 별도 빈 개인 프로필을 사용했으며 기존 앱·문서·PostgreSQL 컨테이너는 변경하지 않았다.

기존 `Editor`는 모든 resize에서 너비가 960px 이하이면 양쪽 패널 상태를 false로 덮어썼다. 다시 넓어져도 이전 선택을 복원하지 않았다. 실제 Chromium에서 1440→900→1440px 전환 후 패널이 계속 닫힌 실패를 재현했다. 최초 서버 미기동으로 연결이 실패한 실행은 재현 근거와 구분한다.

`useEditorPanels`는 데스크톱 선택과 좁은 화면의 임시 패널 상태를 따로 유지한다. CSS와 같은 960px media query의 변경을 구독하고, 일반 resize나 DPR 변경으로 사용자의 선택을 덮어쓰지 않는다. 모바일 닫기/Escape는 현재 레이아웃의 상태만 변경한다.

- 브라우저 회귀: `WA_TEST_URL=http://127.0.0.1:5183 task test:web:e2e -- panelResize.e2e.ts`. `task web -- --port 5183 --strictPort`로 개발 웹을 먼저 실행한다. 너비 왕복·직접 닫기 보존·좁은 화면 resize·DPR 2/1/1.5 변경 통과.
- `task build:web`와 `task lint:web`, 새 `task desktop:package` 통과. 패키지는 `apps/desktop/dist/2026-10-23T13-38-43-784Z-b3b131c2/desktop-build.json`이며 production 웹과 release Rust를 포함한다. 기존 Vite chunk 경고·Packager 신규 icon 형식 경고는 남는다.
- 위 manifest를 `WA_PANEL_BUILD`로 지정한 `task verify:panel-resize`에서 [실제 패키지 6단계](report.json)를 통과했다. 창의 display ID와 renderer DPR까지 확인해 2배→1배→2배 디스플레이 왕복을 검증했다. 별도 150%→100% 확대 복원, 900→1400px 복원, 직접 닫기·모바일 Escape도 통과했다.

| 이동 | 원본 화면 |
| --- | --- |
| 첫 디스플레이, DPR 2 | [display-0.png](display-0.png) |
| 두 번째 디스플레이, DPR 1 | [display-1.png](display-1.png) |
| 첫 디스플레이로 복귀, DPR 2 | [display-2.png](display-2.png) |

화면은 검증 도구가 실제 BrowserWindow를 각 디스플레이로 이동한 후 캡처했다. 운영자의 손 드래그·다른 OS에서 실행한 검증은 아니다. 새 패키지를 사용하려면 현재 앱을 정상 종료하고 `task desktop:run`으로 다시 실행한다.
