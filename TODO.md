# WorkAnything TODO

## 신규 피처 — 모바일 커넥션 (2026-11-16)

[연결 기획](docs/features/mobile-connection/README.md)·[MC TODO](docs/features/mobile-connection/TODO.md)·[Orca/Codex 조사](docs/features/mobile-connection/research.md). 모바일 앱에서 연결 계층을 분리했다. 초기 방식은 PC가 먼저 연결하는 리버스 터널+릴레이이며 사용자에게는 **내 머신 연결** 하나로 제공한다. 실행·저장은 지정한 사용자 머신이 담당한다. **기획만 작성, 구현 미착수.**

- [ ] MC-01~04 공통 계약·여러 머신 식별·페어링/권한·리버스 터널/릴레이·재접속.
- [ ] MC-05~06 문서/첨부 동기화·오프라인 복구·외부 에이전트 원격 작업·중복 실행 방지.
- [ ] MC-07~11 외부망/보안·협업/장애·자체 호스팅·실제 앱 공동 인수·운영/성능.

## 신규 피처 — 모바일 앱 (2026-11-15, 11-16 범위 분리)

[앱 기획](docs/features/mobile-app/README.md)·[MA TODO](docs/features/mobile-app/TODO.md)는 모바일 자체 프로젝트·캔버스 UX·영속 저장·파일 교환·앱 수명·출시를 담당한다. 연결 기능은 위 모바일 커넥션에 의존하며 모바일 자체 작업은 PC 연결 없이 사용한다. 기존 MA 번호의 이전 관계는 상세 TODO에 보존했다. **[MA-01a/01c 공통 경계와 최소 기술 실험](docs/features/mobile-app/implementation.md)을 진행했으며 실기·채택·출시는 미완료다.**

- [ ] MA-01~02·06 플랫폼·로컬 저장/파일 교환·무로그인 모바일 자체 프로젝트·오프라인 편집.
- [ ] MA-08~11 연결 프로젝트/동기화/원격 작업 UI·백그라운드 복귀·선택 푸시·버전 호환.
- [ ] MA-12·16 실제 파일 왕복·iOS/Android·기존 기능 회귀·앱 출시 인수. 연결 통합은 MC 공동 인수 필요.

## 신규 피처 — 로컬 프로젝트 파일 (2026-11-14)

사용자가 선택한 `프로젝트 목록 → 프로젝트 안의 캔버스 목록`과 추가/생성·편집기 복귀를 구현했다. [UX](docs/features/local-project-files/ux.md)·[구현·실행 경계](docs/features/local-project-files/implementation.md)를 따른다. macOS source Electron의 실제 파일·CLI·복원과 단위/협업 회귀를 확인했으며 전체 플랫폼 인수는 미완료다.

프로젝트 하나를 `.wa` SQLite 파일 하나에 저장하고 여러 캔버스를 담는다. 기존 폴더는 `workanything.wa`, 새 파일은 선택 위치를 사용한다. 사본 저장·파일별 세션·논리 폴더·원본 실패 사본 복구·CLI를 구현했으며 기존 개인 저장은 보존한다. 아래 그룹 체크는 전체 인수를 뜻하므로 [LPF 상세 진행](docs/features/local-project-files/TODO.md)의 미실행 범위까지 끝나기 전에는 유지한다.

- [ ] LPF-01~04 프로젝트 전용 저장 형식·writer owner·파일별 세션·공통 명령 라우팅.
- [ ] LPF-05~08 두 생성 방식·열기/닫기·다중 캔버스 자동 저장·실패 복구.
- [ ] LPF-09~13 폴더 논리 연결·사본 저장·기존 데이터 이행·CLI/agent/확장·명시 팀 사본/웹 경계.
- [ ] LPF-14~16 실제 단일 파일 이동/재열기·장애/동시성/성능·플랫폼/기존 협업 회귀 인수.

## 신규 피처 — 프로젝트 폴더·파일 연결 (2026-11-01)

- [x] 좌측 탐색 구현: 홈/캔버스의 폴더 아이콘·트리, 검색·하이어라키 전환, 접기·펼치기와 캔버스 사이드바 너비 조절. 타입 검사와 소스 리뷰를 수행하고 사용자 요청으로 E2E는 생략한다. [실행 인수 잔여](docs/features/project-folders/TODO.md).

- [x] 자동 저장 후속 구현: 입력 후 750ms, 충돌/IME/저장 중 추가 입력 보존. 타입·핵심 단위 테스트만 실행했으며 사용자 요청으로 E2E는 생략했다.

- [x] 구문 강조: 코드 오브젝트·연결 파일·IDE·Markdown 위지윅/Raw에 공통 언어 감지와 지연 파서 로딩 적용. [단위·Electron 검증](docs/features/project-folders/implementation.md)의 실제 언어/화면 범위를 구분한다.

- [x] Markdown 후속 통합: 기존 내부 문서와 파일 문서가 같은 편집기·서식 도구·위지윅/Raw 토글을 사용한다. 모드 전환·undo/redo·파일 저장의 [새 인수 기록](docs/features/project-folders/implementation.md)을 남겼다.

프로젝트에 여러 로컬 폴더를 연결하고 파일을 드래그해 캔버스에 배치한다. 툴바 생성은 기존 내부 저장을 유지하며, 폴더에서 파일을 생성해도 자동 배치하지 않는다. 연결 오브젝트 편집은 실제 원본에 저장하고 외부 변경도 반영한다. [기능 문서](docs/features/project-folders/README.md)·[상세 TODO](docs/features/project-folders/TODO.md). Electron 개인 경로를 구현하고 실제 파일 저장·외부 변경·충돌 복구를 확인했다. [새 구현·실행 기록](docs/features/project-folders/implementation.md)의 범위를 전체 PF·플랫폼·협업 인수와 구분한다.

- [ ] PF-01~04: 다중 폴더·장치별 연결/저장 계약, 폴더 탐색·파일 생성·드래그 배치·원본 보존.
- [ ] PF-05~08: Markdown·텍스트·코드·Mermaid 원본 편집·외부 변경/충돌, 이미지 연결과 HTML 상대 자원·격리 실행.
- [ ] PF-09~12: 삭제/이동·권한·재시작 복구, 명시 공유·이식 경계, 실제 Electron 왕복·플랫폼·기존 기능 회귀 인수.

## 신규 피처 — Unity UI Toolkit 프리뷰 (2026-11-01)

실제 Unity Editor와 연결하는 별도 `unity-ui` 오브젝트를 기획한다. [기능 문서](docs/features/unity-ui-preview/README.md)·[상세 TODO](docs/features/unity-ui-preview/TODO.md)·[조사 근거](docs/features/unity-ui-preview/sources.md). 기존 HTML·IDE·UI 시안과 다른 제품 우선순위는 유지한다. 현재 기획만 작성했으며 구현·실행 인수는 미착수다.

- [ ] UP-01~03: 실제 Editor 렌더 성립·버전/프로토콜·공통 오브젝트/개인 연결 계약 확정.
- [ ] UP-04~08: Editor 패키지·기기 어댑터·React UX·외부 AI/CLI 갱신·무로그인 Electron 개인 흐름 구현/인수.
- [ ] UP-09~11: 명시 스냅샷·라이브 공유·두 사용자 협업·셀프호스팅/복원·성능과 macOS/Linux 검증.
- [ ] UP-12~13: 요소 검사·Play Mode/원격 입력 및 Windows·추가 Unity 버전의 후속 구현/실기.

## 기존 진행 기록

**2026-10-30 오브젝트 직접 조작:** 별도 이동 핸들을 없애고 본문 클릭/드래그·더블 클릭/Enter 조작·Escape 복귀로 통일했다. [직접 조작 구현과 검증](docs/features/panel-simplification/object-direct-interaction-2026-10-30.md)의 웹 범위와 실제 Electron·전문 실행 호스트의 후속 인수를 구분한다.

**2026-10-30 발표·PDF 분리:** 헤더 발표는 바로 시작하며 구성은 보기 메뉴, PDF는 문서 내보내기로 분리했다. 설명·중복 제목·빈 선택 제어를 줄이고 실제 PDF의 발표 순서를 수정했다. [반복 리뷰·검증 범위](docs/features/panel-simplification/presentation-focus-2026-10-30.md)를 따른다. Markdown의 기존 정적 출력 서식과 과거 전체 E2E의 이전 UI 선택자는 후속 정리가 필요하다.

**2026-10-30 헤더·댓글 후속:** 상시 로고/개인 작업/정상 저장 문구와 공유 등의 중복 텍스트를 줄이고 접근성 이름·툴팁을 유지했다. 속성의 의견 입력은 별도 댓글 창·작업물 배지·목록으로 옮겼다. [댓글 UX 구현과 검증 경계](docs/features/panel-simplification/comment-ux-2026-10-30.md)를 전체 다국어 지원이나 실제 다인 협업 인수와 구분한다.

**2026-10-30 후속 UI 결정 반영:** 상시 상·하단 도구 줄을 없애고 왼쪽 플로팅 툴바·작은 줌 컨트롤·헤더 발표 아이콘으로 바꿨다. 속성 패널의 기본/배치/고급 구분, 서식·본문 직접 편집 연결·다중 공통 색상을 구현했다. [후속 구현과 실행 범위](docs/features/panel-simplification/floating-inspector-2026-10-30.md)를 전체 전문 오브젝트 인수와 구분한다.

**2026-10-30 캔버스 내부 간소화:** 새 작업의 패널 기본 접기, 보기·문서 메뉴, 선택 위치의 공통 도구, 검색형 추가 메뉴와 좁은 화면 복귀를 구현했다. [반복 리뷰·실행 기록](docs/features/panel-simplification/implementation-2026-10-30.md)의 프로덕션 웹 회귀 5개·단위 417개를 전체 오브젝트별 UX·Electron·다인 협업 인수와 구분한다. 기존 저장 배치와 기존 미완료 항목은 유지한다.

**2026-10-27 UI 시안 최종 합의:** [독립 피처](docs/features/ui-design-surface/README.md)는 `ui-screen`·카탈로그 재사용에 묶이지 않는 자유 생성, Tailwind CSS 반응형 정본·전체 길이 보기, 요소 선택 후 외부 AI 채팅/CLI 피드백을 우선한다. [design-ui 스킬](skills/design-ui/SKILL.md)을 실제 명령과 연결했다. 앱 내 채팅은 제외하며 상태 변형·일반 자료 혼합 발표/모의 테스트·HTML/IDE 보존을 유지한다. [UDS-01~12](docs/features/ui-design-surface/TODO.md)는 실제 macOS IME까지 구현·인수를 완료했으며 [실행 근거와 플랫폼 한계](docs/features/ui-design-surface/implementation.md)를 구분한다.

- [ ] UDS-01~03 **자유 시안·Tailwind·기기 보기:** 카탈로그에 제한하지 않는 정본·전체 길이/좌표, 같은 Tailwind 반응형 소스의 기기별 보기와 보존 계약을 구현한다.
- [ ] UDS-04~08 **선택 CLI·디자인 스킬·통합 뷰어:** 요소 선택→외부 채팅/CLI 수정·명확한 피드백 반영/undo, 스킬의 요구 질문·스타일 제안, 공통 상태 변형·혼합 발표/모의 상태 테스트를 연결한다. 스킬 초안을 제품 연동 완료로 표시하지 않는다.
- [ ] UDS-09~12 **보존·협업·실제 과제:** 저장/공유/이식·두 사용자 복구·기존 실행/발표 회귀와 인디 아케이드 시안 과제의 실제 인수를 기록한다.

**2026-10-25 디자인 시스템 후속:** [독립 디자인 시스템 오브젝트](docs/features/design-prototyping/design-foundation.md)를 추가했다. YAML frontmatter 토큰+Markdown 프롬프트를 원문 하나에 저장하며, 캔버스 견본·선택 도구의 테마/원문/목업 적용을 제공한다. JSON 토큰 블록 파서·생성은 제거하고 기존 문서·기준표는 보존한다. [새 웹 실행](docs/screenshots/design-system-2026-10-25/README.md)과 두 사용자·Electron·전문 정적 출력 등 [잔여 인수](docs/features/design-prototyping/TODO.md)를 구분한다.

**2026-10-25 UX·디자인 프로토타이핑 개선 기획:** [Stitch 실제 화면 조사](docs/analysis/stitch-ux-2026-10-25/README.md)를 바탕으로 단계별 도구 노출, 디자인 맥락과 참조 자료, 생성 초안·대안 비교·부분 수정, 연결·시연을 [신규 피처](docs/features/design-prototyping/README.md)로 정리했다. [DP-01~31 작업 목록](docs/features/design-prototyping/TODO.md)의 A 기준선·계약을 확정했고, B 시작·검색·일반 스타일·도킹을 구현해 새 웹 4개/Electron 1개 회귀를 통과했다. [B 당시 근거](docs/features/design-prototyping/implementation.md)와 [이후 C~E 구현·남은 인수](docs/features/design-prototyping/cde-implementation.md)를 구분한다. 사용자 지시로 구현을 우선하고 검증은 타입·바뀐 핵심 로직으로 제한한다. 기존 Progressive UI·도킹·HTML·IDE와 과거 완료/미완료 상태는 보존하며 이 기획의 인수로 재사용하지 않는다.

**2026-10-25 HTML 템플릿:** 기존 IDE는 유지하며 별도의 [HTML 화면 오브젝트·Three.js 템플릿](docs/features/html-object.md)을 추가했다. 호스트·키 없이 단일 HTML을 실행하고 코드·실행 제어는 인스펙터에 둔다. 새 테스트·lint·종합 검증은 사용자 요청으로 중단했으며 기존 IDE 근거를 새 오브젝트의 완료로 재사용하지 않는다.

**2026-10-24 신규 피처 분리:** [도킹 레이아웃](docs/features/docking-layout/README.md)을 [캔버스 IDE](docs/features/canvas-ide/README.md)보다 우선한다. 개인 도킹·관리형 파일·정적 실행을 구현하고 새 브라우저/두 사용자/Electron 경로를 검증 중이다. 도킹과 IDE의 전체 인수·전문 도구·별도 설치는 각각 미완료로 추적한다.

**2026-10-24 개인 홈 후속 UX:** 별도 새 개인 캔버스 버튼·생성 모달을 없애고, 개인 작업 홈에 새 캔버스/쇼케이스 썸네일의 원클릭 생성과 기존 문서 그리드를 구현했다. 자동 이름과 생성 후 이름 변경을 사용한다. 이전 초기 진입·목록 검증을 새 그리드 UX의 통과 근거로 재사용하지 않으며 기능 테스트는 사용자에게 맡긴다. [최신 개인 작업 계약](docs/design/react-personal-workspace.md).

