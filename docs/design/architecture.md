# WorkAnything(가칭) 아키텍처 제안

[2026-10-23 React 개인 작업 구현 기록](react-personal-implementation.md)에 새 저장 경계를 정리했다. Electron의 개인 정본은 `wa-server` private owner의 별도 개인 테이블/record에, 브라우저 정본은 팀 캐시와 분리한 IndexedDB에 둔다. 사용자·세션을 자동 생성하지 않으며 협업 서버의 계정·ACL 계약은 그대로 유지한다. 같은 Rust 모델·명령·백업과 명시적으로 승인한 기기 실행을 재사용한다. 이 링크의 새 실행을 아래 과거 검증과 구분한다.

**2026-10-23 방향 갱신:** 주 클라이언트는 React/Electron이며 기존 egui Rust 앱·crate·데이터·명령·검증 기록은 보존한다. [개인 작업 요구](react-personal-workspace.md)에 따라 개인 문서 저장·작업자 식별과 선택적인 협업 서버 인증을 분리하고, 설정에서 로그인한다. 참여자별 기기 실행·원격 DB 요구는 [V2 적용 범위](../../TODO_V2.MD)를 유지한다. 아래 2026-10-21 구현 설명은 당시 경로이며 무로그인 개인 저장이 이미 구현됐다는 뜻은 아니다.

> 상태: 구현 중. 기술 결정 갱신일: 2026-10-21.
> 다음 구현 결정과 실제 workspace가 종전 후보 제안보다 우선한다. 구현·빌드·실행·다인 협업·별도 환경 운영의 통과 여부는 각각 실행 증거로 확인한다.

**필수 제약: 사용자 간 실시간 동시 편집과 셀프호스팅.** 네트워크 협업을 첫 프로토타입부터 검증하며, core·데스크톱·CLI·서버를 함께 고려한다. 동기화 엔진과 셀프호스팅 후보의 최신 비교는 [실시간 협업 조사](realtime-collaboration.md)를 기준으로 한다.

WorkAnything은 FigJam에 가까운 협업 캔버스를 지향한다. 다양한 오브젝트를 배치하고 팀이 문서를 공유·공동 편집하는 흐름이 핵심이다. UI 시안, 기획서, 코드, 다이어그램과 API 명세를 모으고, Git 히스토리·터미널·DB 테이블·링크 미디어·커스텀 오브젝트까지 연결한다. 개발 작업에서는 지금 보고 있는 실행물이 어떤 코드에서 나왔는지도 확인한다. 플러그인/확장 지원은 필수이며 현재 구현한 manifest·sandbox renderer·명시적 migration과 공통 문서 계약은 [확장 실행 근거](evidence/2026-10-21-extensions.json)로 확인한다. 종전 SDK 후보 전체를 채택한 것은 아니다.

제품 전체 정의는 [README](../../README.md)와 [제품 설계](product.md), 프레임 계약은 [프레임 모델](frame-model.md), 참조 앱의 관찰 근거는 [Pen.app 분석](../analysis/pen-app.md), 단계별 검증 계획은 [MVP 로드맵](mvp-roadmap.md)에서 다룬다. [기사 분석](../analysis/article-3997.md)의 기능 단위 공동 작업 가설을 반영하되, 이 문서의 제안이 기사나 Pen.app에 실제로 구현되어 있다는 뜻은 아니다.

## 2026-10-21 구현 결정

사용자 요청에 따라 조사 단계에서 제품 workspace 구현으로 전환한다. 초기 제품은 자체 Rust 서버가 인증·권한·문서 변경과 저장을 소유하고, React 웹 앱과 Rust CLI가 같은 서버·공통 계약을 사용한다. 웹 앱을 먼저 제공하는 것은 두 사용자를 같은 자체 서버에 연결하고 텍스트 편집기·오프라인 저장을 실제로 연결하기 위한 결정이다. 데스크톱 셸·임의 외부 WebView 합성의 검증을 대신하지 않으며 관련 TODO는 유지한다.

| 선택 | 제품에서 맡는 일과 이유 | 구현 경로·검증 경계 |
| --- | --- | --- |
| Rust workspace, MSRV 1.88 | 공통 데이터·검증을 UI와 분리하고 서버·CLI가 재사용 | `crates/wa-core`, `crates/wa-server`, `crates/wa-cli`; [workspace](../../Cargo.toml) |
| Axum 0.8 + Tokio + tower-http | 기존 HTTP/WebSocket·비동기·정적 파일 기능을 사용하고 제품 API와 ACL에 집중 | bearer 인증·자체 계정·프로젝트 역할·command/CRDT update 검증을 제품에서 제공 |
| Yrs 0.24 + 브라우저 Yjs | Rust 서버와 검증된 웹 텍스트 편집기 binding을 연결 | 버전을 고정하고 update·UTF-16 offset·동시 입력·undo·재접속 호환을 실행 검증. [동일 시나리오의 엔진 비교](evidence/2026-10-21-engines.json)는 JS/WASM 비교와 실제 제품의 Rust/Yrs 경계를 구분 |
| SQLite(rusqlite 0.32, bundled) | 작은 자체 운영 단위에서 계정·권한·snapshot·변경 기록을 트랜잭션으로 보존 | `var/workanything.db`; 서버가 내구성 있는 commit을 마친 뒤 broadcast·성공 응답. [DB·자산·설정 백업과 새 설치 복원](evidence/2026-10-21-operations.json), [독립 운영자의 새 volume 복원](evidence/2026-10-21-installation-operator.json)을 해당 snapshot에서 검증 |
| Argon2 + 자체 bearer token | 외부 인증 SaaS 없이 자체 계정을 운영 | 비밀번호 해시와 서버 역할 검증. 개인 모델 token·실행 세션을 공유 payload와 분리 |
| openidconnect 4.0.1 + 선택 OIDC | 운영자 소유 issuer의 조직 로그인과 자체 계정을 함께 지원 | discovery/JWKS·서명 검증은 라이브러리, 계정 연결·초대·관리자·회수 정책은 제품이 담당. provider secret·state·nonce·PKCE verifier는 공유 문서 밖 서버 영역 |
| React + TypeScript + Vite | 서로 다른 오브젝트의 DOM 편집·표시·패널을 빠르게 통합 | `apps/web`; 실제 DOM·키보드·한글 IME·접근성·큰 캔버스 성능은 해당 실행 환경에서 검증 |
| CodeMirror + y-codemirror.next, y-indexeddb | 텍스트 편집·선택·CRDT binding과 브라우저 오프라인 저장을 재사용 | 앱·원격 변경 동시 반영, 조합 입력, 개인별 undo, offline 복구를 각각 검증 |
| clap + reqwest CLI | 기존 에이전트의 모델·계정으로 같은 API를 호출 | JSON 결과·오류·사전 조건·idempotency와 skill 절차. 앱 전용 추론 요금·자동 유료 전환 경로 없음 |

직접 구현하는 부분은 프로젝트·다중 캔버스·오브젝트 envelope, 공통 mutation, ACL·검증·작성자·충돌 정책과 라이브러리 간 연결이다. CRDT나 PTY·DB driver 등 범용 기반 기술을 별도로 재구현하지 않는다. 라이브러리 선택 자체는 기능 완료 증거가 아니다. 각 의존성의 실제 버전은 lock 파일, 라이선스와 MSRV·플랫폼 조건은 설치된 metadata 및 개별 자산 고지와 함께 확인한다.

