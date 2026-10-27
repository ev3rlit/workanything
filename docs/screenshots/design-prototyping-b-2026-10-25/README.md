# B 추가 검증 화면

[검사 범위와 판정](../../features/design-prototyping/b-validation.md)에 연결된 실제 웹·Electron 캡처다. [manifest](manifest.json)는 원본 경로와 복사본 SHA-256을 보존한다. 이전 [기준선](../design-prototyping-baseline-2026-10-25/README.md)·[첫 개선](../design-prototyping-2026-10-25/README.md)을 덮어쓰지 않는다.

| 원본 | 확인 범위 |
| --- | --- |
| [웹 1440·50%](web-1440-50.png), [웹 1024·50%](web-1024-50.png) | 고정 도구 행과 실제 선택 입력/핸들의 분리 |
| [웹 390·50%](web-390-50-inspector.png), [Electron 390·50%](electron-390-50-inspector.png) | 명시적 인스펙터 대체 경로 |
| [Electron 1440·50%](electron-1440-50.png) | 동일 소스의 실제 Electron 가림 검사 |
| [Electron 메뉴](electron-menu.png) | scrollbar와 분리한 클릭 영역. 240×240 보조 시안은 메뉴 검사이며 디자인 품질 예시가 아님 |
| [viewer](viewer-disabled.png), [기준 변경](stale-json.png), [명시 재시도](explicit-retry.png) | 실제 권한/오류/중단 복구 상태 |
| [JSON/일반 제어](json-reset.png), [두 사용자 owner](two-user-owner.png)·[peer](two-user-peer.png) | 동일 정본·초기화·후속 수정 보존 |
| [이미지/Grid 768](image-grid-768.png), [직접 작성한 PNG fixture](authored-image-fixture.png) | Image·Grid·반응형 검사, 외부 사진 사용 없음 |

[웹 행렬](web-matrix.json)과 [Electron 행렬](electron-matrix.json)은 offscreen·대체 경로·보이는 실제 hit 지점을 구분한다. 화면 밖 상태를 가림 없음으로 계산하지 않았으며 실제 OS IME·모바일 실기·사람 평가의 근거로 사용하지 않는다.
