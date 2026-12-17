# WorkAnything 문서

[직군별 캔버스 사용법](features/canvas-ade/templates.md) · [Studio 예제](../examples/canvas-templates/README.md) · [Three.js 레벨 조명](screenshots/harbor-2026-12-17/README.md) · [처음 열었을 때의 배치와 조작 결과](screenshots/canvas-roles-2026-12-16/README.md)

[Canvas 기반 ADE](features/canvas-ade/README.md)는 Three.js와 TypeScript 기반 게임 엔진을 활용한 게임 개발부터 시작한다. [분야별 기능](features/canvas-ade/domains.md)과 [전체 구현 추적표](features/canvas-ade/TODO.md)를 [단일 구현 메타프롬프트](features/canvas-ade/implementation-prompt.md)로 진행하기 위한 기획이다.

[GPT Intelligence UI 도입](features/gpt-intelligence-ui.md)은 외부 에이전트가 생성한 인터랙티브 UI 코드를 기존 HTML 오브젝트에서 표시·조작·저장한다. 내부 스킬 `wa-gpt-intelligence-ui`·대표 스킬 라우팅을 구현하고 GIU-01~05의 생산 웹/macOS Electron·CLI·협업·격리 Linux ARM64 셀프호스팅 인수 근거와 플랫폼 제한을 기록했다.

[macOS 로컬 앱 빌드·설치](development/desktop-install.md)는 `task desktop:install`의 한 번 실행, 정확한 새 manifest·서명 검사, 실행 중 앱 보호·교체/복원과 설치 위치 변경을 설명한다.

[로컬 프로젝트 파일](features/local-project-files/README.md)은 프로젝트 하나/파일 하나/다중 캔버스와 기존 폴더·새 파일의 생성 선택을 다룬다. SQLite 정본·파일별 세션·사본/복구·CLI와 프로젝트 홈을 [구현·macOS 부분 인수](features/local-project-files/implementation.md)했으며 [LPF TODO](features/local-project-files/TODO.md)에서 플랫폼·확장 인수를 구분한다.

[프로젝트 폴더·파일 연결](features/project-folders/README.md)은 여러 로컬 폴더의 파일을 캔버스에 연결하고 같은 원본을 편집한다. 툴바의 내부 오브젝트와 폴더의 실제 파일 생성을 구분하며 외부 변경·충돌·공유 경계를 유지한다. [Electron 구현·새 검증](features/project-folders/implementation.md)과 [PF-01~12 잔여 인수](features/project-folders/TODO.md)를 구분한다.

[Unity UI Toolkit 프리뷰](features/unity-ui-preview/README.md)는 실제 Unity Editor와 연결하는 별도 오브젝트 기획이다. 개인 기기 연결·원본 파일 정본·프레임 공유·복구를 정의하며 [TODO](features/unity-ui-preview/TODO.md)와 [조사 근거](features/unity-ui-preview/sources.md)를 분리한다. 제품 구현·Unity 실행 검증은 미착수다.

[외부 에이전트 스킬 설치](development/install-skills.md)는 `npx skills` GitHub 설치, 대표 workanything 스킬, 비공개 접근과 선택적인 Pack 배포의 차이를 설명한다.

[앱·CLI 설치](development/install-cli.md)는 DMG와 독립 CLI, macOS/Linux·Windows 한 줄 설치 명령과 현재 비공개 배포의 접근 제한을 설명한다.

[본문 직접 이동과 더블 클릭 조작](features/panel-simplification/object-direct-interaction-2026-10-30.md)은 이동 핸들 제거, 편집/실행 입력 분리와 취소·undo·잠금 검증을 기록한다.

[발표·PDF 분리](features/panel-simplification/presentation-focus-2026-10-30.md)는 헤더의 직접 발표, 보기 메뉴의 간결한 구성, 내보내기의 PDF와 실제 파일 순서 검증을 기록한다.

[아이콘 중심 헤더와 별도 댓글 UX](features/panel-simplification/comment-ux-2026-10-30.md)는 반복 문구·정상 저장 표시를 줄이고, 댓글을 속성에서 분리한 후속 구현이다. 대상별 입력 초안·원본 위치·권한·undo·저장 검증 범위를 기록한다.

[플로팅 도구·속성 패널 후속](features/panel-simplification/floating-inspector-2026-10-30.md)은 사용자 요청의 좌측 도구·작은 줌·헤더 발표 아이콘과 간결한 속성 패널을 구현한 기록이다. 실제 서식·잠금·본문 복귀·다중 색상·모바일 가림과 발표 복귀를 확인했다.

[캔버스 내부 간소화](features/panel-simplification/implementation-2026-10-30.md)는 패널 기본 접기, 보기/문서 메뉴, 선택 위치 편집과 검색형 추가 메뉴를 네 차례 리뷰한 구현 기록이다. 프로덕션 웹 회귀 5개와 기존 배치 보존·검증 경계를 포함한다.

[개인 작업 홈 디자인 반복 개선](screenshots/personal-home-2026-10-29/README.md)은 템플릿·문서 목록의 위계, 검색·복구, 모바일 탐색을 실제 화면으로 리뷰하고 수정한 기록이다. 타입·빌드와 브라우저의 생성·저장·재열기 검증을 Electron·협업 검증과 구분한다.

[UI 시안 오브젝트](features/ui-design-surface/README.md)는 2026-10-27 최종 합의에 따라 자유 생성·Tailwind CSS 반응형 정본·전체 페이지/상태·기기별 보기를 다룬다. 내부 요소를 선택하고 외부 AI 채팅/CLI로 수정하며 앱 내 채팅은 범위에 없다. [design-ui 스킬](../skills/design-ui/SKILL.md)이 요구 질문·디자인 제안과 실제 CLI를 안내한다. 기존 HTML·IDE는 보존하고 일반 자료 혼합 발표/모의 테스트는 통합 뷰어에 연결한다. [UDS 작업 목록](features/ui-design-surface/TODO.md)은 실제 macOS IME까지 구현·인수를 완료했으며 [실행 기록](features/ui-design-surface/implementation.md)에서 검증 환경과 플랫폼 한계를 구분한다.

[디자인 시스템 오브젝트](features/design-prototyping/design-foundation.md)는 YAML frontmatter의 토큰과 Markdown 스타일 프롬프트를 정본으로 삼고 캔버스에는 색·글꼴·아이콘·스타일 견본을 보여준다. 선택 도구에서 테마·원문·목업 적용을 편집하며 [새 화면과 확인 범위](screenshots/design-system-2026-10-25/README.md)를 기존 기준표 근거와 구분한다.

[패널 간소화](features/panel-simplification/README.md)는 오브젝트별 선택 도구 막대를 기본 편집 수단으로 두고 목록·보조 속성 창·배치 도구를 정리하는 기획이다. 쉬운 용어 설명, 항목별 개선안·사용 예시·확인 방법을 담으며 제품 구현과 실제 화면 검증은 아직 진행하지 않았다.

