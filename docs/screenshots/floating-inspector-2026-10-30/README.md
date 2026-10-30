# 플로팅 도구·속성 패널 — 2026-10-30

[구현·리뷰·검증 기록](../../features/panel-simplification/floating-inspector-2026-10-30.md)과 [manifest](manifest.json)을 함께 읽는다. 이전 [속성 패널 리뷰](../inspector-review-2026-10-30/README.md)의 화면을 변경 전 근거로 보존한다.

- [데스크톱 속성 패널](01-desktop-inspector.png): 왼쪽 플로팅 도구, 우하단 작은 줌, 헤더 발표 아이콘, 기본 서식과 접힌 상세 항목.
- [최종 데스크톱 1280×800](07-final-desktop.png): 여백·도구·서식의 마지막 생산 웹 확인.
- [헤더 발표 설정](02-header-presentation.png): native popover와 발표할 항목이 없는 상태.
- [최종 모바일 캔버스](05-mobile-canvas-final.png): 도구·선택 막대·줌의 배치.
- [최종 모바일 속성 패널](06-mobile-inspector-final.png): 속성 탭과 캔버스 편집 복귀.

`03`·`04`는 인앱 캡처 배율 전환 중 얻은 원본이다. 최종 모바일 근거는 CSS viewport를 지정해 다시 캡처한 `05`·`06`이다. 픽셀 크기와 CSS viewport는 별개로 manifest에 기록한다.

메모는 전용 리뷰 origin에서 직접 만들었다. 데스크톱·모바일 캡처는 실제 웹이고 Electron 실행 화면이 아니다. 타입·단위·production 브라우저 회귀의 범위는 위 구현 기록을 따른다.
