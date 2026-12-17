# WorkAnything — The Agentic Canvas

**[직군별 캔버스 템플릿](templates.md)**　프로젝트에서 **템플릿…**으로 작업 한 가지를 만든다. `task ade:templates`는 게임 개발자·기획자·UI 개발자가 써 볼 [직군별 6종과 추가 예제 5종](../../../examples/canvas-templates/README.md)를 별도 Electron 프로필로 연다.

[기능별 구현과 검증 근거](acceptance.md) · [사용법과 실제 화면](ux.md) · [실기 인수 조건](devices.md) · [macOS Metal 성능 실험](metal-canvas.md)

**[천문항 II · Three.js 레벨 조명](templates.md#게임-개발자)**　게임 개발자의 **레벨 조명**에서 전망대와 다리의 빛과 날씨를 함께 바꾼다. Windows와 macOS에서 같은 WebGL 2 코드를 사용한다. [조작 영상과 실제 화면](../../screenshots/harbor-2026-12-17/README.md) · [에이전트 작업과 개인 확장 설치](harbor-plugin.md)

**[천문항 · C++와 Metal로 만든 3D 레벨](solstice.md)**　Mac에서 `task ade:solstice`로 [예제 프로젝트](../../../examples/solstice/Solstice.wa)를 연다. 첫 캔버스에는 섬과 바다만 보인다. 두 번째 캔버스에서는 조명을 바꾸고 두 메트릭의 변화를 볼 수 있다. 세 번째 캔버스에서는 네 시점을 비교한다.

2026-12-15 제품 결정 · Canvas-based ADE (Agentic Development Environment) · [구현·인수 진행 중](implementation.md)

**후속 결정 · ADE의 사용성과 UI·UX가 최우선이다.** 독립된 오브젝트와 [공통 채널·SDK](channels.md)를 먼저 개발한다. 게임은 이 기능을 검증하는 데모다. 게임 본문에는 인게임 화면만 렌더링한다. 재생 도구는 선택할 때 화면 밖에 표시하고, 수치·시계열·빌드·설계는 별도 오브젝트에서 연다. 다른 분야도 같은 채널을 사용한다. [실행 기기·대기열·ComfyUI 연결](devices.md).

> A spatial development environment for humans and AI agents.  
> 생각하고, 만들고, 실행하고, 검증하는 모든 일을 하나의 캔버스에서.

**첫 전문 분야는 Three.js와 TypeScript 기반 게임 엔진을 사용하는 게임 개발이다. 이 문서와 [분야별 기능](domains.md)에 기재한 기능 전부가 구현 목표다.** 단계는 실행 순서다. 첫 데모, 특정 엔진 연결, 공통 기반 구현만으로 전체를 완료 처리하지 않는다. [구현 추적표](TODO.md)와 [단일 구현 메타프롬프트](implementation-prompt.md)를 함께 사용한다. 세부 구현 순서·예시 수치·개별 TypeScript 엔진 후보는 제안이며 실제 인수 결과는 별도로 기록한다.

## 제품의 방향

소프트웨어, 게임, 3D, 애니메이션, 아트, 음악, 기획, 수학과 연구에 걸쳐 사람과 여러 AI 에이전트가 한 공간에서 협업한다. 사용자가 그동안 파일과 대화 사이에서 직접 옮기던 문맥을 캔버스에 남긴다. 작업자는 결과물을 직접 실행하고, 원본에서 파생된 과정을 추적하고, 다른 시도를 비교한 뒤 일부만 채택할 수 있다.

[Warp의 ADE 발표](https://www.warp.dev/newsroom/2026/4/28/warp-open-sources-its-agentic-development-environment)와 [Codex App의 병렬 작업·격리·검토](https://openai.com/index/introducing-the-codex-app/)가 논의의 출발점이다. WorkAnything은 공간 배치, 시각화, 여러 매체의 실행과 연결을 중심에 둔다. 기존 FigJam형 자유 배치와 실시간 공동 편집을 유지한다.

| 원칙 | 제품에서의 의미 |
| --- | --- |
| Everything is an Object | 문서, 에이전트, 실행 화면, 실험, 검증 결과를 선택·배치·참조한다. |
| Everything is Connectable | 작업자가 필요한 관계와 데이터 흐름을 연결한다. 자유 배치만으로도 작업할 수 있다. |
| Everything is Executable | 작업과 실험에 실행 방법을 연결하고 허용된 환경에서 반복한다. |
| Everything is Versionable | 창작 과정과 원본 버전을 기록하고 복원·분기·비교한다. |
| Everything is Agent-Accessible | 사용자에게 허용된 작업 중 위임한 범위에 에이전트도 같은 명령으로 접근한다. |

## 게임 기술 범위 결정

첫 경로는 Three.js 렌더링과 TypeScript 게임 로직을 결합한 실행 가능한 웹 게임이다. TypeScript 기반 게임 엔진 여러 개를 같은 캔버스에서 사용할 수 있도록 공통 실행·관찰 계약을 둔다. Unity·Godot·Unreal Engine 연동은 이번 ADE 범위에서 제외한다. 기존 독립 기획과 기록은 보존한다.

## 첫 사용 장면 — 게임 제작

Three.js와 TypeScript로 만드는 웹 게임의 개념도다. 화살표는 참고, 입력, 출력, 검증 관계를 축약했다. 실제 프로젝트 접근이나 변경을 전제하지 않는다.

```text
게임 기획서 ──→ 캐릭터 컨셉 아트 ──→ 3D 모델 뷰어
    │                                   │
    ↓                                   ↓
밸런스 테이블 ──→ TS 코드 ─────────→ Three.js 게임 ▶
    │                                   │
    ↓                                   ↓
시뮬레이션 그래프 ←── 밸런스 에이전트 ←── 플레이 테스트·리플레이
```

1. 캔버스에 세계관, 캐릭터 설정과 능력치를 포함한 게임 기획서를 작성한다.
2. 에이전트에게 컨셉 아트 세 가지를 요청하고 원본과 함께 비교한다.
3. 선택한 캐릭터를 3D 모델로 제작하고 출처를 연결한다.
4. 캔버스에서 모델을 회전하고 애니메이션과 재질을 확인한다.
5. 개발 에이전트가 모델과 TypeScript 변경안을 실제 Three.js 게임에 적용하고 빌드·실행 결과를 확인한다.
6. 캔버스에서 게임을 직접 플레이하고 입력과 실행 결과를 기록한다.
7. HP 1200, ATK 150, DEF 80 같은 테이블 값을 슬라이더로 바꿔 동작을 관찰한다.
8. 에이전트가 조건과 난수 시드를 기록하고 전투 1만 회를 시뮬레이션한다.
9. 결과 그래프와 실패 리플레이로 문제를 찾는다.
10. 세 가지 개선안을 격리된 환경에서 같은 조건으로 실행한다.
11. 결과와 검증 근거를 비교하고 하나를 채택한다. 나머지 실험과 원본을 보존한다.
12. 저장 후 프로젝트를 다시 열어 입력, 변경, 실험, 채택 이유와 결과를 추적하고 재실행한다.

## 공통 핵심 기능 10개

### C01 · Agent Object

캔버스에 Game Balance Designer처럼 역할을 가진 에이전트를 배치한다. Codex, Claude Code, Gemini CLI, 로컬 모델 등 사용자가 가진 연결을 재사용한다. 에이전트마다 모델, 역할·지침, 스킬, 파일·오브젝트 읽기/쓰기 범위, 목표와 완료 조건, 독립 대화·메모리, 실행 시간·비용 한도, 작업 결과·변경 이력을 둔다. 여러 전문가가 독립적으로 작업한다. 카드에서 입력·출력 수, 현재 작업, 실행 상태와 실제로 측정 가능한 진행률을 확인하고 상세 보기, 일시정지·재개·중단, 외부 세션 열기를 제공한다. 제공자별 지원 차이와 측정 불가 상태를 드러낸다.

### C02 · Spatial Context

설정 문서, 컨셉 아트, 레퍼런스, 3D 모델, 팔레트와 애니메이션이 든 프레임을 선택하고 “이 영역을 참고해서 겨울 의상을 만들어줘”라고 요청한다. 외부 AI 채팅과 CLI가 선택 대상의 내용·관계·파일·렌더링 결과·이전 결정을 필요한 범위에서 가져간다.

| 범위 | 포함 대상 |
| --- | --- |
| Selection | 선택한 오브젝트 |
| Frame | 특정 프레임 내부 |
| Connected | 연결 대상과 관계, 추적 방향·깊이 |
| Canvas | 현재 캔버스 |
| Project | 여러 캔버스를 포함한 프로젝트 |
| History | 과거 변경과 의사결정 |

공간적 근접성은 관련도 신호로만 쓴다. 실제 포함 대상과 제외 이유를 확인할 수 있게 하고 읽기·수정·실행·외부 전송 권한을 구분한다.

### C03 · Executable Connections

Reference(참고), Input(입력), Output(출력), Depends on(의존), Trigger(실행 조건), Validate(검증), Transform(변환), Derived from(원본과 파생)을 구분한다. 참고선에 실행 효과를 주지 않는다. 입력 형식, 순환, 취소, 실패 전파, 재시도와 중복 실행을 다룬다.

- CSV → 수학 공식 → 그래프
- 컨셉 아트 → 3D 생성 → 모델 뷰어
- 기획서 → 개발 에이전트 → 테스트
- 데이터베이스 → 분석 에이전트 → 보고서

ComfyUI, Blender Geometry Nodes, n8n처럼 필요한 부분만 흐름으로 구성할 수 있게 한다.

### C04 · Live Object와 Semantic Zoom

| 오브젝트 | 실제 동작 |
| --- | --- |
| Web / 3D / Game | HTML·React·웹 서비스 실행, 모델 렌더링·카메라·조명, 게임 입력·상태 관찰 |
| Shader / Notebook / Terminal | 실시간 셰이더 편집, 코드 셀과 실행 결과, 실제 터미널 |
| Database / API / Math | 쿼리·데이터 편집, 요청·응답 검사, 수식 계산·시각화 |
| Simulation / Audio / Animation / Application | 물리·경제·확률 실험, 파형·재생·편집, 타임라인·재생, 외부 프로그램 연결 |

멀리서는 썸네일과 결과, 가까이서는 실시간 미리보기, 확대하면 직접 편집, 전체 화면에서는 전문 작업 환경을 제공한다. 가시성·포커스·사용 상태에 따라 렌더링과 자원을 관리한다. 화면 밖에서도 계속해야 하는 실행과 화면 갱신을 분리한다.

### C05 · Branch & Experiment

코드, 디자인, 게임 밸런스, 3D 모델, 수학 가설, 기획안, 프롬프트, 캔버스 전체를 기준 버전에서 분기한다. 사실적·카툰·픽셀풍 세 버전이나 전투 시스템 다섯 버전을 독립 실행한다. 코드 diff, 이미지 겹쳐 보기, 동일 카메라 3D, 시뮬레이션 그래프 비교를 제공한다. 전체·부분 채택, 충돌 해결, 취소와 원본 복원을 지원한다.

### C06 · Time Machine

기획 작성 → 모델 생성 → 코드 수정 → 실험 실패 → 개선 완료를 시간축으로 탐색한다. 과거 캔버스 열기, 결과 생성 과정과 에이전트 변경 추적, 특정 오브젝트만 복원, 과거 시점에서 새 분기, 실패 당시 조건 재확인을 지원한다. 협업자의 후속 변경과 사용자별 undo를 보존한다.

### C07 · Inspector & Probe

Three.js 게임과 TypeScript 엔진, Blender, 웹 앱과 시뮬레이션이 노출하는 인터페이스에서 플레이어 HP, 적 수, 프레임 시간, 메모리, 초당 피해량을 값과 시계열로 꺼낸다. 중력 9.81, 이동 속도 3.20, 생성률 0.75 등을 슬라이더로 변경한다. 관찰과 쓰기를 구분하고 연결 해제·오래된 값·범위 오류를 표시한다. 밸런싱, 분석, 물리 실험, 셰이더와 UI 튜닝에 재사용한다.

### C08 · Generative Tools

“RPG 경험치 곡선을 조절할 수 있는 도구를 만들어줘”라는 요청으로 그래프와 기본값 100, 성장률 1.25, 최고 레벨 100 컨트롤을 생성한다. CSV·JSON 내보내기와 실제 적용을 지원한다. 생성한 도구는 저장·재열기·재사용·공유할 수 있다. 스프라이트 시트 편집기, 팔레트 생성기, 애니메이션 곡선 편집기, 확률 계산기, 게임 아이템 생성기, 수학 함수 시각화, 데이터 변환기, 프로젝트 전용 관리자 도구도 다룬다. 생성 코드의 실행 권한과 공유 데이터 범위를 제한한다.

### C09 · Verification Object

결과물에 단위 테스트, 시각 비교, 성능, 요구사항 대조와 사람 검토를 독립 연결한다. 통과·실패·대기·미실행을 구별하고 환경, 입력 버전, 조건, 실행 명령, 실제 증거와 평가자를 남긴다.

| 분야 | 독립 검증 수단 |
| --- | --- |
| 프로그래밍 / 게임 | 컴파일·테스트·정적 분석, 자동 플레이·리플레이·성능 측정 |
| 3D / 아트 | 메시 오류·UV·폴리곤 예산, 해상도·투명도·스타일 평가·사람 검토 |
| 수학 / 기획 / 데이터 | 수치 실험·반례 탐색·형식 증명, 요구사항 추적·누락·모순, 무결성·통계 검사·재현성 |

### C10 · Project Intelligence

세계관 → 캐릭터 → 모델·능력치 → 애니메이션·전투 코드 → 게임 실행 같은 관계를 탐색한다. 캐릭터 변경의 영향 범위, 디자인 선택 이유, 수식 유도의 가정, 유사한 과거 실험, 기획과 구현의 차이, 원본 변경 뒤 미갱신 결과를 질의한다. 근거 오브젝트와 버전으로 이동할 수 있어야 한다. 원본을 수정하면 영향을 받는 파생 결과와 문서에 갱신 필요 상태를 표시한다.

## 확장 기능 7개

| ID | 기능 | 구현 목표 |
| --- | --- | --- |
| X01 | Canvas as a Program | 입력 → 처리 → AI 분석 → 결과 → 검증 → 내보내기를 반복 실행하고 선택 영역을 입출력이 있는 함수로 재사용한다. |
| X02 | Canvas as an App | 작업물을 웹 앱, 로컬 도구, 인터랙티브 문서, 게임 프로토타입, 교육 자료, 대시보드, 팀 내부 도구로 내보내고 대상 환경에서 실행한다. |
| X03 | Parallel Universe | 동일 문제를 성능·품질·비용 우선 등 다른 조건으로 병렬 위임한다. 격리된 결과를 공통 기준으로 평가하고 좋은 부분만 조합한다. |
| X04 | Infinite Microscope | 게임 전체 → 씬 → 캐릭터 → 모델 → 메시 → 머티리얼 → 셰이더 코드 → 수학 공식까지 확대·탐색하고 원래 위치로 복귀한다. |
| X05 | Personal Computing Cluster | MacBook 기획·코딩, Windows PC GPU 렌더링, Linux 서버 대량 시뮬레이션처럼 각 머신이 허용한 작업·자원만 배정하고 결과를 회수한다. |
| X06 | Living Documentation | API 문서에 실제 응답, 게임 기획서에 플레이 가능한 게임, 논문에 조작 가능한 그래프를 연결한다. 소스 변경 시 오래된 문서를 표시한다. |
| X07 | Object Marketplace | Object, Agent, Skill, Template, Workflow, Renderer, Inspector, Integration, Domain Pack을 제작·배포·설치·갱신한다. 버전·권한·제거·확장 미설치 시 대체 표시를 다룬다. |

## 공통 구조와 기존 자산

```text
Game · 3D · Art · Math · Research · Software · Planning
                     Domain Packs
                  Object & Plugin SDK
Agent Runtime      Workflow Engine       Live Runtime
Context Engine     Version History       Verification
Knowledge Graph    Data Binding          Device Runtime
Infinite Canvas — Object Model · Selection · Layout · Zoom
.wa Project · Local Files · Collaboration · Storage
```

| 공통 기능 | 게임 | 아트 | 수학 |
| --- | --- | --- | --- |
| Object | 캐릭터 | 이미지 | 수식 |
| Parameter | 공격력 | 채도 | 변수 |
| Runtime | 게임 실행 | 렌더링 | 계산 |
| Branch | 밸런스 변경안 | 스타일 변형 | 가설 |
| Agent | 게임 개발자 | 아티스트 | 연구자 |
| Verification | 플레이 테스트 | 이미지 검사 | 증명 검사 |
| Connection | 데이터 의존성 | 생성 과정 | 수식 관계 |
| History | 게임 버전 | 제작 과정 | 연구 기록 |

같은 기반을 건축, 전자공학, 음악, 데이터 과학에도 확장한다. [분야별 기능](domains.md)에서 명시된 작업과 추가로 구체화할 범위를 구분한다.

아래는 재사용할 출발점이다. 기존 구현 기록은 ADE 통합 인수와 구분한다.

- [로컬 프로젝트](../local-project-files/implementation.md)와 [폴더 연결](../project-folders/implementation.md)을 이용해 프로젝트 하나당 .wa 파일 하나, 다중 캔버스, 기존 폴더·새 파일 선택, 원본과 파생 자산의 관계를 보존한다. 서버 owner를 거치고 기존 파일을 자동 변환·삭제하지 않는다.
- [HTML](../html-object.md), [GPT Intelligence UI](../gpt-intelligence-ui.md), [Canvas IDE](../canvas-ide/validation.md), [UI 시안](../ui-design-surface/README.md)을 생성 도구·실행·상태별 편집에 활용한다. React/TypeScript 웹과 Electron을 우선하고 기존 Rust 경로도 보존한다.
- [CLI와 에이전트](../../design/cli-and-agent.md), [스킬](../../../skills/README.md), [변경 제안·부분 적용](../../../skills/propose-changes/SKILL.md)을 공통 제어와 검토에 활용한다. 외부 AI 채팅에서의 피드백을 유지한다. 앱 내 채팅을 선행 조건으로 두지 않는다. MCP는 제외한다.
- 무로그인 개인 작업, 로컬 우선 저장, 명시적 팀 공유, 실시간 협업, 셀프호스팅, 사용자 소유 데이터와 결과물을 유지한다. AI 연결은 선택이다. 전용 구독·크레딧·중개료를 요구하거나 추가 과금으로 자동 전환하지 않는다. 외부 모델 요금과 호스팅 비용은 구분한다.
- [기기 실행](../../../TODO_V2.MD), [모바일 연결 기획](../mobile-connection/README.md), [기존 Three.js 시연 예제](../canvas-ide/example-threejs.md), [확장 조사](../../research/object-model-and-extensions.md)를 검토한다. 공유 문서와 장치별 경로·토큰·프로세스·권한을 분리한다. 기존 예제의 CSV·게임·HUD 연동을 출발점으로 삼고 TypeScript 빌드와 ADE 연동을 별도로 검증한다.

### 설계 참고 소스

[고정 버전 안내](../../../reference/README.md) 기준으로 읽은 소스다. 실행·성능 검증이나 코드 도입 결정은 포함하지 않는다.

| 프로젝트와 commit | 확인한 파일 | 적용할 점과 추가 과제 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | `crates/engine/src/lib.rs` | 세션 명령과 미리보기·롤백 분리. 외부 실행의 부작용과 문서 undo도 구분한다. |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | `crates/desigma-engine/src/edit.rs` | 드래그 변경을 한 명령으로 확정하는 방식을 슬라이더에 검토한다. 실제 기기 반영은 별도 확인한다. |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | `crates/op-ai-skills/src/lib.rs` | 단계·의도·메모리·예산에 따른 스킬 선택을 참고한다. 공간 범위와 접근 권한을 추가로 적용한다. |