[UX·디자인 프로토타이핑 개선](features/design-prototyping/README.md)은 Stitch 실제 화면 조사에서 도출한 편집기 UX·디자인 맥락 입력·생성/대안 비교·부분 수정·연결/시연의 후속 기획이다. 기존 Progressive UI·도킹·개인 저장을 재사용하며 [단계별 TODO](features/design-prototyping/TODO.md)의 A 기준선·계약을 확정했다. B 시작·검색·일반 스타일·도킹 구현과 첫 실제 웹/Electron 회귀는 [실행 기록](features/design-prototyping/implementation.md)에 남겼으며 이후 [C~E 구현](features/design-prototyping/cde-implementation.md)으로 디자인 문맥·대안 비교·부분 수정·복구를 연결했다. 사용자 지시로 검증은 최소화하며 전체 인수는 미완료다.

[Google Stitch 미니멀 UX 벤치마크](analysis/stitch-ux-2026-10-25/README.md)는 직접 조작·캡처한 실제 화면 10장과 개인 캔버스의 분석·적용안을 정리한다. 관찰과 설계 해석, 저장·첨부 해시 확인, 미실행 사용성 검증을 구분하며 첨부 포함 캔버스 파일을 보존한다.

[도킹 레이아웃](features/docking-layout/README.md)은 여러 캔버스와 탐색·레이어·속성의 탭 이동·합치기·2분할/4분할·개인 배치 복원을 제공한다. **도킹을 우선**하며 실제 파일 편집·언어 지원·디버깅은 별도 [캔버스 IDE](features/canvas-ide/README.md) 피처로 분리한다. 개인 React 도킹과 관리형 IDE 파일·정적 실행을 구현 중이며 새 [도킹 기록](features/docking-layout/implementation.md)·[IDE 검증 기록](features/canvas-ide/validation.md)으로 확인한 범위를 추적한다. 기존 Rust 검증을 새 React 완료 근거로 사용하지 않는다.

캔버스 IDE는 게임·일반 웹 등 프로젝트 유형에 독립적인 파일·보기·실행 코어를 다룬다. [README](features/canvas-ide/README.md)에 코어·런타임 구현 구조, [Three.js 예제](features/canvas-ide/example-threejs.md)에 시각적인 대표 시연, [피처 TODO](features/canvas-ide/TODO.md)에 단계별 작업과 완료 기준을 분리한다.

[Progressive UI 기획](features/progressive-ui/README.md)은 shadcn·json-render로 화면이 실시간 조립되는 목업과 화면 연결·시연, 저장·협업·취소/복구의 요구 및 검증 기준을 정의한다. 기획 당시 [원자료](features/progressive-ui/sources.md)와 후속 [제품 구현·검증 기록](features/progressive-ui/implementation.md)을 구분해 읽는다. 별도 설치·실제 대상 사용자 평가 등의 미실행 범위는 완료로 표시하지 않는다.

[패키징 없는 데스크톱 개발 실행](development/desktop-dev.md)은 `task desktop:dev`의 Rust 증분 빌드·React 즉시 반영·개발 프로필·종료 절차와 실제 Electron 검증을 설명한다.

**2026-10-24 도구 정리:** 사용자 요청으로 `verify` 계열 태스크와 관련 실행 자동화를 제거하고, 프로젝트용 Python 스크립트의 신규 생성을 금지한다. 사용처 없는 검증 스크립트·보조 도구·fixture는 참조를 확인해 정리한다. 아래 연결된 과거 실행 문서의 해당 명령과 도구 경로는 당시 기록이며 현재 실행 안내가 아니다. 현재 명령은 루트 [Taskfile.yml](../Taskfile.yml)의 목록을 확인한다. 구현 결과·검증 기록·스크린샷·외부 원본과 현재 사용하는 도구는 보존한다. 작성 규칙은 [AGENTS.md](../AGENTS.md)를 따른다.

[문서의 즉시 Markdown 편집](design/markdown-inline.md)은 원문 Y.Text를 유지하는 WYSIWYG 입력·서식 도구와 후속 검증을 기록한다.

[오브젝트 공통 제목 바 제거](design/object-chrome.md)는 반복되는 종류 이름과 예약 높이 제거, 선택 이동·잠금·공동 편집 표시의 새 화면과 검증을 기록한다.

[터미널 추가와 즉시 셸 표시](design/terminal-inline.md)는 캔버스 생성→실제 PTY, 기본 작업 폴더, 입력 보존과 원격 문서의 자동 실행 방지 검증을 기록한다.

[SQL 실행·테이블 탐색 분리](design/database-browser.md)는 독립된 두 DB 오브젝트와 실제 PostgreSQL 테이블·뷰 탐색, 구조·정렬·필터·페이지 검증을 설명한다.

[캔버스 SQL 오브젝트](design/database-canvas.md)는 DB 연결·SQL 실행·표시를 오브젝트 내부로 옮긴 변경과 개인 결과 저장·재열기·취소 검증을 기록한다.

[디스플레이 이동 패널 복원](screenshots/panel-resize-2026-10-23/README.md)은 반응형 상태 덮어쓰기 수정과 새 Electron 패키지의 실제 두 디스플레이 왕복 검증을 기록한다.

[Git 추적·제외 경계](development/source-control.md)와 [검사·빌드·게시를 분리한 데스크톱 릴리즈](development/releases.md)는 source checkout과 Taskfile/GitHub Actions 배포 절차를 설명한다.

[React 개인 작업 구현·새 검증 기록](design/react-personal-implementation.md)은 개인 owner/IndexedDB·설정 로그인·팀 사본·기기 실행의 구현 선택과 이번 요청 범위의 실제 실행 근거를 추적한다. 전체 과거 제품 TODO의 완료 기록과 구분한다.

[개인 저장·공통 명령 검증](analysis/react-personal-storage-verification.md)은 저장 계층, 개인 CLI·에이전트와 undo의 실제 검증 경계를 기록한다.

[개인 기기 실행 검증](analysis/react-personal-runtime-verification.md)은 실제 macOS/Linux Electron의 Git·작업 공간·실행 브라우저·프리뷰·X11 창·IME와 계정 전환의 실행 수명을 기록한다.

[개인 API 요청 UX 검증](design/object-request-ux-2026-10-23.md)은 실제 기기 요청·취소·비밀정보 분리·명시적인 결과 저장의 개선 전후를 기록한다.

**2026-10-23 최신 방향:** 주 클라이언트는 React/Electron을 계속 발전시킨다. [무로그인 개인 작업·설정 로그인](design/react-personal-workspace.md)과 [전체 오브젝트 UX 평가·개선 계획](design/object-ux-review.md)을 [TODO](../TODO.md)의 최우선 후속으로 추적한다. 두 문서는 요구사항이며 구현·실제 평가 통과 기록이 아니다.

아래 Rust 구현·검증 자료는 보존한다. egui 전체 전환은 과거 계획으로 구분하고, 참여자별 기기 실행·원격 DB 요구는 [TODO_V2.MD](../TODO_V2.MD)의 적용 범위에 따라 유지한다.

[Rust V2 실행·입력 후속](design/rust-v2-runtime-followup.md)은 요청 템플릿·검토 응답, 터미널 입력 순서, 그래프 자식 이동과 Linux AT-SPI 교착의 수정·검증을 구분한다.