**2026-10-24 Progressive UI:** PUI-01~PUI-06의 제품 구현과 새 검증을 [별도 기록](docs/features/progressive-ui/implementation.md)에 추적한다. 실제 설치 버전은 [의존성 기록](docs/features/progressive-ui/dependencies.md), 독립 renderer·성능·화면은 [실행 범위](docs/features/progressive-ui/renderer-validation.md), 별도 Linux 폐쇄망 설치·백업/복원은 [자체 설치 기록](docs/features/progressive-ui/selfhosting-validation.md)을 따른다. 후속 테스트는 사용자가 직접 수행한다. 실제 대상 사용자 과제 관찰(V14)·Windows 실기와 문서에 명시한 미실행 항목은 완료로 표시하지 않는다.

**2026-10-24 표현 개선:** 사용자 요청에 따라 앱 테마와 독립된 시안 스타일·내장 이미지·반응형 레이아웃과 원본/가변 너비 Play를 [표현 계약](docs/features/progressive-ui/presentation.md)에 추가한다. 네 폭의 Chromium 배치와 기존 경로 회귀를 별도 검사하며 모바일 실기·새 표현 필드의 다인 협업·대상 사용자 평가를 이 결과로 완료 처리하지 않는다.

**2026-10-24 명령 정리:** 사용자 요청으로 `verify` 계열 및 전용 검증 준비·수집 태스크를 제거했다. 아래의 해당 명령과 실행 결과는 과거 기록으로 보존하며, 현재 실행 가능한 명령은 루트 Taskfile의 `task --list`를 기준으로 한다. 일반 빌드·테스트·운영 명령은 유지한다.

**2026-10-23 최신 방향:** React/TypeScript 웹 앱과 Electron 데스크톱 앱을 주 클라이언트로 계속 발전시키고 다듬는다. egui/eframe 전체 전환은 과거 계획으로 구분하며 기존 Rust 구현·데이터·설정·실행 명령·검증 기록은 보존한다. [TODO_V2.MD](TODO_V2.MD)의 참여자별 기기 실행·실제 원격 DB 요구는 유지하고 React 경로의 실제 연결을 검증한다.

**2026-10-23 요청 범위의 새 검증:** 아래 LOCAL 11개와 UX·OBJ 55개를 현재 React/Electron 경로에서 구현·평가·개선·재검증했다. [개인 작업 기록](docs/design/react-personal-implementation.md), [오브젝트별 평가와 환경 경계](docs/design/object-ux-2026-10-23.md), [기기 실행·Git·터미널](docs/analysis/react-personal-runtime-verification.md), [개인 확장 22단계](docs/design/personal-extensions-ux-2026-10-23.md)를 근거로 체크한다. 과거 기능 검증이나 아래 132개 집계를 이 완료 판단에 재사용하지 않는다. Windows 실기·원본 미확정 라이브러리와 기록에 명시한 미실행 플랫폼/스크린리더 검증은 후속 상태를 유지한다.

[최종 전체 검사](.analysis/task-runs/workspace-check-20261022T201737Z-765a9799/result.json)는 검사 중 입력 변경 없이 통과했다. 실제 UI/협업/복구 근거는 위 문서에 별도로 연결하며 `check` 성공으로 대체하지 않는다.

**사용자 간 실시간 공동 편집과 셀프호스팅은 P0 필수 지원이다.** 무로그인 개인 작업이 기본 진입이더라도 협업 지원·권한·복구 요구를 축소하지 않는다. 사용자에게 협업 계정 연결을 강제하지 않는다.

**사용자가 이미 가진 모델·구독·에이전트를 추가적인 WorkAnything AI 구독·크레딧·토큰 중개 요금 없이 활용하는 것도 P0 핵심 요구다.** CLI·Agent Skills·플러그인 지원을 통해 기존 환경을 재사용한다. 모델을 새로 구독하거나 별도 API 결제를 설정해야만 자동화할 수 있는 구조를 기본값으로 두지 않는다.

**최종 범위(2026-10-21 사용자 결정):** 이 문서의 P0·P1·P2와 별도 기술 검증 항목 전체를 추적한다. 조건부·검토 항목은 원래 조건과 검증 목적을 유지하며 판단 근거와 실행 결과를 기록한다. MVP 통과는 전체 완료가 아니다. MCP만 이번 구현·완료 조건에서 제외하고 아래 별도 섹션에 이전 항목을 보존한다.

**후속 우선순위(2026-10-21 사용자 답변):** “윈도우는 나중에 해도됩니다”, “원본이 명확한것부터하시죠”에 따라 Windows 실기 검증과 원본 미확정 라이브러리 패키지화는 후속으로 남긴다. 현재 원본이 확인된 shadcn/ui와 Linux/macOS 제품 경로를 우선한다. 이 결정은 해당 요구의 삭제나 미검증 항목의 완료를 뜻하지 않는다.

제품의 중심은 **FigJam처럼 다양한 오브젝트를 놓고 팀원과 함께 편집·공유하는 캔버스**다. UI 디자인 편집은 이 캔버스의 한 오브젝트 영역이며, **플러그인·확장 기능도 필수 제품 요구**다. 필수 오브젝트를 단계적으로 구현하되 모든 종류가 첫 실험부터 완성됐다고 간주하지 않는다.

상태: 제품 workspace 구현 중. 체크박스는 실제 동작과 검증 증거가 있을 때만 완료한다. 문서 작성, 라이브러리 선정, 빌드 성공만으로 협업 기능을 완료 처리하지 않는다. 필수 오브젝트와 추가 후보는 [노드·창 카탈로그](docs/design/canvas-node-catalog.md), 기술 후보는 [실시간 협업 조사](docs/design/realtime-collaboration.md)를 참고한다.

## 신규 피처 — UX·디자인 프로토타이핑 개선 (2026-10-25)

상세 명세·의존성과 인수 기준: [기획서](docs/features/design-prototyping/README.md), [피처 TODO](docs/features/design-prototyping/TODO.md), [조사 근거](docs/features/design-prototyping/sources.md). 아래는 단계별 요약이며 기존 도킹 우선순위와 다른 제품 요구를 대체하지 않는다.

- [x] DP-01~04 **기준선·계약:** 실제 작업 흐름·시안·상태/문맥·부분 적용·개인/공유 데이터와 기존 라이브러리 재사용을 확정한다.
- [ ] DP-05~09 **미니멀 편집기·수동 편집:** 쉬운 시안 시작·선택 도구·패널·일반 스타일 제어·반응형·저장 상태를 개선하고 가림/입력을 평가한다.
- [ ] DP-10~15 **디자인 맥락·생성:** 디자인 규칙·선택 자료/대상·실제 연결·진행 요약·초안 보존·중단/전환/권한 복구를 구현한다.
- [ ] DP-16~19 **대안·부분 수정:** 명시적 복수 안 비교와 범위 제한 수정·충돌 검토·undo, 요구 기반의 디자인 품질 점검을 제공한다.
- [ ] DP-20~24 **연결·시연·이식:** 기존 Play·공통 명령·CLI/skills/plugin을 재사용해 연결 복구·편집 복귀·개인 저장/명시 공유·bundle/버전 호환을 확인한다.
- [ ] DP-25~31 **독립 평가·인수:** 새 회귀·시각/입력·실제 모델·두 사용자·자체 설치·사용자 과제와 개선 후 재평가 근거를 남긴다. 과거 기능 테스트나 문서 작성만으로 완료하지 않는다.

## 신규 피처 — 도킹 레이아웃 우선·IDE 후속 (2026-10-24)

- [ ] DOCK-01~02 **기반(개인·팀 웹 구현):** FlexLayout 0.11.1을 고정하고 세션·도구 슬롯·개인 배치를 분리했다. 다른 프로젝트 선택과 목록 갱신에도 열린 세션을 유지하고 같은 서버/계정의 접근 확인 뒤 복원한다. [새 구현·선정·검증 기록](docs/features/docking-layout/implementation.md).
- [ ] DOCK-03~04 **기본 도킹(개인·팀 웹 구현):** 탭 드래그·합치기·2/4분할·크기 조절과 탐색·레이어·속성 슬롯·활성 문맥을 제공한다. 새 브라우저에서 4분할·교차 편집·사용자 undo·탭 닫기/재열기를 확인했다. 입력 경계 전체 인수는 남는다.
- [ ] DOCK-05~06 **보존·실제 평가(일부 확인):** 개인 배치 복원·손상 방어·좁은 창의 넓은 배치 보존, 개인 Electron 종료/재시작, 실제 두 사용자 배치 독립·동시 수렴·undo·오프라인/재접속·viewer/권한 회수·서버 재시작을 확인했다. 팀 Electron 전체 입력·OS IME·단일/2/4분할 성능 등 전체 인수는 미완료다.
- [ ] DOCK-07~08 **후속 도킹:** 같은 문서의 여러 보기·속성 고정, 기존 도구·확장 패널 수용.
- [ ] IDE-PLAN/SOURCE/PROOF **구현 진행:** 범위·재사용 계약을 확정하고 관리형 파일/CSV/JSON·정적 웹·Three.js/HUD·일반 웹, 두 사용자/CLI/권한/재시작/번들 복원을 [새 근거](docs/features/canvas-ide/validation.md)로 확인했다. [피처 TODO](docs/features/canvas-ide/TODO.md)의 네트워크 완전 차단·입력/성능·별도 설치·언어/디버거/Git/에이전트 통합은 남아 있다. 도킹과 완료 조건을 합치지 않는다.
- [ ] IDE 대표 시연: [Three.js 예제](docs/features/canvas-ide/example-threejs.md)의 문서·코드·CSV·게임·HUD 연결과 일반 웹 대조 예제를 확인한다. 게임은 시연용이며 코어를 게임 전용으로 제한하지 않는다. 예제/문서 작성만으로 구현·검증 완료 처리하지 않는다.

## P0 — 로그인 없는 개인 작업·설정 로그인 (2026-10-23)

상세 계약: [React 개인 작업 요구사항](docs/design/react-personal-workspace.md). 임시 체험이 아닌 지속 가능한 개인 작업 공간이다. 로그인 UI 제거만으로 완료 처리하지 않는다.

- [x] LOCAL-01 **즉시 진입:** 첫 실행에 가입·로그인·서버 설정 없이 빈 개인 캔버스로 진입한다. 기존 개인 사용자는 마지막 작업을 복원하며 재실행마다 빈 문서를 늘리지 않는다.
- [x] LOCAL-02 **개인 저장:** 개인 프로젝트·캔버스·본문·오브젝트·첨부를 계정 없이 생성·저장·재열기·내보내기한다. 데스크톱 로컬 저장 owner와 브라우저 저장소의 지원·보존 범위를 명시한다.
- [x] LOCAL-03 **작업자·공통 계약:** 안정적인 개인 작업자 ID와 저장 영역을 마련한다. CLI·Agent Skills·플러그인도 공통 명령·undo·검증 계약을 사용하며 SQLite 직접 writer나 임의의 협업 계정을 만들지 않는다.
- [x] LOCAL-04 **오프라인·장애:** 협업 서버 없이 개인 작업을 지속한다. 브라우저의 최초 앱 로딩과 재방문 오프라인 지원을 구분하고, 용량 부족·저장소 거부·첨부 실패·종료 시 미저장을 알리며 복구/내보내기 경로를 제공한다.
- [x] LOCAL-05 **설정 로그인:** `설정 → 계정 및 협업`에서 자체 서버 주소·계정·연결 상태를 관리한다. 로그인·취소·실패 후에도 작업 내용·선택·뷰포트·편집 맥락을 유지한다.
- [x] LOCAL-06 **로그인과 공유 분리:** 로그인만으로 개인 문서·첨부·기기 연결을 업로드하거나 저장 위치를 바꾸지 않는다. 팀 문서는 별도 목록에서 연다.
- [x] LOCAL-07 **명시적 팀 공유:** 문서와 대상 서버·프로젝트를 선택해 팀 사본을 만든다. 개인 원본을 보존하고 사본과 원본의 독립성을 표시한다. 본문·첨부 완료 후 성공을 표시하며 실패·재시도·중복 클릭으로 손실·중복 문서가 생기지 않게 한다.
- [x] LOCAL-08 **로그아웃·인증 만료:** 개인 작업은 계속 사용한다. 팀 동기화·접근·공유 실행 제어는 정리하고 미동기화 변경은 계정/서버에 귀속된 복구 영역에 보존한다. 팀 캐시를 개인 문서로 자동 전환하거나 무권한 공개하지 않는다.
- [x] LOCAL-09 **계정·서버 전환:** 캐시·첨부·권한·대기 변경·실행 연결을 서버/계정/문서 경계로 격리한다. 같은 문서 ID나 늦은 응답이 다른 계정에 섞이지 않게 하고 기존 로그인 사용자·캐시의 이행과 복원을 검증한다.
- [x] LOCAL-10 **개인 실행·공유 링크:** 로컬 터미널·DB·에이전트의 기기 연결 권한과 협업 로그인을 분리한다. 공개 읽기 링크는 기존 정책을 유지하고 인증이 필요한 링크는 해당 동작에서 설정 로그인으로 안내하며 개인 진입을 막지 않는다.
- [x] LOCAL-11 **상태와 회귀 검증:** `이 기기에 저장됨`·`팀 서버에 동기화됨`·`저장 실패`를 구분한다. 새 프로필/재실행/오프라인/실패/로그아웃/전환 및 실제 두 사용자 수렴·개인 undo·재접속·권한 회수·서버 재시작을 새 경로에서 검증한다.

## 최우선 UX 후속 — 전체 오브젝트 평가용 캔버스 (2026-10-23)

계획과 완료 기준: [오브젝트 UX 평가·개선](docs/design/object-ux-review.md). 새 격리 캔버스의 35종·74사례와 개별 상세·개인/팀·실제 Electron 검증은 [전후 화면·실행 기록](docs/design/object-ux-2026-10-23.md)에 연결했다. 아래 체크는 **배치 → 평가 → 개선 → 재검증**을 확인한 결과이며, 기능 테스트와 시각/입력 평가를 구분한다. 현재 없는 후보 종류를 구현 완료로 합산하지 않는다.

