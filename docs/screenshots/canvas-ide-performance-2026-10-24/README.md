# Production 도킹·Three.js 성능 측정 화면

확인일: 2026-10-24. 현재 production 웹, 별도 전용 디스크 Chromium profile, 1440×1000, HeadlessChrome 156/소프트웨어 SwiftShader. [측정 정의·수치·범위](../../features/docking-layout/performance.md)를 함께 읽는다.

- [단일 영역](docking-1-pane.png), [2분할](docking-2-pane.png), [4분할](docking-4-pane.png): 같은 네 문서와 각 100개 포스트잇을 유지했다. 모든 문서의 100개를 먼저 렌더하고 보이는 각 문서에서 “모두 보기”를 사용했다. 실제 키 입력·정본·DOM·paint 기회는 스크린샷 앞의 측정 구간에서 별도로 수집했다.
- [실제 Three.js 한 실행](threejs-one-visible.png), [두 실행](threejs-two-visible.png): 생산 빌드에 포함된 같은 소스·CSV·CSS·lock을 실제 제품 런타임/Node host에서 실행했다. 각각의 게임 상태와 입력은 독립적이다.

원본 run: `.analysis/product-tests/runs/2026-10-24T14-07-18-271Z-38012-b00c9ccf/`. 2개 테스트가 57.9초에 통과했다. 두 `result.json`, 도킹 `samples.csv`, 실행의 상태별 `case-*.json`, 원래 profile을 보존한다. 스크린샷만으로 측정 수치를 재구성하거나 물리 표시 지연·하드웨어 GPU 성능을 주장하지 않는다.
