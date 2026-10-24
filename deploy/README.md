# 셀프호스팅 실행과 복구

**2026-10-24 명령 정리:** 사용자 요청으로 `verify` 계열 및 전용 검증 준비·수집 태스크를 제거했다. 아래의 해당 명령과 실행 결과는 과거 기록으로 보존하며, 현재 실행 가능한 명령은 루트 Taskfile의 `task --list`를 기준으로 한다. 일반 빌드·테스트·운영 명령은 유지한다.

이 구성은 자체 계정·협업 서버·SQLite·첨부 저장을 한 설치에서 실행하기 위한 소스 빌드 구성이다. 외부 AI 서비스나 WorkAnything 유료 계정이 필요하지 않다. 배포 파일이 존재하는 것과 별도 Linux 환경에서 설치·협업·복구 검증을 통과한 것은 구분한다. 실제 실행 증거는 별도 검증 기록으로 확인한다.

캔버스 IDE의 선택 정적 실행 호스트는 [IDE 호스트 설치 절차](ide-host/README.md)를 따른다. 기본 서버 이미지의 실행 경계를 유지하며, 별도 Node target·개인 연결 키·앱과 실행 hostname 분리 및 명시적 실행을 사용한다.

과거 Linux 입력기·native 능력 검증의 전용 도구와 fixture 이미지는 2026-10-24에 제거했다. 결과는 아래 실행 기록에 보존하며 일반 `task check`의 성공만으로 해당 OS 경로를 통과했다고 표시하지 않는다.

`task verify:linux-desktop`는 위 도구 runtime을 재사용해 현재 Linux Rust·실제 WorkAnything main.cjs·생산 웹·BrowserHost를 동결/빌드한 제품 통합 시험이다. [실제 7경로·OS 비교와 제한](../docs/design/linux-desktop-verification.md)을 확인한다. standalone 창 시험이나 Linux installer 검증을 대신하지 않는다.

## 소스에서 실행

Rust 1.88 이상, Node.js 22.13 이상, npm, Python 3.11 이상, Task 3을 준비한다. 의존성 다운로드 후 평상시 편집에는 외부 패키지 저장소나 AI 서비스 접속이 필요하지 않다.

```sh
task deps
task build
task run
```

앱은 `http://127.0.0.1:4780`에서 연다. 기본 데이터 위치는 저장소의 `var/`이며 SQLite `workanything.db`의 BLOB에 자산도 함께 보관한다. 다른 설치와 섞지 않는다. 바인딩·저장 위치·웹 빌드는 `WA_BIND`, `WA_DATA_DIR`, `WA_WEB_DIR` 환경 변수로 설정한다. CLI는 `task cli -- --help`, 서버의 실제 인자는 `task server -- --help`로 확인한다.

### CI 절차의 로컬 재현

[GitHub workflow](../.github/workflows/check.yml)는 `task check`·CLI/서버 협업·실제 두 브라우저의 생성/권한/동시편집·선택 자체 설치를 실행한다. 원격 GitHub 실행과 로컬 명령 성공은 별도 근거다. macOS arm64에서는 다음 선택 도구로 같은 workflow를 Linux container에서 실행할 수 있다.

```sh
task ci:local:setup
task ci:local:image
task verify:ci -- --job product
task verify:ci -- --job selfhost
```

