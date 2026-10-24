# Rust 개인 DB 연결

2026-10-22의 V2-04 구현은 [wa-db](../../crates/wa-db/README.md)와 기기 실행 서비스의 [연결 API](../../crates/wa-server/src/remote_db.rs)를 사용한다. SQLite는 기존 파일을 읽기 전용으로 열며 MySQL/PostgreSQL은 사용자의 기기에서 원격 DB에 직접 연결한다. 원격 DB에는 운영자의 작업 폴더 설정이 필요 없다. 기존 React/Electron SQLite 경로는 보존한다.

앱에서 내 기기 실행을 연결한 뒤 DB 연결에서 엔진과 DSN 또는 host·port·database·계정·비밀번호를 입력하고 TLS를 선택한다. DSN의 query/startup option은 받지 않고 TLS 옵션을 명시적으로 지정한다. 기본 `VerifyFull`은 인증서와 호스트 이름을 검증한다. `VerifyCa`, 암호화만 확인하는 `Required`, 명시적인 `Disabled`도 제공한다. 사용자 정의 CA 파일은 해당 기기에 둔다. 클라이언트 인증서·SSH 터널 자체 관리·OS 비밀 저장소 자동 보관은 제공하지 않는다.

Rust API는 `DbClient::connect` → `catalog`/`columns`/`rows`/`query`이며 `Cancellation`과 `disconnect()`로 실행과 수명을 정리한다. `QueryResult`는 열 이름·DB 타입·행·NULL·truncated·byte 수를 갖는다. SQL의 decimal·날짜·시간·UUID는 문자열, JSON은 JSON, binary와 직접 표시하지 못하는 타입은 base64다. MySQL의 database/schema 관계와 PostgreSQL의 현재 database 내부 schema를 구분하며, PostgreSQL의 다른 database는 명시적으로 재연결한다. 실제 열을 검증한 정렬·역순·문자열 포함 필터·페이지 이동을 제공한다.

기기 HTTP API는 `/canvases/{canvas}/runtime/connections`의 연결·목록과 `/{id}/catalog`, `/{id}/columns`, `/{id}/rows`, `/{id}/query`, `/{id}/access`를 제공한다. SQL 실행의 job은 `/runtime/db-jobs/{id}`로 상태 조회·취소한다. 기기 사용자와 현재 프로젝트 접근을 검사하고, 개인 live 결과와 명시적인 연결 허용·회수 및 공유 snapshot을 구분한다. 연결 입력과 비밀번호·DSN은 공유 문서·일반 로그·백업에 넣지 않는다. 계정/기기/프로젝트 변경·해제·로그아웃·종료 뒤 직접 재연결한다.

SQLx 0.8.6(MIT OR Apache-2.0), rusqlite 0.32.1(MIT), sqlparser 0.59.0(Apache-2.0)을 Rust 1.88에서 함께 빌드했다. 단일 SELECT/CTE와 기본 함수 allowlist를 지원하고 DML·DDL·쓰기 CTE·파일/프로그램·사용자 함수·잠금·여러 문장·MySQL 실행 주석·세션 변경을 거부한다. 엔진 READ ONLY transaction과 AST 검증을 함께 사용한다. 운영 계정은 필요한 테이블의 SELECT만 부여하고 FILE·EXECUTE·관리자 권한을 주지 않는다. DB 서버의 view·확장 타입·cast/operator 내부까지 SQL parser가 검증하지는 않는다.

기본 제한은 5초·500행·셀64KiB·전체2MiB·연결별 동시4개다. 최대30초·5000행·셀256KiB·전체8MiB, 행 탐색은 페이지500행·offset100000을 적용한다. SQLx는 행 단위로 수신하므로 매우 큰 단일 row의 드라이버 수신 버퍼와 보관 결과 한도는 다르다. 취소는 별도 인증 연결의 MySQL `KILL QUERY`/PostgreSQL `pg_cancel_backend`, SQLite는 progress handler로 전달한다. 연결 장애 중 취소 전달은 최대2초로 제한하고 서버 statement timeout도 적용한다. 비밀은 메모리에만 두고 config의 DSN/비밀번호를 drop 시 zeroize하지만 드라이버/TLS 내부 복사본 전체의 안전 삭제를 보장하지는 않는다.

[실제 원격 DB 결과](evidence/2026-10-22-rust-db.json)와 [원본 로그](evidence/2026-10-22-rust-db.log)는 `task verify:rust-db`가 독립 Docker MySQL8.4/PostgreSQL17·임의 loopback 포트·테스트 CA/leaf·SELECT 전용 계정으로 수행한 Rust 드라이버 검증이다. 두 엔진의 VerifyFull TLS·탐색·조회·NULL/빈 결과·double 정밀도·읽기 전용 거부·한도·실제 backend 실행을 관찰한 취소/시간 제한/future abort·동시4개·해제/재연결과 취소 뒤 서버 실행 부재를 통과했다. 이미지 ID와 테스트 시작 소스 해시, 실행 중 소스 불변을 기록했다. 이 결과를 egui 화면 조작·다중 참여자·공유 권한 전체의 통과로 확대하지 않는다.

초기 CA를 서버 leaf로 겸용한 fixture의 `CaUsedAsEndEntity`, SQLx TLS `close_hard` 대기, MySQL VARBINARY 메타데이터와 초기 SQL의 UTF-8 설정 실패를 각각 진단·수정했다. 이전 실패 원본은 `.analysis/task-runs/rust-db-*/`에 보존한다. 실제 제품 코드는 DB protocol 종료를 먼저 보내고 TLS 정리를100ms로 제한하며 메타데이터 이름만 CHAR cast한다. 일반 binary 값은 base64를 유지한다.
