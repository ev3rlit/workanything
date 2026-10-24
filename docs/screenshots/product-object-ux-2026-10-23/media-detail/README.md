# 코드·미디어 상세 입력과 실제 Electron 화면

[실행·문제·재검증 기록](../../../design/object-media-ux-2026-10-23.md)과 [원본 manifest](manifest.json)를 함께 읽는다. 인증 상태·토큰·프로필·trace는 이 폴더에 복사하지 않았다.

- `before/`: 실제 첫 실패 실행의 종류별 원본과 실패 지점이다. 이후 실패는 `.analysis`에 그대로 보존한다.
- `after/`: 5종의 기본·참조/crop/시간/페이지 의견·손상·복구·두 사용자 자기 undo·viewer 화면이다. Chromium 1440×1000, DPR 1, 캔버스 100%에서 입력했다. 이미지 200%는 원본 보기 내부 배율이다.
- `native-code/`: 실제 Electron 기기 승인 전, 변경된 고정 소스 검토, 개인 실행 결과, 개인 문서에 명시 고정, 재열기·실행 차단 화면이다.
- `native-image/`: 실제 Electron에서 개인 PNG를 안전한 내부 원본 이미지 창으로 열고 200%로 확대한 화면이다. 원본 크기 480×240과 실제 입력·닫기·Escape·초점 복귀는 결과 JSON으로 함께 확인한다.

캡처를 읽는 목적은 제어·오류·복구 상태의 가독성 확인이며 저장·공동 편집의 근거는 별도 실제 입력/readback 기록이다. 실행마다 build가 다르므로 manifest의 source와 SHA를 확인한다.

`native-code-b4/`, `native-image-b4/`는 후속 통합 production b4db2a의 새 6/6·3/3 성공 원본이다. 이전 native 폴더는 삭제하거나 덮어쓰지 않았다.
