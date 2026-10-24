# wa-client

새 Rust 데스크톱에서 사용하는 UI 독립 협업 클라이언트다. 기존 React/Yjs와 같은 `/api`·인증·Yjs v1 업데이트 계약을 사용한다. 기존 앱이나 Node gateway를 제품 실행 경로에 포함하지 않는다.

`ApiClient`의 HTTP 메서드는 동기 호출이므로 UI의 작업 스레드에서 사용한다. `DocumentSession::open`은 기기 캐시를 동기 복구하고 WebSocket을 별도 Rust 스레드에서 시작한다. UI 스레드에서 `poll()`을 호출하고 `status().objects`를 표시한다. 원격 상태가 실제 화면에 반영된 뒤 `mark_presented()`를 호출해야 서버의 참여자 반영 지표를 회신한다. 서버 저장 ACK는 별도의 `status().storage`다.

```rust,no_run
use wa_client::{ApiClient, DocumentSession};
let api = ApiClient::new("http://127.0.0.1:4780")?;
let auth = api.login("me@example.test", "password")?;
let api = api.authenticated(auth);
let mut session = DocumentSession::open(api, "canvas-id", "var/native-profile/documents")?;
session.poll();
// 같은 스레드에서 egui가 status().objects를 표시한다.
session.mark_presented();
# Ok::<(), wa_client::Error>(())
```

`execute(Vec<wa_core::Operation>)`는 공통 코어의 격리 검증을 먼저 거친 뒤 로컬 Yrs에 즉시 적용한다. 기기 파일을 원자 저장·fsync한 뒤 전송하며 서버가 권한·도메인 규칙을 최종 검사한다. `edit_text`는 Unicode 문자 경계의 최소 삽입/삭제를 계산하고 UTF-16 인덱스로 보낸다. 원문 전체 교체에 의한 공동 편집이 아니다. 명시적인 명령 묶음마다 개인 undo 항목을 만들며 다른 사용자 origin은 개인 undo에서 제외한다. 서버 API를 통해 같은 사용자가 실행한 명령은 별도 own-command origin으로 추적한다.

실제 두 참여자의 경로 점 검증에서 개인 undo 뒤 오프라인 점 수정과 동료의 상위 Y.Map 삭제를 병합하면 Yrs0.24의 GC가 undo에 남은 자식의 부모 정보를 없애 상태 인코딩이 panic하는 경로를 재현했다. 활성 클라이언트 문서만 `skip_gc:true`·UTF16으로 열어 삭제 기록의 수명을 개인 undo와 함께 유지한다. Yrs0.24 원본 `undo.rs`의 `nested_undo`·`undo_block_bug` fixture도 이 옵션을 사용한다. 서버·공통 코어의 GC와16MiB 작성/CRDT 검증 한도는 바꾸지 않는다. 초기화·복구 이후의 같은 실제2WS 실패 경로와 단위 회귀에서 저장·재접속·개인 undo·프로필 재개·점 자동 부활 방지를 검사한다.

보존한 삭제 기록도 활성 상태16MiB에 포함한다. 로컬 변경·가져오기·원격 변경을 적용하기 전에 보존 상태를 검사하며 한도를 넘는 새 변경은 게시하지 않는다. 마지막 정상 캐시를 그대로 두고 거부된 상태를 기기 전용 SHA 이름의 `.retained.ydoc`에 원자 저장한다. 이 비활성 복구 파일만 마지막 정상16MiB+한 번의 변경16MiB+4KiB로 제한하며 서버/작성 한도는 확장하지 않는다. 공통 코어 GC로 만든 읽기 전용 객체 비교도 별도 복구 기록에 저장할 수 있지만 활성 문서를 자동 치환하거나 undo 기록을 버리지 않는다. 파일 저장이 실패하면 새 변경 바이트를 메모리에 보존하고 `local_stored=false`·`local_error`·편집 중단을 표시한다. 복구 패널에서 원본 CRDT를 다른 경로로 내보내거나 기기 저장을 재시도한 뒤 서버 상태를 명시적으로 선택한다. 보존 파일이 변조됐으면 덮어쓰지 않는다. 이 한도와 실제 파일시스템 실패 회귀는 `retained_limit_keeps_safe_cache_and_rejected_edit_even_when_archive_write_fails`다.

공개 `text_edit_operations(id,before,after)`는 같은 최소 UTF-16 splice를 검토한 CAS 명령에서도 재사용한다. `document_generation`은 실제 원문 변경 때, `metadata_generation`은 확장 설치·비활성·제거 등의 서버 메타데이터 통지 때 증가하므로 UI가 문서 캐시와 열린 확장 호스트 수명을 구분할 수 있다.