[Rust 패널 도킹](design/rust-dock-layout.md)은 탐색·캔버스·속성 탭의 이동·분할과 개인 프로필 배치를 설명한다.

[Rust Markdown 첨부 이미지](design/rust-markdown-assets.md)는 인증 자산 캐시·동일 endpoint·외부 no-fetch·원문 보존과 권한/삭제 수명, 실제 두 Yrs 참여자와 native GPU 이미지 합성을 기록한다.

[Rust 구형 공동 의견 준비](design/rust-review-initialization.md)는 읽기와 명시 초기화의 경계, 원본·revision 감사 보존, 개인 undo와 실제12경로 검증을 기록한다.

[Rust 이미지·정적 내보내기](design/rust-images-exports.md)는 개인 URL 원본과 명시 공유 첨부, 좌표 의견·crop, 의미 있는 HTML/Tailwind와 이미지·발표 PDF의 새 검증을 기록한다.

[Rust PDF·영상·오디오](design/rust-media.md)는 콘텐츠 엔진과 Rust 페이지·시간 이동·위치 의견의 경계, 자산·라이선스 잠금과 새 native 검증 명령을 기록한다.

[Rust native Shader·paint·효과](design/rust-materials.md)는 유한 GLSL·GPU worker 수명·콘텐츠 체인·정적 원문 보존과 실제 native 픽셀 검증을 기록한다.

[Rust HTML·Figma 가져오기](design/rust-imports.md)는 기기 개인 원본·실제 Chromium 측정·상대 자산/폰트·편집 레이어·명시 게시와 새 회귀 검증을 기록한다.

[Rust 기기 오브젝트의 개인 연결](design/rust-device-bindings.md)은 오브젝트별 PTY·DB·코드·파일/Git·브라우저/창·HTTP 상태, 늦은 응답·삭제·종료 수명, 개인 캔버스/GPU 픽셀과 공유 경계를 기록한다.

[Rust Linux X11 장시간 검증](design/rust-native-soak.md)은 새 고정 Rust 실행 서비스의 실제 3,600초·7,200프레임·회수·원문 복구와 독립 이미지 디코딩을 기록한다. egui 화면 제출 fps나 전체 최신 소스의 장시간 통과로 확대하지 않는다.

[Rust 실제 입력·화면 성능](design/rust-native-performance.md)은 release 두 프로필의 100/1000개·0/50ms 실제 XTest→글자 픽셀 측정, 재접속·traffic·RSS와 p95 목표 미달·우측 절단 표본을 기록한다.

[Rust 개인 DB 연결](design/rust-database.md)은 새 SQLite/MySQL/PostgreSQL API·TLS·읽기 전용 경계·비밀 수명과 실제 두 원격 엔진 검증을 기록한다.

[Rust 웹 콘텐츠](design/rust-web-content.md)는 wry child·개인 context·opaque 확장 renderer·제품 WebPanel의 경계와 실제 macOS native harness 결과를 기록한다.

[Rust 에이전트·미디어](design/rust-agents-media.md)는 개인 프로필·기기 worker·문맥/부분 적용·미리보기와 실제 두 GGUF 모델/CPU vtracer의 새 API 검증을 기록한다.

[새 Rust 클라이언트 전환 기록](design/rust-transition.md)과 [기존 요구별 대응표](design/rust-feature-matrix.md)는 2026-10-22 이후의 구현·검증과 남은 차이를 추적한다. 과거 React/Electron 통과와 구분한다.

2026-10-22의 확장 목표와 2026-10-23의 변경 적용 범위는 [TODO_V2.MD](../TODO_V2.MD)에 있다. 기존 Rust 코드·라이브러리·패키지 구성과 과거 전환 기록을 보존하고, 유지하는 기기 실행·DB 요구를 현재 React 경로에서 다시 검증한다. 아래 과거 실행 근거와 새 요구의 완료 상태를 구분한다.

[macOS release 앱의 저장 owner·CLI·복구 후속11경로](design/evidence/2026-10-21-owner-final.json)는 로컬 연결 판정과 프리뷰 키보드 초점 수리를 포함한 패키지에서 실제 GUI/CLI·권한 회수·강제 종료/재열기·HTML/PNG 결과를 확인했다. [이후 native 통합 패키지의 전체11경로](design/evidence/2026-10-21-owner-sdk-close.json)는 공개 SDK 종료 경로로 검증 도구를 교정한 뒤 별도로 통과했다. 이전 owner와 SDK 종료 실패 원본은 유지한다.

[후속 Mac 패키지·SDK 수명 관측](design/evidence/2026-10-21-owner-sdk-lifecycle.json)은 새 패키지에서 9경로 뒤 공개 close가 timeout한 실행과, 같은 패키지의 계측판 4회가 각각 11경로를 통과한 결과를 따로 기록한다. 간헐 원인은 재현·확정하지 못했으며 제품 종료 수정으로 표현하지 않는다.

[Node inspector 없는 GPU 종료 관측](design/evidence/2026-10-21-desktop-gpu-quit-live-frame-diagnostic.json)은 이후 패키지의 12초 실패와 같은 패키지의 읽기 전용 3회 성공·서버 정리 뒤 앱 PID 대기를 구분한다. 추가 3회는 2초 이전에 끝나 스레드 표본 조건이 발동하지 않았으며, 이전 실패 원인은 미확정으로 남긴다.

[진단 전용 앱의 native 종료 추적](design/evidence/2026-10-21-desktop-quit-native-trace.json)은 원본 제품을 보존한 로그 삽입 복사본에서 12초 실패와 자기 PID 스레드 표본을 확보했다. [동일 UUID 공식 심볼 후속](design/evidence/desktop-quit-native-trace-2026-10-21/symbolication/interpretation.json)으로 shutdown 대기와 DPO DB 초기화 worker를 구분했으며, 근본 OS open 지연 이유는 확정하지 않았다.

[DPO 단일 기능 비교](design/evidence/2026-10-21-desktop-quit-dpo-comparison.json)는 같은 진단 앱에서 실험 HTTP 성능 보고 backend만 제외한 3회 정상 종료를 기록한다. macOS 한정 제품 선택의 근거이며, 새 정상 제품 패키지 검증과 이전 실패 원본을 구분한다.

[새 정상 macOS 패키지의 GPU 종료](design/evidence/2026-10-21-desktop-quit-policy.json)는 진단 코드·비교 인자 없이 3회 정상 종료와 DPO DB 부재를 확인했다. [동일 패키지의 owner 11경로](design/evidence/2026-10-21-owner-quit-policy.json)는 일반 성능 observer의 실제 mark 전달·정리와 기존 복구 흐름을 통과했다. 장시간 외부 창 검증은 별도 범위다.

[후속 macOS scope 패키지의 네 실행](design/evidence/2026-10-21-desktop-scope-followup.json)은 같은 `bc83a35a`에서 SDK 종료 12초 실패·Node inspector 없는 종료 12초 실패와, 이후 GPU 3회·owner 11경로 성공을 각각 보존한다. 간헐 native post-quit 지연은 미해결이며 후속 성공을 원인 해결로 표현하지 않는다. [외부 창 삭제 수명 후속 9경로](design/evidence/2026-10-21-native-window-scope.json)는 별도 실제 검증이며 장시간 스트림이나 macOS 종료의 성공으로 합산하지 않는다.

