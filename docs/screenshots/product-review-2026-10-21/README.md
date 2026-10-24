# 검토·이력 복원 브라우저 캡처

[JSON 변경별 의견](json-change-review.png)과 [Git의 추가 행 의견](git-line-review.png)은 후속 실제 실행의 변경 없는 PNG다. [별도 원본·SHA manifest](changes-manifest.json), [JSON 두 계정·개인 undo·상대 변경·권한 검증](../../design/evidence/2026-10-21-json-change-review.json), [실제 Git fixture 조회·고정 commit·행·viewer API 검증](../../design/evidence/2026-10-21-git-review.json)을 연결한다. 이전 이력 복원 이미지와 manifest는 보존했다.

2026-10-21 macOS headless Chromium의 실제 두 계정·자체 Rust 서버 실행 화면이다. [원본 실행 결과의 공개 사본](../../design/evidence/2026-10-21-history-browser.json), [두 앱과 CLI 검증 요약](../../design/evidence/2026-10-21-history-summary.json), [별도 프로세스 백업·복구 요약](../../design/evidence/2026-10-21-snapshot-recovery-summary.json)을 함께 확인한다. 원본(로컬 전용)은 `.analysis/product-tests/runs/2026-10-21T01-31-43-654Z-30034-500efdcf/results.json`·`.analysis/product-tests/runs/2026-10-21T01-31-43-654Z-30034-500efdcf/history-snapshot-summary.json`·`.analysis/product-tests/runs/2026-10-21T01-31-43-654Z-30034-500efdcf/snapshot-recovery-summary.json`이다. 공개 사본의 원본 대응은 [배포 링크 정합 manifest](../../design/evidence/2026-10-21-public-link-repair.json)에 기록했다.

- [소유자 화면](history-restored-owner.png): CLI의 이력 diff 검토·복원, GUI 개인 undo, 고정 공유 게시 후 live 문서를 추가 편집한 최종 상태다.
- [참여자 화면](history-restored-peer.png): 독립 브라우저 계정이 같은 변경에 수렴한 상태다. 상단의 두 참여자를 확인할 수 있다.

화면은 댓글·투표 권한이나 티켓 회수를 단독으로 입증하지 않는다. 해당 동작은 API 상태·브라우저 assertion·Rust CLI 실행 결과와 별도 임시 서버의 SIGKILL→재시작→백업→새 디렉터리 복원 검사로 검증했다. 댓글·투표 작성권한과 두 Yrs 사용자 동시 투표·undo는 `snapshots_tests.rs`에서 별도로 검사한다. 이 두 화면을 이력/공유 관리 UI 자체의 검증으로 일반화하지 않는다.

PNG를 원본 실행 경로에서 변경 없이 복사했다. [manifest](manifest.json)에 원본 경로·해상도·byte 수·SHA-256을 기록한다. Pen 원본 및 이전 제품 캡처는 유지한다.
