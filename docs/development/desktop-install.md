# macOS 로컬 앱 빌드와 설치

저장소의 의존성과 개발 도구가 준비된 상태에서 한 명령으로 현재 소스를 빌드하고 설치한다.

```sh
task desktop:install
```

대상은 `/Applications/WorkAnything.app`이다. 설치 후 자동 실행하지 않는다. 앱이 실행 중이면 빌드 전에 종료 안내와 함께 실패하며 강제로 종료하거나 저장하지 않은 작업을 버리지 않는다. `sudo`나 권한 변경을 자동으로 수행하지 않는다.

## 처리 순서

1. macOS·설치 위치 쓰기 권한·기존 앱 식별·실행 상태를 확인한다.
2. `task browser:install`로 아이콘 생성용 Chromium을 준비한다. 이미 설치된 경우 재사용한다.
3. `task build:services:release`로 실제 앱에 포함하는 Rust 서버/CLI를 빌드한다.
4. `task build:web`로 production 웹을 빌드한다.
5. `task desktop:package`로 앱을 패키징하고 ad-hoc 서명을 검사한다. 이번 실행만의 `WA_DESKTOP_MANIFEST` 경로와 release profile을 넘긴다.
6. 그 manifest의 앱만 설치한다. 이전 빌드의 “최신 폴더”를 대신 선택하지 않는다.

실패한 빌드/패키징 결과로 기존 앱을 교체하지 않는다. `task desktop:package`와 `task desktop:run`의 기존 동작은 유지한다. 이 task는 태그·Release를 만들거나 소스를 게시하지 않는다.

## 앱 교체와 복구

앱은 설치 폴더 안의 별도 임시 디렉터리에 `ditto`로 복사한다. 기존 앱에 새 파일을 합치지 않으므로 이전 버전의 파일이 남지 않으며 Electron framework의 심볼릭 링크·확장 속성을 보존한다. 새 앱의 bundle ID·실행파일·코드 서명을 검사한 뒤, 기존 앱을 임시 보관하고 새 앱을 같은 파일 시스템 안에서 이동한다.

교체 직전에는 실행 상태와 설치 대상 변경을 다시 확인한다. 교체·최종 검사에 실패하면 기존 앱으로 복원한다. 복원 자체도 실패하면 이전 앱과 복구 파일을 삭제하지 않고 그 위치를 출력한다. 설치 성공 뒤 이전 앱 임시 사본을 정리하며, 정리 권한이 없으면 해당 폴더를 보존하고 알린다.

문서·개인 저장소·계정 설정 등 앱 밖의 사용자 데이터는 설치 대상으로 읽거나 옮기지 않는다. 갑작스러운 전원 차단/SIGKILL까지 하나의 원자적 파일 시스템 작업으로 보장하는 설치기는 아니다. 중단된 교체의 보존 폴더는 설치 폴더의 `.workanything-install-*`, 동시 실행 잠금은 `.workanything-install.lock`이다. 진행 중인 설치가 있는지 확인하기 전 잠금이나 보존 폴더를 임의 삭제하지 않는다.

## 설치 폴더 변경

개인 응용 프로그램 폴더나 격리 검사 폴더를 지정할 수 있다. 폴더는 절대 경로로 지정하며 그 아래에 `WorkAnything.app`을 설치한다.

```sh
WA_DESKTOP_INSTALL_DIR="$HOME/Applications" task desktop:install
```

쓰기 권한이 없는 `/Applications` 대신 위 경로를 사용할 수 있다. 설치된 다른 앱이나 앱을 가리키는 심볼릭 링크를 자동으로 덮어쓰지 않는다.

## 검사

```sh
task test:desktop-install
```

격리 파일 시스템과 native 명령 대역으로 신규 설치/교체, stale 파일 제거, 복사·서명·승격·복원 실패, 실행 중 앱/별칭/다른 앱/심볼릭 링크 거부, 설치 대상 변경·취소, 빌드 순서·정확한 manifest 선택·잠금을 검사한다. 이 검사는 `task desktop:test`에도 포함된다. 실제 빌드·서명된 앱 설치의 실행 범위는 검증 후 별도로 기록한다.

### 2026-11-14 실제 확인

macOS ARM64에서 `WA_DESKTOP_INSTALL_DIR="$PWD/.analysis/desktop-install-smoke/Applications" task desktop:install`을 실행해 Chromium 준비 → Rust 1.88 release 서버/CLI → production 웹 → 앱 패키징/ad-hoc 서명 → 격리 폴더 설치를 통과했다. 실행 로그는 `.analysis/desktop-install-smoke.log`, 사용한 정확한 manifest는 `.analysis/desktop-install/1794597416339-def37f2d/desktop-build.json`이다.

같은 서명된 앱으로 실제 교체도 실행해 기존 앱의 추가 파일이 남지 않는 것과 복사 후 코드 서명, 포함된 CLI·서버의 `--help` 실행을 확인했다(`.analysis/desktop-install-smoke/replacement.json`). fixture 테스트 9개도 통과했다. 실제 `/Applications` 앱과 사용자 프로필은 이 검사에서 변경하거나 실행하지 않았다.

### 2026-11-15 실제 응용 프로그램 갱신

사용자의 설치 요청으로 실행 중이던 앱을 정상 종료한 뒤 `task desktop:install`을 실행하여 `/Applications/WorkAnything.app`을 교체했다. 이미지 원본 비율·가상 자르기 변경을 포함한 현재 production 웹과 release 서버/CLI를 패키징했다. 이번 실행의 정확한 manifest는 `.analysis/desktop-install/1794747567308-f906c716/desktop-build.json`, 설치 결과는 같은 폴더의 `install.json`이다. 전체 로그는 `.analysis/image-desktop-install-20261115.log`에 보존했다.

설치 시 코드 서명 검사를 통과했고, 설치된 웹 724개 파일과 내장 서버/CLI의 SHA-256이 해당 manifest와 일치함을 독립 확인했다(`installed-files-check.json`). 앱을 다시 실행하여 실제 프로젝트 목록 화면이 열린 것을 확인했다. 사용자 문서 내용은 편집하지 않았다. 이 실행은 패키지 설치·기동 확인이며 이미지 기능의 실제 Electron 조작·Windows/Linux 인수를 대신하지 않는다.

같은 날 이미지 직접 드래그 자르기를 추가한 뒤 다시 `task desktop:install`을 실행했다. 후속 manifest는 `.analysis/desktop-install/1794748864583-fb54fb79/desktop-build.json`, 로그는 `.analysis/image-crop-drag-install-20261115.log`다. 코드 서명과 웹 726개 파일·내장 서버/CLI의 manifest 일치를 확인하고 앱을 다시 실행했다. [설치 파일을 사용한 Chromium 두 경로](../screenshots/image-crop-drag-2026-11-15/README.md)와 실제 Electron 기동 확인을 구분한다.

캔버스 이미지 위 직접 조작으로 바꾼 최신 설치의 manifest는 `.analysis/desktop-install/1794752246188-95e24c21/desktop-build.json`, 로그는 `.analysis/image-inline-crop-install-20261115.log`다. 설치 웹 726개 파일·서버/CLI 해시와 주요 웹 sourcemap 원문의 현재 소스 일치를 확인했다. [설치된 웹·서버의 격리 Chromium 두 경로](../screenshots/image-inline-crop-2026-11-15/README.md)가 통과했으며 실행 중인 사용자 앱은 최종 확인 후 그대로 유지했다.
