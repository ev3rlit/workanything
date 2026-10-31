# CLI와 Agent Skills

작성 기준: 2026-10-21. 구현은 `crates/wa-cli/`, 공통 변경 타입은 `crates/wa-core/`, 재사용 절차는 `skills/`에 있다. 전체 완료 기준은 [TODO](../../TODO.md)이며 MCP는 이번 구현·완료 조건에서 제외한다. 명령의 존재, 통합 테스트와 실제 에이전트 검증을 구분한다.

## 실제 연결 경로와 비용

외부 에이전트는 사용자가 이미 가진 모델·계정으로 추론하고 `wa`를 실행한다. WorkAnything 전용 AI 구독·크레딧·token 중개 요금은 없다. 기본 문서 CLI는 모델 API를 호출하지 않는다. 선택 기능인 개인 장치의 `wa agent worker`만 사용자가 지정한 모델 endpoint 또는 기존 도구를 호출하며, 실패 시 유료 모델로 자동 전환하지 않는다. 외부 도구의 구독·API 요금·한도와 자체 서버 운영비는 별개다. AI 연결 없이 수동 편집·공동 작업을 사용한다.

```mermaid
flowchart LR
    Human[사용자] --> App[앱]
    Agent[기존 에이전트와 skills] --> CLI[wa CLI]
    App --> Server[자체 서버 인증과 문서 권한]
    CLI --> Server
    Server --> Core[wa-core 명령과 Yrs 문서]
    Core --> Store[영속 문서와 작업 이력]
    CLI --> Local[장치 설정과 workspace 연결]
```

서버가 영속 writer이며 CLI는 앱과 같은 REST 권한·Command 경로를 사용한다. CLI가 열린 앱의 문서 파일을 별도로 덮어쓰지 않는다. 서버 변경이 다른 참여자에게 실제로 전달되는 것은 협업 E2E에서 확인한다.

이전 초안의 로컬 IPC·닫힌 문서별 파일 writer 대신, 데스크톱 관리 서버가 열린 문서와 닫힌 문서를 모두 같은 데이터 디렉터리의 OS 독점 lock 아래 저장한다. GUI의 열림 여부가 별도 SQLite writer를 만들지 않는다. 아래 로컬 owner 경로는 이 잠금과 준비된 HTTP instance를 확인한 뒤 같은 Bearer·프로젝트 ACL·Command로 전달한다. CLI는 서버가 끊기면 실패하고 직접 DB를 열거나 오프라인 저장 성공을 주장하지 않는다. 앱의 CRDT 오프라인 복구는 별도 협업 경로다.

## 실행과 인증

개발 checkout에서는 `task cli -- --help`, 빌드 후에는 `target/debug/wa`를 실행한다. 일반 명령은 JSON envelope를 stdout에 출력한다. `--json`을 명시해도 같은 결과이며 `--help`·`--version`은 설명을 출력한다.

| 설정 | 동작 |
| --- | --- |
| `--server`, `WA_SERVER` | 자체 서버 URL. 기본 `http://127.0.0.1:4780` |
| `--local-owner <데이터 폴더>` | 장치의 잠금·0600 owner 기록·실제 HTTP instance 확인 후 해당 owner로 전달. `--server`/`WA_SERVER`와 함께 사용하지 않음 |
| `--token`, `WA_TOKEN` | Bearer 인증. 프로세스 인자 노출을 피하려면 환경변수·저장 인증정보 사용 |
| `--config <파일>` | 장치 설정 JSON |
| `WA_CONFIG_HOME` | `<폴더>/config.json` 사용 |
| 기본 설정 | `$XDG_CONFIG_HOME/workanything/config.json` 또는 `$HOME/.config/workanything/config.json`. 둘 다 없는 Windows에서는 `%LOCALAPPDATA%/workanything/config.json` |
| `--timeout` | HTTP 제한 시간 1~300초, 기본 30초 |

계정 생성은 `wa register --name <이름> --email <메일> --save`, 로그인은 `wa login --email <메일> --save`다. 비밀번호는 `WA_PASSWORD` 또는 `--password-stdin`으로 전달한다. 명령줄 비밀번호 인자는 제공하지 않는다. `--save`는 token을 장치 설정에 저장하고 결과에서 제외한다. 생략하면 호출자가 인증정보를 받을 수 있도록 token을 명시적으로 출력한다. 일반 명령과 오류는 token·비밀번호를 반복 출력하지 않는다. `wa logout`은 현재 서버의 해당 세션을 회수하고 장치 인증정보를 제거한다. 다른 로그인 세션은 유지한다. 성공 결과의 `remoteSession`은 revoked/alreadyInvalid/notPresent를 구분한다. 연결 실패 때도 로컬 인증정보를 제거하며 `LOGOUT_REMOTE_UNCONFIRMED` 오류의 details에 credentialsRemoved:true와 remoteSession:unconfirmed를 반환해 원격 회수까지 성공했다고 표현하지 않는다.

설정은 Unix에서 0600으로 만들며 권한이 더 넓은 기존 파일과 symlink를 읽지 않는다. 임시 파일과 rename으로 저장한다. 서버 URL의 userinfo·query·fragment와 자동 redirect를 허용하지 않는다. 원격 TLS·인증·배포는 서버 운영 지침을 따른다.

Windows의 일반 세션에는 `HOME`이 없을 수 있으므로 표준 라이브러리의 환경 경로 조회에 `LOCALAPPDATA` fallback을 추가했다. 기존 `--config`·`WA_CONFIG_HOME`·XDG·Git Bash `HOME` 설정을 먼저 사용해 저장된 인증정보 위치를 바꾸지 않으며 roaming `APPDATA`로 자동 전환하지 않는다. 경로 선택의 두 회귀 검사는 환경값을 주입해 macOS에서 실행한 논리 검사다. Windows 파일 ACL·ConPTY·native 실행 검증을 대신하지 않는다. 별도 실제 Task 등록 인자 왕복에서는 따옴표·한글·셸 기호와 `C:\Work\Board`의 역슬래시가 보존됐다. 이것도 현재 macOS Task 실행의 결과이며 Windows 셸 전체를 검증했다고 확대하지 않는다.

## 구현한 명령

ID는 생성·목록 응답에서 얻는다. 제목·배열 순서와 구분한다. 실제 API 응답은 성공 envelope의 `result`에 있다.

| 명령 | 결과와 부수 효과 |
| --- | --- |
| `wa capabilities` | 서버의 capability 조회 |
| `wa owner status --data-dir <데이터 폴더>` | DB를 열지 않고 실제 잠금·준비된 instance·로컬 endpoint 상태 확인 |
| `wa project list/create/rename/delete` | 접근 가능한 프로젝트·role 조회, 생성·이름 변경·삭제 |
| `wa project members <id>` | 프로젝트 멤버 조회 |
| `wa project member <id> --email <메일> --role <role>` | admin/editor/viewer/none; none은 권한 회수 |
| `wa canvas list --project <id>` | 프로젝트의 여러 캔버스 조회 |
| `wa canvas create --project <id> --title <제목>` | 캔버스 생성 |
| `wa canvas show/rename/history/delete <id>` | 상태·이름 변경·서버 작성 이력·삭제 |
| `wa object create --canvas <id> --input <object.json>` | 공통 Object 생성 |
| `wa object patch <id> --canvas <id> --input <changes.json>` | 허용 필드 변경 |
| `wa object delete <id> --canvas <id>` | 삭제 |
| `wa object text-insert <id> --canvas <id> --index <n> --text <문자열>` | CRDT 본문 삽입 |
| `wa object text-delete <id> --canvas <id> --index <n> --length <n>` | CRDT 본문 삭제 |
| `wa apply --canvas <id> --input <batch.json>` | 공통 Command 원자적 적용 |
| `wa context --canvas <id>` | CRDT 원본을 제외한 제한 문맥 조회 |
| `wa export --canvas <id> [--output <파일>]` | 현재 state·objects·schemaVersion JSON 내보내기 |
| `wa workspace attach/status/list/detach` | 장치 전용 작업 공간 연결 |
| `wa skill register/list/show/remove` | 장치 전용 SKILL.md 등록·본문 조회 |
| `wa plugin list/install --input <manifest.json>` | 자체 서버의 선언형 오브젝트 확장 조회·설치 |

정확한 필수 인자는 각 명령의 `--help`를 확인한다. `context`는 `--ids id1,id2`, `--kind`, `--query`, `--unresolved`, `--limit`를 지원한다. 권한 확인한 캔버스에서 필요한 오브젝트·소스 참조·열린 의견을 필터링하고 revision을 반환한다. CRDT 원본 `state`는 모델 문맥 결과에서 제외한다.

파일 입력의 `--input -`는 stdin JSON을 읽는다. `export --output`은 기존 파일을 덮어쓰지 않으며 `--force`를 명시해야 한다. Unix 출력 파일은 0600으로 만들고 원자적으로 게시하며, 결과의 `file`에 경로·바이트 수·SHA-256을 반환한다. 이 CLI의 export는 JSON이며 렌더링 PNG·PDF export를 구현했다는 뜻은 아니다.

## 공통 변경과 재시도

`apply`는 `wa_core::Command`를 deserialize해 앱과 같은 서버 endpoint에 전달한다. 오브젝트 편의 명령도 동일한 타입을 생성한다. 버전은 숫자 1이다.

```json
{
  "protocolVersion": 1,
  "schemaVersion": 1,
  "idempotencyKey": "feature-login-01",
  "expectedRevision": "revision-from-context",
  "operations": [
    {
      "type": "create",
      "object": {
        "id": "caller-generated-uuid",
        "kind": "markdown",
        "title": "로그인 인수 조건",
        "x": 80,
        "y": 80,
        "width": 480,
        "height": 360,
        "text": "성공 조건과 미결정 사항",
        "data": { "relatedIds": [] }
      }
    }
  ]
}
```

필수 Object 필드는 `id/kind/x/y/width/height`다. `title/z/color/parentId/text/data/contentVersion`은 기본값 또는 명시한 값을 쓴다. `patch`는 `title/x/y/width/height/z/color/parentId/data`를 허용한다. 본문은 `textInsert/textDelete`로 변경하며 index·length는 UTF-16 code unit이다. 이모지 surrogate pair 내부 경계는 실패한다. CLI의 `data` patch는 원하는 전체 data를 전달하며 서버는 개별 shared map 키를 갱신하므로 필요한 기존 anchor·주석도 보존해서 요청해야 한다.

편의 명령은 `--expected-revision`·`--idempotency-key`를 지원한다. key 생략 시 UUID를 생성하지만 성공 여부가 불명확한 재전송을 준비하는 호출자는 key를 미리 생성·보존해야 한다. batch JSON은 key를 명시한다. 성공에는 사용한 `idempotencyKey`도 반환한다.