- [x] UX-ENV-01 **독립 평가 환경:** 테스트 데이터·프로필·저장소·포트를 분리하고 기존 개인/팀 문서를 건드리지 않는 재현 절차를 Taskfile에 연결한다. 한 평가 캔버스에 전체 종류를 구역별로 배치하고 이름/ID로 개별 오브젝트에 이동할 수 있게 한다.
- [x] UX-ENV-02 **목록과 fixture:** 아래 35종 및 주요 변형·설치 확장별 종류를 생성 목록과 대조한다. 기본 크기와 현실적인 한글/영문·긴 제목·본문·데이터·자산을 사용하고 미배치·미지원·실행 불가를 누락하지 않는다.
- [x] UX-ENV-03 **상태·상호작용 평가:** 빈 상태·실제 내용·선택·편집·크기 조절·작은 배율·작은 창·권한·로딩·오류·오프라인·연결 해제를 확인한다. 캔버스 pan/zoom과 내부 스크롤·키 입력의 충돌을 검사한다.
- [x] UX-ENV-04 **문제별 개선 기록:** 오브젝트별 사용자 작업·문제·심각도·재현·전후 캡처·개선안·결과를 남긴다. 기능 테스트 성공과 시각/사용성 평가를 분리하고 P0 데이터 손실·입력 불가, P1 작업 방해, P2 표현 개선 순서로 처리한다.
- [x] UX-ENV-05 **개선 후 검증:** React 웹과 Electron 데스크톱에서 배치·입력·한글 IME·키보드·초점·접근성·읽기 전용·공동 편집·저장/복구를 확인한다. 전체 배치 캡처 외에 종류별 실제 조작 증거를 남긴다. Windows 실기는 기존 후속 범위를 유지한다.

### 캔버스 오브젝트별 개선 TODO

현재 팔레트 31종과 다른 생성 경로 4종이다. 괄호의 kind는 구현 대조용이며 실제 사용자 UI에 노출하라는 요구가 아니다.

- [x] OBJ-01 **포스트잇 (`sticky`):** 생성 직후 입력, 기본 크기, 긴 글·여러 줄, 색 대비와 편집 종료를 평가·개선한다.
- [x] OBJ-02 **텍스트 (`text`):** 제목/본문의 크기·행간·줄바꿈·정렬·내용 맞춤과 배율별 가독성을 평가·개선한다.
- [x] OBJ-03 **도형 (`shape`):** 사각형·타원 각각의 텍스트 정렬·채움·테두리·크기 조절을 평가·개선한다.
- [x] OBJ-04 **Markdown 문서 (`markdown`):** 제목·본문·목록·링크·첨부 이미지, 긴 문서 스크롤과 보기/편집 전환을 평가·개선한다. 2026-10-24 후속으로 [입력 즉시 서식·9종 도구·원문 보존·새 웹/Electron 검증](docs/design/markdown-inline.md)을 완료했다.
- [x] OBJ-05 **코드 (`code`):** 언어·저장소·경로·행 번호·긴 줄·복사·본문 편집과 개인 실행/공유 결과 구분을 평가·개선한다.
- [x] OBJ-06 **Mermaid (`mermaid`):** 원문/렌더 전환·긴 다이어그램·확대·구문 오류·복구와 대표 문법별 가독성을 평가·개선한다.
- [x] OBJ-07 **이미지 (`image`):** URL/첨부·원본 비율·확대·crop·좌표 의견·로딩/실패·원본 열기를 평가·개선한다.
- [x] OBJ-08 **동영상 (`video`):** 크기에 따른 재생 제어·비율·타임코드 의견·개인 재생 상태·로딩/접근 실패를 평가·개선한다.
- [x] OBJ-09 **이모지 (`emoji`):** 선택·교체·크기·베이스라인·작은 배율·여러 이모지 입력을 평가·개선한다.
- [x] OBJ-10 **섹션·묶음 (`section`):** 제목·영역·중첩·자식 선택·묶음 이동·크기 변경·다른 콘텐츠 가림을 평가·개선한다.
- [x] OBJ-11 **터미널 (`terminal`):** 출력·스크롤·입력 초점·복사·크기 변경·관찰자/입력 담당·연결 복구를 평가·개선한다.
- [x] OBJ-12 **DB 테이블 (`database`):** 연결 설정·개인/공유 결과·큰 표·열 조절·SQL·조회/취소·빈 결과/오류를 평가·개선한다. SQLite/MySQL/PostgreSQL 각각의 실제 React 연결 상태를 기록한다.
- [x] OBJ-13 **Git 히스토리 (`git`):** 커밋·브랜치·diff·파일/행 의견·긴 경로와 개인 live/고정 결과 구분을 평가·개선한다.
- [x] OBJ-14 **작업 공간 (`workspace`):** 저장소·checkout/worktree·ref·기기 연결·미연결·실행 상태/결과를 평가·개선한다.
- [x] OBJ-15 **실행 브라우저 (`browser`):** 이동/조작/요소 선택 모드, 초점·입력 담당·확대·가림·연결 단절을 평가·개선한다.
- [x] OBJ-16 **소스 프리뷰 (`preview`):** URL·소스 revision·갱신·오래된 결과·뷰포트·스크롤·정적 캡처를 평가·개선한다.
- [x] OBJ-17 **외부 OS 창 (`native-window`):** 지원 플랫폼의 등록/선택·비율·관찰/제어·창 종료·마지막 캡처와 미지원 안내를 평가·개선한다.
- [x] OBJ-18 **디자인 프레임 (`frame`):** 제목·배경·경계·자식 선택·clip·flex·hug/fill·부모/자식 편집을 평가·개선한다.
- [x] OBJ-19 **Bezier 경로 (`path`):** 점·세그먼트·제어점·열림/닫힘·작은 핸들·선 선택과 배율별 조작을 평가·개선한다.
- [x] OBJ-20 **아이콘 (`icon`):** 검색·선택·교체·크기·색·선 두께와 작은 크기의 선명도를 평가·개선한다.
- [x] OBJ-21 **JSON 트리 (`json`):** 펼치기·검색·깊고 큰 데이터·원문 편집·오류 위치·비교를 평가·개선한다.
- [x] OBJ-22 **JSON Schema (`jsonschema`):** 스키마/예제 연결과 검증 오류의 위치·설명·수정 진입을 평가·개선한다.
- [x] OBJ-23 **표·CSV (`table`):** 셀 편집·행/열 추가·정렬·필터·긴 값·가로/세로 스크롤을 평가·개선한다.
- [x] OBJ-24 **OpenAPI 명세 (`openapi`):** endpoint 탐색·검색·요청/응답 스키마·긴 명세·파싱 오류를 평가·개선한다.
- [x] OBJ-25 **API 요청 (`request`):** 메서드·URL·헤더·본문·응답·개인 인증/공유 템플릿·실행/취소/실패를 평가·개선한다.
- [x] OBJ-26 **PDF (`pdf`):** 페이지 이동·확대·페이지 의견·가로/세로 문서·로딩·손상 파일을 평가·개선한다.
- [x] OBJ-27 **오디오 (`audio`):** 재생·탐색·시간 범위 의견·최소 크기·파일명·미지원 형식을 평가·개선한다.
- [x] OBJ-28 **검토와 의사결정 (`decision`):** 검토 상태·담당자·관련 오브젝트·revision·대안·투표·의견의 정보 순서를 평가·개선한다.
- [x] OBJ-29 **작업 보드 (`board`):** 열·카드·담당자·참조·상태 이동·많은 카드·좁은 크기·빈 열을 평가·개선한다.
- [x] OBJ-30 **Script 생성기 (`script`):** 원본·입력·파생 결과 구분·재생성·오류·취소·고정 변환을 평가·개선한다.
- [x] OBJ-31 **Shader 원본 (`shader`):** 소스·uniform·참조·실시간 결과·오류·애니메이션·정적 캡처를 평가·개선한다.
- [x] OBJ-32 **연결선·화살표 (`connector`):** 끝점·방향·레이블·선택 영역·대상 이동/삭제·겹친 선의 가독성을 평가·개선한다.
- [x] OBJ-33 **컴포넌트 원본 (`component`):** 원본 식별·편집 범위·인스턴스 생성·중첩·변경 전파 표시를 평가·개선한다.
- [x] OBJ-34 **컴포넌트 인스턴스 (`instance`):** 원본 이동·override 표시/복원·detach·누락 원본 안내를 평가·개선한다.
- [x] OBJ-35 **컴포넌트 슬롯 (`slot`):** 빈 영역·내용 삽입/교체·상속/개별 내용·선택 경계를 평가·개선한다.

### 변형·조합·확장·호환성별 개선 TODO

다음은 위 종류에 포함되는 변형 또는 관리 UI다. 독립 캔버스 kind 개수에 중복 합산하지 않는다.

- [x] OBJ-V01 **자유 그리기 (`path`):** 펜 입력·선 굵기·선택·지우기/삭제·undo와 배율별 조작을 평가·개선한다.
- [x] OBJ-V02 **다각형 (`path`):** 생성·점 추가/삭제·닫힘·리사이즈·점 편집 진입을 평가·개선한다.
- [x] OBJ-V03 **Mermaid 표현별 사례:** 흐름도·시퀀스·ERD·상태도·마인드맵·시스템 구성도를 각각 배치하고 성공/미지원/오류와 원문 보존을 기록한다.
- [x] OBJ-V04 **가져오기 결과:** HTML/CSS·Tailwind·SVG·Figma JSON을 각각 배치하고 변환된 frame/text/image/path 등의 계층·편집·누락 안내를 평가·개선한다.
- [x] OBJ-V05 **템플릿 3종:** 기능 검토·API 설계·버그 재현을 각각 배치해 읽는 순서·시작 안내·기본 내용·오브젝트 간 연결을 평가·개선한다.
- [x] OBJ-V06 **스타일·레이아웃:** 단색·linear/radial/angular/mesh·Shader 채움·그림자·blur·blend·flex·첨부 폰트의 조합과 선택/편집 가독성을 평가·개선한다.
- [x] OBJ-V07 **의견·투표:** 독립 kind로 가정하지 않고 부모 오브젝트의 의견 작성/해결·좌표/페이지/시간 anchor·투표 조작을 평가·개선한다. 스레드 답글처럼 현재 없는 기능은 별도 후보로 기록하며 이번 UX 작업으로 구현을 확정하지 않는다.
- [x] OBJ-X01 **커스텀 오브젝트:** 설치한 각 manifest의 `objectTypes`별 개별 행을 평가 목록에 추가해 배치·입력·크기·상태·권한을 검증한다. 미설치/오류/제거/재설치·버전 변경 시 원문 보존과 안내를 평가한다.
- [x] OBJ-M01 **변수 (`variable`):** 관리 패널과 참조 오브젝트에서 타입·기본값·테마값·누락/순환 표시를 평가·개선한다.
- [x] OBJ-M02 **테마 (`theme`):** 관리 패널과 적용 오브젝트에서 축/값 선택·문서/오브젝트 적용·상속을 평가·개선한다.
- [x] OBJ-M03 **폰트 (`font`):** 관리 패널과 텍스트에서 첨부·family·미리보기·누락/실패·대체 표시를 평가·개선한다.
- [x] OBJ-M04 **라이브러리 (`library`):** 관리 패널과 삽입 오브젝트에서 검색·미리보기·연결/독립 삽입·고정 버전·갱신·권한 회수를 평가·개선한다. 원본 미확정 라이브러리의 기존 후속 상태는 유지한다.
- [x] OBJ-M05 **캔버스 정보 (`canvas-info`):** 문서함·설명·발표/팀 정보의 표시·편집을 평가·개선한다. 내부 메타데이터를 빈 카드로 노출하지 않는다.
- [x] OBJ-C01 **기존/알 수 없는 종류:** `html`·`svg`·`ink` 및 legacy `group`·`comment`·`vote` 문서의 표시/대체 안내·원문 보존을 확인한다. 현재 팔레트의 생성 기능으로 오인하지 않는다.
- [x] OBJ-C02 **후보와 현재 범위 대조:** [노드 카탈로그](docs/design/canvas-node-catalog.md)의 후보를 현재 종류·변형·미지원에 매핑한다. 미구현 후보를 평가 완료로 세거나 이번 UX 작업만으로 전용 오브젝트 구현을 확정하지 않는다.

## 구현·검증 진행 — 2026-10-21 과거 기록

이 절의 132개 집계는 당시 요구에 한정한다. 위 2026-10-23 추가 요구와 V2는 포함하지 않으며 현재 전체 완료율로 사용하지 않는다.

2026-10-21 당시 요구는 P0 39개·P1 57개·P2 30개·기술 검증 6개로 총 132개였다. 아래 부분 통과는 해당 그룹 전체 완료가 아니다. [실행 결과 JSON](docs/design/evidence/2026-10-21-e2e.json)은 macOS arm64에서 `task e2e`로 자체 서버·두 독립 Yjs client·실제 Rust CLI를 실행한 11개 통합 경로이며, 원본은 `.analysis/product-runs/2026-10-20T15-48-18-801Z-34a91df1/e2e.json`에 보존한다. 계정·token·원본 문서는 증거에 포함하지 않았다.

