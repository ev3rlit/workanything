# 실제 1시간 오프라인과 재접속

2026-10-21 07:16–08:16 UTC의 [실제5경로 결과](../../design/evidence/2026-10-21-offline-one-hour.json)는 macOS arm64·고정 생산 웹/실제 Rust 서버·독립 Chromium 두 계정을 사용했다. 한 브라우저의 네트워크를 연속3,600.002초 끊고 로컬601회·온라인 상대120회를 편집했다. 1,811.572초에 오프라인 reload, 실제 이력12개 pruning·보존20개, 재접속 후 전체 본문과 각 IndexedDB CRDT의 서버 일치, 개인 undo의 상대 입력 보존과 서버 재시작 뒤 재편집이 통과했다.

[재접속·재시작 뒤 화면](offline-soak-converged.png)은 원본 캡처를 바꾸지 않고 복사했다. 직접 화면에서 양쪽 LOCAL/PEER 본문·참여자1/1·서버와 기기 저장 상태를 확인했다. 긴 본문 전체가 화면에 보이는 것은 아니며 전체 입력 보존은 IndexedDB의 실제 update를 읽어 Yjs로 decode한 결과와 서버를 비교해 판정했다. 원본은 `.analysis/product-runs/2026-10-21T07-16-08-943Z-offline-soak-d9ac1ce9/`, 파일 hash는 [manifest](manifest.json)에 있다.

페이지 reload는 Yjs UndoManager를 새로 생성하므로 **재로드 전 undo 스택은 복원하지 않는다**. 실제 개인 undo 시험은 reload 뒤 별도 입력만 되돌리고 상대 입력을 모두 보존했다. 기본 문서 본문과 CRDT는 재로드 전후에도 보존한다. 이 결과는 온라인 TLS 장시간 연결·WAN·모든 브라우저·물리 OS IME 검증과 구분한다. 원본 JSON에는 token·비밀번호·개인 경로가 없으며 private fixture는 정상 삭제됐다.
