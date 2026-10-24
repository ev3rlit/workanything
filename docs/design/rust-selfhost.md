# Rust 클라이언트의 독립 Linux 설치·백업 복원

`task verify:rust-selfhost`는 기존 배포 [Dockerfile](../../deploy/Dockerfile)로 현재 소스의 Linux 서버·CLI와 보존된 React 생산 번들을 빌드한다. 서버는 UID 10001의 새 named volume에서 실행하며, 새 Rust `ApiClient`/`DocumentSession` 두 개가 자체 CA를 신뢰하는 HTTPS/WSS로 접속한다. React UI를 Rust 창에 띄우는 검증이 아니다. 계정·문서·자산·동기화·백업의 기존 서버 계약을 새 Rust 클라이언트가 실제로 사용하는 통합 검증이다.

검증 도구는 Python orchestration(당시 `../../scripts/verify/rust_selfhost.py`, 2026-10-24 폐기 도구 제거)과 [Rust driver](../../crates/wa-client/examples/verify_selfhost.rs)로 나눈다. Python이 고유 컨테이너·볼륨·내부 network·인증서·별도 nginx prefix를 소유한다. nginx는 별도 PID로 실행하고 기존 nginx나 사용자 PostgreSQL·제품 서버에 신호를 보내지 않는다. 의존성은 이미지 빌드 시 내려받으며 authority runtime의 Docker 내부 network에는 기본 IPv4 경로가 없어 외부 SaaS를 필요로 하지 않는다. Docker Desktop이 내부 network의 직접 published port를 호스트에 노출하지 않아 별도 Caddy ingress만 bridge와 내부 network 양쪽에 연결한다. TLS는 고유 prefix의 nginx에서 종료하고 authority는 공개 포트 없이 내부에 둔다. 기기 DB 검증용 PostgreSQL 컨테이너는 별도 loopback 포트를 사용하며 기존 서비스·데이터와 섞지 않는다.

Rust driver는 서버 관리자가 아닌 두 편집 계정의 실제 동시 변경·수렴·저장 ACK, 인증된 첨부 업로드와 상대 다운로드, outsider 차단과 viewer 전환을 검사한다. 기기 서비스에는 실제 PostgreSQL DSN, 개인 폴더, PTY 프로세스, 실행하지 않은 확장 grant를 만든다. 이 값들은 공유 오브젝트에 기록하지 않으며 실제 백업 SQLite 바이트에서 개인 sentinel이 없는지 별도로 검사한다. 서버의 프로젝트·가입·인증 설정과 계정 hash 등 운영자 비밀은 기존 전체 백업 대상이고, 기기의 DSN·폴더·프로세스·연결·grant는 백업 대상이 아니다.

authority를 정지하고 네트워크 없는 유지보수 컨테이너에서 기존 `backup` 명령을 실행한다. 별도의 빈 named volume에 `restore`한 뒤 새 Linux authority를 시작한다. Rust 클라이언트가 기존 계정으로 다시 로그인해 오브젝트·revision·이력·첨부 바이트·확장·미설치 확장 원문·viewer/outsider 권한을 비교하고, 빈 로컬 cache의 새 세션 두 개로 다시 편집한다. 새 기기 서비스에 workspace·DB connection·PTY·grant가 자동 복구되지 않는지도 확인한다. 같은 SQLite 파일을 실행 중 복사하거나 원본 volume 위에 restore하지 않는다.

기본 TLS/WSS 측정은 90초다. `WA_RUST_SELFHOST_SOAK_SECONDS=3600 task verify:rust-selfhost`로 1시간 실행할 수 있다. 각 왕복은 양쪽 동시 텍스트 변경·수렴·저장 ACK를 요구하며, 사이 구간은 25ms 간격으로 연결 상태와 오류를 확인한다. 측정 시간·왕복 횟수·관측 지연을 결과에 남긴다. 90초 결과로 1시간을 통과 처리하지 않고 기존 React의 1시간 근거도 재사용하지 않는다.

