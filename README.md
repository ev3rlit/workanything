# WorkAnything

## 설치

Windows x64 데스크톱은 새 태그부터 portable ZIP으로 배포합니다. ZIP 전체를 풀고 `WorkAnything.exe`를 실행합니다. Authenticode 서명·전체 GUI 검증은 포함하지 않습니다.

데스크톱 앱은 macOS ARM64 **DMG**, CLI는 macOS ARM64·Intel / Linux x64 / Windows x64용 독립 파일로 배포한다. 앱에는 로컬 서버·CLI가 포함되어 별도 설치 없이 개인 작업을 할 수 있다. 기존 rc.2는 tar.gz이며 새 형식은 다음 릴리즈부터 적용한다.

소스 저장소는 비공개로 유지하며 설치 파일은 [공개 배포 저장소](https://github.com/ev3rlit/workanything-releases/releases)에 게시한다. 아래 latest 명령은 첫 정식 릴리즈 게시 후 사용할 수 있다. GitHub 로그인은 필요하지 않다.

macOS / Linux:

```sh
curl -fsSL https://github.com/ev3rlit/workanything-releases/releases/latest/download/install.sh | sh
```

Windows PowerShell:

```powershell
irm https://github.com/ev3rlit/workanything-releases/releases/latest/download/install.ps1 | iex
```

설치 위치·지원 아키텍처·시험판 버전 지정은 [CLI 설치 안내](docs/development/install-cli.md)를 따른다.

## 외부 에이전트용 스킬 설치

```sh
npx skills add https://github.com/ev3rlit/workanything --skill workanything -g
```

데스크톱 연결·캔버스 편집·UI 시안 선택 피드백·관리형 IDE 절차를 에이전트에 설치한다. 현재 비공개 저장소이므로 기존 Git 접근 권한이 있는 환경에서 설치한다. 별도 스킬 팩 등록은 필요하지 않으며, [설치 범위·팩과의 차이](docs/development/install-skills.md)를 따른다.

**2026-10-27 UI 시안:** [별도 UI 시안 오브젝트](docs/features/ui-design-surface/README.md)를 구현했다. Tailwind CSS 반응형 정본의 전체 페이지·화면/상태·개인 기기 보기를 제공하고, 내부 요소를 선택한 뒤 외부 AI와 실제 CLI로 현재 시안을 수정한다. 브라우저 개인 작업은 일회용 CLI 연결 파일, Electron 개인 작업은 기존 owner, 팀 문서는 계정 권한을 사용한다. [design-ui 스킬](skills/design-ui/SKILL.md), 혼합 발표·모의 테스트와 기존 HTML·IDE를 함께 유지한다. [실행 근거와 제한](docs/features/ui-design-surface/implementation.md)·[UDS 완료 상태](docs/features/ui-design-surface/TODO.md)를 기록했다. 실제 macOS IME까지 확인했으며 미실행 플랫폼·기존 포맷 실패와 다른 피처 인수는 별도로 유지한다.

**캔버스 IDE 구현 진행:** 개인 도킹·관리형 파일·같은 파일의 코드/CSV/JSON 보기와 정적 HTML/CSS/JS 실행을 제공한다. Three.js 게임·독립 HUD와 일반 웹 예제는 동일 코어를 사용한다. [새 검증 기록](docs/features/canvas-ide/validation.md)은 실제 두 사용자·CLI·복원·Electron 범위를 구분하며, 완전한 네트워크 차단·전문 IDE 도구·별도 설치는 [후속 TODO](docs/features/canvas-ide/TODO.md)에 남긴다. 실행 호스트는 `task ide:host`로 명시적으로 연결한다.

**Progressive UI:** ‘UI 화면’에서 shadcn·json-render 기반 Spec 편집·실제 수신 패치의 점진 조립·요소 연결·Play·개인 저장을 사용할 수 있다. [구현·검증 기록](docs/features/progressive-ui/implementation.md)은 고정 fixture·실제 모델·실제 Electron·협업·별도 Linux 자체 설치의 근거와 미완료 범위를 구분한다. 후속 테스트는 사용자가 직접 수행하며 실제 사용자 평가(V14)를 완료로 표시하지 않는다.

UI 시안은 앱 테마와 독립된 [사용자 스타일·이미지·반응형 배치](docs/features/progressive-ui/presentation.md)를 문서에 저장한다. Play에서 원본 크기와 여러 너비·창 너비를 비교할 수 있으며, 하루장 예제로 실제 배치와 이미지 표시를 검사한다.

프로젝트에서 **템플릿…**을 누르면 직군별 캔버스 6종과 추가 예제 5종을 만들 수 있다. [Templates.wa](examples/canvas-templates/Templates.wa)에는 11종이 모두 들어 있다. [에이전트가 사본의 데이터와 원문을 수정](docs/features/canvas-ade/templates.md#에이전트로-11종-수정하기)하면 앱을 다시 빌드하지 않고 결과를 확인할 수 있다. [Three.js 천문항 II의 낮과 밤](docs/screenshots/harbor-2026-12-17/README.md)도 비교할 수 있다. 개발 환경에서는 `task ade:templates`로 [작업 복사본](examples/canvas-templates/README.md)을 연다.

[Git 제외 목록](docs/development/source-control.md)과 [검사·빌드·게시를 분리한 데스크톱 릴리즈](docs/development/releases.md)를 제공한다. `v*` 태그 push 시 Taskfile을 통해 Electron 앱을 빌드하고 완성된 산출물을 GitHub Release로 게시한다. 이번 `v0.1.0-rc.2`은 macOS ARM64만 배포한다.

**2026-10-23 개발 방향:** React/TypeScript 웹 앱과 Electron 데스크톱 앱을 주 클라이언트로 계속 발전시킨다. [로그인 없는 개인 작업과 설정 로그인](docs/design/react-personal-workspace.md)을 구현하고, [전체 오브젝트 UX 명세](docs/design/object-ux-review.md)의 요청 범위를 격리 캔버스에서 평가·개선·재검증했다. 구현 선택과 새 실행 근거는 [개인 작업 기록](docs/design/react-personal-implementation.md), 오브젝트별 확인 범위와 후속 플랫폼은 [UX 실행 기록](docs/design/object-ux-2026-10-23.md)에서 확인한다. 제품 전체의 과거 TODO나 V2 전체 완료를 뜻하지 않는다.

기존 egui/eframe Rust 구현·데이터·설정·실행 명령과 [Rust 전환 기록](docs/design/rust-transition.md)·[기능 대응표](docs/design/rust-feature-matrix.md)는 보존한다. 보존하는 앱은 `task rust:run -- --server URL --profile /absolute/private/profile`로 실행한다. [TODO_V2.MD](TODO_V2.MD)의 egui 전체 전환 계획은 현재 주 클라이언트 방향에서 해제하되, 참여자별 기기 실행과 실제 MySQL/PostgreSQL·SQLite 요구는 React 경로에도 유지한다. 공통 Rust 코어·서버·CLI·실행·DB를 재사용하고 변경 경로는 새로 검증한다.

**다양한 오브젝트를 하나의 캔버스에 배치하고, 팀원과 에이전트가 문서를 공유하며 실시간으로 함께 편집하는 협업 작업 공간.**

WorkAnything의 핵심 포지션은 **FigJam에 가까운 협업 캔버스**다. UI 시안, 다이어그램, 기획서, 코드, Git 히스토리, 터미널, 데이터와 미디어를 같은 문서에 놓고 팀이 함께 설명·편집·검토한다. UI 디자인 편집과 컴포넌트 배치는 이 협업을 돕는 오브젝트 기능으로 제공한다. Figma 수준의 디자인 편집기 전체를 만드는 것이 제품의 중심 목표는 아니다.

기획자, 디자이너, 개발자는 필요한 자료와 실행물을 오브젝트와 프레임으로 모으고, 배치·본문·연결·의견을 함께 수정한다. 회의와 아이디어 정리부터 기능 기획, 구현 검토까지 하나의 캔버스에서 맥락과 결과를 연결한다.

**개인 작업 시작:** 앱을 열면 가입·로그인 없이 개인 캔버스에서 작업하고 문서·첨부를 기기에 저장한다. 협업이 필요하면 `설정 · 계정 및 협업`에서 서버를 선택해 로그인한다. 로그인 자체는 개인 문서를 업로드하지 않으며 팀 문서 열기와 선택한 개인 문서의 팀 사본 만들기는 별도 동작이다. 브라우저는 해당 origin의 IndexedDB, Electron은 앱 private Rust 저장 owner를 사용한다. 개인 사용의 선택권과 실시간 협업·셀프호스팅의 필수 지원을 함께 유지한다.

**로컬 프로젝트 파일:** Electron에서 프로젝트 목록 → 캔버스 목록으로 작업한다. 새 프로젝트 파일 또는 기존 폴더의 workanything.wa를 사용하며 여러 캔버스와 내부 첨부를 한 .wa 파일에 저장한다. 기존 개인 저장·연결 원본은 보존한다. [구현·파일 이동/복구·CLI와 검증 범위](docs/features/local-project-files/implementation.md)를 따르며 배포 앱 업데이트·모든 플랫폼 인수는 별개다.

**실시간 공동 편집·셀프호스팅·사용자 모델 재사용·플러그인/확장은 필수 제품 요구사항이다.** 여러 사람이 오브젝트와 본문을 동시에 수정하고, 운영자 소유 서버에서 협업을 운영하며, 자신이 이미 사용하는 모델과 에이전트를 연결할 수 있어야 한다. 새로운 오브젝트와 연동도 확장으로 추가한다. 공동 편집·셀프호스팅과 함께 기존 모델을 이용한 자동화 경로를 첫 제품부터 검증한다.

**사용자가 이미 쓰는 모델을 활용하기 위해 WorkAnything 전용 AI 구독, 크레딧 구매, 토큰 중개 요금을 추가로 요구하지 않는다.** CLI·Agent Skills·플러그인을 핵심 연결 수단으로 제공하며, 사용자의 기존 모델·계정·에이전트 환경을 우선 활용한다.

**현재 구현 범위(2026-10-21):** MCP는 구현·완료 조건에서 제외한다. CLI·Agent Skills·플러그인, 실시간 공동 편집과 완전한 셀프호스팅은 유지한다. 최종 목표는 [TODO](TODO.md)의 P0·P1·P2와 기술 검증 전체이며, MVP는 중간 검증 단계다. 과거 분석과 레퍼런스의 MCP 관찰은 원본 근거로 보존한다.

후속 사용자 결정에 따라 Windows 실기 검증은 나중에 진행하고, UI 라이브러리는 원본이 명확한 shadcn/ui부터 제공한다. Solaris·Halo UI·Nitro의 원본 확인과 패키지화는 후속 TODO로 유지하며 임의의 동명 프로젝트로 대체하지 않는다.

> 현재 제품 workspace를 구현 중이다. Rust 코어·서버·CLI와 React 웹 앱을 함께 개발하며, 실제 지원과 검증 결과는 [TODO](TODO.md)의 근거로 판단한다. 자체 Linux container의 폐쇄망 설치·TLS·복원은 [실행 근거](docs/design/evidence/2026-10-21-selfhost.json)를 보관했다. 구현 전 설계의 예시 명령과 실제 CLI, 검증된 snapshot과 이후 변경, 네이티브 데스크톱 셸의 범위를 구분한다.

실제 실행·검사 명령은 루트 Taskfile로 제공한다. **2026-10-24 사용자 요청으로 `verify` 계열 태스크와 관련 실행 자동화를 제거했다. 프로젝트용 Python 스크립트의 신규 생성도 금지한다.** 과거 설계·실행 기록에 있는 해당 명령은 현행 명령이 아니며, 현재 목록은 `task --list`로 확인한다. 사용처 없는 검증 스크립트·보조 도구는 정리하고, 기존 검증 결과·외부 원본·현재 사용하는 도구는 보존한다. 자세한 작성 규칙은 [AGENTS.md](AGENTS.md)를 따른다. CLI의 실제 명령은 `task cli -- --help`로 확인한다.

## 어떤 작업을 하는가

다음 오브젝트를 캔버스에 함께 배치하고 문서로 공유할 수 있어야 한다. 아래는 필수 지원 목표이며, 모두 구현됐거나 같은 단계에 완성한다는 뜻은 아니다.

| 오브젝트 | 함께 확인하고 조작할 내용 |
| --- | --- |
| UI 시안 | 이미지, 디자인 참조, 화면별 의견과 변경 요청 |
| UI 컴포넌트 배치 | 컴포넌트·인스턴스 조합, 화면 구성과 상태 비교 |
| 다이어그램 | 흐름도, 시퀀스, 관계도와 노드·연결선 |
| Mermaid | 원문 공동 편집과 렌더링 결과, 오류 표시 |
| 기획서 | 목적, 동작 규칙, 예외 상황, 결정 사항 |
| 코드 블록 | 코드와 설명, 저장소 파일·행·리비전 참조 |
| Git 히스토리 | 커밋·브랜치·변경 이력, diff와 관련 문서 연결 |
| 터미널 | Bash, Command Prompt(cmd.exe), PowerShell 등 실행 호스트의 셸 입출력 |
| 데이터베이스 테이블 뷰어 | 테이블·컬럼·행 탐색, 정렬·필터와 공유할 결과 snapshot |
| 커스텀 오브젝트 | 사용자·팀이 플러그인/확장으로 추가한 표시·편집·연동 기능 |
| 링크 기반 이미지 | 이미지 URL을 참조하는 표시, 크기·배치·설명과 의견 |
| 링크 기반 동영상 | 영상 URL을 참조하는 재생, 구간·타임코드 의견 |
| 이모지 | 캔버스에 배치하는 이모지와 시각적 반응·표식 |
| 포스트잇 | 빠른 메모, 아이디어·질문·할 일의 색상별 배치와 묶음 |
| 실행 미리보기 | 실제 작업 중인 화면, 연결된 소스 리비전, 실행 상태 |
| OpenAPI / Swagger | API 명세, 요청·응답 구조, 선택적인 요청 실행 |
| 작업 디렉터리 | 저장소, 브랜치, Git worktree, 관련 실행 세션 |

팀원은 같은 캔버스 문서를 공유하고 오브젝트를 이동·연결·편집하며 커서와 선택 상태를 확인한다. 의견은 해당 오브젝트나 프레임에 붙인다. 개발 작업에서는 소스가 바뀌면 미리보기가 어느 리비전의 결과인지 확인하고 변경 이유와 결정을 함께 남긴다.

프레임은 오브젝트나 뷰를 담는 앱 내부의 콘텐츠 단위다. 터미널은 실행 호스트의 셸에 연결하는 내부 오브젝트로 제공하며, 임의의 다른 OS 앱 창을 그대로 가져오는 기능과 구분한다. 터미널 프로세스·입력 제어권, DB 연결·인증정보, 브라우저 로그인, 로컬 경로와 포트는 공유 문서와 분리한다. 같은 문서를 함께 편집하는 것과 실행 세션을 함께 조작하는 것은 별도 계약이다. 링크 미디어는 원본의 접근 가능 여부를 표시하며, 외부 URL이 동작하지 않아도 캔버스 문서와 참조는 보존해야 한다.

## 사용자가 가진 모델과 에이전트 활용 — 필수

사용자가 이미 이용 중인 에이전트나 개발 도구가 WorkAnything의 문서와 오브젝트를 읽고 수정하는 경로를 우선한다. 사용자는 해당 도구가 제공하는 연결 방식 안에서 기존 모델·구독·계정을 사용한다. WorkAnything에 별도 모델 구독을 만들거나 새로운 API 결제를 설정하는 것이 기본 사용의 전제여서는 안 된다.

| 연결 수단 | 제품에서 맡을 역할 |
| --- | --- |
| **CLI** | 사용자의 기존 에이전트·터미널·자동화가 GUI 없이 문서를 조회·변경·내보내기 |
| **Agent Skills** | 기획·디자인·구현 검토 작업에 필요한 문맥과 도구 사용 절차를 재사용 |
| **플러그인** | 새로운 에이전트·모델 연결, 도구 연동과 커스텀 오브젝트를 확장 |

직접 API 키를 사용하는 연결과 로컬·자가호스팅 모델 endpoint도 선택할 수 있도록 설계한다. 외부 모델 제공자의 기존 이용료·사용량 제한·API 요금과 자체 호스팅 비용은 별개다. 기존 구독이 별도 API 사용료까지 포함한다고 가정하지 않으며, 실패·한도 초과 시 추가 비용이 드는 API나 모델로 자동 전환하지 않는다.

팀원마다 다른 모델과 에이전트를 선택할 수 있어야 한다. 개인 계정·자격증명은 공유 문서와 분리하고, 함께 보는 것은 허용된 문맥·결과·변경 기록이다. 에이전트의 변경도 사람과 같은 권한·실시간 동기화·undo·복구 규칙을 따른다.

**이 연결 기능을 제공하는 것은 필수이고, 사용자가 AI를 연결하거나 호출하는 것은 선택이다.** 모델을 연결하지 않은 사용자도 캔버스를 편집하고 팀과 협업할 수 있어야 한다. 구체적인 도구별 호환성은 구현 시 확인하며 현재 모든 모델·구독의 연결을 보장한다는 뜻은 아니다.

## 플러그인과 오브젝트 확장 — 필수

기본 오브젝트 목록을 넘어 사용자와 팀이 필요한 커스텀 오브젝트를 추가할 수 있어야 한다. **플러그인/확장은 핵심 제품 요구사항**이며, 반복 수요가 생긴 뒤 지원 여부를 판단하는 선택 기능으로 두지 않는다.

- 새 오브젝트의 데이터 형식, 표시·편집 UI, 명령과 필요한 연동을 등록할 수 있어야 한다.
- 확장 오브젝트도 데스크톱·CLI·agent가 같은 문서·변경·권한 계약으로 조회하고 수정해야 한다. 영속 변경은 공통 검증·실시간 동기화·사용자별 undo·저장과 복구 경로를 따른다.
- 확장 식별자와 버전, 콘텐츠 형식과 migration 규칙을 두고, 확장이 없는 참여자도 원본 데이터를 보존하며 설치 필요 상태나 대체 표시를 볼 수 있어야 한다.
- 파일·프로세스·터미널·DB·네트워크 접근은 확장의 명시적 권한과 실행 호스트를 통해 처리한다. 연결 비밀정보를 공유 문서에 자동 저장하지 않는다.
- 자체 운영 환경에서 확장을 설치·배포하고 문서·자산·확장 설정을 백업·복구할 수 있어야 한다. 특정 벤더의 유료 확장 서버가 필수여서는 안 된다.

구체 SDK, 런타임, 패키징 방식은 기술 검증 후 결정한다. 기본 공동 편집과 함께 작은 커스텀 오브젝트로 확장 경로를 증명하고, 오브젝트별 표시·편집·실행 지원을 단계적으로 넓힌다.

## 제품 구성

- **Rust 공유 코어:** 문서 모델, 명령 검증, 저장과 복구, 협업 변경 처리.
- **데스크톱 앱:** 캔버스 탐색, 프레임 편집, 로컬 작업 디렉터리와 실행물 연결.
- **CLI:** 화면 없이 문서를 다루고 사용자의 기존 에이전트가 연결하는 핵심 자동화 인터페이스.
- **셀프호스팅 협업 서버:** 사용자·권한·실시간 변경·영속 저장·자산을 운영자 환경에서 관리.
- **개인 저장:** 웹은 계정 캐시와 분리한 IndexedDB, Electron은 `wa-server`의 앱 private owner와 공통 명령을 사용. 기기 실행 권한과 협업 로그인은 별도로 유지.
- **필수 오브젝트 확장 기능:** 플러그인/확장을 통한 커스텀 오브젝트 등록·표시·편집·연동과 공통 문서 계약.
- **Agent Skills:** 사용자의 에이전트가 기획 공간 구성, 문맥 조회, 변경 검토를 수행하는 재사용 절차.
- **모델·에이전트 연결 확장:** 기존 도구, 사용자 API 키, 로컬·자가호스팅 모델을 연결하며 앱 전용 추론 요금제를 요구하지 않는 구조.

현재 구현은 Rust 공유 코어·Axum 서버·SQLite, React/TypeScript 웹 앱, Yrs/Yjs와 CodeMirror를 사용한다. 기존 텍스트 편집·동기화·HTTP·저장 라이브러리를 연결하고 제품의 공통 명령·권한·문서 정책에 집중한다. 서버가 저장 owner이며 앱과 CLI는 같은 endpoint를 사용한다. Electron 셸과 브라우저 이미지 합성은 macOS 패키지와 [Linux source 앱](docs/design/linux-desktop-verification.md)에서 검증했다. Windows native 실행과 임의 외부 OS 창의 지원 경계는 별도 TODO로 유지한다. 선택 이유와 종전 후보의 관계는 [아키텍처](docs/design/architecture.md)에 기록한다.

## 기술·라이브러리 후보

**범용 기반 기능은 표준 라이브러리와 검증된 오픈소스 라이브러리를 적극 활용하고, 직접 개발은 WorkAnything 고유 동작과 통합에 집중한다.** 아래는 용도별 검토 후보이며 채택·버전·조합을 확정한 목록이 아니다. 역할이 겹치는 대안은 요구에 맞게 선택하고 필요한 기능과 feature만 도입한다.

| 영역 | 후보 | 활용할 기능·검토 범위 |
| --- | --- | --- |
| CLI 명령 | [clap](https://docs.rs/clap/latest/clap/) | 서브커맨드·옵션·인자 검증·도움말 |
| CLI 자동완성 | [clap_complete](https://docs.rs/clap_complete/latest/clap_complete/) | 셸 자동완성 생성 |
| 데이터 직렬화 | [Serde](https://serde.rs/), [serde_json](https://docs.rs/serde_json/latest/serde_json/) | 문서·설정·CLI JSON 입출력 |
| 스키마 생성·검증 | [schemars](https://docs.rs/schemars/latest/schemars/), [jsonschema](https://docs.rs/jsonschema/latest/jsonschema/) | 오브젝트·플러그인의 JSON 데이터 계약 |
| 오류 처리 | [thiserror](https://docs.rs/thiserror/latest/thiserror/), [anyhow](https://docs.rs/anyhow/latest/anyhow/) | 코어의 명시적 오류 타입, 앱의 오류 문맥 |
| 비동기 실행 | [Tokio](https://tokio.rs/) | 네트워크·작업·타이머·비동기 I/O |
| HTTP·WebSocket 서버 | [Axum](https://docs.rs/axum/latest/axum/) | 셀프호스팅 API·동기화 연결 |
| HTTP 클라이언트 | [reqwest](https://docs.rs/reqwest/latest/reqwest/) | 서버 통신·원격 자산 다운로드 |
| 로그·추적 | [tracing](https://docs.rs/tracing/latest/tracing/), [tracing-subscriber](https://docs.rs/tracing-subscriber/latest/tracing_subscriber/) | 구조화된 로그와 요청·작업 추적 |
| 식별자·설정 경로 | [uuid](https://docs.rs/uuid/latest/uuid/), [directories](https://docs.rs/directories/latest/directories/) | 객체 ID, OS별 설정·캐시·데이터 경로 |
| 실시간 공동 편집 | [Yrs](https://docs.rs/yrs/latest/yrs/), [Loro](https://docs.rs/loro/latest/loro/), [Automerge](https://docs.rs/automerge/latest/automerge/) | 동시 변경·병합의 기반. 같은 협업 시나리오로 비교한 뒤 주 엔진 선택 |
| 저장·DB 접근 | [SQLx](https://docs.rs/sqlx/latest/sqlx/) | SQL 접근·연결 풀·migration |
| 데스크톱 앱 | [Tauri](https://v2.tauri.app/), [egui](https://docs.rs/egui/latest/egui/) | 웹 UI 결합 또는 Rust 중심 UI 후보. 콘텐츠 합성·입력 검증 후 선택 |
| 터미널 실행 | [portable-pty](https://docs.rs/portable-pty/latest/portable_pty/) | 시스템 PTY·셸 실행·입출력·크기 변경 |
| Git 연동 | [git2](https://docs.rs/git2/latest/git2/), [gix](https://docs.rs/gix/latest/gix/) | 저장소·커밋·브랜치·변경 조회 등에 필요한 API 비교 |
| 플러그인 실행 | [Wasmtime](https://docs.wasmtime.dev/) | WASM 확장 실행과 host 연동의 기반. 오브젝트 UI·문서 계약은 별도 설계 |
| 비밀정보·비밀번호 | [keyring](https://docs.rs/keyring/latest/keyring/), [Argon2](https://docs.rs/argon2/latest/argon2/) | 플랫폼 저장소 연동, 비밀번호 해싱 |
| 파일 변경 감지 | [notify](https://docs.rs/notify/latest/notify/) | 연결 파일·자산의 변경 감지 |
| 이미지·SVG 처리 | [image](https://docs.rs/image/latest/image/), [resvg](https://docs.rs/resvg/latest/resvg/) | 이미지 인코딩·디코딩·변환, SVG 래스터화 |
| 공간 검색 | [rstar](https://docs.rs/rstar/latest/rstar/) | 화면·선택 영역에 걸친 오브젝트 후보 검색 |
| 문서·코드 표시 | [pulldown-cmark](https://docs.rs/pulldown-cmark/latest/pulldown_cmark/), [syntect](https://docs.rs/syntect/latest/syntect/) | Markdown 파싱, 코드 구문 강조 |
| 테스트·성능 측정 | [assert_cmd](https://docs.rs/assert_cmd/latest/assert_cmd/), [proptest](https://docs.rs/proptest/latest/proptest/), [Criterion](https://docs.rs/criterion/latest/criterion/) | CLI 통합 테스트·속성 기반 테스트·벤치마크 |

채택할 때는 기능 적합성·유지보수 상태·라이선스·대상 플랫폼·MSRV·의존성 규모를 확인한다. 직접 설계할 핵심은 프로젝트·캔버스·오브젝트 모델, 공통 명령, 권한·협업 정책과 사용자 경험이다. 라이브러리 채택만으로 실시간 협업·복구·셀프호스팅의 실행 검증을 대체하지 않는다. 협업 후보의 구체적인 차이는 [실시간 협업 조사](docs/design/realtime-collaboration.md), 확장 경계는 [오브젝트·플러그인 구조 조사](docs/research/object-model-and-extensions.md)를 함께 본다.

## 작업 명령

기존 전체 오브젝트 평가 캔버스의 생성·조작 결과와 개인 작업·복구 근거는 [UX 실행 기록](docs/design/object-ux-2026-10-23.md)과 [개인 작업 기록](docs/design/react-personal-implementation.md)에 보존한다. 평가 환경 생성·검증용 태스크는 2026-10-24에 제거했으며, 해당 문서의 명령을 현재 Taskfile의 실행 안내로 사용하지 않는다.

공통 명령은 루트 [Taskfile.yml](Taskfile.yml)로 실행한다. 소스 실행에는 Rust 1.88+, Node.js 22.13+, npm, [Task 3](https://taskfile.dev/docs/installation), Python 3.11+가 필요하다. Git은 레퍼런스 검사, Docker는 Compose 배포, REA는 선택적 분석에 사용한다. 의존성 캐시는 저장소 `.cache/cargo`와 `.cache/npm`에 둔다. [AGENTS.md](AGENTS.md)에도 같은 규칙을 명시했다.

```sh
task deps
task build
task run
```

기본 앱 주소는 `http://127.0.0.1:4780`이며 데이터는 `var/`에 저장한다. 개발할 때 `task dev`를 실행하고 `http://127.0.0.1:5173`을 연다. 서버는 `WA_BIND`, `WA_DATA_DIR`, `WA_WEB_DIR`로 경로와 바인딩을 바꾼다. 자체 서버의 소스 실행·Compose·TLS·백업·복원은 [운영 절차](deploy/README.md)를 따른다.

기존 서버와 데이터를 유지하면서 빌드한 앱을 별도로 실행하려면 새 데이터 경로와 포트를 함께 지정한다. 아래 예제의 앱 주소는 `http://127.0.0.1:4790`이다. CLI는 `WA_BIND`를 읽지 않으므로 같은 서버를 `--server` 또는 `WA_SERVER`로 지정한다.

```sh
WA_BIND=127.0.0.1:4790 WA_DATA_DIR=/absolute/path/new-data task run
# 별도 터미널에서 같은 서버의 CLI를 사용한다.
task cli -- --server http://127.0.0.1:4790 --help
```

기존 서버와 나란히 개발하려면 별도 API·Vite 포트와 데이터 디렉터리를 지정한다. Vite의 `/api`와 WebSocket 프록시는 같은 `WA_BIND`를 사용한다. `WA_DEV_PORT`는 1~65535 정수이며 사용 중인 포트에서 다른 포트로 자동 이동하지 않는다. API의 wildcard bind `0.0.0.0`·`[::]`는 프록시 접속 시 loopback으로 해석한다.

```sh
WA_BIND=127.0.0.1:4781 WA_DEV_PORT=5174 WA_DATA_DIR=/absolute/path/dev-data task dev
```

표시된 앱 주소를 열고 Ctrl+C로 API와 Vite를 함께 종료한다. [실제 개발 실행 후속 검증](docs/design/evidence/2026-10-21-dev-smoke.json)은 임시 포트에서 GUI 로그인·생성·편집, CLI와 같은 문서·WebSocket 반영, 종료 후 자기 자식·포트 정리를 확인한다. 당시의 전용 재현 태스크는 제거했으며 이 기록은 개발 설정의 과거 검증으로 보존한다. 기존 Linux 설치·production artifact의 검증 snapshot과 구분한다.

데스크톱 개발은 패키징 없이 다음 한 명령으로 실행한다. Rust 서버·CLI를 debug로 증분 빌드하고 현재 Electron 소스와 Vite 화면을 연다. React·CSS 변경은 즉시 반영하며 Rust·Electron main/preload 변경은 명령을 다시 실행한다. 개발 데이터는 기본적으로 `.analysis/desktop-dev/profile/`에 별도로 보관한다. 포트·프로필 설정과 새 실행 근거는 [데스크톱 개발 실행](docs/development/desktop-dev.md)을 따른다.

```sh
task desktop:dev
```

macOS에서 빌드부터 응용 프로그램 폴더 설치까지 한 번에 하려면 `task desktop:install`을 사용한다. Rust 서버/CLI release·웹 빌드·패키징 후 `/Applications/WorkAnything.app`에 설치하며 실행 중인 앱은 강제 종료하지 않는다. 설치 위치 변경·실패 복원·검사 범위는 [로컬 앱 설치](docs/development/desktop-install.md)를 따른다.

데스크톱은 의존성 준비 뒤 `task browser:install` → `task build:release` → `task desktop:package` → `task desktop:run`으로 현재 OS의 앱을 만든다. 패키징 중 앱 아이콘을 생성하는 데 Playwright Chromium이 필요하므로 최초 설치 단계에 포함한다. 얇은 Electron 셸이 같은 Rust 서버·CLI·협업 UI를 사용하며 기본 로컬 데이터는 해당 앱의 private userData에 저장한다. 별도 운영 서버 URL도 앱 설정에서 연결한다. [실제 Linux 제품 실행](docs/design/linux-desktop-verification.md)은 source main.cjs·현재 생산 웹·Linux Rust/CLI의 BrowserPanel 확대·clip·OS 입력·snapshot을 검증했다. `.app`의 ad-hoc 서명·배포용 notarization·Windows native 실행·Linux installer 검증은 각각 구분한다.

실행 브라우저·소스 프리뷰는 기본 서버 밖의 [선택 BrowserHost](deploy/browser-host/README.md)를 명시적으로 켠다. 개인 격리 세션과 공개 동의 후의 실제 팀 세션, 단일 입력 담당자, 장치 크기·zoom·scroll·요소 선택·PNG 고정 캡처를 지원한다. 실행 페이지의 쿠키·장치 경로·host 비밀은 문서에 복사하지 않는다. 프리뷰의 반영 소스가 증명되지 않으면 확인 불가로 표시한다. 일반 편집·협업은 BrowserHost 없이 사용할 수 있다.

선택한 외부 OS 창은 별도 [Linux X11 창 호스트](deploy/native-host/README.md)로 연결한다. 운영자가 로컬에서 창을 등록하고, 앱에서 개인 연결·명시적 팀 공유·입력 담당자를 정한다. **팀 문서에 PNG 게시**는 라이브 세션과 별개로 남는 정적 이미지다. Windows·macOS·Wayland의 외부 창 지원은 이 Linux 경로에 포함하지 않으며 실제 실행 범위는 TODO의 기술 검증 근거를 따른다.

공개 가입으로 서버 관리자 권한을 얻지 않는다. 초기 관리자는 서버를 정지하고 운영자의 `bootstrap-admin` 또는 `grant-admin` 명령으로 지정한다. 초대 전용 가입과 선택 조직 로그인은 [계정·OIDC 운영 설정](deploy/README.md#초기-서버-관리자와-가입-정책)을 확인한다. 기본 자체 계정은 외부 인증 서비스 없이 사용할 수 있다.

| 명령 | 현재 동작 |
| --- | --- |
| `task` / `task --list` | 사용 가능한 명령 목록 |
| `task doctor` | 필수·선택 도구와 현재 구현 상태 확인 |
| `task deps` / `task deps:rust` / `task deps:web` | lock 기반 Rust·npm 의존성 설치, 최초 다운로드는 네트워크 사용 |
| `task dev` / `task server` / `task web` | API+Vite 동시 실행 또는 각각 실행 |
| `task run` / `task cli -- --help` | 빌드된 앱 제공 또는 공통 문서 CLI |
| `task check` | fmt·lint·단위 테스트·빌드·문서 검사 |
| `task e2e` | 실제 자체 서버와 협업 클라이언트·복구 실행 검증 |
| `task desktop:dev` | 패키징 없는 Electron 개발 실행·Rust 증분 빌드·React 즉시 반영 |
| `task desktop:install` | macOS Rust/웹 release 빌드·패키징·응용 프로그램 폴더 설치 |
| `task desktop:test` | 데스크톱 정책·완전한 웹 빌드 검사 |
| `task browser:host` / `task test:browser-host` | 선택 Chromium host / 실제 sandbox 세션 검사 |
| `task test:identity` | 계정·관리자·서명 경계 회귀 검사 |
| `task backup -- --output PATH` / `task restore -- --input PATH` | 서버 정지 후 문서·계정·권한·자산 백업·복원 |
| `task docs:check` | 자체 Markdown의 로컬 링크·UTF-8·펜스·JSON 예시 검사 |
| `task docs:pen:fetch` | Pen 공식 문서 수집 메타데이터와 로컬 캐시 갱신; 발행용 요약은 별도 검토 |
| `task refs:status` | 레퍼런스 commit·origin·변경·서브모듈 상태 |
| `task refs:clone` | 누락된 레퍼런스를 lock commit으로 복원, 기존 변경 보존 |
| `task analysis:extract` → `task analysis:scope` | Pen 텍스트 추출과 해시 검증된 REA 입력 준비 |
| `task analysis:rea` → `task analysis:summary` | 선별 정적 분석과 요약, 새 `.analysis/task-runs/`에 저장 |
| `task fmt` / `task lint` / `task test` / `task build` | Rust workspace와 웹의 해당 검사·테스트·빌드; `build:release`는 release binary 생성 |

`task fmt`는 포맷 검사다. `task check`가 통과해도 실제 다인 협업·별도 서버 설치·백업 복원이 통과했다는 뜻은 아니다. `task e2e`와 대상 운영 환경의 실행 증거를 따로 확인한다. 웹의 해당 script가 없으면 SKIP으로 표시하며 그 검증을 통과한 것으로 보고하지 않는다.

## 조사와 설계 문서

| 문서 | 내용 |
| --- | --- |
| [문서 안내](docs/README.md) | 읽는 순서와 근거 구분 |
| [TODO](TODO.md) | 실시간 편집·셀프호스팅 우선순위와 기능 목록 |
| [Pen.app 분석](docs/analysis/pen-app.md) | REA 조사, 렌더링·웹뷰·저장·에이전트 구조, 미확인 범위 |
| [Pen 공식 문서 보관](docs/reference/pen-dev/README.md) | 페이지별 요약·출처·수집 메타데이터와 기능 목록 |
| [Pen 기능별 상세 분석](docs/features/README.md) | 21개 기능의 데이터 모델·코드 경로·한계·후속 검증 |
| [원문 포스트 분석](docs/analysis/article-3997.md) | 협업 방식의 문제와 제품 가설 |
| [제품 정의](docs/design/product.md) | 사용자, 핵심 흐름, 공유의 의미, 범위 |
| [아키텍처](docs/design/architecture.md) | Rust 코어, 데스크톱, 동기화, 로컬 실행 경계 |
| [실시간 협업 후보 조사](docs/design/realtime-collaboration.md) | Rust 동기화 엔진, 서버, 셀프호스팅 조건과 검증 계획 |
| [프레임과 문서 모델](docs/design/frame-model.md) | 타입, 소스 연결, 결정 기록, 협업 상태 |
| [오브젝트·플러그인 구조 조사](docs/research/object-model-and-extensions.md) | 세 레퍼런스의 실제 확장 경로, 공통 모델 후보, 터미널·DB 실행 경계 |
| [노드·창 후보 목록](docs/design/canvas-node-catalog.md) | 캔버스에 놓을 콘텐츠, 조작 방식, 공유 범위와 우선순위 |
| [CLI와 에이전트 계약](docs/design/cli-and-agent.md) | 명령, 배치 변경, 결과 검증, 스킬 역할 |
| [검증과 개발 순서](docs/design/mvp-roadmap.md) | 기술 검증과 단계별 완료 조건 |
| [Rust 레퍼런스 프로젝트](reference/README.md) | FigCraft·Desigma·OpenPencil checkout과 먼저 읽을 코드 |
| [분석 재현](docs/analysis/reproduction.md) | REA 명령, 해시, 추출 범위와 한계 |

출발점은 [요즘IT의 개발팀 협업 사례](https://yozm.wishket.com/magazine/detail/3997/)와 제공된 `Pen.app`이다. 글은 문제와 작업 방식의 참고 자료이고, Pen은 상호작용 캔버스 구현을 조사한 별도 대상이다. 두 자료에서 확인한 사실과 WorkAnything을 위한 설계 제안을 구분한다.