| 요구 그룹 | 이번에 실행해 통과한 부분 | 전체 완료 전 남은 검증·구현 |
| --- | --- | --- |
| P0 공동 편집 | 독립 계정·브라우저 저장소·연결을 가진 두 client의 본문·속성 수렴, [충돌 행렬·복구](docs/design/evidence/2026-10-21-conflicts.json), 중복 재전달·개인 undo·CLI 반영, [실제1시간 오프라인/중간 reload/이력 pruning/서버 재시작](docs/design/evidence/2026-10-21-offline-one-hour.json), [100/1000개 지연·트래픽 측정](docs/design/evidence/2026-10-21-sync-performance.json), [4-way 엔진 비교](docs/design/evidence/2026-10-21-engines.json), [실제 Linux OS IME·커서·선택·재접속/회수](docs/design/evidence/2026-10-21-linux-ime.json) | 지원 충돌 규칙과 reload 전 undo 스택 미복구를 명시하며 물리 하드웨어 분리는 실행 환경의 경계로 기록. OS IME는 Linux X11/IBus 범위 |
| P0 셀프호스팅 | 자체 계정·역할·회수·ACK 후 재시작, [고정 Linux 폐쇄망·비root CLI·TLS 90초·새 volume 복원](docs/design/evidence/2026-10-21-selfhost.json), [실제 1시간 TLS·새 volume·두 Linux 브라우저 재편집](docs/design/evidence/2026-10-21-selfhost-one-hour.json), [기본 bridge의 macOS 브라우저/CLI 접속](docs/design/evidence/2026-10-21-installation-ingress.json), [보존 정책·전체 설정/첨부 이관·migration 실패 rollback](docs/design/evidence/2026-10-21-operations.json), [환경 없는 실제 SSO 복원](docs/design/evidence/2026-10-21-identity-settings-restore.json), [선택 자체 S3·첨부/Bundle/snapshot·새 bucket 복원과 실제 참여자 적용 지표](docs/design/evidence/2026-10-21-s3-peer-applied.json), [독립 에이전트의 문서 기반 설치·새 volume 복원](docs/design/evidence/2026-10-21-installation-operator.json) | 각 고정 Linux snapshot과 후속 native 기능 검증을 구분하며 다일/실제 WAN 운용을 주장하지 않음 |
| P0 기존 모델 / P1 CLI | [실제 기존 Codex 대화의 skill·CLI·부분 승인, 두 로컬 모델·확장·이미지·장애·중지·비용 경계](docs/design/evidence/2026-10-21-agents.json), [native owner·닫힌 문서 잠금·조건별 결과 파일](docs/design/evidence/2026-10-21-owner-capabilities.json) | 모든 상용 제공자 계정·native CLI 포맷·Windows 프로세스 트리 등은 미검증 조합으로 명시. macOS arm64의 단일 서버 owner를 검증했으며 CLI 직접 DB writer는 제공하지 않음 |
| P1 캔버스 / 확장 | [두 사용자 데이터·CSV·JSON/OpenAPI·PDF/오디오](docs/design/evidence/2026-10-21-data-collaboration.json), [펜·도형·연결·세 Mermaid·링크 미디어](docs/design/evidence/2026-10-21-figjam-basics.json), [crop·원본 좌표·코드 참조](docs/design/evidence/2026-10-21-image-code-views.json), [확장 renderer·migration·undo·sandbox](docs/design/evidence/2026-10-21-extensions.json), [PTY/DB/Git/HTTP](docs/design/evidence/2026-10-21-runtime-ui.json), [결정/보드/3템플릿](docs/design/evidence/2026-10-21-decisions-templates.json) | 터미널의 남은 플랫폼/연결 복구 조합. 디자인 입출력·요청 라이브러리는 해당 항목에서 별도 추적 |
| P2 / 조건부 기술 검증 | [실제 선택 미디어 가공](docs/design/evidence/2026-10-21-media.json), [효과·Shader](docs/design/evidence/2026-10-21-effects.json), [일반 편집](docs/design/evidence/2026-10-21-editing.json), [이력·고정 공유](docs/design/evidence/2026-10-21-review-snapshots.json), [팀 문서함·발표·실행 근거](docs/design/evidence/2026-10-21-team.json), [Linux 자체 native 창 능력](docs/design/evidence/2026-10-21-linux-native.json) | [대규모·편집 상태·지원 native/web 대표 모델의 실측](docs/design/evidence/2026-10-21-render-performance.json)과 [디버거 없는 정상 macOS 종료3회](docs/design/evidence/2026-10-21-desktop-quit.json)는 완료. OS별 외부 창의 지원 범위·SDK 간헐 종료 지연은 해당 근거의 제한과 구분한다. 독립 운영자의 문서 기반 설치·복원은 별도 고정 snapshot에서 9경로를 통과했으며 이후 source 전체의 검증을 뜻하지 않음 |

후속 정상 macOS 패키지는 [GPU·DPO 정책 검증 3회](docs/design/evidence/2026-10-21-desktop-quit-policy.json), [기존 owner 11경로·일반 성능 observer](docs/design/evidence/2026-10-21-owner-quit-policy.json), [실제 중복 종료 요청과 서버 수명 수리](docs/design/evidence/2026-10-21-desktop-quit-reentry.json)를 통과했다. 이전 SDK·native 종료 실패 원본은 각 근거에 보존하며, 새 종료 검증을 별도 외부 OS 창 장시간 검증으로 확대하지 않는다.

그 뒤 삭제 수리를 포함한 [macOS bc83 패키지의 후속](docs/design/evidence/2026-10-21-desktop-scope-followup.json)에서는 서버·창 정리 뒤 앱 PID가 12초 남는 지연이 SDK·디버거 없는 AppKit 양쪽에서 재발했다. 같은 패키지의 다음 owner 11경로·정상 종료 3회는 통과했으나 제품 코드가 같으므로 간헐 지연을 해결한 것으로 표시하지 않는다.

[현재 문서 저장 확인 수리](docs/design/evidence/2026-10-21-desktop-save-guard.json)는 연결 중·권한 회수의 pending 변경과 조회 오류를 문구 정규식이 놓치던 세 실패를 수정했다. 실제 앱 6경로와 Rust97·웹109·데스크톱13·NativeHost34 검사를 통과했으며, 구조화 상태·확인/취소 분기 검증과 실제 OS 대화상자 조작을 구분한다. native 종료 지연과는 별도 결함이다.

[같은 저장 확인 패키지의 GPU 후속](docs/design/evidence/2026-10-21-desktop-save-guard-gpu.json)은 실제 렌더링·참여자 반영·DPO DB 부재·정상 종료 3회를 확인했다. [최소 Electron 비교](docs/design/evidence/2026-10-21-desktop-quit-control.json)는 별도 진단이며 실제 제품 검증이나 간헐 지연의 해결로 세지 않는다.

[창 연결 수명 후속 9경로](docs/design/evidence/2026-10-21-native-window-scope.json)는 실제 네 창의 캔버스·프로젝트 삭제 후 연결 한도 회복, 호스트 단절·서버 재시작·준비 중 삭제와 백업 복원을 확인했다. 원본 OS 창을 유지하고 설치별 캡처만 정리하며, 이 변경은 앞선 고정 이미지의 장시간 스트리밍 검증과 구분한다.

[별도 10분 메모리 진단](docs/design/evidence/2026-10-21-native-memory.json)은 1시간 시험에서 관측한 증가의 후속 조사다. 3→10분 anonymous 증가의 약 92.8%가 검증 도구와 두 UI 프로세스에 집중됐으며, UI에 함께 실행한 관측 코드의 영향을 분리하지 못했다. 제품 누수나 해결로 단정하지 않고 기존 1시간 통과·메모리 증가 사실을 유지한다.

[본문 관측을 끈 별도 비교](docs/design/evidence/2026-10-21-native-memory-without-body.json)에서도 UI 증가가 남았고 검증기 Node heap 증가를 확인했다. 단일 회차·수신량·초기 버퍼 상태가 달라 제품 개선으로 집계하지 않으며, [검증 SDK의 보유 경로](docs/design/evidence/2026-10-21-native-observer-source.json)도 실측 원인과 구분한다.

자세한 단계 대응과 재현 범위는 [로드맵 구현 검증 기록](docs/design/mvp-roadmap.md)을 따른다. 실제 GitHub workflow는 [로컬 Linux product job](docs/design/evidence/2026-10-21-ci-product.json)과 [selfhost job](docs/design/evidence/2026-10-21-ci-selfhost.json)으로 재현했다. hosted GitHub 실행·원격 cache/upload는 이 결과에 포함하지 않으며 통과 snapshot 이후의 수정은 후속 근거로 구분한다.

## P0 — 가장 먼저 증명할 공동 편집

- [x] **엔진 비교:** Yrs/Yjs, Loro, Automerge와 서버가 변경 순서를 결정하는 방식을 같은 시나리오로 비교하고 선택 이유를 기록한다. 근거: [실행 비교·채택 판단](docs/design/realtime-collaboration.md)과 [4-way 원시 결과](docs/design/evidence/2026-10-21-engines.json). JS/WASM 비교와 기존 Rust/Yrs 제품 E2E를 구분하며 Loro·Automerge native build·OS별 비교는 통과로 일반화하지 않는다.
- [x] **두 장치 동시 편집:** 별도 사용자와 저장소를 가진 두 클라이언트가 같은 캔버스의 프레임과 텍스트를 동시에 편집한다. 근거: [독립 browser context](docs/design/evidence/2026-10-21-browser-3cases.json)와 [독립 인증 Yjs 문서의 속성·본문 동시 변경](docs/design/evidence/2026-10-21-e2e.json). 물리 장치 분리 실행은 하지 않았으며 원래 요구에 없는 추가 완료 조건으로 두지 않는다.
- [x] **프레임 동기화:** 추가·삭제·이동·크기·겹침 순서·그룹 관계가 모든 참여자에게 반영된다. 근거: [기본 UI](docs/design/evidence/2026-10-21-browser-3cases.json)와 [두 브라우저의 속성·부모·순서 충돌 및 복구](docs/design/evidence/2026-10-21-conflicts.json).
- [x] **본문 동시 편집:** Markdown·코드·다이어그램 원문에서 서로 다른 위치와 같은 위치의 동시 입력을 처리한다. 근거: [세 종류의 오프라인 동시 입력·UTF-16·개인 undo·두 앱 수렴](docs/design/evidence/2026-10-21-conflicts.json).
- [x] **한글 입력:** 한글 IME 조합 중 원격 입력이 도착해도 조합·커서·선택을 깨뜨리지 않는다. 근거: [실제 Linux IBus Hangul·OS XTest·세 본문·재접속/권한 회수](docs/design/evidence/2026-10-21-linux-ime.json). 조합 중 수신을 유한 큐에 보관해 최종 native input 뒤 적용하며 두 Y.Text·서버·실제 커서/선택을 확인했다. [입력/한도/복구 계약](docs/design/linux-input-verification.md)을 유지하고 물리 키보드·사람 입력·모든 OS를 검증했다고 확대하지 않는다.
- [x] **참여자 표시:** 커서·선택·편집 상태를 공유하고 퇴장·연결 단절 후 만료한다. 근거: [실제 커서·오브젝트 선택/본문 편집 badge·본문 범위 선택·presence 송신 중단 후 만료·재접속 중복 제거](docs/design/evidence/2026-10-21-conflicts.json).
- [x] **충돌 규칙:** 같은 속성 수정, 그룹 이동, 부모 삭제와 자식 수정, 재정렬 결과를 정의하고 검증한다. 근거: [충돌 행렬 실행](docs/design/evidence/2026-10-21-conflicts.json)과 [규칙·복구 경계](docs/design/realtime-collaboration.md). 순환은 거부하고 로컬 수정 뒤 재접속한다. 삭제는 우선하며 겹친 오프라인 편집은 해당 기기 사본에서 명시적으로 복구한다.
- [x] **연결 복구:** 끊김·재접속·중복 전달 이후 확정된 변경을 잃거나 중복 생성하지 않는다. 근거: [실제 서버 E2E](docs/design/evidence/2026-10-21-e2e.json)와 [브라우저 오프라인·reload](docs/design/evidence/2026-10-21-browser-3cases.json).
- [x] **개인별 undo/redo:** 자신의 변경을 되돌리되 다른 사용자의 무관한 변경은 보존한다. 근거: [실제 서버 undo/redo](docs/design/evidence/2026-10-21-e2e.json)와 [UI 개인 undo](docs/design/evidence/2026-10-21-browser-3cases.json).
- [x] **사람과 에이전트:** CLI 변경도 같은 동기화·검증·작성자 표시를 적용한다. 근거: [CLI 변경→열린 두 client 반영·서버 이력](docs/design/evidence/2026-10-21-e2e.json).
- [x] **저장 상태 구분:** 로컬 저장, 서버 저장, 원격 반영을 서로 다른 상태로 표시한다. 근거: [생산 웹·자체 서버의 IndexedDB 실패·ACK·peer 적용 검증](docs/design/evidence/2026-10-21-sync-performance.json). 기기 트랜잭션 완료, 서버 commit ACK, 참여자 적용 응답을 구분하며 기기 저장 실패를 서버 성공으로 숨기지 않는다.
- [x] **성능 측정:** 입력→원격 표시 p50/p95와 재접속 시간·트래픽을 대표 문서와 네트워크 조건에서 측정하고 목표를 정한다. 근거: [100·1000개 오브젝트, 추가 편도 지연 0·50ms의 실제 브라우저 측정](docs/design/evidence/2026-10-21-sync-performance.json). [목표·방법·환경 경계](docs/design/realtime-collaboration.md)를 함께 기록했다. 물리 WAN·손실망·모바일 측정으로 일반화하지 않는다.

완료 증거: 자체 서버에 연결한 두 장치의 재현 절차, 동시 편집 결과, 재접속 후 문서 비교, 서버 재시작 후 복구 기록. 커서만 움직이거나 한 사람의 화면을 방송하는 데모로 대체하지 않는다.

## P0 — 완전한 셀프호스팅