```json
{
  "protocolVersion": 1,
  "requestId": "cli-request-uuid",
  "ok": true,
  "result": {
    "ok": true,
    "revision": "new-revision",
    "objects": [],
    "replayed": false,
    "idempotencyKey": "feature-login-01",
    "storage": {
      "server": { "status": "committed", "revision": "new-revision", "policy": "sqlite-transaction+synchronous-FULL" },
      "device": { "status": "not-observed", "scope": "caller-owned-local-storage" },
      "peerDisplay": { "status": "not-observed", "waited": false, "scope": "participant-application-and-display" }
    }
  }
}
```

`storage`는 HTTP 명령 응답과 앱의 WebSocket ACK가 사용하는 같은 서버 receipt다. `server.committed`는 해당 revision의 SQLite transaction이 commit되었음을 뜻한다. 요청·결과 receipt와 문서 변경을 함께 commit하며, 기기의 IndexedDB 저장이나 다른 참여자의 화면 표시는 기다리거나 추정하지 않는다. 앱은 기기 저장 barrier와 참여자의 적용 회신을 별도로 표시한다. CLI는 두 상태를 관측하지 않았다고 명시한다. 이 응답은 하드웨어 전원 차단 내구성이나 현재 최신 revision의 확인서가 아니다.

같은 key·payload의 재생 응답은 이후 편집·다른 참여자의 재접속 뒤에도 원래 revision과 `storage`를 유지한다. 예전 binary가 저장한 receipt에 해당 필드가 없으면 저장된 revision으로 같은 경계를 덧붙인다. `export --output`은 별도 파일 작업이므로 `storage.server.status=read-existing-revision`, `device.status=file-written`과 파일 hash를 반환하며 peer 상태는 계속 `not-observed`다. [실제 CLI·두 앱·오프라인 상대·ACK·receipt 재생·0600 파일 검증](evidence/2026-10-21-storage-integrity.json)을 근거로 한다.

오류는 같은 envelope의 `ok:false,error:{code,message,details}`다. mutation 오류의 details에는 재시도를 위한 canvasId·idempotencyKey를 담고 그 외는 null이다. 잘못된 인자도 JSON으로 반환하고 token이 포함될 수 있는 인자 원문을 반복 출력하지 않는다.

| exit | 의미 |
| --- | --- |
| 0 | 성공 또는 help/version |
| 1 | 서버의 기타 오류·로컬 파일 실패 |
| 2 | 인자·JSON·서버 validation 실패 |
| 3 | 인증 누락·실패·권한 거부 |
| 4 | revision·idempotency 충돌 |
| 5 | 네트워크·timeout·JSON이 아닌 응답 |

`REVISION_CONFLICT`는 재조회 후 다른 참여자의 변경과 의도를 비교해 새 요청을 만든다. revision만 바꿔 강제 재시도하지 않는다. `IDEMPOTENCY_CONFLICT`에서 key만 바꿔 중복 적용하지 않는다. 연결 단절로 성공 여부를 모르면 같은 key·payload를 재전송한다. CLI는 자동 retry하지 않는다. 서버 저장 commit과 idempotency 응답은 실제 서버 통합 검증으로 확인한다. 쓰기 뒤 `context`로 대상 ID·상태를 확인하고 다른 참여자 수신·개인 undo는 협업 E2E로 구분한다.

