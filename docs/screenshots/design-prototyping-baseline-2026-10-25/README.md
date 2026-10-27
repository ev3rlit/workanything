# 디자인 프로토타이핑 구현 전 기준선

제품 소스 `e25bdd90755057169447327ab47118b8eb3ab331`의 실제 개인/팀 웹·Electron 캡처다. [기준선과 평가 기준](../../features/design-prototyping/baseline.md), [Electron 단계별 관찰](../../features/design-prototyping/electron-baseline.md)에 파일별 의미·잘못된 관찰 시도·미실행 범위를 연결했다.

- `web/`: 개인 홈·시안 추가·JSON 스타일/문구·생성 진입·연결·Play·compact·팀 화면. [소스 manifest](web/source-manifest.json).
- `electron/`: 실제 격리 Electron의 개인/팀 경로 19장과 실패 관찰 캡처. 정확한 색 변경 근거는 [18-valid-primary-style.png](electron/18-valid-primary-style.png), resize 안정 후 화면은 [19-narrow-stable.png](electron/19-narrow-stable.png).

웹 `01-personal-home.png`는 로딩 상태, Electron `06-style-json-applied.png`는 지원하지 않는 토큰 입력 시도, `10-narrow.png`는 resize 직후다. 성공 근거로 사용하지 않는다. 이 원본은 [개선 후 자료](../design-prototyping-2026-10-25/README.md)로 덮어쓰지 않는다.
