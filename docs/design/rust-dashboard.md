# Rust 문서 대시보드

`apps/rust-desktop/src/dashboard.rs`는 기존 `Dashboard.tsx`의 `/api/dashboard`와 `/api/dashboard/rebuild` 계약을 사용한다. 원본은 공통 CRDT 문서이며 서버의 탐색 색인은 파생 자료다. 최근 문서·초안·디자인 시스템·보관함, 프로젝트·제목 검색, 이름/변경일 정렬, grid/list, 36개 단위 페이지 이동과 복수 선택 분류를 Rust UI로 제공한다. 미리보기는 서버가 제공하는 최대 24개 geometry/color 요약을 그리고 본문·개인 자원을 읽거나 실행하지 않는다.

**최근**은 이 기기에서 실제로 연 문서의 개인 방문 순서다. 빈 ID 목록을 전체 문서로 확대하지 않는다. 서버는 전달된 최근 ID에도 현재 membership ACL을 다시 적용한다. 방문·마지막 확인 revision·기기 저장 여부·미전송 수·배치는 profile의 `dashboard/<endpoint+user SHA256>.json`에만 저장하며 인증 token·device secret·절대 실행 경로를 넣지 않는다. Unix 폴더/파일은 0700/0600, fs2 잠금과 임시 파일의 sync/원자 교체로 저장한다. 동시 기록은 방문 시각으로 병합하고 최대 500개를 유지한다. 지원하지 않는 형식과 symlink는 읽거나 자동 대체하지 않는다. 이 힌트는 실시간 서버 저장·권한을 보증하지 않으며 문서를 열면 다시 확인한다.

분류 원본은 `workanything-canvas-info` ID, `canvas-info` kind, `data.canvasInfo.namespace:"workanything.canvas-info.v1"`다. 상태는 draft/active/archived, 분류는 board/design-system이다. 예약 ID에 다른 kind·namespace·지원하지 않는 값이 있으면 자동 수리하지 않고 해당 문서의 분류 변경을 거부한다. 유효한 namespace에서도 다른 data 필드와 내부 추가 값을 보존한다. 새 초안/디자인 시스템 생성 후 `seed_new_document`가 같은 공통 CAS로 초기 분류를 저장한다. 이미 생성한 문서의 분류가 실패했다고 문서를 삭제하지 않는다.

복수 변경은 background 작업이 문서마다 현재 상태와 revision을 읽고 공통 `Command/expectedRevision`으로 적용한다. 문서 간 단일 transaction으로 표시하지 않으며 성공 수와 권한·namespace·동시 변경 실패를 각각 보고한다. 성공한 문서의 inverse와 저장 revision을 기억해 **이번 분류 되돌리기**를 제공한다. 이후 다른 변경이 있으면 CAS로 되돌림을 거부하고 그 원문을 보존한다. filter/query 세대와 계정 scope 세대를 구분해 늦게 도착한 검색 응답이 현재 결과를 덮지 못하게 한다. 계정·서버·프로필 교체 시 선택·문서 목록·개인 힌트·되돌리기 상태를 정리한다.

색인 재생성은 `/api/dashboard/rebuild`의 bounded 서버 작업을 사용한다. 이어 최대 16회 조회로 기존/복원된 색인의 대기 작업을 진행하고 남은 수를 표시한다. 원본 문서 state/revision을 덮어쓰지 않는다. 생성·분류와 개인 방문 기록은 별도 결과이며 색인이나 개인 기록 성공을 문서 저장 성공으로 표시하지 않는다.

## 검증 범위

`task verify:rust-dashboard`는 별도 frozen authority binary/data에서 39개 접근 가능 문서와 다른 사용자의 비공개 문서를 만들고 실제 HTTP 및 Rust Dashboard background 코드를 실행한다. 페이지·정렬·한글/리터럴 `%_ & #` 검색·분류 필터, 최근 ID의 서버 ACL, 부분 성공과 외래 namespace/중첩 metadata 보존, 동시 변경 뒤 undo 거부, viewer 변경 거부, 색인 재생성의 state/revision 불변을 검사한다. 실제 `DocumentSession` 방문 힌트와 개인 파일 권한·동시 병합·지원하지 않는 형식 원문 보존도 포함한다. 자격 증명은 근거에 기록하지 않는다.

Mac 잠금으로 이 새 대시보드를 native 포인터·IME로 조작한 실기는 수행하지 못했다. API·상태·파일 검증을 GUI 실기로 확대하지 않으며 이전 React 대시보드 근거를 새 구조의 통과로 재사용하지 않는다.

[최종 실제16경로 근거](evidence/2026-10-22-rust-dashboard.json)는 새 Dashboard 컴파일 소스와 frozen authority binary의 SHA256를 포함한다. 현재 파일과 소스 hash 일치를 확인한 뒤 보관했다. [앞선 실행](evidence/2026-10-22-rust-dashboard-initial.json)은 덮어쓰지 않는다.
