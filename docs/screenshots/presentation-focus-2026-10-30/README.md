# 발표·PDF 분리 — 2026-10-30

[구현과 검증 경계](../../features/panel-simplification/presentation-focus-2026-10-30.md), [실행 manifest](manifest.json).

- [사용자 원본](00-user-before.png): 사용자가 제공한 기존 팝업. 실제 촬영 viewport는 알 수 없다.
- [빈 구성](01-empty-configuration.png): ‘보기 → 발표 구성’으로 명시적으로 열었을 때의 짧은 상태와 추가 동작.
- [직접 발표](02-direct-presentation.png): 헤더 아이콘으로 바로 시작. 한 화면이므로 이전/다음 버튼이 없다. 본문의 Markdown 원문 출력은 별도로 기록한 기존 한계다.
- [별도 발표 구성](06-final-configuration.png): 발표 대상만 조정하며 PDF·ZIP 설명이 없다.
- [PDF 내보내기](07-final-pdf-export.png): 문서 메뉴의 내보내기에서 PDF·발표 화면 대상을 선택한다.
- [모바일 구성](05-mobile-configuration.png): CSS 390×844의 화면 안에 배치한다.

새 화면은 production 웹을 별도 `127.0.0.1:62093`, `.analysis/presentation-focus-preview-2026-10-30`에서 실행하고 개인 테스트 문서로 캡처했다. 원본 이미지를 편집하지 않았다. 사용자 원본과 같은 viewport의 정량 전후 비교가 아니며 CSS viewport와 PNG 픽셀 크기는 manifest에서 구분한다.

첫 리뷰의 [구성 이중 구분선](03-configuration.png)과 [PDF 체크박스의 세로 배치](04-pdf-export.png)도 중간 관찰로 보존한다. 최종 상태는 06·07 이미지다.