- [x] **자체 서버:** 관리자가 보유한 Linux 서버에서 문서 동기화와 저장을 운영한다. 근거: [운영자 소유 Docker Linux VM 실행](docs/design/evidence/2026-10-21-selfhost.json).
- [x] **설치 경로:** 버전 고정 이미지와 Docker Compose 설치, 소스 빌드 경로, 필요한 설정을 제공한다. 근거: [고정 context source build와 image ID](docs/design/evidence/2026-10-21-selfhost.json), [설치 절차](deploy/README.md).
- [x] **자체 endpoint:** 데스크톱·CLI·에이전트가 운영자 지정 서버 URL을 사용한다. 근거: [실제 native 로컬 endpoint·명시 서버 URL의 동일 ACL](docs/design/evidence/2026-10-21-owner-capabilities.json), [외부 에이전트의 실제 CLI·기존 모델 연결](docs/design/evidence/2026-10-21-agents.json).
- [x] **외부 서비스 독립:** 핵심 편집·초대·인증·저장에 특정 SaaS 계정, 벤더 ticket issuer, 클라우드 license server가 필요하지 않다. 근거: [external egress 없는 internal network의 인증·공유·편집·저장](docs/design/evidence/2026-10-21-selfhost.json).
- [x] **관리자와 초대:** 자체 계정으로 공간 생성·사용자 초대·접근 회수를 수행한다. 근거: [프로젝트 생성·가입된 자체 계정 공유·회수 UI](docs/design/evidence/2026-10-21-browser-3cases.json). 미가입 사용자에게 메일을 보내는 별도 초대 전송은 이 흐름에 포함하지 않는다.
- [x] **권한:** viewer/editor/admin 역할과 문서별 읽기·쓰기 권한을 서버에서 적용한다. 근거: [viewer 전환·HTTP/WS 거부·active 권한 회수](docs/design/evidence/2026-10-21-e2e.json).
- [x] **영속 저장:** 변경 기록·문서 snapshot·자산을 운영자 저장소에 보관하고 보관 정책을 정한다. 근거: [실제 보존 정책·pruning·현재 CRDT/오래된 receipt/오프라인 분기 유지·새 설치 복원](docs/design/evidence/2026-10-21-operations.json), [자료별 보존 규칙](deploy/README.md#영속-보존-정책).
- [x] **자산 공유:** 같은 설치에서 이미지·첨부를 제공하고 선택적으로 운영자 소유 S3 호환 저장소를 연결한다. 근거: [기본 자산 권한·복원](docs/design/evidence/2026-10-21-e2e.json), [실제 private S3 PUT/GET·두 브라우저 decode·변조/장애 fallback·고정 snapshot/Bundle·새 서버와 bucket 복원](docs/design/evidence/2026-10-21-s3-peer-applied.json). canonical SQLite 사본을 유지하는 hybrid 배치이며 DB 용량 절감·모든 S3 제공자의 호환성을 주장하지 않는다.
- [x] **재시작 내구성:** 저장 성공을 응답한 변경을 프로세스·서버 재시작 뒤 복원한다. 근거: [ACK 후 SIGKILL](docs/design/evidence/2026-10-21-e2e.json), [Linux stop/restart와 재편집](docs/design/evidence/2026-10-21-selfhost.json).
- [x] **백업·복원:** 문서·자산·계정·권한·설정을 새 서버로 복구해 기존 사용자가 다시 편집한다. 근거: [읽기 전용 archive→새 독립 저장소·두 계정 재편집·proxy 운영 파일 export](docs/design/evidence/2026-10-21-operations.json), [private OIDC 설정·개인 token·가입 정책의 실제 로그인 복원](docs/design/evidence/2026-10-21-identity-settings-restore.json), [별도 Linux volume 복원](docs/design/evidence/2026-10-21-selfhost.json). 복원한 실행 호스트 경로는 자동 활성화하지 않는다.
- [x] **업그레이드:** 스키마·프로토콜 호환 범위와 migration·실패 복구 절차를 제공한다. 근거: [원자 migration 실패 rollback·미래 버전 read-only 거부](docs/design/evidence/2026-10-21-operations.json), [실제 보존된 v1 server/CLI→v2·이전 archive를 구버전으로 새dir 복원·기존 두 계정 재편집](docs/design/evidence/2026-10-21-upgrade-rollback.json), [호환 범위·복구 절차](deploy/README.md#업그레이드와-실패-복구). 검증한 두 binary와 macOS arm64 범위를 기록하며 모든 과거 버전·OS로 일반화하지 않는다.
- [x] **운영 상태:** health/readiness, 로그, 연결 수·저장 실패·동기화 지연 지표를 제공한다. 근거: [실제 서버·관리자 metrics 경계](docs/design/evidence/2026-10-21-operations.json), [두 production 브라우저의 sync/update 적용 회신·S3 장애 지표](docs/design/evidence/2026-10-21-s3-peer-applied.json), [DB 저장 실패/rollback 회귀](crates/wa-server/src/metrics.rs), [비밀 없는 고정 오류 분류 회귀](crates/wa-server/src/assets_tests.rs), [운영 방법과 지표 정의](deploy/README.md#상태와-운영-지표). 참여자 지표는 서버 송신부터 문서 적용·두 RAF 뒤 회신까지의 왕복이며 단방향 지연·사람의 읽기 완료와 구분한다.
- [x] **네트워크 배치:** 내부망과 reverse proxy/TLS 구성을 문서화하고 장시간 WebSocket 연결을 확인한다. 근거: [실제 1시간·713회 양방향 변경·종료/오류 0·새 volume 복원](docs/design/evidence/2026-10-21-selfhost-one-hour.json), [기본 bridge의 호스트 브라우저/CLI 접속](docs/design/evidence/2026-10-21-installation-ingress.json), [배치·신뢰·재현 절차](deploy/README.md#고정-소스의-linux-브라우저1시간-연결-재현). 작은 active 내부망 연결의 고정 snapshot 결과이며 다일 운용·WAN 부하·후속 전체 source를 통과했다는 뜻은 아니다.
- [x] **설치 검증:** 새로운 운영자가 문서만 따라 설치하고 두 사용자 협업까지 재현한다. 근거: [독립 에이전트의 문서 기반 실제 9경로](docs/design/evidence/2026-10-21-installation-operator.json). 운영 문서·CLI 도움말·GUI로 source build·관리자·초대/공유·두 사용자 동시 편집·자산·정지 tar 백업·빈 새 volume 복원·기존 계정 재편집/개인 undo를 재현했다. 기존 전체 scenario helper는 호출하지 않았다. 같은 Mac의 Docker Linux·자동화 브라우저이며 신규 인간·공개 TLS·1시간 soak를 이 실행으로 주장하지 않는다.

사용자가 AI 모델을 연결·호출하는 것은 선택이며, 기존 모델을 연결할 수 있는 기능 자체는 필수다. 외부 링크·원격 프리뷰의 접근 가능 여부와 별개로 핵심 공동 편집은 동작해야 한다. Compose의 실제 실행 범위는 위 근거의 고정 snapshot이며 모든 후속 기능이나 설치 환경의 검증은 아니다.

## P0 — 기존 모델 재사용과 추가 AI 구독 없는 연결

- [x] **기존 도구 우선:** 사용자가 이미 쓰는 에이전트·개발 도구의 모델·계정으로 캔버스를 읽고 편집하는 경로를 제공한다.
- [x] **추가 앱 과금 없음:** 기존 모델 연결에 WorkAnything 전용 AI 구독·크레딧 구매·토큰 중개 요금을 요구하지 않는다.
- [x] **CLI:** GUI 없는 조회·변경·내보내기와 구조화된 결과를 기존 에이전트에서 실행하고 확인한다.
- [x] **Agent Skills:** 캔버스 문맥 읽기·기획·디자인·검토 절차를 패키지화해 사용자의 에이전트에서 재사용한다.
- [x] **플러그인 연결:** 새 모델·에이전트·도구 어댑터를 확장으로 등록하고 로컬·자체 서버에서 설치·사용한다.
- [x] **로컬·자가호스팅 모델:** 사용자 지정 endpoint와 모델을 연결해 외부 AI 서비스 없이도 자동화할 수 있는 경로를 검증한다.
- [x] **선택적 API 키:** 사용자가 직접 API를 연결할 수 있게 하되 새 API 키·결제를 기존 도구 연결의 필수 조건으로 요구하지 않는다.
- [x] **비용 경계:** 앱의 추가 AI 비용과 외부 제공자의 기존 구독·한도·API 요금을 구분한다. 기존 구독의 API 포함 여부는 도구별로 확인한다.
- [x] **자동 과금 전환 방지:** 연결 실패·한도 초과·기능 부족 시 다른 유료 API나 모델을 자동 선택하지 않고 현재 상태와 선택지를 알린다.
- [x] **팀원별 선택:** 서로 다른 모델을 쓰는 팀원과 에이전트도 같은 문서·권한·변경 계약으로 협업한다.
- [x] **문맥과 자격증명 분리:** 개인 인증정보를 문서에 저장하지 않고, 모델에 전달할 프레임·파일·선택 범위를 확인할 수 있게 한다.
- [x] **호환성 검증:** 지원 도구·버전·연결 방식·필요 인증·사용량 제한·지원 기능을 기록한다.
- [x] **AI 없이 사용:** 모델 미연결·실행 중지·공급자 장애 상태에서도 수동 편집과 공동 작업은 계속 동작한다.

근거: [실제 두 로컬 모델·확장·실패/중지·문맥·이미지·기존 Codex 대화의 skill/CLI 재사용](docs/design/evidence/2026-10-21-agents.json), [연결 방식별 버전·인증·제한](docs/design/cli-and-agent.md#실제-검증과-참고-범위). 지원한 macOS arm64 조합의 근거이며 모든 상용 계정·구독·OS 호환성을 뜻하지 않는다. 선택 keyEnv는 장치에서만 읽으며 기존 도구 경로에 API 키가 필요하지 않다.

완료 증거: 기존 에이전트/모델을 이용한 캔버스 조회→변경→결과 확인, 로컬 모델 연결, 서로 다른 모델을 쓰는 두 사용자의 동시 작업, 실패 시 유료 경로로 전환되지 않는 동작. 외부 제공자의 이용료·API 요금·호스팅 비용까지 무료라고 표현하지 않는다.

## P1 — 사용할 수 있는 협업 캔버스

- [x] **프로젝트 관리:** 앱과 CLI에서 프로젝트를 생성·조회·이름 변경·삭제하고 프로젝트별 권한과 팀 공유를 같은 계약으로 처리한다. 근거: [실제 두 계정·GUI/CLI 전체CRUD·viewer/접근 회수·실시간 생성 버튼 권한 반영](docs/design/evidence/2026-10-21-project-canvases.json). 삭제는 문서 undo와 별도인 관리자 작업이다.
- [x] **다중 캔버스:** 프로젝트마다 여러 캔버스를 생성·이름 변경·열기·삭제하며, 선택 캔버스와 다른 캔버스의 문서·권한·변경을 일관되게 유지한다. 근거: [서로 다른3문서의 같은ID·빠른 전환·온라인 재조회·다른 문서 revision 불변·삭제 cascade](docs/design/evidence/2026-10-21-project-canvases.json). 삭제된 링크는 오류를 표시하고 다른 문서는 사용자가 명시적으로 연다.
- [x] pan·zoom·선택·다중 선택·이동·크기 변경을 구현한다. 근거: [실제 두 계정·포인터 drag/resize·카메라 pan/zoom·선택·스냅/Alt 해제](docs/design/evidence/2026-10-21-editing.json).
- [x] 프레임 조작과 내부 편집 모드를 구분하고 Escape·키보드 탐색을 제공한다. 근거: [레이어 방향키/Home/End·Space·Enter와 본문 Enter/Escape·폼 입력/nudge 분리](docs/design/evidence/2026-10-21-editing.json).
- [x] 제목·도형·펜·연결선·섹션으로 기능 영역과 관계를 표현한다. 근거: [실제 native pointer25점·획 단위 undo/redo·취소·tap·공유 제목/섹션·도형/연결선](docs/design/evidence/2026-10-21-figjam-basics.json), [원본 화면과 제한](docs/screenshots/product-figjam-2026-10-21/README.md). 물리 펜의 압력·기울기·smoothing은 지원 범위가 아니다.
- [x] 기획서·기획 메모·규칙·인수 조건을 오브젝트로 배치하고 공동 편집한다. 근거: [실제 skill의 Markdown 인수 조건 생성·revision 연결·두 client readback](docs/design/evidence/2026-10-21-e2e.json), [Markdown 본문 동시 편집·개인 undo](docs/design/evidence/2026-10-21-conflicts.json).
- [x] UI 시안·이미지·스크린샷의 배치·확대·crop·좌표 의견을 제공한다. 근거: [실제 두 계정의 crop 픽셀·원본 정규화 좌표·200% 확대·크기 변경·개인 undo·원본 불변·standalone HTML](docs/design/evidence/2026-10-21-image-code-views.json), [화면·범위](docs/screenshots/product-object-views-2026-10-21/README.md). crop은 원본을 바꾸지 않는 보기 설정이며 좌표는 원본 URL·치수·작성 당시 revision에 고정한다.
- [x] 다이어그램의 도형·연결·레이블을 오브젝트로 편집한다. 근거: [두 앱의 사각형/타원 선택·공유 도형/연결선 본문·endpoint 이동에 따른 기하 반영](docs/design/evidence/2026-10-21-figjam-basics.json). 본문은 공통 Y.Text이며 끝점은 stable 오브젝트 ID로 연결한다.
- [x] 코드 블록을 공동 편집하고 언어·저장소·파일·행 참조를 붙인다. 근거: [실제 두 계정 본문·Python/저장소/상대파일12–20행 UI·실제 CLI readback·재열기·장치 경로/인증 URL 거부](docs/design/evidence/2026-10-21-image-code-views.json), [동시 본문·개인 undo](docs/design/evidence/2026-10-21-conflicts.json). 구문 강조는 JS/TS이며 다른 언어는 정확한 언어 표시와 원문/행 번호를 제공한다. 파일 실행·checkout 쓰기를 자동 수행하지 않는다.
- [x] Mermaid 시퀀스·흐름도·상태도 원문과 렌더링을 연결한다. 근거: [실제 flowchart/sequenceDiagram/stateDiagram-v2의 두 브라우저 SVG·잘못된 원문 오류·수정 뒤 복구](docs/design/evidence/2026-10-21-figjam-basics.json), [본문 동시 입력·개인 undo](docs/design/evidence/2026-10-21-conflicts.json). 모든 Mermaid 확장 문법 호환성을 뜻하지 않는다.
- [x] Git 히스토리의 커밋·브랜치·변경 파일·diff를 오브젝트로 배치하고 검토 리비전을 남긴다. 근거: [실제 Git checkout/worktree 단위·실행 호스트의 commit/branch/patch·고정 base/head와 행 의견·다른 계정 조회](docs/design/evidence/2026-10-21-git-review.json). live 조회는 장치/실행 호스트에 머물고 사용자가 명시한 결과만 공유 문서에 고정한다.
- [x] UI 컴포넌트를 캔버스에 배치·조합하고 아래 디자인 편집의 원본·인스턴스·슬롯 계약을 적용한다. 근거: [실제 두 계정의 원본·중첩 인스턴스·override·detach와 슬롯/원본 오프라인 동시 변경](docs/design/evidence/2026-10-21-design-followup.json), [문서 간 UI 라이브러리의 연결·독립 배치](docs/design/evidence/2026-10-21-libraries.json). 정적 디자인 오브젝트이며 원본 React 런타임의 상호작용을 복제한다는 뜻은 아니다.
- [ ] bash·Command Prompt 등 터미널 오브젝트를 지원한다. 실행 호스트·관찰자·입력 담당자·연결 복구를 검증하고 로컬 프로세스·자격 증명을 공유 문서와 분리한다. [실제 Bash PTY·두 사용자·관찰/입력 거부·취소·개인/공유 경계](docs/design/evidence/2026-10-21-runtime-ui.json)는 통과했다. Windows cmd/PowerShell 경로는 코드에 있으나 현재 접근 가능한 Windows 실행 환경이 없어 실제 ConPTY 동작·복구를 검증하지 못했다.
- [x] DB 테이블 뷰어 오브젝트를 지원한다. 테이블·행 조회와 결과 공유 범위를 정하고 실행 호스트·연결 권한·자격 증명을 문서와 분리해 검증한다. 근거: [실제 자체 SQLite 연결·테이블/행·쿼리/취소·명시적 결과 고정](docs/design/evidence/2026-10-21-runtime-ui.json), [읽기 전용·조회 권한·경로/SQL 경계 회귀](crates/wa-server/src/runtime_tests.rs). SQLite 지원이며 모든 DB 드라이버·클라우드 DB 연결로 일반화하지 않는다.
- [x] 링크 이미지·동영상 오브젝트를 배치하고 원본 링크·미리보기·재생 상태를 다룬다. 근거: [실제 URL PNG/MP4의 두 앱 디코드·명시적 원본 링크·기기별 실제 재생/정지·404 표시](docs/design/evidence/2026-10-21-figjam-basics.json). localhost는 각 참여자의 기기를 가리키며 임의 외부 서비스의 인증·CORS·재생 정책은 보장하지 않는다.
- [x] 이모지·포스트잇 오브젝트의 배치·편집·팀 의견 표현을 제공한다. 근거: [실제 이모지👍✨·다른 계정 의견·포스트잇 본문 공유](docs/design/evidence/2026-10-21-figjam-basics.json), [공통 선택/이동/resize](docs/design/evidence/2026-10-21-editing.json).
- [x] 커스텀 오브젝트를 배치하고 플러그인·확장 계약으로 새로운 종류를 추가한다. 근거: [자체 패키지 설치→두 사용자 실제 renderer 편집·CLI·제거/재설치](docs/design/evidence/2026-10-21-extensions.json).
- [x] OpenAPI 명세의 endpoint·요청·응답 구조를 탐색한다. 근거: [실제 OpenAPI3 JSON endpoint/응답 탐색·요청 템플릿 생성](docs/design/evidence/2026-10-21-data-collaboration.json), [로컬 ref·request/response 구조 단위](apps/web/tests/dataObjects.test.ts). YAML·원격 ref·전체 규격 검증은 지원 범위 밖이며 누락을 표시한다.
- [x] 실행 프리뷰에 소스 리비전·접근 가능 여부·오래됨 상태를 표시한다. [실제 두 GUI·CLI·패키지 8경로](docs/design/evidence/2026-10-21-browser-ui.json): 추적 HTML의 loaded DOM marker와 Git HEAD/dirty 지문을 비교하며 metadata만 바꾼 구버전은 stale, 실제 rebuild/reload 뒤 fresh, marker 없으면 unknown, host 종료는 연결 오류와 고정 캡처로 구분했다. 제공자의 자기 보고와 독립된 빌드 증명은 구분한다.
- [x] 일반 checkout과 선택 Git worktree를 작업 공간에 연결한다. 근거: [실제 CLI 일반 checkout binding·readback·공유 문서 불변](docs/design/evidence/2026-10-21-e2e.json), [실제 Git worktree·canonical root 경계 회귀](crates/wa-server/src/runtime_tests.rs), [실행 호스트 GUI 연결](docs/design/evidence/2026-10-21-runtime-ui.json). 기존 worktree 연결이며 자동 생성은 선택 기능으로 구분한다.
- [x] 프레임·요소 댓글에 작성 당시 소스와 해결·재검토 상태를 보존한다. 근거: [실제 작성자·원본/버전 보존·다른 사용자 위조 거부·이력/복원](docs/design/evidence/2026-10-21-review-snapshots.json), [실제 Browser 요소 selector/출처·버전 anchor](docs/design/evidence/2026-10-21-browser-ui.json). 상태는 명시적으로 변경하며 외부 소스 변경을 자동 해결로 표시하지 않는다.
- [x] 결정의 이유·담당자·관련 프레임·검토한 revision을 기록한다. 근거: [실제 두 계정의 이유 본문·담당자·기능 프레임·명시적 revision 기록·상태/작성자·재열기](docs/design/evidence/2026-10-21-decisions-templates.json). 검토 revision은 사용자의 명시적 문서 기준이며 외부 소스 검토를 자동 인증하지 않는다.
- [x] 문서·프레임·코드·결정을 검색하고 대상 위치로 이동한다. 근거: [실제 문서함 제목 검색](docs/design/evidence/2026-10-21-team.json), [현재 캔버스의 한국어 문서·코드 본문·결정 이유·프레임 검색과 화면 밖 대상 이동](docs/design/evidence/2026-10-21-search.json). 현재 캔버스 전체 공유 문자열을 검색하며 장치별 경로·비밀 저장소나 닫힌 모든 캔버스 본문을 통합 색인하지 않는다.
- [x] 문서 저장·복구·형식 migration과 누락 자산 처리를 구현한다. 근거: [실제 저장/reload·오프라인 복구](docs/design/evidence/2026-10-21-browser-3cases.json), [현재 형식·확장 콘텐츠 v1→v2 명시적 migration](docs/design/evidence/2026-10-21-extensions.json), [라이브러리 누락 의존성 거부·복구 사본과 자산 왕복](docs/design/evidence/2026-10-21-libraries.json), [첨부를 포함한 새 설치 복원](docs/design/evidence/2026-10-21-operations.json). 문서/프로토콜·Bundle은 형식1을 지원하고 범위 밖 버전은 거부한다.
- [x] 긴 오프라인 작업의 병합과 충돌 확인을 지원한다. 선택 모델에서 지원하지 못하는 동작은 명시적으로 제한한다. 근거: [실제3600.002초·로컬601/온라인120 입력·중간 reload·이력 pruning·재접속·개인 undo·서버 재시작](docs/design/evidence/2026-10-21-offline-one-hour.json), [삭제·순환 충돌과 명시적 기기 사본 복구](docs/design/evidence/2026-10-21-conflicts.json), [지원 규칙/한계](docs/design/realtime-collaboration.md). reload 전 undo 스택은 복원하지 않으며 reload 후 본인 입력의 undo만 검증했다.

## P1 — 필수 플러그인·확장 기능

- [x] 플러그인 manifest·버전·오브젝트 schema와 migration·호환 범위를 정의한다. 구체적인 SDK·실행 기술은 검증 후 정한다. 근거: [실제 v1→v2 diff/명시적 migration·CLI/GUI·undo](docs/design/evidence/2026-10-21-extensions.json), [형식·호스트 계약과 한계](docs/design/cli-and-agent.md#확장-패키지와-renderer-계약).
- [x] 커스텀 오브젝트의 공유 상태·변경을 공통 mutation·권한·undo 계약으로 처리해 데스크톱·CLI·agent에서 같은 문서를 다룬다. 근거: [두 앱 renderer·CLI 변경·개인 undo가 상대 geometry/제목 보존·viewer SDK 쓰기 거부](docs/design/evidence/2026-10-21-extensions.json), [에이전트와 동일 문서 명령](docs/design/evidence/2026-10-21-e2e.json).
- [x] 플러그인 자산의 저장·공유·백업·복구와 미설치·버전 불일치 시 문서 보존·대체 표시를 제공한다. 근거: [portable 자산 export/reinstall·unknown payload·미설치 fallback](docs/design/evidence/2026-10-21-extensions.json), [자산/패키지 backup·restore 회귀](crates/wa-server/src/plugins_tests.rs), [새 설치 확장 보존](docs/design/evidence/2026-10-21-e2e.json).
- [x] 플러그인의 권한과 실행 경계를 정의한다. 파일·네트워크·프로세스 접근 및 비밀정보를 공유 문서 상태와 분리하고 자체 서버에서도 설치·운영한다. 근거: [실제 opaque renderer의 DOM/저장소/fetch/이미지/탐색 차단](docs/design/evidence/2026-10-21-extensions.json), [권한·자산·nonce/출처·요청 한도](docs/design/cli-and-agent.md#확장-패키지와-renderer-계약). iframe 제한은 OS sandbox나 임의 JS의 CPU 상한을 뜻하지 않는다.

## P1 — 디자인 편집과 입출력

사용자가 적극 지원을 요청한 기능과 [Pen 공식 문서 기능 목록](docs/reference/pen-dev/features.md)을 반영한다. 아래는 WorkAnything의 구현 목표이며 현재 지원을 뜻하지 않는다. 디자인 변경도 P0의 공동 편집·undo·권한·셀프호스팅 규칙을 적용한다.

- [x] **HTML 가져오기:** URL·localhost를 열어 페이지 전체 또는 선택 요소를 편집 가능한 노드로 변환한다. 레이아웃·텍스트·스타일·이미지·폰트의 보존 범위와 누락을 표시한다. 근거: [실제 localhost 전체/선택 변환·두 계정·지원/누락 표시](docs/design/evidence/2026-10-21-html-svg-import.json).
- [x] **로컬 HTML 입력:** 사용자가 지정한 HTML 파일·asset 폴더 입력을 추가 검토한다. 이는 공식 문서의 URL 기반 가져오기보다 넓은 우리 요구다. 검토 후 실제 파일·폴더 입력을 구현했고 [상대 CSS @import/이미지/폰트 첨부와 portable 복원](docs/design/evidence/2026-10-21-html-assets-portable.json)을 검증했다.
- [x] **가져오기와 실행 분리:** 정적 레이어 변환과 live browser 프레임을 구분한다. 변환 결과에 원본 JavaScript 상호작용이 보존된다고 표시하지 않는다. 근거: [정적 변환과 누락 보고](docs/design/evidence/2026-10-21-html-svg-import.json), [별도 실행 브라우저의 실제 입력·세션·캡처](docs/design/evidence/2026-10-21-browser-ui.json).
- [x] **HTML 내보내기:** HTML+CSS와 HTML+Tailwind 출력, standalone 문서 구조·asset 경로·폰트 설정을 제공하고 브라우저에서 확인한다. 근거: [두 출력의 실제 배경 픽셀·크기/위치·FontFace·외부 HTTP 0](docs/design/evidence/2026-10-21-html-assets-portable.json). 지원 CSS의 정적 변환 범위는 프레임 계약을 따른다.
- [x] **컴포넌트:** 원본·인스턴스·중첩 컴포넌트·속성 override·원본 변경 전파·detach를 지원한다. 근거: [두 사용자 실제 원본·중첩·override·detach·개인 undo](docs/design/evidence/2026-10-21-design-followup.json).
- [x] **슬롯:** 컴포넌트의 지정 영역에 인스턴스별 콘텐츠를 넣고, 원본 업데이트와 동시에 편집할 때 보존 규칙을 검증한다. 근거: [두 계정의 실제 오프라인 원본/슬롯 동시 변경·재접속·상대 변경을 보존하는 undo](docs/design/evidence/2026-10-21-design-followup.json).
- [x] **UI 라이브러리:** 컴포넌트·변수·테마의 탐색·삽입·문서 간 import를 지원하고 연결된 참조와 독립 복사를 구분한다. 근거: [실제 두 사용자·다른 프로젝트 source·고정/독립 삽입·폰트/자산·portable 검증](docs/design/evidence/2026-10-21-libraries.json). [공통 문서 계약과 범위](docs/design/frame-model.md)를 따른다.
- [ ] **요청 라이브러리:** shadcn/ui, Solaris, Halo UI, Nitro를 지원 후보로 등록하고 정확한 원본·버전·자산 조건을 확인한 뒤 패키지화한다. 이 네 이름이 Pen 공식 문서에서 모두 내장 번들로 확인된 것은 아니다. 원본이 확인된 [shadcn/ui의 고정 소스·MIT 고지·8개 편집 preset과 실제 설치](docs/design/evidence/2026-10-21-libraries.json)는 제공했다. 이는 디자인 정의이며 원본 React 상호작용 runtime 전체가 아니다. 나머지 세 후보의 원본 확인·패키지화는 [후속 경계](docs/design/frame-model.md)에 남긴다.
- [x] **라이브러리 갱신:** 버전 고정·업데이트 diff·이름 충돌·누락 의존성·경로 재연결을 처리한다. 근거: [revision 고정·명시적 갱신·소비자 override 보존·namespace 충돌·누락 거부·원본 위치 변경·권한 회수](docs/design/evidence/2026-10-21-libraries.json). 원본에서 제거된 정의는 복구 사본으로 표시하며 자동 갱신하지 않는다.
- [x] **변수:** Color·Number·String·Boolean, 속성 바인딩·alias·이름 변경·복제·삭제를 지원한다. 근거: [타입·별칭·다중 테마](docs/design/evidence/2026-10-21-css-tokens.json), [고유 ID·이름 복제와 독립 편집, 이름/제목의 원자적 undo·redo, 삭제 시 누락 표시와 같은 ID 복구](docs/design/evidence/2026-10-21-design-followup.json).
- [x] **테마:** light/dark와 추가 테마 축, 프레임별 선택과 하위 상속을 제공한다. 근거: [두 계정의 문서 dark/원본 프레임 light 선택·하위 본문 실제 색상](docs/design/evidence/2026-10-21-design-followup.json), [추가 density 축·CSS 왕복](docs/design/evidence/2026-10-21-css-tokens.json), [다축 부모 상속·자식 override 단위 회귀](apps/web/tests/design.test.ts). 문서·프레임 선택과 상속을 지원하며 모든 외부 UI 테마 시스템의 자동 변환을 주장하지 않는다.
- [x] **코드 토큰 연결:** CSS custom properties와 디자인 변수의 가져오기·내보내기·diff를 지원한다. 근거: [두 사용자·실제 CSS 파서/렌더러·파일 출력·부분 적용·동시 변경 거부](docs/design/evidence/2026-10-21-css-tokens.json). 명시적 import/export만 제공하고 자동 파일 감시·양방향 쓰기는 하지 않는다. 지원 선택자·테마·단위 문자열·누락 참조의 범위는 [변수 계약](docs/design/frame-model.md)에 기록했다.
- [x] **기본 그라디언트:** Linear·Radial, color stop·opacity·방향·크기를 편집하고 렌더링·직렬화·export 결과를 검증한다. 근거: [실제 size·타원 회전·stop alpha·공통 SVG·두 앱 픽셀·정적 export](docs/design/evidence/2026-10-21-effects.json).
- [x] **레이아웃:** horizontal/vertical flex, gap·padding·alignment, Hug/Fill/fixed, absolute child와 clipping을 구현한다. 근거: [실제 두 사용자·30정렬 조합·Hug/Fill/fixed·free/absolute·clip·개인 undo](docs/design/evidence/2026-10-21-layout-raster.json).
- [x] **도형·경로:** 사각형·타원·다각형·베지어 경로와 점·세그먼트 편집을 제공한다. 근거: [실제 두 앱의 사각형/타원](docs/design/evidence/2026-10-21-figjam-basics.json), [GUI5점 생성·닫힘·동시 in/out·실제 cubic 좌표·점 추가/상대 삭제·reload](docs/design/evidence/2026-10-21-vectors.json), [가져온 SVG 점 편집](docs/design/evidence/2026-10-21-html-assets-portable.json). boolean/path topology·원본 arc parameter 편집은 포함하지 않는다.
- [x] **텍스트·아이콘:** 폰트 검색·사용자 폰트·아이콘 검색과 상대 자산 참조를 제공한다. 근거: [실제 OFL TTF 첨부·FontFace 로드·폰트 검색/적용·한국어 아이콘 검색](docs/design/evidence/2026-10-21-design-assets.json), [상대 HTML/CSS 폰트 자산과 portable 왕복](docs/design/evidence/2026-10-21-html-assets-portable.json). 12개 Lucide 아이콘과 설치/첨부한 폰트 이름을 검색하며 임의 상용 폰트를 자동 배포하지 않는다.
- [x] **스타일:** 다중 fill, opacity·blend mode, stroke 정렬, shadow·blur를 지원한다. 근거: [실제 웹/macOS 다중 fill 합성·3종 stroke align·opacity/multiply/shadow/blur 픽셀 비교](docs/design/evidence/2026-10-21-effects.json). CSS 사각형과 SVG 경로의 표현 경계, 고정 캡처 범위는 [효과 계약](docs/features/effects.md)에 구분한다.
- [x] **기본 import/export:** PNG·JPEG·SVG 가져오기, SVG 구조 편집, PNG·JPEG·WebP·PDF 내보내기와 선택 영역·배율·복수 파일 출력을 제공한다. 근거: [실제 PNG/JPEG 입력·SVG arc/다중 subpath·stable 점 편집·다른 참여자/첨부/Bundle](docs/design/evidence/2026-10-21-html-assets-portable.json), [최종 출력 5경로·선택/0.5×/2×/alpha·ZIP/PDF·Hug/Fill·동시 변경 고정·명시 재다운로드·상한](docs/design/evidence/2026-10-21-layout-raster.json). SVG 복합 winding·원래 arc 파라미터·고급 filter/paint/mask 완전 보존과 편집 가능한 PDF 출력은 지원으로 일반화하지 않으며 변환 누락을 표시한다.
- [x] **Figma 가져오기:** 파일·레이어의 변환 범위를 정하고 누락·대체·수동 보완 사항을 보고한다. 근거: [실제 REST 파일/선택 레이어 JSON·편집 가능한 노드·누락 경고](docs/design/evidence/2026-10-21-html-assets-portable.json). `.fig` 바이너리나 Figma 원본 컴포넌트 실행은 지원하지 않는다.
- [x] **에이전트 코드 생성:** 디자인→코드와 기존 코드→디자인 변경을 diff로 검토하고 부분 적용한다. 직접 HTML export와 별도 경로로 관리한다. 근거: [실제 Qwen 코드 생성·Node 문법 검사·역방향 제목 제안·부분 승인](docs/design/evidence/2026-10-21-agents.json). 생성 코드의 실행 의미나 임의 앱 완성을 보장하지 않는다.

## P1 — CLI·에이전트와 개발 경험

- [x] GUI 없는 CLI의 생성·조회·배치 변경·JSON 내보내기를 구현한다. 근거: [실제 headless CLI·batch·JSON export](docs/design/evidence/2026-10-21-e2e.json)와 [폐쇄망 Linux container CLI](docs/design/evidence/2026-10-21-selfhost.json).
- [x] 안정된 ID, JSON 결과, 오류 코드, idempotency key, 사전 조건을 제공한다. 근거: [실제 CLI/CAS/중복 재전달](docs/design/evidence/2026-10-21-e2e.json), crates/wa-cli/tests/contract.rs 및 [승인·원자 receipt](docs/design/evidence/2026-10-21-agents.json).
- [x] 열린 문서는 로컬 owner에 전달하고 닫힌 문서는 독점 lock으로 편집한다. 근거: [실제 열린 앱 전달·WebSocket0개에서 두 CLI 경합·동일 data-dir의 다른 서버 거부](docs/design/evidence/2026-10-21-owner-capabilities.json). 상시 서버가 문서 열림과 무관하게 OS lock 아래 유일하게 저장하며 별도 DB writer를 만들지 않는다.
- [x] 로컬 owner와 협업 서버를 구분하고 재시도·오프라인 결과를 설명한다. 근거: [인증 전 instance 확인·두 전달 경로 권한 회수·owner 죽음/재시작·오프라인 쓰기 실패](docs/design/evidence/2026-10-21-owner-capabilities.json), [재시도 계약](docs/design/cli-and-agent.md). CLI는 직접 DB 저장·자동 재전달을 하지 않는다.
- [x] 에이전트가 필요한 프레임·소스·미해결 의견만 읽는 문맥 조회를 제공한다. 근거: [선택 subtree·라이브러리/폰트/변수 의존성·읽기 전용 경계](docs/design/evidence/2026-10-21-agents.json), 실제 CLI context 필터와 contract 테스트. CRDT state·개인 경로·비밀정보를 제외한다.
- [x] `plan-feature`, `review-frame`, `link-workspace` skill을 실제 CLI로 검증한다. 근거: [통합 실행 결과](docs/design/evidence/2026-10-21-e2e.json)의 세 skill 실제 CLI 절차. 특정 외부 모델 제공자의 호환성 완료는 뜻하지 않는다.
- [x] 빌드·테스트·개발 실행·서버 운영·배포를 루트 Taskfile로 제공한다. 근거: [전체 task check·Rust91/웹95/데스크톱 정책4·build/문서/레퍼런스3](docs/design/evidence/2026-10-21-check.json), [실제 task dev·UI/CLI/WebSocket·정상 정리](docs/design/evidence/2026-10-21-dev-smoke.json), [문서만 따른 자체 설치·복원](docs/design/evidence/2026-10-21-installation-operator.json). 실제 협업·네이티브·CI 검증은 각각 별도 근거다.
- [x] 협업·셀프호스팅 end-to-end 검증을 Taskfile과 CI에서 재현한다. 근거: [실제 act/Linux GitHub workflow product job의 check·E2E11·CRUD1·충돌4·결정3·엔진 비교·완료 marker](docs/design/evidence/2026-10-21-ci-product.json), [같은 workflow selfhost job의 Linux 설치·TLS90초·새 volume 복원](docs/design/evidence/2026-10-21-ci-selfhost.json), [snapshot/실패·수리/참조 SKIP/후속 수정 경계](docs/design/evidence/2026-10-21-ci-product-manifest.json). hosted GitHub·원격 cache/upload는 실행하지 않았고, 이후 document.ts 연결판정·BrowserPanel pointer focus 수정은 이CI 통과에 포함하지 않는다.

## P2 — 더 나은 팀 작업

- [x] 발표자 따라가기, 프레임별 링크, 검토 순서를 제공한다. 근거: [실제 두 사용자·공통 순서/개인 undo·빠른 카메라 마지막값·view 링크](docs/design/evidence/2026-10-21-team.json). 카메라는 ephemeral이며 보기 링크는 프로젝트 ACL을 대체하지 않는다.
- [x] 시안과 실행 화면을 나란히 또는 겹쳐 비교한다. 근거: [실제 브라우저 캡처 자산·출처/시점·불투명도 비교](docs/design/evidence/2026-10-21-team.json). 명시적 고정 캡처이며 현재 실행이나 소스 최신성을 추정하지 않는다.
- [x] diff·패치 뷰와 변경별 의견을 제공한다. 근거: [JSON Patch 경로·이전/이후 값·대상·문서 revision·상대 변경 보존/개인 undo](docs/design/evidence/2026-10-21-json-change-review.json), [실제 Git unified diff의 파일·추가/삭제 행·고정 commit 의견](docs/design/evidence/2026-10-21-git-review.json). 바이너리 변경은 행을 만들지 않고 오브젝트 의견으로 검토한다.
- [x] API 요청 템플릿과 선택적으로 공유하는 결과 snapshot을 제공한다. 근거: [OpenAPI→실제 요청 템플릿](docs/design/evidence/2026-10-21-data-collaboration.json), [실제 HTTP200·장치 비밀정보 비공유·검토한 본문만 고정](docs/design/evidence/2026-10-21-runtime-ui.json). 서버 운영자가 허용한 host 실행이며 일반 참여자의 임의 네트워크 권한을 부여하지 않는다.
- [x] JSON 트리·응답 비교·스키마 검증 뷰를 제공한다. 근거: [실제 JSON 뷰·응답 /count Patch·Schema 서버 검증 오류](docs/design/evidence/2026-10-21-data-collaboration.json), [파서/로컬 참조·diff 회귀](apps/web/tests/dataObjects.test.ts). 원문 변경 뒤 검증 결과는 오래됨으로 표시한다.
- [x] 표·CSV·샘플 데이터를 정렬·필터·편집한다. 근거: [실제 두 사용자 셀 편집·CSV 내려받기/새 표 왕복·의견 undo](docs/design/evidence/2026-10-21-data-collaboration.json), [한글·따옴표·개행·중복 열과 정렬/필터 단위](apps/web/tests/dataObjects.test.ts). 정렬·검색은 개인 파생 뷰이고 수식/Excel 호환 편집기는 아니다.
- [x] PDF 페이지, 영상·오디오 구간과 타임코드 의견을 지원한다. 근거: [실제 두 페이지 PDF pixel·페이지 의견·PCM WAV decode/구간/seek](docs/design/evidence/2026-10-21-data-collaboration.json), [실제 MP4 decode·영상 구간 의견/seek](docs/design/evidence/2026-10-21-data-video.json). 전체 코덱·PDF 양식·원격 URL CORS 호환성을 일반화하지 않는다.
- [x] 테스트 시나리오·CI 결과·로그 구간을 검토 대상과 연결한다. 근거: [실제 Node 테스트 pass/fail/timeout·0600 보고서·로그 SHA·선택 행·소스/Git/문서 revision/대상/의견·두 앱 반영](docs/design/evidence/2026-10-21-team.json). 사용자 실행 근거이며 원격 CI 계정 자동 연동·서버 실행 인증을 주장하지 않는다.
- [x] 에이전트의 진행·취소·실제 변경·검증 결과를 카드로 표시한다. 근거: [실제 진행·중지·실패·diff·검증 결과 화면](docs/design/evidence/2026-10-21-agents.json).
- [x] 작업 보드·담당자·의사결정·투표를 기능 캔버스에 연결한다. 근거: [실제 두 계정의 서로 다른 투표·결정 참조 카드·담당자·참여자 이동·서버 readback](docs/design/evidence/2026-10-21-decisions-templates.json), [화면과 범위](docs/screenshots/product-decisions-2026-10-21/README.md).
- [x] 기능 검토·API 설계·버그 재현용 캔버스 템플릿을 제공한다. 근거: [각 템플릿의 실제 GUI 생성·section/자식 종류·초기 원문·관련ID·동료 수정과 작성자 재열기](docs/design/evidence/2026-10-21-decisions-templates.json). 빈 작업·계약·표의 시작 틀이며 실제 제품 명세나 외부 API 실행을 자동 작성하지 않는다.
- [x] 버전 이력·복원·작성 주체·변경 이유를 확인한다. 근거: [실제 CLI/GUI 이력·reason/CAS·새 CRDT 복원·개인 undo·서버 재시작/새 설치 복구](docs/design/evidence/2026-10-21-review-snapshots.json), [읽을 수 있는 변경별 요약과 작성자](docs/design/evidence/2026-10-21-sharing-ui.json). 보존 정책에 따라 남은 이력을 복원하며 버전 전체를 무기한 보관하지 않는다.
- [x] 대규모 캔버스의 화면 밖 프레임과 비활성 실행물을 가볍게 표시한다. 근거: [실제5,000개·중첩200개·두 사용자·VM/GPU중단/복원·CM조합/선택/스크롤·개인요청초안](docs/design/evidence/2026-10-21-render-performance.json). 명시 편집 패널과 현재 편집 상태는 유지하며 서버의 PTY/browser host를 화면 밖이라는 이유로 종료하지 않는다.
- [x] 키보드 사용·스크린리더·고대비·한글 가독성을 개선한다. 근거: [한국어 접근성 이름·region/listbox/option·선택 알림·키보드 초점·고대비와 forced-colors](docs/design/evidence/2026-10-21-editing.json). 실제 VoiceOver/NVDA 음성 실행이나 WCAG 전체 인증은 수행하지 않았다.
- [x] 조직 OIDC/SSO와 운영자용 사용자·공간 관리 화면을 추가한다. 근거: [자체 Keycloak·실제 브라우저/CLI의 9개 경로](docs/design/evidence/2026-10-21-identity.json), [개인 CLI token 후속 10개 경로](docs/design/evidence/2026-10-21-identity-cli-tokens.json), [최종 관리 화면](docs/screenshots/product-2026-10-21/07-identity-cli-tokens.png). 선택 OIDC와 자체 계정·초대 가입·명시적 연결·세션 회수·가입 정책·사용자 상태·프로젝트 역할 변경 및 순수 조직 계정의 개인 CLI token 발급·목록·폐기·실제 문서 변경을 검증했다. 운영용 IdP 구축과 모든 provider/OS를 통과했다는 뜻은 아니다.

## P2 — 공식 문서에서 확인한 확장 기능

- [x] **고급 그라디언트:** Angular·Mesh, mesh 점 위치·색 편집을 구현하고 다른 renderer·HTML export에서의 지원 차이를 표시한다. 근거: [실제 쌍선형 Mesh·두 사용자 점 위치/색·개인 undo·native/web RGBA·유한 HTML/PDF 출력](docs/design/evidence/2026-10-21-effects.json), [기본 Angular·0도·±360도·정수 중심/반경의 GLSL 수리와 실제 GPU 회귀](docs/design/evidence/2026-10-21-desktop-gpu-quit.json). Bezier mesh handles와 Pen/Skia 동일 보간을 주장하지 않는다.
- [x] **Code on Canvas:** 입력을 받아 노드를 생성하는 Script node, typed input controls, 변경 시 재생성·오류 표시·일반 레이어 변환을 제공한다. 근거: [실제 QuickJS/WASM·두 사용자·5타입 입력·오프라인·HTML·레이어 전환](docs/design/evidence/2026-10-21-scripts.json). 지원 노드·스타일과 자원 한도는 [Script 계약](docs/design/frame-model.md)에 명시한다.
- [x] **Script 협업:** 원문·입력은 공유하고 생성 결과는 파생 상태로 다루며, 결정성·자원 제한·undo 범위를 검증한다. 근거: [실제 무한 루프·메모리·재귀 제한·독립 입력 병합·개인 undo·일반 레이어 전환/복원](docs/design/evidence/2026-10-21-scripts.json). 문서 API·네트워크·프로세스 접근은 Script VM에 제공하지 않는다.
- [x] **Shader fill/effect:** time·pointer·변수 입력과 snapshot·export 동작을 검증한다. 근거: [실제 제한 GLSL·typed 입력·인증 이미지/첨부 폰트·상속 theme·적용 프레임 고정·실패/복구·HTML/PDF/ZIP](docs/design/evidence/2026-10-21-effects.json), [화면](docs/screenshots/product-effects-2026-10-21/README.md). 자원 상한·원문/개인 파생 이미지·과거 캡처와 미지원 입력은 [Shader 계약](docs/features/shaders.md)에 명시한다.
- [ ] **2026-10-24 React Shader 후속:** 사용자 결정으로 고정 개수·FPS·크기·작성 제한을 제거하고 원본 미리보기를 직접 canvas 갱신으로 변경했다. [현재 계약](docs/features/shaders.md#현재-react-구현--2026-10-24)을 따르며, 과거 검증을 새 경로의 완료 근거로 재사용하지 않는다. 화면·실측 성능 검증은 사용자가 직접 진행한다.
- [x] **미디어 가공:** 배경 제거·벡터화·생성 공급자를 선택 기능으로 연결한다. 없어도 핵심 편집은 동작한다. 근거: [실제 사진 rembg/u2netp·806-path vtracer·외부 도구 신규 생성 파일/CLI·두 앱·승인/개인 undo·중단/권한/Bundle/새 설치 복원 11경로](docs/design/evidence/2026-10-21-media.json), [원본·결과·화면](docs/screenshots/product-media-2026-10-21/README.md). 선택 CPU 환경과 기존 외부 도구를 사용하며 필수 키·AI 중개·유료 fallback을 만들지 않는다. 모델 미설치·실패 후에도 수동 협업을 검사했다. 사진/모델·플랫폼 한계는 [계약](docs/design/frame-model.md#선택-미디어-가공과-외부-생성-도구--2026-10-21)에 기록한다.
- [x] **Live browser:** device preset·zoom·scroll·screenshot과 페이지/요소 선택을 캔버스에서 다룬다. [실제 8경로](docs/design/evidence/2026-10-21-browser-ui.json)와 [화면](docs/screenshots/product-browser-2026-10-21/README.md): phone390×844·zoom150%·scroll·pick·PNG·HTML/PDF/ZIP·macOS 셸125%/clip/가림/hit test를 확인했다. 사용자 간 실제 세션 공유는 아래 별도 계약·측정으로 추적한다.
- [x] **문서 대시보드:** 최근 문서·초안·디자인 시스템, grid/list·정렬·복수 선택과 복구 상태를 제공한다. 근거: [실제 GUI/모바일·문서별 CAS 분류/되돌리기·서버 ACL 최근 ID·CRDT 색인 재생성](docs/design/evidence/2026-10-21-team.json). 복구 표시는 이 기기의 마지막 확인이며 현재 상태는 열어 다시 검증한다.
- [x] **문서 휴대성:** schema version·migration, 라이브러리·폰트·이미지 의존성 및 portable bundle을 검증한다. 근거: [실제 라이브러리 mapping·PNG·FontFace·ZIP 왕복 후 재연결](docs/design/evidence/2026-10-21-libraries.json), [CSS 내 첨부·폰트의 Bundle URL 복원](docs/design/evidence/2026-10-21-html-assets-portable.json), [확장 콘텐츠 schema1→2 명시적 migration·원문/자산 portable 재설치](docs/design/evidence/2026-10-21-extensions.json), [현재 결정/connector 참조 재연결과 과거 imported 댓글·비공식 plugin review 원문 보존](docs/design/evidence/2026-10-21-portable-review-followup.json). 지원 문서/프로토콜·Bundle 형식은1이며 미지원 버전을 자동 변환하거나 알 수 없는 plugin payload를 재해석하지 않는다. 공식 예약 review의 외부 작성자 정규화는 유지한다.
- [x] **스냅샷 공유:** 자체 서버에 고정 버전을 게시·갱신·다운로드·폐기한다. 실시간 공동 편집 링크와 구분한다. 근거: [불변 generation·첨부 원문 복사·회원/읽기 ticket ACL·회수·다운로드·복원](docs/design/evidence/2026-10-21-review-snapshots.json), [실제 게시/갱신·익명 viewer·GUI 다운로드·ticket rotation/폐기](docs/design/evidence/2026-10-21-sharing-ui.json). 외부 URL 자원을 자동 동결하지 않으며 원본 live 문서의 접근 권한을 부여하지 않는다.
- [x] **발표·PDF:** 최상위 프레임의 발표 순서·선택 발표·전체 화면·키보드 이동·슬라이드별 PDF 출력을 제공한다. 근거: [실제 fullscreen/키보드·선택2슬라이드 PDF 페이지 검사·개별 PDF ZIP](docs/design/evidence/2026-10-21-team.json). 정적 raster PDF이며 실행 세션을 자동 실행하지 않는다.
- [x] **에이전트 작업 UX:** 세션·모델·reasoning 설정, 선택 영역·이미지·파일 문맥, 도구 이력·비용 추정·중지 상태를 제공한다. 근거: [실제 두 모델·파일 scope·SmolVLM 이미지·세션·설정·취소](docs/design/evidence/2026-10-21-agents.json). reasoning은 어댑터가 선언할 때만 허용하고 실제 지원이 없는 모델로 추론 성공을 주장하지 않는다. 사용량·요율 없으면 비용 미확인이다.
- [x] **사용자 skill:** 사용자 `SKILL.md` 등록과 사용 가능 목록을 제공하고, 장치별 로컬 등록과 팀에 공유할 절차·문맥의 범위를 구분한다. MCP 공개는 이번 범위에서 제외한다. 근거: [실제 개인/팀 skill·확장 skill·현재 도구의 skill 읽기](docs/design/evidence/2026-10-21-agents.json).
- [x] **에이전트 대안 비교:** 역할별 분담·여러 시안 생성·비교·채택을 지원하며 이미 적용된 변경과 진행 중 작업을 구분한다. 근거: [실제 두 모델·역할별 대안 나란히 비교·하나 채택·다른 원문 stale 보존](docs/design/evidence/2026-10-21-agents.json).
- [x] **조건별 capability:** GUI/headless/server에서 가능한 CLI·확장 기능을 조회하고 결과 파일까지 확인한다. 근거: [세 환경 실제 JSON/CRDT 파일·설치 패키지 조건·native HTML/PNG 출력](docs/design/evidence/2026-10-21-owner-capabilities.json). GUI 대상 flag는 GUI 연결 증거가 아니며 CLI/server DOM renderer와 전체 문서 SVG는 미지원으로 응답한다.
- [x] **편집 편의:** snapping, 사용자 nudge, 다중 선택·레이어 재정렬·숨김, 단축키 도움말과 장치별 설정을 제공한다. 근거: [3px/24px 이동·8px 스냅/Alt 해제·z순서/숨김 상대 반영·설정 reload/다른 사용자 격리·원본 문서 불변](docs/design/evidence/2026-10-21-editing.json).

## 별도 기술 검증 뒤 판단할 기능

- [ ] Rust UI/웹뷰: 외부 브라우저 프레임의 줌·clip·가림·포커스·snapshot 합성을 OS별로 비교한다. 선택한 Electron 이미지 합성은 [macOS 실제 패키지 8경로](docs/design/evidence/2026-10-21-browser-ui.json)와 [실제 Linux WorkAnything main.cjs·현재 웹·Linux Rust/CLI의 7경로](docs/design/evidence/2026-10-21-linux-desktop.json)에서 통과했다. [OS 비교·원본 실패·지원 경계](docs/design/linux-desktop-verification.md)를 유지한다. Linux source 앱과 installer를 구분하고 Windows native 비교는 미검증으로 남긴다. native child WebView는 미도입 후보이며 추가 완료 조건으로 삼지 않는다.
- [x] 공유 브라우저: 같은 URL 열기와 실제 세션 전송·입력 제어를 구분해 비용을 측정한다. [실제 두 GUI·CLI](docs/design/evidence/2026-10-21-browser-ui.json)와 실제 sandbox host4회귀에서 같은 context/DOM·명시 공유·단일 입력 담당·관찰자 거부·개인 cookie 분리·공유/ACL 회수를 검사했다. 해당 두 GUI 샘플은 JPEG12프레임/160,957 bytes/캡처 wall221ms였다. [한계와 방법](docs/design/architecture.md)을 유지하며 WAN/전체 CPU 사용률로 일반화하지 않는다.
- [x] 외부 OS 창: 캡처·스트리밍·입력 제어의 플랫폼 범위를 검증한다. 완료 판정은 [제품 정의의 별도 검토 대상](docs/design/product.md)과 [X05 기술 검증](docs/design/canvas-node-catalog.md)에 따른 전용 Linux X11 지원 범위의 결정이며, 모든 OS 지원 완료를 뜻하지 않는다. [고정한 Linux 제품의 두 GUI·CLI·선택 OS 창 7경로](docs/design/evidence/2026-10-21-linux-native-product-canonical.json)는 명시 등록·개인/팀 공유·단일 입력 담당자·실제 입력 후 양쪽 새 프레임·권한 회수·지연된 PNG 게시 취소·창 종료·호스트 재시작·정적 이미지/HTML 보존을 통과했다. 이어 [실제 1시간](docs/design/evidence/2026-10-21-linux-native-one-hour.json)은 3,600.056초·60회 입력·권한 회수/재접속/오프라인 복구와 최종 PNG·호스트 재시작을 통과했다. cgroup 메모리 증가를 기록하며 1시간 초과·복수 스트림의 안정성으로 확대하지 않는다. [구현 계약·원본 실패·지원 경계](docs/design/native-window-verification.md)를 유지한다. macOS의 [still 내부 오류](docs/design/evidence/2026-10-21-native-macos-own-still.json)와 [실제 redraw 뒤 stream 픽셀0](docs/design/evidence/2026-10-21-native-macos-own-dynamic.json)은 blocked로 보존하며 Windows·Wayland/PipeWire는 미검증으로 남긴다. [이전 실패·입력 순서·초점 관측 수리](docs/design/evidence/2026-10-21-native-input-order.json)와 [이후 삭제 수명 9경로](docs/design/evidence/2026-10-21-native-window-scope.json)를 각각 보존한다. 전용 X11의 선택 창 지원을 모든 플랫폼·임의 앱의 입력 호환성으로 확대하지 않는다.
- [x] 원격 프리뷰: 다른 장치의 로컬 실행물에 접근하는 방식을 검증한다. 근거: [macOS client가 직접 resolve할 수 없는 별도 Linux VM/network namespace의 private preview를 실제 인증 Rust proxy·CLI로 입력/조회·JPEG/PNG 수신한3경로](docs/design/evidence/2026-10-21-browser-remote.json). 물리 서버·WAN 성능은 실행하지 않았으며 원래 요구에 없는 추가 완료 조건으로 두지 않는다. native OS 창 입력·브라우저 자격 증명 전달까지 검증한 것은 아니다.
- [x] 코드 블록에서 직접 실행·SQL 쿼리 편집기: 별도 실행 환경, 결과 공유와 취소·실패 처리를 검증한다. 근거: [실제 Node/Python/Bash·두 GUI·CLI·개인 결과/명시 공유·취소·권한 회수·서버SIGSTOP/SIGKILL의11경로](docs/design/evidence/2026-10-21-code-execution.json), [기존 실제 읽기 전용 SQLite 편집기·취소·결과 고정](docs/design/evidence/2026-10-21-runtime-ui.json). 실행 host는 운영자 opt-in·서버/프로젝트 관리자 조건이며 OS sandbox가 아니다. Windows 직접 실행은 미지원으로 응답하고 자동 설치·재호출하지 않는다.
- [x] 위 디자인 편집 기능의 native/웹 renderer 간 표현 일치와 고급 효과의 성능을 검증한다. 근거: [지원14대표 모델의 실제 macOS/웹 x/y·기하·PNG·CPU·heap·RAF/Shader cadence](docs/design/evidence/2026-10-21-render-performance.json), [5paint×5RGBA·3stroke align 외부 합성·Worker/DOM 캡처/PNG 비용](docs/design/evidence/2026-10-21-effects.json), [H/V레이아웃 행렬](docs/design/evidence/2026-10-21-layout-raster.json). computed stroke0.5px·captureRGB 차이와 관측된 초기callback549.8ms/간헐SDK종료 지연을 공개했다. 동일 장치/DPR의 대표 범위이며 모든OS/GPU·pixel byte identity·물리display 제출FPS로 일반화하지 않는다.

## 이번 구현 범위에서 제외 — MCP

2026-10-21 사용자 결정에 따른 범위 제외다. 완료한 기능으로 집계하지 않으며, 외부 자료의 MCP 관찰 사실과 원본은 보존한다. 다음은 이전 요구의 추적 기록이다.

- **이전 P0 MCP 항목:** 문서·선택·오브젝트·변경 결과의 외부 에이전트 노출과 활성 문서·권한 확인. 이번 구현과 완료 조건에서는 제외한다.
- **이전 P1 MCP 항목:** P0 연결을 구현하고 CLI와 같은 변경·권한 계약 재사용. 이번 구현과 완료 조건에서는 제외한다.
- 혼합 항목의 CLI·Agent Skills·플러그인, 사용자 skill 등록과 capability 조회 요구는 위 활성 항목에 유지한다.

## 권장 진행 순서

2026-10-23 이후 후속 순서는 다음과 같다. 기존 공동 편집·셀프호스팅 검증은 보존하고 변경된 경로에 맞게 회귀 검증한다.

1. **LOCAL-01~11:** 무로그인 개인 저장·복원과 설정 로그인을 구현하고 명시적 팀 공유·계정/서버 전환까지 검증한다.
2. **UX-ENV-01~05:** 격리 환경에 전체 오브젝트를 배치하고 기본 크기·입력·오류를 포함한 평가 근거를 만든다. 기존 테스트 계정 환경으로 먼저 평가할 수 있는 작업은 개인 저장 구현을 기다리지 않는다.
3. **OBJ-01~35 및 변형·확장·관리 UI:** 공통 입력 문제와 평가에서 발견한 심각도 순서로 하나씩 개선·재검증한다.
4. **유지하는 V2·기존 TODO:** 참여자별 기기 실행·원격 DB의 React 연결과 기존 P0·P1·P2·기술 검증의 남은 항목을 완료한다. Rust 구현은 보존·재사용하고 실제 변경 경로를 검증한다.

### 초기 제품 증명 순서 — 2026-10-21 기록

아래는 기존 진행 순서의 보존 기록이다. 현재 후속 작업 순서는 위 목록을 따른다.

1. **자체 서버 + 두 클라이언트 + 프레임/본문 동시 편집**을 가장 작은 구현으로 증명한다.
2. 재접속, 중복 처리, 권한, 저장·재시작·백업 복원을 검증한다.
3. 같은 코어를 데스크톱·CLI·Agent Skills·플러그인에 연결하고, 사용자의 기존 모델·에이전트로 기획·코드·프리뷰·의견 흐름을 검증한다.
4. 필수 오브젝트·플러그인 지원과 팀 작업 기능을 단계적으로 완성한다.

자세한 통과 기준은 [MVP 로드맵](docs/design/mvp-roadmap.md)에 남긴다. `task check`는 제품 포맷·lint·단위 테스트·빌드와 문서·레퍼런스를 검사하며, 실제 협업·셀프호스팅·성능은 각각 별도 검증 task로 실행한다.
