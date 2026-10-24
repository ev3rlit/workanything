# 실제 Electron 캔버스의 IDE 입력·기기 화면·캡처 보존

확인일: 2026-10-25. 별도 개인 프로필의 실제 Electron 44.9.2, Vite 개발 모듈, 동결한 Rust 서버·CLI, 기존 개인 owner와 기기 승인·실제 Chromium을 사용했다. production 웹·Linux 자체 설치·두 사용자 결과와 구분한다.

| 화면 | 관찰·검사 |
| --- | --- |
| [개선 전](capture-actions-before.png) | 캡처를 먼저 표시한 뒤 맨 아래에 둔 보존 버튼이 캔버스의 고정 선택 도구에 가려졌다. 실제 마우스 click이 가로막힌 실행의 원본이다. |
| [개선 후](capture-actions-after.png) | snapshot 식별과 소스 ZIP·결과 보존 동작을 고정 캡처 위로 옮겼다. 같은 실제 캔버스에서 마우스 click으로 이미지와 당시 원본 ZIP을 저장했다. |

두 원본은 `.analysis/product-tests/runs/2026-10-24T14-33-37-689Z-48612-40b328e9/`와 `.analysis/product-tests/runs/2026-10-24T15-04-58-715Z-60272-28d55692/`에 보존했다. 개선 전 실행은 클릭 검사에서 실패했고 최종 소스 hash report까지 도달하지 못했다. 개선 후는 [최종 JSON](../../../.analysis/product-tests/runs/2026-10-24T15-04-58-715Z-60272-28d55692/canvas-ide-device/result.json)에 시작/종료 소스 SHA-256·동결 바이너리 SHA-256·버전·실행 범위를 기록했다.

최종 명령 `WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-device.e2e.ts`는 **1개 통과**했다. 실제 CanvasView의 편집 cover 드래그, 명시적 입력 진입, iframe/기기 입력·조합 중 Escape·일반 Escape 초점 복귀, 기기 승인 해제/승인, 실제 원격 마우스·텍스트, full viewport PNG와 같은 snapshot의 ZIP·바이너리 1개, 파일 watch·구문 오류 후 이전 정상 화면, 준비 취소, 실제 main-window hide/minimize·restore, settings 창과의 범위 구분, 일반 browser/preview 회귀와 실행 승인 회수를 검사했다. page error 0개이며 앱 종료에 강제 종료를 사용하지 않았다.

기기 화면은 현재 최대 2fps이고 키 누르기 유지·JS 런타임 진단 전송은 제공하지 않는다. HTTP snapshot 자원 필터를 OS 전체 네트워크 격리로 표시하지 않는다. 구체적인 권한·수명·남은 경계는 [기기 브라우저 기록](../../features/canvas-ide/browser-backend.md)을 따른다.
