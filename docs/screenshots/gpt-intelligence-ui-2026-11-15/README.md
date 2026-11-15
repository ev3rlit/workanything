# GPT Intelligence UI 실제 생성물

2026-11-15 외부 Codex 에이전트가 내부 스킬을 읽고 생성한 단일 HTML을 실제 CLI로 적용했다. 기존 HTML fixture의 캡처를 재사용하지 않았다. [명세와 인수 기록](../../features/gpt-intelligence-ui.md), [소스·실행 해시와 체크](../../features/evidence/gpt-intelligence-ui-2026-11-15/acceptance.json)를 함께 읽는다.

- [생산 웹 요금 비교](web-pricing.png): 300건 입력. 라이트 36,000원, 스탠다드 27,000원, 프로 26,000원과 최저 요금 표시. 두 사용자 접속 상태이며 입력값은 사용자별 실행 메모리에만 있다.
- [Electron 작업 탐색](electron-tasks.png): 실제 `.wa` owner에 CLI로 생성한 결과. 360×300 오브젝트로 크기를 바꾸고 내부 스크롤 후 Escape로 캔버스로 복귀한 상태다. 헤더가 화면 위로 사라진 것은 스크롤 위치이며 가로 넘침은 없다.
- [Linux 서버 복원 후](linux-restored.png): 소스 빌드한 Linux ARM64 서버를 외부 통신 차단 상태로 실행하고 백업을 새 볼륨에 복원했다. 새 브라우저에서 1,000건 입력 → 프로 40,000원을 확인했다. 서버 환경이 Linux이며 브라우저 GUI는 macOS Chromium이다.

캡처를 직접 열어 텍스트·컨트롤·계산 값과 배치를 확인했다. 한국어 검색, 상태 필터, 완료 토글, IME 조합·확정, 저장/재열기와 협업은 별도 실행 assertion으로 확인했다. 이미지만으로 입력·저장 성공을 판정하지 않는다. macOS source Electron과 생산 웹 Chromium 범위이며 설치 DMG·Windows/Linux GUI·OS 한글 후보창 조작은 미실행이다.
