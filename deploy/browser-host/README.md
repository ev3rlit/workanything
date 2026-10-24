# 선택적 BrowserHost

**2026-10-24 명령 정리:** 사용자 요청으로 `verify` 계열 및 전용 검증 준비·수집 태스크를 제거했다. 아래의 해당 명령과 실행 결과는 과거 기록으로 보존하며, 현재 실행 가능한 명령은 루트 Taskfile의 `task --list`를 기준으로 한다. 일반 빌드·테스트·운영 명령은 유지한다.

일반 협업 서버와 데스크톱의 기본 설정에는 실행 브라우저가 없다. 이 호스트는 사용자가 명시한 사이트를 실제 Chromium 세션으로 실행하고, 인증된 Rust proxy에 JPEG와 제한된 입력 RPC만 제공한다. 브라우저에는 앱 token·host token·환경·개인 브라우저 profile을 주입하지 않는다. 다른 사용자가 동일 URL을 따로 여는 방식과 달리 **동일한 페이지와 로그인 상태**를 공유하므로, 화면을 팀에 공개하기 전에 로그인한 내용의 공개 범위를 확인한다.

로컬 실행은 `task deps:web` 후 `task browser:install`, 32byte 이상의 무작위 `WA_BROWSER_HOST_TOKEN`을 환경으로 제공한 `task browser:host`다. 협업 서버에는 같은 token, `WA_BROWSER_HOST_URL=http://127.0.0.1:4788`, 명시한 `--workspace-root`가 필요하다. 신규 서버의 `bootstrap-admin` 계정과 프로젝트 관리자만 세션을 시작한다. 앱의 실행 브라우저 오브젝트 속성에서 개인 세션을 시작하고 선택적으로 팀 공유와 단일 입력 담당자를 지정한다. 호스트를 다른 장치에 두면 그 장치에서만 접근 가능한 프리뷰도 Rust 서버의 인증 경로로 관찰할 수 있다. 원격 host 링크는 private network/TLS로 보호하고 인터넷에 RPC 포트를 공개하지 않는다.

컨테이너 예제는 `WA_BROWSER_WORKSPACE`(작업 공간 절대 경로), `WA_BROWSER_SECCOMP_PROFILE`(이 폴더 `seccomp.workanything.json`의 절대 경로), private `WA_BROWSER_HOST_TOKEN`을 환경에 설정한 뒤 아래처럼 명시적으로 선택한다. token은 문서나 CLI 인자에 넣지 않는다. 작업 공간 mount는 읽기 전용이며 기본 협업 데이터 volume과 분리한다.

```sh
docker compose -f deploy/compose.yml -f deploy/browser-host/compose.yml build browser-host
docker compose -f deploy/compose.yml -f deploy/browser-host/compose.yml up -d
```

개발 검증용 이미지는 `task browser:config` → `task browser:image:build`로 준비한다. 이 task는 현재 host 소스와 lock의 SHA를 image label에 기록한다. `task verify:browser-remote`는 별도 Linux container 안의 DNS 전용 preview를 macOS/호스트 client가 직접 열 수 없음을 확인한 뒤, 실제 Rust proxy·CLI를 통해 페이지 조작과 JPEG/PNG를 검증한다. Docker VM/네트워크 namespace의 분리이며 물리 두 장치·WAN 통과와 구분한다. 이미지 빌드는 최초 browser/OS 패키지 다운로드를 사용하고, 실제 시험은 임시 자체 provider만 호출한다.