소스 사본의 파일 hash, 이미지 ID, 호스트 기기 서버·Rust driver 바이너리 hash와 compile-time driver hash를 기록한다. `.analysis/task-runs/wa-rust-selfhost-*`가 해당 실행의 원본이다. 공개 근거에 token·비밀번호·DSN·개인 경로·grant ID를 넣지 않으며, 개인 입력과 CA key는 임시 디렉터리에만 보관하고 종료 시 제거한다. endpoint와 CA는 이 시험의 수명에만 존재해 종료 후 GUI 접속에는 사용할 수 없다.

현재 macOS 잠금 중에는 실제 eframe 창의 포인터·IME·로그인 화면을 조작할 수 없으므로 이 task는 Rust 전송·CLI와 Linux 설치·복원만 입증한다. Docker Desktop의 Linux VM은 별도 물리 서버나 WAN 환경과 다르다. native GUI·외부 물리 기기·장기 부하의 통과로 확대하지 않는다. 실제 실행 결과와 실패 단계는 각 manifest로 구분한다.

## 새 구조의 실제 결과

[초기 90초·설치 복원 결과](evidence/2026-10-22-rust-selfhost-initial-90s.json)는 새 소스에서 빌드한 Linux arm64 이미지의 독립 설치를 매번 새 볼륨에서 실행했다. Rust 두 계정의 TLS/WSS는 실제 90.012초·29회 양방향 변경과 저장 ACK를 확인했다. 이어 679,936byte의 정지 백업·별도 빈 볼륨 복원과 새 Rust 세션 재편집을 통과했고, 실제 DSN·폴더·프로세스·연결·PTY·grant 등 9개 개인 sentinel이 백업에 없음을 확인했다. 총 실행은 121.413초이며 앞서 동결·빌드한 동일 immutable Linux 이미지로 설치 assertion을 새로 수행한 사실을 manifest에 명시한다. 과거 React 구조의 검증을 재사용하지 않았다.

[새 소스 빌드·1시간 TLS/WSS·복원 결과](evidence/2026-10-22-rust-selfhost.json)는 image `workanything-rust-selfhost:a0d29c069d30`을 새로 빌드해 별도 Linux volume에 설치했다. 실제 측정 3,604.354초에 두 Rust 참여자의 양방향 변경·수렴·양쪽 저장 ACK 688회를 확인했다. 이 fixture에서 한 왕복의 관측 중앙값은 1.554초, 최댓값은 27.302초였다. Docker 이미지 빌드와 다른 검증이 함께 실행된 운용 검증이며 생산 입력 지연 성능 수치로 사용하지 않는다. 이어 17,575,936byte 정지 백업과 별도 빈 volume 복원, 계정·문서·revision·이력·첨부·확장 원문·viewer/outsider 권한 일치, 새 두 세션의 재편집을 통과했다. 실제 개인 sentinel 9개는 백업 바이트에 없었고 새 기기의 workspace·DB·PTY·grant 목록은 비어 있었다. 빌드 포함 총 4,492.750초였다.

이 실행의 source manifest는 2026-10-21 21:34 UTC에 시작한 고정 사본이다. 이후 수정한 미디어·Git·렌더링·UI 전체를 이 1시간 결과로 통과 처리하지 않는다. 운용 경로의 고정 source·서버/CLI/driver binary hash를 결과에 보존했으며 이후 변경의 기능 회귀는 별도 근거를 사용한다. 종료 후 전용 컨테이너·volume·network·nginx prefix와 개인 임시 입력을 정리했으므로 endpoint와 CA는 더 이상 접속용으로 존재하지 않는다.

[첫 ingress 실패](evidence/2026-10-22-rust-selfhost-ingress-initial-failed.json)와 [재시도 readiness 실패](evidence/2026-10-22-rust-selfhost-ingress-retry-failed.json)는 보존한다. 서버가 healthy여도 내부 network의 직접 publish가 이 Docker Desktop 호스트에서 연결되지 않는 문제를 관찰했고, 별도 ingress와 유효한 다중 행 proxy 설정을 사용한 새 실행에서 실제 접속을 확인했다. 실패 실행의 이후 계정·편집·복원 단계는 통과가 아니다.