저장된 문서가 해석되지 않으면 서버는 `DOCUMENT_CORRUPT`로 읽기·변경을 거부하며, SQLite 자체를 읽을 수 없으면 `DATABASE_CORRUPT`로 구분한다. CLI는 서버 오류를 같은 JSON envelope로 전달하고 종료 코드1을 반환한다. 잘못된 사용자 입력의 validation 실패와 구분하며 원본을 빈 문서로 대체하지 않는다. 운영자는 서버를 정지한 뒤 `WA_DATA_DIR=/absolute/path/data task diagnose`로 검사한다. [읽기 전용 진단·원본 보존·새 디렉터리 복구 절차](../../deploy/README.md#손상-진단과-원본-보존)를 따른다. CLI·운영 명령의 JSON은 stdout, 로그와 실행 진단은 stderr를 사용한다.

## 장치 작업 공간과 skill

외부 에이전트용 배포 진입점은 [workanything](../../skills/workanything/SKILL.md)이며 `npx skills add https://github.com/ev3rlit/workanything --skill workanything -g`로 설치한다. 상대 참조를 자체 폴더에 보관한다. [설치·Pack 범위](../development/install-skills.md)와 아래 장치 원문 등록을 구분한다.

`workspace attach --canvas <id> --workspace <논리-id> --path <경로>`는 서버의 캔버스 접근을 확인하고 경로를 canonicalize해 장치 설정에만 저장한다. 일반 checkout과 기존 Git worktree를 연결한다. 프로세스 실행·저장소 변경·worktree 생성·서버 공개는 수행하지 않는다.

`workspace status`는 실제 경로 존재와 읽기 전용 `git rev-parse`로 source revision·repository root·common git dir을 확인한다. Git 저장소가 아니면 null이다. `detach`는 binding만 제거한다. 공유할 정보는 논리 workspace ID·저장소 식별자·상대 파일 경로·선택 revision이며 절대 경로·포트·PID·환경변수·token은 공유 문서에 저장하지 않는다. workspace 명령은 공유 mutation을 보내지 않는다. 실행 preview의 freshness·실행 권한·원격 접속은 이 binding으로 검증되지 않는다.

`wa skill register --name <이름> --path <SKILL.md>`는 실제 파일의 절대 경로를 장치에 등록한다. `skill list/show/remove`는 목록·본문·등록 제거다. 등록해도 실행·삭제·네트워크 권한이 추가되지 않는다. 외부 에이전트 skill 폴더에 다음 폴더를 복사하거나 에이전트가 직접 SKILL.md를 읽게 할 수 있다. CLI 등록만으로 외부 에이전트 자동 발견 설정을 바꾸지는 않는다.

| Skill | 실제 절차 |
| --- | --- |
| [plan-feature](../../skills/plan-feature/SKILL.md) | 프로젝트·캔버스 검색 → 필요한 문맥·revision → 요청 범위 기획 batch → 생성 ID 재조회 |
| [review-frame](../../skills/review-frame/SKILL.md) | 대상·열린 의견 → 사실·판단·미확인 구분 → 요청한 revision 연결 댓글·확인 |
| [link-workspace](../../skills/link-workspace/SKILL.md) | 캔버스 권한 → 사용자 경로 장치 연결 → 실제 경로·Git revision 확인 |

## 선택 실행 호스트

운영자가 `task server -- --workspace-root <전용-작업-루트>`를 지정했을 때만 터미널·파일 DB·Git 기능을 켠다. 기본값은 꺼짐이다. `wa runtime host` 또는 인증된 `GET /api/runtime`에서 enabled·hostId·현재 PATH에서 찾은 shell·출력/시간 제한을 확인한다. 실행 root·PID·DB 파일 경로는 일반 capability나 공유 문서 응답에 포함하지 않는다.

이 root 검사는 API가 선택하는 작업 디렉터리·DB 파일·Git metadata의 canonical 경로를 제한한다. root 밖 경로, `..` 탈출과 symlink 탈출을 거부하고 Git worktree의 gitdir·commondir도 검사한다. **PTY는 운영체제 sandbox가 아니다.** 실행 담당자는 서버 계정의 shell 권한으로 명령을 실행할 수 있다. 실행 host 연결·프로세스 생성·관리의 아래 admin은 **global 서버 관리자와 해당 프로젝트 관리자 권한을 모두 가진 계정**이다. 공개 가입 후 자기 프로젝트를 만든 계정은 host 실행 권한을 얻지 않는다. 신뢰하는 운영자가 세션별 입력 담당자나 DB 조회자를 명시적으로 지정한 뒤에는 해당 담당자의 문서 역할·세션 권한을 검사한다. HTML 서버 가져오기와 HTTP 실행도 global 서버 관리자 권한을 추가로 요구한다. 더 강한 격리가 필요하면 별도 OS·컨테이너 경계 안에서 서버를 운영한다. 이를 OS 격리 완료로 집계하지 않는다.

로컬 `wa workspace attach`와 `wa runtime workspace attach`는 서로 다른 장치의 연결이다. 전자는 CLI를 실행한 장치 설정, 후자는 서버 실행 host의 메모리에만 등록한다. 서버 재시작 시 hostId가 바뀌고 runtime binding·세션·쿼리 job은 다시 연결해야 한다. 종료된 세션 ID 조회는 `RUNTIME_DISCONNECTED`를 반환한다. 공유 문서와 선택해 저장한 결과 snapshot은 일반 문서 저장·백업 계약을 따른다. 외부 SQLite 원본 파일과 runtime 세션은 문서 백업에 자동 포함되지 않는다.

| CLI | 계약 |
| --- | --- |
| `wa runtime workspace attach --canvas <id> --workspace <논리-id> --path <서버-경로>` | 서버 관리자이면서 프로젝트 admin인 운영자가 root 안 기존 디렉터리 연결. list는 경로 없는 논리 ID 반환 |
| `wa runtime terminal create --canvas <id> --workspace <id> [--shell bash]` | admin만 생성. shell 환경은 PATH·OS 실행 필수 값과 TERM·LANG만 허용하고 일반 서버 자격증명 환경은 상속하지 않음 |
| `wa runtime terminal list/show <세션-id> --canvas <id>` | 캔버스 읽기 권한으로 관찰. show는 `--after <byte-offset> --observer <장치-id>` 지원 |
| `wa runtime terminal input <id> --canvas <id> --text <문자열>` | 현재 inputOwner이며 editor/admin인 사용자만 입력 |
| `wa runtime terminal control <id> --canvas <id> --user <사용자-id>` | admin이 editor/admin에게 입력 담당자 이전 |
| `wa runtime terminal resize/stop <id> --canvas <id>` | 크기 1~500. 입력 담당자 resize·stop, admin stop |
| `wa runtime database attach --canvas <id> --database <id> --workspace <id> --path <상대-DB-파일>` | admin이 SQLite를 read-only 연결. 문서에 경로를 기록하지 않음 |
| `wa runtime database schema/rows <id> --canvas <id>` | 연결 소유자 또는 별도 읽기 권한 사용자만 조회. rows는 table·sort·descending·filter-column/filter-value·limit·offset |
| `wa runtime database access <id> --canvas <id> --user <id> --allow=true` | admin이 DB별 조회 권한 부여. false는 회수 |
| `wa runtime database query <id> --canvas <id> --input <query.json>` | `{sql,params?,limit?,timeoutMs?}`로 비동기 read-only job 생성 |
| `wa runtime job show/cancel <job-id> --canvas <id>` | 쿼리 작성자만 결과·취소. 문서와 DB 권한 회수 후 결과 재조회 거부 |
| `wa runtime database list/detach` | 연결 목록·연결 제거. 원본 DB를 삭제하지 않음 |
| `wa runtime git --canvas <id> --workspace <id> --view status` | 고정 Git CLI의 status/log/branches/diff. diff revision은 HEAD 또는 commit hash만 허용 |

터미널은 portable-pty 0.9.0의 실제 OS PTY를 재사용한다. 출력은 세션별 256KiB ring buffer와 byte offset·truncated로 재접속하며 base64로 전달한다. 관찰자 수는 사용자·장치별 최근 30초 poll을 집계한다. 최대 32세션, 10분 무활동 시 종료, 20분 뒤 메모리에서 제거한다. 캔버스 권한은 poll·input·resize·control·stop마다 확인한다. macOS의 bash에서 생성·printf 실행·resize·입력 담당자 이전·권한 회수·stop을 검사했다. Windows cmd/PowerShell은 host PATH 존재 여부로 노출하지만 Windows PTY 실행 검증은 아직 하지 않았다.

SQLite는 rusqlite의 READ_ONLY·query_only·authorizer·progress_handler와 자원 제한을 사용한다. 쓰기·ATTACH·PRAGMA·확장 로딩은 거부한다. rows의 식별자는 실제 schema에 있는 열인지 검사하고 값 필터는 parameter로 전달한다. 임의 SQL 파라미터도 bind하며 최대 500행·1MiB·5초, 64개 보관 job으로 제한한다. 쿼리 취소와 deadline은 SQLite progress callback으로 실행 중 중단한다. schema·rows·job 결과를 공유 문서에 자동 저장하지 않는다. 필요한 결과만 사용자가 명시적으로 Object snapshot으로 기록한다.

Git은 설치된 공식 CLI의 고정 읽기 명령과 argument array를 사용한다. 셸 문자열 보간·임의 Git 명령 인자는 받지 않는다. diff의 external diff·textconv를 끄고 status의 저장소 clean/process callback도 비활성화한다. 필터에 의존하는 정규화 차이는 상태 표시에서 다르게 보일 수 있다. 선택 결과는 1MiB·5초로 제한한다. 일반 checkout과 기존 worktree에서 실제 commit·log·diff, status 조회가 저장소 filter를 실행하지 않는 회귀 검사를 수행했다. runtime 응답은 작업 결과이며 문서 오브젝트에 선택한 source revision·snapshot을 저장하는 작업은 공통 Command로 별도 수행한다.

`crates/wa-server/src/runtime.rs`·`runtime_tests.rs`의 8개 검사가 기본 비활성·root/symlink 차단, SQLite 읽기·정렬·필터·위험 SQL 거부·timeout·취소, 실제 PTY와 Git worktree, HTTP 인증·관찰/입력 소유권·권한 회수·공유 문서 불변을 검증한다. `task test`에서 통과했으며 화면 UI와 원격 두 장치의 실행 host 사용은 별도 E2E로 판단한다. portable-pty의 API 근거는 [공식 Rust 문서](https://docs.rs/portable-pty/0.9.0/portable_pty/)다. 라이브러리는 MIT 선언이며 실제 dependency resolution은 Cargo.lock에 고정한다.

## 코드 블록 직접 실행 — 현재 구현

일반 `Script` 오브젝트의 생성·변환과 별개다. `code` 오브젝트의 현재 본문을 고정해 **운영자가 켠 신뢰 실행 host의 별도 프로세스**에서 실행한다. 모델 호출·구독·자동 설치는 없으며 Node·Python3·Bash가 해당 서버에 실제 설치돼 있어야 한다. `wa runtime code capabilities`는 언어별 감지 결과, opt-in·현재 서버 관리자 여부·프로세스 종료 조건과 미지원 OS를 반환한다. GUI에서 JavaScript를 평가하거나 CLI에 renderer가 생기는 기능이 아니다.

실행에는 global 서버 관리자와 프로젝트 관리자 권한, 기존 runtime에 연결한 canonical 작업 공간이 모두 필요하다. `preview`는 object ID·명시 언어·작업 공간·전체 문서 revision·제한 시간을 고정한다. 앱은 원문을 보여 주고 별도 확인 후에만 시작한다. digest·expectedRevision 불일치와 검토 뒤 연결한 작업 공간의 변경은 거부한다. 한 검토는 한 번만 실행하며 실패·중지·재시작·권한 재부여로 자동 재호출하지 않는다.

| CLI | 실제 동작 |
| --- | --- |
| `wa runtime code capabilities` | 서버의 opt-in·설치 언어·현재 operator 조건 조회 |
| `preview --canvas <id> --object <code-id> --workspace <logical-id> --language javascript\|python\|bash --expected-revision <revision> --timeout-ms 10000` | 개인 고정 소스·digest와 run ID 조회. 아직 실행하지 않음 |
| `start <run-id> --canvas <id> --expected-revision <revision> --digest <digest> --confirm` | 확인한 소스만 한 번 실행 |
| `show <run-id> --canvas <id> --output <새 파일>` | 개인 상태·stdout·stderr·종료 코드 조회와 실제0600 JSON 파일 저장 |
| `cancel <run-id> --canvas <id>` | 자기 실행 중지. 프로젝트 권한을 잃어도 자기 취소 요청 가능 |
| `publish <run-id> --canvas <id> --expected-revision <현재 revision> --idempotency-key <key> --confirm` | 확인한 결과와 소스 원문을 새 공유 JSON 오브젝트로 고정 |

표의 하위 명령에는 모두 `wa runtime code` 접두어를 붙인다. HTTP 경로는 `GET /api/runtime/code`, `POST /api/canvases/{canvas}/runtime/code/preview`, `GET .../{run}`, `POST .../{run}/start|cancel|publish`다. 서버는 현재 ACL로 개인 소스·결과를 조회하며 다른 계정의 run을 노출하지 않는다. 원본 code 본문·문서 revision은 실행만으로 바뀌지 않는다. 개인 기록은 메모리의10분 수명이며 재시작하면 disconnected로 응답한다. 명시적으로 공유한 결과만 공통 CRDT·권한·원자 command·broadcast·개인 undo·백업 계약에 들어간다. `data.codeExecution.namespace:"workanything.code-execution.v1"`에 source ID/revision·digest·언어·상태·실행자를 기록하며 출력 자체는 JSON 본문이다. 이후 사용자의 명시적 문서 편집까지 막는 불변 저장소라는 뜻은 아니다.

소스는 최대64KiB, stdout/stderr 원본 합계64KiB, 기본10초·허용1~30초다. 잘못된 UTF-8 출력은 표시할 때 대체 문자로 바꾼다. host4개·사용자2개의 동시 실행과 개인16개·전체256개 기록을 제한한다. 실행 파일은 고정 언어 목록에서 찾고 argv로만 전달한다. 개인 임시 폴더와0600 소스 파일을 사용하고 환경을 지워 WorkAnything token·다른 host secret을 상속하지 않는다. 최소 PATH·개인 임시 HOME/TMPDIR만 사용한다. Bash guardian은 설치된 도구로 고정한 수명 관리 절차만 수행하며 사용자 소스를 shell 문자열에 보간하지 않는다. Rust가 멈춰도 독립 deadline으로, Rust가 죽으면 부모 pipe EOF로 자기 Unix process group을 종료한다. 취소·권한 회수에는 그 그룹에만 nix killpg를 사용하고 정상 완료 때 남은 배경 자식도 정리한다.

이것은 OS sandbox가 아니다. 신뢰하는 운영자의 코드는 서버 계정으로 파일·네트워크에 접근할 수 있고, 의도적으로 다른 세션·프로세스 그룹으로 탈출하는 프로그램을 격리했다고 주장하지 않는다. 중지는 이후 실행을 멈추며 이미 발생한 파일·네트워크 효과를 되돌리지 않는다. 문서 undo가 되돌리는 것은 명시적으로 고정한 공유 결과다. Windows는 프로세스 트리 종료를 검증하기 전까지 실행 미지원으로 반환한다. 별도 강한 격리가 필요하면 운영자가 host 자체를 컨테이너/VM으로 운영한다. SQL은 기존 DB 오브젝트의 읽기 전용 편집기와 SQLite authorizer·취소 경로를 사용하며 코드 실행으로 DB 쓰기를 지원한다고 일반화하지 않는다.

일반 구현은 기존 Rust std::process·thread·time, serde JSON·SHA-256과 runtime의 canonical/ACL helper를 재사용했다. 이미 CLI에 잠긴 tempfile3.27.0(MIT/Apache-2.0, MSRV1.63), nix0.28.0(MIT, MSRV1.69)의 signal/process feature만 서버에 직접 연결했고 실제 Rust1.88 빌드로 확인했다. 새 실행 엔진·임의 shell 파서·DB writer를 만들지 않았다. [실제11경로](evidence/2026-10-21-code-execution.json)는 세 언어·두 앱·CLI·private/shared·취소·실패·권한 회수·서버SIGSTOP/SIGKILL을 통과했고 [SQL 기존 근거](evidence/2026-10-21-runtime-ui.json)와 구분한다.

## 확장 패키지와 renderer 계약

확장 패키지는 서버 범위의 공유 자료이며 설치한 계정이 같은 plugin ID의 버전과 활성 상태를 관리한다. 프로젝트 문서의 조회·변경 권한과 구분한다. `packageVersion`은 SemVer 패키지 버전, `hostApiVersion: 1`은 호스트 연결 계약, `schemaVersion`은 해당 오브젝트 콘텐츠 버전이다. 이전 `version` 필드는 packageVersion의 호환 alias로 유지한다. 새 문서 오브젝트는 `kind: "plugin:<id>"`, `contentVersion`, `data.pluginVersion`으로 패키지를 고정한다. `data.pluginId/pluginVersion`은 예약 metadata이며 dataSchema 검증에서 제외한다.

같은 ID의 여러 버전을 설치할 수 있으며 동일 packageVersion의 manifest·코드·자산은 불변이다. 설치·활성화만으로 기존 오브젝트를 새 schema로 바꾸지 않는다. 추천 삽입 버전은 활성 패키지의 SemVer 순서로 정하고 기존 오브젝트의 pin과 구분한다. 이전 미지정 pin 문서는 최초 설치된 호환 schema를 기준으로 읽으며 해당 패키지가 비활성화되면 새 버전으로 자동 전환하지 않는다. 명시적 migration으로 pin을 정할 수 있다.

| 명령 | 동작 |
| --- | --- |
| `wa plugin list` | 활성 versions와 전체 packages의 installed·enabled·owner·recommended 조회 |
| `wa plugin install --input <package.json>` | manifest와 source assets 설치. 보관된 같은 패키지는 재설치 |
| `wa plugin info <id> --version <버전>` | 버전·호환 상태 조회 |
| `wa plugin enable/disable/uninstall <id> --version <버전>` | 소유자가 활성 상태 변경. uninstall은 문서 원본과 보관 패키지·자산을 삭제하지 않음 |
| `wa plugin export <id> --version <버전> --output <파일>` | SHA-256과 source assets를 포함한 portable JSON 패키지 저장 |
| `wa plugin migration-preview --canvas <id> --plugin <id> --target-version <버전> --output <plan.json>` | 변환 diff와 expectedRevision을 가진 command 생성. 문서 변경 없음 |
| `wa plugin migration-apply --canvas <id> --input <plan.json>` | 검토한 migrate operation을 공통 명령 endpoint로 원자적으로 적용 |

설정 화면의 확장 관리에서도 버전별 활성·제거·패키지 저장, 캔버스 변환 검토·적용을 제공한다. 미설치·비활성·알 수 없는 콘텐츠 버전은 renderer를 실행하지 않고 원본 데이터를 표시한다. geometry·제목·레이어 조작과 삭제는 계속 가능하며 새 opaque 오브젝트의 import와 삭제 undo는 원본을 보존한다. 기존 미지원 오브젝트의 payload를 임의로 고치는 것은 서버에서 거부한다.

`dataSchema`는 [jsonschema](https://docs.rs/jsonschema/0.33.0/jsonschema/)의 Draft 2020-12 검증을 사용한다. 외부 HTTP·파일 resolver feature를 켜지 않고 로컬 ref만 받으며 Rust regex 엔진이 지원하는 pattern으로 제한한다. schema 128KiB·중첩 64단계, manifest metadata 512KiB, 자산은 파일당 1MiB·패키지당 8MiB·32개로 제한한다. 잘못된 schema·자산 경로·checksum은 설치하지 않는다. 자산 bytes·상태·원본 manifest는 SQLite에 보관되어 서버 백업·복원에 포함된다.

마이그레이션은 target 패키지에 선언한 `migrations: [{from,to,patch}]`와 [JSON Patch](https://docs.rs/json-patch/4.2.0/json_patch/)를 사용한다. 한 원본 schema의 다음 경로는 하나로 제한해 결정성을 유지한다. 원본 payload의 복사본에 RFC 6902 patch를 적용하고 target dataSchema를 검증한 뒤 `migrate` operation을 만든다. fromVersion·fromPackageVersion·expectedRevision을 검사하고 기존 명령의 권한·idempotency·저장 transaction을 재사용한다. 변환 실패 시 다른 batch 변경까지 확정하지 않는다. 패키지 설치나 외부 실행을 이 문서 transaction에 섞지 않는다.

GUI는 현재 사용자가 CLI·호스트 연결로 확정한 서버 command도 별도 undo origin으로 추적한다. migration undo는 실제 저장 이력의 payload로 복원하며 다른 참여자의 geometry·제목·본문을 보존한다. 이후 다른 참여자가 같은 콘텐츠 payload를 바꿨다면 과거 schema를 무조건 덮어쓰지 않고 재검토 오류를 반환한다. 새 JSON `data`의 object는 재귀적인 Y.Map으로 저장하고 개별 키를 갱신한다. 배열은 하나의 값이며 renderer의 전체 payload patch는 revision 사전 조건으로 동시 변경을 확인한다.

HTML/JS renderer는 두 겹의 `sandbox="allow-scripts"` opaque iframe을 사용한다. 소유 wrapper의 frame-src 정책과 renderer CSP로 parent DOM·저장소·외부 fetch·이미지·탐색을 제한한다. 인증 token·개인 설정·서버 환경변수는 frame에 전달하지 않는다. host 연결은 nonce·window source·origin과 요청 schema를 확인하고 선택 오브젝트의 read·data patch·자기 패키지 asset만 제공한다. patch는 선언된 document.write·실제 문서 role·online 상태·expectedRevision을 모두 확인한다. 파일·네트워크·프로세스·runtime 권한은 부여하지 않는다.

frame 요청은 64KiB·초당 20개, 응답은 3MiB, 재전송 기록은 256개로 제한한다. 이는 연결 요청 제한이며 임의 JavaScript의 CPU·메모리 hard limit이나 OS 프로세스 격리를 보증하지 않는다. iframe 자체가 차단된 탐색으로 error document가 되는 경우도 원본 문서 데이터와 host 권한은 유지한다. 일반 선언형 필드 renderer와 원본 fallback을 계속 제공한다.

실제로 설치해 사용할 예제는 [counter-v1.json](../../crates/wa-server/tests/fixtures/counter-v1.json)과 [counter-v2.json](../../crates/wa-server/tests/fixtures/counter-v2.json)이다. 전자는 document 연결을 사용하는 협업 카운터이며 후자는 count를 total로 옮기는 명시적 migration을 포함한다. `plugins_tests.rs`는 잘못된 schema·권한·migration 원자성·다인 payload·이력 복원·제거 후 복구·자산 backup/restore를 검사한다. `extensions-sandbox.e2e.ts`의 실제 Chromium에서 DOM·저장소 접근과 외부 요청 차단을 확인했다. 전체 lifecycle·두 사용자 renderer·CLI·GUI undo 검증은 `extensions-lifecycle.e2e.ts`와 각 실행의 고유 artifacts에 기록한다.

최종 [확장 실행 결과](evidence/2026-10-21-extensions-initial-browser.json)의 두 브라우저 검사가 통과했다. 실제 두 사용자와 Rust CLI의 편집·migration 검토/적용·개인 undo·제거 후 geometry 편집/삭제/복구·portable export/reinstall·viewer 변경 거부를 실행했다. [보관 화면](../screenshots/product-extensions-2026-10-21/README.md)과 [요약](evidence/2026-10-21-extensions-initial-summary.json)을 함께 확인한다. 원본(로컬 전용)은 `.analysis/product-tests/runs/2026-10-21T01-01-36-280Z-4145-bfa5085e/results.json`·`.analysis/product-tests/runs/2026-10-21T01-01-36-280Z-4145-bfa5085e/extension-summary.json`이며 공개 사본과 같은 bytes다. 첫 실행에서 발견한 기본값 전달 누락과 글로벌 metadata WebSocket event 필터 문제는 수정 후 같은 흐름으로 재검증했다.

## 운영 CLI와 초대

`wa identity config`는 OIDC 활성 여부와 공개 가입 정책만 읽는다. `wa admin users/user/projects/member`, `wa admin invite list/create/revoke`, `wa admin settings`는 global server admin의 Bearer 권한을 사용한다. 문서 owner·프로젝트 admin이라는 이유만으로 서버 관리 권한이 생기지 않는다. 정확한 옵션은 각 명령의 help에서 확인한다.

초대 생성 결과에서만 일회성 token을 명시적으로 출력하고 일반 목록에는 포함하지 않는다. 가입은 `wa register --invite <token>` 또는 `WA_INVITE`를 지원하며 프로세스 목록 노출을 피하려면 환경변수를 사용한다. 초대·OIDC provider secret을 문서나 장치 workspace에 저장하지 않는다. 비밀번호와 로그인 credential 저장은 위 기존 인증 계약을 따른다.

조직 로그인 계정은 WorkAnything의 **개인 CLI token**을 발급해 기존 외부 도구에 전달할 수 있다. `wa identity token create --label <이름> --ttl-hours <시간>`은 원문을 한 번 출력하고 `list`는 fingerprint·만료 시각만 표시한다. 기본 수명은 168시간, 허용 범위는 1~720시간이며 `revoke <id>`는 본인의 token만 회수한다. provider의 access/refresh token을 CLI용으로 노출하지 않는다. 일반 사용자·프로젝트 ACL·계정 비활성화가 그대로 적용된다.

`wa login-token --token-stdin`은 입력된 WorkAnything token으로 현재 서버 `/api/me`를 확인한 뒤 0600 장치 설정에 저장하며 원문을 출력하지 않는다. `WA_TOKEN`으로 직접 실행하는 경로도 유지한다. token의 command line 인자 노출이나 브라우저 저장소에서 session token을 수동 추출하는 작업 없이 연결할 수 있다. CLI logout은 해당 개인 token 세션도 회수하며 서버의 목록 metadata가 함께 제거된다. 실제 CLI 계약 검사는 stdin 검증·서버별 저장·원문 비출력·발급/목록/회수를 다루고, `history-snapshots.e2e.ts`는 실제 서버에서 개인 token 발급→stdin 저장→조회→logout/명시적 회수와 원격 연결 실패를 실행한다. 실제 IdP 로그인 자체의 증거는 별도 identity 검증 기록과 구분한다.

## 공동 검토·버전 복원·고정 공유

공통 주석·투표는 `data.review.namespace: "workanything.review.v1"`, `votes: {사용자ID: 선택지ID}`, `comments: {의견ID: {id,authorId,authorName,text,anchor,createdAt}}`를 사용한다. 새 오브젝트의 빈 map도 미리 shared Y.Map으로 생성해 두 참여자의 첫 입력이 같은 map identity를 사용하게 한다. 앱은 자신의 표와 의견을 개별 키로 고치고 코어의 create·patch·migrate·restore도 같은 재귀 map 갱신을 사용한다. 서버는 다른 참여자의 표 변경과 의견 수정·삭제를 거부하고 새 의견의 작성 ID·이름을 인증 계정과 대조한다. 의견 ID의 작성 정보는 별도 SQLite 기록으로 보존한다. 전체 오브젝트의 삭제는 일반 편집 권한을 따르며 다른 사람의 의견을 포함한 재생성은 서버 이력의 정확한 review 원형에 한해 허용한다.

`review.imported`는 작성자가 검증되지 않은 가져오기 원문이며 읽기 전용으로 보관한다. 외부 문서의 공식 namespace도 import 경계에서 이 원문으로 옮기고 활성 표·의견은 비운다. marker가 없는 기존 `data.review`는 확장 고유 payload일 수 있으므로 공통 데이터로 추측하거나 바꾸지 않는다. 새 확장 manifest의 최상위 review schema·field·defaults 충돌은 설치를 거부한다. schema 조합과 로컬 ref도 검사한다. 이미 저장된 충돌 패키지와 미설치 payload는 원형을 보존하며, 보관된 기존 패키지는 해당 패키지의 정확한 export 원본으로만 재설치한다. 정확한 namespace가 있는 공통 review만 확장 payload 검증·migration에서 분리하며 변환 중 현재 review를 유지한다.

`wa history list --canvas <id>`와 `show --canvas <id> <revision>`은 최대 최근 100개의 durable 이력과 객체 내용을 읽는다. actor·이름·저장 시각·이유를 이력에 연결한다. `preview --canvas <id> <revision> --reason <이유> --output <plan.json>`은 현재 버전과 대상의 JSON Patch diff, expectedRevision, 미확인 restore command를 저장한다. `restore --canvas <id> --input <plan.json> --confirm`은 프로젝트 관리자가 검토한 단독 명령만 기존 commands endpoint로 적용한다. 서버가 보관 이력에서 대상을 읽고 현재 Yrs 문서에 새 map/text 변경을 생성한다. 오래된 CRDT bytes를 교체하지 않아 연결 중인 사용자의 과거 상태를 다시 받아도 복원이 사라지지 않는다. 실패·오래된 preview·지원하지 않는 확장 schema는 batch 전체를 확정하지 않는다. 사용자가 요청한 복원 이유는 새 이력에 저장된다.

관리자의 복원도 일반 command origin으로 앱의 개인 undo에 들어간다. 검토 작성권한을 우회하는 임의 과거 변경과 구분하기 위해 서버는 확인된 복원의 review 전후 값을 같은 저장 transaction에 기록한다. 현재도 프로젝트 관리자 권한이 있는 복원자만 그 기록의 동일한 개별 항목 전이를 undo/redo할 수 있다. 이후 다른 참여자가 같은 의견을 바꿨다면 덮어쓰는 대신 거부하며 독립적으로 새로 추가한 의견은 유지한다.

`wa snapshot publish --canvas <id> --visibility members|ticket`은 자체 서버에 문서와 참조 첨부의 고정 generation을 만든다. `update <id> --expected-generation <n>`은 새 generation을 추가하며 이전 URL의 내용은 불변이다. `list`, `view <id> --generation <n>`, `download ... --output <파일>`, `revoke <id>`, `rotate-ticket <id>`를 제공한다. 생성·갱신·회수는 프로젝트 관리자 권한을 사용한다. members 공유는 읽을 때마다 현재 프로젝트 ACL을 검사한다. ticket은 고정 내용의 읽기 권한만 부여하며 live 문서 조회·변경이나 계정 인증에 사용할 수 없다. 회수는 모든 generation 접근을 끊고 token 재발급은 이전 token을 무효화한다.

ticket 원문은 생성·재발급 결과에서만 출력하고 서버에는 SHA-256 hash를 저장한다. CLI는 `WA_SNAPSHOT_TICKET` 또는 `--ticket`을 `X-Snapshot-Ticket` header로 전달한다. 브라우저 공유 URL은 `#snapshot=<id>&generation=<n>&ticket=<읽기token>` fragment를 사용하고 query에 비밀값을 넣지 않는다. API의 pinned version은 읽기 전용이며 첨부 URL도 해당 generation endpoint로 바꾼다. download는 원래 객체와 base64 첨부를 포함한다. 저장된 generation·참조 첨부·공유 정책은 SQLite 백업에 포함되고 원본 live 자산 변경은 이미 발행한 첨부를 바꾸지 않는다. 외부 URL을 서버에서 자동 내려받지 않는다. 캔버스당 공유 100개·공유당 generation 100개·버전당 첨부 100MiB로 제한하며 live 이력 100개 보관과 분리한다.

구현 위치는 `crates/wa-server/src/review.rs`, `snapshots.rs`, `snapshots_tests.rs`, `crates/wa-core/src/lib.rs`, CLI의 `history.rs`·`snapshots.rs`다. Yjs/Yrs와 SQLite의 shared map·undo·transaction·backup을 재사용하고 자체 CRDT나 별도 저장 엔진을 만들지 않는다. 테스트는 실제 두 Yrs 사용자 동시 투표·개인 undo·타인 작성 변경 거부, 관리자 복원·오래된 preview 거부·이전 상태 재병합·후속 의견 보존, generation/첨부 불변·읽기 ticket·SQLite 백업 복원을 검증한다. [실제 브라우저·CLI와 별도 서버 복구 근거](evidence/2026-10-21-review-snapshots.json)는 두 열린 앱 수렴·GUI undo, 저장 응답 뒤 SIGKILL·재시작·운영 CLI 백업·새 서버 복구 후 재편집까지 기록한다. 관리 UI와 익명 viewer의 별도 연결은 해당 프런트엔드 E2E로 판단한다.

편집기 상단의 **이력·고정 공유**에서 실제 이력 diff·복원 확인·발행·새 generation·읽기 링크 재발급·회수를 제공한다. 링크 원문은 기본적으로 가려 표시하고 복사·열기로 전달한다. `#snapshot=...` 주소는 로그인 없이 별도 읽기 전용 viewer로 연결하며 멤버 전용 공유는 이 설치의 인증정보를 사용한다. 티켓 변경을 포함한 hashchange를 다시 처리하고 30초마다 현재 접근 권한을 확인한다. 회수나 인증 오류가 나면 이미 열린 iframe도 제거한다. 과거 다운로드 사본을 원격 삭제한다고 주장하지 않는다.

공유 viewer와 HTML/Tailwind 내보내기는 동일한 `HtmlSource {objects,title,loadAsset}` renderer를 사용한다. 세션 객체를 흉내 내지 않으며 표·보드·투표·의견·명시적으로 저장한 HTTP 응답·JSON/OpenAPI 원문을 정적으로 표시한다. PDF는 pdfjs-dist의 첫 페이지 PNG와 명시적 미리보기 label을 사용한다. 최대 8개 PDF 파일·파일당 5초·1024px 범위로 제한하며 나머지 페이지·원본·주석은 다운로드에 보존한다. 첨부 오디오·영상은 내장 data URI와 브라우저 기본 재생 제어로 제공한다. 외부 자원을 자동으로 가져오지 않고 문서 CSP가 script·connect·frame·object를 차단한다. 공유 iframe도 script 허용 없는 sandbox다. CSS와 font URL의 `<`는 raw HTML style 경계가 되지 않도록 escape한다. 현재 네이티브 브라우저 코덱이 지원하지 않는 미디어는 원본 다운로드로 확인한다.

`snapshot-ui.e2e.ts`와 `transfer.e2e.ts`는 GUI 복원·개인 undo, 익명/멤버 접근과 회수, 원문 첨부 다운로드의 schema 대조, PDF·실제 WAV/MP4·표/보드/요청 본문, 외부 요청 없는 독립 HTML/Tailwind, 모바일 배율을 실행한다. `history-snapshots.e2e.ts`의 실제 CLI logout 검사도 해당 세션만 회수하고 다른 세션 유지·연결 실패의 로컬/원격 결과 분리를 확인한다. 브라우저 run root는 POSIX 0700으로 제한하고 공유 주소·티켓을 화면 증거에서 가린다.

## CLI 기반 기술 선택과 참고 소스

CLI 파싱은 clap, JSON은 serde/serde_json, HTTP는 reqwest의 blocking·json·rustls feature를 사용한다. 순차 headless 명령에 별도 async 실행 코드를 도입하지 않았다. reqwest 기본 feature는 끄고 rustls를 선택했다. clap·reqwest의 MIT/Apache-2.0 선언과 Rust 1.88 workspace 목표를 기준으로 선택했고 정확한 resolution·MSRV 빌드는 Cargo.lock과 실행 결과로 판단한다. HTTP·TLS·인자 파서를 직접 구현하지 않는다.

구조 참고 소스는 다음과 같다. [reference 안내](../../reference/README.md)의 파일별 라이선스 범위를 따르며 소스를 제품에 복사하지 않았다. 외부 프로젝트는 읽기 전용 소스 비교이고 실행 검증은 아니다.

- OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`: `crates/op-cli/src/cli_error.rs`, `command_helpers.rs`, `crates/op-ai-skills/src/loader.rs`. 분류 가능한 오류와 skill metadata·본문 분리를 참고했다. 해당 MCP mapper·embedded corpus를 채택하지 않고 자체 REST Command와 SKILL.md를 사용한다.
- FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`: `crates/engine/src/lib.rs`의 `Session::execute`·undo·rollback 경계. 공통 변경 경계를 참고했으며 WorkAnything은 wa-core와 서버의 durable command commit을 통한다.

## 검증 경계

`crates/wa-cli/tests/contract.rs`는 실제 실행 파일과 격리 HTTP fixture로 batch·revision·idempotency 전달, 403/409 exit, token 비노출, 0600 저장 인증정보 재사용과 다른 서버에서의 미재사용, 공유 mutation 없는 workspace 연결, 제한 문맥, 로컬 skill 등록을 검사한다. fixture 검사는 실제 서버 저장·다인 협업·모델 성공을 보증하지 않는다.

2026-10-21 `CARGO_NET_OFFLINE=true task test`에서 CLI 계약 6개·코어 2개·웹 2개 테스트가 통과했다. 로컬 TCP bind를 막는 실행 sandbox에서는 CLI fixture가 실패하여 로컬 포트 사용이 허용된 실행으로 검증했다. fixture의 nonblocking listener에서 받은 소켓은 명시적으로 blocking 읽기로 전환하여 간헐적인 WouldBlock 실패를 수정했다. `task cli -- --help`의 Rust 빌드·실행과 `task docs:check`도 통과했다. 정확한 제품 E2E·환경별 실행 결과는 전체 검증 기록과 함께 판단한다.

세 SKILL.md는 skill-creator quick_validate의 frontmatter·이름·미완성 scaffold 검사를 통과했다. 기본 Python에는 PyYAML이 없어 첫 실행이 실패했고 기존 로컬 site-packages의 PyYAML을 읽기 전용으로 지정해 재실행했다. 문법 검사와 실제 에이전트 수행·앱 반영은 구분한다. 실제 서버·두 앱·외부 에이전트 실행 결과와 제한은 제품 검증 기록에서 추적하며 명령 존재만으로 TODO를 완료 표시하지 않는다.

배포된 CLI를 찾는 방법, 조직 계정의 개인 token·stdin 로그인과 외부 도구의 skill 설치 경계는 [skills 설치·인증 안내](../../skills/README.md)에 정리한다. 공유 skill 본문에는 credential 원문을 넣지 않는다.

## 개인 모델 worker와 승인형 변경안 — 실제 구현

기본 경로는 위의 외부 에이전트가 자신의 계정·도구에서 `wa`와 Agent Skills를 호출하는 방식이다. 선택 기능으로 앱의 **내 에이전트 작업**과 `wa agent`를 제공한다. 서버가 모델을 호출하지 않는다. 사용자가 명시적으로 실행한 장치의 CLI worker가 그 장치의 모델 endpoint 또는 허용한 로컬 에이전트를 호출한다. WorkAnything token은 협업 서버 접근용이며 모델의 결제 키로 사용하지 않는다. 외부 제공자의 구독에 API가 포함되는지는 해당 도구에서 확인해야 한다.

장치별 profile은 기존 서버별 0600 설정에 저장한다. HTTP profile의 `endpoint`, `keyEnv` 이름과 stdio profile의 절대 `command`·인자는 서버와 공유 문서에 저장하지 않는다. 키의 값은 실행 시 지정한 환경변수에서만 읽으며 `WA_` 이름을 모델 키로 사용할 수 없다. 원격 HTTP는 HTTPS를 요구하고 loopback은 HTTP를 허용한다. redirect·모델 자동 선택·자동 재시도·유료 fallback은 없다. `structuredJson`과 `reasoning`·`vision`은 profile이 선언한 기능만 사용하며 부족하면 요청을 거부한다. capability 선언 자체가 해당 모델의 실제 품질이나 호환성 완료 증거는 아니다.

```sh
wa agent adapter-register --input examples/agents/local-http.profile.json
wa agent adapter-list
wa agent worker --adapter my-local-model
wa agent list --canvas <canvas-id>
wa agent show <run-id>
wa agent stop <run-id>
```

서버에는 개인 모델의 표시 이름·모델명·기능·설정 digest만 등록한다. 앱에서 선택한 오브젝트의 본문·속성·검토 의견, 명시적으로 추가한 UTF-8 파일(각 64KiB·8개), 선택한 skill 원문만 문맥에 포함한다. 이미지 원본은 별도 체크 후 같은 프로젝트의 PNG/JPEG/WebP(각 2MiB·4개)만 고정 복사하며 vision 없는 모델로 자동 전환하지 않는다. 파일은 논리 이름·내용·SHA-256만 저장하고 장치 경로를 제외한다. 오브젝트·파일 텍스트 문맥은 합계 512KiB, 전체 이미지 포함 작업은 12MiB로 제한한다. 외부 URL을 자동으로 내려받지 않는다.

`POST /api/agents/runs`의 본문은 `id`, `canvasId`, `adapterId`, `prompt`, 선택한 `ids`, 선택적 `imageIds`, `files:[{name,text}]`, `skillId`, `mode`, `reasoning`, `alternativeGroup`이다. `mode`는 `edit`, `designToCode`, `codeToDesign`이다. 작업·문맥·원문 결과·도구 이력은 해당 사용자에게만 보이며 프로젝트의 현재 ACL도 확인한다. 같은 문서의 다른 참여자에게 자동 공개하지 않는다. 작업을 새로 요청하거나 중지하기 위해 모델 구독을 구매할 필요가 없다.

`queued → running → review → partial/applied` 상태를 실제 저장한다. worker가 자기 작업을 claim하면 짧은 lease가 발급되고 2초마다 권한·중지·패키지 활성 상태를 확인한다. 통신·권한·lease가 끊기면 현재 모델 요청을 취소한다. 서버 재시작이나 lease 만료는 `interrupted`로 남기며 재호출하지 않는다. 중지는 프로젝트 권한 회수 뒤에도 자신의 작업에서 가능하다. 공급자가 이미 처리한 호출 비용까지 취소된다는 뜻은 아니다. 작업의 단일 실행·모델 설정과 원문 문맥을 보존하므로 다시 생성할 때 범위를 직접 확인할 수 있다.

모델 결과는 공통 `operations` 또는 `summary`와 `edits:[{id,field,value}]` JSON을 받아 정규화한다. 단순 edits는 선택한 오브젝트의 `title/text/color/x/y/width/height`만 다룬다. 본문 교체는 기존 UTF-16 길이의 삭제와 삽입으로 변환한다. 모델의 이력 복원·확장 migration 자동 제안은 거부한다. 코드 생성은 코드 오브젝트 본문으로 제안하며 실행 가능한 스크립트로 자동 삽입하거나 사용자 checkout을 덮어쓰지 않는다. JavaScript 코드 생성은 장치의 `node --check --input-type=module`로 구문을 검사한다. 이는 테스트나 실행 결과를 대신하지 않으며 다른 언어의 구문 검사를 통과했다고 표현하지 않는다.

변경안 적용은 다음 공통 계약을 따른다.

1. `wa agent preview <run-id> --groups <object-id들>` 또는 앱에서 오브젝트 그룹을 고른다. 같은 오브젝트의 삭제·삽입을 분리하지 않는다.
2. 현재 문서의 JSON Patch diff와 `previewHash`, `revision`을 확인한다. 실제 코어·플러그인 schema·작성자 검증까지 적용 없이 수행한다.
3. 승인 JSON의 `groups`, `expectedRevision`, `previewHash`, 새 `idempotencyKey`, `confirm:true`를 `wa agent apply <run-id> --input <승인.json>`으로 전송한다.
4. 공통 Store transaction 안에서 문서 mutation·history·idempotency 결과·작업의 적용 그룹 receipt를 함께 저장한다. 앱과 다른 참여자에게 같은 CRDT update를 broadcast하며 자기 명령의 undo에 포함한다.

부분 적용 뒤 남은 그룹은 새 diff를 검토한다. 그 사이 다른 편집이나 자신의 undo로 revision이 달라지면 기존 변경안을 보존하고 새 문맥 요청을 요구한다. 자동 rebase로 상대 변경을 덮지 않는다. 두 모델 비교는 같은 선택 문맥으로 독립 작업 두 개를 생성한다. 한 대안을 적용해 문서가 바뀌면 다른 대안은 stale 상태로 남는다. 실제 provider usage가 있으면 표시하며, 개인이 입력한 백만 token당 USD 요율이 있을 때만 비용을 추정한다. 사용량·요율이 없으면 비용 미확인으로 표시한다. 로컬 모델의 요율 0은 장치·전기·호스팅 비용이 없다는 뜻이 아니다.

### Skill과 어댑터 확장

`wa skill register`는 장치 경로 등록이며 외부 도구 설치 폴더를 덮어쓰지 않는다. `wa agent skill-publish --name <이름> --input <SKILL.md>`는 별도로 원문을 이 서버의 개인 목록에 저장한다. `--project <id>`는 프로젝트 관리자만 팀에 공개할 수 있다. 각 등록은 새 ID와 digest를 갖고, 작업은 선택 당시 원문을 복사하므로 이후 등록 제거가 이미 사용한 문맥을 바꾸지 않는다. 앱에서도 원문을 확인해 등록·제거한다. [propose-changes](../../skills/propose-changes/SKILL.md)는 실제 변경안·부분 적용 절차다.

기존 versioned plugin manifest에 선언형 `agentAdapters`와 `skills` template을 추가한다. `objectTypes:[]`인 어댑터 전용 패키지는 캔버스 팔레트에 빈 오브젝트를 만들지 않는다. template에는 endpoint·API 키·장치 실행 경로를 넣을 수 없다. 예제 [bridge.plugin.json](../../examples/agents/bridge.plugin.json)은 64KiB 이하 자산 entry와 skill을 포함하며, 설치 자체는 코드를 실행하지 않는다.

```sh
wa plugin install --input examples/agents/bridge.plugin.json
wa agent adapter-from-plugin --package org.workanything.agent-bridge --version 1.0.0 --template node-bridge --input <장치-stdio-profile.json> --allow-process
wa agent skill-from-plugin --package org.workanything.agent-bridge --version 1.0.0 --template review --project <project-id>
```

stdio stdin은 `{protocolVersion:1,instructions,request:{task,mode,reasoning,context}}` JSON 한 개다. stdout은 단일 JSON 변경안이며 stderr는 서버로 전달하지 않는다.

stdio profile은 사용자 장치의 실제 Node 또는 기존 에이전트 절대 경로를 `command`로 명시하며, 패키지 entry를 사용할 때 `args:["{extensionEntry}"]`를 지정한다. 설치한 자산은 개인 폴더에 0600으로 저장하고 실행 전 해시를 재검증한다. `{output}` 인자를 지원하는 외부 CLI는 개인 임시 출력 파일을 쓰게 할 수 있고, JSON wrapper는 `responsePath`로 선택한다. `--allow-process`는 이 장치에서 사용자 권한으로 실행한다는 명시적 opt-in이다. OS sandbox나 browser iframe 제한으로 표현하지 않는다. 실행 중 취소·시간 제한은 Unix process group 전체를 종료한다. Windows 자식 프로세스 트리 종료는 아직 실행 검증하지 않았으므로 같은 보장을 주장하지 않는다. WorkAnything의 `WA_` 환경변수는 모델 프로세스에서 제거한다. 외부 도구의 자기 계정 환경은 해당 도구가 관리한다.

패키지 비활성화·제거는 새 작업과 진행 중 heartbeat를 차단하며, 과거 job·문서·패키지 원문은 유지한다. 선언형 renderer의 파일·네트워크·프로세스 금지와 별개로, 장치 CLI의 명시적인 실행 권한을 요구한다. 어댑터가 사용자 장치에서 선택한 endpoint로 나가는 호출과 셀프호스팅 서버의 문서·첨부 ACL을 혼동하지 않는다.

### 실제 검증과 참고 범위

`task agents:models:fetch`는 기본 제품 설치와 별개인 선택적 검증 도구다. [고정 lock](../../scripts/agents/local-models.lock.json)의 공식 llama.cpp b11669(MIT)와 Qwen2.5-Coder 0.5B·Qwen2.5 0.5B GGUF(Apache-2.0, 합계 약 1GB)를 프로젝트 캐시에 내려받고 각 SHA-256과 라이선스를 확인한다. `task agents:models:serve -- coder --port 8089`와 `-- general --port 8090`은 loopback에만 실행한다. 제품은 이 모델 다운로드나 특정 모델을 요구하지 않는다. 임의 제공자의 기능·구독 호환성까지 검증했다고 일반화하지 않는다.

기술 선택은 [llama.cpp server의 호환 API·JSON schema 지원](https://github.com/ggml-org/llama.cpp/blob/620d2225cc436ab0b001e3200e590e3b286ef9ab/tools/server/README.md), [Qwen Coder 공식 model card](https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/tree/ebb2015119c907b064c512bf053e945850b5875f), [Qwen 일반 모델](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67)에 근거한다. HTTP·JSON·프로세스·임시 파일·해시는 기존 reqwest/Tokio/serde/tempfile/nix/sha2를 재사용했다. tempfile 3.27.0(MIT/Apache-2.0)은 안전한 개인 임시 폴더를 위해 추가했으며 전체 workspace Rust 1.88로 확인한다. 새 추론 엔진·tokenizer·shell parser는 만들지 않았다.

reference/openpencil의 고정 commit `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`에서 `crates/op-editor-host-core/src/chat.rs`의 실제 도구 요청/응답 경계, `codegen_session.rs`의 모델 선택 전달·취소 상태, `crates/op-engine-ffi/src/editor_builtin_provider.rs`의 선택 모델 검증·fallback 차단, `packages/op-vscode/src/vscode/skill-command.ts`의 외부 도구별 skill 배치를 소스로 비교했다. 코드를 복사하지 않았다. WorkAnything은 기존 FigCraft 명령 계약 참고와 동일하게 서버 권한·CRDT를 공통으로 사용하면서, 모델을 서버에서 중개하는 대신 개인 장치 worker와 승인된 object별 mutation을 연결한다. OpenPencil의 MCP 기반 IDE 경로는 이번 구현 대상이 아니며 과거 관찰 사실은 보존한다. 이 비교는 해당 reference 프로젝트를 실행 검증했다는 뜻이 아니다.


### 외부 도구에서 생성한 결과 제출

외부 에이전트가 자기 모델에서 이미 생성한 결과를 앱에서 검토하려면 `transport:"external"` profile을 등록하고 `wa agent propose --input <제출.json>`을 사용한다. 이 profile에는 endpoint·command·keyEnv를 넣지 않으며 장치 worker가 실행하지 않는다. 본문은 `{request:{id,canvasId,adapterId,prompt,ids,...},expectedRevision,proposal:{summary,operations 또는 edits},usage?}`다. 명령은 읽은 revision과 정확한 선택 문맥을 확인하고 개인 `review` 작업으로 원자 저장한다. 이후 preview·그룹별 승인·CAS·receipt·undo는 동일하다. 서버는 외부 도구의 모델명·사용량을 검증한 제공자 계정 정보로 표시하지 않는다.

[external_agent.py](../../examples/agents/external_agent.py)는 별도 외부 도구의 실제 예제다. 명시한 skill 원문을 읽고 `wa context`로 필요한 문맥을 얻은 후 자신의 endpoint를 한 번 호출하며, worker 없이 `wa agent propose`로 결과를 제출한다. 자동 적용·재호출·다른 모델 선택은 없다. 이미 사용 중인 에이전트도 같은 CLI 절차를 사용한다. 특정 상용 도구의 계정·구독 연결 성공을 이 예제로 일반화하지 않는다.


### 문맥 의존성·세션·역할과 대안

`wa context`, 장치 worker 큐와 외부 제안은 같은 `wa-core::scoped_context`를 쓴다. `selectedIds`는 명시 선택이고 `editableIds`에는 그 선택의 하위 오브젝트를 포함한다. 인스턴스 원본 subtree, 변수 binding·alias, 라이브러리 출처·고정 revision, 폰트와 테마는 읽기 의존성으로 확장한다. `dependencies`의 이유와 편집 가능 여부, `missingDependencies`, `assetRefs`를 반환하며, 부족한 참조를 완전한 문맥으로 취급하지 않는다. 앱은 `/api/agents/context`로 요청 전 확장 목록·원문·참조 첨부 metadata를 표시하고 현재 revision의 문맥 확인 뒤 요청을 허용한다. 폰트 binary는 자동 전달하지 않는다. 이미지 원본도 별도의 명시적 선택이 필요하다.

`data.libraryMember.namespace`가 `workanything.library-member.v1`과 정확히 맞을 때만 공통 libraryId를 추적한다. 연결 해제한 `data.libraryFontScope`의 `workanything.library-font.v1` scopeId는 문서 ID로 조회하지 않고 같은 범위의 폰트 metadata를 보수적으로 포함한다. plugin payload는 같은 이름의 필드가 있어도 자동 해석하지 않는다. 이 기준은 `importExport.ts`의 dependencyClosure 및 부모 라이브러리 모델과 대응하며 원본 data를 재작성하지 않는다. 모델이 읽기 의존성을 patch/delete하거나 그 원본 트리 아래에 새 노드를 추가하려 하면 거부한다.

개인 작업은 `sessionId`, `sessionName`, `taskRole`로 묶고 역할을 모델 문맥에 전달한다. 세션은 문맥·작업을 관리하는 논리 그룹이며 이전 provider 대화나 중지된 결제 요청을 자동 재개하지 않는다. 앱에서 새 세션·기존 세션을 선택하고 역할별로 같은 과제의 여러 대안을 요청할 수 있다. 두 모델의 대안을 나란히 원문·요약·상태와 비교하고 하나를 검토·채택하며, 이미 적용된 대안과 오래된 미적용 원문을 구분한다. 채택 뒤 다른 대안을 자동 병합하거나 재생성하지 않는다.


직접 endpoint 어댑터의 생성 temperature는 0으로 두고 요청 문맥과 명시 과제를 구분한다. 결과가 기존 값과 같으면 변경으로 정규화하지 않으며, 실제 diff가 비어 있으면 `AGENT_NO_CHANGES`로 적용을 거부한다. provider의 `finish_reason:length`는 `MODEL_OUTPUT_LIMIT`로 보존하고 출력 한도·요청 범위를 직접 검토하도록 한다. JSON을 임의로 보수하거나 다른 모델을 호출해 성공처럼 처리하지 않는다. `wa agent worker` 명령의 통신 성공 envelope와 `runs[].status`의 모델 성공/실패는 구분해서 읽어야 한다.

| 확인한 도구·버전 | 실제 실행 범위 | 인증·제한 |
| --- | --- | --- |
| WorkAnything `wa` 0.1.0, Python 3.13.7 외부 예제 | skill 원문 → 실제 CLI 문맥 → 자기 endpoint 추론 → proposal 제출 → 열린 두 앱에서 승인·반영 | 기존 개인 WorkAnything token, 모델 키 없이 loopback 실행; 외부 도구의 계정·요금은 도구가 관리 |
| llama.cpp 0.7.0-dev build11669, 두 Qwen 0.5B Q4_K_M | 두 사용자의 서로 다른 모델 동시 생성, 코드 생성, 역할별 대안·부분 적용 | 선택한 macOS arm64 고정 모델·8192 context, text 모델; 원본과 binary SHA는 lock 참조 |
| Node 22.16.0 stdio bridge | 설치한 자산·skill 실제 추론, 자산 변조 차단, 명시적 실행 opt-in, 부모·자식 취소·시간 제한 | 개인 host 실행이며 OS sandbox가 아님 |
| 현재 사용 중인 Codex 대화 | 실제 skill 등록·본문 읽기 → wa context → 이 대화가 제안 작성 → wa agent propose → 두 앱에서 한 그룹 승인·수렴·미선택 원문 보존 | 기존 대화의 모델·계정 재사용; 별도 모델 API·새 에이전트 호출 없음; 서버는 정확한 모델 신원을 검증하지 않음 |
| Codex CLI 0.144.6, Claude Code 2.1.296 | 로컬 설치의 version/help와 stdin·비대화형 옵션만 확인 | 해당 도구의 실제 계정·유료 추론·전용 출력 포맷 호환성 검증으로 표현하지 않음 |

HTTP·stdio vision은 명시한 이미지 선택·프로젝트 ACL·개수/크기·capability 제한을 따른다. 두 Qwen 모델은 text 모델이며, 이미지의 긍정 실행은 아래의 별도 SmolVLM 캡션 어댑터에서 검증했다. 한 색상 관찰이 임의 이미지·디자인 재현의 정확도를 보증하지는 않는다. 새로운 제공자·native CLI를 연결할 때는 선언한 기능·사용량·중지·한도를 해당 버전에서 실제 확인하고, 성공하지 않은 조합을 지원 완료로 표시하지 않는다.

### 실제 Live browser CLI

`wa runtime browser capabilities`로 운영자가 연결한 별도 sandbox Chromium host의 상태·제한을 조회한다. `create --canvas <id> --object <기존 browser/preview-id> --url <주소> --device desktop|tablet|phone`은 서버 관리자이면서 프로젝트 관리자인 사용자의 개인 실행 세션을 만든다. `--shared`는 명시적 세션 공유이며 일반 공동 편집 링크와 구분한다. `list`, `show <session-id> --canvas <id>`, `close`가 실제 runtime ACL을 따른다. 입력 위임은 현재 editor에게만 가능하고 관찰과 입력 담당자를 구분한다.

`action <session-id> --canvas <id> --input <JSON>`은 같은 서버 typed RPC를 호출한다. navigate/back/forward/reload, viewport/zoom, tab, scroll, mouse/key/text, pick, source, share/control을 사용할 수 있다. 예를 들어 `{"type":"scroll","deltaY":300}`이나 `{"type":"pick","x":100,"y":100}`이다. 공유 전환·입력 위임·종료는 실행 세션의 관리자 계약을 따르며 host 설정·계정 cookie·브라우저 process는 공유 문서에 저장하지 않는다.

`frame <id> --canvas <id> --output <frame.jpg>`는 JPEG frame을, `capture ... --output <page.png>`는 페이지 PNG를 저장한다. `--element`는 마지막으로 선택한 유효 요소를 캡처한다. 응답의 MIME·magic·크기 제한을 확인하고 새 0600 파일에 원자적으로 저장한다. stdout은 파일 경로·bytes·SHA-256·runtime metadata이며 capture base64 원문은 제거한다. 기존 파일은 `--force` 없이는 보존하고 symlink 목적지는 거부한다. 이 결과는 문서·첨부에 자동 게시되지 않는다. `source --canvas <id> --workspace <logical-id>`는 실제 workspace revision·dirty content fingerprint를 조회하며, 페이지가 반영한 버전의 provider-declared 정보와 구분한다. 구체적 action 필드는 `apps/browser-host/engine.mjs`의 공통 실행 계약이며 CLI는 별도 가짜 브라우저 상태를 만들지 않는다.

최종 실제 다섯 브라우저 흐름은 23.2초에 모두 통과했다. [기능별 근거와 정직한 제한](evidence/2026-10-21-agents.json), [검증 화면](../screenshots/product-agents-2026-10-21/README.md)을 참고한다. `task test:agents`는 공통 문맥·승인·저장의 네트워크 없는 단위 검사이며, `task verify:agents`는 별도로 실행한 로컬 모델 두 개와 실제 자체 서버·CLI·브라우저를 사용한다.


### 실제 로컬 이미지 모델 검증

`task agents:vision:fetch`는 선택적으로 공식 ggml-org SmolVLM-256M-Instruct Q8_0와 projector(합계 약 279MB)를 고정 해시로 받아온다. 별도 LICENSE 파일이 없는 원본 저장소의 Apache-2.0 선언은 고정한 HuggingFaceTB model card 원문과 해시로 보존한다. `task agents:models:serve -- vision --port 8091`과 `WA_TEST_URL=<자체서버> task verify:agents:vision`으로 실제 이미지 원본 전달·제안·두 사용자 반영을 검증한다.

이 작은 VLM은 일반 문서 JSON 지시를 그대로 복사한 첫 결과를 내므로 직접 범용 문서 어댑터로 지원 완료라고 표시하지 않는다. 예제 패키지의 `vision-caption`은 이미지 설명 전용이며 개인 profile의 `transport:"stdio"`, 실제 Node 경로, `args:["{extensionEntry}"]`, `vision:true`와 `--allow-process`를 요구한다. 이 adapter는 선택된 한 텍스트 대상과 원본 이미지 scope를 확인하고, VLM에는 명시적인 사용자 질문과 이미지 원본만 전달한다. 다른 속성·파일은 VLM에 자동 전달하지 않는다. 모델이 반환한 자연어 원문을 변경하지 않고 공통 `edits` JSON에 포장하며 실제 diff·사용자 승인·CAS·undo를 그대로 따른다. 추정한 색상이나 미리 정한 답을 제안에 넣지 않는다.

실제 64×64 PNG를 browser Canvas에서 만들고 색상 답이 없는 파일명·질문으로 전달했다. 원본 bytes·SHA-256 동일성을 확인했으며 SmolVLM이 생성한 빨간색 관찰 원문을 앱에서 승인해 두 참여자에 반영했다. `task verify:agents:vision`은 4.7초에 통과했다. 이 결과는 제한된 이미지 캡션 조합의 증거이며 임의 제공자의 vision 품질, OCR, 다중 이미지 추론이나 완전한 이미지→디자인 기능으로 일반화하지 않는다. [별도 원문 근거](evidence/2026-10-21-agents.json)의 visionFollowUp을 참고한다.

### 실제 테스트·CI 근거를 연결하는 절차

`task ci:record -- --allow-process --output <private.json> --cwd <checkout> --workspace <logical-id> --scenario <이름> -- <실행파일> <인자…>`는 명시한 명령을 shell 없이 실제 실행한다. 성공/실패 exit code와 시간 제한, Git HEAD/dirty content 지문, 최대 1MiB 로그와 SHA-256을 새 0600 파일에 기록한다. `WA_` 인증 환경은 실행 자식에 전달하지 않는다. 명령 실패/시간 제한은 task도 실패하며 JSON 결과 파일을 남긴다. 장치 경로·명령 인자는 보고서·문서에 자동 넣지 않는다. Unix에서 시간 제한은 process group을 종료하며 Windows 자식 트리 종료는 아직 실행 검증하지 않았다.

앱의 ‘실행·검증 비교 → 테스트·CI 근거’에서 이 실제 보고서를 읽고 원본 해시, 공유할 최대 400행/64KiB의 로그 구간, 선택 오브젝트와 현재 문서 revision을 확인한다. 사용자가 승인한 부분만 공통 markdown 오브젝트에 게시한다. `data.evidence.namespace:"workanything.evidence.v1"`는 source/문서 revision/targetIds/log 구간·해시를 연결하며 의견은 공통 review 계약을 사용한다. 외부 agent도 같은 Object와 `wa apply` 계약으로 같은 데이터를 조회·게시한다. 개인 원본 보고서를 자동 업로드하는 별도 AI 경로는 없다.

결과의 `attestation:"client-reported-local-execution"`, `verifiedExecution:false`는 의도적인 경계다. 원본 로그 해시 확인은 서버가 테스트 실행이나 소스 최신성을 인증했다는 뜻이 아니다. Git을 읽지 못하면 unavailable을 표시하고 최신 소스로 추정하지 않는다. 원격 CI 서비스 계정·자동 webhook·pipeline 전체 완료를 이 기능으로 주장하지 않는다. 문서함의 분류와 발표 순서 역시 [공통 프레임 계약](frame-model.md#팀-문서함발표실행-근거--2026-10-21)의 일반 오브젝트로 보존되며 CLI와 앱의 권한·변경·백업 경로가 같다.

### 실제 로컬 owner·닫힌 문서 잠금

데스크톱의 로컬 모드는 기존 Rust child 서버와 고정한 loopback 포트를 사용한다. 설정 화면의 데이터 폴더를 알고 있는 장치에서 `wa owner status --data-dir <폴더>` 또는 `wa --local-owner <폴더> project list`를 사용한다. 파일 경로와 endpoint는 장치 제어 정보이며 공동 문서·공유 skill에 복사하지 않는다. 원격 셀프호스팅은 기존 `WA_SERVER`/`--server` 경로를 사용한다. 두 경로가 같은 서버를 가리켜도 개인 인증과 프로젝트 권한은 동일하다.

서버는 fs2의 OS lock을 시작부터 종료까지 유지한다. 준비된 listener가 생기면 `owner.json`을 새 임시 파일과 rename으로 0600 게시한다. 이 기록의 PID·endpoint는 장치에만 있고 `/api/owner`는 비밀이 아닌 instance ID·잠금 범위·parent-managed/standalone 모드와 연결 수만 반환한다. CLI는 실제 lock이 다른 owner에 잡혀 있는지 확인한 뒤, 숫자 loopback HTTP endpoint의 instance가 기록과 같은지 **인증정보 전송 전** 확인한다. symlink·넓은 기록 권한·알 수 없는 schema·다른 instance를 거부한다. 데이터 디렉터리 lock이 없는 오래된 기록은 사용하지 않는다.

정상 종료는 자기 instance의 기록을 지우고 OS lock을 해제한다. SIGKILL로 기록이 남아도 OS lock이 풀리므로 CLI가 실패한다. 같은 데이터 폴더의 다른 서버·백업/복원 writer는 기존 owner가 살아 있는 동안 `DOCUMENT_BUSY`로 거부된다. 데스크톱 parent가 사라지면 기존 stdin EOF 종료 경로를 사용한다. 재시작은 새 instance를 게시하고 기존 계정·권한·문서·ACK를 복구한다. 이 기록은 문서 저장 원본이나 인증 token이 아니며 백업에서 이전 PID를 실행 owner로 복구하지 않는다.

`OWNER_NOT_RUNNING`, `OWNER_UNREACHABLE`, `OWNER_UNDISCOVERABLE`은 exit 5, instance 불일치는 exit 4다. CLI는 owner를 자동 실행하거나 다른 endpoint·다른 계정으로 전환하지 않는다. HTTP mutation 성공 여부가 불명확하면 기존 idempotency key와 같은 payload를 보존해 **명시적으로** 재시도한다. 새 문맥으로 변경안을 다시 만들 때는 새 key와 현재 revision을 사용한다. 로컬 owner를 알거나 데이터 폴더를 소유해도 문서 인증을 우회하지 않는다.

### 환경별 capability와 실제 결과 파일

`wa capabilities --environment headless|server|gui`는 현재 서버의 저장 owner·정책과 CLI 실행 조건을 함께 반환한다. `--canvas <id>`는 실제 ACL·revision을 확인하고, 개인 token이 있으면 설치 패키지 목록·실행 host/BrowserHost의 현재 설정도 조회한다. 설정 관찰은 실행 성공 증거와 구분한다. `--local-only`는 네트워크에 접속하지 않고 이 CLI의 조건만 반환한다. `--output <새 파일>`은 보고서를 0600으로 저장한다.

`--canvas <id> --verify-output <새 폴더>`는 권한 있는 실제 문서를 읽어 0700 폴더의 `document.wa.json`과 `capabilities.json`을 생성한다. 공통 Object schema, 원본 Yjs CRDT decode와 objects 동일성, JSON 재파싱·bytes·SHA-256을 확인한다. 기존 폴더는 덮어쓰지 않는다. 이 검증은 서버 문서를 새 파일로 출력하는 동작이며 placeholder·모의 객체로 대체하지 않는다.

CLI/headless와 서버에는 DOM/Canvas renderer가 없으므로 HTML·PNG·PDF 렌더를 지원한다고 반환하지 않는다. `--environment gui`도 GUI를 발견하거나 붙는 명령이 아니다. GUI의 HTML/Tailwind·PNG/JPEG/WebP·PDF·Bundle 출력은 실제 앱에서 실행해야 하며 보고서에 이 조건과 `guiPresenceVerifiedByCLI:false`를 표시한다. 전체 문서 SVG 출력은 현재 미지원이며 path 편집·SVG import와 구분한다. BrowserHost가 연결된 경우의 CLI frame/capture 파일은 별도 runtime ACL·세션·담당자 계약을 따른다. OS·실행 환경별 미검증 조합을 지원 완료로 추정하지 않는다.

잠금은 서버가 이미 사용하던 fs2 0.4.3(MIT/Apache-2.0)을 CLI 확인에도 재사용했다. Rust 1.88의 실제 빌드·다른 프로세스 경합으로 검증하며 자체 flock/lock 파일 알고리즘이나 두 번째 DB 저장기를 작성하지 않았다. 파일 JSON·URL·HTTP·원자 출력도 기존 serde/reqwest/tempfile/sha2를 재사용한다. Unix의 0600/0700을 검증했고 Windows ACL·native owner는 아직 같은 실행 증거가 없다.

[실제 11개 경로](evidence/2026-10-21-owner-capabilities.json)는 고정한 macOS arm64 패키지에서 `task verify:owner`로 실행했다. 열린 native 앱과 다른 GUI 참여자의 CLI 수신, WebSocket0개 상태에서 두 CLI의 동시 변경·CAS 거부, 다른 서버 잠금 거부, owner·parent 죽음과 재시작, 세 환경의 실제 JSON/CRDT 파일, native HTML/PNG 출력을 포함한다. 앞선 SDK close 중단 근거를 보존하고 모든 launch/evaluate/quit/정리를 시간 제한으로 감쌌다. 정상 GUI 종료는 실제 `app.quit()` 흐름이며 강제 종료의 UI credential cache 지속성과 구분한다. [마지막 캔버스와 명시적 문서함 복원 화면](../screenshots/product-owner-2026-10-21/README.md)도 별도 확인했다.

lock의 FigCraft `594dc8c…` `crates/mcp/src/backend.rs` Attached::call에서 열린 앱 재연결과 응답 소실 시 성공 여부가 불명확한 경계를 읽었다. OpenPencil `d155cd0…` `crates/op-cli/src/mcp_http_cli.rs`의 identity ping·discovery 파일 대조, Desigma `db4a3cd…` `crates/desigma-mcp/src/server.rs`의 workspace 파일 Session도 실제 소스로 비교했다. 이들은 과거 MCP 관련 관찰을 보존한 참고이며 WorkAnything에 MCP를 구현한 근거가 아니다. WorkAnything은 HTTP instance+OS 잠금과 기존 Bearer/ACL/idempotency 계약을 사용한다. 소스를 복사하거나 세 레퍼런스를 실행했다고 주장하지 않는다.
