# 태그 기반 데스크톱 릴리즈

2026-11-16 Windows 데스크톱 배포: 다음 태그부터 Windows x64 portable ZIP을 macOS DMG와 같은 Release에 게시한다. Windows native runner가 서버·CLI를 정적 CRT로 함께 빌드하고 동일 커밋 artifact로 Electron을 패키징한다. ZIP을 다시 풀어 웹·Rust hash와 내장 서버/CLI `--help`를 검사한다. 게시 시 Windows 데스크톱 manifest도 필수로 요구한다. ZIP 전체를 풀고 `WorkAnything.exe`를 실행한다. Authenticode 서명·설치 마법사·전체 GUI/장치 인수는 포함하지 않는다. 아래 macOS 전용 설명은 이전 배포 범위의 기록이다.

로컬 macOS 빌드와 응용 프로그램 폴더 설치는 `task desktop:install`로 수행한다. [로컬 설치 절차](desktop-install.md)는 현재 소스의 빌드·서명된 앱 교체이며, 아래 태그/CI 기반 Release 게시 절차와 구분한다.

React/Electron 앱과 공통 Rust 서버·CLI를 같은 커밋에서 배포한다. 데스크톱은 macOS Apple Silicon (ARM64) DMG, 독립 CLI는 macOS ARM64·Intel / Linux x64 / Windows x64를 같은 버전·Release로 제공한다. 기존 egui 앱·데이터와 CLI 내장 데스크톱 구조는 유지한다. [외부 한 줄 설치](install-cli.md)는 개발용 Taskfile과 별개다. 현재 비공개 저장소를 공개로 전환하거나 인증 설치 흐름을 추가하지 않는다. [소스 관리와 제외 목록](source-control.md)을 함께 참고한다.

## 검사와 릴리즈의 분리

### 공개 배포 저장소 (2026-11-01)

