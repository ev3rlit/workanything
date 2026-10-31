# 태그 기반 데스크톱 릴리즈

React/Electron 앱과 공통 Rust 서버·CLI를 같은 커밋에서 배포한다. 현재 대상은 macOS Apple Silicon (ARM64)이다. 기존 Intel·Linux·Windows 지원 코드와 egui 앱은 보존하며 이번 배포 대상에는 포함하지 않는다. [소스 관리와 제외 목록](source-control.md)을 함께 참고한다.

## 검사와 릴리즈의 분리

2026-10-31부터 [Product checks](../../.github/workflows/check.yml)는 브랜치 push·PR·수동 실행에서 동작한다. 태그 push에서는 실행하지 않는다. `main`과 태그를 함께 push해도 태그 때문에 제품 CI가 한 번 더 실행되지 않는다. 열린 PR의 브랜치 push와 PR 이벤트에 따른 실행은 별도이며 이 변경에서 제거하지 않는다.

| job | Taskfile 진입점 | 책임 |
| --- | --- | --- |
| quality | `task ci:quality` | 전체 포맷, workflow·CI helper·릴리즈 계약, Electron·host 정책, 문서 검사 |
| rust | `task ci:rust` | 전체 Rust workspace clippy·단위 테스트·debug 빌드 |
| web | `task ci:web` | React 타입·단위 테스트·production 웹 빌드 |
| integration | `task ci:integration` | 앞선 Rust·웹 산출물로 HTTP·WebSocket·CLI 협업 E2E, Compose·TLS 설정 검사와 완료 marker |
| product | `task ci:results` | 네 필수 job 모두 success인지 확인. 실패·취소·skip은 성공으로 집계하지 않음 |

quality·rust·web은 병렬 실행한다. integration은 rust·web 성공 후 같은 실행의 artifact를 사용한다. 이 통합 경로는 기존 `task e2e`의 두 Yjs client·CLI·서버 검사다. 실제 브라우저 DOM·GUI·물리 장치·외부 자체 설치를 통과했다는 의미는 아니다. `task check`는 기존 로컬 전체 검사 명령으로 유지한다.

[공통 setup action](../../.github/actions/setup/action.yml)은 도구 설치와 캐시만 담당한다. Rust 1.88.0·Node 22.16.0·Task 3.51.1을 사용하고 OS·아키텍처·lock을 기준으로 의존성 캐시를 나눈다. Cargo target은 소스 SHA도 키에 포함하며 같은 lock의 이전 cache를 증분 빌드에 사용할 수 있다. 캐시는 배포할 산출물의 출처 증거가 아니다.

`task ci:artifact -- pack web`과 `pack rust`는 깨끗한 소스의 HEAD를 기록해 tar로 보관한다. tar는 웹의 숨김 완료 marker와 Unix 실행 권한을 보존한다. `unpack`은 현재 HEAD와 기록된 commit이 다르면 추출 전에 거부한다. 웹은 전달 전후 전체 파일 목록·크기·SHA256을 기존 production manifest로 검사한다. GitHub artifact는 30일 보관한다.

## 태그에서 게시까지

배포할 커밋을 먼저 `main`에 push하고 해당 커밋의 Product checks를 통과시킨다. CI가 진행 중인 상태에서 태그를 push해도 릴리즈가 최대 90분 기다린다. 예시 버전과 SHA는 실제 배포 대상으로 바꾼다.

```sh
git push origin main
git tag -a v0.1.0-rc.3 -m "WorkAnything 0.1.0-rc.3" <배포할-커밋-SHA>
git push origin v0.1.0-rc.3
```

[release workflow](../../.github/workflows/release.yml)는 `v*` 태그 push에서 다음 순서로 실행한다.