[최소 Electron 창의 종료 비교](design/evidence/2026-10-21-desktop-quit-control.json)는 같은 native 코드에서 문서·서버를 제외한 진단이다. 준비 실패 2건과 이후 정상 종료 3회씩을 보존하며, 최소 창의 성공으로 제품의 간헐 종료 지연이 해결됐거나 제품 코드가 원인이라고 판단하지 않는다.

[구조화된 저장 종료 가드](design/evidence/2026-10-21-desktop-save-guard.json)는 기존 판정의 VM 회귀3건 실패를 보존하고, `370475fd` 패키지에서 실제 권한 회수·재접속 중 미동기화 편집의 취소 보존, 서버 ACK·IndexedDB 완료 상태, 문서함 및 SDK 종료3,158ms까지 6개 경로를 통과했다. native dialog는 취소 응답 mock이며 실제 OS modal 조작은 미검증이다. [동일 패키지의 별도 GPU 회귀3회](design/evidence/2026-10-21-desktop-save-guard-gpu.json)는 실제 렌더·디버거 해제 후 같은 client의 peer 변경 적용과 정상 종료838.865/233.291/321.265ms를 확인했으며, after-deadline sample은 실패가 없어 실행되지 않았다. [중앙 release 후속](design/evidence/2026-10-21-release-native-followup.json)의 `structuredSaveGuardFollowup`은 이 범위를 기록하며, 간헐 native C++ post-quit 지연의 해결을 주장하지 않는다.

[종료 재진입 수리](design/evidence/2026-10-21-desktop-quit-reentry.json)는 두 종료 요청이 정지한 자체 서버의 정리를 앞질렀던 실제 실패와 수정 후 서버·앱 종료 순서를 비교한다. [앞선 일반 검사](design/evidence/2026-10-21-check.json)의 `quitPolicyFollowup`은 Rust 95·웹 107·데스크톱 8·외부 창 호스트 30개 검사와 빌드 통과를 기록하며, 개별 실제 실행 근거와 구분한다.

[실제 Linux WorkAnything 제품 7경로](design/evidence/2026-10-21-linux-desktop.json)는 자체 데모 capability를 넘어 exact main.cjs·생산 웹·새 Linux Rust/CLI·BrowserHost를 함께 실행한 결과다. network:none·onLine=false의 실제 인증 sync, native125%/phone150%·clip·가림·OS XTest click/key·GUI PNG와 두 계정 표시를 확인했다. [기존 macOS와 비교·실패 원본·지원 경계](design/linux-desktop-verification.md), [화면](screenshots/product-linux-desktop-2026-10-21/README.md)을 함께 읽으며 임의 외부 OS 창·Windows·Linux installer 지원으로 확대하지 않는다.

[전체 `task check` 실행](design/evidence/2026-10-21-check.json)의 최신 `structuredSaveGuardFollowup`은 Rust 97개(9+13+8+67)·웹 109개/17파일·데스크톱 13개·native-host 34개와 포맷/lint/생산 빌드를 통과했다. 해당 로그의 문서 검사는 Markdown 119개·JSON 320개·예시 5개, 레퍼런스는 3개/0 SKIP이다. 완료 뒤 기록한 현재 선택 파일 hash와 실제 실행에서 보존한 선택 소스 사본은 각각 원자적 전체 workspace snapshot이 아니며, native 메모리·장시간 스트림 진단은 이 검사에 포함되지 않는다. 이전 결과와 실패는 보존하고 실시간 협업·설치·OS 입력·native 앱 실행은 별도 근거로 판단한다.

[실제 Linux 한글 입력기](design/evidence/2026-10-21-linux-ime.json)는 visible Chromium·IBus Hangul·XTest 키로 세 본문에서 조합 중 원격 수신·종료 후 Y.Text/커서/선택, 재접속 sync 뒤 즉시 viewer 회수까지 확인했다. [조합 수신 경계·원본 오류·재현](design/linux-input-verification.md)과 [화면](screenshots/product-linux-ime-2026-10-21/README.md)을 함께 읽는다. 별도 [Linux native 능력 시험](design/evidence/2026-10-21-linux-native.json)은 자체 창의 OS 입력·decoded frame·125% clip/가림/snapshot 결과이며 제품의 임의 OS 창 지원과 구분한다.

[원격 HTTP 보안 연결 안내](design/evidence/2026-10-21-insecure-origin.json)는 실제 Linux insecure context에서 편집 시작 전 HTTPS/localhost 안내·editor 0·API 요청 0을 확인한 별도 진단이다. OS IME 전체 시험과 같은 실행으로 합치지 않는다.

[코드 블록 직접 실행](design/evidence/2026-10-21-code-execution.json)은 일반 Script 생성기와 구분한 운영자 실행 host 기능이다. 실제 세 언어·개인 결과·두 GUI 공유·취소·권한 회수·서버 강제 종료와 독립 deadline을 검증했고 [기존 SQLite 읽기 전용 편집기](design/evidence/2026-10-21-runtime-ui.json) 근거를 별도로 재사용한다.

[프로젝트·다중 캔버스 전체CRUD](design/evidence/2026-10-21-project-canvases.json)는 실제 두 계정·CLI·생산 웹에서 생성/이름 변경/삭제, 프로젝트 공유·viewer·회수, 같은ID의 문서별 격리를 검증했다. [제품 화면](screenshots/product-crud-2026-10-21/README.md)은 baseline이며 후속 탐색 권한 보강은 최종 실행의 assertion으로 구분한다.

[실제 native 저장 owner·두 CLI·닫힌 문서 잠금·결과 파일](design/evidence/2026-10-21-owner-capabilities.json)과 [오프라인 탐색·재접속·레이어 키보드](design/evidence/2026-10-21-navigation.json)는 각각 고정한 패키지와 생산 웹의 실행 근거다. [CLI owner/환경별 계약](design/cli-and-agent.md), [제품 화면](screenshots/product-owner-2026-10-21/README.md)과 연결한다. [실제1시간 오프라인5경로](design/evidence/2026-10-21-offline-one-hour.json)는 연속3,600.002초·로컬601/온라인120 입력·중간 reload·이력 pruning·수렴·개인 undo·서버 재시작을 검증했다. [화면](screenshots/product-offline-2026-10-21/README.md)과 [방법/한계](design/realtime-collaboration.md)에 reload 전 undo 스택 미복구를 명시하며 온라인 TLS soak와 구분한다.

[JSON 변경별 의견](design/evidence/2026-10-21-json-change-review.json)과 [Git 고정 revision·행 의견](design/evidence/2026-10-21-git-review.json)은 실제 두 계정 또는 다른 계정의 ACL 조회, 작성 당시 값·원문·commit 보존을 검증한다. [새 검토 화면](screenshots/product-review-2026-10-21/README.md)과 기존 이력 복원 캡처는 별도 원본으로 보존했다.

[현재 캔버스 본문 검색](design/evidence/2026-10-21-search.json)은 제목·한국어 문서·코드·결정 이유를 검색해 화면 밖 대상의 실제 위치로 이동하는 후속 시험이다. 문서함의 권한 있는 문서 제목 검색과 구분하며, 장치별 실행 저장소는 검색하지 않는다.

