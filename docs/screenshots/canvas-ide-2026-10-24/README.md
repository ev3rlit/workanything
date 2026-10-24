# 캔버스 IDE 새 실행 화면

2026-10-24 macOS ARM64, Chromium 156.0.8078.4, 1440×1000, 격리된 개인 IndexedDB에서 실제 IDE 컴포넌트·문서 세션·정적 snapshot 호스트로 확인했다. 전체 제품/전문 IDE 완료가 아니다.

- [같은 CSV의 표·코드·이전 정상 화면과 구문 오류](ide-csv-runtime-diagnostic.png)
- [Three.js 게임·동일 CSV·사용자 CSS/JS 반영과 canvas 캡처](ide-threejs-csv-hud.png)
- [같은 프로젝트의 독립 HUD entry, iframe 390px](ide-threejs-independent-hud-390.png)
- [동일 코어·프로필의 일반 웹 CSV·합계](ide-general-web-csv.png)
- [JSON 파일 표·원문 오류·오래된 검색 결과와 stable ID 복구](ide-json-file-recovery.png): 후속 실행 `2026-10-24T13-36-00-012Z-20535-7f569960`에서 추가 확인.
- [실행 당시 ZIP에서 새 개인 저장소로 복원·Three.js 재실행](ide-restored-run-source.png), [새 ID·lock·바이너리·원본 API 0회 근거](ide-run-archive-result.json): 후속 실행 `2026-10-24T13-51-05-788Z-30221-c5231aeb`.
- [정적 런타임 결과와 소스 해시·환경](ide-runtime-result.json)
- [게임/일반 웹 결과와 소스 해시·환경](ide-examples-result.json)

원본 실행은 `.analysis/product-tests/runs/2026-10-24T13-33-34-163Z-19157-93bd9c09/`다. Vite 개발 모듈을 사용한 실제 컴포넌트 통합 테스트이며 production Electron·두 사용자 도킹·성능 측정을 대신하지 않는다. iframe의 앱 DOM/storage/cookie 접근 차단은 확인했으나, 자체 외부 탐색을 포함한 완전한 네트워크 차단은 제공하지 않는다. 실행 전 외부 요청 권한을 명시적으로 선택했다.

근거와 미완료 항목은 [IDE 검증 기록](../../features/canvas-ide/validation.md)을 따른다. 원본은 덮어쓰지 않았다.
