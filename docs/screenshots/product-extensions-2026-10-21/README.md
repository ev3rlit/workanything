# WorkAnything 확장 실행 캡처

2026-10-21 macOS headless Chromium에서 별도 사용자 두 명과 실제 자체 서버·Rust CLI로 검증했다. 기존 Pen 원본 및 제품 기본 캡처를 덮어쓰지 않았으며 원본 PNG를 변형 없이 복사했다.

| 화면 | 확인한 상태 |
| --- | --- |
| [확장 소유자](extension-owner.png) | 실제 HTML/JS counter, 값 2. migration과 undo·제거·원본 복구·재설치 후 저장된 상태 |
| [보기 전용 참여자](extension-viewer.png) | 같은 값 2와 타 참여자 표시, 보기 전용 role에서 renderer 변경 버튼 비활성 및 SDK 변경 거부 |

화면 이미지는 해당 순간의 관찰이며 전체 동작 증명은 `apps/web/tests/extensions-lifecycle.e2e.ts`와 `extensions-sandbox.e2e.ts`의 실제 실행을 함께 본다. [실행 결과](../../design/evidence/2026-10-21-extensions-initial-browser.json)에서 두 검사의 통과를, [검증 요약](../../design/evidence/2026-10-21-extensions-initial-summary.json)에서 대상과 검증 항목을 확인한다. 원본(로컬 전용)은 `.analysis/product-tests/runs/2026-10-21T01-01-36-280Z-4145-bfa5085e/results.json`·`.analysis/product-tests/runs/2026-10-21T01-01-36-280Z-4145-bfa5085e/extension-summary.json`이다. 공개 사본의 원본 대응은 [배포 링크 정합 manifest](../../design/evidence/2026-10-21-public-link-repair.json)에 기록했다. 이 기록은 TODO 전체 완료를 뜻하지 않는다.
