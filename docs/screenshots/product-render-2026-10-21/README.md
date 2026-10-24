# 대규모 canvas와 native/web 디자인 — 실제 제품 캡처

[실행·수치·범위](../../design/evidence/2026-10-21-render-performance.json), [원본 위치·SHA-256](manifest.json)을 함께 본다. 자체 서버와 고정 생산 웹, 별도 두 계정, 실제 macOS 패키지다. 원본은 수정하거나 덮어쓰지 않았다.

- [5,000개 문서 소유자](large-canvas-owner.png), [실제 다른 참여자](large-canvas-member.png): VM/GPU 화면 밖 중단·복원 후 상대 위치 변경이 반영된 상태다. Inspector를 닫은 비활성 상태와 명시 편집 패널의 별도 실행은 구분한다.
- [편집 상태 보존](retained-editing-state.png): 같은 CodeMirror DOM/선택/스크롤과 한글 CDP composition 중 원격 Y.Text 입력을 검사한 뒤의 화면이다. API URL/헤더는 시험용 개인 초안이며 실행·공유하지 않았다.
- [웹의 대표14모델](design-matrix-web.png), [macOS 앱의 같은 모델](design-matrix-native.png): 동일 viewport/DPR2·카메라, pan 측정 이전 원본이다. 실제 x/y/크기·authored style 및 요소 PNG 비교와 연결된다. 이후 pan은 RAF마다 입력하여 서로 다른 callback rate에서 끝 위치가 달라지므로 이전 raw pan후 사진과 혼동하지 않는다.
- [웹 테마 PNG](theme-web.png), [native 테마 PNG](theme-native.png): authored CSS·sRGB2D source는 RGB55/163/138, native capture는53/163/138이다. native의 iCCP/P3 경계와 관측오차를 보존하며 동일 byte라고 주장하지 않는다.

Pixel/geometry 검증과 SDK 프로세스 종료를 구분한다. 앞선 direct/SDK 종료12초 지연을 실패로 보존했고 최종 정상 exit0/close315ms도 확인했다. 간헐지연의 원인을 해결했다고 확대하지 않는다. 사진만으로 다인 동시 편집·작업 중단·성능을 추정하지 않으며 실제 assertion과 metrics를 사용한다.


후속 낮은 배율 시험은 [CM 선택/편집 중15%](lowzoom-editing-15percent.png), [개인 요청 초안의15%](lowzoom-local-request-15percent.png)를 실제 wheel로 만들고100%로 복귀했다. 같은 CM DOM/원문·선택·포커스, 보이던 코드 줄과 개인 초안을 검사했다. CM 가상gap 제거로 scrollTop1210→1186·선택 viewportY7.2px 보정이 있었으며 이를 그대로 보존한다. 숫자 동일성 대신 이전 줄 전부 유지·선택 viewport내·실제1줄높이 안의 문맥 보존을 검증했다. 원래 rawscroll 기대 실패도 [집계 원문](../../design/evidence/2026-10-21-render-performance.json)에 연결했고 제품코드나LOD정책을 변경하지 않았다.
