# 데이터 오브젝트 상세 상태 원본

[실행·판단 기록](../../../design/object-data-ux-2026-10-23.md)과 [manifest](manifest.json)를 함께 읽는다. 인증 상태·토큰·프로필·서버 DB·trace는 복사하지 않았다.

루트의 20개 PNG는 첫 5/5 성공 실행의 초기/검색/비교/스크롤/오류/복구/협업/좁은 창 상태다. `obj-23-scrolled.png`에는 실제 세로 이동 뒤 열 이름이 사라졌던 상태를 보존했다. 이름의 `before`는 각 종류의 초기 fixture 상태이며 제품 변경 전 화면이라는 뜻으로 일반화하지 않는다.

`after-sticky/`는 열 헤더 고정 뒤의 새 5/5 실행이다. 표의 동일 양방향 wheel 뒤 고정 열 이름의 위치·hit·focus와 CSV/협업 회귀를 확인했다. JSON 깊은 경로, 요청·응답 schema, 결정 상태·검토 revision/투표·의견과 390px 보드를 개별 상태로 보관한다. 각 캡처의 실제 viewport·DPR·캔버스 배율은 manifest의 `viewsAfterSticky`를 따른다.
