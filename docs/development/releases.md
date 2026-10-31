# 태그 기반 데스크톱 릴리즈

React/Electron 앱과 공통 Rust 서버·CLI를 같은 커밋에서 빌드한다. 기존 egui 앱의 소스·패키징·데이터·명령은 유지한다. [소스 관리와 제외 목록](source-control.md)을 함께 참고한다.

## 이번 릴리즈 범위

2026-10-31 결정: `v0.1.0-rc.1`과 수정판 `v0.1.0-rc.2`는 macOS Apple Silicon (ARM64)만 빌드·게시한다. workflow matrix와 릴리즈 도구의 필수 대상은 `darwin-arm64` 하나다. 아래 네 플랫폼 표와 설명은 기존 멀티 플랫폼 설계이며, Intel·Linux·Windows 배포는 이번 판에서 실행하지 않는다. 다시 확대할 때 matrix와 필수 대상을 함께 변경한다.

## 배포 순서

배포할 변경을 커밋하고 원격 저장소에 push한 다음 그 커밋에 태그를 붙여 push한다. 아래 버전과 커밋은 실제 배포 대상으로 바꾼다.

```sh
git push origin main
git tag -a v0.1.0 -m "WorkAnything 0.1.0" <배포할-커밋-SHA>
git push origin v0.1.0
```

[release workflow](../../.github/workflows/release.yml)는 `v*` 태그 push에서 시작한다. 공통 도구가 `v1.2.3` 또는 `v1.2.3-rc.1` 형식을 확인하며, 잘못된 태그·dirty checkout·다른 HEAD는 실패한다. 태그의 버전은 staging package와 앱 버전에 적용하고 원본 package.json/Cargo.toml의 개발 버전은 바꾸지 않는다. 릴리즈 manifest에 tag·commit·Electron·Rust profile·소스와 웹 해시를 기록한다. Rust CLI의 버전은 Cargo의 개발 버전이며, 배포 식별자는 manifest의 tag/commit이다.

| runner | 배포 파일 |
| --- | --- |
| macos-15 / ARM64 | `workanything-<version>-darwin-arm64.tar.gz` |
| macos-15-intel / x64 | `workanything-<version>-darwin-x64.tar.gz` |
| ubuntu-24.04 / x64 | `workanything-<version>-linux-x64.tar.gz` |
| windows-2025 / x64 MSVC | `workanything-<version>-win32-x64.zip` |

각 OS에서 Rust release와 React production 웹을 빌드하고 Electron에 포함한다. macOS tar는 framework symlink·실행 권한을 보존한다. Windows zip과 Linux tar는 앱 디렉터리를 포함한다. 압축을 풀고 `WorkAnything.app`, `WorkAnything`, `WorkAnything.exe`를 실행한다. 설치 프로그램과 자동 업데이트는 제공하지 않는다.

네 작업이 모두 성공한 경우에만 publish job이 같은 태그·커밋·모든 플랫폼·파일 크기·SHA256을 확인한다. 파일별 manifest와 `SHA256SUMS`도 첨부한다. 게시 직전 GitHub API로 원격 태그가 여전히 같은 커밋인지 확인한다. `gh release create --verify-tag`는 draft에 파일을 올린 후 게시한다. prerelease 태그는 GitHub prerelease로 표시하고 latest로 승격하지 않는다. 기존 Release·태그·파일은 덮어쓰지 않는다. 실패로 draft가 남은 경우 운영자가 확인·정리한 뒤 다시 실행한다.

2026-10-31 CI 수정: Electron 파일 5개의 포맷 불일치를 정리하고 `release:check`에도 전체 포맷 검사를 포함했다. ARM64 runner의 웹 빌드는 기본 약 2GiB V8 힙 한도로 중단되어 `build:web`에 4096MiB 한도를 명시했다. 기존 실패 태그는 보존하고 수정판은 `v0.1.0-rc.2`로 배포한다.

## 로컬에서 같은 명령 실행

Rustup, Node 22.16, Python 3.11+, Task 3.51.1과 OS의 C/C++ toolchain이 필요하다. Linux runner는 build-essential, macOS는 Xcode Command Line Tools, Windows는 Visual Studio C++/Windows SDK를 사용한다. `release:setup`은 Rust 1.88.0·npm lock과 Chromium을 설치하고 Linux에서는 Chromium의 OS 의존성도 설치한다. 서버/CLI 빌드는 GTK/WebKit 및 별도 egui 앱 빌드를 요구하지 않는다.

```sh
task release:setup
WA_RELEASE_TAG=v0.1.0 task release:build
```

PowerShell에서는 `$env:WA_RELEASE_TAG = 'v0.1.0'`을 설정한 뒤 같은 task를 실행한다. 현재 checkout은 해당 태그의 깨끗한 커밋이어야 한다. `dist/releases/`가 이미 채워졌으면 이전 파일을 다른 위치에 보관하고 비운 뒤 실행한다. 기존 산출물을 자동 삭제하지 않는다. `CARGO_TARGET_DIR`/cross target은 지원하지 않으며 호스트 OS/아키텍처에서 빌드한다. Windows ARM64는 현재 고정 QuickJS binding에 없으므로 배포 대상에 넣지 않는다.

`release:build`는 준비 확인 → `release:check` → `build:services:release` → `build:web` → 패키징 순서다. `release:check`는 전체 포맷 검사와 릴리즈 계약·CI helper 테스트, 서버/CLI clippy, React 타입·단위 검사와 Electron 정책 단위 검사를 실행한다. 이 단위 검사와 실제 GUI·실시간 협업의 실행 근거는 구분한다. GitHub Actions에는 runner·도구 설치 action·artifact 전달·권한과 task 호출만 둔다. 2026-10-24 사용자 요청으로 전용 `verify` 계열 태스크와 그 실행 자동화를 제거했다.

네 플랫폼 파일을 같은 `dist/releases/`에 모아 `task release:collect`로 확인한다. `GITHUB_REPOSITORY=owner/repo`, 쓰기 권한이 있는 `GH_TOKEN`, 같은 원격 태그를 준비한 `task release:publish`는 실제 GitHub Release를 게시한다. 보통은 workflow의 `contents: write` 토큰으로 실행한다. 일반 build job은 읽기 권한만 가진다.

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