새 태그의 설치 파일·manifest·SHA256SUMS·설치 스크립트는 [workanything-releases](https://github.com/ev3rlit/workanything-releases/releases)에 게시한다. 비공개 소스의 태그·CI·커밋 검사는 그대로 수행한다. 공개 저장소의 동명 태그는 배포 저장소의 `main`을 가리키고, 실제 제품 소스 SHA는 패키지 manifest와 릴리즈 노트로 확인한다. 소스 Git 이력을 공개 저장소에 push하지 않는다.

비공개 소스 저장소의 Actions secret `WORKANYTHING_RELEASES_TOKEN`에는 공개 배포 저장소 하나만 선택한 fine-grained PAT의 **Contents: Read and write** 권한을 설정한다. 기본 `GH_TOKEN`은 비공개 소스의 CI·태그 조회에만 사용하고, 공개 게시 명령에서만 별도 토큰을 사용한다. 토큰이 없으면 게시 전에 실패한다. 토큰 값은 앱·저장소 파일·로그에 넣지 않는다. GitHub 기본 workflow 토큰은 다른 저장소에 게시할 권한이 없으므로 이 설정이 필요하다.

패키지 앱은 시작 및 6시간 간격으로 공개 GitHub API의 최신 정식 릴리즈를 확인한다. 새 버전이면 앱 메뉴·연결 설정의 다운로드 버튼과 지원되는 OS 알림으로 표시한다. 클릭하면 고정된 공개 저장소의 해당 버전 페이지를 기본 브라우저에서 연다. 설치 파일 다운로드·교체·종료는 자동 수행하지 않는다. 개발 실행은 자동 조회하지 않으며 메뉴에서 수동 확인할 수 있다. 시험판은 알림 대상이 아니고, 정식판 미게시(404)는 알림 없이 처리한다. 네트워크·API 제한 오류는 최신 버전으로 오인하지 않으며 설정에서 재시도할 수 있다. 업데이트 정보와 확인 결과는 공유 문서에 기록하지 않는다.

참고: 고정 Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `.github/workflows/release.yml`에서 플랫폼 파일 취합·체크섬·시험판 구분을 읽기 전용으로 비교했다. WorkAnything은 같은 방식의 파일 배포에 소스/배포 저장소 권한 분리와 수동 다운로드 알림을 추가한다. 외부 소스는 복사하거나 실행하지 않았다.

로컬 검증: `task desktop:test` 61개, `task release:test`의 릴리즈 17개·패키징 설정 5개·CLI/설치 7개, `task ci:test`, `task ci:workflow:lint`, `task docs:check`를 통과했다. Chromium에서 실제 settings.html을 렌더링해 업데이트 표시·다운로드 요청·오류 후 재확인을 확인했다(IPC는 fixture). 실제 OS 알림·패키지 재설치·새 공개 릴리즈 게시 및 익명 다운로드는 아직 검증하지 않았다.

공식 근거: [GitHub 인증 범위](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/about-authentication-to-github), [release create의 대상 태그](https://cli.github.com/manual/gh_release_create).

2026-10-31부터 [Product checks](../../.github/workflows/check.yml)는 브랜치 push·PR·수동 실행에서 동작한다. 태그 push에서는 실행하지 않는다. `main`과 태그를 함께 push해도 태그 때문에 제품 CI가 한 번 더 실행되지 않는다. 열린 PR의 브랜치 push와 PR 이벤트에 따른 실행은 별도이며 이 변경에서 제거하지 않는다.

| job | Taskfile 진입점 | 책임 |
| --- | --- | --- |
| quality | `task ci:quality` | 전체 포맷, workflow·CI helper·릴리즈 계약, Electron·host 정책, 문서 검사 |
| rust | `task ci:rust` | 전체 Rust workspace clippy·단위 테스트·debug 빌드 |
| web | `task ci:web` | React 타입·단위 테스트·production 웹 빌드 |
| integration | `task ci:integration` | 앞선 Rust·웹 산출물로 HTTP·WebSocket·CLI 협업 E2E, Compose·TLS 설정 검사와 완료 marker |
| product | `task ci:results` | 네 필수 job 모두 success인지 확인. 실패·취소·skip은 성공으로 집계하지 않음 |

quality·rust·web은 병렬 실행한다. integration은 rust·web 성공 후 같은 실행의 artifact를 사용한다. 이 통합 경로는 기존 `task e2e`의 두 Yjs client·CLI·서버 검사다. 실제 브라우저 DOM·GUI·물리 장치·외부 자체 설치를 통과했다는 의미는 아니다. `task check`는 기존 로컬 전체 검사 명령으로 유지한다.

[공통 setup action](../../.github/actions/setup/action.yml)은 도구 설치와 캐시만 담당한다. Rust 1.88.0·Node 22.16.0·Task 3.51.1을 사용하고 OS·아키텍처·lock을 기준으로 의존성 캐시를 나눈다. Cargo target은 소스 SHA도 키에 포함하며 같은 lock의 이전 cache를 재사용한다. Linux 제품 CI의 디스크 부족을 줄이기 위해 dev/test debug 정보를 0으로 하고 incremental을 끄며 build jobs를 2로 제한한다. 로컬 개발 profile과 테스트 범위는 바꾸지 않는다. compact-v1 cache 키로 이전의 큰 debug cache와 분리한다. Rust job이 테스트에서 실패해도 컴파일 cache를 보존하되, 다음 실행에서 테스트는 다시 수행한다. source 검사(native)와 CLI release(cli)의 cache scope를 나눠 병렬 빌드가 서로의 cache를 먼저 예약하지 않게 한다. 캐시는 배포할 산출물의 출처 증거가 아니다.

`task ci:artifact -- pack web`·`pack rust`·`pack services`는 깨끗한 소스의 HEAD를 기록해 tar로 보관한다. tar는 웹의 숨김 완료 marker와 Unix 실행 권한을 보존한다. `unpack`은 현재 HEAD와 기록된 commit이 다르면 추출 전에 거부한다. 웹은 전달 전후 전체 파일 목록·크기·SHA256을 기존 production manifest로 검사한다. GitHub artifact는 30일 보관한다.

## 태그에서 게시까지

배포할 커밋을 먼저 `main`에 push하고 해당 커밋의 Product checks를 통과시킨다. CI가 진행 중인 상태에서 태그를 push해도 릴리즈가 최대 90분 기다린다. 예시 버전과 SHA는 실제 배포 대상으로 바꾼다.

```sh
git push origin main
git tag -a v0.1.0-rc.4 -m "WorkAnything 0.1.0-rc.3" <배포할-커밋-SHA>
git push origin v0.1.0-rc.4
```

[release workflow](../../.github/workflows/release.yml)는 `v*` 태그 push에서 다음 순서로 실행한다.

1. `checks`: 태그 checkout의 실제 commit SHA와 일치하는 같은 저장소·main push의 Product checks 성공을 확인한다. 다른 SHA·PR·fork·실패·취소·누락은 게시를 허용하지 않는다.
2. `services`: CI 성공 대기와 병렬로 네 native runner에서 서버/CLI를 빌드한다. 빌드 artifact만 만들며 검사 실패 시 게시하지 않는다. macOS ARM64만 앱에 필요한 서버와 CLI를 함께 빌드하고, 다른 세 runner는 CLI만 빌드한다. Windows는 명시적인 native MSVC target에 C runtime을 정적으로 링크하고 패키징 경로로 복사한다. 각각 CLI 실행·버전·의존성 라이선스 고지와 tar.gz/ZIP을 만든다. 각 Unix runner는 실제 빌드한 CLI로 설치·PATH·손상 거부 검사를 실행한다. Windows는 실제 wa.exe로 PowerShell 설치·체크섬 손상 거부 테스트를 실행하고 MSVC dumpbin으로 별도 Visual C++ runtime DLL 의존성이 없는지 확인한다. ARM64 서버/CLI는 같은 커밋의 native artifact로 전달한다.
3. `desktop`: 확인된 CI 실행의 `product-web`과 ARM64 `native-darwin-arm64`를 받는다. 웹·Rust를 다시 빌드하지 않는다. Chromium 아이콘 생성·Electron 패키징·ad-hoc 서명 후 DMG를 만든다. read-only로 마운트해 Applications 링크·앱 서명·포함된 서버/CLI 실행을 확인하고 분리한다.
4. `publish`: CLI 네 종류와 DMG의 `release-*` artifact만 모은다. 선택한 CI 실행의 동일 커밋·성공 상태와 원격 태그를 재확인하고 다섯 필수 패키지의 manifest·크기·SHA256을 검사한 뒤 게시한다. 태그의 install.sh·install.ps1도 출처를 확인해 체크섬과 함께 첨부한다. 이 job은 컴파일·단위 테스트를 실행하지 않는다.

| 제품 | 산출물 |
| --- | --- |
| 데스크톱 macOS ARM64 | `workanything-desktop-<version>-darwin-arm64.dmg` |
| CLI macOS ARM64 | `workanything-cli-darwin-arm64.tar.gz` |
| CLI macOS Intel | `workanything-cli-darwin-x64.tar.gz` |
| CLI Linux x64 | `workanything-cli-linux-x64.tar.gz` |
| CLI Windows x64 | `workanything-cli-win32-x64.zip` |

각 패키지의 JSON manifest·`SHA256SUMS`·외부 설치 스크립트도 첨부한다. CLI 파일명은 버전별 Release URL 안에서 고정해 설치기가 JSON API나 jq 없이 다운로드하도록 한다. CLI 압축에는 wa·VERSION·의존성 고지만 넣고 서버·Electron은 포함하지 않는다. 라이선스는 잠긴 native CLI 의존성 그래프의 LICENSE/NOTICE/COPYING과 metadata를 보관하고 MPL 의존성은 해당 source도 포함한다. CLI의 `--version`은 아직 Cargo 개발 버전이며 배포 식별자는 VERSION과 manifest다.

DMG를 열어 앱을 Applications로 옮긴다. 자동 업데이트·Developer ID 공증·Windows Authenticode 서명은 제공하지 않는다. prerelease 태그는 GitHub prerelease로 게시하며 latest로 승격하지 않는다. 외부 설치의 기본 latest는 정식 릴리즈를 뜻하므로 시험판은 버전을 명시한다. 소스 저장소는 비공개로 유지하며 새 릴리즈는 공개 배포 저장소에 게시한다. 기존 비공개 릴리즈는 자동 복제하지 않는다. 기존 Release·태그·파일은 덮어쓰지 않는다.

게시 직전에 실패했다면 GitHub Actions의 **Re-run failed jobs**로 실패한 게시 job을 재시도한다. 성공한 빌드와 같은 workflow 실행의 artifact를 재사용한다. 단, draft가 일부 생성되었으면 기존 게시 도구는 덮어쓰지 않으므로 draft 상태를 확인·정리해야 한다. 30일 보관 기한을 넘긴 artifact는 다시 빌드해야 한다. 기존 태그의 재실행은 그 태그에 기록된 workflow를 사용하므로 이 구조는 변경 이후의 태그부터 적용된다.

## 로컬 실행

테스트와 빌드를 각각 실행한다. `release:build`에 테스트를 숨겨 넣지 않는다.

```sh
task release:setup
task release:check
WA_RELEASE_TAG=v0.1.0-rc.4 task release:build
```

로컬 macOS ARM64 `release:build`는 `release:prepare` → `build:services:release` → `build:web` → `release:package` → `release:package:cli`다. 이는 현재 host의 패키징이며 네 CLI를 모두 만들었다는 뜻이 아니다. 다른 host의 CLI는 `release:prepare` → `build:cli:release` → `release:package:cli`로 만든다. CI는 공통 웹과 ARM64 native artifact를 받으므로 데스크톱 job에서 소스 빌드를 반복하지 않는다. `release:check`는 로컬 선택 검사 명령이며 게시 전의 전체 Product checks 성공 조건을 대신하지 않는다. `release:prepare`는 깨끗한 태그 커밋·host·빈 출력 경로를 요구한다. 산출물은 `dist/releases/`에 생기며 기존 파일을 자동 삭제하지 않는다.

`task release:ci`는 네트워크와 GitHub 읽기 권한이 있는 `GH_TOKEN`, `GITHUB_REPOSITORY=owner/repo`로 현재 HEAD의 Product checks를 기다린다. `task release:ci -- <run-id>`는 특정 실행을 즉시 재확인한다. `task release:collect`는 설정된 플랫폼의 산출물을 검사하고, `task release:publish`는 같은 커밋의 CI 성공 gate를 강제한 뒤 원격 태그·산출물을 검사하고 공개 배포 저장소에 실제 게시한다. 게시 단계에는 별도의 `WA_RELEASE_TOKEN`이 필요하다. workflow는 `WA_RELEASE_CHECK_RUN_ID`로 확인한 실행을 지정하며, 수동 실행은 같은 커밋의 최신 main CI를 확인한다.

2026-10-31의 `v0.1.0-rc.1`은 Electron 포맷 불일치와 ARM64 웹 빌드의 약 2GiB V8 힙 한도 문제로 실패했다. 수정판 `v0.1.0-rc.2`는 게시되었다. `build:web`의 4096MiB 힙 한도와 이전 실패 태그·증거는 유지한다. 이번 CI 구조 변경을 rc.2 실행의 검증 결과로 소급하지 않는다.

Linux CI에서 보존 Rust 클라이언트의 텍스트 pixel 검사가 host 기본 폰트에 의존해 실패한 항목은 기존 LiberationSans fixture를 명시 등록하도록 바꿨다. 실제 줄바꿈·클리핑·픽셀 수·원본 문서 불변 검사는 유지한다. 후속 wa-render 검사에서는 설치되지 않은 기본 Times New Roman/Arial 별칭 때문에 실제 글자 경계가 사라지는 문제도 재현했다. 로드된 폰트 중에서 누락된 generic family만 연결하도록 고쳤고, 사용자 지정 family 보존과 실제 ink/pixel 회귀 검사를 추가했다. rc.3은 이 CI 실패로 게시가 차단되었으며 기존 태그는 보존한다. 해당 폰트의 LICENSE_LIBERATION을 확인했고 사용 범위는 테스트 binary다.

이번 변경의 로컬 검사: 설치·CLI 패키징 fixture는 서로 다른 OS/아키텍처 선택·PATH·해시 손상·기존 파일 보존을 확인한다. 보존된 기존 .app으로 실제 DMG 생성·read-only 마운트·서명·Applications 링크·내장 서버/CLI 실행과 detach를 확인했다. 이는 새 태그의 앱 소스·Windows·Linux native 배포 검증이 아니다. 로컬 macOS ARM64의 서버/CLI release 빌드, 실제 CLI·의존성 고지 패키징, 실제 CLI로 외부 설치 테스트 6개도 통과했다. PowerShell 7.6.9의 공식 ARM64 runtime(hash 확인)으로 두 스크립트 구문과 비 Windows host의 설치 로직 fixture를 확인했다. 이는 Windows PE 실행 검증이 아니며 Windows native 설치와 다른 세 CLI 빌드는 새 릴리즈 runner의 실행 결과로 별도 판정한다.

Windows 정적 runtime은 [Rust linkage](https://doc.rust-lang.org/reference/linkage.html#static-and-dynamic-c-runtimes)를 따른다. CI 디스크 설정은 [Cargo profile](https://doc.rust-lang.org/cargo/reference/profiles.html)과 [환경변수](https://doc.rust-lang.org/cargo/reference/environment-variables.html), DMG 명령은 macOS에 설치된 `hdiutil(1)`·`ditto(1)` 원문을 기준으로 했다.

분리 근거: GitHub 공식 문서의 [job 간 artifact 전달](https://docs.github.com/en/actions/tutorials/store-and-share-data), [같은 SHA의 workflow 실행 조회](https://docs.github.com/en/rest/actions/workflow-runs), [실패 job 재실행](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)을 따른다.

## 레퍼런스 소스 비교

2026-10-31에 고정 checkout을 읽기 전용으로 비교했다. 외부 설치기·workflow 자체는 실행하지 않았고 코드를 복사하지 않았다.

| 프로젝트·commit | 확인 파일 | WorkAnything에 적용한 판단 |
| --- | --- | --- |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [install-op.sh](../../reference/openpencil/scripts/install-op.sh), [install-op.ps1](../../reference/openpencil/scripts/install-op.ps1) | OS별 독립 CLI와 고정 파일명, 설치·해시 검사 분리를 확인했다. 우리 설치기는 사용자 폴더와 필수 SHA256SUMS를 사용한다. Windows runtime 설치 대신 정적 CRT 링크와 DLL 검사를 선택했다. |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [release.yml](../../reference/desigma/.github/workflows/release.yml) | OS별 native 빌드와 사람용 DMG·스크립트용 압축 파일 구분을 확인했다. 우리 데스크톱 범위는 ARM64만 유지하고 CLI는 네 native target으로 나눈다. |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | [release.yml](../../reference/figcraft/.github/workflows/release.yml) | org 공통 workflow·서명 비밀정보·버전 전달 경계를 확인했다. 우리 작업 순서는 루트 Taskfile에 유지하고 외부 action을 SHA에 고정한다. |

## 검증과 지원 경계

아래는 2026-10-23의 로컬 변경 검증 기록이다. `release:verify:bundle`, `refs:verify`는 2026-10-24에 제거된 당시 명령이며 현재 실행 안내가 아니다. 결과·manifest·원본은 보존한다.

| 당시 실행 | 결과 |
| --- | --- |
| `task release:check`, 이후 수정한 `task release:test` 재실행 | 릴리즈 14·패키징 설정 5·CI 5·개발 도구 11 tests 통과. 서버/CLI clippy·웹 타입 검사, React 139·Electron 정책 19 tests 통과 |
| `task ci:workflow:lint` | 고정 actionlint 1.7.12의 두 workflow 문법·타입 검사 통과. 별도 shellcheck/pyflakes는 실행하지 않음 |
| `task build:services:release`, `task build:web` | 현재 공통 서버/CLI release와 React production 빌드 통과. Vite의 큰 chunk·혼합 static/dynamic import 경고는 남음 |
| `WA_DESKTOP_VERSION=0.1.0-release-check.1 task desktop:package` | macOS ARM64·Electron 44.9.2·Rust release 실제 패키징 및 ad-hoc 서명 검증 통과. 시험 버전이며 Git tag/Release를 생성하지 않음 |
| `task release:verify:bundle` | 위 정확한 manifest로 묶인 Rust 2개 실행/help·hash와 웹 412파일 hash 통과 |
| `task docs:check`, `task refs:verify` | Markdown 176·JSON 607·예시 6개, 기존 외부 checkout 3개 통과. 생성물 없는 source snapshot의 별도 SKIP은 [소스 관리 기록](source-control.md) 참고 |

실제 패키지는 [로컬 manifest](../../.analysis/release-package-final/desktop-build.json)에, 버전 주입·ASAR·Info.plist·원본 package 보존은 [별도 debug 패키지 확인](../../.analysis/release-package-config/2026-10-23-personal-ui/verification.json)에 기록했다. Packager의 신규 `.icon` 형식 경고는 남지만 기존 `.icns`를 포함한 패키지와 서명 검증은 성공했다. Annotated tag object를 커밋 SHA와 직접 비교하던 결함은 실제 임시 Git 저장소에서 실패를 재현한 뒤 이벤트 SHA도 commit으로 해석하여 재검증했다.

로컬 저장소의 초기화 확인 전이므로 제품 커밋·원격 tag push·GitHub 4개 runner·실제 Release 게시를 실행하지 않았다. 위 결과는 그 실행들의 통과를 뜻하지 않는다.

- `task release:test`는 태그 형식, dirty checkout, 누락/섞인 플랫폼·커밋, archive 변조, 파일명 탈출, 원격 태그 변경, prerelease, Unix symlink/권한과 Windows ZIP 구조를 검사한다. 게시 호출은 mock이며 외부 릴리즈를 만들지 않는다.
- 패키징은 production web manifest, 묶인 Rust hash, `wa-server --help`와 `wa --help`를 확인한다. 이는 전체 앱 GUI 지원 검증을 대신하지 않는다.
- macOS는 ad-hoc 서명만 한다. Apple Developer ID·notarization, Windows Authenticode 서명은 현재 자동화에 포함되지 않는다.
- Windows 실기·전체 기기 실행 지원은 기존 후속 TODO를 유지한다. 빌드 job 추가를 기능 완료 증거로 세지 않는다.

공식 근거: [GitHub runner 목록](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), [태그 이벤트 필터](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax), [GitHub CLI release 생성](https://cli.github.com/manual/gh_release_create). 외부 action은 확인한 commit SHA에 고정했다.
