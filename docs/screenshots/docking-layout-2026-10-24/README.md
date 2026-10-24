# 개인 웹 도킹 화면 비교

확인일: 2026-10-24. 새 Chromium 프로필·테스트 전용 Vite origin·개인 IndexedDB, 1440×1000 화면, 캔버스 4개·포스트잇 2개. 팀 계정·협업 서버·AI 연결은 사용하지 않았다.

- [개선 전](before-group-fix.png): 초기 캔버스가 탐색 그룹에 열려 네 캔버스가 왼쪽에서 220px로 압축되고 중앙 빈 그룹이 남았다. `.analysis/product-tests/runs/2026-10-24T13-22-31-285Z-12185-249483ad/`의 실제 화면이다.
- [개선 후](four-canvases.png): 현재 캔버스와 후속 탭을 중앙 그룹에 열고 빈 그룹을 제거했다. 캔버스가 넓은 중앙의 네 영역을 사용한다. `.analysis/product-tests/runs/2026-10-24T13-29-19-597Z-16484-7ba9b1c5/`의 실제 화면이다.

[도킹 구현 기록](../../features/docking-layout/implementation.md)에서 명령·선택·확인 범위·남은 인수 조건을 확인한다. 두 화면의 시각적 개선은 실제 Electron·두 사용자 협업·전체 성능 평가의 완료 증거가 아니다.
