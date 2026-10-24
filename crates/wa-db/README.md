# 개인 기기의 읽기 전용 DB 클라이언트

`wa-db`는 Rust 데스크톱 실행 서비스에서 사용하는 SQLite·MySQL·PostgreSQL 드라이버 통합이다. 협업 문서, 서버 계정, 공유 권한을 직접 소유하지 않는다. 호출자는 사용자·기기·협업 endpoint·프로젝트 binding을 검증하고 연결과 조회를 명시적으로 실행한다. 개인 결과를 공유하려면 사용자가 검토한 snapshot을 별도 공통 문서 명령으로 게시해야 한다.

`DbClient::connect(ConnectionConfig)`로 연결을 확인하고 `catalog`, `columns`, `rows`, `query`를 호출한다. `Cancellation`으로 실행을 취소한다. 결과는 열 이름·DB 타입·행·NULL·truncated·보관 byte 수를 갖는 공통 `QueryResult`다. 데이터베이스의 decimal은 정확도 보존을 위해 문자열, 날짜·시간·UUID는 문자열, JSON은 JSON, binary 및 직접 표시하지 못하는 PostgreSQL 타입은 base64로 제공한다.

MySQL의 database는 schema와 같다. PostgreSQL은 database 목록을 보여 주되 table/schema/column 탐색은 현재 접속 database에서 수행한다. 다른 PostgreSQL database는 DB 이름을 선택해 직접 재연결한다. SQLite는 명시적으로 선택한 기존 파일만 `READ_ONLY`로 열고 파일을 만들지 않는다. 원격 DB에는 작업 폴더 설정이 필요 없다. 행 조회는 실제 메타데이터에 존재하는 테이블/열과 인용 식별자를 사용하고 필터 값은 bind한다. 필터는 wildcard가 없는 문자열 포함 조건이고 정렬·역순·최대 500행 페이지·offset 100000을 제공한다.

## 연결과 비밀의 수명

URL/DSN 또는 host·port·database·username·password를 입력한다. DSN에 부가 query parameter·fragment·startup options를 넣지 않으며 TLS는 별도 명시 옵션을 사용한다. `VerifyFull`이 기본값이고 OS 인증서 또는 지정 CA로 체인과 호스트 이름을 확인한다. `VerifyCa`는 CA만, `Required`는 암호화만 확인하며 `Disabled`는 명시적으로 암호화를 끈다. 클라이언트 인증서·PKCS#11·SSH 터널 자체 관리는 아직 제공하지 않는다. 외부에서 구성한 네트워크 터널의 host/port에는 접속할 수 있다.

`ConnectionConfig`는 공유·저장용 Serialize가 없고 Debug와 모든 오류는 비밀을 숨긴다. SQLx statement logging을 끈다. 비밀번호와 DSN은 메모리에만 두며 config가 버려질 때 zeroize한다. SQLx/네트워크/TLS 내부 메모리의 모든 복사본을 안전 삭제한다는 보장은 하지 않는다. OS 비밀 저장소에 자동 저장하지 않는다. 앱은 연결 성공 후 입력 폼의 비밀 문자열도 지우고 계정·기기·프로젝트 변경, 해제, 로그아웃, 종료 때 `disconnect()`를 호출한다. 재시작 시 자동 재접속하지 않고 직접 자격증명을 다시 입력한다.

## 조회 경계

SQLx 0.8.6(MIT OR Apache-2.0)의 PostgreSQL/MySQL과 rusqlite 0.32.1(MIT), sqlparser 0.59.0(Apache-2.0)의 AST visitor를 사용한다. Rust workspace MSRV 1.88에서 고정 의존성을 함께 빌드한다. 실제 dependency license는 각 crate의 Cargo metadata와 배포 고지에 포함한다. 세 reference checkout에는 이 요구에 해당하는 원격 SQL 클라이언트 구현이 없어 원격 드라이버 통합을 새 crate에 둔다. 외부 checkout 소스는 복사하지 않는다.

