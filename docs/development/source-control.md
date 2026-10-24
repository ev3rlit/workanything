# 소스 관리와 생성물 경계

2026-10-23에 Git 추적 후보와 로컬 실행 환경을 대조했다. 최초 확인 시 루트에 `.git`이 없었으며 이 정비에서는 초기화·커밋·원격 작업을 수행하지 않았다. 포함/제외 기준은 루트 [`.gitignore`](../../.gitignore), 개발·검증 명령은 [Taskfile](../../Taskfile.yml), 원본 보존 규칙은 [AGENTS](../../AGENTS.md)를 따른다.

## 추적하는 파일

[`.gitattributes`](../../.gitattributes)는 OS별 자동 줄바꿈 변환을 끈다. 고정 upstream 소스·라이선스·검증 원본의 SHA256이 Windows checkout에서 바뀌지 않게 하며, 코드 포맷은 Taskfile의 명시적 도구로 처리한다.

| 대상 | 포함 이유 |
| --- | --- |
| `apps/`, `crates/`, `scripts/`, `skills/`, `examples/`의 제품 소스·검증 도구·fixture | React/Electron과 공통 Rust 기능, 보존하는 Rust 앱을 소스에서 재현한다. |
| `Cargo.toml`, `Cargo.lock`, `package.json`, `package-lock.json`, `.cargo/config.toml`과 앱별 설정 | 의존성·workspace·빌드 선택을 고정한다. `.cargo`의 resolver 설정은 자격정보가 아니다. |
| `reference/README.md`, `reference/sources.lock.json` | 비교용 checkout의 출처·commit과 복원 절차를 보존한다. 실제 checkout은 `task refs:clone`으로 복원한다. |
| `apps/web/public/libraries/`, `crates/*/third_party/`의 고정 package·원본·자산·source lock·라이선스 | 제품이 사용하는 고정 자료와 재배포 고지의 근거다. `source/`, `build/` 같은 이름만으로 제외하지 않는다. |
| `deploy/`의 운영 파일·고지, `.github/`의 검사·배포 설정 | 소스 빌드·셀프호스팅·배포 조건을 재현한다. 서명 비밀값은 저장하지 않는다. |
| `docs/`의 문서·선별한 evidence·원본 화면·manifest·검증 로그 | 성공·실패·미실행의 근거를 보존한다. 기존 `*.log` 규칙에 가려진 `docs/**/*.log`도 명시적으로 포함한다. |
| `PRODUCT.md`, `DESIGN.md`, `.impeccable/design.json`, `.impeccable/surfaces/` | 제품 방향과 공유 디자인 기준을 보존한다. 개인 설정은 별도로 제외한다. |

검증 근거가 생성 파일이라는 이유만으로 `docs/` 전체를 제외하지 않는다. 소스에서 재생성하는 앱 번들과, 검토 후 문서에 연결한 원본 증거는 역할이 다르다. 원본 미확정 라이브러리를 새 의존성으로 추가하거나 외부 checkout 전체를 제품 소스로 가져오지 않는다.

## 제외하는 파일

| ignore 범위 | 이유와 보존 방법 |
| --- | --- |
| `/target/`, 모든 `node_modules/`, `/apps/*/dist/`, `/dist/`, `/release-artifacts/` | 다운로드 의존성·컴파일 결과·앱 번들·설치 파일·배포 staging이다. 보존하는 Rust 앱의 기존 `dist`도 디스크에 남기며 Git에서만 제외한다. 배포 바이너리는 태그에 대응하는 Release artifact로 다룬다. |
| 모든 `.analysis/`, `.cache/`, `__pycache__/`, `.pytest_cache/`, `*.py[cod]`, `*.tsbuildinfo` | 분석 추출물, 실행별 임시 서버·브라우저 프로필·토큰, 캐시와 증분 빌드 상태다. 공개할 검증 결과만 선별 도구로 `docs/`에 복사한다. |
| `test-results/`, `playwright-report/`, `blob-report/`, `*.log` | 원시 테스트 보고서와 실행 로그다. 선별된 `docs/**/*.log`는 위 추적 규칙으로 보존한다. |
| `/var/`, `personal-owner.key`, `*.key`, `*.pem` | 서버 SQLite 원본·업그레이드 백업·잠금·개인 owner 비밀값과 개인 키다. 사용자 데이터는 저장 owner의 백업/복원 절차를 사용한다. |
| `.env`, `.env.*`, `.cargo/credentials*`, `.impeccable/config.local.json` | 기기·계정별 환경과 자격정보다. 값 없는 `.env.example`, `.env.*.example`, `.env.sample`, `.env.template`은 추적할 수 있다. |
| `*.p12`, `*.pfx`, `*.p8`, `*.jks`, `*.keystore` | 코드 서명·배포용 개인 자격정보다. CI의 secret 저장소와 임시 파일을 사용한다. |
| `/Pen.app/` | 분석 대상 원본 앱 번들이다. 원본을 삭제·변환하지 않고 로컬에서 보존한다. 공개 가능한 분석 문서와 선별 화면만 추적한다. |
| `/reference/figcraft/`, `/reference/desigma/`, `/reference/openpencil/` | 고정 commit으로 복원하는 외부 checkout이다. 해당 작업 디렉터리의 변경이나 Git 메타데이터를 제품 커밋에 포함하지 않는다. |