이 경로는 `.analysis/product-runs/` 아래에 비밀 환경·실행 데이터·외부 checkout을 제외한 소스 사본과 검증용 로컬 Git commit을 만든다. 원래 폴더를 Git으로 초기화하거나 게시하지 않는다. 실제 workflow의 설치·검사 명령을 그대로 실행하며 `ACT` 환경에서 원격 cache/upload 단계만 생략한다. 완료 marker와 실제 통합 결과가 없으면 실패다. 고정 act 0.2.89(MIT) archive hash, 별도 Ubuntu24/Rust1.88 도구 image, 실행 로그·소스 hash·image ID를 남긴다. [act의 runner 설명](https://nektosact.com/usage/runners.html)에 따른 로컬 재현이며 GitHub hosted runner의 권한·서비스·모든 기능과 동일하다는 뜻은 아니다. 기본 제품 의존성이나 배포 runtime에는 이 검증 도구를 설치하지 않는다.

2026-10-21 09:33–09:39 UTC의 [실제 selfhost CI job](../docs/design/evidence/2026-10-21-ci-selfhost.json)은 act0.2.89·Linux arm64/Ubuntu24.04에서 통과했다. 실제 setup actions·의존성 설치·`task verify:selfhost -- --soak-seconds 90`·완료 marker를 확인했으며, [그 workflow 안의 실제5개 설치 경로](../docs/design/evidence/2026-10-21-ci-selfhost-installation.json)는 새 nonroot Linux 설치·폐쇄망 두 Yjs/CLI·재시작·TLS90.005초/18회·정지 백업/새 volume 복원을 통과했다. 제품 image는 UID10001·glibc2.36이며 browser UI는 이 job에서 실행하지 않았다. [manifest](../docs/design/evidence/2026-10-21-ci-selfhost-manifest.json)에 workflow/source·실행 image·원본 JSON·완료 marker/log hash를 보관한다. GitHub hosted 실행·원격 cache/upload·별도 product CI·1시간 TLS 검증을 이90초 job으로 대신하지 않는다.

09:53–10:07 UTC의 [최종 product CI job](../docs/design/evidence/2026-10-21-ci-product.json)도 통과했다. 같은 실제 workflow에서 fmt/lint·Rust91·웹95·desktop 정책4·생산 build·문서/라이브러리 검사·headless E2E11·실제 브라우저 CRUD1/충돌4/결정3·엔진 비교·Compose 검사와 완료 marker를 실행했다. 첫 `8b8de380`의 파일 잠금 경계, 다음 `98f4e46d`의 배포 불가 문서 링크는 원본을 보존했고 native Linux `/tmp`·실제 공개 증거/링크·새 source preflight를 적용한 새 snapshot `ea762ccc`에서 통과했다. [하위 결과·원본 hash·실패 이력 manifest](../docs/design/evidence/2026-10-21-ci-product-manifest.json)를 확인한다.

CI 사본의 외부 reference checkout3개는 미클론 SKIP이며 [호스트의 실제3개 검사 통과](../docs/design/evidence/2026-10-21-check.json)와 구분한다. ACT에서 원격 cache/upload만 생략했고 기존 의존성/build cache를 재사용했지만 workflow 명령과 assertion은 실행했다. 이 통과 source 이후 추가한 `document.ts`의 navigator.onLine 판정 수정과 `BrowserPanel`의 pointerdown 초점 수정2건은 이 CI로 검증했다고 표시하지 않으며, 새 dist/실제 Linux 입력 등의 후속 근거로 따로 판정한다. hosted GitHub 실행이나 제품 전체 완료의 주장도 아니다.

## Docker Compose

프로젝트 루트에서 실행한다. 루트의 `Cargo.lock`과 웹의 `package-lock.json`을 포함한 같은 소스로 빌드한다.

```sh
docker compose -f deploy/compose.yml build
docker compose -f deploy/compose.yml up -d
docker compose -f deploy/compose.yml ps
docker compose -f deploy/compose.yml logs --tail=100 workanything
```

기존 프로세스와 다른 포트를 사용하려면 `WA_HTTP_PORT=4790 task deploy:up`으로 실행한다. `WA_IMAGE`는 사용할 이미지 tag 또는 digest를 지정한다. 여러 설치는 서로 다른 Compose project 이름과 data volume을 사용한다. 예를 들어 `COMPOSE_PROJECT_NAME=canvas-a WA_HTTP_PORT=4790 task deploy:up`으로 설치를 구분하고, 그 설치의 빌드·정지·백업 명령에도 같은 project 이름을 지정한다.

기본 설정에서는 `http://127.0.0.1:4780`, 위의 `WA_HTTP_PORT=4790` 예제에서는 `http://127.0.0.1:4790`을 열고 계정을 만든다. CLI에도 같은 주소를 `--server` 또는 `WA_SERVER`로 지정한다. 앱에서 프로젝트와 캔버스를 만들고 팀원을 초대한다. 각 참여자는 자신의 계정으로 같은 서버에 접속한다. 서버는 UID/GID 10001로 실행하며 문서·계정·권한·자산은 `workanything-data` volume에 보존한다. 데이터 volume을 제거하는 `down --volumes`는 설치를 삭제할 때만 사용한다.

빌드 환경과 runtime은 분리한다. 서버와 CLI는 Rust release binary이고 웹은 정적 빌드다. Compose는 healthcheck와 프로세스 재시작을 제공하지만 운영자의 백업·복원 검증을 대신하지 않는다. `/api/health`는 프로세스 health, `/api/ready`는 readiness 검사다.

runtime 이미지에는 CA·curl·Git을 설치한다. Git은 명시적으로 켠 실행 호스트의 checkout 조회에 필요하며 파일이 있다는 이유로 host 실행을 자동 활성화하지 않는다. 기본 Compose는 workspace root를 지정하지 않으므로 운영자 호스트의 파일·셸·DB를 자동 공유하지 않는다.

데이터 디렉터리에는 프로세스 간 파일 잠금과 SQLite 잠금을 지원하는 파일시스템이 필요하다. 이 macOS/Docker Desktop 환경에서는 호스트 공유 bind 경로에서 두 Linux 프로세스가 같은 `flock` 독점 잠금을 동시에 얻는 현상을 재현했다. 같은 Linux container의 `/tmp`에서는 두 번째 잠금이 정상 거부됐다. 제공한 Compose의 Linux named volume을 유지하며 이 결과를 모든 bind mount나 다른 OS의 파일시스템으로 일반화하지 않는다. 로컬 CI의 제품 시험도 Linux 내부 임시 디렉터리를 사용한다. [재현 원본·script/image hash와 한계](../docs/design/evidence/2026-10-21-filesystem-locks.json)는 실제2프로세스 관찰을 기록한다. nested Compose용 orchestration 임시 파일은 host 공유 경로가 필요하지만 제품 DB는 named Linux volume에 둔다. 기존 독점 잠금 assertion을 약화하거나 우회하지 않는다.

## 초기 서버 관리자와 가입 정책

서버 관리자는 프로젝트의 `admin` 역할과 별도다. 공개 가입 순서로 관리자 권한을 주지 않는다. 서버를 정지한 상태에서 운영자만 읽을 수 있는 환경에 `WA_BOOTSTRAP_PASSWORD`를 설정하고 다음 명령으로 새 관리자를 만든다. 비밀번호는 명령 인자나 결과에 포함하지 않는다. 이미 있는 계정에는 `grant-admin --email`을 사용하며 이 명령은 비밀번호를 변경하지 않는다.

```sh
task server -- bootstrap-admin --email operator@example.com --name 운영자
```

Docker에서는 같은 정지 상태의 data volume으로 일회성 명령을 실행한다. 환경 변수 값 없이 이름만 전달하므로 운영자의 환경에서 가져온다. 실행 후 개인 shell 환경에서 비밀번호를 제거한다.

```sh
docker compose -f deploy/compose.yml stop workanything
docker compose -f deploy/compose.yml run --rm --no-deps -e WA_BOOTSTRAP_PASSWORD workanything --data-dir /data bootstrap-admin --email operator@example.com --name 운영자
docker compose -f deploy/compose.yml up -d
```

로그인 후 **계정·서버 관리**에서 사용자 비활성화·서버 관리자·프로젝트 역할·공개 가입과 초대를 관리한다. 비활성화는 기존 서버 세션을 회수하고 로컬·조직 계정 로그인을 차단한다. 마지막 활성 서버 관리자와 마지막 프로젝트 관리자는 제거하지 않는다. 초대는 이메일·만료·선택 프로젝트 역할에 묶인 일회용 token이며 생성 응답에서만 보인다. 운영자가 초대를 전달하는 방식이고 제품이 이메일을 자동 발송하지 않는다. 일반 목록·문서에는 token을 넣지 않는다.

`WA_PUBLIC_SIGNUP=false`는 공개 가입을 운영 설정에서 차단한다. 화면에서 이 상한을 해제할 수 없으며 유효한 초대 가입과 기존 계정 로그인은 유지된다. 기본값은 `true`다. CLI의 같은 관리 경로는 `task cli -- admin --help`, `task cli -- identity config`로 확인한다.

초대받은 사용자는 **계정 만들기**에서 이름·이메일·비밀번호와 **초대 토큰 (선택)**을 입력한다. 초대 전용 서버에서는 이 토큰이 필수이며 초대 이메일과 가입 이메일이 일치해야 한다. CLI 가입은 `wa register --help`에서 확인할 수 있고, token을 개인 `WA_INVITE` 환경 변수로 전달한 뒤 `--password-stdin`·`--save`를 사용할 수 있다. `--save`를 생략하면 발급된 session이 JSON 결과에 포함되므로 공유 로그에 남기지 않는다.

## 선택 조직 로그인 OIDC

자체 계정은 OIDC 없이 계속 동작한다. 운영자가 소유한 OIDC 제공자를 선택적으로 연결하며, 특정 인증 SaaS에 가입할 필요는 없다. 서버는 검증된 `openidconnect` 라이브러리로 discovery·JWKS·서명·issuer·audience·만료·nonce를 확인하고 authorization-code 흐름에 state·브라우저 cookie·PKCE S256을 묶는다. 제공자의 비밀번호는 WorkAnything에 입력하지 않는다. [라이브러리](https://github.com/ramosbugs/openidconnect-rs/tree/4.0.1), [Keycloak OIDC](https://www.keycloak.org/securing-apps/oidc-layers)

| 개인 운영 환경 변수 | 의미 |
| --- | --- |
| `WA_PUBLIC_URL` | 사용자가 접속하는 앱 origin. TLS 운영 예: `https://canvas.example.com` |
| `WA_OIDC_ISSUER` | discovery를 제공하는 issuer. 비어 있으면 조직 로그인 비활성화 |
| `WA_OIDC_CLIENT_ID` | 제공자에 등록한 client ID |
| `WA_OIDC_CLIENT_SECRET` | confidential client의 개인 secret. public client에는 생략 |
| `WA_OIDC_REDIRECT_URL` | 기본값은 `WA_PUBLIC_URL` 뒤 `/api/identity/oidc/callback`. 같은 앱 origin의 이 경로만 허용 |
| `WA_PUBLIC_SIGNUP` | 공개 가입 상한. `false`면 새 조직 계정도 일치하는 초대 필요 |

제공자에 redirect URI를 정확히 등록하고 authorization code·`openid profile email`·PKCE S256을 허용한다. issuer·endpoint·callback은 HTTPS를 사용한다. loopback HTTP는 로컬 검증에만 허용한다. Compose는 명시한 환경 변수만 전달하므로 비밀은 버전 관리되는 YAML에 적지 말고 운영자의 제한된 환경이나 별도 `--env-file`에서 제공한다.

스키마 2부터 정상 시작한 서버의 유효한 OIDC·가입 설정은 private SQLite 설정 행에도 저장한다. 이는 공유 문서·일반 API·로그로 노출하지 않으며 DB와 전체 백업을 운영자 비밀로 다룬다. 환경 변수를 생략하면 저장된 설정을 사용하고, 명시하면 해당 필드만 바꾼다. Compose의 값 없는 환경 항목은 운영자 환경에 값이 있을 때 전달하는 [공식 pass-through 방식](https://docs.docker.com/compose/how-tos/environment-variables/set-environment-variables/)을 사용한다. `WA_OIDC_ISSUER`와 secret을 명시적으로 비워 조직 로그인을 끌 수 있다. 새 도메인으로 옮길 때는 `WA_PUBLIC_URL`을 명시하고 제공자의 redirect 등록도 변경한다. redirect 변수를 생략했다면 새 public URL에서 callback 경로를 다시 계산한다.

조직 계정 식별자는 `issuer + subject`다. 이메일이 같다는 이유로 기존 자체 계정의 문서를 가져오지 않는다. 자체 계정에 로그인한 사용자가 계정 관리에서 **조직 계정 연결**을 시작하고 제공자에서 다시 인증해야 명시적으로 연결한다. 이미 다른 사용자에게 연결된 조직 식별자는 이동하지 않는다. 제공자의 세션과 WorkAnything 세션은 별도이므로 앱 로그아웃이 제공자 전체 로그아웃을 뜻하지 않는다.

자체·조직 계정 모두 **계정·서버 관리 → CLI·에이전트 연결**에서 개인 토큰을 발급할 수 있다. 이름과 1~720시간 유효 기간을 지정하며 기본값은 168시간이다. 새 token은 마스킹된 발급 화면에서만 복사할 수 있고 창을 닫으면 다시 조회할 수 없다. 목록에는 이름·만료·짧은 fingerprint만 보이며 DB에는 원문 대신 기존 session hash와 개인 metadata를 저장한다. 토큰은 현재 계정의 프로젝트 권한과 같은 권한을 사용하고 작성자도 같은 사용자다. 비활성화·프로젝트 권한 변경이 그대로 적용된다.

사용자의 CLI·에이전트에서 `WA_TOKEN`이라는 **개인 환경 변수**로 전달하고 `task cli -- project list` 등 실제 명령을 사용한다. 명령줄 인자·공유 문서·URL·대화에 token을 붙이지 않는다. 필요 없어진 토큰은 같은 계정 화면의 **폐기**로 회수한다. 해당 token의 활성 연결도 회수되며 앱의 다른 로그인 세션은 유지된다. 개인 token metadata와 session hash, 서버가 저장한 private 인증 설정은 SQLite 전체 백업에 포함된다.

또는 `wa login-token --token-stdin`으로 개인 token 파일의 내용을 받아 서버 URL별 로컬 인증 설정에 저장한다. 입력 파일도 운영자만 읽을 수 있게 준비한다. 설정은 0600으로 저장하고 성공 JSON에 token을 출력하지 않는다. 다음 조회는 저장한 인증정보를 사용한다.

```sh
task cli -- --server https://canvas.example.com login-token --token-stdin < /absolute/private/cli-token.txt
task cli -- --server https://canvas.example.com project list
```

실제 서버의 `identity token list`, `create --label ... --ttl-hours ...`, `revoke ID`로도 같은 개인 token을 관리한다. `wa logout`은 현재 서버 session을 회수하고 해당 서버의 로컬 인증정보를 지운다. 네트워크 장애로 원격 회수를 확인하지 못한 경우 JSON에서 `remoteUnconfirmed`로 구분한다.

실제 disposable Keycloak·브라우저·CLI 검증은 `task verify:identity`, 서명 위변조·관리자·초대 경계의 네트워크 없는 회귀 검증은 `task test:identity`다. 실행 결과가 없는 환경의 IdP·운영 TLS 설정까지 일반화하지 않는다.

## TLS와 reverse proxy

새 Rust 클라이언트도 동일한 자체 계정·문서·첨부·HTTPS/WSS endpoint를 사용한다. `task rust:build` 후 `task rust:run -- --server https://canvas.example.com --profile /absolute/private/rust-profile`로 열고 Rust 로그인 화면에서 로그인한다. 자체 CA를 사용하는 경우 해당 기기의 운영 신뢰 정책에 따라 CA를 설치하거나 `SSL_CERT_FILE=/absolute/private/ca.pem`을 이 앱 실행에만 전달한다. 인증서·hostname 검증을 끄지 않는다. 별도 참여자 인스턴스에는 서로 다른 개인 profile을 사용한다. 실행 권한과 개인 폴더·DB·프로세스 연결은 로그인한 참여자의 기기에서 명시적으로 설정한다.

[새 Rust 설치·TLS·정지 백업/새 볼륨 복원 검증](../docs/design/rust-selfhost.md)은 `task verify:rust-selfhost`로 실행한다. 기존 React 생산 번들은 보존하고 독립 Linux authority에 실제 Rust 클라이언트 두 개를 연결한다. 이 검증의 임시 endpoint·CA는 종료 후 제거하므로 지속 GUI 접속 주소로 사용할 수 없다. Windows 실기·잠긴 macOS의 native GUI 조작과 Linux 운용 전송 검증을 구분한다.

웹 앱은 HTTPS 또는 같은 기기의 `localhost`/`127.0.0.1`에서 사용한다. 사설망이라도 다른 컴퓨터의 HTTP 주소는 브라우저의 secure context가 아니므로 협업 편집을 시작하지 않고 연결 안내를 표시한다. 원격 접속에는 운영자 도메인과 TLS를 설정하며 자체 CA를 쓰면 각 참여자의 기기에서 해당 CA를 신뢰하도록 설정한다. 예제 Caddy 구성은 WebSocket upgrade를 전달하고 장시간 연결을 최대 24시간 허용한다. 재접속 이후 수렴은 제품 검증에서 별도로 확인한다.

```sh
export WA_DOMAIN=canvas.example.com
export WA_ACME_EMAIL=admin@example.com
docker compose -f deploy/compose.yml -f deploy/compose.tls.yml up -d --build
```

DNS가 서버를 가리키고 80·443 포트가 열려 있어야 한다. 예제의 공개 인증서 발급은 ACME 서비스 연결을 사용한다. 완전한 폐쇄망에서는 운영자 내부 CA·인증서와 기존 reverse proxy를 사용한다. 협업 API·계정·문서 저장 자체에는 외부 SaaS가 필요하지 않다. 프록시가 `Authorization`과 WebSocket 연결을 전달하고 짧은 idle timeout으로 끊지 않는지 확인한다.

## 정지 백업과 복원

서버와 유지보수 명령은 같은 데이터 디렉터리에 동시에 쓰지 않는다. 서버를 정지한 뒤 백업을 만들고, 결과를 운영자 소유 별도 저장장치에 복사한다. 백업에는 문서·계정·권한·자산과 저장된 private 인증·가입·보존 설정을 포함한다. TLS 인증서·reverse proxy 파일과 별도 운영 파일은 아래 명시적 archive 입력으로 함께 보관하거나 운영자의 기존 보관 절차를 따른다.

선택 S3를 사용하는 경우에도 canonical 첨부 BLOB과 private S3 설정을 같은 SQLite archive에 포함한다. 백업·복원 명령은 S3 네트워크나 bucket 복사에 의존하지 않는다. 새 bucket으로 옮기는 절차는 아래 선택 저장소 절을 따른다.

소스 실행에서 서버를 종료한 후:

```sh
task backup -- --output /absolute/path/workanything-backup.db
WA_DATA_DIR=/absolute/path/new-data task restore -- --input /absolute/path/workanything-backup.db
WA_DATA_DIR=/absolute/path/new-data task run
```

백업 결과는 SQLite 단일 파일이며 계정·권한·문서·변경 이력·자산 BLOB·확장·세션·개인 CLI token metadata·공유 snapshot 세대·검토 작성자와 설정을 포함한다. DB backup API로 일관된 사본을 만들고 DELETE journal로 확정하므로 읽기 전용 매체에서 복원할 수 있다. 기존 백업 파일은 덮어쓰지 않는다. 복원은 DB가 없는 새 데이터 디렉터리에서만 허용하며 integrity·버전·설정 파일 경로와 해시를 검사한 뒤 새 DB를 게시한다. 서버 실행 중에는 데이터 디렉터리 lock 때문에 별도 백업·복원 writer가 거부된다.

운영자가 이관할 파일만 담은 제한된 폴더를 준비하면 같은 archive에 담을 수 있다. 경로는 폴더 상대 경로로 저장한다. 폴더 자체와 내부 symlink·특수 파일·경로 탈출을 거부하며 UTF-8 이름, 파일당 16 MiB·합계 128 MiB·1024개 한도를 적용한다. 출력 archive는 입력 폴더 밖에 둔다. 이 선택 입력은 각 백업에서 지정한 폴더 내용으로 교체하며, 생략하면 추가 파일은 포함하지 않는다. 저장된 private 서버 설정은 이 옵션과 관계없이 포함한다.

```sh
WA_DATA_DIR=/absolute/path/data task backup -- --output /absolute/private/full-backup.db --include-config-dir /absolute/private/config-to-transfer
WA_DATA_DIR=/absolute/path/new-data task restore -- --input /absolute/private/full-backup.db
WA_DATA_DIR=/absolute/path/new-data task server -- config-export --output-dir /absolute/private/new-config
```

`config-export`는 새 디렉터리만 만들고 기존 대상은 덮어쓰지 않는다. Unix에서 새 디렉터리는 0700, 파일과 DB·archive는 0600으로 만든다. 쓰기 실패 시 새로 생긴 불완전한 export 디렉터리는 진단을 위해 남기므로 내용을 확인하고 다른 새 경로로 다시 시도한다. export 파일을 읽고 실제 proxy·인증서 경로를 운영자가 적용한다. 운영 파일을 셸 코드로 자동 실행하거나 복원한 `workspaceRoot`를 자동 활성화하지 않는다. 새 호스트의 신뢰 범위를 확인하고 `--workspace-root`를 별도로 지정해야 한다. bind·웹 경로도 새 설치의 실행 인자를 사용한다.

Docker에서는 data volume 전체를 별도 임시 컨테이너로 보관하는 경로도 제공한다. 아래 명령은 서비스가 멈춘 상태에서 실행하며 백업 파일은 현재 디렉터리에 생성된다.

```sh
docker compose -f deploy/compose.yml stop workanything
docker compose -f deploy/compose.yml run --rm -T --no-deps --entrypoint tar workanything -C /data -czf - . > workanything-data.tar.gz
docker compose -f deploy/compose.yml start workanything
```

새 서버에 같은 버전의 설치를 만들고 빈 data volume을 준비한 뒤 복원한다. 각 설치의 명령에 같은 `-p` 값 또는 `COMPOSE_PROJECT_NAME`을 사용한다. 원본과 복원 설치가 같은 Docker daemon에 있다면 서로 다른 project 이름·포트로 실행하여 새 volume을 만들고, 기존 데이터가 없는지 확인한다. 아래 tar 경로는 정지한 data 디렉터리 전체를 보관하므로 SQLite WAL·SHM이 있으면 함께 복원한다. archive에서 DB 파일 하나만 골라 복원하지 않는다.

```sh
docker compose -f deploy/compose.yml create workanything
docker compose -f deploy/compose.yml run --rm -T --no-deps --entrypoint tar workanything -C /data --no-same-owner --no-same-permissions -xzf - < workanything-data.tar.gz
docker compose -f deploy/compose.yml up -d
```

복원 후 기존 두 계정으로 로그인하여 프로젝트·캔버스·첨부·역할을 확인하고 서로 편집한다. 이 확인 전에는 복구 완료로 표시하지 않는다. 스키마 1 백업에는 그때 별도로 운영하던 인증 환경이 저장되어 있지 않으므로 기존 환경 파일도 준비한다.

## 손상 진단과 원본 보존

`DOCUMENT_CORRUPT`는 저장된 CRDT를 해석할 수 없다는 뜻이며, 잘못된 명령 입력의 validation 실패와 다르다. 해당 문서의 API·WebSocket·CLI 읽기/변경을 거부하고 원본 BLOB·revision·receipt를 빈 값으로 초기화하지 않는다. 물리 SQLite 손상과 기존 0-byte DB는 `DATABASE_CORRUPT`로 거부한다. DB 파일이 없는 새 설치는 정상 초기화하지만, 이미 있는 빈 파일을 새 설치로 간주하지 않는다. 개별 CRDT가 손상되어도 정상인 다른 캔버스의 편집은 가능하다.

운영자는 서버를 정지하고 원본 데이터 디렉터리와 진단 출력을 별도 보관한다. 특히 `workanything.db-wal`이 있으면 main DB와 함께 보존한다. WAL에는 아직 main 파일로 옮기지 않은 commit이 있을 수 있다. SHM은 SQLite의 재구성 가능한 보조 파일이며 원본 조사용으로 함께 보관할 수 있다. 원본을 삭제하거나 빈 DB로 교체해 오류를 숨기지 않는다.

```sh
WA_DATA_DIR=/absolute/path/data task diagnose
```

진단은 서버와 같은 데이터 디렉터리 lock을 얻으므로 실행 중 owner가 있으면 `DOCUMENT_BUSY`로 거부한다. 정지된 원본 DB+WAL을 private 임시 디렉터리에 복사하여 SQLite `integrity_check`와 Yrs 문서 검증을 수행하며, source DB·WAL·SHM을 수정하거나 migration·복구를 시도하지 않는다. 이 lock을 우회하는 외부 DB writer와의 동시 검사는 지원하지 않는다. 일반 시작은 물리 `quick_check`를 수행하고 문서를 읽거나 변경하는 경계에서 decode한다. 모든 이력을 매번 시작 시 decode하지 않으며, 전체 현재 문서·보존 이력·공유 snapshot 세대 검사는 명시적 진단·백업·복원에서 수행한다.

실행 결과 JSON은 stdout, 로그·진단 설명은 stderr로 나뉜다. 정상은 `ok:true,code:INTEGRITY_OK`와 종료 코드0이다. 손상은 `ok:false`와 종료 코드1이며, 읽을 수 있는 DB의 문서 손상에는 테이블·record ID·원본 바이트 수·SHA-256을 반환한다. 손상 수는 전체 집계하되 상세는 최대100개다. 본문·인증정보는 진단에 넣지 않는다. 지원하지 않는 미래 schema는 손상으로 단정하지 않고 `SCHEMA_VERSION`으로 거부한다.

백업·복원도 물리 SQLite와 저장된 CRDT를 검사한다. 손상된 원본의 백업은 출력 archive를 게시하지 않으며, 손상된 archive의 복원은 새 DB를 만들지 않는다. 기존 대상 DB는 덮어쓰지 않는다. 검증된 이전 archive를 **다른 새 데이터 디렉터리**에 복원하고 두 계정의 문서·권한·첨부를 확인한 뒤 운영 전환을 결정한다. `diagnose`는 손상 파일을 수리하거나 잃어버린 내용을 재구성하는 명령이 아니다.

[실제7개 검증 경로](../docs/design/evidence/2026-10-21-storage-integrity.json)는 현재/빈 CRDT·이력·공유 세대와 0-byte/비SQLite fixture의 API·WS·CLI 오류, 바이트 보존, 백업/복원 거부 및 정상 archive의 새dir·두 앱 재열기를 확인했다. 재현은 `task verify:integrity`이며 별도 임시 데이터만 사용한다. 전원 차단이나 모든 종류의 디스크 손상을 통과했다는 뜻은 아니다.

## 영속 보존 정책

문서의 현재 상태는 전체 Yrs CRDT로 SQLite에 저장하고 변경과 결과 receipt·작성자 이력은 같은 transaction으로 commit한다. 현재 CRDT는 이력 개수를 줄여도 지우지 않아 오래 오프라인이었던 client의 state vector와 재접속할 수 있다. 기본 이력 snapshot은 캔버스당 최근 100개이며 1~10000개로 조정한다. 과거 버전 복구·비교 가능 기간이 이 개수에 따라 달라진다.

```sh
WA_DATA_DIR=/absolute/path/data task server -- storage-policy
WA_DATA_DIR=/absolute/path/data task server -- storage-policy --history-versions 500
```

이 명령은 서버 정지 중 운영자가 실행한다. 실행 중에는 서버 관리자만 `GET/PUT /api/admin/storage`로 같은 정책을 조회·변경할 수 있다. 정책 감소와 모든 캔버스의 pruning은 하나의 savepoint로 처리하고 실패 시 함께 되돌린다. 문서·프로토콜 버전과 비밀을 제외한 저장 현황도 반환한다.

| 자료 | 보존 규칙 |
| --- | --- |
| 현재 CRDT·프로젝트·캔버스 | 사용자가 해당 자료를 삭제할 때까지 |
| 이력 snapshot | 캔버스마다 설정한 최근 N개 |
| idempotency receipt | 캔버스 삭제까지. 오래된 재전송도 중복 적용하지 않음 |
| 첨부·플러그인 asset | 소속 프로젝트 삭제까지. 이력 pruning과 별도 |
| 게시 snapshot 세대 | 소속 캔버스 삭제까지. 폐기는 접근을 막고 세대 자체를 지우지 않음 |
| 계정·권한·private 운영 설정 | 운영자 저장소와 전체 백업에 유지 |

전체 DB와 외부 backup 개수는 이 정책으로 제한되지 않는다. 운영자는 디스크 용량·archive 수명·별도 저장장치 복사와 복구 확인 주기를 정한다. 서버가 운영자의 기존 백업 파일을 자동 삭제하지 않는다.

## 선택 S3 호환 첨부 저장소

기본값은 `sqlite`이며 별도 서비스·키가 필요하지 않다. 운영자가 소유한 S3 호환 bucket을 준비한 경우 `WA_ASSET_STORAGE=s3`로 **hybrid 저장**을 켤 수 있다. 실제 업로드와 제공은 `object_store`의 S3 client를 사용하며 SigV4를 제품에서 다시 구현하지 않는다. canonical SQLite BLOB도 유지하여 고정 snapshot·AI에 명시적으로 전달한 이미지·휴대용 Bundle·오프라인 전체 backup의 기존 계약을 지킨다. 이 방식은 DB 공간을 줄이는 기능이 아니다.

| 개인 운영 환경 변수 | 의미 |
| --- | --- |
| `WA_ASSET_STORAGE` | `sqlite` 또는 `s3`. 생략 시 저장된 설정, 새 설치는 `sqlite` |
| `WA_S3_ENDPOINT` | 운영자 S3 origin. URL에 계정·비밀·query를 넣지 않음 |
| `WA_S3_REGION` | 기본 `us-east-1`, 제공자와 같은 region |
| `WA_S3_BUCKET` | 이미 생성한 private bucket |
| `WA_S3_PREFIX` | 기본 `workanything`. 이 설치용 namespace; 영문·숫자·`._-`·상대 하위 폴더 |
| `WA_S3_ACCESS_KEY_ID` / `WA_S3_SECRET_ACCESS_KEY` | 해당 prefix의 object 읽기·쓰기·삭제 권한. 일반 모델/클라우드 자격 증명을 자동 탐색하지 않음 |
| `WA_S3_ALLOW_HTTP` | 기본 `false`. 폐쇄된 자체 검증망에서 HTTP를 명시적으로 허용할 때만 `true` |

TLS 인증서 검증을 기본으로 사용한다. 자체 HTTPS endpoint는 운영자 OS가 신뢰하는 CA로 제공한다. bucket은 서버가 자동 생성하거나 public으로 전환하지 않는다. 사용자 요청에서 endpoint·key를 받지 않으며 설정은 제한된 운영 환경에서 제공한다. 정상 시작하면 private SQLite 설정 행에도 보관하고, 일반 API·문서·URL·지표에는 노출하지 않는다. 환경을 생략하면 복원된 값을 사용하고 명시한 필드만 바꾼다. `WA_ASSET_STORAGE=sqlite`로 명시적으로 기본 저장소에 돌아갈 수 있다.

S3 모드의 업로드는 remote PUT이 성공한 뒤 DB에 commit한다. remote 저장 실패는 `ASSET_STORAGE_UNAVAILABLE` 503이며 성공으로 숨기거나 DB 자산 행을 만들지 않는다. 업로드 후와 다운로드 제공 직전에 사용자 세션·프로젝트 권한을 다시 확인한다. 파일명이나 사용자 token을 object key에 넣지 않고 설치 prefix·프로젝트 ID·자산 ID·SHA-256으로 경로를 만든다. 사용자에게 bucket URL이나 presigned URL을 전달하지 않으며 기존 `/api/assets/ID` 인증 경로를 유지한다.

다운로드는 S3의 길이·SHA-256을 canonical 바이트와 비교한다. S3 장애·무결성 불일치 시 canonical 사본을 제공하고 `X-WorkAnything-Asset-Storage: sqlite-fallback` 및 지표로 구분한다. 정상 remote 조회는 `s3`, 기본 저장은 `sqlite`다. 이전 SQLite 첨부나 복원 후 빈 bucket의 object가 없으면 canonical 바이트로 PUT·재조회하여 채운다. S3 동작에는 제한된 timeout/retry를 사용하며 수동 문서 편집·readiness를 bucket 장애 때문에 중단하지 않는다.

새 설치로 이관할 때 전체 archive를 복원하고 먼저 기존 두 계정·권한·첨부를 확인한다. 이전 S3가 중단되어도 canonical 사본과 고정 snapshot은 읽을 수 있다. 다른 bucket을 준비했다면 endpoint·bucket·key를 명시하여 다시 시작하고 첨부를 조회하면 새 bucket을 채운다. 모든 첨부를 일괄 복사했다는 의미가 아니므로 실제 사용하는 첨부와 새 업로드를 확인한다. 고정 snapshot 세대와 Bundle은 고정한 원본 바이트를 계속 사용한다.

canonical 자산의 프로젝트 수명과 S3 delivery copy의 청소는 구분한다. 프로젝트 삭제 후 앱의 접근은 종료되지만 remote 미참조 object와 실패 업로드의 잔여물은 운영자의 bucket 수명·용량·정리 정책을 따른다. 제품이 다른 설치와 공유할 수 있는 bucket을 자동 순회 삭제하지 않는다. 이 설치 전용 prefix와 private bucket 정책을 사용한다.

실제 자체 S3·두 production 브라우저·snapshot/Bundle·장애·새 서버/새 bucket 복원을 재현하려면 다음 명령을 사용한다. fixture image는 고정된 MinIO/mc 소스를 별도로 빌드하며 제품 runtime image에 포함하지 않는다. 원래 앱·데이터·기존 bucket을 사용하지 않고 실행마다 새 이름의 private network·volume·계정만 만든다. 검증 결과가 생성되기 전에는 통과로 취급하지 않는다.

```sh
task storage:fixture:build
task build
task verify:storage
```

fixture의 source·license·image hash와 실행 경계를 결과 JSON에 기록한다. 이는 특정 호환 환경의 실행 검증이며 모든 S3 제공자나 production MinIO 설치를 검증한 것은 아니다.

2026-10-21의 [실제 6개 경로](../docs/design/evidence/2026-10-21-s3-peer-applied.json)는 macOS arm64의 native 제품·독립 production 브라우저 두 개·Linux arm64 S3 두 설치에서 통과했다. S3는 internal network만 사용하고 호스트의 loopback relay를 통해 제공했다. Docker Desktop의 internal network published port 경계는 `task storage:network:probe`로 별도 진단하며, S3 장애 시에도 offline archive와 새 bucket 이관을 실제 확인했다. [화면](../docs/screenshots/product-2026-10-21/08-s3-collaboration.png)과 동작 assertion을 구분한다.

## 업그레이드와 실패 복구

현재 서버는 DB 스키마 1·2를 읽고 새 저장소는 2로 만든다. 공유 문서 `schemaVersion`과 API/CLI `protocolVersion`은 1을 유지한다. 설치를 정지하고 다음 read-only 사전 검사 결과의 `ok`, `compatible`, `upgradeRequired`를 확인한다. 검사 명령은 DB를 초기화하거나 migration하지 않는다.

```sh
WA_DATA_DIR=/absolute/path/data task server -- upgrade-check
```

스키마 1을 열면 먼저 `upgrade-backups/schema-1-before-2-<id>.db`에 변환 전 사본을 만든다. core·확장·계정·검토·공유 snapshot·에이전트·운영 테이블 초기화와 version 기록은 한 transaction에서 수행한다. 하나라도 실패하면 새 테이블·행·version 변경을 rollback하며 원본의 문서와 변환 전 archive를 보존한다. 지원 범위를 넘는 DB·다른 앱 DB는 write 전에 거부한다.

업그레이드 전 binary·웹 산출물·운영 파일·전체 backup을 따로 보관한다. 별도 복제 데이터에서 새 버전으로 실제 두 계정의 편집·첨부·권한을 검사한 뒤 설치에 적용한다. 실패하면 해당 설치를 정지하고 오류와 원본을 보존한다. 이전 binary에는 **변환 전 backup을 복원한 별도 새 데이터 디렉터리**를 연결한다. 새 schema를 이전 binary에 직접 열지 않는다. 이전 버전은 미래 schema 거부가 구현되기 전일 수 있다. 잘못된 legacy 확장 행과 같은 원인을 수리할 때도 원본 대신 복제 사본에서 재시도한다.

보관한 v1 서버와 같은 폴더의 `wa` CLI가 있으면 다음 task로 실제 binary 사이의 upgrade·복귀를 재현한다. 둘을 temp로 복사하고 새 fixture만 생성하므로 보관한 bundle·사용자 설치·기존 DB는 수정하지 않는다. [실제 3개 경로 결과](../docs/design/evidence/2026-10-21-upgrade-rollback.json)의 두 binary와 macOS arm64 검증을 다른 버전·OS까지 일반화하지 않는다.

```sh
task verify:upgrade -- --legacy-server /absolute/path/previous-release/bin/wa-server
```

구버전에서 만든 계정·역할·문서를 최신 서버에서 업그레이드하고 구버전 CLI 프로토콜로 편집한다. 이어 변환 전 v1 archive를 구버전의 새 데이터 디렉터리에 복원하고 기존 두 계정으로 재편집한다. 복귀하면 변환 전 백업 시점으로 돌아가며 그 이후의 새 변경은 자동 이관되지 않는다.

## 검증 명령과 범위

`task check`는 포맷·lint·단위 테스트·빌드와 문서·레퍼런스 검사를 실행한다. `task e2e`는 실제 서버와 협업 클라이언트의 변경·복구 경로를 실행한다. `task verify:operations`는 보존 정책·실제 두 사용자/CLI·읽기 전용 archive·새 디렉터리 복구·설정 파일 이관·migration 실패를 검증한다. `task verify:identity`의 후속 경로는 IdP 환경 변수를 넘기지 않은 복원 서버에서 실제 조직 로그인을 검증한다. 실행 결과가 생기기 전에는 성공으로 간주하지 않는다. 별도 서버의 Linux 설치, DNS/TLS, 장시간 연결, 백업 매체 장애와 독립 운영자 재현은 그 환경에서 실행한 결과가 있어야 통과다.

## 상태와 운영 지표

`/api/health`와 `/api/ready`로 프로세스·readiness를 확인한다. `/api/metrics`는 서버 관리자 bearer를 요구하며 일반 프로젝트 관리자는 접근할 수 없다. 계정 화면에서 발급한 개인 토큰을 수집기의 비밀 파일로 전달하고 그 파일을 공유 저장소에 포함하지 않는다. 이 토큰도 발급 계정과 같은 권한을 가지므로 서버 관리자용 개인 토큰으로 관리한다.

| 지표 | 의미 |
| --- | --- |
| `workanything_connections` | 인증된 현재 협업 WebSocket 수 |
| `workanything_storage_errors_total` | DB·파일 저장 실패 수 |
| `workanything_rejected_requests_total{status}` | API·WebSocket 거부 상태 코드별 수 |
| `workanything_persisted_mutations_total` | 내구성 있는 commit을 마친 문서 변경 수 |
| `workanything_update_bytes_total` | 확정된 CRDT update 크기 누계 |
| `workanything_mutation_duration_seconds{path}` | command·CRDT·restore의 서버 검증/commit 처리 histogram |
| `workanything_peer_applied_round_trip_seconds{phase}` | `sync`/`update`를 socket으로 보내기 시작한 때부터 해당 client가 적용한 revision을 presence로 회신할 때까지의 histogram |
| `workanything_asset_storage_requests_total{operation,result}` | S3 PUT/GET·backfill·읽기 장애/무결성 fallback 결과별 수 |

Counter와 histogram은 프로세스 수명 동안 측정하며 재시작하면 초기화된다. `path`는 명령 종류이며 사용자 파일 경로가 아니다. 문서·사용자·본문·token을 label로 넣지 않는다. 처리 시간은 네트워크 왕복이나 다른 참여자의 렌더링 지연과 구분한다. 장기 관찰은 운영자의 자체 수집기에 저장하며 편집 서버의 필수 외부 서비스로 두지 않는다.

참여자 적용 지표는 서버의 단조 시계 `Instant`만 사용하여 장치 간 시계 동기화를 요구하지 않는다. socket마다 최대 128개의 전송 revision을 추적하고 실제로 보낸 revision의 첫 응답만 관찰한다. client가 여러 변경을 한 번에 적용하면 중간 revision은 개별 표본으로 추정하지 않는다. production client는 문서 적용 후 두 animation frame을 거쳐 `presence.appliedRevision`을 보내므로 네트워크·브라우저 스케줄링·회신 처리의 왕복을 포함한다. 사람이 화면을 읽었다거나 모든 이미지·외부 콘텐츠가 로딩됐다는 증거와 구분하며 서버 처리 histogram에 섞지 않는다.

선택 Prometheus 수집 예시는 다음과 같다. `authorization.credentials_file`의 내용은 운영자가 별도로 설치한 token 파일이며 다음 YAML에 token 자체를 쓰지 않는다. [Prometheus 공식 구성](https://prometheus.io/docs/prometheus/latest/configuration/configuration/)

```yaml
scrape_configs:
  - job_name: workanything
    metrics_path: /api/metrics
    static_configs:
      - targets: ["workanything:4780"]
    authorization:
      type: Bearer
      credentials_file: /run/secrets/workanything_metrics_token
```

수집기와 서버가 같은 사설망에 있을 때 위 서비스 주소를 사용하고 외부 구간에서는 운영자의 HTTPS endpoint를 지정한다. 저장 실패 주입 시 mutation rollback·idempotency 보존과 지표 증가, 일반/익명 접근 거부·관리자 접근·비밀정보 비노출은 [서버 회귀 테스트](../crates/wa-server/src/metrics.rs)에서 확인한다. 수집기 배포와 장기간 알림 운용은 각 환경에서 별도 검증한다.

## 격리된 Linux 설치·TLS·복구 재현

Docker daemon이 있는 환경에서 다음 task로 소스 build부터 재현한다. 기본 포트는 HTTP 4790·TLS 4791이며 실행마다 새로운 Compose project·internal network·data/backup/restore volume을 사용한다. 기존 4780 설치와 그 volume은 사용하지 않는다.

```sh
task verify:selfhost -- --soak-seconds 90
```

이미 빌드한 특정 snapshot을 검증할 때는 다음처럼 이미지 참조를 명시한다. 이 경우 이미지 ID는 기록하지만 현재 source snapshot이 그 이미지의 build 입력과 동일하다고 주장하지 않는다.

```sh
task verify:selfhost -- --skip-build --image workanything:0.1.0 --soak-seconds 90
```

기본 실행은 제품 소스만 새 context에 복사하고 파일별 SHA-256·context digest를 기록한 뒤 그 context를 build한다. 원본 앱·분석·외부 checkout·장치 데이터·환경변수 파일은 build 입력에 넣지 않는다. 의존성·base image 다운로드는 build 단계에 필요하며, runtime 검증은 외부 egress가 없는 Docker `internal` network에서 수행한다.

설정 근거는 Docker의 [Compose internal network](https://docs.docker.com/reference/compose-file/networks/#internal), Caddy의 [로컬 HTTPS와 client 신뢰](https://caddyserver.com/docs/automatic-https#local-https), [WebSocket reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#streaming)다. 공식 지원 설명과 이 설치에서 실제 통과한 동작은 결과 JSON으로 구분한다.

하나의 Linux 검증 container에서 서로 다른 계정의 독립 Yjs 문서·WebSocket 2개를 서버에 연결해 프로젝트·다중 캔버스·본문 동시 편집·첨부·확장을 다룬다. 별도 Linux container의 실제 `wa` binary로 같은 문서를 변경하고 서버 stop/restart를 확인한다. Caddy의 내부 CA를 해당 client에만 명시적으로 신뢰시켜 HTTPS와 WebSocket을 시험하고, 정한 기간의 연결·반영·ACK를 측정한다. 이어 서버를 정지해 SQLite 전체를 백업하고 별도 새 volume에 복원한 뒤 기존 두 계정·권한·자산·확장과 재편집을 확인한다.

[Caddyfile.internal-test](Caddyfile.internal-test)는 이 검증만을 위한 내부 CA 구성이다. 사용자의 OS 인증서 저장소를 자동 변경하지 않으며 인터넷 공개용 인증서나 장기간 운영 검증을 대신하지 않는다. 실행 결과는 `.analysis/product-runs/<실행>/selfhost.json`에 새로 저장한다. 테스트 계정·비밀번호·token은 임시 파일과 test volume에서만 사용하고 종료 시 제거한다. Compose·image·network의 실제 실행 결과가 있어야 통과이며 자동 테스트의 성공을 별도 물리 서버·신규 인간 운영자의 설치 완료로 일반화하지 않는다.

### 고정 소스의 Linux 브라우저·1시간 연결 재현

후속 개발과 설치 검증을 병행할 때는 먼저 소스를 복사한다. 출력한 context 경로와 SHA-256을 사용해 별도 tag로 build하고, build 결과가 기록된 동일 context를 실행에 전달한다. `--context`는 파일별 hash와 `build.json`의 이미지 ID를 다시 검사하여 이후 바뀐 tag·원본 소스를 섞지 않는다. 원본 `.env`와 장치 데이터는 복사하지 않으며, Compose 실행에도 외부 `WA_`·`MINIO_` 환경을 상속하지 않는다.

```sh
task verify:selfhost -- snapshot
task verify:selfhost -- build --context /absolute/output/context --image workanything:installation-example
```

실제 UI를 포함하려면 기존 [격리 browser 이미지](browser-host/README.md)를 준비하고, 인증서 도구만 추가한 **검증 전용 이미지**를 만든다. 이 이미지는 협업 서버 runtime에 Chromium을 추가하지 않는다. 기존 browser 이미지의 ID도 실행 결과에 기록한다. browser-host 서비스의 모든 기능을 이 UI 검사로 대체하지 않는다.

```sh
task browser:image:build
task verify:selfhost -- browser-build
task verify:selfhost -- start --skip-build --context /absolute/output/context --image workanything:installation-example --browser-image workanything-installation-browser:0.1.0 --soak-seconds 3600 --port 4794 --tls-port 4795
```

`start`는 새 결과 폴더와 worker PID를 출력하고 즉시 반환한다. 그 경로로 진행 상태를 조회하거나 해당 검증만 중단·정리한다. 완료된 worker는 자체 `finally` 경로에서 임시 계정·volume·network를 정리하며, 취소 명령은 기록된 PID·Compose project·검증 label을 확인한다. 다른 설치와 4780 기본 데이터는 사용하지 않는다. 시작 성공이나 `running`은 검증 통과를 뜻하지 않는다. 최종 `selfhost.json`의 전체 case·오류·cleanup 결과를 확인한다.

```sh
task verify:selfhost -- status --run-dir /absolute/output/installation-soak-id
task verify:selfhost -- cleanup --run-dir /absolute/output/installation-soak-id
```

이 모드는 새 Linux volume에 자체 계정 두 개와 다중 캔버스·첨부·확장을 생성하고 같은 이미지의 nonroot CLI로 문서를 변경한다. 서버 재시작 뒤 Chromium의 두 독립 context가 실제 로그인 화면과 포스트잇 편집기를 사용한다. Caddy의 검증 전용 내부 CA를 임시 `$HOME/.pki/nssdb`에만 신뢰시키고 TLS 검증과 Chromium sandbox를 유지한다. `ignoreHTTPSErrors`·인증서 검사 해제·`--no-sandbox`를 사용하지 않는다. [Chromium의 Linux 인증서 저장소 설명](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/linux/cert_management.md)에 따른 신뢰 설정이며 사용자의 OS·브라우저 프로필은 바꾸지 않는다.

그 뒤 같은 TLS WebSocket 두 개를 지정한 실제 시간 동안 유지하며 5초 간격으로 양방향 변경·수렴·서버 ACK를 확인한다. 상태 파일에는 실제 경과 시간·round 수·예상 밖 종료·오류를 기록한다. 기록하는 지연은 25ms polling 해상도의 소규모 원격 반영 관찰이며 WAN·대규모 동시 사용자 성능이나 사람의 화면 읽기 시간과 구분한다. Caddy 검증 구성의 stream timeout은 2시간이다. 1시간 후 서버를 정지하고 읽기 전용 archive에서 **새 volume**으로 복원한다. 기존 계정·역할·문서·첨부·확장과 CLI 변경의 보존, 복원 뒤 두 브라우저의 재편집을 확인한다.

검증 driver·Yjs 의존성·브라우저 sandbox profile도 시작 시 복사하고 hash를 기록한다. 복사한 제품 소스의 build와 독립된 자동화 재현이며, 새 운영 주체가 구현자의 비공개 절차 없이 문서만 사용했는지는 별도 확인한다. 새 운영자가 반드시 인간이거나 물리 서버를 사용해야 한다는 추가 조건은 두지 않는다. 별도 물리 서버·네이티브 IME·인터넷 공개 인증서·모든 선택 실행 host를 검증했다는 뜻도 아니며 같은 Linux VM의 독립 계정·연결·볼륨이라는 실행 경계를 유지한다.

### 기본 bridge 설치의 macOS 브라우저·CLI 접속

폐쇄망 내부 client 검증과 별도로 기본 Compose의 일반 bridge·published port를 확인한다. 다음 명령은 같은 고정 context·이미지를 검사한 뒤 새 project·volume·별도 포트에서 시작한다. 실행 중인 1시간 검증의 network·연결·데이터는 사용하지 않는다.

```sh
task verify:installation-ingress -- --context /absolute/output/context --image workanything:installation-example --port 4796
```

14:19 KST의 [5개 경로 결과](../docs/design/evidence/2026-10-21-installation-ingress.json)는 새 Linux arm64/UID10001 설치의 `127.0.0.1:4796`에 **macOS의 실제 브라우저와 CLI**가 접속한 근거다. 두 독립 browser context가 화면에서 가입·프로젝트/캔버스 생성·공유를 수행하고 같은 본문을 동시에 편집했다. 호스트 CLI의 프로젝트 조회·문서 변경을 두 브라우저가 받았으며 Linux 첨부의 인증 바이트 일치·익명 401·PNG 디코드를 확인했다. [두 화면](../docs/screenshots/product-selfhost-2026-10-21/README.md)과 이미지/CLI hash를 함께 보관한다. 원본은 `.analysis/product-runs/2026-10-21T05-19-29-405Z-installation-ingress-dafbc457/ingress.json`이며 공개 사본은 byte를 바꾸지 않았다.

제품 source는 04:31 UTC에 고정한 context `06202ed53633e6d3c5375f0e58f1552b6d3f84b66ea940a1ae5af35ec523b08f`, image는 `sha256:6006c99d0d4f78e063775f5ec974008fe64c0b40c1c2afc8ca2ef21cf8d467f0`이다. 이후 가져오기·고급 디자인 등 source 변경까지 이 Linux image로 실행했다고 일반화하지 않는다. native CLI는 실행 직전에 별도 파일로 복사한 binary hash를 기록하며 그 image에 들어간 CLI와 구분한다. 이 일반 bridge 결과는 외부 egress 차단 증거가 아니며, internal network의 TLS/WSS·새 volume 복원 결과와 조합한다. 문서만 이용한 새 운영 주체의 재현 여부는 앞 절의 기준으로 별도 확인한다.

[CI workflow](../.github/workflows/check.yml)의 수동 실행에서 `run_selfhost`를 켜면 같은 task를 Ubuntu Docker 환경에서 재현하고 결과 JSON·build log만 artifact로 보관한다. workflow 작성과 실제 원격 CI 통과는 구분한다.

### 실제 1시간 TLS·읽기 전용 백업·새 volume 복원 결과

**13:45~14:46 KST에 걸친 실제 실행**의 [7개 경로](../docs/design/evidence/2026-10-21-selfhost-one-hour.json)가 모두 통과했다. 원본은 `.analysis/product-runs/2026-10-21T04-45-06-697Z-installation-soak-be7a5108/selfhost.json`이고 공개 사본 SHA-256은 `c9b70ed4d7dbac5ba08704d3a6e333ff6d1b9beec29718c8fc3cfee17c6e3c99`다. 위 고정 제품 image·source를 사용했으며 별도로 복사한 driver·Yjs·sandbox profile과 검증용 browser image ID도 기록했다.

동일한 인증 TLS WebSocket 두 개를 **3,600,053.142ms** 유지하고 713회 양방향 변경·수렴·서버 ACK를 확인했다. 예상 밖 종료와 client 오류는 0이다. 25ms polling 해상도의 반영 관측 p50/p95는 26.710/30.958ms이며 소규모 active 연결의 내부망 결과다. 이를 idle 연결·다일 운영·대표 WAN/부하 성능으로 일반화하지 않는다.

서버를 정지해 만든 archive의 SQLite header는 `[1,1]`, SHA-256은 `aa9e67348937aa07c235d039b63fe97f5c765c02002a199fa10334da039ded6a`다. 읽기 전용 backup volume에서 새 data volume으로 복원한 뒤 기존 계정·권한·다중 캔버스·본문·첨부·확장·CLI 변경을 확인했다. Caddy upstream을 새 서버로 전환하고 같은 검증 CA를 신뢰한 **실제 Linux Chromium 두 context**가 재로그인·동시 편집·원래 브라우저 작성 메모 보존을 확인했다. [설치·복원 화면](../docs/screenshots/product-selfhost-2026-10-21/README.md)을 원본 그대로 보관한다. 정상 종료의 cleanup 오류가 없었고 private fixture 디렉터리 제거도 확인했다.

첫 시도는 CodeMirror DOM의 원격 caret 위젯·사용자명까지 본문으로 비교해 실패했다. 라이브러리 source와 실제 두 DOM의 U+2060 각 3개·위젯 각 1개를 확인하고, canvas의 순수 본문 preview를 비교해 고쳤다. 첫 실패 원본을 보존했고 통과한 실행 중 driver를 바꾸지 않았다. 이 완료 뒤 추가된 start/status/cleanup 제어 수정은 별도 회귀로 구분한다.

1시간 실행을 마친 뒤 취소 상태를 `status`가 우선 표시하고 반복 cleanup을 안전하게 끝내도록 고쳤다. 14:48~14:49 KST의 [별도 제어 회귀 4개](../docs/design/evidence/2026-10-21-selfhost-control.json)는 새 project에서 실제 TLS 첫 round를 확인한 뒤 명시적으로 취소하고, `status:cancelled`, 재정리, 해당 container·volume·private directory 잔존 0을 확인했다. 원본은 `.analysis/product-runs/2026-10-21T05-48-25-352Z-selfhost-control-f74b0c84/control-test.json`이다. 이 90초 요청은 중간에 취소했으며 제품 soak를 추가 통과한 것으로 집계하지 않는다.

```sh
task verify:selfhost -- control-test --context /absolute/output/context --image workanything:installation-example --port 4798 --tls-port 4799
```

## 실제 Linux 검증에서 발견한 백업 이식성 문제

2026-10-21 첫 [Linux 자체 운영 실행 기록](../docs/design/evidence/2026-10-21-selfhost-readonly-failure.json)은 이미지 `sha256:67f269dabe0ce18f45c3f048ff1b153294075cbdbc4ea28e40889266ae1cf00a`에서 폐쇄망 설치·비root CLI·재시작·내부 CA TLS의 두 사용자 WebSocket 편집을 통과했다. TLS 관찰 기간은 90,053ms·19회 양방향 변경이며 몇 시간 이상의 연결 안정성 검증은 아니다. 최종 새 volume 복원은 실패했으므로 이 실행 전체를 성공으로 표시하지 않는다.

백업 생성과 hash 계산은 성공했지만 `/backup:ro`로 제공한 파일을 복원할 때 SQLite `CannotOpen`이 발생했다. 별도 native 재현에서 백업 파일 header의 read/write version이 `[2,2]`로 WAL 모드임을 확인했고, 그 상위 디렉터리를 0500으로 두면 restore가 `SQLITE_READONLY` extended code 1544로 실패했다. UID 설정을 바꾸는 문제가 아니라 WAL 읽기에 필요한 보조 파일을 만들 수 없는 경계였다. SQLite는 읽기 전용 WAL 접근에 기존 보조 파일·보조 파일 생성 가능 경로 또는 immutable 조건이 필요하다고 설명한다. [SQLite read-only WAL](https://sqlite.org/wal.html#read_only_databases)

제품의 백업 helper는 이제 SQLite backup API 완료 후 **새로 만든 archive만** `journal_mode=DELETE`로 정규화하고 파일을 sync한다. 운영 원본의 WAL 설정을 바꾸지 않으며 읽기 전용 backup mount를 쓰기 가능으로 낮춰 문제를 숨기지 않는다. 수정 후 [native 회귀 테스트](../crates/wa-server/src/backup_tests.rs)와 다음 고정 소스 Linux 재실행에서 readonly 복원이 통과했다. 이전 WAL 형식 archive는 같은 조건의 읽기 전용 매체 복원이 보장되지 않으므로 원본을 보존하고 별도 쓰기 가능한 작업 디렉터리에서 검증한다.

## 고정 소스 Linux 재실행 결과 — 2026-10-21

`task verify:selfhost -- --soak-seconds 90`의 [전체 결과](../docs/design/evidence/2026-10-21-selfhost.json)는 install·비root CLI·restart·TLS soak·restored를 모두 통과했다. 원본은 `.analysis/product-runs/2026-10-21T00-35-22-106Z-selfhost-e579e610/selfhost.json`이며 공개 사본은 byte를 변경하지 않았다. 고정 context digest와 그 source로 만든 실제 image ID가 결과에 함께 있다.

실행 환경은 Docker 29.3.1의 Linux aarch64·kernel 6.12.76-linuxkit, UID/GID 10001·glibc 2.36이다. `internal:true` network의 client에는 IPv4 default route가 없었고 외부 HTTPS 요청이 거부되는 상태에서 자체 계정·공유·편집·저장이 동작했다. Caddy 내부 CA의 TLS 연결은 90,000.5ms·18회 양방향 변경에서 기록된 예상 밖 종료·client 오류가 0이었다. 25ms polling 관측 p50/p95는 26.7/51.5ms로, 장기·대규모 운영 목표 검증과 구분한다.

새 backup header는 `[1,1]`이고 읽기 전용 backup volume에서 별도의 새 data volume으로 복원한 뒤 기존 계정·역할·다중 캔버스·첨부·확장을 읽고 다시 공동 편집했다. 이는 같은 Mac의 Linux VM에서 별도 server instance·volume을 검증한 결과이며 신규 인간 운영자나 다른 물리 서버의 설치로 일반화하지 않는다. 해당 build context는 runtime Git 추가 전 Dockerfile이다. 기본 협업 검증에는 Git이 필요하지 않았으며 최신 이미지의 Git 실행 host와 이 snapshot 이후 추가된 기능은 후속 검증 대상이다.

## 독립 에이전트의 문서 기반 설치 재현

2026-10-21 18:22 KST에 시작한 [독립 운영 재현 9개 경로](../docs/design/evidence/2026-10-21-installation-operator.json)를 통과했다. 새 운영 주체인 독립 에이전트가 이 문서·실제 CLI 도움말·UI를 사용했다. 기존 전체 `verify:selfhost`·`verify:installation-ingress` 시나리오 helper는 호출하지 않았고, 명령과 단계별 브라우저 조작을 새 실행 폴더에 기록했다. 신규 인간 운영자의 실험으로 표현하지 않는다.

제품 source `8b228f1d9cd86d4ae84e6a524ffb0b50a5b4e458245dc0ebb96826044c5703cd`의 288개 파일 해시를 빌드 전후 확인했다. `task deploy:build`는 248.24초에 끝났고 실제 Linux image는 `sha256:c2c61b444c21ce67a61a47b70d6850addc916be5fb08f852e934cf58b2a3e693`다. UID/GID 10001·health/readiness, 정지 상태의 관리자 bootstrap·가입 정책·CLI/GUI 초대 가입, 두 계정의 GUI 공유·동시 본문·코드 두 줄·자체 첨부를 확인했다.

서버를 정지하고 만든 52,381 bytes·0600 tar의 SHA-256은 `5aa28685197029fb94d9eea988f679d08a17c42141c545284e9061153148fe00`이다. 원본과 다른 project의 실제 빈 새 volume에 DB·WAL·SHM을 함께 복원했다. 기존 두 계정의 로그인·관리자/편집자·가입 정책·메모·코드·첨부 229 bytes의 동일 SHA와 decode, 양방향 재편집과 상대 변경을 보존하는 개인 undo/redo를 통과했다. [원본·복원 두 사용자 화면과 초대 화면](../docs/screenshots/product-operator-2026-10-21/README.md)을 보존한다.

브라우저의 HTTP 요청은 두 설치 origin으로 제한했고 외부 요청 시도와 pageerror는 0이었다. 서버의 외부 egress 차단, 인터넷 공개 TLS, 1시간 이상 연결, 별도 물리 서버·전체 선택 host를 이 실행으로 검증한 것은 아니다. 같은 Mac의 Docker Linux arm64와 독립 Chromium context라는 환경 경계를 유지한다. 초기 lazy 가입 화면과 네 번의 자동화 선택자/기대값 수정은 원본에 보존했으며 제품 결함으로 집계하지 않는다.

원본은 `.analysis/product-runs/2026-10-21T08-22-12-operator-400878cb/operator.json`, 공개 사본 SHA-256은 `93f704aac3ef021edbaed274281ab64d54cf77d5f8ffbb3c717a397ae479648c`다. 비밀번호·초대값·세션 token 9개와 당시 91개 증거 파일의 일치 검사는 0건이었다. 두 project의 container·volume·network 잔존 0, 고유 image tag와 private 계정·브라우저 상태·archive 제거를 확인했다. 기존 4780·var·사용자 설치와 원본 source context는 보존했다.

## 선택 미디어 도구 연결

미디어 공급자가 없어도 문서 편집·협업·자체 운영은 동작한다. 기본 서버/데스크톱 이미지에는 Python·모델·공급자 API 키를 넣지 않는다. 사용자 장치의 CLI는 자신의 서버 인증으로 개인 가공 작업을 읽고, 명시한 로컬 프로그램만 실행한다. 이 프로그램은 사용자 장치의 계정 권한으로 동작하므로 신뢰하는 실행 파일만 profile에 지정한다. 서버는 명령·환경변수·모델 경로를 받지 않으며 capability·profile digest와 개인 작업 상태만 저장한다.

선택 CPU 경로는 Python 3.13과 `uv`가 있는 장치에서 설치한다. 실제로 확인한 환경은 macOS arm64이며 다른 플랫폼의 가속·wheel 호환성은 별도 검증 대상이다.

```sh
task media:setup
task cli -- media register --profile .cache/media/cpu-profile.json
task cli -- media worker --profile .cache/media/cpu-profile.json
```

첫 명령만 명시적으로 패키지와 **u2netp**를 내려받는다. `scripts/media/requirements.lock`의 30개 정확한 버전과 배포 파일 hash를 `uv pip sync --require-hashes`로 검사하며 설치 기록은 `.cache/media/installation.json`에 남는다. 관측한 venv 디스크 사용은 약 368MiB이고 모델은 4,574,861 bytes이다. 별도 uv cache는 약 389MiB였으며 이를 네트워크 전송량으로 해석하지 않는다. rembg 2.0.80의 큰 기본 모델을 자동으로 선택하지 않고 u2netp만 사용하며 가중치의 SHA-256은 `309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8`, upstream MD5는 `8e83ca70e441ab06c318d82300c84806`이다. 누락·변경된 모델은 가공을 실패시키며 실행 중 자동 다운로드·다른 모델 전환을 하지 않는다. [rembg의 모델 정의](https://github.com/danielgatis/rembg/blob/v2.0.80/rembg/sessions/u2netp.py), [U-2-Net의 Apache-2.0 고지](https://github.com/xuebinqin/U-2-Net/blob/master/LICENSE)를 확인했으며 가중치는 기본 제품 배포에서 재배포하지 않고 선택 설치한다. rembg는 MIT, vtracer 0.6.12는 MIT 또는 Apache-2.0이며 ONNX runtime과 scikit-image의 원래 고지도 [배포 고지](notices/README.md)에 보존한다.

앱에서 자체 첨부 이미지 선택 → `미디어 가공 · 생성` → 개인 가공 작업 준비 후 위 worker 명령을 실행한다. 최대 가공 크기는 256/512/1024/2048px 중 명시적으로 선택하며 잘라낸 화면 대신 원본 첨부 전체를 처리한다. rembg의 CPU 배경 제거는 알파 PNG, vtracer의 색상/흑백 벡터화는 정적 SVG를 만든다. SVG는 이미지 오브젝트이며 점 편집이 필요하면 SVG 가져오기 경로로 변환한다. 결과를 미리 보고 확인란과 적용 버튼을 눌러야 새 이미지가 문서에 추가된다. 원본은 바꾸지 않으며 자신의 실행 취소는 추가한 결과를 되돌린다.

기존 외부 생성 도구는 앱의 `내 외부 생성 도구 연결`로 연결한다. 개인 생성 요청을 준비한 후 자신의 에이전트가 실제 생성한 파일을 제출한다.

```sh
task cli -- media show JOB_ID
task cli -- media result JOB_ID --input generated.png --mime image/png --engine YOUR_TOOL
task cli -- media show JOB_ID
task cli -- media apply JOB_ID --expected-revision REVISION --idempotency-key UNIQUE_KEY --confirm
```

`show`의 `currentRevision`을 확인하고 결과를 검토한 다음 적용한다. 파일은 PNG/JPEG/WebP/정적 SVG 최대 8MiB, 8192px/1600만 픽셀 제한을 거치며 권한·현재 원본·CAS·idempotency와 공통 문서 명령을 사용한다. 외부 도구 자신의 구독/API 요금·한도와 호스팅 비용은 별개다. WorkAnything은 전용 AI 구독·크레딧이나 유료 공급자 자동 전환을 요구하지 않는다. 로컬 custom worker에 `provider-defined` 비용을 명시했다면 CLI의 `--allow-provider-cost`도 필요하다.

가공 작업의 prompt·원본 snapshot·미적용 결과는 생성 계정 전용이다. 다른 문서 참여자는 적용된 결과 첨부와 공통 오브젝트만 읽는다. 중단·실패는 문서에 적용하지 않으며 서버 재시작은 queued/running 작업을 interrupted로 바꾸고 자동 재실행하지 않는다. private 작업과 승인 기록, 적용된 첨부는 SQLite 백업에 포함된다. 결과 첨부의 S3 선택 정책은 일반 첨부와 동일하고 canonical SQLite bytes를 유지한다. `task verify:media`는 격리 서버·두 Chromium 계정·실제 CPU 도구와 사전 생성한 외부 파일을 사용한다. 실행 결과가 없는 환경에서 이 명령의 존재만으로 실제 가공·복구 통과를 선언하지 않는다.

2026-10-21의 [실제 11경로](../docs/design/evidence/2026-10-21-media.json)는 macOS arm64의 두 독립 Chromium 계정에서 위 경로를 통과했다. 원본 첨부 불변·실제 전경/배경 알파·806-path SVG의 올바른 asset MIME/다른 계정 decode·실제 외부 신규 생성 파일·CLI 승인 재시도, 작업 중단503ms·viewer/회수·압축 PNG/WebP 치수 제한, 첨부 Bundle와 snapshot·새dir 복원을 검사했다. 선택 도구가 없는 상태와 도구 실패 이후 수동 협업도 통과했다. 이미지 품질·플랫폼·CPU/GPU의 모든 조합은 이 결과 범위에 포함하지 않는다.
