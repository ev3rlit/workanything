# Rust 구형 공동 의견의 명시적 준비

일부 구형 CRDT 문서는 `data.review`가 없다. 첫 댓글을 쓰면서 새 Y.Map 전체를 같은 LOCAL undo 항목으로 만들면, 나중의 개인 undo가 그 안에 들어온 동료 댓글까지 지울 수 있다. `schemaVersion:1`의 선택 기본 필드라는 사실과 사용자 작성 행위·공유 타입 ID의 수명은 별개로 다룬다.

GET·접속·로그인으로 원문을 고치지 않는다. 생성·가져오기는 기존 `canonical_shared_data`로 공식 빈 맵을 준비하지만, 일반 Patch/Migrate는 구형 원문에 없던 review를 자동 주입하지 않는다. 구형 문서도 좌표·스타일·본문을 계속 편집할 수 있다. 첫 공동 의견 전에는 Rust 공통 속성의 **공동 의견 기본 맵 준비 · 원본 보존** 버튼이나 같은 CLI 공통 명령을 명시적으로 실행한다.

```json
{
  "protocolVersion": 1,
  "schemaVersion": 1,
  "idempotencyKey": "unique-request-id",
  "expectedRevision": "last-reviewed-authority-revision",
  "operations": [{ "type": "initializeReview", "id": "object-id" }]
}
```

CLI에서는 위 JSON을 `wa apply --canvas CANVAS_ID --input -`의 stdin으로 전달한다. 기존 인증·프로젝트 editor/admin 권한을 사용한다. 초기화 batch는 이 명령들만 묶으며 현재 `expectedRevision`이 필요하다. 서버 CAS·idempotency·저장 ACK를 통과하기 전에는 클라이언트 문서를 바꾸지 않는다. 읽기 권한만 있는 사용자나 기기 실행 권한으로 문서 초기화를 할 수 없다.

`InitializeReview`는 없는 review 또는 공식 namespace의 없는 comments/votes Y.Map만 만든다. 이미 있는 객체·본문·스타일·댓글·투표·shared type ID는 유지한다. `review:null`, 다른 namespace, 기존 literal 자식 필드는 자동 변환하거나 덮어쓰지 않는다. 기존 객체에 일반 Patch/Migrate나 raw CRDT로 공식 review를 새로 만드는 우회도 거부한다. 준비된 root/comments/votes 맵의 ID를 같은 JSON의 새 맵으로 바꾸는 것도 거부하며, 관리자가 확인한 기존 이력 복원은 별도 계약이다.

이는 새 문서 형식으로 전체 교체하는 migration이 아니다. JSON 모델·Yjs update-v1·UTF16과 버전1은 유지하고, 명시적인 호환 기본값 준비를 추가한다. 그래도 작성자·원본의 조용한 변경을 막기 위해 SQLite IMMEDIATE transaction과 Store mutex 안에서 다음을 함께 저장한다.

- 기존 원본 CRDT 바이트와 revision·SHA256.
- 요청자·요청 키·대상 객체 ID·새 revision·초기화 delta.
- 일반 history의 명시 초기화 사유와 기존 댓글 작성자 기록.

독립 `review_initializations` 감사 원본은 일반 history retention으로 삭제하지 않는다. 프로젝트·캔버스의 명시 삭제 및 전체 서버 백업 수명은 기존 운영 정책을 따른다. 다음 API는 같은 문서 읽기 권한으로 감사 목록과 원본을 반환한다. 비회원에게 권한을 추가하지 않는다.

- `GET /api/canvases/{id}/review-initializations`
- `GET /api/canvases/{id}/review-initializations/{record}`

초기화 update는 `initialization:true`, `command:false`로 전파한다. 요청자의 개인 undo가 빈 맵의 생성을 소유하지 않도록 기존 React/Yjs와 Rust 모두 원격 변경으로 받는다. 이후 첫 댓글과 투표는 평소처럼 작성자 검증·개인 undo를 적용한다. 이전 React/Electron의 일반 Yjs 편집 경로는 보존하며, 이 특수 구형 문서의 첫 의견 준비는 새 Rust 공통 속성 또는 새 명령을 지원하는 서버·CLI에서 먼저 한다.

오프라인 구형 캐시에서 첫 댓글을 시도하면 일반 문서는 그대로 두고 게시 의도를 기기 복구 기록에 보존한다. 온라인에서 기본 맵을 준비한 뒤 다시 게시해야 한다. 관계없는 data Patch까지 차단하지 않는다. 저장이 실패하면 메모리 원문과 기존 캐시를 유지하고 내보내기·저장 재시도를 안내한다. 외래 namespace의 원문이나 다른 사람의 댓글·권한을 자동으로 완화하지 않는다.

검증 명령은 `task test:rust -- -p wa-client --test review_initialization -- --ignored --nocapture`다. [실제12경로 근거](evidence/2026-10-22-rust-review-initialization.json)는 두 비관리자 Rust WS 참여자, GET 무변경, 일반 offline 스타일 편집, offline 첫 의견 원문 보존, 실제 CAS/ACK, viewer/비회원 거부, 원본 바이트·해시, A/B 첫 댓글과 두 번의 개인 undo, 기존 Yjs13.6.33 업데이트·맵 ID 유지, map 교체 거부, null 보존, retention1·서버 재시작을 검사한다. 이 결과는 OS GUI 입력이나 모든 과거 손상 문서의 자동 변환을 뜻하지 않는다.