1. `checks`: 태그 checkout의 실제 commit SHA와 일치하는 같은 저장소·main 브랜치 push의 Product checks를 확인한다. 같은 커밋의 최신 실행이 성공해야 한다. 다른 SHA·PR·fork·실패·취소·누락은 게시를 허용하지 않는다. 태그가 main에 없는 커밋이면 먼저 main에 올려야 한다.
2. `build`: 위에서 확인한 CI 실행 ID의 `product-web` artifact를 가져온다. 웹을 다시 빌드하지 않는다. macos-15 ARM64에서 Rust 서버·CLI release를 빌드하고, Chromium 아이콘 생성·Electron 패키징·ad-hoc 서명과 패키지 기본 실행/hash 검사를 수행한다.
3. `publish`: 완성된 `release-darwin-arm64` artifact를 받는다. 선택한 CI 실행이 여전히 같은 커밋의 성공 상태인지 재확인하고, 원격 태그·manifest·파일 크기·SHA256을 검사한 뒤 게시한다. 이 job은 컴파일·단위 테스트를 실행하지 않는다.

결과는 `workanything-<version>-darwin-arm64.tar.gz`, 파일별 manifest, `SHA256SUMS`다. 압축을 풀고 `WorkAnything.app`을 실행한다. 설치 프로그램·자동 업데이트·Developer ID 공증은 제공하지 않는다. prerelease 태그는 GitHub prerelease로 게시하며 latest로 승격하지 않는다. 기존 Release·태그·파일은 덮어쓰지 않는다.

게시 직전에 실패했다면 GitHub Actions의 **Re-run failed jobs**로 실패한 게시 job을 재시도한다. 성공한 빌드와 같은 workflow 실행의 artifact를 재사용한다. 단, draft가 일부 생성되었으면 기존 게시 도구는 덮어쓰지 않으므로 draft 상태를 확인·정리해야 한다. 30일 보관 기한을 넘긴 artifact는 다시 빌드해야 한다. 기존 태그의 재실행은 그 태그에 기록된 workflow를 사용하므로 이 구조는 변경 이후의 태그부터 적용된다.

## 로컬 실행

테스트와 빌드를 각각 실행한다. `release:build`에 테스트를 숨겨 넣지 않는다.

```sh
task release:setup
task release:check
WA_RELEASE_TAG=v0.1.0-rc.3 task release:build
```

로컬 `release:build`는 `release:prepare` → `build:services:release` → `build:web` → `release:package`다. CI는 공통 웹 artifact를 받으므로 웹 빌드 단계를 생략하고 같은 나머지 task를 명시적으로 호출한다. `release:check`는 로컬 선택 검사 명령이며 게시 전의 전체 Product checks 성공 조건을 대신하지 않는다. `release:prepare`는 깨끗한 태그 커밋·host·빈 출력 경로를 요구한다. 산출물은 `dist/releases/`에 생기며 기존 파일을 자동 삭제하지 않는다.

`task release:ci`는 네트워크와 GitHub 읽기 권한이 있는 `GH_TOKEN`, `GITHUB_REPOSITORY=owner/repo`로 현재 HEAD의 Product checks를 기다린다. `task release:ci -- <run-id>`는 특정 실행을 즉시 재확인한다. `task release:collect`는 설정된 플랫폼의 산출물을 검사하고, `task release:publish`는 같은 커밋의 CI 성공 gate를 강제한 뒤 원격 태그·산출물을 검사하고 실제 게시한다. workflow는 `WA_RELEASE_CHECK_RUN_ID`로 확인한 실행을 지정하며, 수동 실행은 같은 커밋의 최신 main CI를 확인한다.

2026-10-31의 `v0.1.0-rc.1`은 Electron 포맷 불일치와 ARM64 웹 빌드의 약 2GiB V8 힙 한도 문제로 실패했다. 수정판 `v0.1.0-rc.2`는 게시되었다. `build:web`의 4096MiB 힙 한도와 이전 실패 태그·증거는 유지한다. 이번 CI 구조 변경을 rc.2 실행의 검증 결과로 소급하지 않는다.

분리 근거: GitHub 공식 문서의 [job 간 artifact 전달](https://docs.github.com/en/actions/tutorials/store-and-share-data), [같은 SHA의 workflow 실행 조회](https://docs.github.com/en/rest/actions/workflow-runs), [실패 job 재실행](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs)을 따른다.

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
