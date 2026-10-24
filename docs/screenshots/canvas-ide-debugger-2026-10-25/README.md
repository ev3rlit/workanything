# 실제 Electron CanvasView의 JavaScript 디버거

확인일: 2026-10-25. 별도 개인 프로필·Vite 개발 모듈·동결한 서버/CLI·원래 기기 승인을 사용한 실제 Electron 44.9.2와 별도 Chrome 155의 화면이다. source snapshot의 원문 SHA와 실제 Chrome script source SHA가 일치한 외부 JS만 연결했다. production 자체 설치의 원본 화면과 구분한다.

| 화면 | 관찰·검사 |
| --- | --- |
| [초기 표시](paused-before.png) | 실제 JS 6행의 중단점과 local input=7·base=8·total=32를 읽었다. 기본 입력 요소와 범위 목록이 세로 공간을 많이 사용했다. |
| [compact pane](paused-after.png) | 디버거의 독립 스크롤·최대 높이, 행/열 입력 크기와 변수의 2열 표시를 조정했다. 실제 중단·지역 변수·중첩 객체/접근자·다음 줄·resume 동작을 재검사했다. |
| [원문 변경 후 재시작·중단 캡처](restarted-paused-capture.png) | 이전 소스의 위치를 적용하지 않고 새 snapshot에서 다시 중단했다. JS가 멈춘 동안 full viewport PNG를 읽었다. |

원본은 각각 `.analysis/product-tests/runs/2026-10-24T15-46-47-746Z-82123-da673e13/`와 `.analysis/product-tests/runs/2026-10-24T15-51-48-745Z-86669-e2243be1/`에 보존한다. 후자는 [debugger JSON](../../../.analysis/product-tests/runs/2026-10-24T15-51-48-745Z-86669-e2243be1/canvas-ide-debugger/result.json)과 [기존 native 회귀 JSON](../../../.analysis/product-tests/runs/2026-10-24T15-51-48-745Z-86669-e2243be1/canvas-ide-device/result.json)에 시작/종료 소스 SHA·실행별 동결 바이너리 SHA·버전·오류와 확인 범위를 남겼다.

최종 명령 `WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-debugger.e2e.ts canvas-ide-device.e2e.ts`는 **2개 통과**했다. 디버거 33.5초·기존 native 회귀 45.1초이며 page error는 모두 0개다. 새 검사는 실제 CanvasView 입력으로 중단→지역 변수/범위→다음 줄→resume→중단점 제거·연결 해제/재연결→원문 stale 거부→새 snapshot 재시작→중단 상태의 stop·실제 창 hide·실행 profile 재연결/동의 초기화·기기 승인 회수를 확인했다. 기존 Browser/Preview의 mouse/text/Escape·IME·PNG/당시 ZIP·watch·창 수명도 같은 최종 소스에서 다시 통과했다.

별도 실제 backend fixture는 [문서 viewer 전환 중인 paused 실행 정리](../../../.analysis/canvas-ide-debugger-backend-2026-10-25/snapshot-backend-result.json)를 검사했다. UI의 개인 기기 승인 회수와 문서 role 변경은 서로 다른 근거다. 이 화면 확인을 전체 사용자 UX 평가·장시간 성능·TS/source map 디버거·전체 IDE 완료로 표시하지 않는다. 구체적 API와 제한은 [디버거 구현 기록](../../features/canvas-ide/debugger.md)을 따른다.
