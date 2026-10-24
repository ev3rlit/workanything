# 고정 공유·복원 검토 실제 화면

macOS headless Chromium과 자체 Rust 서버에서 2026-10-21 실행한 화면이다. 모의 앱 화면을 만들지 않고 실제 GUI·API·CLI와 합성 테스트 문서로 검사했다. 공유 주소 입력은 명시적으로 가렸으며 token이나 credential 원문을 PNG에 포함하지 않는다.

- [고정 캔버스 데스크톱](snapshot-viewer-desktop.png): 75% 배율에서 표·보드·의사결정·팀원 의견·공유한 요청 결과·실제 PDF 첫 페이지·첨부 이미지·WAV·MP4를 표시한다.
- [고정 캔버스 모바일](snapshot-viewer-mobile.png): 390×844에서 25% 배율로 같은 불변 내용을 탐색한다. 좁은 화면에서 읽기 제어가 줄바꿈되며 캔버스 배율은 사용자가 선택한다.
- [고정 공유 관리](snapshot-history-dialog.png): 실제 버전을 발행하고 링크를 발급한 상태다. 자홍색 영역은 테스트 도구의 주소 가림 처리이며 제품 UI 색이 아니다.
- [복원 요약 데스크톱](restore-summary-desktop.png)과 [모바일](restore-summary-mobile.png): 제목과 타인 의견의 현재값·복원 후 값을 보여준다. 원본 JSON diff는 접어 두며 확인 전에는 복원하지 않는다.

[공유·입출력·CLI token·복구 5개 실행 결과](../../design/evidence/2026-10-21-sharing-browser.json)와 [복원 요약·승인 한 경로의 후속 검사](../../design/evidence/2026-10-21-restore-summary-browser.json), [검증 범위와 제한](../../design/evidence/2026-10-21-sharing-ui.json)을 함께 확인한다. 원본(로컬 전용)은 `.analysis/product-tests/runs/2026-10-21T02-20-51-547Z-72005-500a29a1/results.json`·`.analysis/product-tests/runs/2026-10-21T02-33-07-923Z-80683-1ea89667/results.json`이며 공개 사본의 동일 hash는 [배포 링크 정합 manifest](../../design/evidence/2026-10-21-public-link-repair.json)에 기록했다. PNG를 변경 없이 복사했고 [화면 manifest](manifest.json)에 원본 경로·해상도·byte 수·SHA-256을 기록했다. 기존 Pen 원본 및 제품 캡처는 보존했다.
