# 디자인 프로토타이핑 B 단계 화면

2026-10-25 실제 제품 E2E에서 캡처했다. [구현·실행 범위](../../features/design-prototyping/implementation.md)와 [기준선](../../features/design-prototyping/baseline.md)을 함께 읽는다. 사람 사용성 승인·실제 모델 출력은 아니다.

| 화면 | 관찰 범위 |
| --- | --- |
| [수동 시작](design-prototyping-manual-initial-1440.png) | UI 화면 추가, 하단 선택 toolbar 제거 |
| [문구·주요색 수정](design-prototyping-manual-edited-1440.png) | JSON 없는 일반 제어와 실제 renderer 결과 |
| [다시 열기](design-prototyping-manual-reopened-1440.png) | 개인 저장 후 문구·색 보존 |
| [1024px](design-prototyping-style-1024.png), [390px](design-prototyping-style-390.png) | 화면 일반 제어, compact 도킹·헤더 검색 |
| [다중 선택](design-prototyping-multiple-disabled-command.png) | 단일 화면 명령 차단과 이유 |
| [compact 초안](design-prototyping-dp07-compact-inspector.png), [캔버스 복귀](design-prototyping-dp07-compact-canvas.png) | 같은 개인 초안 보존, 닫기/재열기 |
| [Play 390px](design-prototyping-play-390.png) | viewport 폭과 편집기 zoom 분리 |
| [Electron 수정](electron/02-edited-and-saved.png), [compact](electron/04-compact-style-header-command.png), [재실행](electron/06-reopened-original-and-style.png) | 실제 Electron 일반 제어·owner 저장·재열기 |

[웹 manifest](manifest.json), [Electron manifest](electron/manifest.json)에 원본 경로·복사본 hash를 기록했다. [웹 소스 식별](design-prototyping-browser-source-32703.json), [제어 경계 측정](design-prototyping-control-bounds.json), [Electron 결과](electron/result.json)는 실행과 자료의 범위를 고정한다. 캡처가 없는 상태·50/200% 전체 행렬·OS IME·실기·독립 사용자 평가는 미실행이다.