[장치별 설정·실제 키보드/포인터 편집](design/evidence/2026-10-21-editing.json)과 [Script 변환 중 오프라인 입력 복구·셸 캐시 후속 검증](design/evidence/2026-10-21-scripts-followup.json)은 최초 실행 이후 발견한 오류의 수정 범위를 기록한다. [공통 계약](design/frame-model.md)과 [원본 편집 화면](screenshots/product-editing-2026-10-21/README.md)에서 실제 브라우저 검증과 물리 OS 검증의 경계를 구분한다.

[디자인 후속 실행 근거](design/evidence/2026-10-21-design-followup.json)는 고정 production 웹과 실제 서버·두 계정으로 컴포넌트/중첩/override/detach, 오프라인 원본·슬롯 동시 변경, 변수 복제/이름 변경/삭제·개인 undo를 검증한 2개 경로다. 원본은 `.analysis/product-runs/2026-10-21T06-29-35-358Z-design-87f0ac5b`이며 JSON을 변경 없이 복사했다. GPU 효과·전체 레이아웃·물리 OS 입력 검증을 대신하지 않는다.

[초기 디자인·자산 원시 결과](design/evidence/2026-10-21-design-assets.json)는 실제 OFL 폰트 첨부·검색·FontFace 로드, 한국어 아이콘 검색과 원본/인스턴스·테마 상속의 2개 브라우저 경로다. 당시 Vite 앱 결과와 후속 생산 빌드를 구분하며, 현재 지원은 [프레임 모델](design/frame-model.md)의 범위와 함께 읽는다.

작성 기준: 2026-10-21. 제품명은 가칭이며 조사·설계와 실제 구현·검증 증거를 구분한다.

현재 구현 범위는 [TODO](../TODO.md)의 P0·P1·P2와 기술 검증 전체다. MCP는 2026-10-21 사용자 결정으로 구현과 완료 조건에서 제외하며 CLI·Agent Skills·플러그인 요구는 유지한다. 아래 분석·공식 문서·레퍼런스에 있는 MCP 설명은 과거 관찰 사실이며 현재 제품 요구로 해석하지 않는다. MVP 로드맵은 중간 통과 기준으로 사용한다.

최우선 요구는 **실시간 공동 편집과 셀프호스팅**이다. [TODO](../TODO.md)에서 우선순위를, [Rust 협업 후보 조사](design/realtime-collaboration.md)에서 엔진·서버·배포 조건을 확인한다. 반복 명령은 루트 [Taskfile.yml](../Taskfile.yml)을 사용하고 [AGENTS.md](../AGENTS.md)의 실행 규칙을 따른다.

제품 구현은 Rust의 `crates/wa-core`·`wa-server`·`wa-cli`와 React/TypeScript의 `apps/web`에서 진행한다. 현재 선택과 종전 후보의 차이는 [아키텍처의 구현 결정](design/architecture.md), 소스 실행·Docker Compose·TLS·백업·복원은 [운영 절차](../deploy/README.md)를 확인한다. `task check`는 Rust·웹 검사·테스트·빌드와 문서 검사를 실행하며 실제 협업·복구는 `task e2e`로 별도 검증한다. 실행하지 않은 경로는 완료 근거가 아니다.

현재 [실제 통합 검증 결과](design/evidence/2026-10-21-e2e.json)와 [로드맵의 구현 검증 기록](design/mvp-roadmap.md)은 자체 서버·독립 Yjs 두 client·CLI·세 skill·권한·프로세스 재시작·새 디렉터리 백업 복원의 통과 범위를 기록한다. 두 물리 장치·브라우저 IME·외부 Linux/TLS·전체 TODO의 완료 증거와 구분한다.

추가로 [고정 소스 Linux 자체 운영 결과](design/evidence/2026-10-21-selfhost.json)에서 외부 egress 없는 container 설치·실제 TLS·새 volume 복원과 기존 두 사용자의 재편집을 확인했다. 물리 하드웨어 분리·신규 인간 운영자·오랜 부하 운용과 검증 snapshot 이후의 새 기능은 이 결과에 포함하지 않는다.

