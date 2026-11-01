# 데스크톱 앱과 CLI 설치

소스는 비공개로 유지하고 앱·CLI는 [공개 배포 저장소](https://github.com/ev3rlit/workanything-releases/releases)에서 배포한다. 첫 공개 릴리즈 게시 전에는 다운로드할 파일이 없으며 latest 명령은 정식 릴리즈 게시 후 사용할 수 있다.

## 데스크톱 앱

macOS Apple Silicon (ARM64)은 Release의 `workanything-desktop-<version>-darwin-arm64.dmg`를 연 뒤 `WorkAnything.app`을 `Applications`로 옮긴다. 별도 CLI·Rust·Node·Task 설치는 필요하지 않다. 앱에는 로컬 서버와 CLI가 계속 포함된다.

기존 `v0.1.0-rc.2`는 tar.gz로 게시된 과거 릴리즈이며 DMG나 독립 CLI가 소급 추가되지는 않는다. 새 파일은 새 태그의 릴리즈에서 생성한다. 앱은 현재 ad-hoc 서명이며 Developer ID·공증은 별도 후속 범위다. 앱은 새 정식 버전을 알리고 다운로드 페이지를 연다. 설치·재시작은 사용자가 직접 수행한다.

## CLI 한 줄 설치

공개 배포 시 최신 **정식 릴리즈**를 설치하는 명령이다. GitHub의 `latest`는 시험판을 자동 선택하지 않는다.

macOS / Linux:

```sh
curl -fsSL https://github.com/ev3rlit/workanything-releases/releases/latest/download/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://github.com/ev3rlit/workanything-releases/releases/latest/download/install.ps1 | iex
```

| OS | 배포 대상 | 기본 설치 위치 |
| --- | --- | --- |
| macOS | ARM64, Intel x64 | `~/.local/bin/wa` |
| Linux | x64 | `~/.local/bin/wa` |
| Windows | x64 | `%LOCALAPPDATA%\WorkAnything\bin\wa.exe` |

Linux는 Ubuntu 24.04에서 빌드한다. 다른 배포판·구버전 glibc·musl 호환은 이 설정만으로 보장하지 않는다. Linux ARM64·Windows ARM64는 현재 설치 스크립트가 지원하지 않는 대상으로 명확히 거부한다. Windows hosted runner의 빌드·설치 검사는 물리 Windows 장치의 전체 제품 검증을 뜻하지 않는다.

설치기는 OS·아키텍처를 선택하고 CLI 압축 파일과 `SHA256SUMS`를 받는다. 해시·파일 경로·요청 버전을 검사한 뒤 CLI의 `--help`를 실행한다. 설치 실패 시 기존 실행 파일을 유지하며 다른 프로그램의 `wa`를 기본으로 덮어쓰지 않는다. 관리자 권한·sudo·Task·Node·Rust·GitHub 로그인은 요구하지 않는다. macOS/Linux는 curl·tar와 sha256sum 또는 shasum을 사용한다.

macOS/Linux에서는 현재 셸에 맞는 설정 파일에 PATH를 한 번 추가한다. 새 터미널에서 `wa --help`를 실행한다. Windows는 사용자 PATH와 현재 PowerShell PATH를 갱신한다. 의존성 고지와 설치 버전은 실행 파일 옆 `.workanything-cli/`에 보관한다. CLI는 기존 데스크톱 개인 owner나 설정한 WorkAnything 서버에 연결하며 서버를 자동 설치하지 않는다.

## 특정 버전과 설치 위치

시험판은 명시적으로 버전을 지정한다. 아래 태그는 실제 게시된 버전으로 바꾼다. 스크립트 자체도 같은 태그로 고정할 수 있다.

```sh
curl -fsSL https://github.com/ev3rlit/workanything-releases/releases/download/v0.1.0-rc.4/install.sh | sh -s -- --version v0.1.0-rc.4
```

```powershell
& ([scriptblock]::Create((irm 'https://github.com/ev3rlit/workanything-releases/releases/download/v0.1.0-rc.4/install.ps1'))) -Version 'v0.1.0-rc.4'
```

POSIX 설치기는 `--bin-dir /absolute/path`, `--no-modify-path`, `--force`를 지원한다. PowerShell은 `-InstallDir 'C:\absolute\path'`, `-NoModifyPath`, `-Force`를 지원한다. `force`는 기존 다른 실행 파일 교체를 명시적으로 허용하는 옵션이다. 업데이트도 같은 설치기를 다시 실행한다. 새 CLI는 같은 사용자 폴더의 이전 CLI를 교체하며 데스크톱 앱·개인 문서·계정·서버 설정을 변경하지 않는다.

배포·테스트·실행 경계는 [릴리즈 절차](releases.md)를 따른다.
