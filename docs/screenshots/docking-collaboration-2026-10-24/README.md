# 실제 두 사용자 — 팀 도킹·권한·복구

확인일: 2026-10-24. 테스트 전용 Vite 웹 origin과 별도 loopback Rust 서버, 격리 서버 데이터, 서로 독립적인 새 Chromium context 두 개를 사용했다. 1440×1000 화면, 프로젝트 2개·캔버스 3개·포스트잇 3개다. 지연/대역폭 제한은 없으며 오프라인은 Chromium context의 네트워크 차단으로 재현했다.

- [소유자의 서로 다른 프로젝트 보기](owner-multiple-projects.png): 두 캔버스 분할을 유지하며 다른 프로젝트로 전환했다. 기존 A의 WebSocket 세션이 한 번만 생성되었고, 새로고침 후 현재 프로젝트 목록 밖의 C 탭을 ACL 확인·동기화 뒤 복원했다.
- [참여자 권한 회수](peer-revoked.png): viewer 전환에서 편집 제어·CodeMirror 입력을 막고, 권한 회수 뒤 본문을 숨겼다. 개인 배치와 원래 서버/계정의 IndexedDB는 남았으며 실제 Yjs update를 별도로 읽어 회수 직전 원문을 보존했는지 확인했다.
- [명시적으로 다시 연결](peer-reconnected.png): 서버를 중지한 동안 소유자가 편집한 내용을 서버 재시작 후 복구했다. 참여자는 권한을 다시 받은 뒤 사용자가 다시 연결하여 최신 내용에 접근했다. 참여자의 배치는 소유자의 분할과 독립적으로 유지되었다.

실행: `WA_TASK_ARGS='apps/web/tests/docking-collaboration.e2e.ts apps/web/tests/docking.e2e.ts' task test:web:e2e`. **팀 도킹 1개·기존 개인 도킹 2개, 총 3개 테스트 통과(26.8초)**. 새 근거는 `.analysis/product-tests/runs/2026-10-24T13-48-34-549Z-28719-9b22d970/`에 있다. `docking-collaboration/result.json`은 소스/서버 SHA-256·브라우저/Node·저장소/네트워크 조건·배치·활성 탭의 presence와 확인 항목을 기록한다. `page-errors.json`은 빈 배열이다.

두 사용자의 Y.Text 동시 삽입·수렴·사용자별 undo, 오프라인/재접속, 숨긴 탭의 selection/cursor 정리도 실제 입력과 서버 원문으로 검사했다. 서버를 의도적으로 중지할 때 발생하는 Vite WS proxy 종료 로그는 재접속 검사에 포함된다. 새로 열린 앱의 완전 오프라인 권한 판정, 실제 OS IME, 팀 Electron, 단일/2/4분할 성능 비교와 별도 자체 설치는 이 실행으로 완료 처리하지 않는다.
