# 실제 개발 앱·CLI·WebSocket

[원본 화면](dev-gui-cli-same-document.png)은 실제 `task dev`가 새 loopback API/Vite 포트와 임시 데이터 디렉터리에서 제공한 앱이다. UI 로그인·프로젝트/캔버스 생성·한국어/이모지 본문 편집을 CLI로 읽은 뒤, CLI의 명시적 revision 변경이 Vite WebSocket을 거쳐 Inspector X=184에 반영된 상태다. 비밀번호·인증 token은 화면에 없다. [manifest](manifest.json)에 원본 위치·hash를 보관한다.

[실제4개 경로](../../design/evidence/2026-10-21-dev-smoke.json)는 direct API·Vite proxy·private owner instance 동일성, 실제 sync/ACK와 command revision, SIGINT 후 자기 자식6개·두 포트 해제 및 기존 Vite2개의 생존을 확인했다. 원시 기록의 4780 instance 미확인은 서버 부재를 뜻하지 않는다. 후속 읽기 전용 진단에서 기존 구버전 서버의 `/api/health`는200, 없는 `/api/owner`는404이며 Python/Rust PID28188/28189가8시간 이상 실행 중임을 확인했다. 원시 null 값은 보존하고 후속 진단을 같은 근거에 구분했다. 기존 `var/`를 선택하거나 원본 서버를 종료하지 않았다.

재현은 의존성·`task build:rust` 준비 후 `task verify:dev`다. 개발 포트 설정과 종료의 검증이며 production 빌드·Linux installer·여러 참여자의 협업 검증을 대신하지 않는다. 최초 selector 실패와 수정된 후속 실행은 같은 근거에 구분해 보존했다.