단일 SELECT/CTE·부분 조회·집계·정렬과 명시된 기본 함수 allowlist를 지원한다. DML·DDL·쓰기 CTE·SELECT INTO·행 잠금·COPY/PROGRAM·파일 함수·사용자 함수·table function·여러 문장·MySQL 실행 주석·세션 변수와 설정 변경은 거부한다. `sql.rs`의 함수 allowlist 밖의 SQL은 읽기 전용이어도 미지원 오류다. 문자열 안의 `@`, `:=`, 실행 주석 표식도 보수적으로 거부하므로 값은 bind parameter를 사용한다. PostgreSQL은 `$1`, MySQL/SQLite는 `?`를 사용한다.

엔진의 READ ONLY transaction과 AST 검증을 함께 적용한다. SQLite는 추가로 query_only·trusted_schema OFF·authorizer·SQL 길이/식 깊이/변수 제한을 사용한다. 운영 DB 계정은 필요한 DB와 테이블의 SELECT만 부여하고 FILE·EXECUTE·관리자 권한을 주지 않는다. 서버 관리자가 제공한 view·확장 타입·사용자 정의 cast/operator 내부 동작을 일반 SQL parser가 검증하는 기능은 없으며 이 계정과 DB 서버의 권한 정책도 필요하다. 이 클라이언트는 신뢰할 수 없는 DB 엔진/서버를 격리하는 sandbox가 아니다.

기본 5초/500행/셀 64KiB/전체 2MiB, 최대 30초/5000행/셀 256KiB/전체 8MiB와 클라이언트별 동시 조회 4개를 적용한다. 한도를 넘는 행을 버리고 `truncated`를 표시한다. SQLx는 행 단위로 수신하므로 매우 큰 단일 row의 드라이버 수신 버퍼는 보관 결과 한도와 다를 수 있다. 조회 SQL은 최대 32KiB·parameter 100개다. 연결 timeout은 최대 30초이며 각 조회의 전체 timeout도 적용한다.

취소·해제·시간 초과 시 원조회 future를 정리하고 별도 인증 연결에서 정확한 backend에 MySQL `KILL QUERY`/PostgreSQL `pg_cancel_backend`를 보낸다. 이 제어는 자기 세션에만 적용하므로 관리자 계정이 필요 없다. 제어 연결 장애 시 정리는 최대 2초 뒤 끝나며 서버 statement timeout이 추가 경계다. SQLite는 progress handler로 중단한다. `task verify:rust-db`는 서버의 실제 실행 목록에 취소 쿼리가 남지 않는지 확인한다.

## 검증

`task test:db`는 SQLite 실제 임시 파일, 읽기 전용 SQL AST, 취소/시간/결과 한도와 수명을 확인한다. `task verify:rust-db`는 고유 이름의 Docker MySQL 8.4/PostgreSQL 17, loopback 임의 포트, 자체 테스트 CA와 SELECT 전용 계정을 만들고 실제 TLS·탐색·조회·거부·한도·취소 뒤 실행 목록·해제/재접속을 검사한다. 기존 로컬 PostgreSQL/MySQL과 서버/컨테이너는 사용하거나 종료하지 않는다. 비밀은 0600 env-file/자식 프로세스 환경으로 전달하고 자체 container만 finally에서 제거한다. 결과·고정 이미지 식별·소스 해시는 `.analysis/task-runs/rust-db-*/`에 보관한다. 이 드라이버 검증은 egui 화면 조작·다중 참여자·공유 권한의 별도 제품 검증을 대신하지 않는다.

취소 검증은 timeout·명시 취소·호출 future abort·동시 취소·연결 해제를 구분해 실제 서버 실행 목록을 관측한다. future abort 뒤에는 별도 정리 작업이 계속되므로 고정 80ms 대기 대신 최대 2.5초 동안 실행 0개가 되는지 확인하고 각 단계의 관측 시간을 남긴다. 실제 정리 작업의 제한은 2초이며, 검증 대기 한도 안에도 실행이 남으면 실패한다.
