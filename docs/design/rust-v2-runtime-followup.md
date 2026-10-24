# Rust V2 실행·입력 후속

2026-10-22에 현재 소스와 기존 대응표를 대조하고 실제 Linux 앱을 다시 실행했다.
루트는 Git 저장소가 아니며 초기화하지 않았다. 기존 React/Electron 코드·실행
명령·데이터와 과거 검증을 보존한다. 아래 결과는 해당 경로의 근거이며
TODO_V2 전체 완료 선언이 아니다.

## 요청 템플릿과 검토한 응답

`request_panel.rs`는 기존 `request.method/urlTemplate/snapshots` 형식을 읽고
속성에서 공유 템플릿 편집·응답 조회·삭제를 제공한다. 요청 오브젝트를 선택한
뒤 **내 기기 연결 → 브라우저·창·HTTP → HTTP · OpenAPI**에서 **공유 템플릿을
개인 요청으로 불러오기**를 누른다. 템플릿 수신·선택만으로 요청하지 않는다.
불러오면 이전 개인 헤더·본문·쓰기 승인을 지우며, 변수를 채우고 개인 헤더를
입력한 뒤 **내 기기에서 명시 요청**으로 실행한다.

응답은 개인 메모리에 남는다. URL·본문에서 비밀을 제거한 뒤 **검토한 응답을
문서에 공유**를 눌러 해당 요청의 snapshot으로 게시한다. URL 초안은
credentials·query·fragment를 제외하지만 경로와 본문은 사용자가 검토한다.
실행한 메서드·시간·상태와 선택한 본문을 기록하며 전체 응답 헤더를 게시하지
않는다. 256KiB 한도, 바이너리 거부, 다른 요청 오브젝트에 게시 거부를 적용한다.

`task verify:rust-request`의 [새 실제 결과](evidence/2026-10-22-rust-request-followup.json)는
별도 서버·개인 기기와 실제 localhost HTTP, 일반 editor 두 Rust/Yrs 세션을
사용했다. 작업 폴더 없이 실행, 비밀의 문서 부재, 검토 본문만 공유, 기존 형식
수신, 상대 이동을 보존하는 개인 undo·redo, viewer 게시 거부를 통과했다.
네이티브 창 입력 검증과 구분한다.

## 터미널 입력 순서

이전 UI는 `terminal-input` 요청이 대기 중이면 다음 egui frame의 입력을
버렸다. 실제 Linux PTY에서 빠른 `printf` 입력 일부가 사라지는 것을 확인했다.
개인·공유 터미널 모두 세션별 개인 메모리 큐로 바꿨다. 64KiB까지 순서대로
보관하고, 서버의 16KiB 제한과 UTF-8 경계를 지켜 앞선 응답 후 다음 batch를
보낸다. 세션 교체·종료·입력권 회수·실패에는 대기 입력을 폐기한다. 전송된
입력은 불확실한 실패 뒤 자동 재시도하지 않는다. 큐의 순서·한글/이모지·한도
테스트와 새 실제 GUI 입력 회귀는 구분한다.

## Linux 접근성 교착

실제 두 앱 중 한 창의 UI frame과 AT-SPI 조회가 함께 멈췄다. 소유 fixture의
스택에서 UI는 tree write lock, AT-SPI worker는 `PlatformNode::state`의
두 번째 read lock을 기다렸다. 고정 `accesskit_atspi_common 0.14.2` 원문에서
이미 읽기 잠금을 보유한 closure가 같은 잠금을 재획득하는 경로를 확인했다.

기존 guard의 `node.tree_state`로 focus를 읽도록 수정했다. 접근성은 유지하며
registry cache를 바꾸지 않는다. 라이선스·원본 commit·archive/file hash와 패치는
[고정 소스 안내](../../crates/wa-webview/third_party/accesskit_atspi_common/WORKANYTHING.md)에
있다. host 패키지의 third-party-source와 라이선스 고지에 함께 포함된다.

`task test:rust-accessibility`에서 50,000회 상태 조회와 50,000회 writer를 동시에
실행했다. [원본은 8초 timeout](evidence/2026-10-22-rust-atspi-before.json),
[수정 후 두 경로 모두 종료](evidence/2026-10-22-rust-atspi-after.json)를 확인했다.
이 task는 `task check`에도 포함된다. 실제 Linux GUI 재실행·장시간 운용·전체
스크린리더 기능을 이 단위 결과로 대신하지 않는다.

## 그래프와 브라우저

그래프의 루트 이동도 기존 `selection::translate`를 사용해 절대좌표로 저장된
자식·손자를 같은 delta로 옮기고 잠긴 루트는 보존한다. 읽기 전용·잠긴 노드의
개인 drag preview는 문서 좌표로 복귀한다. subtree 회귀 테스트를 추가했다.

개인 브라우저에 desktop 1280×800·tablet 768×1024·phone 390×844 프리셋을
연결했다. 선택은 개인 설정만 바꾸며 **개인 브라우저 시작** 또는 **화면 크기
적용**을 눌러 실제 세션에 적용한다. 화면 치수 preset이며 물리 모바일 기기의
터치·하드웨어 재현으로 표시하지 않는다.