`execute_at_revision(operations, expected_revision)`은 온라인·편집 권한·미전송 변경 없음 조건에서 공통 명령을 WebSocket 서버에 보낸다. 반환값은 요청 ID이며 성공 여부가 아니다. UI는 `command_result(id)`의 실제 서버 ACK 또는 오류를 기다린다. 서버가 기존 권한·CAS·idempotency·저장 계약으로 원자 적용한 뒤 문서를 반영하고 개인 undo에 추적한다. 라이브러리 갱신·플러그인 변경·관리자 이력 복원도 같은 경로다. 복원은 단독 Restore·관리자·이유·confirm:true·expectedRevision을 요구하며 원본 이력 조회와 최종 검증은 서버만 수행한다.

구형 문서에 공식 의견 맵이 없으면 첫 댓글 전에 `InitializeReview { id }`를 같은 CAS 경로로 명시 실행한다. GET·접속·일반 Patch/Migrate로는 기본 맵을 자동 추가하지 않는다. 서버가 원본 CRDT·revision·SHA와 요청자를 별도 감사 기록에 보존하고 초기화 update를 개인 undo에서 제외한다. 이후 A의 undo가 B의 댓글까지 지우지 않도록 하는 경계다. 오프라인의 첫 의견 의도는 원본을 유지한 개인 복구 기록에 보존하고 온라인 준비를 안내한다. 외래/null 필드는 변환하지 않으며 일반 좌표·스타일 편집은 계속 가능하다. [설계·API·실제 두 참여자 검증](../../docs/design/rust-review-initialization.md)을 따른다.

`import_objects`는 최대5000개 오브젝트를 별도 문서에서1000개씩 검증한 뒤 전체 diff를 한 로컬 트랜잭션·한 전송으로 게시한다. 뒤쪽 오브젝트가 잘못돼도 열린 문서나 undo 이력은 부분 변경되지 않는다.

`set_composing(true)` 동안 문서·ACK·presence를 최대 512개/8MiB까지 대기한다. 권한 이벤트는 즉시 적용하고 조합 완료 후 이전 sync가 역할을 되돌리지 못한다. 대기 한도에 이르면 현재 입력과 캐시를 보존하고 조합 완료 후 차등 재연결한다. 실제 OS IME 입력 검증은 별도 GUI 검증 대상이다.

`text_selection(id, anchor, head)`의 UTF-16 범위는 Yrs StickyIndex의 표준 Yjs 상대 위치와 Y-protocols awareness로 전송한다. 기존 CodeMirror가 같은 원문에서 이 커서를 해석할 수 있고, Rust UI는 `remote_text_selections(id)`의 최신 UTF-16 범위를 사용한다. 앞쪽에 동시 입력이 생겨도 상대 위치를 다시 해석하므로 커서가 원래 문자와 함께 이동한다. 개인 선택과 커서는 공유 문서·백업에 저장하지 않는다.

빈 본문·UTF-16 끝 선택도 지원한다. `local_text_selection(id)`는 자신의 awareness 상대 선택을 최신 원문에 다시 해석한다. Yrs0.24/Yjs의 nested-end 직렬화 차이는 wire에 정규화하며 실제 Yjs 회귀로 검사한다.

캐시는 endpoint·사용자·캔버스별 SHA-256 이름을 사용한다. 한 프로필의 같은 문서는 배타 잠금으로 중복 열기를 막는다. Unix에서 디렉터리는 0700, 파일은 0600이다. 토큰·비밀번호·기기 실행 자격증명은 저장하지 않는다. 캐시에 문서 원문은 포함되므로 OS 계정의 개인 디렉터리를 사용한다. 암호화 저장이나 OS keychain 보관을 제공한다고 주장하지 않는다. 손상된 캐시는 원본을 덮어쓰지 않고 열기 오류로 반환한다. 로컬 저장 실패 시 `local_stored=false`·`local_error`를 표시하며 전송하지 않은 문서를 내보낼 수 있다. 앱 종료 시 flush를 시도하고 주 호출자는 실패 상태를 확인해야 한다.

연결이 끊겨도 이전에 확인한 editor/admin 역할에서는 즉시 로컬 편집할 수 있다. 재연결 시 서버 최신 상태를 병합하고 서버 state vector에 대한 차이만 보낸다. 역할이 viewer로 변경되면 미전송 변경은 기기에 보존하고 게시하지 않는다. 접근 회수 시 자동 재접속을 멈추며 `retry`는 명시적 재검사다. 로컬 역할 힌트는 서버 권한을 부여하지 않는다.

`open_offline`은 캐시를 열 때부터 transport를 비활성화하여 일시적인 접속도 만들지 않는다. 재접속으로 미전송 원문이 달라지거나 동시 삭제·종류/CRDT map 교체·부모 순환으로 병합이 거부되면 적용 전에 로컬/확인된 서버 원문을 별도 복구 기록에 fsync한다. 각 기록은 endpoint·사용자·문서 전용 `.recovery/`에0600으로 보관하고 자동 삭제하거나 공유 문서에 게시하지 않는다. `recovery_reader`는 자격증명 없는 읽기 전용 백그라운드 핸들이며 목록·원문 비교를 제공한다. `use_server_recovery`는 사용자가 명시적으로 선택한 서버 사본으로 개인 상태를 바꾸고 재연결한다. 복구 원문을 새 ID로 가져오는 것은 UI의 명시적 `import_objects` 공통 명령이며 서버 삭제를 자동 부활시키지 않는다.

