# 패키징 없는 데스크톱 개발 실행

의존성을 준비한 소스 디렉터리에서 다음 한 명령으로 실행한다.

```sh
task desktop:dev
```

[템플릿 11종](../features/canvas-ade/templates.md)를 바로 열려면 `task ade:templates`를 쓴다. 첫 실행에만 [원본](../../examples/canvas-templates/Templates.wa)을 `.analysis/canvas-templates/demo-three/Studio.wa`로 복사한다. 같은 디렉터리의 `profile/`에서 실행하며 다음 실행은 기존 복사본을 연다. 이전 `demo/`의 파일과 프로필은 유지한다. 이 명령은 Metal 모듈 빌드를 생략하며 레벨 조명에 Three.js와 WebGL 2를 사용한다. 별도 프로젝트에서는 **템플릿…**에서 하나씩 추가할 수 있다.

macOS의 `task desktop:dev`와 `task ade:solstice`는 Xcode Command Line Tools의 `xcrun clang++`와 Node 설치의 C 헤더로 [천문항](../features/canvas-ade/solstice.md) 모듈을 빌드한다. C++·Metal 소스를 바꾼 뒤에는 실행 명령을 다시 시작한다. 렌더러는 해당 오브젝트가 보일 때 로드된다.

예제 프로젝트로 시작하려면 `task ade:solstice`를 실행하고 **천문항**, **황혼과 렌더링 지표**, **네 시점** 중 하나를 선택한다. 첫 실행 시 `examples/solstice/Solstice.wa`를 `.analysis/solstice/demo/천문항.wa`로 복사하고 이후에는 작업 복사본을 그대로 연다. 이 명령의 프로필은 같은 폴더의 `profile/`이다.

Rust 서버·CLI만 `cargo build --locked -p wa-server -p wa-cli`로 debug 증분 빌드하고 Vite·현재 Electron 소스를 실행한다. 웹 production 빌드나 Electron 패키징은 하지 않는다. 새 npm 의존성을 추가하지 않고 설치된 Electron·Vite를 재사용한다.

- React·CSS 변경은 실행 중인 Electron 창에 즉시 반영한다.
- Electron main/preload 등 `apps/desktop/` 직접 소스가 바뀌면 기존 앱의 정상 저장·종료가 끝난 뒤 같은 프로필로 자동 재시작한다. 연속 저장은 합치고 같은 내용의 저장은 무시한다. 저장 확인 대화상자는 강제로 닫지 않는다. Rust·개발 실행기 변경은 명령을 다시 실행한다.
- 앱을 닫거나 터미널에서 Ctrl+C를 누르면 Vite와 앱이 소유한 Rust 서버를 종료한다. 저장 확인이 필요한 경우 기존 앱의 확인 절차가 끝날 때까지 기다리며 시간 제한으로 강제 종료하지 않는다.
- 기본 Vite 포트는 `127.0.0.1:5173`이다. 사용 중이면 실행기가 Node TCP 바인딩으로 다음 빈 포트를 찾아 Vite·Electron·HMR을 같은 포트에 연결한다. 기존 서버를 종료하거나 재사용하지 않는다. `WA_DEV_PORT`를 명시하면 해당 포트를 고정하며 충돌 시 실패한다. 포트 탐색 직후 다른 프로세스가 같은 포트를 선점하면 Vite의 실제 바인딩 오류를 반환한다.

개발 앱은 `WorkAnything Dev`이며 문서·설정·실행 작업 폴더를 `.analysis/desktop-dev/profile/`에 지속 보관한다. 기존 패키지의 개인 문서를 자동 복사하거나 업로드하지 않는다. 개발 프로필은 Git에서 제외되며 개발 문서를 유지하려면 이 디렉터리도 보존한다. Rust 저장 owner와 장치 실행의 기존 인증·권한 계약을 그대로 사용한다.

포트나 프로필을 바꾸려면 다음처럼 실행한다. 프로필을 바꾸면 별도 문서 공간으로 열린다.

```sh
WA_DEV_PORT=5174 WA_DESKTOP_DEV_PROFILE=/absolute/path/desktop-dev-profile task desktop:dev
```

`task desktop:run`은 계속 가장 최근 패키지를 실행한다. 배포용 패키징과 기존 Rust 앱 실행 명령은 유지한다.

## 구현 경계

[실행기](../../scripts/dev/desktop-dev.mjs)는 Vite의 [JavaScript API](https://vite.dev/guide/api-javascript)를 사용한다. Electron의 [session별 protocol handler](https://www.electronjs.org/docs/latest/api/protocol)는 저장 origin과 API/기기 실행 경로를 유지하면서 화면 모듈만 loopback Vite에서 읽는다. 이 요청에는 인증·쿠키·기기 키를 전달하지 않는다. HMR WebSocket은 해당 Vite 포트를 사용한다.

개발 경로는 패키징되지 않은 앱에서 명시적으로 켠 경우에만 활성화한다. 패키지에서는 개발 환경 변수를 무시한다. Node integration 비활성화, context isolation, renderer sandbox와 기존 main-process 개인 저장 bridge를 유지한다. `apps/desktop/development.cjs`를 패키지 소스 목록에도 포함해 기존 패키징 경로의 모듈 누락을 방지한다.

## 2026-10-24 새 검증

아래 기록은 기본 포트 충돌도 실패시키던 당시 실행기의 검증이다. 같은 날 후속 변경에서 기본 포트 자동 선택을 추가했으며, 해당 변경의 실제 앱 실행 검증은 사용자가 진행한다.

- `task desktop:test`: 개발 경로 선택·패키지 격리·기존 권한/저장/종료 계약과 Vite에 자격정보를 전달하지 않는 경계를 포함한 32개 테스트 통과.
- 실제 `task desktop:dev`: 별도 포트·프로필에서 현재 debug Rust와 Electron을 실행했다. 사용 중인 포트의 기존 Vite는 유지하고 Electron 프로필을 만들지 않는 실패 경로, 실제 터미널 프로세스 그룹의 SIGINT 뒤 Vite 포트·자기 Rust owner PID 종료를 확인했다. [원본 결과·로그](../../.analysis/desktop-dev/lifecycle-result.json)를 보존한다.
- 실제 Electron 창: 무로그인 포스트잇 작성·개인 저장, CSS 소스 수정 두 번의 HMR 반영, renderer와 저장 origin 유지, 새로고침·Electron 종료 후 같은 프로필로 재실행해 본문 복구를 확인했다. 임시 CSS 표시를 제거하고 원래 소스를 보존했다. [원본 결과](../../.analysis/desktop-dev/smoke-1792824289934/result.json), [프로세스 재실행 결과](../../.analysis/desktop-dev/smoke-1792824289934/reopen.json), [새 화면](../screenshots/desktop-dev-2026-10-24/README.md)을 함께 확인한다.

검증 환경은 macOS ARM64, 설치된 Electron 44.9.2·Vite 6.4.4다. Windows/Linux 네이티브 실행·공동 편집 전체·외부 서비스 설치·배포 패키지 생성 검증을 포함하지 않는다. 최초 종료 검사의 Task 단독 SIGINT는 실제 터미널 Ctrl+C처럼 Node에 전달되지 않아 대기했다. 최종 검사는 터미널 프로세스 그룹에 신호를 보내 통과했으며, 최초 실패 로그와 진단 원본은 별도 실행 디렉터리에 보존한다. 새 `verify` 태스크나 검증 자동화 태스크는 만들지 않았다.
