# Rust 코드 참조와 개인 파일 검토

`apps/rust-desktop/src/code_reference.rs`는 기존 `CodeReferencePanel.tsx`의 `workanything.code-reference.v1` 계약과 현재 기기의 workspace/file/Git API를 사용한다. 공유 참조는 언어·저장소 논리 ID 또는 인증정보 없는 HTTPS URL·저장소 상대 파일·행 범위와 선택 revision이다. namespace가 다르면 원문을 보존하고 자동 덮어쓰지 않는다. 기존 추가 metadata도 보존한다. 장치 절대 경로·실행 binding·token은 문서 참조에 넣지 않는다.

코드 오브젝트를 선택한 뒤 언어·논리 파일·행과 선택 commit hash/HEAD를 입력해 공통 문서 CAS로 저장한다. 내 기기 연결에서 개인 작업 폴더를 연결하면 **현재 연결 파일 읽기**로 최대 1MiB UTF-8 소스를 읽는다. 앱은 응답 SHA256와 실제 bytes의 지문을 다시 비교한다. Git 상태의 observedHead는 별도로 표시하며 작업 파일 내용이 그 commit과 같다고 주장하지 않는다. source를 읽었다는 이유만으로 본문·참조·의견을 공유 문서에 저장하지 않는다.

개인 전체 파일 초안 또는 코드 본문으로 선택 행을 바꾼 결과를 `similar` 2.7.0의 순수 Rust unified diff로 검토한다. source와 결과는 메모리에 있으며 Git 저장소 초기화·외부 diff 명령·사용자 파일의 임시 변경을 하지 않는다. 한글·UTF-8 경계와 CRLF·범위 밖 행을 보존한다. 작성 도중 늦게 돌아온 이전 diff가 검토 상태를 복구하지 못하도록 초안 세대를 확인한다. 개인 초안은 현재 원본을 다시 읽어도 보존하고 새 diff 검토를 요구한다.

**개인 파일 저장**은 diff와 checkbox를 확인한 명시 버튼에만 기존 PUT API의 `expectedSha256`와 `confirm:true`를 보낸다. 서버는 기기별 앱 쓰기를 직렬화하고 기존 파일을 bounded read하여 최초·임시 fsync 후 최종 digest를 비교한다. 새 파일은 noclobber로 보존하고 기존 mode를 유지한다. 같은 digest의 두 앱 요청은 하나만 성공한다. 협조하지 않는 외부 편집기와 비교 후 rename 사이에 범용 파일시스템 hash-CAS 원자성을 보증하지는 않는다. 마지막 검사 이후 외부 프로그램 쓰기와의 좁은 경합 창은 남는다. 파일 쓰기 결과를 공유 문서 저장 성공으로 표시하지 않는다.

**코드 snapshot 공유**와 **원본 의견 기록**은 별도 명시 확인을 요구한다. snapshot은 선택 행을 정확한 본문과 `workanything.code-snapshot.v1`의 논리 sourceRef·파일 SHA256·관찰 HEAD·문서 revision으로 저장한다. 본문 변경은 공통 UTF-16 `TextDelete/TextInsert`와 metadata patch를 하나의 CAS 명령으로 처리한다. 일반 Patch.text는 허용하지 않는 기존 계약을 그대로 따른다. 의견은 작성 당시 행 원문·논리 sourceRef·파일 지문·문서 revision을 anchor에 보관하고 이후 파일·snapshot 갱신으로 기존 anchor를 바꾸지 않는다. 기존 외래 data와 다른 의견도 보존한다. 문서의 개인 undo/redo는 개인 파일의 쓰기를 되돌리지 않는다.

개인 카드에는 읽은 파일의 선택 행과 언어·지문만 메모리로 전달한다. 현재 binding token을 scope에 포함하고 같은 token의 카드만 갱신한다. 폴더를 재연결하면 읽은 소스·draft·diff를 버리고, 상대 파일 참조가 바뀐 뒤 늦게 도착한 이전 파일 응답도 거부한다. 이 표시 갱신은 공유 문서 명령을 만들지 않는다.

## 검증

`task verify:rust-code-reference`는 별도 frozen authority, owner/viewer 각각의 실제 기기 서비스, 실제 임시 Git 저장소와 Rust DocumentSession을 사용한다. 새 fixture 저장소만 초기화하고 작업 저장소 루트나 기존 checkout을 변경하지 않는다. [새 실제22경로 결과](evidence/2026-10-22-rust-code-reference.json)는 논리 참조 WS CAS·UTF8/CRLF·실제 SHA/HEAD·개인 읽기 비공유·unified diff·확인 쓰기·mode·stale/동시 CAS·경로/크기 거부·snapshot/의견 anchor 보존·개인 undo·viewer 자기 파일과 문서 쓰기 분리를 검증했다. 추가 headless egui 상태 검증은 선택 행 private preview와 다른 파일의 늦은 응답·workspace token 재연결의 정리를 확인했다. 컴파일 소스와 frozen 서버 binary의 SHA256를 포함하고 token·절대 checkout 경로·개인 소스 원문을 제외했다. [앞선19경로](evidence/2026-10-22-rust-code-reference-initial.json)도 보존한다.

초기 실기의 snapshot 단계에서 금지된 Patch.text를 사용한 오류를 발견해 공통 TextDelete/TextInsert로 고친 후 전체를 재실행했다. 이 API·WS·파일 실기는 잠긴 Mac에서 native 포인터·IME로 새 화면을 조작한 검증을 뜻하지 않는다. 기존 React 검증을 새 구조 증거로 재사용하지 않는다.

`similar`는 Apache-2.0, MSRV 1.60이며 원본 고정 Cargo와 pure Rust text diff를 사용한다. 저장소가 이미 git2에 의존한다는 초기 판단은 실제 manifest와 일치하지 않아 채택하지 않았다. 추가 C/SSH/OpenSSL 의존성을 요구하지 않는 단일 목적 diff 라이브러리를 선택했다.