복구 읽기는 로컬·서버 CRDT 원문과 사유의 SHA256을 기록 ID와 비교한다. 불일치한 파일은 오류를 반환하고 보존한다. 활성 클라이언트의 `skip_gc`·보존 상태 한도 보호를 포함한 고정 빌드의 실제3600.039초·713회 원격 편집 결과는 `.analysis/task-runs/rust-client-soak-20261021T231801Z-38c207/`에 있다. 프로필 재열기·서버 재시작·retention1·원문 비교/명시 복구·개인 undo와 중첩 peer 맵 삭제 뒤 상태 인코딩을 통과했다. 이는 새 canonical 문서의 전송·복구 검증이며 이후 `InitializeReview` 도입은 별도의 실제12경로 근거로 검증했다. 첫3600.101초 실행(`rust-client-soak-20261021T201202Z-111e20`)과 두번째3600.090초 실행(`rust-client-soak-20261021T220754Z-7af2fa`) 원본도 보존한다. 이전 실행을 새 GC 수정의 근거로 재사용하거나 세션 적용 시간을 GUI 표시 지연으로 일반화하지 않는다.

`task rust:soak:start`는 새 서버·두 비관리자·별도 프로필과 빌드한 바이너리 복사본을 고정하여 실제3600초 오프라인 검증을 비차단으로 시작한다. `task rust:soak:status` 또는 `-- --run PATH`로 소유 PID·진행·최종 결과를 읽는다. 중간 프로필 재열기·서버 재시작·이력 보존1개·부모 삭제/종류 교체/삭제와 원문 비교·새 ID 명시 복구·개인 undo를 검사한다. `-- --seconds 30`은 빠른 fixture 확인이며1시간 통과로 기록하지 않는다. 결과의 `actualOfflineSeconds`는 A의 transport 비활성부터 재연결 전까지의 단조 시계 경과로, 중간 프로필/서버 재시작 시간도 포함한다. p50/p95는 Rust DocumentSession 적용까지의 loopback 시간이며 egui 프레임·paint 지연을 측정하지 않는다. 실행 데이터·원문과 로그는 해당 `.analysis/task-runs/rust-client-soak-*`에 보존한다.

검증은 `task rust:client:test`와 `task verify:rust-client`로 실행한다. 통합 예제는 새 임시 서버·두 비관리자 프로필을 만들고 동시 수정·개인 undo·presence·오프라인 종료 복구·권한 회수·서버 강제 종료 복구·기존 Yjs와 상호 업데이트를 검사한다. `WA_CLIENT_EVIDENCE`로 결과 JSON 경로를 지정한다. 예제의 Node/Yjs는 호환성 검증 도구이며 제품의 필수 실행 경로가 아니다. 기존 서버·사용자 데이터·원래 증거 파일을 사용하지 않는다.

라이브러리는 workspace의 Yrs 0.24.0(MIT)을 고정하여 기존 서버와 UTF-16·update-v1을 일치시킨다. reqwest 0.12(MIT OR Apache-2.0)와 tokio-tungstenite 0.29.0(MIT)의 검증된 HTTP/TLS/WebSocket 구현을 사용한다. 인증 token은 WebSocket 첫 auth 프레임으로 보내며 URL에 넣지 않는다. HTTP 리다이렉트는 인증정보 유출을 막기 위해 따르지 않는다. 기존 클라이언트와 인증 정책을 함께 사용한다.

원격 서버 로그인은 HTTPS를 요구한다. HTTP는 `localhost`·IPv4/IPv6 loopback 개발 서버에만 허용한다. 자체 인증서를 사용하는 서버는 운영체제의 신뢰 저장소에 CA를 설치하며 인증서 검사를 끄지 않는다. HTTP와 WebSocket 모두 native root를 읽는 rustls 경로를 사용한다.

필터는 `request_query`가 URL 인코딩하고, `bytes(path,limit)`는 같은-origin 인증 첨부를 실제 streaming 한도로 읽는다(최대64MiB). `upload_bytes`는 명시 MIME·파일명·16MiB 한도를 검사한다. 일반 JSON은32MiB, 별도 스냅샷 다운로드는 서버의100MiB 자산을 base64로 담는 계약에 맞춰160MiB로 제한한다. `public_snapshot(id,generation,ticket)`은 읽기 티켓을 `X-Snapshot-Ticket` 헤더로만 보내며 로그인 bearer를 생략한다. `authenticated_snapshot`은 기존 팀 권한으로 읽는다. 어느 경로도 리다이렉트를 따라가지 않는다.

설계 참고 소스는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/collab/src/client.rs`(확정 상태·미확정 변경·접근 역할 분리), OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-collab/src/lib.rs`(전송과 문서 정책 경계)다. WorkAnything은 기존 Yrs·서버 저장 owner를 유지하며 두 레퍼런스의 자체 프로토콜을 도입하지 않았다. 해당 소스를 복사하지 않았다.
