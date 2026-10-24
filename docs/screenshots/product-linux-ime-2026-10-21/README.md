# 실제 Linux OS 한글 입력기 제품 화면

[실행 결과](../../design/evidence/2026-10-21-linux-ime.json)와 [정책·원본 실패·범위](../../design/linux-input-verification.md)의 실제 3본문·재접속/권한 회수 시험이다. Linux X11/Xvfb의 visible Chromium과 IBus Hangul을 사용했고 OS 키는 xdotool/XTest로 생성했다. 물리 키보드·사람 타이핑이나 macOS/Windows 검증으로 확대하지 않는다.

각 화면은 조합과 원격 적용이 끝난 실제 제품 상태다. composition 순간과 이벤트/커서 시간 순서는 JSON으로 확인하며 정지 이미지 한 장만으로 판정하지 않았다. 원본 PNG를 수정하지 않고 복사했고 [manifest](manifest.json)에 원본 경로·byte·SHA-256을 기록했다.

| 화면 | 확인한 상태 |
| --- | --- |
| [Markdown Alice](markdown-alice.png) · [Bob](markdown-bob.png) | 이모지·한글 commit·원격 prefix 수렴과 선택 |
| [Code Alice](code-alice.png) · [Bob](code-bob.png) | 같은 조합 시작 index의 원격 입력과 한글 선택 보존 |
| [Mermaid Alice](mermaid-alice.png) · [Bob](mermaid-bob.png) | 선택 대체·후속 커서 위치·원격 변경 보존. 시험 문자열은 렌더 가능한 Mermaid 문법을 주장하지 않는다. |
| [재접속·권한 회수](reconnect-viewer.png) | 실제 조합 중 새 sync 수신 뒤 viewer 회수, 최종 읽기 전용과 `원격-BASEㅎ` |