Playwright 1.64.1( Apache-2.0, Node >=20 )은 lock으로 고정했다. 공식 이미지가 시험 목적으로 제공된다는 [공식 경고와 sandbox 안내](https://playwright.dev/docs/docker)를 확인하고, Node 기반 별도 이미지를 만들어 non-root 사용자·Chromium sandbox·seccomp·분리된 /dev/shm을 사용한다. `--no-sandbox`, privileged, SYS_ADMIN, seccomp=unconfined으로 자동 우회하지 않는다. 운영 커널에서 사용자 namespace/sandbox를 지원하지 않으면 `BROWSER_START`로 실패하며 관리자가 별도 실행 host 환경을 준비해야 한다. 컨테이너 예제 파일의 존재는 Linux 실행 검증 완료를 뜻하지 않는다.

배포 profile `seccomp.workanything.json`은 원본의 27개 규칙을 유지하고 `chroot` syscall 허용 규칙 1개만 추가한다. `cap_drop: ALL`인 외부 프로세스에 capability를 부여하지 않으며, Chromium이 만든 user namespace 안에서 스스로 `/proc/self/fdinfo`에 chroot할 때만 커널 capability 검사를 통과한다. Docker의 capability 조건부 seccomp 생성은 외부 CAP_SYS_CHROOT를 제거하면 이 syscall도 제거하므로 원본 profile에서는 실제 zygote SIGTRAP가 발생했다. [Chromium 원본 sandbox](https://chromium.googlesource.com/chromium/src/sandbox/+/refs/heads/main/linux/services/credentials.cc)와 [Docker의 capability/seccomp 관계](https://docs.docker.com/engine/containers/run/)를 확인하고, 실제 같은 sandbox=true 조건에서 이 한 규칙 추가로 두 launch variant가 통과한 근거를 보존한다. no-sandbox·capability 추가·unconfined 전환으로 통과시킨 것이 아니다.

공식 seccomp profile 원문 `seccomp_profile.json`은 Playwright commit `cfe490d941f992655948eee8fd4fd94e1c4234bf` (`v1.64.1`, `utils/docker/seccomp_profile.json`) 원문이며 출처는 [upstream-tag.json](upstream-tag.json), 라이선스·NOTICE는 [notices](notices/)에 보존했다. 브라우저 배포물 자체의 고지는 `/ms-playwright` 원본에 남긴다. 프로필 재사용 범위를 다른 Pen/레퍼런스 코드의 복사로 확장하지 않는다.

현재 제한은 실행 host당 4세션·세션당 3탭·무활동 5분 종료·최대 2fps JPEG·메모리 profile이다. 파일 업로드·다운로드·웹 대화상자·브라우저 권한 요청은 차단한다. live 입력은 문서 undo 대상이 아니며 명시적으로 고정한 PNG·요소 정보·검토 의견만 공통 문서/첨부/undo 계약으로 공유된다. 사이트의 동작이나 CSS inspector 전체를 복제하지 않으며, 임의의 OS 창·기존 개인 Chrome·자동 로그인 쿠키를 캡처하지 않는다.

소스 확인은 **실제로 로드된 페이지**의 `<script id="workanything-preview" type="application/json">` 표식에 고정한 `{schemaVersion:1,revision,fingerprint,builtAt?}`와 연결한 논리 workspace의 Git HEAD+tracked/untracked 파일 내용 지문을 비교한다. 빌드 과정에서 원본 HTML의 placeholder를 이 JSON으로 치환하고 빌드 산출물에 포함한다. 최신 서버 endpoint가 바뀌어도 이미 열린 구버전 DOM은 그대로일 수 있으므로, `/.well-known` 최신 metadata만으로는 최신 판정을 하지 않는다. HMR을 사용할 때도 실제 반영한 모듈 버전에 맞춰 표식을 갱신해야 한다. `wa runtime browser source --canvas ID --workspace main`이 현재 계약을 출력한다. 제공자의 빌드 절차가 해당 결과를 실제 산출물과 함께 기록해야 하며, 보고가 없거나 범위·크기 제한을 넘으면 확인 불가, 현재 지문이 다르면 이전 소스의 실행물로 표시한다. 제공자의 자기 보고를 독립된 빌드 증명으로 표현하지 않는다. 무시된 파일·submodule·2MiB 초과 파일·전체 20MiB/5000파일을 넘는 소스는 이 확인 범위에 포함하지 않는다.

`task test:browser-host`는 실제 sandbox Chromium에서 쿠키/공유/제어/크기/캡처를 검증한다. `task verify:browser-ui`는 현재 빌드 artifact를 동결하고 임시 서버·프로젝트·두 GUI·CLI까지 실행한 뒤 fixture를 제거한다. 기존 4780/var나 사용자 profile을 사용하지 않는다.