[기본 Compose bridge의 호스트 접속 결과](design/evidence/2026-10-21-installation-ingress.json)는 별도 Linux volume·published port에 macOS 브라우저 두 계정과 복사한 실제 CLI가 접속한 5개 경로다. 화면에서 가입·생성·공유·동시 편집, CLI 반영과 인증 자산 바이트/디코드를 확인했다. 고정 image/source와 이후 개발, 일반 bridge와 폐쇄망/TLS의 경계를 [운영 절차](../deploy/README.md#기본-bridge-설치의-macos-브라우저cli-접속)에 기록했다.

[폐쇄망 실제 1시간 TLS·복원 결과](design/evidence/2026-10-21-selfhost-one-hour.json)는 3,600,053ms·713회 양방향 변경, 종료/오류 0과 정지 백업·읽기 전용 archive·새 volume 복원을 확인한 7개 경로다. Linux Chromium 두 계정의 HTTPS 재로그인·동시 편집도 통과했다. 최신 전체 기능·신규 인간 운영자·WAN/부하·다일 운영의 결과로 일반화하지 않는다.

[조직 로그인·관리 화면 결과](design/evidence/2026-10-21-identity.json)는 운영자 소유 Keycloak 26.8.1을 임시로 실행해 실제 브라우저·CLI의 인증·명시적 연결·초대·사용자/공간 관리를 검증한 9개 경로다. [운영 설정](../deploy/README.md#선택-조직-로그인-oidc)과 [관리 화면 캡처](screenshots/product-2026-10-21/06-identity-admin.png)를 함께 확인한다. 기본 자체 계정을 유지하며 운영 IdP의 배포·모든 provider·SSO TLS 검증과 구분한다.

[개인 CLI token 후속 결과](design/evidence/2026-10-21-identity-cli-tokens.json)는 앞선 인증/관리와 순수 조직 계정의 token 발급·목록·폐기·실제 CLI 조회/수정·stdin 개인 저장·활성 연결 회수를 포함한 10개 경로다. [새 화면](screenshots/product-2026-10-21/07-identity-cli-tokens.png)과 로드맵 기록에서 기존 snapshot과 구분한다.

[private 설정 복원 후속 결과](design/evidence/2026-10-21-identity-settings-restore.json)는 11개 경로를 통과했다. 읽기 전용 archive를 새 데이터 디렉터리에 복원한 뒤 OIDC 환경 변수를 넘기지 않고 실제 조직 로그인·기존 두 계정/개인 token의 CLI 재편집·가입/보존 정책 유지까지 확인한다. [운영 이관·업그레이드 절차](../deploy/README.md#업그레이드와-실패-복구)와 각 실행의 고정 artifact·플랫폼 경계를 함께 확인한다.

[운영 보존·복구 결과](design/evidence/2026-10-21-operations.json)는 이력 pruning 후 오프라인 분기의 두 사용자 수렴, 첨부·확장·계정·권한·설정 파일 이관, 원자 migration 실패 rollback과 미래 스키마 DB byte 보존 등 8개 실제 경로다. legacy layout fixture와 과거 binary 실행의 경계를 로드맵에 구분한다.

[실제 이전 binary의 upgrade·복귀 결과](design/evidence/2026-10-21-upgrade-rollback.json)는 보존한 v1 서버/CLI로 만든 데이터를 새 서버로 업그레이드하고 구버전 CLI로 읽고 쓴 뒤, 변환 전 archive를 구버전의 새 저장소에 복원하여 기존 두 계정이 다시 편집한 3개 경로다. 구버전/신버전 binary hash와 변환 전 백업으로 복귀한다는 경계를 기록했다.

[선택 S3·참여자 적용 결과](design/evidence/2026-10-21-s3-peer-applied.json)는 실제 자체 S3와 두 production 브라우저의 적용 회신 지표·첨부 decode·Bundle·고정 snapshot·변조/장애 fallback·새 서버와 새 bucket 복원까지 6개 경로다. [운영 설정](../deploy/README.md#선택-s3-호환-첨부-저장소), [실제 화면](screenshots/product-2026-10-21/08-s3-collaboration.png)과 source/binary/환경 경계를 함께 확인한다.

[HTML·SVG·이미지·Figma JSON 가져오기 결과](design/evidence/2026-10-21-html-svg-import.json)는 실제 로컬 CSS 자산·폰트의 자체 서버 복사와 두 계정 표시, SVG 점 편집, PNG/JPEG·Figma JSON과 localhost 전체·선택 변환을 확인했다. [구현 계약과 원래 요구 대응](design/frame-model.md#htmlsvg이미지figma-json-가져오기--2026-10-21), [화면과 제한](screenshots/product-imports-2026-10-21/README.md)을 함께 읽는다. 원본 JavaScript·브라우저 세션·모든 CSS/SVG/Figma 기능의 재현을 주장하지 않는다.

[CSS 자산 출력·Bundle 후속 결과](design/evidence/2026-10-21-html-assets-portable.json)는 자체 첨부를 내장한 standalone HTML·Tailwind의 실제 PNG 픽셀·FontFace·외부 HTTP 요청 0과 Bundle 재가져오기 후 새 자산 URL·다른 계정 표시, 면적 0축 SVG stroke 보존을 추가 확인했다. 앞선 입력 검증 snapshot과 구분한다.

[데이터 공동 편집 원시 결과](design/evidence/2026-10-21-data-collaboration.json)는 실제 두 계정의 표·CSV·댓글·투표·보드·API 템플릿과 JSON/OpenAPI·PDF 두 페이지·오디오 구간 의견의 2개 브라우저 경로다. [별도 영상 원시 결과](design/evidence/2026-10-21-data-video.json)는 실제 MP4 첨부·디코드·구간 의견·seek를 확인했다. [실행 호스트 원시 결과](design/evidence/2026-10-21-runtime-ui.json)는 실제 PTY 관찰/입력 거부·SQLite 조회/취소·Git·HTTP200의 개인/공유 경계를 확인한 4단계다. 원본 JSON을 변경 없이 복사했고 계정 token·비밀번호·HTTP 비밀 헤더가 없음을 확인했다. 플랫폼·지원 형식과 실행 범위는 [프레임 모델](design/frame-model.md#2026-10-21-구현-데이터미디어검토-오브젝트)에 기록한다.

[확장 원시 결과](design/evidence/2026-10-21-extensions.json)는 두 계정의 실제 renderer·CLI·v1→v2 migration/개인 undo·제거/재설치·viewer 거부, opaque iframe의 DOM/저장소/외부 요청/탐색 차단과 이력/복구까지 4개 브라우저 경로다. [확장 계약](design/cli-and-agent.md#확장-패키지와-renderer-계약)과 함께 읽으며 iframe을 임의 native 프로그램의 OS sandbox로 일반화하지 않는다.

[이력·고정 공유 근거](design/evidence/2026-10-21-review-snapshots.json)와 [공유 GUI 후속 근거](design/evidence/2026-10-21-sharing-ui.json)는 explicit reason/CAS 복원·작성자 보존·개인 undo·불변 generation·다운로드·회수·새 설치 복원을 구분한다. 문서 휴대성은 지원 형식1, 확장 콘텐츠의 명시적 schema migration, 실제 라이브러리·폰트·이미지·CSS URL Bundle 왕복 범위이며 모든 예전/미래 파일 형식을 자동 변환한다는 뜻은 아니다.

[선택 미디어 가공 11경로](design/evidence/2026-10-21-media.json)는 실제 사진의 CPU 배경 제거·806-path SVG·외부 도구가 새로 만든 파일의 CLI 제출·개인 preview·명시적 적용과 두 앱 표시, 개인 undo·중단/실패·권한·압축 이미지 치수 제한·Bundle/snapshot·새 설치 복원을 확인했다. [원본/결과와 화면](screenshots/product-media-2026-10-21/README.md), [선택 설치·비용 경계](../deploy/README.md#선택-미디어-도구-연결)를 함께 확인하며 모든 사진/모델·GPU·OS 지원으로 일반화하지 않는다.

[이미지 보기·코드 참조의 두 브라우저 경로](design/evidence/2026-10-21-image-code-views.json)는 실제 crop 픽셀·원본 좌표 의견·확대·개인 undo·HTML 출력과 두 사용자의 코드 언어/저장소/파일/행·실제 CLI·재열기·경로/credential 거부를 확인했다. [화면](screenshots/product-object-views-2026-10-21/README.md), [공통 계약·언어/renderer 경계](design/frame-model.md#이미지-보기원본-좌표와-코드-참조--2026-10-21)를 함께 읽는다.

[결정·보드·세 템플릿의 실제 결과](design/evidence/2026-10-21-decisions-templates.json)는 두 독립 계정의 이유·담당자·관련 frame·검토 revision·투표·카드 연결과 세 템플릿 각각의 GUI 생성/원문/참조/재열기를 확인한2개 경로다. [실제 화면](screenshots/product-decisions-2026-10-21/README.md)에서 현재 문서의 명시적 검토와 외부 소스 검토 인증의 경계를 구분한다.

[기본 캔버스 표현3경로](design/evidence/2026-10-21-figjam-basics.json)와 [벡터 편집1경로](design/evidence/2026-10-21-vectors.json)는 실제 native pointer·두 앱·원본 SVG/서버 readback으로 펜·도형/연결선 레이블·세 Mermaid·이모지/링크 미디어와 다각형/in-out/점 편집을 검증했다. [기본 표현 화면](screenshots/product-figjam-2026-10-21/README.md)·[벡터 화면](screenshots/product-vectors-2026-10-21/README.md)에서 최초 도구 겹침 실패·수정과 실제 실행 범위를 구분한다.

문서의 물리 하드웨어·WAN·인간 운영자 미검증은 실행 환경의 한계다. 원래 요구에 해당 조건이 없다면 새로운 완료 조건으로 추가하지 않는다. 원격 프리뷰는 독립 Linux VM의 접근 불가능 원본을 실제 proxy로 다룬 경로로 판단하며, 설치 검증은 운영 주체의 인간 여부보다 구현자의 비공개 절차 없이 문서만으로 재현했는지를 확인한다.

[결정 문서 가져오기 후속](design/evidence/2026-10-21-portable-review-followup.json)은 현재 관련ID/connector는 복사 ID로 연결하고 과거 imported 댓글·비공식 plugin namespace는 원문을 보존한 실제 두 앱 경로다. [후속 화면/단위 실패와 수정](screenshots/product-decisions-2026-10-21/README.md#문서-가져오기의-현재-연결과거-의견-후속)은 초기 결정/템플릿 원본과 구분한다. 공식 예약 review의 작성자 정규화는 계속 적용한다.

[08:55 UTC의 통합 후속11경로](design/evidence/2026-10-21-e2e-followup.json)는 새 Rust binary/CLI의 자체 계정·두 Yjs·오프라인·개인 undo·CAS·세 skill·권한 회수·ACK 뒤 SIGKILL·새dir 백업 복원을 재검증했다. 앞선 원본을 유지하며 이 headless 통합 결과를 실제 브라우저/IME·전체 제품 완료로 일반화하지 않는다.

[저장 경계·손상 원본 보존7경로](design/evidence/2026-10-21-storage-integrity.json)는 실제 CLI·두 production 앱의 같은 서버 receipt, 기기/peer 미관측 구분·불변 재생과 현재/빈 CRDT·이력·공유 세대·SQLite 손상의 API/WS/CLI 오류를 확인했다. [원본 화면](screenshots/product-storage-integrity-2026-10-21/README.md)과 [읽기 전용 진단·별도 복원 절차](../deploy/README.md#손상-진단과-원본-보존)를 연결하며 자동 수리·전원 차단 내구성으로 일반화하지 않는다.

[코드 블록 직접 실행 근거](design/evidence/2026-10-21-code-execution.json)의 마지막 GUI 후속은 개인 기록과 공유 사본의 상태 안내·실제 JSON 표시·개인 undo를 재검증했다. 기존11개 프로세스/취소/권한/재시작 경로와 후속1개 UI 경로의 artifact를 구분해 보존한다.

[실제 개발 실행4경로](design/evidence/2026-10-21-dev-smoke.json)는 `task dev`를 별도 API/Vite 포트·새 데이터에서 실행해 UI 로그인/생성/편집·CLI 동일 문서·WebSocket 반영·SIGINT 종료/포트 해제를 확인했다. [개발 화면](screenshots/product-dev-2026-10-21/README.md)과 [설정 방법](../README.md)을 연결하며 기존 production/설치 artifact 검증과 구분한다.

[실제 workflow의 로컬 selfhost CI](design/evidence/2026-10-21-ci-selfhost.json)는 act0.2.89·Linux arm64/Ubuntu24.04에서 setup actions·의존성·자체 설치·완료 marker까지 통과했다. [해당 job의 실제5개 설치 경로](design/evidence/2026-10-21-ci-selfhost-installation.json)와 [source/image/log/marker manifest](design/evidence/2026-10-21-ci-selfhost-manifest.json)를 함께 보존한다. 이어 [최종 product CI](design/evidence/2026-10-21-ci-product.json)가 check·Rust91/웹95/desktop4·생산 build·실제E2E11/CRUD1/충돌4/결정3·엔진 비교·완료 marker를 통과했다. [실패/수리·하위 원시 결과·snapshot manifest](design/evidence/2026-10-21-ci-product-manifest.json)에 파일잠금→문서링크→새 preflight/최종 통과를 구분한다. GitHub hosted 실행·원격 cache/upload와 통과 snapshot 뒤 document.ts 연결판정/BrowserPanel 초점2수정은 포함하지 않는다. CI reference3개 SKIP과 호스트의 실제3개 검사도 별도 근거다. [파일시스템 잠금 진단](design/evidence/2026-10-21-filesystem-locks.json)은 이 Docker Desktop 공유 경로에서의2프로세스 lock 불일치를 native Linux `/tmp`와 대조한 근거이며 제품의 독점 owner 검사를 완화하지 않는다.

[독립 에이전트의 문서 기반 설치 9경로](design/evidence/2026-10-21-installation-operator.json)는 18:22 KST에 시작하여 새 고정 source/image로 운영 문서·실제 CLI 도움말·GUI를 따라 수행했다. 전체 검증 scenario helper 없이 빌드·초기 관리자·CLI/GUI 초대·두 사용자 공유/동시 편집·코드/첨부·정지 tar·빈 새 volume 복원·기존 계정 재편집과 개인 undo를 재현했다. [원본·복원 두 계정 화면](screenshots/product-operator-2026-10-21/README.md)과 [실제 명령·환경 경계](../deploy/README.md#독립-에이전트의-문서-기반-설치-재현)를 연결한다. 같은 Mac의 Docker Linux·독립 브라우저라는 환경을 유지하며 신규 인간 운영자·공개 TLS·장시간 soak의 결과로 일반화하지 않는다.

## 읽는 순서

- [WorkAnything 제품 설명과 AI 브리핑](design/product-brief-for-ai.md) — 제품 소개, 사용자 흐름, 기능 및 검증 범위를 담은 첨부용 Markdown.

[최종 native 통합 패키지·빌드 기록](design/evidence/2026-10-21-release-native-followup.json)은 Rust 93·웹 104·데스크톱 정책 4·외부 창 정책/인자 9개 검사, macOS 패키지와 Linux 생산 이미지 소스 빌드를 연결한다. 같은 패키지의 owner 9경로 뒤 SDK 종료 대기 실패와, 디버거 해제 후 정상 GPU 종료 3회를 함께 보존한다. 이후 [SDK 진단·검증 도구 교정](design/evidence/2026-10-21-desktop-sdk-quit.json) 뒤 같은 패키지의 전체 owner 11경로가 통과했다. 작은 진단에서 간헐 지연 원인은 재현·확정하지 못했으며 이전 설치·CI snapshot의 전체 통과 범위를 최신 소스에 자동 적용하지 않는다.

선택 실행 호스트의 설치·공유·입력 경계는 [BrowserHost](../deploy/browser-host/README.md)와 [Linux X11 창 호스트](../deploy/native-host/README.md)를 따른다. 빌드·정책 검사와 실제 캡처·두 사용자 실행은 각 근거에서 구분한다. [선택 OS 창의 실제 제품 검증](design/native-window-verification.md)은 별도 호스트·현재 Rust/CLI·두 앱의 7단계 통과와 미검증 플랫폼을 기록한다. [45분 실행 실패와 별도 입력 순서 진단](design/evidence/2026-10-21-native-input-order.json)은 원래 실패 원본과 실제 X11의 부분 입력 재현·관측 순서 비교를 보존하며 1시간 통과로 집계하지 않는다.

[Linux 단일 선택 창의 실제1시간](design/evidence/2026-10-21-linux-native-one-hour.json)은3600.056초·CLI/XTest60회·두 앱의 지속 decode·5회 권한 회수와 재부여·양쪽 재접속·오프라인 복구·최종 PNG/호스트 재시작을 통과했다. 메모리 성장과 고정3GiB/SHM1GiB/PID384 한도를 함께 기록하며, 이후 별도로 검증한 [삭제 수명/namespace9경로](design/evidence/2026-10-21-native-window-scope.json)와 이미지 범위를 구분한다.

[별도 10분 메모리 진단](design/evidence/2026-10-21-native-memory.json)은 같은 이미지의 3분·10분 시점에 프로세스별 증가를 분해했다. 검증 도구와 두 UI에 anonymous 증가가 집중됐지만 UI 관측 코드의 영향과 제품 동작은 아직 분리하지 못했다. 진단 도구 실행을 새 제품 기능이나 누수 해결로 보고하지 않는다.

[본문 복사·해시 관측 해제 비교](design/evidence/2026-10-21-native-memory-without-body.json)는 디코드·픽셀·입력·PNG·재시작을 유지한 별도 600초 진단이다. UI 증가가 작아졌지만 남았으며, 검증기 Node heap의 증가도 확인했다. [SDK·DevTools의 소스상 보유 경로](design/evidence/2026-10-21-native-observer-source.json)와 실제 기여 원인을 구분하고 정확한 인과율·제품 개선으로 표현하지 않는다.

1. [제품 정의](design/product.md): 해결할 문제와 실제 작업 흐름.
2. [원문 분석](analysis/article-3997.md): 아이디어의 출처와 해석 범위.
3. [Pen 앱 분석](analysis/pen-app.md): 제공된 앱에서 확인한 구조.
   [Pen 기능별 상세 분석](features/README.md): 드로잉·구조·성능·포맷·발표·공유 21개 기능의 구현과 미확인 범위.
4. [아키텍처](design/architecture.md)와 [프레임 모델](design/frame-model.md): 구현 경계와 데이터 계약.
5. [CLI·에이전트](design/cli-and-agent.md): 사람과 자동화가 함께 쓰는 인터페이스.
6. [MVP 로드맵](design/mvp-roadmap.md): 기술 검증과 완료 기준.

추가 자료: [노드·창 후보 목록](design/canvas-node-catalog.md)에서 프레임의 확장 가능성을 살펴보고, [Rust 레퍼런스 프로젝트](../reference/README.md)에서 실제 코드 구조를 비교한다.

[공통 오브젝트 모델과 확장 구조 조사](research/object-model-and-extensions.md)는 세 레퍼런스의 실제 plugin·widget·문서 모델과 터미널·DB 뷰어의 실행 경계를 비교한다. 공식 SDK 패턴과 후속 실험 후보를 포함하며, 구현·스택 확정 문서는 아니다.

공식 웹 문서 자료는 [Pen 문서 보관](reference/pen-dev/README.md)에 페이지별 요약·출처·수집 기록으로 정리한다. 번들 정적 분석과 웹 문서의 기능 설명은 서로 다른 증거다.

구현 시 [Pen 화면 참고 자료](screenshots/README.md)의 사용자 제공 원본 이미지 11장과 [기능별 분석](features/README.md)을 함께 확인한다. 에디터·대시보드·라이브러리·설정 화면을 보관하며, 앱 직접 실행을 통한 후속 관찰은 [작업 규칙](../AGENTS.md)에 따라 별도 기록한다.

WorkAnything에서 실제 실행한 [제품 브라우저 캡처](screenshots/product-2026-10-21/README.md)와 [3개 브라우저 E2E 결과](design/evidence/2026-10-21-browser-3cases.json)도 별도로 보관한다. headless Chromium의 독립 사용자·오프라인 reload·확장·PTY/DB/Git snapshot 흐름과 후속 계정 관리 화면이며 Pen 원본, 네이티브 데스크톱 셸, 실제 IME와 전체 제품 완료의 증거를 구분한다.

## 근거를 읽는 방법

| 구분 | 뜻 |
| --- | --- |
| 정적 관찰 | 제공된 앱의 파일, 코드, 메타데이터에서 확인 |
| 번들 문서의 계약 | 앱에 포함된 문서가 설명하는 동작; 실행 검증과 다름 |
| 기사 서술 | 원문 저자가 기록한 경험과 주장 |
| 설계 제안 | 사용자 요구를 WorkAnything의 계약으로 구체화한 내용 |
| 미확인 | 런타임, 서버, 복수 사용자 또는 추가 실험이 필요한 부분 |

REA 증거와 대상 해시는 [evidence/](analysis/evidence/)에 보관한다. 추출된 제3자 코드는 로컬 `.analysis/`에만 두며 제품 소스로 사용하지 않는다. 분석의 재현 절차와 범위는 [reproduction.md](analysis/reproduction.md)에 있다.

이 문서 세트의 완료는 제품 구현 완료를 뜻하지 않는다. 기존 Pen 분석은 정적 조사이며, 사용자 제공 캡처도 직접 실행 검증과 구분한다. 후속 역공학에서 앱 실행은 허용하지만, Rust 빌드·실제 협업·CLI 검증은 실제 수행한 결과가 있을 때만 완료로 보고한다.

- [Rust 네이티브 조직 인증·계정 운영](design/rust-native-identity.md) — IdP 전용 Wry·Rust 세션 검증·CLI 토큰·운영 UI·고정 공유와 실기 경계

- [Rust 확장 패키지·오브젝트 관리](design/rust-extensions.md) — native 설치/소유·버전 pin·migration CAS·원문 보존과 검증 경계

- [Rust 문서 대시보드](design/rust-dashboard.md) — 탐색·분류 CAS·부분 undo·개인 최근 기록과 실제 API 검증

- [Rust 코드 참조·개인 파일 검토](design/rust-code-reference.md) — 논리 소스·행·메모리 diff·파일 digest 조건과 명시 snapshot/anchor

- [확장 개인 기기 검토·명시 결과 전달](design/rust-extension-device.md) — 좁은 SDK 제안·owner grant/run·실제4종·회수·원문 비공유

- [Rust 클라이언트의 Linux 셀프호스팅 검증](design/rust-selfhost.md) — 자체 TLS·두 Rust 참여자·개인 자원 경계·정지 백업·새 볼륨 복원

- [Rust Git 탐색과 변경별 의견](design/rust-git-review.md) — 개인 checkout·고정 commit/worktree patch·명시 게시·행 anchor·개인 undo

- [Rust 전체 앱의 Linux GUI 검증](design/rust-linux-gui.md) — 고정 release 5binary·실제 두 프로필·Rust/SQL XTest/IBus·RFD 첨부·TLS DB의 부분 성공과 남은 GUI 경계

[코드·이미지·영상·PDF·오디오 상세 UX 실행](design/object-media-ux-2026-10-23.md)은 실제 입력·손상 복구·두 사용자 의견과 Electron 개인 실행/원본 보기를 추적한다.

[JSON·표·OpenAPI·의사결정·보드 상세 UX](design/object-data-ux-2026-10-23.md)는 깊은 검색·CSV 왕복·두 사용자 변경·좁은 창과 표 헤더 개선의 실제 근거다.

[개인 확장의 실제 브라우저·Electron 평가](design/personal-extensions-ux-2026-10-23.md)는 무로그인 명시 설치·SDK 편집·버전 변환·오프라인·과거 원문 복원과 portable 재설치의 양모드 22단계 근거다.
