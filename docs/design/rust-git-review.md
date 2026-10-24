# 네이티브 Git 탐색·고정 패치·행 의견

`git` 또는 `workspace` 오브젝트를 선택한 뒤 **내 기기 연결**에서 해당 오브젝트의 개인 checkout/worktree 폴더를 연결한다. Rust Git 패널의 조회 버튼은 현재 계정이 소유한 기기 서비스에서 실제 Git CLI를 읽기 전용으로 실행한다. 서버·프로젝트 관리자가 아니어도 현재 참여자는 자기 기기를 사용할 수 있고 viewer도 자신의 Git을 조회할 수 있다. 이 권한으로 문서를 편집하거나 다른 사람의 checkout을 읽을 수는 없다.

현재 상태, 최근 100개 commit, 브랜치·원격 추적 ref와 변경 파일을 탐색한다. 브랜치 버튼은 비교할 commit을 선택하며 checkout을 변경하지 않는다. 비교 대상은 두 고정 commit 또는 관측한 HEAD와 현재 index/worktree다. 파일별로 실제 patch를 조회하고 rename은 이전·현재 경로를 함께 포함해 변경 전후 행을 유지한다. UTF-8·공백 파일명과 Git의 C-quoted header를 처리한다. 폴더 탐색과 미추적 파일 목록도 개인 상태다. 미추적 파일은 tracked Git patch에 포함된 것으로 표시하지 않는다.

기기 backend는 기존 `/api/canvases/{canvas}/runtime/git/{workspace}`와 기본 status/log/branches/diff 계약을 보존하고 `view=files`, `target=commits|worktree`, 상대 `path`/`oldPath`를 추가했다. `--literal-pathspecs`·별도 인자·`--`로 경로를 전달하고 절대 경로·상위 탈출을 거부한다. 하위 workspace에서는 `--relative`와 고정 status 경로 정책을 사용한다. Git hooks/fsmonitor/ext-diff/textconv·clean/process filter 같은 프로그램 호출을 끄고 입력·시간·출력 한도를 유지한다. clone/fetch/checkout/commit이나 SSH token을 실행하지 않는다.

조회 응답은 메모리에 있으며 scope는 authority·계정·문서·오브젝트·기기·workspace와 현재 연결 token을 포함한다. 폴더 재연결·선택 변경·로그아웃으로 scope가 바뀌면 이전 응답과 개인 표시를 버린다. 개인 결과는 같은 binding token일 때만 오브젝트의 개인 카드에 전달한다. 공유 문서에는 기기 ID·workspace ID·절대 폴더를 새로 기록하지 않는다.

**현재 문서 revision 조건으로 결과 게시**는 검토한 결과만 `data.snapshot`에 저장한다. 기존 React가 읽는 `type:git`, `view`, `text`, `base/head`를 유지하며 `workanything.git-snapshot.v1` namespace와 논리 저장소·상대 파일·관측 시간·내용 지문을 추가한다. HTTPS 저장소 URL에는 인증정보·query를 허용하지 않는다. 기존 외래 snapshot namespace·확장 원문을 자동 변환하거나 덮어쓰지 않는다. `DocumentSession::execute_at_revision`의 실제 서버 ACK/거부를 확인하며 현재 문서 role과 서버 최종 ACL을 그대로 적용한다.

고정된 diff의 추가·삭제 행을 선택해 변경별 의견을 남긴다. commit 비교는 기존 `git-line` anchor의 경로·before/after·행·실제 base/head·발췌를 보존한다. 미커밋 worktree는 head commit이 있는 것처럼 꾸미지 않고 관측 내용의 지문·기준 HEAD·상대 파일·행을 source anchor로 기록한다. 고정 결과가 바뀌면 선택한 행을 다시 고르도록 하며 이전 의견의 출처를 바꾸지 않는다. 개인 undo/redo는 공통 CRDT 계약을 사용해 다른 참여자의 별도 위치 변경을 보존한다.

화면은 변경 행 3,000개와 제한된 목록을 표시하고 고정 원문을 별도로 보존한다. binary·행이 없는 메타데이터 변경은 원문으로 검토한다. Git patch는 OS 파일 쓰기를 자동 실행하지 않는다. 파일 내용을 바꾸려면 별도의 [코드 참조·digest 검토](rust-code-reference.md) 경로를 사용한다.

실제 backend의 읽기 정책 회귀와 네이티브 패널 API 검증은 구분한다. [새 실제16경로 결과](evidence/2026-10-22-rust-git-panel.json)는 `task verify:rust-git-panel`에서 고유 임시 Git·authority·개인 기기와 두 Rust 문서 세션으로 조회·게시·행 의견·undo·권한을 검증했다. 한국어·공백 rename의 변경 전후 경로와 행, 고정 commit/관측 worktree 출처, 미추적 분리, 개인 조회의 문서 불변, 실제 WS CAS와 상대 위치 보존, viewer의 개인 읽기와 문서 거부를 확인했다. API 구간은 9.488초다.

첫 실제 패치에서는 Git이 공백 파일명 header 뒤에 붙이는 TAB을 파일명의 일부로 해석해 행 선택이 실패했다. 실제 header를 확인한 뒤 구분자와 C-quoted literal TAB을 나눴으며, 새 회귀에서 rename 양쪽 행을 확인했다. macOS가 잠긴 동안에는 실제 포인터·창 표시·IME를 조작한 성공으로 보고하지 않는다. 해당 GUI 경로는 현재 source를 고정해 별도로 검증해야 한다.