설정의 `WA_DATA_DIR`나 사용자 지정 프로필을 다른 저장소 내부 경로로 바꾸면 해당 경로를 별도로 검토한다. SQLite 확장자 전체나 자산·archive·WASM 확장자를 일괄 제외하지 않는다. 고정 fixture·라이브러리 원본과 공개 근거를 숨길 수 있기 때문이다. 공개 인증서·테스트 키를 추가해야 할 때는 비밀값이 없는 fixture인지 확인하고 필요한 정확한 경로만 별도 검토한다.

## 인벤토리 확인 결과

아래 수치는 2026-10-23의 정비 시점 스냅샷이다. 병행 작업과 새 검증 결과에 따라 크기·파일 수는 달라진다.

| 범위 | 관찰한 크기 | 처리 |
| --- | ---: | --- |
| `target/` | 약 85.9 GiB | 제외 |
| `.analysis/` | 약 46.5 GiB | 제외 |
| `.cache/` | 약 10.8 GiB | 제외 |
| `node_modules/` | 약 0.93 GiB | 제외 |
| `Pen.app/` | 약 1.08 GiB | 로컬 원본 보존·제외 |
| `reference/`의 실제 checkout | 약 0.57 GiB | README/lock을 남기고 checkout 제외 |
| Git 추적 후보 전체 | 3,584개·292,382,316 bytes, 약 278.8 MiB | 제품 소스·고정 원본·문서 근거 포함 |

추적 후보의 최대 파일은 `docs/design/evidence/native-input-order-2026-10-21/e25992b0-native-window.json`의 3,985,305 bytes였다. 10 MiB 이상 파일과 100 MiB 초과 파일은 없었다. [GitHub 공식 제한](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github)에 따르면 일반 Git 저장소는 50 MiB 초과에 경고하고 100 MiB 초과 파일을 차단한다. 이 인벤토리에서 LFS로 옮겨야 할 소스·선별 근거 파일은 발견되지 않았다.

추적 후보에서 자격정보를 의심할 파일명을 확인하고 1,809개 텍스트 파일에 개인 키·GitHub/AWS/provider 키·JWT의 강한 형태를 검사했다. 일치 경로는 없었다. 값은 출력하지 않았다. 이 검사는 패턴과 검사 범위에 한정한다. 실제 개인 DB·owner 비밀값·브라우저 프로필을 담는 `var/`와 원시 `.analysis/`는 추적 후보에서 제외했다.

## 커밋과 태그 전 확인

1. `git status --short --ignored`와 `git check-ignore -v -- <경로>`로 생성물/개인 데이터 제외와 고정 원본/문서 근거 포함을 확인한다. `.gitignore`는 이미 추적한 파일을 자동으로 제거하지 않으므로 index도 확인한다.
2. 변경 경로를 검토해 stage한다. `.gitignore`를 우회하는 일괄 강제 추가를 사용하지 않는다. 커밋·태그·원격 저장소와 Release 작업은 사용자가 승인한 범위에서 각각 실행하고 결과를 기록한다.
3. `task refs:verify`, `task docs:check`, `task check`로 실행한 검사와 SKIP을 구분한다. 실제 협업·Electron·외부 기기 검증은 각 전용 실행 근거를 함께 확인한다.
4. 태그 기반 배포는 고정한 소스와 lock에서 플랫폼별 앱을 빌드하고 설치 파일·checksum·고지를 Release에 연결한다. 로컬 `dist`를 소스 커밋에 넣지 않는다. CI 정의의 존재, 플랫폼별 빌드 성공, 실제 설치·실기 검증과 Release 게시 완료를 각각 구분한다.

## 깨끗한 checkout의 문서 검사

문서가 로컬 실행 원본을 가리키는 링크는 보존한다. `task docs:check`는 대상이 없을 때 정확히 루트 `.analysis/`와 `apps/{desktop,rust-desktop,web}/dist/`에 속한 링크만 `선택적 로컬 산출물` SKIP으로 표시한다. 미클론 레퍼런스의 기존 SKIP과 구분하며, 존재하는 원본은 정상 링크로 검사한다.

일반 소스와 선별된 `docs/` 근거의 누락은 계속 실패한다. `.analysis-backup`, 중첩 `docs/.analysis`, 다른 앱의 `dist`, `dist-other`, `..`/URL 인코딩으로 경계를 벗어난 경로와 외부로 향하는 symlink는 이 예외에 포함하지 않는다. JSON·UTF-8·코드 펜스 검사는 유지한다.

검증은 다음과 같이 실행했다.

- 예외 추가 전 최소 재현에서 생성 원본 4개가 모두 없는 링크로 실패했다. 경계 회귀 8개를 추가해 모두 통과했고 `task ci:test`의 CI 5개·개발 도구 11개도 통과했다.
- `.gitignore`를 적용한 당시 추적 후보 3,594개·292,424,283 bytes를 별도 snapshot에 복사했다. 루트 `.git`을 생성하지 않았고 원본 디렉터리도 바꾸지 않았다.
- snapshot에서 `.analysis`, `target`, `node_modules`, `Pen.app`, 세 외부 checkout, 웹/Electron/Rust 앱 `dist`가 없는 것을 확인하고 실제 `task docs:check`를 실행했다. 선택적 산출물 링크 46개·미클론 레퍼런스 링크 58개를 각각 SKIP하고 Markdown 176개·JSON 607개·JSON 예시 6개를 통과했다. [실행 결과와 검사 소스 해시](../../.analysis/source-control/clean-checkout-4m8eatd9/result.json)는 로컬에 보존했다.

이 snapshot 검사는 소스 checkout의 문서 연결 범위를 확인한다. 제품 빌드·실제 플랫폼 실행·커밋·태그·Release 게시의 통과를 뜻하지 않는다.