운영 지표는 `prometheus` 0.14.0의 registry·counter·histogram·text encoder를 재사용한다. [배포 manifest](https://docs.rs/crate/prometheus/0.14.0/source/Cargo.toml)의 Apache-2.0·MSRV 1.81을 확인하고 protobuf·process collector·push feature는 사용하지 않는다. 기존 의존성 외에는 `fnv`가 추가되며 외부 수집 서버는 필수가 아니다. `/api/metrics`는 서버 관리자 bearer 인증을 요구하고 연결 수, API/WS 거부 상태 코드, DB/파일 실패, 확정된 mutation·update bytes, 명령/CRDT/복원 처리 시간 histogram을 반환한다. 문서·사용자·경로·본문은 label에 넣지 않는다. 처리 시간에는 검증·commit 시도가 포함되고 네트워크·상대 화면 렌더링은 포함되지 않는다. counter는 프로세스 재시작 때 초기화된다.

참여자 적용은 별도 `peer_applied_round_trip_seconds{phase}`로 측정한다. 각 socket은 실제 sync/update로 보낸 revision의 서버 `Instant`를 최대 128개 보관하고, 그 client의 `presence.appliedRevision`이 일치할 때 한 번만 관찰한다. 알 수 없는 revision과 중복 ACK는 측정하지 않고, 합쳐 적용한 중간 revision의 개별 지연을 추정하지 않는다. production client의 문서 적용·두 animation frame 이후 회신 경로를 사용하며 네트워크·스케줄링을 포함한 왕복이다. 사람의 읽기·외부 자산 로딩 완료·시계가 동기화된 단방향 지연과 구분하고 서버 처리 histogram과 섞지 않는다.

선택 첨부 저장은 Apache Arrow `object_store` 0.14.2로 S3 호환 PUT/GET과 SigV4·retry·transport를 재사용한다. [공식 manifest](https://github.com/apache/arrow-rs-object-store/blob/v0.14.2/Cargo.toml)의 MIT/Apache-2.0·MSRV 1.85와 [2026-09-11 release](https://github.com/apache/arrow-rs-object-store/blob/v0.14.2/CHANGELOG.md)를 확인했다. 현재 Rust 1.88에서 컴파일·회귀를 통과했고 MSRV를 올리지 않았다. default `fs`와 Azure/GCP·aws-lc를 빼고 `aws-base`·`reqwest`·`ring`만 사용한다. [공식 feature 분리](https://docs.rs/object_store/0.14.2/object_store/#feature-flags)에 맞춰 reqwest 0.13의 `rustls-no-provider`와 기존 rustls/ring provider를 연결했으며 기존 reqwest 0.12 경로는 유지한다. lock의 신규 34개 package와 별도 0.13 transport 비용을 선택적인 S3 호환성에 필요한 범위로 수용했다. [원문 고지](../../deploy/notices/README.md)를 배포에 포함한다.

S3 모드는 canonical SQLite BLOB을 유지하는 hybrid 배치다. 실제 remote PUT 성공 뒤 DB commit하고 전달 시 remote 길이·SHA-256을 검사한다. snapshot 세대·portable Bundle·에이전트에 고정한 이미지·offline backup은 canonical 바이트를 사용하여 bucket 장애에 종속되지 않는다. 이는 DB 용량 절감 기능으로 표시하지 않는다. S3 credential·endpoint·prefix는 private 설정 행에만 두고 공유 문서·URL·일반 API와 분리하며 서버가 인증·권한을 검사한 기존 자산 경로로 제공한다. remote 읽기 실패는 header와 지표로 구분한 canonical fallback이고 실패한 remote 업로드를 DB 성공으로 바꾸지 않는다. 복원 후 새 bucket이 비어 있으면 canonical 바이트를 읽을 때 다시 채운다. 구체 설정·수명 경계는 [운영 절차](../../deploy/README.md#선택-s3-호환-첨부-저장소)에 기록한다. 고정 MinIO/mc source image는 별도의 격리 검증 fixture이며 제품 runtime에 링크하지 않는다.

저장 표시는 [DocumentSession](../../apps/web/src/document.ts)에서 세 가지 근거를 구분한다. 기기 저장은 y-indexeddb가 먼저 시작한 write 뒤 같은 object store의 read transaction 완료를 확인하고, 서버 저장은 durable commit의 ACK, 참여자 반영은 문서 적용 후 두 animation frame을 지난 클라이언트의 presence 응답을 사용한다. [IndexedDB 완료 이벤트](https://developer.mozilla.org/en-US/docs/Web/API/IDBTransaction/complete_event)는 트랜잭션 commit 기준이며 저장장치 전원 차단 내구성이나 사용자가 내용을 읽었다는 보증은 아니다. write abort/error가 발생하면 기기 저장 오류를 유지하고 사본 export를 제공하며 서버 편집을 막지 않는다. 오프라인에서는 서버와 참여자 반영을 대기 상태로 표시한다.

문서·계정·권한·첨부의 권위 있는 저장 owner는 서버다. 앱과 CLI가 같은 SQLite 파일을 직접 덮어쓰지 않는다. 로컬 설치도 loopback 서버를 사용하고 데이터 디렉터리의 독점 lock으로 두 서버의 충돌을 막는다. 백업·복원은 서버를 정지한 상태에서 같은 lock 계약으로 실행한다. 이것은 종전의 “열린 문서는 GUI IPC owner, 닫힌 문서는 CLI 직접 writer” 후보를 서버 owner로 구체화한 결정이다. GUI가 없어도 서버와 CLI를 사용할 수 있으며, owner 접근 실패 시 원본을 우회 수정하지 않는다.

운영 데이터 수명은 [operations 모듈](../../crates/wa-server/src/operations.rs)에서 정의한다. 현재 전체 CRDT와 idempotency receipt를 보존하고, 캔버스 이력 snapshot만 기본 최근 100개·운영자 지정 1~10000개로 제한한다. 정책 변경과 전체 이력 pruning을 같은 savepoint에 넣어 실패 시 함께 되돌린다. 이는 오래 오프라인인 문서의 state vector나 과거 재전송을 이력 정리 때문에 잃지 않기 위한 선택이다. 자산과 게시 snapshot 세대는 각각 프로젝트·캔버스 수명을 따르며 게시 폐기는 접근 권한을 없애고 저장 세대를 지우지 않는다.

DB 스키마는 2로 분리하고 공유 문서·프로토콜은 1을 유지한다. SQLite의 `user_version`·`application_id`와 read-only connection으로 호환성을 먼저 확인하여 미래 스키마와 다른 앱 DB를 write 전에 거부한다. v1→v2는 변환 전 private archive를 만든 뒤 모든 모듈의 initializer와 version 변경을 한 transaction에 넣는다. 실패 시 migration 전체를 rollback한다. 별도 ORM이나 migration 프레임워크를 추가하기보다 기존 rusqlite transaction·backup API를 사용하고 제품의 호환성·실패 정책만 구현했다. [SQLite backup API](https://www.sqlite.org/backup.html), [버전 pragma](https://www.sqlite.org/pragma.html#pragma_user_version), [운영 절차](../../deploy/README.md#업그레이드와-실패-복구), [회귀 코드](../../crates/wa-server/src/operations_tests.rs)

정상 서버 시작에서 유효성이 확인된 OIDC·가입 설정을 private SQLite 행으로 보관한다. 공유 캔버스·API·로그와 분리하고 DB/backup에 Unix 0600을 적용한다. 새 서버에서 환경 변수를 생략하면 이 설정을 사용하고 명시한 값은 해당 필드만 재정의한다. 서버 관리자 계정과 개인 token hash·정책도 같은 DB이므로 SQLite 전체 backup으로 함께 이관된다. TLS/proxy 파일은 명시적인 `--include-config-dir`로 경로·크기·SHA-256을 검사해 archive BLOB에 추가하며 새 private 디렉터리로만 export한다. 기존 파일·symlink·경로 탈출을 허용하지 않는다. 실행 경로·셸·DB binding은 새 호스트에서 재승인해야 하므로 복원한 `workspaceRoot`는 자동 활성화하지 않는다. SQLite snapshot 파일을 그대로 복사하는 자체 저장 포맷을 새로 만들지 않고 기존 backup API를 사용하며, 읽기 전용 매체의 WAL sidecar 문제를 피하도록 archive의 journal을 DELETE로 확정한다. 실제 환경·실행 증거는 해당 검증 기록과 구분한다.

자체 계정에 별도의 서버 관리자 역할을 더하며 공개 첫 가입자를 자동 승격하지 않는다. 운영자에게 데이터 디렉터리 쓰기 권한과 독점 lock이 있는 정지 상태에서만 `bootstrap-admin` 또는 `grant-admin`을 실행한다. 웹·CLI의 관리 API는 이 전역 역할을 요구하고 프로젝트 `admin`과 구분한다. 사용자 비활성화는 기존 세션을 삭제하며 모든 인증 경로가 활성 상태를 다시 검사한다. 초대는 이메일·만료·역할에 묶인 단일 사용 secret이고 일반 목록에는 hash나 token을 반환하지 않는다.

OIDC는 기본 비활성화다. provider 장애 때문에 로컬 계정·수동 편집이 시작되지 않는 문제를 피하기 위해 discovery는 서버 시작 시 필수 작업으로 두지 않고 사용자가 조직 로그인을 선택했을 때 수행한다. `issuer + subject`만 연결 키로 사용하며 이메일 일치로 기존 계정을 흡수하지 않는다. 기존 계정 연결은 bearer 세션으로 명시적으로 시작하고 제공자에서 다시 인증한다. authorization-code 응답은 브라우저 cookie와 state·nonce·PKCE S256에 묶고, 앱 bearer token을 URL에 넣는 대신 짧은 수명의 일회용 HttpOnly 완료 cookie를 교환한다. [운영 설정과 절차](../../deploy/README.md#선택-조직-로그인-oidc)

`openidconnect` 4.0.1의 [공식 manifest](https://github.com/ramosbugs/openidconnect-rs/blob/4.0.1/Cargo.toml)는 MIT·Rust 1.65를 선언한다. 제품은 기존 MSRV 1.88을 유지하고 reqwest·rustls feature만 사용하며 서명·OAuth 처리를 직접 구현하지 않는다. 실제 선택 버전·종속성은 Cargo.lock으로 고정한다. 단위 테스트는 SDK가 잘못된 서명·issuer·audience·nonce·만료를 거부하는지 확인하며 실제 provider·브라우저 동작은 별도 `task verify:identity` 결과를 요구한다.

순수 조직 계정의 CLI 연결은 현재 bearer로 명시적으로 발급하는 개인 token으로 제공한다. 기존 `Store.session`을 재사용해 사용자·프로젝트 ACL·작성자를 유지하고 1~720시간 만료를 서버에서 적용한다. private `identity_cli_tokens` metadata와 session hash만 저장하며, 생성 응답 한 번 외에는 원문을 조회할 수 없다. 목록은 label·fingerprint·생성/만료만 반환하고 일반 logout·사용자 비활성화는 FK cascade로 metadata도 회수한다. token 폐기는 활성 협업 연결에 권한 재검사를 보내며 다른 로그인 세션을 유지한다. 이 metadata는 SQLite 전체 백업에 포함된다. [실제 10개 경로](evidence/2026-10-21-identity-cli-tokens.json), [백업 회귀 코드](../../crates/wa-server/src/identity_tests.rs), [CLI 실제 명세](cli-and-agent.md)

공유 오브젝트의 payload와 확장 식별자·버전은 문서 계약에 두고, plugin UI·로컬 실행 capability는 별도 host 경계를 사용한다. 확장 미설치·불일치 시에도 payload를 보존한다. 실제 terminal·DB·Git·browser host와 커스텀 renderer·migration의 검증은 단순 JSON 필드나 표시 예제로 완료 처리하지 않는다. 구체 runtime의 채택·지원 범위는 해당 구현과 증거를 추가할 때 이 문서에 기록한다.

배포는 [Dockerfile·Compose와 운영 절차](../../deploy/README.md)로 소스 빌드·비root runtime·지속 volume·healthcheck·선택 TLS reverse proxy를 제공한다. Docker 배포 파일 작성과 Linux의 외부 SaaS 없는 설치·두 사용자 편집·백업·다른 서버 복원은 별도 단계다. [Taskfile](../../Taskfile.yml)의 `check`는 Rust·웹 정적 검사·테스트·빌드와 문서·레퍼런스를 실행하고, 실제 협업은 `task e2e`로 별도 실행한다.

### 고정 레퍼런스의 적용과 차이

다음은 [lock](../../reference/sources.lock.json)의 checkout에서 실제 소스를 읽어 비교한 내용이다. 테스트 소스·구현의 존재와 해당 프로젝트의 실행 성공을 구분하며 레퍼런스 코드를 제품으로 복사하지 않았다.

| 프로젝트·commit | 확인한 파일·소스 경계 | WorkAnything에 적용할 점·차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | [engine Session::execute](../../reference/figcraft/crates/engine/src/lib.rs), [widget ABI](../../reference/figcraft/crates/plugin/src/widget.rs) | 명령 후 구조·권한·유한 좌표를 검증하고 실패 시 원복하는 공통 경계를 참고한다. widget은 Frame/Text/Rectangle/Ellipse/Image 조합과 제한된 상태·클릭 입력이며 실제 PTY·DB 입력 surface를 제공하지 않는다. 제품은 텍스트 CRDT와 서버 ACL·내구성 검증을 추가한다. |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [edit Tx::commit](../../reference/desigma/crates/desigma-engine/src/edit.rs) | 드래그·속성·구조 변경을 한 undo 단위로 묶고 clone에서 확인한 뒤 설치하는 경계를 참고한다. 로컬 history를 다인 선택적 undo라고 간주하지 않고 사용자별 CRDT origin·동시 변경 보존을 별도 검증한다. |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [preview runtime host](../../reference/openpencil/crates/op-preview-core/src/lib.rs), [collab 범위](../../reference/openpencil/crates/op-collab/README.md), [auth NOTICE](../../reference/openpencil/crates/op-auth-bridge/NOTICE) | 저장 문서를 복제한 runtime과 원본을 분리하는 host 경계를 참고한다. 공개 협업 코어만으로 production issuer·자체 인증이 확보되지 않으므로 별도 자체 계정·토큰·ACL을 구현한다. private prebuilt 인증 artifact는 사용하지 않는다. |

FigCraft·Desigma의 MIT 고지와 OpenPencil의 MIT 및 별도 auth NOTICE를 확인했다. 구조 비교만으로 자산·브랜드·vendor 전체의 재사용 권한을 일반화하지 않는다. 자세한 plugin·terminal·DB 제약은 [기존 조사](../research/object-model-and-extensions.md)를 유지한다.

아래 1~10절은 구현 전부터 유지한 계약 초안과 검토 근거다. 새 결정과 충돌하는 후보 기술·명령 예시는 확정 구현으로 해석하지 않는다. 최종 완료 범위는 TODO 전체다.

## 1. 먼저 지킬 설계 원칙

### 2026-10-21 데스크톱 셸 구현·검증

현재 종료 경로는 저장 확인 요청, 자체 서버 정리, 최종 종료를 각각 하나의 진행 중 작업으로 합친다. 겹친 종료 요청이 서버 정리를 앞질러 앱을 끝내지 않으며, 사용자가 종료 확인을 취소하면 다음 요청에서 다시 확인한다. [실제 종료 재진입 검증](evidence/2026-10-21-desktop-quit-reentry.json)은 이전 제품에서 정지한 자체 Rust 서버를 남기는 실패를 진단 로그 유무 각각에서 재현했고, 수정 제품에서는 약 6.3초의 정리를 기다린 뒤 서버와 앱이 모두 종료됐다. 이는 뒤에서 다루는 단일 요청의 Chromium native 종료 지연과 별개의 결함이다. VM의 확인창 취소·중복 검사는 실제 OS 대화상자 조작과 구분한다.

[저장 확인 후속 수리](evidence/2026-10-21-desktop-save-guard.json)는 UI 문구 정규식이 연결 중·권한 회수 상태의 미반영 변경과 조회 실패를 놓치던 세 경로를 재현한 뒤, `data-wa-save-state` v1 계약으로 바꿨다. 현재 문서는 실제 세션의 연결 상태·pending 수·기기 준비/저장 완료·오류 여부를 제공한다. 문서함·로그인·읽기 전용 고정 문서는 명시적인 `none`이며, 누락·중복·형식 오류·조회 실패는 `unknown`으로 구분한다. 온라인·pending 0·기기 저장 완료·오류 없음일 때만 확인을 생략하고, 나머지는 사용자가 계속 작업하거나 종료하도록 한다. 연결 설정을 바꾸며 문서를 닫는 경로에도 같은 판정을 적용한다. 이는 현재 상태 조회이며 outbox flush·새 쓰기·전체 문서 검색을 수행하지 않는다.

생산 패키지 `370475fd`의 실제 앱·WebSocket·권한 변경에서 denied/connecting의 pending 1·기기 저장 완료, 권한 복구 후 서버 ACK·기기 저장 완료와 문서함을 확인했다. 두 미완료 상태의 실제 main 종료 경로에는 모의 취소 응답을 사용했고, 저장 완료/문서함은 정확한 패키지 predicate를 독립 VM에서도 판정했다. 실제 OS 확인창 조작으로 확대하지 않는다. 마지막 공개 SDK 종료·서버 정리는 약 3.16초에 통과했으며 DPO·서버 정리·최종 종료 gate는 이전 코드와 동일하다. 이 수리는 별도의 간헐 native 종료 지연을 해결했다는 증거가 아니다.

[같은 저장 확인 패키지의 GPU 회귀](evidence/2026-10-21-desktop-save-guard-gpu.json)는 실제 렌더링·같은 client의 peer 변경 적용·DPO DB 부재와 정상 종료 3회를 추가 확인했다. 약 839/233/321ms에 앱·서버·owner가 정리됐으며 실패가 없어 실패 후 스레드 표본은 수집하지 않았다. 저장 확인 수리의 실제 제품 회귀이며 기존 간헐 종료 실패의 원인을 확정한 것은 아니다.

[데스크톱 소스](../../apps/desktop/main.cjs)는 Electron 44.9.2의 얇은 셸이며, Rust 서버·CLI와 이미 검증한 React/Yjs UI를 그대로 사용한다. Tauri의 OS별 WebView·외부 자식 창 합성을 통과했다고 간주하지 않았다. 하나의 Chromium 렌더링 경로를 웹과 데스크톱에서 재사용해 실제 제품 흐름을 먼저 검증하는 선택이다. 대가로 Electron 공식 macOS 런타임만 약 308MB이며 OS WebView를 재사용하는 후보보다 배포 크기가 크다. Electron은 MIT, 공식 @electron/packager 20.3.0은 BSD-2-Clause이고 설치 metadata의 Node 최소 버전은 둘 다 22.12다. 빌드 환경 Node 22.16이 이를 충족하며 실제 앱에는 Node 24.22·Chromium 152가 포함됐다. [Electron 공식 README](https://github.com/electron/electron#platform-support), [격리 지침](https://www.electronjs.org/docs/latest/tutorial/security), [Packager](https://electron.github.io/packager/main/)와 설치된 LICENSE를 확인했다. 공식 README의 대상은 macOS 13 이상, Windows 10 이상과 지원되는 Linux이며 이번 네이티브 실행 검증은 macOS arm64뿐이다.

- 원격 앱 창은 `nodeIntegration:false`, `contextIsolation:true`, `sandbox:true`, `webSecurity:true`, `webviewTag:false`이며 preload가 없다. 파일·custom scheme 탐색과 권한 요청을 막는다. 별도 bundled 설정 창에만 검증된 endpoint·연결·폴더·CLI 힌트 IPC가 있으며 호출 창과 정확한 file URL을 검사한다. 앱 인증 token·사용자 웹 쿠키를 읽거나 외부 agent에게 전달하지 않는다.
- 로컬 모드는 앱 전용 userData에 SQLite·로그·포트를 둔다. 기본 runtime host는 꺼져 있고 inherited `WA_*` 실행 환경을 전달하지 않는다. 포트는 같은 origin의 브라우저 복구 데이터를 위해 유지하며, 충돌할 때 임의의 새 origin으로 옮기지 않는다. remote 모드는 사용자의 HTTPS 서버 또는 loopback에 연결한다. 사용자 선택 없이 기존 서버·프로필·실행 프로세스를 종료하지 않는다.
- Electron single-instance와 서버의 OS owner lock을 함께 사용한다. 종료 시 renderer 연결을 닫고 자식 stdin을 종료한다. 서버의 opt-in `--exit-on-stdin-close`는 부모가 강제 종료되어도 graceful shutdown을 시작한다. 소유 서버의 예기치 않은 종료는 제한된 재시작으로 복구한다. 공유 문서에는 경로·PID·port·local profile을 기록하지 않는다.
- [패키징 도구](../../scripts/dev/desktop.mjs)는 준비된 Rust release·웹 파일·Agent Skills를 복사해 `.app`을 만들고 local ad-hoc 서명을 검증한다. Electron·Chromium·Packager와 `deploy/notices`의 고지를 새 패키지에 보존한다. [웹 완료 manifest](../../apps/web/build-ready.mjs)는 `index.html`과 전체 파일 hash를 기록하며 패키징 전후 원본과 복제본을 검사한다. 다른 빌드가 dist를 갱신하는 동안 일부 파일만 복사된 실패를 발견해 이 검사를 추가했다. 이전 실패 패키지·근거는 보존했다.

`task build:release` → `task desktop:package` → `task desktop:run`으로 현재 플랫폼 앱을 만든다. `task desktop:test`는 endpoint/CLI quoting과 불완전한 웹 빌드 거부 검사를 수행하고, `task verify:desktop`은 패키징된 실행 파일을 임시 profile로 실제 실행한다. 배포·공개 release·Apple Developer ID notarization·Windows/Linux installer는 실행하지 않았다.

실제 11경로 통과 근거는 `.analysis/product-runs/2026-10-21T03-34-26-552Z-desktop-a8566872/desktop.json`이다. GUI 프로젝트·캔버스·본문 생성, 독립 로그인한 bundled CLI의 변경 반영, 원격 renderer의 Node/preload/bridge 부재, zoom 125%·포커스, 같은 긴 본문의 브라우저/네이티브 clip 비교, single instance, 소유 Rust 서버 SIGKILL 자동 복구, 정상 종료 뒤 복구, main SIGKILL 뒤 EOF shutdown·owner lock 재획득, 별도 self-host 서버가 앱 종료 뒤에도 유지되는 경로를 검사했다. 앱·웹·binary hash는 각 build manifest에 남겼으며 검증한 앱은 `apps/desktop/dist/2026-10-21T02-18-05-595Z-8ce7eaf9/WorkAnything-darwin-arm64/WorkAnything.app`이다. 종료 후 해당 앱 프로세스가 0개인 것도 확인했다.

이 macOS 셸 시험의 한글은 Chromium `Input.imeSetComposition`의 조합 시작·갱신·종료와 정확한 저장 본문을 확인했다. 실제 macOS 두벌식 입력 소스로 확장하려고 CUA `getApp("WorkAnything")`를 호출했으나 응답 없이 4,422초 대기한 뒤 중단됐다. 별도 bounded 시험은 180초에 실패·정리됐고 원래 ABC 소스는 바뀌지 않았다. 따라서 이 셸 실행에서 실제 macOS 입력기·하드웨어 키보드는 미검증이며 CDP 입력으로 대체 통과 처리하지 않는다. 후속 [격리 Linux 실제 IBus 제품 시험](linux-input-verification.md)은 별도 OS 입력기 근거다. 임의 외부 OS 창·native child WebView 합성·공유 browser 세션·원격 preview도 이 macOS 셸 검증의 완료 범위가 아니다.

외부 OS 창의 macOS bounded probe(당시 `../../scripts/tests/native-capture.mjs`, 2026-10-24 폐기 도구 제거)와 [당시 결과](evidence/2026-10-21-native-window.json)는 **blocked**로 보존한다. screen permission은 granted, 자신의 임시 창의 native ID와 고유 제목이 모두 일치하고 visible이었으나 OS focus는 false였다. 같은 창만 대상으로 한 `screencapture -l`은 이미지를 만들지 못했고, 같은 source의 getDisplayMedia stream track은 live 상태로 생성됐지만 첫 decoded frame의 크기와 readyState가 0으로 남아 4초에 중단됐다. 이 환경은 반복하거나 권한을 바꾸지 않았다. 후속 [별도 Linux X11 자체 창 능력 시험](evidence/2026-10-21-linux-native.json)은 OS XTest 입력·exact native ID의 720×480 decoded frame·125% native 합성을 통과했다. [실제 IBus 공동 편집과 지원/한계](linux-input-verification.md)를 함께 읽으며 Linux 능력 시험을 제품의 임의 외부 앱 창 통합이나 Windows·Wayland/PipeWire 지원으로 확대하지 않는다. 브라우저/CDP screenshot은 OS capture로 집계하지 않는다.

## 실행 브라우저 host와 프리뷰 소스 계약

후속 [실제 Linux 제품 7경로](evidence/2026-10-21-linux-desktop.json)는 현재 main.cjs·생산 웹·새 Linux Rust/CLI와 실제 BrowserHost를 함께 실행해 선택한 Electron 이미지 합성을 검증했다. [macOS와 비교](linux-desktop-verification.md)에서 native125%/phone150%·clip·가림·실제 XTest OS click/key·GUI snapshot을 구분한다. network:none에서도 actual WS 결과가 판단하도록 onLine heuristic 차단을 제거했고, 원격 제어 pointer의 기본 초점 이동을 막아 키보드 초점을 보존했다. Windows·Linux installer는 미검증이며 미도입 native child WebView를 새 필수 조건으로 삼지 않는다. 임의 외부 OS 창 기능과 standalone capability의 기존 한계도 유지한다.

[BrowserHost](../../apps/browser-host/engine.mjs)는 별도 opt-in Node 프로세스가 Playwright 1.64.1의 실제 Chromium context를 소유한다. 설치된 package metadata의 Apache-2.0·Node >=20과 공식 [Docker sandbox 안내](https://playwright.dev/docs/docker)를 확인했다. 일반 브라우저·Electron 앱은 동일한 인증 proxy의 JPEG 프레임과 제한된 입력 RPC를 사용한다. 임의 사이트를 앱 origin의 iframe이나 Node 권한을 가진 WebView로 실행하지 않으며, Pen의 원본 코드는 복사하지 않았다. 이 선택은 캔버스 DOM의 pan·zoom·clip·가림을 재사용하는 대가로 현재 최대 2fps와 압축 이미지 전송 비용을 가진다. native child WebView와 같은 렌더링 비용·프레임율이라고 표현하지 않는다.

기본 세션은 사용자별 별도 메모리 context다. 페이지의 쿠키와 로그인 상태는 host에만 남고 다른 개인 세션에 복사되지 않는다. 소유 운영자가 실제 화면의 팀 공개에 동의하면 같은 context·page를 공유하며, 명시한 편집자 한 명만 입력한다. [Rust proxy](../../crates/wa-server/src/live_browser.rs)는 매 요청 현재 canvas ACL을 확인하고 사용자·입력 권한을 서버 계정으로 덮어쓴다. 세션 생성·공유·입력 담당 변경은 프로젝트 관리자이면서 서버 관리자인 소유자에게 제한한다. 조작을 넘겨받은 편집자는 키·마우스·텍스트·스크롤 RPC만 호출한다. 앱 bearer와 private host token·실행 환경·장치 경로는 브라우저에 주입하지 않는다. 업로드·다운로드·페이지 대화상자·권한 요청은 허용하지 않는다.

[브라우저 오브젝트 UI](../../apps/web/src/BrowserPanel.tsx)는 프레임 이동과 내부 조작·요소 선택을 구분하고 Escape로 캔버스에 돌아온다. 화면 크기·페이지 zoom은 물리 프레임 좌표에 변환하며 새 크기의 화면이 도착하기 전 입력을 막는다. 명시적으로 고정한 PNG는 자체 첨부이며 `data.snapshot`에 공개 URL·반영 소스·선택 요소·작성 시점만 기록한다. 실행 URL/query·쿠키·host token·실제 workspace 경로·세션 ID는 문서에 기록하지 않는다. 검토 의견은 공통 `data.review.comments.<uuid>`를 사용하고 작성 당시 소스 지문과 선택 요소를 보존한다. 현재 소스가 달라졌으면 기존 의견을 지우거나 다른 작성자의 상태를 덮어쓰지 않고 재검토 경고를 파생 표시한다. live 페이지의 입력 자체는 문서 undo 대상이 아니다.

현재 소스는 [runtime의 preview_source](../../crates/wa-server/src/runtime.rs)가 허용한 일반 checkout/Git worktree에서 HEAD와 tracked/untracked 파일 내용·실행 비트·symlink 대상을 hash한다. Git ignored 파일은 제외하고 파일명 UTF-8, 5000파일, 파일당 2MiB, 전체 20MiB·5초로 제한하며 submodule이나 확인할 수 없는 경로는 확인 불가다. 실제로 로드된 DOM의 `<script id="workanything-preview" type="application/json">` 표식에 고정한 revision/fingerprint와 일치할 때만 소스 일치로 표시한다. 최신 서버 metadata endpoint가 달라져도 기존 페이지는 이전 코드를 실행할 수 있으므로 endpoint만으로 최신으로 바꾸지 않는다. 보고가 없으면 확인 불가, 다르면 이전 소스의 실행물이다. 제공자의 자기 보고를 독립된 빌드 증명으로 오해하지 않도록 UI와 [운영 안내](../../deploy/browser-host/README.md)에 경계를 기록한다.

호스트 프로세스·메모리 context는 정지 시 종료되며 고정 PNG·검토·문서는 공통 SQLite/첨부 저장에 남는다. 별도 [선택 컨테이너](../../deploy/browser-host/compose.yml)는 non-root·Chromium sandbox true·공식 seccomp 원문에 userns 내부 `chroot` 허용 규칙 하나만 추가한 profile·읽기 전용 rootfs·별도 /dev/shm을 사용한다. sandbox를 지원하지 않는 환경에서 no-sandbox/privileged로 자동 전환하지 않는다. 프로필의 원문 commit과 Apache 고지는 [배포 출처](../../deploy/browser-host/upstream-tag.json)에 보존했다. 컨테이너 구성의 존재, 같은 호스트의 여러 프로세스, 다른 물리 장치에서의 접근은 각각 다른 검증 범위다.

[실제 Linux sandbox 비교](evidence/2026-10-21-browser-sandbox.json)에서는 원본 profile에 cap_drop ALL을 조합했을 때 Chromium의 userns 내부 chroot가 거부되어 zygote SIGTRAP가 발생했다. Docker는 외부 CAP_SYS_CHROOT를 제거한 시점의 조건으로 seccomp 허용 규칙을 만들므로 이후 userns에서 얻는 내부 capability와 구분된다. syscall 하나를 허용한 파생 profile에서는 기존 safe env와 빈 private HOME 조건이 모두 통과했다. 외부 capability와 Chromium sandbox를 유지한 결과이며 no-sandbox·SYS_ADMIN·unconfined 우회가 아니다.

[원격 실행 3경로](evidence/2026-10-21-browser-remote.json)는 macOS Rust/CLI에서 직접 resolve할 수 없는 private DNS의 Linux preview를 별도 BrowserHost가 열고, 같은 실제 session의 입력·JPEG·PNG를 인증 proxy로 전달했다. source-pinned arm64 image, non-root, readonly rootfs·제한된 syscall·인증 누락 거부·CLI 0600 파일과 base64 stdout 제외·fixture 삭제를 확인했다. 해당 단일 프레임은 JPEG 7,805 bytes·캡처 71ms, PNG 5,647 bytes였다. 물리 두 장치·WAN 비용·부하 성능으로 일반화하지 않으며 전체 공유 UI 비용은 별도 실제 다인 시험에서 측정한다. [실제 PNG](../screenshots/product-browser-2026-10-21/remote-linux-preview.png)도 시각 확인했다.

device preset과 페이지 zoom은 CDP metrics를 사용하므로 일반 `page.screenshot()`이 SDK 내부의 초기 1280 viewport로 clip하는 통합 문제를 실제 GUI 시험에서 발견했다. 같은 Playwright 세션의 `Page.getLayoutMetrics`와 `Page.captureScreenshot`로 현재 CSS scroll offset·물리 크기를 고정하고, 프레임과 입력을 같은 큐에 넣어 전환 시 치수 불일치를 막았다. 실제 JPEG decode 결과가 phone 390×844와 일치하는 회귀를 host 시험에 포함했다. 이미지 encoder나 브라우저 엔진을 직접 구현한 것이 아니며 SDK의 Chromium screenshot 소스를 확인한 통합 보정이다.

[최종 두 GUI·CLI·패키지 8경로](evidence/2026-10-21-browser-ui.json)는 모든 항목이 통과했고 실행 중 source 변경이 없다. 같은 DOM의 입력 담당자를 넘기고 관찰자 입력을 거부했으며, phone390×844/zoom150%·스크롤·요소 pick·실제 CDP 한글 조합·고정 PNG를 검사했다. PNG는 HTML의 내장 이미지와 ZIP 자산의 hash가 일치하고, 독립 HTML 외부 요청0·PDF image를 확인했다. macOS 실제 패키지의125% zoom·clipping·가림 레이어의 입력 차단/제거 후 입력도 통과했다. 숨은 textarea의 기본 focus가 화면 밖 키보드 위치로 canvas를 scroll해 mouse-down/up 좌표를 바꾸는 실제 결함을 찾아 `focus({preventScroll:true})`로 고쳤다. 물리 OS 입력기·다른 OS native renderer 통과를 뜻하지 않는다.

소스 시험은 Git 추적 HTML을 빌드한 뒤 source를 바꾸어 stale, 최신 서버 metadata만 갱신해도 열린 DOM은 stale 유지, 실제 build/reload와 GUI/프레임 revision이 맞을 때 fresh, marker가 없을 때 unknown을 확인했다. 기존 source에 작성한 의견의 재검토 경고도 확인했다. private cookie는 별도 개인 context에 복사되지 않았고 공유 해제·ACL 회수 뒤 읽기를 거부했다. host 종료 뒤에는 고정 PNG와 문서가 남았으며 Rust 서버 재시작은 기존 core/desktop 시험 범위다.

두 GUI 시험의 기록 시점에는 실제 JPEG12프레임, 총160,957 bytes, 캡처 wall time221ms(평균13,413 bytes/18.4ms), host RPC69회였다. HTTP/TLS header·내부 base64 overhead·전체 프로세스 CPU 사용률은 포함하지 않는다. 단일 임시 문서와 두 GUI의 결과이며 최대4세션 부하·WAN·모바일 장치 benchmark로 확대하지 않는다. [보존 캡처와 manifest](../screenshots/product-browser-2026-10-21/README.md)를 직접 시각 확인했다.

비교한 OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 [preview runtime](../../reference/openpencil/crates/op-preview-core/src/lib.rs)은 원본 문서와 파생 실행 host를 분리하는 참고다. FigCraft/Desigma 공통 명령·트랜잭션과의 비교는 앞 표를 유지하며, 이들에서 실제 브라우저 세션 전송·입력 권한·프리뷰 소스 증명이 확보됐다고 가정하지 않았다. Pen의 Electron webview/live/freeze는 [기존 정적 관찰](../analysis/pen-app.md)의 근거이며 WorkAnything의 실행 통과 증거로 쓰지 않는다.

1. 데스크톱, CLI, 에이전트가 같은 Rust 코어의 명령과 검증 규칙을 사용한다.
2. 프레임의 영속 문서, 접속자의 일시 상태, 각 컴퓨터의 실행 상태를 구분한다.
3. 하나의 프레임을 공유하는 기능과 그 안의 앱 세션을 함께 조작하는 기능을 구분한다.
4. 로컬 저장·복구와 네트워크 협업을 처음부터 함께 설계하고, 자체 서버에 연결한 두 클라이언트로 검증한다.
5. 초기에는 소수의 프로세스와 얇은 어댑터로 구성한다. 프레임마다 서비스나 별도 데몬을 만들지 않는다.
6. 기본 공동 편집과 작은 커스텀 오브젝트의 확장 경로를 함께 검증한다. 저장소·실행 화면·의견을 연결하는 흐름은 대표 검증 시나리오로 사용하며, 오브젝트별 표시·편집·실행 범위는 단계적으로 늘린다.
7. 사용자가 이미 가진 모델·구독·에이전트를 CLI·Agent Skills·plugin으로 연결한다. WorkAnything의 별도 AI 구독·크레딧·중개요금 없이 쓰는 경로를 우선하며, 모델 연결 없이도 수동 협업이 가능해야 한다. MCP는 2026-10-21 사용자 결정으로 이번 구현·완료 조건에서 제외한다.

## 2. Rust와 UI의 범위

사용자의 “Rust로 만들기”가 공유 코어와 실행 파일만 의미하는지, UI 작성 언어까지 의미하는지는 아직 확정되지 않았다. 다음 선택지를 구분해서 결정해야 한다.

| 후보 | Rust의 역할 | 이 제품에서의 장점 | 먼저 검증할 부분 |
| --- | --- | --- | --- |
| Tauri + 웹 UI | 문서·저장·동기화·Git·CLI를 Rust로 구현 | 문서 편집기, 코드 편집기, 웹 프리뷰, Swagger UI 같은 콘텐츠를 한 렌더링 환경에서 다루기 좋음 | OS별 WebView 차이, 줌·클리핑·포커스·IME, 웹 콘텐츠 격리 |
| Tauri + Rust/WASM 웹 UI | 코어와 웹 UI를 Rust로 작성 | Rust 사용 범위를 넓히면서 WebView 콘텐츠를 유지 | 웹 라이브러리 바인딩, 빌드 흐름, 편집기 통합 비용 |
| 순수 Rust 네이티브 UI | 코어와 UI 모두 Rust로 구현 | 캔버스 렌더링과 입력을 직접 제어 | HTML 콘텐츠를 위한 별도 WebView 결합 또는 대체 구현 비용 |

**우선 검증 후보는 Tauri이며, 브라우저 합성 실험을 통과해야 채택한다.** 이는 서로 다른 상호작용 콘텐츠를 통합하기 위한 후보 판단이며 확정된 스택은 아니다. Tauri는 Rust 코어와 OS WebView의 구조를 사용한다. Windows는 WebView2, macOS는 WKWebView, Linux는 WebKitGTK를 사용하므로 한 플랫폼에서의 성공만으로 동작을 일반화하지 않는다. [Tauri 프로세스 모델](https://v2.tauri.app/concept/process-model/)

[Pen.app 분석](../analysis/pen-app.md)에서 다루는 Electron의 live webview·스냅샷 전환과 캔버스 합성을 Tauri가 동일하게 제공한다고 가정하지 않는다. 임의 브라우저 프레임의 축소, 크기 변경, 클리핑, 가림, 입력과 포커스를 먼저 실행 검증한다. 실패하면 다른 셸/합성 구조를 비교하거나, 지원 콘텐츠를 제한하는 제품 결정을 명시적으로 내려야 한다. 제한된 프리뷰의 성공을 범용 브라우저 프레임의 성공으로 기록하지 않는다.

Rust로 웹 UI를 작성하는 선택지도 있다. Tauri는 Leptos용 가이드를 제공하지만, 해당 가이드의 예제는 Leptos 0.6 기준이라고 명시되어 있다. 구현 시점에 현재 호환 조합을 다시 검증해야 한다. [Tauri Leptos 가이드](https://v2.tauri.app/start/frontend/leptos/)

네이티브 후보인 egui/eframe은 Rust UI를 데스크톱과 웹에 제공한다. 웹 문서와 편집기를 곧바로 같은 방식으로 통합할 수 있는지는 별도 문제이므로, 네이티브 후보를 선택할 때는 실제 프레임 콘텐츠로 비교한다. [egui 공식 저장소](https://github.com/emilk/egui)

## 3. 공유 Rust 코어와 얇은 어댑터

초기 구조는 Cargo workspace 안의 공유 코어, 데스크톱, CLI, 셀프호스팅 서버를 함께 고려한다. 서버는 첫 실험부터 동기화·인증·저장을 제공한다. Agent Skills·plugin도 핵심 통합 경로로 설계하고, CLI와 같은 명령을 사용한다. 아래 이름은 설명용이다.

```mermaid
flowchart TB
    Person[사람] --> Desktop[데스크톱 UI]
    Terminal[터미널] --> CLI[독립 CLI]
    Agent[사용자 모델의 외부 에이전트 + skills/plugin] --> CLI
    Desktop --> Commands[공유 명령 API]
    CLI --> Commands
    Commands --> Core[Rust 코어: 모델 · 검증 · 변경]
    Core --> Storage[로컬 저장 · 복구]
    Core --> Sync[문서 동기화]
    Core --> Local[로컬 Git · 파일 · 프리뷰 연결]
    Sync <--> Relay[셀프호스팅 서버: 인증 · 동기화 · 저장]
    Relay <--> Peers[다른 참여자의 코어]
```

| 구성 | 책임 | 경계 |
| --- | --- | --- |
| 공유 코어 | 프레임 모델, 명령 검증, 문서 변경, 가져오기·내보내기 | UI 프레임워크와 CLI 출력 형식에 의존하지 않음 |
| 저장 어댑터 | 변경 기록, 스냅샷, 자산 저장, 잠금, 복구 | 문서 변경 규칙은 코어를 따름 |
| 데스크톱 어댑터 | 캔버스, 입력, 프레임 렌더러, OS 창과 메뉴 | 파일·Git·프로세스 접근은 코어 경로를 사용 |
| CLI 어댑터 | 인자·표준 입력, JSON 출력, 종료 코드 | GUI 없이 실행 가능 |
| 동기화 어댑터 | 연결, 권한 확인, 변경 전송, 재접속 | CRDT 병합과 네트워크 권한을 혼동하지 않음 |
| agent skills | 제품을 읽고 수정하는 절차, 예시, 검증 순서 | 실행 기능과 권한은 CLI가 담당 |
| agent plugin 연동 | 사용자 에이전트 호스트에 CLI·skills 연결 | 호스트별 형식은 미정이며 문서 권한을 우회하지 않음 |

데스크톱이 문서를 열고 있지 않으면 CLI가 코어와 저장소를 직접 사용한다. 데스크톱이 열고 있는 문서에는 CLI가 로컬 IPC로 명령을 전달하는 방식을 제안한다. 동일 저장소를 두 프로세스가 무단으로 덮어쓰지 않도록 문서 소유자와 잠금 규칙을 둔다. 이를 위해 항상 켜져 있는 데몬이 필요한 것은 아니다.

로컬 IPC의 구체적인 전송 방식은 플랫폼 검증 후 결정한다. 명령 스키마는 CLI 직접 실행과 IPC 실행에서 동일하게 유지한다. 연결에 실패하면 원본 파일을 우회 수정하지 않고 명확한 오류를 반환하도록 설계한다.

## 4. 캔버스와 프레임 모델

캔버스는 프레임의 위치와 관계를 다루고, 프레임 렌더러는 콘텐츠의 표시와 조작을 다룬다. 화면 전체를 한 장의 이미지로 저장하는 구조보다 의미 있는 프레임 모델을 우선한다.

프레임에는 다음 정도의 공통 정보가 필요하다.

```text
Frame
  id                 변경되지 않는 식별자
  kind               markdown | image | code | diagram | openapi | preview | workspace
  contentVersion     해당 프레임 콘텐츠의 형식 버전
  title              사용자에게 보이는 이름
  transform          캔버스 좌표의 위치와 크기
  orderKey           겹침 순서
  parentId?          그룹 관계
  content            종류별 구조화된 문서 또는 문서 참조
  sourceRef?         관련 소스의 참조
```

문서 수준에서 source, asset, relation, annotation과 decision을 관리하고 프레임 ID로 연결한다. workspace와 실행 프리뷰 참조는 해당 종류의 typed content와 장치별 binding으로 표현한다. 정확한 스키마와 종류 이름은 [프레임 모델](frame-model.md)에서 관리한다. 코드와 시안의 관계는 위치가 가깝다는 이유만으로 추측하지 않고 명시적인 참조로 표현한다.

위 `kind`는 초기 내장 렌더러의 예시이며 지원 종류를 닫힌 목록으로 제한하지 않는다. 필수 플러그인/확장 경로는 새 오브젝트의 식별자·버전·스키마·표시와 편집·명령을 등록하고, 변경을 같은 코어 검증·동기화·undo·저장 경로에 연결해야 한다. 확장이 없거나 버전이 맞지 않는 client도 payload를 보존하고 대체 표시를 제공해야 한다. 터미널·DB 연결 등 실행 기능은 host 어댑터와 명시적 권한을 사용하며 비밀정보를 문서 payload에 자동 포함하지 않는다. 자체 운영 환경의 설치·배포·백업도 확장 계약에 포함한다.

프레임 렌더러가 필요로 하는 기능을 선언하더라도 스스로 OS 권한을 얻는 허가증이 되지는 않는다. 실제 허용은 로컬 설정과 명령 API가 판단한다. 외부 콘텐츠를 단순히 프레임으로 가져왔다고 파일·Git·프로세스 접근을 주지 않는다.

초기 렌더링 후보는 하나의 주 WebView 안에 캔버스와 신뢰할 수 있는 내부 프레임 UI를 두는 구조다. 기본 문서·코드·다이어그램은 내장 DOM 렌더러로 구성한다. 임의 외부 사이트를 여는 브라우저 프레임은 별도 출처·세션을 갖는 임베드 WebView 후보로 구분한다. 내부 DOM 프레임, iframe과 네이티브 자식 WebView는 같은 기능으로 취급하지 않는다.

임의 브라우저 프레임은 캔버스 카메라 변환과 함께 움직이는지, 축소·가림·클리핑이 가능한지, 비활성 상태의 스냅샷과 live 상태를 오갈 수 있는지가 채택 조건이다. 주 WebView의 CSS 변환만으로 자식 네이티브 WebView까지 동일하게 변환된다고 가정하지 않는다. 실제 배치와 합성 방식은 [MVP의 M0 실험](mvp-roadmap.md)에서 결정한다.

화면 밖 프레임은 편집기와 실행 콘텐츠의 활성화를 줄이고, 낮은 배율에서는 가벼운 미리 보기를 사용할 수 있다. 상세 정책은 성능 측정 전에는 확정하지 않는다. 저장 상태는 렌더러 활성화 여부에 영향을 받지 않아야 한다.

입력은 “프레임 선택·이동”과 “프레임 내부 편집·조작”을 구분한다. 특히 스크롤, 드래그, 단축키, 텍스트 선택, 한글 IME가 어느 계층에 전달되는지를 초기 실험에서 확인한다.

## 5. 세 종류의 상태

| 상태 종류 | 예시 | 보관·동기화 제안 |
| --- | --- | --- |
| 영속 협업 문서 | 프레임 목록, 배치, 본문, 연결선, 의견·결정, 소스 참조, 공유 자산 참조 | 로컬 저장과 문서 동기화 대상 |
| 일시적 참여 상태 | 접속자, 커서, 선택, 드래그 미리 보기, 발표자 시점 | 만료 시간이 있는 presence 채널 |
| 장치별 실행 상태 | 절대 경로, PID, 로컬 포트, 인증정보, WebView 세션 | 장치별 저장소·실행 호스트에서 관리. 공유가 필요한 상태 설명만 별도 발행 |

Automerge는 Rust 구현, 문서 단위 동기화 프로토콜과 바이너리 저장 형식을 제공하므로 공유 Rust 코어의 CRDT 후보로 검토한다. 동기화 프로토콜은 신뢰할 수 있는 순서 보장 전송을 전제로 한다. 인증, 접근 권한, 중계, 저장 한도와 재접속 정책까지 제공하는 완성된 제품 백엔드로 간주하지 않는다. [Automerge Rust 문서](https://automerge.org/automerge/automerge/), [동기화 프로토콜](https://automerge.org/automerge/automerge/sync/index.html)

CRDT 선택은 코드 편집기 연결, 한글 텍스트, 오프라인 편집과 재접속을 함께 실험한 뒤 확정한다. Yrs/Yjs·Loro·Automerge와 서버 순서 기반 변경 처리 모델을 [동일한 시나리오](realtime-collaboration.md)로 비교한다. Rust 코어와 웹 편집기의 모델·프로토콜 호환성을 확인하며, 두 CRDT를 동일 문서의 권위 있는 원본으로 동시에 운영하는 구조는 초기 제안에서 제외한다.

커서와 접속 상태를 영속 문서 이력과 구분하는 패턴은 Yjs awareness 및 Automerge ephemeral data 문서에서도 확인할 수 있다. [Yjs presence](https://docs.yjs.dev/getting-started/adding-awareness), [Automerge 일시 데이터](https://automerge.org/docs/reference/repositories/ephemeral/)

위치와 크기는 한 번의 논리적 변경으로 다루고, 드래그 중 상태는 필요에 따라 presence로 보낸다. CRDT가 문서를 수렴시키더라도 두 사람이 같은 프레임을 동시에 옮길 때의 사용자 의도까지 해결하지는 않는다. 충돌 표시, 편집자 표시와 사용자별 실행 취소 범위를 제품 규칙으로 정해야 한다.

## 6. 프레임 공유와 내부 세션 공유

같은 프레임을 열어 보는 것만으로 내부 앱의 모든 상태가 공유되지는 않는다. 다음 표는 기본 동작의 제안이다.

| 프레임 | 함께 보존할 상태 | 기본적으로 각자 유지할 상태 |
| --- | --- | --- |
| 기획서 | 본문, 첨부, 댓글 | 스크롤, 임시 텍스트 선택 |
| 코드 블록 | 텍스트, 언어, 파일 참조 | 커서와 선택은 presence로 표시 |
| 시퀀스 다이어그램 | Mermaid 원문 | 개인 확대·스크롤 |
| OpenAPI | 명세와 문서 참조 | API 인증정보, 요청 입력, 실행 결과 |
| UI 프리뷰 | 프리뷰 정의와 배포 참조 | 각자의 세션, 폼 입력, 내부 라우트 |
| 작업 공간 | 저장소·ref·작업 참조, 공유하기로 한 결과물 | 로컬 경로, 프로세스, 포트, 환경 변수 |

발표자 따라가기는 시점이나 선택을 일시적으로 전파하는 별도 기능이다. 특정 프레임의 내부 라우트나 폼 입력까지 함께 조작하려면 해당 렌더러가 지원하는 명시적인 세션 프로토콜이 필요하다. 이를 캔버스 동기화와 동일한 기능으로 약속하지 않는다.

Swagger UI는 웹 패키지로 가져올 수 있지만, 요청을 보내는 행위와 인증정보 관리는 제품이 정해야 한다. MVP의 필수 범위는 명세 탐색이며, 명시적으로 활성화한 개인별 요청 실행은 선택적 실험으로 둔다. 전체 요청 세션 공유는 이후 범위다. [Swagger UI 설치 문서](https://swagger.io/docs/open-source-tools/swagger-ui/usage/installation/)

임의 외부 사이트는 `frame-ancestors` 같은 정책으로 임베드를 제한할 수 있다. 따라서 “모든 웹사이트를 캔버스에 삽입할 수 있다”는 계약은 만들지 않고, 불가한 경우 링크 열기와 명확한 상태 표시를 제공하는 방향을 검증한다. [W3C CSP frame-ancestors](https://www.w3.org/TR/CSP3/#directive-frame-ancestors)

OS의 임의 애플리케이션 창을 캔버스에 넣고 원격 공동 조작하는 기능은 별도 화면 캡처·전송·입력 제어 문제다. 초기 프레임 모델은 제품이 소유한 콘텐츠와 명시적으로 연동된 프리뷰를 대상으로 한다.

## 7. 작업 공간 연결, 소스 상태와 실행 프리뷰

사용자의 “워트크리”와 기사의 “워킹트리”를 Git의 별도 checkout인 `git worktree`로 확정하지 않는다. 개발 작업 공간 연결은 기존 일반 Git checkout을 붙이는 흐름부터 제공하고, 별도 Git worktree 생성·연결은 선택 기능으로 구분한다. [기사 분석](../analysis/article-3997.md)

공유 문서에는 저장소 참조, branch/ref, 작업 식별자와 결과물 참조를 저장한다. 장치별 연결 정보가 이를 실제 디렉터리와 실행 프로세스로 연결한다. Git worktree는 저장소를 공유하면서 HEAD와 index 등 일부 상태를 작업 트리별로 유지한다. 이를 그대로 여러 장치가 공유하는 캔버스 객체로 취급하지 않는다. [Git worktree 문서](https://git-scm.com/docs/git-worktree.html)

프레임은 관련 소스 경로·리비전과 실행 프리뷰를 함께 참조할 수 있어야 한다. 커밋 SHA만으로 미커밋 변경을 식별할 수 없으므로, 소스 상태에는 작업 트리 변경의 지문 또는 별도 변경 버전도 포함하는 방향을 검증한다. 비밀 파일과 전체 파일 내용을 공유 문서에 자동 복제하는 기능은 별도 범위다.

프리뷰의 최신 여부는 “지금의 소스 상태”와 “실행물이 실제로 반영한 소스 상태”를 비교해 판단한다. 단순히 URL이 열리거나 마지막 확인 시간이 최근이라는 이유만으로 최신이라고 표시하지 않는다. 빌드/프리뷰 제공자가 반영 버전을 알려주지 못하면 상태를 **확인 불가**로 둔다. 최신·오래됨·확인 불가·접근 불가를 구분하는 사용자 표시를 제안한다.

실행 참조에는 실행 호스트와 세션 식별자, 다른 참여자의 접근 가능 여부, 확인된 소스 상태와 관찰 시점을 연결한다. 같은 배포 주소를 연 참여자라도 내부 인증·폼·라우트까지 같은 상태인 것은 아니므로 공유 범위를 표시한다.

`localhost:3000`은 참여자마다 다른 컴퓨터를 가리킨다. 다른 사람이 같은 실행 화면을 보려면 공유 가능한 배포 주소 또는 별도 실행 호스트·터널 기능이 필요하다. MVP에서는 작업 공간 정보 표시, 소유 장치의 로컬 프리뷰 연결과 다른 참여자의 접근 상태를 검증하고, 원격 실행 환경 제공은 후속 단계로 둔다.

Git 변경과 프로세스 실행은 문서 편집보다 다른 실패·복구 조건을 가진다. 문서 명령이 성공했다고 clone, checkout, 빌드, 실행까지 성공한 것으로 표시하지 않는다. 각 작업의 상태와 오류를 개별 결과로 제공한다.

의견과 결정은 채팅에만 두지 않고 프레임, 필요하면 소스 위치나 화면 요소에 연결한다. 작성 당시의 소스/프리뷰 버전과 짧은 대상 설명을 보관해 변경 후에도 무엇을 논의했는지 확인하도록 한다. 대상이 바뀌면 의견을 자동 해결 처리하지 않고 재검토 필요 상태를 표시한다. 구체적인 anchor와 decision 모델은 [프레임 모델](frame-model.md)을 따른다.

## 8. 저장, 복구와 명령 계약

초기 저장 후보는 manifest, 문서 변경 기록·스냅샷, 자산을 구분하는 작업 공간 디렉터리다. 확장자와 배포 파일 형식은 아직 미정이다. 큰 이미지·첨부 파일은 CRDT 내부 값으로 반복 복제하지 않고 콘텐츠 참조로 연결하는 방향을 검증한다.

저장 설계는 다음 조건을 만족해야 한다.

- 로컬 변경의 저장 여부와 원격 동기화 여부를 구분한다.
- 성공으로 응답한 문서 변경을 재시작 후 복구할 수 있다.
- 중단된 스냅샷 교체가 마지막 정상 문서를 덮어쓰지 않는다.
- 문서 형식 버전을 기록하고, 알 수 없는 버전은 조용히 덮어쓰지 않는다.
- JSON 내보내기는 교환·검토용이며 다중 작성자가 원본 파일을 직접 수정하는 통로가 되지 않는다.

CLI 예시는 다음과 같은 사용 흐름을 설명하기 위한 제안이다. 현재 실행 가능한 명령이 아니다.

```text
wa init ./workspace
wa inspect --document ./workspace --json
wa workspace attach --document ./workspace --workspace ws_main --path ./checkout --json
wa frame add --document ./workspace --input spec.json --json
wa frame update --document ./workspace --input change.json --json
wa export --document ./workspace --format json --output ./snapshot.json --json
```

위 예시는 동작의 종류를 설명한다. 완전한 입력·리비전·재시도 계약은 [CLI와 agent 계약](cli-and-agent.md)에서 관리한다.

명령은 안정적인 객체 ID, 구조화된 입력·출력, 오류 코드와 일괄 변경 단위를 제공하는 것을 제안한다. 에이전트가 사용자가 동시에 바꾸고 있는 문서를 수정할 때는 기대 버전이나 사전 조건을 전달하고 충족되지 않으면 최신 상태를 다시 읽도록 설계한다.

CLI의 문서 조회·수정·JSON 내보내기는 GUI 없이 동작해야 한다. PNG/PDF 렌더링은 별도 렌더러 의존성이 있으므로, 문서 코어가 headless라는 사실만으로 모든 시각 내보내기가 headless라고 간주하지 않는다.

## 9. 에이전트와 권한 경계

skills는 “현재 캔버스를 읽기 → 관련 프레임 찾기 → 변경안 만들기 → 명령으로 반영 → 결과 확인” 같은 작업 흐름을 설명한다. skills 자체를 실행 엔진, 동기화 서버나 권한 시스템으로 만들지 않는다.

CLI와 공유 코어의 명령 계약을 먼저 안정화하고 같은 검증·권한을 적용한다. Agent Skills와 plugin은 그 계약을 외부 에이전트 호스트에 연결한다. 이전에 제안한 MCP 어댑터는 이번 구현 범위에 포함하지 않는다.

기본 경로에서는 사용자가 기존 모델·계정으로 실행하는 외부 에이전트가 WorkAnything의 CLI를 호출한다. 자기 API 키·로컬 모델·자가호스팅 endpoint는 선택 확장이고, 개인의 모델 설정과 인증정보는 공유 문서·협업 서버의 필수 의존성이 아니다. 공유 문서에는 공유한 결과와 작성 주체·변경 ID를 남긴다. 외부 구독의 API 요금 포함을 가정하거나 실패 시 유료 API·대체 모델을 자동 호출하지 않는다. 연결별 인증·한도·과금 조건과 사용자의 선택을 확인하는 계약은 [CLI와 agent 계약](cli-and-agent.md)을 따른다.

Tauri는 창·WebView별 capability를 제공한다. 외부 콘텐츠와 앱의 로컬 명령 API 사이의 경계는 실제 대상 OS에서 검증해야 한다. 특히 공식 문서는 Linux와 Android에서 iframe의 요청과 창 자체 요청을 구분할 수 없는 제약을 설명한다. 외부 프레임에 원격 API 접근을 넓게 허용하는 방식으로 문제를 해결하지 않는다. [Tauri capabilities](https://v2.tauri.app/security/capabilities/)

## 10. 아직 결정하지 않은 사항

- UI도 Rust로 작성할지, Rust 코어와 웹 UI의 조합으로 갈지.
- Tauri 후보가 실제 프레임의 줌·클리핑·포커스·IME 기준을 통과하는지.
- Yrs/Yjs·Loro·Automerge 등 후보의 텍스트 편집기 연결과 저장 크기·재접속 비용.
- 초기 대상 OS, 예상 동시 참여자 수, 대표 캔버스 크기와 성능 기준.
- 셀프호스팅 서버의 배포·저장 구성, 작업 공간 접근 권한과 초대 흐름. 셀프호스팅 제공 여부는 이미 필수 요구로 확정됐다.
- 프레임 내부 세션을 함께 조작할 종류와 그 범위.
- 일반 checkout 연결과 선택 Git worktree 기능의 UX, 소스 지문과 프리뷰 반영 버전을 얻는 방식.
- 프레임 의견·결정의 anchor와 소스 변경 후 재검토 표시 규칙.
- 원격 프리뷰 실행 범위와 다른 참여자의 접근 경로.

이 결정은 [MVP 로드맵의 실험 및 통과 기준](mvp-roadmap.md)으로 검증한 뒤 기록한다.


### macOS 정상 종료의 후속 분리 검증 — 2026-10-21

[최신 release 패키지·AppKit 정상 종료3회](evidence/2026-10-21-desktop-quit.json)는 Node inspector/remote debugging/Playwright 없이 private local-server profile을 재사용했다. 정확한 spawned PID와 실행파일을 확인한 `NSRunningApplication.terminate()`만 사용했고701/260/1883ms에 exit0/stdio close, 직접 자식 Rust 서버 PID 소멸·owner record 삭제와 다음 실행의 새 owner 획득을 확인했다. 다른 앱/사용자 프로필·OS 권한을 바꾸지 않았다. `task verify:desktop-quit`가 `scripts/tests/desktop-quit.mjs`와 `terminate-owned.swift`를 실행하며 컴파일 cache도 임시 폴더에 한정한다.

[디자인/효과의 SDK 측정](evidence/2026-10-21-render-performance.json)은 별도다. 저장과 will/quit 이벤트가 끝난 뒤에도 프로세스가12초 남았던 실패와 최종 정상 SDK exit315ms를 함께 보존했다. 이 간헐 지연의 원인을 단정하거나 no-inspector 기본 장면의 성공을 GPU-heavy/모든 OS 종료의 보장으로 확대하지 않는다.

후속 [GPU 활성 문서·renderer debugger 해제 뒤 정상 종료 3회](evidence/2026-10-21-desktop-gpu-quit.json)는 release 패키지 `9d316b88`을 main Node inspector 없이 직접 실행했다. 설치된 Playwright 1.64.1의 `connectOverCDP`/공개 `Browser.close()`가 해당 transport를 닫는 소스를 확인하고 실제 연결을 해제했다. 해제 후 같은 native WebSocket client가 다른 계정의 새 revision을 적용했음을 독립 참여자로 확인했다. 정확한 PID·실행파일의 `NSRunningApplication.terminate()`만 정상 종료로 계산했고 861/270/371ms에 exit0/close, 자체 서버 종료·owner 삭제를 확인했다. 조건부 자체 앱 activation helper는 세 실행 모두 필요하지 않았다.

같은 시험에서 발견한 기본 Angular의 GLSL float/int 오류는 Worker가 사용하는 작은 생성 함수로 수리했다. 기본값·0도·±360도와 정수 중심·반경을 실제 GPU로 확인했고 문서 값을 변경하지 않았다. 세 제품/회귀 파일의 hash, 패키지 source map과 두 제품 소스의 일치, runner hash와 원본 실패를 근거에 남겼다. child 실행의 별도 시작 제한은 GPU 재발로 분류하지 않는다. 이 패키지는 이후 native host 통합 전 snapshot이며 기존 SDK 간헐 종료 문제의 원인을 해결했다고 주장하지 않는다.

### 선택 OS 창의 현재 제품 계약

외부 창은 [전용 Linux X11 호스트](../../deploy/native-host/README.md)에서 운영자가 정확한 창을 등록한 경우에만 연결한다. 기존 Electron의 OS 캡처와 xdotool을 재사용하고 공통 Rust 인증·캔버스 권한·단일 입력 담당자 정책을 적용한다. 일반 데스크톱의 권한은 넓히지 않는다. 창 식별자·실행 세션·입력 제어권은 호스트에만 두고, 명시적으로 게시한 PNG만 프로젝트 첨부와 문서 변경·undo·HTML/Bundle에 들어간다. 라이브 공유 회수는 이미 게시한 PNG를 지우지 않는다.

[실제 제품 7경로](native-window-verification.md)는 두 GUI와 CLI의 새 프레임 수신, 실제 OS 입력, 회수와 종료·재시작 경계를 확인했다. 이전 Linux 자체 창 능력 시험과 제품 통합을 구분하며, macOS blocked·Windows/Wayland 미검증 상태는 남긴다.

[같은 고정 이미지의 1시간 후속](evidence/2026-10-21-linux-native-one-hour.json)은 실제 3,600.056초·60회 입력과 회수·재접속·오프라인 복구, 마지막 PNG 보존·호스트 재시작을 통과했다. 두 앱의 live canvas·ImageBitmap 해제와 호스트의 단일 캔버스 재사용을 포함한 실행이며, 3GiB 제한에서 cgroup peak 1,897,242,624바이트와 OOM 0을 확인했다. 시작부터 종료까지 메모리가 증가한 사실도 기록하므로 무성장·무제한 실행·복수 스트림 안정성을 주장하지 않는다.

[별도 600초 메모리 진단](evidence/2026-10-21-native-memory.json)은 같은 이미지의 3분·10분 시점에 43개 PID의 `smaps_rollup`과 cgroup 분류를 읽었다. 두 시점의 PID 집합은 같았고, anonymous 메모리 증가 약 116.8MB 중 검증 도구와 두 UI 프로세스의 증가가 약 108.4MB였다. 캡처 renderer의 anonymous 메모리는 증가하지 않았다. UI에는 검증용 fetch 복사·SHA·픽셀 관측도 포함되므로 제품과 관측 효과를 아직 분리하지 못했다. 이는 증가가 발생한 프로세스와 메모리 유형의 관측이며 누수 확정·해결·또 다른 1시간 검증으로 해석하지 않는다.

[본문 복사·해시를 끈 600초 비교](evidence/2026-10-21-native-memory-without-body.json)는 같은 제품 이미지의 실제 디코드·픽셀·입력·PNG·재시작 검사를 유지했다. 3→10분의 두 UI PSS_Anon 증가는 약 59.3MB에서 23.8MB로 작아졌으나 남았고, 검증기 Node는 약 46.3MB 증가했다. Node heapUsed 증가는 약 44.2MB였으며 external·arrayBuffers는 포함 관계가 있어 합산하지 않는다. 단일 회차·수신량·초기 SHM 상태·힙 관측 추가 차이 때문에 감소량을 정확한 인과 비율이나 제품 개선으로 표현하지 않는다. 측정하지 않은 GUI 본문 바이트·해시는 null이다.

[설치된 검증 SDK와 고정 Chromium 소스](evidence/2026-10-21-native-observer-source.json)에는 별도의 Request/Response wrapper 보유와 DevTools 응답 콘텐츠 보유 경로가 있다. 이는 메모리 증가를 해석할 때 고려할 소스 사실이며 현재 실측의 원인·바이트 기여를 확정하지 않는다. 관측 결과를 통과시키기 위한 강제 GC·세션 교체·제품 캐시 삭제는 적용하지 않았다.

[삭제 후 창 연결 수명 9경로](evidence/2026-10-21-native-window-scope.json)는 캔버스·프로젝트 삭제 뒤 접근할 수 없는 캡처가 연결 한도를 계속 차지하던 문제를 수정한 별도 후속이다. 기존 SQLite private 설정에 설치 UUID를 보존하고, 인증된 서버 RPC에서 해당 설치의 캔버스·프로젝트별 연결 수만 조회한다. DB 조회가 성공하여 캔버스 부재나 프로젝트 불일치가 확인될 때 캡처 receiver와 대기 중 연결을 정리하며 원본 OS 창은 종료하지 않는다. 삭제 응답은 호스트 장애에 종속시키지 않고, 시작 시점과 15초 간격의 단일 정리 작업이 각 RPC에 2초 제한을 적용한다. 기존 Tokio·rusqlite·UUID와 호스트 RPC를 재사용하며 새 동기화 엔진이나 작업 DB를 추가하지 않았다.

오브젝트만 삭제했을 때는 캔버스가 남아 있으므로 생성자의 CLI 목록·닫기 경로를 유지한다. 설치 UUID는 서버 재시작과 백업·복원에서 유지되며, 같은 UUID와 private host token을 복제해 동시에 실행하면 같은 논리 설치로 취급한다. 새 설치의 분리와 백업 복제본의 독립 운영을 혼동하지 않는다. namespace 이전 호스트의 실행 세션은 함께 업그레이드한 뒤 호스트를 재시작해 정리한다. 실제 네 창의 슬롯 회수·다섯 번째 연결·단절/재시작 복구·대기 취소·새 DB 분리·백업 복원을 확인했으며, 앞선 1시간 스트리밍 이미지에 이 후속 변경이 들어 있다고 주장하지 않는다.

[최종 패키지·생산 이미지 후속](evidence/2026-10-21-release-native-followup.json)은 이 통합과 Angular 수리를 포함한 macOS 패키지 `4a6d51f1`, Linux arm64 생산 Docker 소스 빌드와 전체 검사 결과를 기록한다. 같은 패키지의 첫 owner 검사는 9경로 이후 SDK 종료 대기에서 실패했고, 디버거를 해제한 GPU 문서의 정상 종료는 별도로 3회 통과했다. 이후 제품 변경 없이 아래 SDK 종료 harness를 교정한 [동일 패키지의 전체 owner 11경로](evidence/2026-10-21-owner-sdk-close.json)가 통과했다. 이전 실패 원본을 보존하며 간헐 지연의 원인이 해결됐다고 표현하지 않는다.

### SDK 종료 경로의 진단과 검증 도구 교정

[단일 시도 두 경로의 원시 관측](evidence/2026-10-21-desktop-sdk-quit.json)은 직접 `app.quit()`과 공개 `ElectronApplication.close()` 모두 정상 종료했다. 요청부터 실제 PID exit/stdio close는 각각 약 246/247ms와 233/234ms였고, PID·서버·owner 정리까지의 검사 완료는 258/245ms였다. 직접 quit에서는 debugger 해제 대기 문구가, SDK close에서는 debugger 종료 문구가 관측됐다. 이 작은 시험은 기존 12초 지연을 재현하지 못했으므로 원인이나 인과를 확정하지 않는다. 한 경로의 TCP 관측 불가도 근거에 남겼다.

설치된 Playwright 1.64.1의 공개 close는 BrowserContext의 custom handler를 통해 `app.quit()`을 호출하고 Node inspector 연결을 닫은 뒤 실제 프로세스 close를 기다린다. 기존 검증 도구의 직접 quit은 그 정리 경로를 호출하지 않고 stderr 감지에 의존했다. 따라서 `owner.mjs`는 [공식 API](https://playwright.dev/docs/api/class-electronapplication#electron-application-close)를 사용하도록 교정했다. 제품의 저장·종료 guard와 12초 deadline을 유지하고 exit0·실제 PID 소멸·자체 서버 종료·owner 파일 삭제를 성공 조건으로 삼는다. 강제 cleanup은 성공으로 세지 않는다.

같은 `4a6d51f1`에서 교정 뒤 전체 11경로와 마지막 캔버스·명시적 문서함 선택의 재시작 복구가 통과했다. 두 정상 종료의 검사 완료는 304/940ms였고 임시 profile과 추적 자식 정리를 확인했다. [공개 원본](evidence/2026-10-21-owner-sdk-close.json)·harness hash와 SDK 최소 소스/hash를 보존했다. SDK 경로를 올바르게 호출한 회귀 성공이며 제품 종료 코드의 수정이나 모든 간헐 지연 해결을 뜻하지 않는다.

### 최신 패키지에서 재관측한 SDK 종료 제한

[후속 패키지와 전체 owner 수명 진단](evidence/2026-10-21-owner-sdk-lifecycle.json)은 macOS 패키지 `2744201a`의 결과다. `4a6d51f1`과 비교한 manifest에서 변경된 실행 파일은 CLI뿐이며, 앱 main·서버·웹 자산은 같고 웹 완료 metadata의 생성 시각만 달랐다. 별도 Linux native-window 호스트는 이 Mac 앱에 포함되지 않는다. [release 기록의 additive 후속](evidence/2026-10-21-release-native-followup.json)은 기존 패키지와 검사를 보존한다.

먼저 공개 SDK close를 쓰는 전체 owner가 9경로 뒤 12초 close 대기에서 실패했다. 그 실행에는 종료 직전 PID·stdio·main 이벤트 계측이 없으므로 어느 단계가 남았는지 확정할 수 없다. 이후 제품 변경 없이 정확한 자체 PID·private profile의 app/window/webContents 이벤트, child stdout/stderr·exit/stdio와 SDK 상태만 관측했다. 기존 deadline과 정상 종료 조건을 유지한 계측판은 최초 1회와 승인된 추가 3회 모두 각각 11경로를 통과했으며 추가 반복은 종료했다. 원래 실패를 성공으로 바꾸지 않았다.

8개의 정상 종료에서 Node quit 이벤트와 실제 child PID exit는 별개였고, stdio close는 실제 exit와 거의 함께 관측됐다. Electron context의 `browser()`가 null이므로 renderer transport 연결 상태를 추정하지 않는다. inspector 활성 URL도 SDK 연결 존재를 뜻하지 않는다. 실패 전 상태 저장 분기는 이 네 번의 성공에서는 실행되지 않았으며, 기존 테스트의 의도적 부모 사망·마지막 fixture 정리와 두 번씩 검사한 정상 종료를 구분했다. 공개 SDK close는 적절한 정리 경로지만 간헐 timeout을 제거했다고 주장하지 않는다. [원본 46개와 파일 hash](evidence/owner-sdk-lifecycle-2026-10-21/manifest.json)를 보존했고 제품 종료 코드·다른 사용자 앱·OS 권한은 변경하지 않았다.

이후 live canvas 수명 변경을 포함한 `70d39b4a` 패키지는 main Node inspector 없이도 GPU 문서의 AppKit 정상 종료가 12초에 실패했다. 따라서 이전 지연을 Node inspector나 SDK 연결만의 문제로 단정할 수 없다. [같은 패키지의 읽기 전용 관측 후속](evidence/2026-10-21-desktop-gpu-quit-live-frame-diagnostic.json)은 3회 모두 정상 종료했으며 요청 직전 기기 저장 완료·저장 경고 조건 false를 확인했다. 종료는 약 5673/2010/523ms였고 앞의 두 회는 서버가 먼저 사라진 뒤 앱 PID가 남는 시간이 있었다. 이 실행에는 실패가 없어 실패 후 스레드 표본·renderer 재연결은 수행하지 않았다. 원래 실패는 보존하며 main quit 이벤트와 native 확인 대화상자는 직접 관측하지 않았으므로 원인은 미확정이다.

별도 한정 후속은 종료 요청 후 2초가 지나도 자체 앱만 남으면 정확한 PID의 1초 스레드 표본을 한 번 수집하도록 했다. 표본 도구의 2.5초 상한은 원래 12초 종료 검사와 병행하며 검사를 멈추거나 늘리지 않는다. 실제 다음 3회는 1278/279/229ms에 모두 종료해 이 조건이 발동하지 않았고 스레드 표본을 확보하지 못했다. 원본·두 관측판의 서로 다른 harness hash를 구분했으며 추가 반복과 제품 변경 없이 원인 미확정으로 남긴다.

[별도 native 종료 추적](evidence/2026-10-21-desktop-quit-native-trace.json)은 원본 앱에서 추출한 ASAR main에 로그만 삽입하고 공식 packager로 무결성·서명을 재생성한 진단 전용 복사본이다. 원본 앱·자산·제품 소스는 보존했고 삽입 블록을 제거하면 원래 main과 바이트 단위로 일치한다. 실제 첫 회에서 저장 조회 완료·경고 조건 false·단일 request/stop을 기록했으며, 창 0·서버 exit0·quitReady·will-quit·Node exit0·quit0까지 약 112ms에 진행했다. 그 뒤에도 앱 PID가 12초 남아 실패했고, 강제 정리는 정상 종료로 세지 않았다. 이 실행은 종료 이벤트 뒤 native 과정으로 관측 범위를 좁혔지만 실제 내부 대기 대상은 아직 확정하지 않았다. 확보한 자기 PID 스레드 표본의 거대한 offset이 붙은 근접 export 이름을 Node inspector·DNS 원인으로 해석하지 않으며, 정확한 UUID의 dSYM 분석과 별도 재진입 결함 검증을 이어간다. 진단 로그와 표본 수집의 관측 오버헤드도 근거에 남겼다.

이후 [공식 dSYM·동일 UUID 후속](evidence/desktop-quit-native-trace-2026-10-21/symbolication/interpretation.json)은 126개 주소를 미해결 없이 매핑했다. main 표본은 shutdown 작업 완료·자식 프로세스 정리 대기였고, background worker의 778개 표본은 DPO 정책 store 초기화의 SQLite `__open`에 있었다. 이 정확한 관측과 고정 버전의 `BLOCK_SHUTDOWN` 소스를 연결했으며, 전체 12초 동안의 모든 작업이나 OS open 지연의 이유까지 확정한 것은 아니다. 큰 dSYM 파일은 로컬 cache에만 두고 공식 URL·checksum·UUID·별도 라이선스와 작은 원시 자료를 보존했다.

정확한 심볼 분석 뒤 [DPO 한정 비교](evidence/2026-10-21-desktop-quit-dpo-comparison.json)는 같은 진단 패키지·기존 단일 종료 경로에서 `--disable-features=DeclarativePerformanceObserver`만 추가했다. Electron 44.9.2의 Chromium 152.0.7977.167에 대응하는 [고정 소스](https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/content/browser/storage_partition_impl.cc)는 이 기능이 켜지면 페이지의 정책 사용과 무관하게 영속 store를 만들며, [store 구현](https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/content/browser/declarative_performance_observer/declarative_performance_observer_store.cc)은 `BLOCK_SHUTDOWN` 작업으로 초기 SQLite 열기를 예약한다. [실험 기능의 정의](https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/third_party/blink/renderer/platform/runtime_enabled_features.json5)는 HTTP 성능 정책·보고용 기능의 base feature를 기본 활성화한다. 일반 JavaScript `PerformanceObserver`나 GPU·sandbox를 끄는 설정이 아니다.

이 비교의 실제 3회는 약 1542/509/209ms에 정상 종료했고 GPU·Angular 픽셀·시간 진행·디버거 분리 뒤 동일 문서 연결의 peer 변경 적용을 유지했다. 정확한 자체 PID 인자와 DPO DB 파일 부재를 확인했으며 이전 12초 실패는 보존했다. 이 근거로 macOS 앱은 사용하지 않는 실험 DPO backend를 끄고 기존 `disable-features` 값은 보존하도록 선택했다. 근본 OS `__open` 지연의 이유나 모든 종료 경로의 장시간 안정성을 확정한 것은 아니다. 새 정상 제품 패키지는 source·병합 단위 검사와 별도의 실제 종료 검증으로 확인하며, 진단 복사본의 성공을 새 제품 실행 결과로 대신하지 않는다.

[새 정상 제품 패키지](evidence/2026-10-21-desktop-quit-policy.json) `9fa40686`는 진단 로그 삽입·비교용 CLI 플래그 없이 3회 모두 약 587/207/222ms에 정상 종료했다. 실제 ASAR main과 manifest hash가 같고, GPU·기본 Angular·시간 진행·디버거 분리 뒤 문서 반영·DPO DB 부재·앱과 자체 서버 및 owner 정리를 확인했다. 일반 `PerformanceObserver` mark 전달은 이 GPU 실행에서 직접 검사하지 않았으므로 별도 owner 회귀로 구분한다. 이 짧은 종료 검증을 별도 장시간 native-window 입력·스트림 시험의 성공으로 확대하지 않는다.

[같은 패키지의 owner 11경로 후속](evidence/2026-10-21-owner-quit-policy.json)은 실제 첫 native 창의 공개 `PerformanceObserver`로 고유 mark 하나를 전달받고 observer 해제·자기 mark 삭제까지 확인했다. 기존 서버 owner·CLI·동시 변경·권한 회수·복구·두 재시작 선호 경로도 모두 통과했다. 공개 SDK 정상 종료와 PID·서버·owner 정리 검사 완료는 약 2437/2043ms였으며 강제 정리를 정상 종료로 세지 않았다. 이 결과는 일반 mark 관측의 실제 보존 근거이며 모든 observer 타입이나 장시간 OS 창 입력의 검증을 뜻하지 않는다.

[삭제 수리 포함 bc83 패키지의 네 실행](evidence/2026-10-21-desktop-scope-followup.json)에서는 서버·창 정리 뒤 네이티브 앱 PID가 12초 남는 지연이 다시 관측됐다. 앞선 9fa와 ASAR main·Electron Framework·웹 자산은 같고 Rust 서버만 달랐으며, 실패 시점에도 서버와 owner 파일은 이미 정리됐다. 디버거 없는 AppKit 경로에서도 DPO DB 부재 상태로 재발했으므로 SDK나 DPO만의 현상으로 단정하지 않는다. 2.5초 제한의 스레드 표본은 확보하지 못했다. 후속 진단은 원래 12초 실패 판정을 유지하면서 실패 이후에만 1초 표본·최대 15초의 도구 완료를 허용한다. 같은 제품 코드의 다음 종료 3회와 owner 11경로는 통과해 실제 실패 후 표본 분기가 실행되지 않았고, 간헐 native 대기 원인은 미확정으로 남겼다. 추가 제품 플래그·강제 종료·성공 기준 완화는 적용하지 않았다.

[동일 native 코드의 최소 Electron 창 비교](evidence/2026-10-21-desktop-quit-control.json)는 문서·HTTP·영속 파티션·IndexedDB·Shader·Rust를 제외한 별도 진단 앱이다. 공식 packager의 ASAR digest와 서명 차이는 분리한 비실행 데이터 사본에서만 정규화하고 전체 코드 hash·UUID를 비교했으며 실제 서명된 앱은 변경하지 않았다. 두 번의 준비 조건 실패는 앱 실행 0회로 보존했다. 이후 각 3회는 정상 종료했고, 최종 검증은 AppKit helper 시간을 포함한 총 12초와 미리 관측한 자체 helper PID의 정리를 확인했다. 최소 창에서 재현하지 못했다는 결과이며 WorkAnything 코드가 원인이라는 결론이나 제품 종료 문제의 해결 증거로 삼지 않는다.

고정 Chromium 소스의 [NetworkService 종료](https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/content/browser/browser_process_io_thread.cc)는 일반 설정에서 해당 자식의 cookie/cache 정리를 최대 10초 기다린 뒤 나머지 host를 정리한다. 별도로 [blockfile 캐시 소멸자](https://raw.githubusercontent.com/chromium/chromium/dd78960ccd8a03a2fe1f629543d27783885b78e9/net/disk_cache/blockfile/backend_impl.cc)는 background `CleanupCache` 완료를 동기 대기하고, 이후 ThreadPool 종료도 차단 작업을 기다린다. 현재 실패의 유효 표본이 없으므로 어느 단계가 지연됐는지는 확정하지 않는다. DOMStorage·cookie flush API를 전체 native 종료 완료 신호로 대체하거나 캐시 삭제·강제 종료를 추가하지 않았다.
