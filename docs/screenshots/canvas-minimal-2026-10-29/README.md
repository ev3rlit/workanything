# 캔버스 내부 간소화 화면

10월 29일 시작해 30일 마친 작업이다. [구현·반복 리뷰·검증 경계](../../features/panel-simplification/implementation-2026-10-30.md)와 [측정 manifest](manifest.json)을 함께 읽는다.

- [변경 전 빈 캔버스](01-before-empty.png): 개발 웹, 양쪽 패널·별도 배치 줄.
- [1차 패널 접기](02-pass-one-focus.png): 중간 상태. 아직 중복 단일 탭 줄이 보인다.
- [좁은 화면의 선택 도구](03-mobile-selection.png): 개발 웹, 실측 CSS 폭 325px.
- [최종 기본 빈 캔버스](04-production-empty.png): production 웹, 변경 전과 같은 1587×1079 CSS viewport.
- [선택 도구 초기 캡처](05-production-selection.png), [보기 메뉴 초기 캡처](06-production-view-menu.png): 인앱 캡처의 배율/여백을 관찰한 중간 원본.
- [최종 선택 도구](08-final-canvas.png): production 화면을 CDP로 직접 캡처. 1280×800 픽셀, CSS viewport 약 1067×667.
- [최종 보기 메뉴](09-final-view-menu.png): 분할·패널·문서 전환.
- [최종 문서 메뉴](10-final-document-menu.png): 내보내기·에이전트·CLI·테마·실행 검토.

캡처에 쓰인 메모는 격리된 리뷰용 브라우저 origin에서 직접 만들었다. 기존 사용자 문서·Electron 프로필은 변경하지 않았다. 작은 화면에서 보이는 빈 공간은 촬영 과정의 인앱 배율과 구분했으며 마지막 세 장은 실제 렌더 surface를 직접 저장했다.
