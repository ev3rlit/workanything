# 실제 Electron — 개인 도킹과 IDE 파일 재열기

확인일: 2026-10-24. 실제 Electron **44.9.2**, Chromium **152.0.7977.167**, 내장 Node **24.22.0**의 새 전용 프로필을 사용했다. 현재 React production 빌드를 별도 loopback preview로 제공하고 실제 데스크톱 개인 저장 owner와 debug 서버/CLI를 연결했다. 기존 사용자 앱·프로필과 패키지는 사용하지 않았다.

- [네 개인 캔버스](four-canvases.png): UI로 캔버스 네 개를 만들고 이름을 바꾼 뒤 4분할했다.
- [파일과 CSV를 편집하고 저장](files-edited-before-restart.png): 한 영역을 최대화해 일반 웹 예제 파일을 설치했다. `src/catalog.js`에 한글 주석을 입력하고 CSV의 첫 상품 가격을 `24000`으로 바꾸어 같은 파일의 코드 보기에 반영했다. 새 `docs/electron-note.txt`를 만들어 한글 본문을 입력했다.
- [종료·재시작 뒤 네 영역 복원](four-canvases-after-restart.png): 같은 전용 프로필로 앱을 다시 실행했다. 개인 owner가 반환한 파일 ID와 내용 16개가 종료 전과 같았고, 최대화에서 돌아온 4분할을 확인했다.

실행: `WA_ELECTRON_E2E=1 WA_TASK_ARGS=apps/web/tests/canvas-ide-electron.e2e.ts task test:web:e2e`. **1개 테스트 통과(6.3초)**. 실제 근거는 `.analysis/product-tests/runs/2026-10-24T13-36-40-795Z-21087-da45aeba/canvas-ide-electron/`에 있다. `result.json`은 production build marker·desktop source·실행한 server/CLI의 SHA-256, Electron 버전, 개인 owner의 종료 전후 snapshot을 기록한다. `page-errors.json`은 빈 배열이었다.

앱 창은 이 테스트 프로세스에만 적용한 hook으로 전면에 표시하지 않았고, Playwright가 실제 Electron renderer에서 입력·스크린샷을 수행했다. 키 입력과 한글 텍스트 삽입이며 실제 OS IME 조합을 검증한 것은 아니다. 코드 실행 host·Three.js/WebGL·게임 입력·실제 팀 협업·권한 회수·셀프호스팅·성능 검사는 이 실행에 포함하지 않았다. 이전 실패 근거는 원래 `.analysis` run에 보존했다.
