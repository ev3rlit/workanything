# 실제 로컬 owner·재시작 검증 화면

2026-10-21의 macOS arm64 실제 패키지와 자체 loopback 서버를 실행했다. 합성 테스트 계정·문서이며 인증 token·개인 경로는 화면에 없다. [manifest](manifest.json)에 원본·hash를 기록했다.

- [CLI 전달과 다른 참여자](owner-native-and-cli.png): 같은 문서를 연 두 계정 중 native 앱의 실제 CLI 변경 수신 화면.
- [마지막 캔버스 복원](owner-last-canvas-restored.png): 정상 종료 뒤 실제 앱을 다시 실행해 닫힌 문서의 CLI 경합 결과를 자동으로 복구한 화면.
- [명시적 문서함 선택 복원](owner-explicit-dashboard-restored.png): 별도 정상 재시작 뒤 문서함 선택을 유지한 화면. 목록 색인 채움 여부는 이 캡처의 검증 대상이 아니다.

화면만으로 잠금·권한·파일 출력을 판단하지 않는다. [11개 실제 실행 결과](../../design/evidence/2026-10-21-owner-capabilities.json)는 두 CLI 경합, 권한 회수, owner 죽음, 실제 HTML/PNG 출력과 bounded 정리를 구분한다. 앞선 중단·실패 근거는 삭제하지 않았다.
