# ADE 분야별 기능과 인수 기준

[기능별 구현과 검증 근거](acceptance.md) · [사용법과 실제 화면](ux.md) · [실기 인수 조건](devices.md)

[제품 기획](README.md) · [전체 추적표](TODO.md) · [구현 메타프롬프트](implementation-prompt.md)

게임 개발을 첫 분야로 삼아 프로그래밍·그래픽·3D·애니메이션·수학·물리·기획·사운드·데이터 분석이 함께 작동하는지 검증한다. 각 항목은 실제 사용자 작업으로 확인한다. 한 줄에 여러 형식·기능이 있으면 각각의 결과를 기록하고 모두 충족한 뒤 체크한다.

## G · Game Development

[천문항](solstice.md)에서는 한 장면을 독립 Metal 창과 무한 캔버스에서 [세 번씩 비교](evidence/solstice-performance.json)했다. [예제](../../../examples/solstice/README.md)는 탐색·조명·네 시점을 하나의 .wa에 둔다. 지형·이동·광원은 네이티브 모듈에서, 배치·저장·조명 입력·메트릭 연결은 기존 ADE에서 처리한다. G16·G17의 TypeScript 엔진별 결과는 별도로 유지한다.

2026-12-15 후속 결정에 따라 [공통 채널과 SDK](channels.md)를 먼저 구현한다. 기존 G01·G15의 실행 근거는 이전 배치의 기록이다. 게임 화면 단독 렌더링과 별도의 메트릭·편집 오브젝트 연동은 G01~04·14~17에서 재검사한다.

- [x] G01 Game View — 실제 게임 실행·직접 입력·플레이·정지·재시작.
- [x] G02 Scene View — 씬과 오브젝트 계층 탐색, 선택 대상과 실행 화면 대조.
- [x] G03 Game Inspector — 실행 중 속성 조회·수정과 실제 엔진 반영 확인.
- [x] G04 Balance Studio — 게임 데이터 테이블 편집, 슬라이더 연결과 실시간 밸런싱.
- [x] G05 Monte Carlo — 전투·확률 대량 시뮬레이션, 시드·분포·통계와 조건별 비교.
- [x] G06 Replay — 플레이 입력과 상태 기록, 재생 및 실패 시점 탐색.
- [x] G07 Animation Graph — 상태 머신과 전이 조건, 현재 상태 시각화.
- [x] G08 Behavior Tree — 게임 AI 행동 설계와 실행 경로 관찰.
- [x] G09 Quest Graph — 퀘스트 분기·조건 설계와 경로 확인.
- [x] G10 Dialogue Editor — 대화·스토리 분기 편집과 선택지 재생.
- [x] G11 Level Editor — 맵·레벨 배치와 실제 플레이 결과 확인.
- [x] G12 Asset Browser — 에셋 검색, 원본 열기와 참조 관계 추적.
- [x] G13 Playtest Agent — 자동 플레이, 문제 발견과 재현 가능한 입력·증거 저장.
- [x] G14 Profiler — 프레임·메모리·CPU·GPU 측정과 병목 분석.
- [x] G15 Three.js + TypeScript — 실제 프로젝트의 TS 빌드, 씬·카메라·모델 렌더링, 게임 루프·입력·HUD와 데이터 변경 반영을 검증.
- [x] G16 TypeScript 게임 엔진 공통 연동 — 프로젝트 진입점과 빌드·실행, 입력, 상태 관찰·변경, 일시정지·재개, 종료·재연결, 자원 해제 계약을 제공.
- [x] G17 복수 TypeScript 게임 엔진 — Three.js 직접 사용 경로와 별도로 서로 다른 TS 기반 엔진의 실제 게임을 연결해 G16 계약과 리플레이·프로파일링을 각각 검증.

기존 [Three.js 예제](../canvas-ide/example-threejs.md)의 CSV·HUD·실행 흐름을 우선 조사한다. 초기 비교 후보인 2D Excalibur와 3D Babylon.js는 각각 [실행 어댑터](../../../apps/web/src/ade/game/engines.ts)를 구현해 [별도 인수](evidence/engines.json)했다. 실제 TypeScript 소스·라이선스·유지보수·빌드 호환성과 필요한 API를 검토하고 선택 근거를 남긴다. 게임별 규칙은 공통 코어에서 분리한다. 엔진별 기능과 제한은 호환표로 관리한다. 정적 캡처나 UI 렌더만으로 게임 실행을 통과 처리하지 않는다.

## D · 3D & Animation

- [x] D01 GLB·glTF·FBX·OBJ·USD를 각각 불러와 모델 뷰어에서 확인.
- [x] D02 HDRI 환경·조명 편집과 동일 카메라 실시간 렌더 비교.
- [x] D03 Material & Shader Graph 편집과 모델 반영.
- [x] D04 메시·와이어프레임·UV 뷰어, 오류와 폴리곤 예산 검사.
- [x] D05 Skeleton & Rig Inspector로 뼈대와 리그 확인.
- [x] D06 애니메이션 타임라인, 모션 재생·비교·리타게팅.
- [x] D07 카메라와 구도 설계, 시점 저장·복원.
- [x] D08 Procedural Geometry의 매개변수를 바꾸고 형상 재생성.
- [x] D09 Blender 실제 연동, 변경 내용과 원본·파생 결과 대조.
- [ ] D10 렌더링 대기열, 여러 머신 분산 렌더링과 실패 작업 복구.
- [x] D11 모델 하나에 정면·측면·재질 검사·애니메이션 뷰를 연결하고 원본 갱신 확인.

## A · Art & Creative

- [x] A01 이미지 생성·변형, 레퍼런스 보드와 생성 파라미터·프롬프트 이력.
- [x] A02 레이어 편집, 마스크와 영역 수정, 원본 보존.
- [x] A03 벡터 드로잉과 픽셀 아트 편집.
- [x] A04 스프라이트 시트와 캐릭터 시트 제작.
- [x] A05 색상 팔레트 추출, 스타일 가이드 작성과 이미지 간 차이 비교.
- [x] A06 캐릭터 얼굴·비율·의상·색상·스타일 기준을 프로젝트 자산으로 등록하고 후속 생성에서 재사용·평가.
- [x] A07 실제 ComfyUI 워크플로 실행과 결과·조건 회수.
- [x] A08 스토리보드와 영상 타임라인 편집·재생.
- [x] A09 사운드·음악 작업, 파형 편집과 동기 재생.

## P · Planning & Product

- [x] P01 PRD·요구사항 관리, 사용자 여정과 서비스 흐름도.
- [x] P02 마인드맵, 칸반, 간트 차트와 의사결정 기록.
- [x] P03 인터랙티브 프로토타입과 사용자 테스트 결과 연결.
- [x] P04 요구사항 선택 시 관련 화면·실제 코드·테스트·작업 이력 강조, 누락과 불일치 확인.
- [x] P05 API 설계·응답 검사, 데이터베이스 설계와 아키텍처 다이어그램.
- [x] P06 비용·일정 시뮬레이션과 조건별 비교.
- [x] P07 일반 자료와 시안을 섞은 발표 모드, 모의 테스트와 실제 서비스 실행 분리.

## M · Mathematics & Research

- [x] M01 LaTeX 수식 작성·렌더링과 편집.
- [x] M02 Computer Algebra로 기호 연산·미분·적분 검산.
- [x] M03 Graphing Calculator로 2D·3D 함수 시각화.
- [x] M04 Interactive Geometry로 점·도형을 움직이며 관계 확인.
- [x] M05 Notebook 코드 셀 실행과 계산 결과 재현.
- [x] M06 Parameter Sweep으로 매개변수별 실험과 결과 비교.
- [x] M07 Matrix Viewer로 행렬과 선형대수 시각화.
- [x] M08 Probability Lab에서 확률·통계 실험과 조건 보존.
- [x] M09 Proof Graph로 정의·가정·정리·증명 의존 관계 탐색.
- [x] M10 반례 탐색과 Lean 4 형식 증명 검사, 성공·실패·미완성 구분.
- [x] M11 Paper Reader로 논문 읽기·주석, Citation Graph로 인용·연구 관계 탐색.
- [x] M12 Experiment Log로 실험 조건·버전·결과를 저장하고 재실행.

예를 들어 `f(x) = ax² + bx + c`의 계수를 조절해 그래프, 기호 계산, 수치 실험, 반례 탐색과 형식 증명 결과를 연결한다. AI 가설, 관측한 수치, 증명기에서 확인된 명제를 서로 구분한다.

## F · 공통 기반의 추가 적용

앞서 확장 분야로 언급한 대상도 추적한다. 아래 첫 작업 예시는 설계 제안이며 각 분야의 상세 명세는 실제 원자료와 사용자 흐름을 조사해 보완한다.

- [x] F01 소프트웨어 개발 — 로컬 코드·Git 이력·실행·테스트·검토와 변경 채택을 연결한다.
- [x] F02 건축 — 도면과 공간 모델을 연결하고 설계 변경을 비교한다.
- [x] F03 전자공학 — 회로 매개변수와 시뮬레이션 파형을 연결한다.
- [x] F04 음악 — A09를 바탕으로 구간별 편곡 분기와 동기 재생을 비교한다.
- [x] F05 데이터 과학 — 원본 데이터부터 변환·분석·검증·보고서까지 재현한다.

## 구현·실행 대조

[실행 기록](implementation.md)에 원자료·사용 환경·검사와 남은 인수 조건을 구분한다. 첫 대조 대상은 G01~06, G13~17과 12단계의 입력·결과 추적이다.

- 데모 1·12 중 게임 기획서와 표를 고른 로컬 AI 전달·응답 왕복만 확인했다. [macOS Electron 44.9.2, CLI·입력 버전과 결과](evidence/personal-agent.json). [구현 위치·명령과 제한](implementation.md). G15 게임 빌드부터 계속한다.

- G01~04·06·14~17은 [공통 실행기와 엔진별 어댑터](../../../apps/web/src/ade/game/)에서 구현했다. [macOS Electron 입력·관찰·정지·재개·저장과 재열기, 엔진 3종](evidence/engines.json)과 [기술·명령·제한](implementation.md)을 구분한다. G05·G13은 1만 회 규칙 테스트 후 실험실 통합으로 진행한다. G07~12 실제 편집과 3D 적용, G14 부하, G16 자원 검사도 후속이다.
- 데모 2~4 A01·06·D05는 [세 원화 입력과 프롬프트](../../../apps/web/src/ade/game/concepts.ts) 및 [모델 소스](../../../apps/web/src/ade/game/lumi.ts)가 있다. 인수 내역은 [실행 기록](implementation.md)에 남기며 원본 비교·메시 검사·사람 검토를 별도로 진행한다.

- G05·06·13 [실험실](../../../apps/web/src/ade/game/Simulation.tsx), [재생](../../../apps/web/src/ade/game/replay.ts). [Electron에서 각 1만 회, 4안 병렬·실패 재생·보존·충돌·복원](evidence/simulation.json)과 [입력 버전·명령·남은 검증](implementation.md). 다음은 부분 채택한 조합의 별도 측정과 분야 공통 버전·검증 UI다.
- G05·06·13 [부분 조합 7,878승과 독립 재집계](evidence/partial-adoption.json) 통과. 전체 후보 수치와 다르므로 채택 기록에 분리 저장한다. 기기·사람별 체감 난이도는 검증 범위에 포함하지 않았다.
- G04·G15, P02·F01의 공통 변경 이력은 [분기 및 CLI 후속 편집 인수](evidence/history.json)까지 확인했다. [명령·구현·제약](implementation.md). 분야별 원본·실제 사용자 변경은 별도 검사한다.
- G15·D01·F05 [실행 흐름과 명시적 외부 응답](evidence/workflow.json)의 TS 테스트, 모델 설정 전달, SQLite 조회값 → 통계와 내보내기 통과. [환경·근거·다음 항목](implementation.md). D의 실제 렌더와 F05 전체 분석 절차는 별도다.
- C03·C07·SDK의 선행 계약과 수명은 [외부 설치 검사](evidence/sdk-consumer.json)를 통과했다. G와 나머지 도구는 [같은 채널 계약](channels.md)을 이용한다. 다음 인수는 별개 관측 오브젝트·편집기와 원본 값의 대조다.
- UX·C03·C07 [실제 .wa 연결 인수](evidence/channels.json)에서 수치 표본 201개를 대조했다. [구현 파일과 명령](implementation.md). G03·M01에서 같은 값을 재사용한다.
- SDK·C07 [세 종류 채널과 입력값/메트릭 대조](evidence/extension.json), [재현 절차](channels.md). 현재 범위는 Electron의 무로그인 개인 .wa다.
- G01~04·G15~17 [선택 도구와 별도 편집기·HP·입력 기록](evidence/scene-and-probes.json) 재인수. [검사 조건과 제약](implementation.md). G14의 병목 기준과 지속 표본 검사는 C09에 연결한다.
- C04·M01 오브젝트 [포커스·검색·휠 확대와 축소](evidence/zoom-interaction.json) 확인. [화면과 다음 개선점](implementation.md).
- SDK의 [프레임 안 키보드 복귀와 정보 표시](evidence/extension-editing.json), [실제 경로](implementation.md).
- G14·D05·A05·M10·P04·F05 공통 [독립 검사·반례·원본 보존](evidence/verification.json). [실행 조건과 미인수 범위](implementation.md).
- M03·C04 [축소·편집·확대·재열기](evidence/compact-zoom.json) 재확인.
- C07·SDK [변환율과 메트릭 분리](evidence/extension-multiplier.json) 재인수.
- A03~05·M03·M08·F05 [실제 도구와 단위 출력](evidence/generated-tools.json). [프로젝트 표·파일·채널 검사와 제한](implementation.md).
- P02·04·M09·12 공통 [근거 조회·선택 이유와 가정·실험 연결](evidence/intelligence.json) 및 [구현과 제한](implementation.md).
- M03·C08 [메트릭 축의 실제 원본 좌표·편집](evidence/tool-axes.json) 재검사.
- M03·SDK [입력과 출력을 연결하면서 도구 생성](evidence/wire-compose.json) 통과.
- P05·M03·G15 [실행 문서와 로컬 요청](evidence/living-documents.json), [수행 범위](implementation.md).
- X06 [세 가지 실행 문서 재인수](evidence/living-documents-fit.json). 계수와 게임 입력은 로컬에서 반응하고 실제 응답은 명시한 스냅샷만 저장한다.
- UX·C03·C07 [드래그 중 미저장과 취소, 원본 재열기](evidence/direct-slider.json) 및 [회귀 실행 모음](implementation.md).
- X02 [입력 범위·런타임·파일 해시와 일곱 형식의 외부 실행](evidence/application.json). 단일 HTML에서 남길 원본과 로컬 조작의 경계는 [실행 기록](implementation.md)을 따른다.
- X04·D02~05·D07·D08·D11 [장면 탐색, 재질 연산, 메시·관절, 카메라 복귀와 동기화](evidence/model-views.json). [설계와 화면 근거](implementation.md).
- D01·D02·D06 [GLB·glTF+BIN·FBX·OBJ·USD 및 HDR·관절 매핑](evidence/geometry.json), [버퍼·버전·재현 범위](implementation.md).
- UX · [생산 화면 회귀](implementation.md)에서 표시 영역, 선택 이동, 이전 작업 복귀, 실패 결과의 보존과 재실행을 다시 확인했다.
- X07 · [9종 확장의 실제 게시·이전 버전 복구·함수 설정·독립 소비자](evidence/shelf.json). 배포 때 다른 오브젝트 데이터와 실행 승인을 복사하지 않는다.
- TEAM · SDK [공동 편집 인수](evidence/team-mac.json)에서 오프라인 변경과 런타임 승인 수명이 구분됨을 확인했다.
- HOST · [별도 Linux 배포 복원](evidence/team-linux.json). 물리 기기간 인수(X05·D10)는 별도다.
- C01·02 [실제 모델과 아트의 별도 입력·수신 한도](evidence/spatial-context.json). A06 스타일 승인과 분리한다.
- X01 [기본 통계와 입력 교체·분석·검증·보고서 내보내기](evidence/analysis.json). 독립 검산을 모델의 서술과 구분한다.
- HOST·C02 [팀원의 다른 프로젝트 차단과 선택한 함수만 로컬 모델에 전달](evidence/team-model.json).
- C03·X01 [시안→3D 뷰어 실제 렌더와 통계 함수의 재사용](evidence/workflow-live.json). 최종 스크린샷은 [결과 목록](../../screenshots/canvas-ade-2026-12-15/README.md)에 연결했다.
- X03 [서로 다른 조건, 공통 검토, 발췌 조합](evidence/parallel.json). 모델의 영역별 정답 여부는 별도 검증한다.
- C05 [코드·이미지·표·모델·가설·기획·프롬프트·전체 캔버스의 분기](evidence/branches.json)와 [저장한 실행 흐름](evidence/workflow-order.json).
- C06 [반례와 동료의 독립 undo](evidence/team-time.json), C05 [공통 참조 정리 후 매체별 재검사](evidence/branches-refs.json).
- C10 [두 캔버스 근거와 원본 이동](evidence/cross-canvas.json), [관련 작업 기록](implementation.md). P04는 실제 요구사항 화면에서 별도 검사.
- C08 [9가지 생성 도구의 팀 재실행](evidence/team-tools.json). M03·M08·A04에 공통 매개변수와 채널 사용.
- M01~08·M10·12 [수식·셀·확률·실험 재현](evidence/math-study.json)과 [검사 기준](implementation.md). 미완료는 형식 증명, 관계 그래프, 논문과 UI 보완이다.
- M01~08·M12 [문서 저장·재열기 및 독립 검산](evidence/math-edit.json), [수정 경로와 조건](implementation.md).
- M09·M10 [정리·반례·검사 결과](evidence/math-proof.json)와 [실험](evidence/math-edit.json), [환경·미완성 판정 기준](implementation.md).
- M11 [PDF 2개·주석·인용·역탐색](evidence/math-paper.json)과 [구현·남은 재검사](implementation.md).
- P01·02·06 [요구사항에서 메트릭까지](evidence/product-plan.json). P05의 [아키텍처](../../screenshots/canvas-ade-2026-12-15/plan-architecture.png)도 동일 입력으로 확인했다.
- P03·04·07 [일반 문서·시안 발표와 독립 판정](evidence/product-trace.json). [버전과 관찰 범위](implementation.md).
- P05 [인터페이스와 SQL](evidence/product-data.json) 및 [아키텍처](evidence/product-plan.json). [구현과 범위](implementation.md).
- M11 [페이지·주석·인용 복구 재검사](evidence/paper-note.json).
- F05 기반 · [데이터베이스](evidence/live-database.json)는 사본 저장과 결과 발행을 분리한다. 분석 전 과정 인수와 구분한다.
- D03 기반 · [GLSL](evidence/live-shader.json)의 실시간 코드·결과를 확인했다. 모델 그래프는 별도 인수한다.
- P05 후속 · [실제 응답의 상태 채널과 비공개 입력 분리](evidence/live-http.json).
- F01 기반 · [실제 PTY](evidence/live-terminal.json)를 확인했다. 저장소 변경 인수는 별도다.
- F01 공통 기반 · [서비스 입력과 실제 DOM 회신](evidence/live-web-service.json).
- F01 공통 기반 · [비지원 기기와 등록 경계](evidence/live-window-mac.json).
- 실행 창 [Linux X11](evidence/live-window-linux.json) 실제 창과 독립 출력 파일 대조. 같은 물리 호스트의 격리 환경이다.
- 공통 SDK [React 실행](evidence/react-channels.json)에서 독립 시각화와 읽기·출력·명령 권한 분리를 검사했다. [채널 계약](channels.md) 참조.
- A06·P04 [두 계정으로 검토 절차와 상충 의견 재현](evidence/team-review.json). 실제 에셋의 사람 검토 근거와 구분한다.
- G14 [관측값과 판정](evidence/profile.json) · [편집 뷰](../../../apps/web/src/ade/live/Profiler.tsx) 및 [측정 범위](implementation.md). 게임과 독립적이며 미관측 값은 제외한다.
- D03 [그래프 편집기](../../../apps/web/src/ade/modeling/ScalarEditor.tsx) · [마스크 및 렌더 검증](evidence/shader-graph.json) · [명령과 범위](implementation.md).
- 공통 [규칙과 입력 전이](channels.md#입력을-조건에-따라-분기하기)는 편집기와 외부 도구에서 재사용한다.
- G07~12 [화면과 실행](evidence/authoring.json) · [관련 캡처](../../screenshots/canvas-ade-2026-12-15/README.md). G08은 조건 묶음을 우선순위에 따라 평가하는 선택 트리다.
- A02·A03 [실제 입력 및 SVG·PNG 디코딩](evidence/drawings.json). 한 파일 내 원본·파생본을 따로 추적한다.
- A04·A05 [시트·가이드·구간 검사와 독립 메트릭](evidence/art-style.json). A06은 후속 생성과 다른 캔버스에서 재사용까지 별도 검증한다.
- D09·D10·A07 [프레임별 RGB 대조와 내장 그래프](evidence/compute-tools.json). 에디터 통합과 여러 컴퓨터는 개별 추적한다.
- D09 [실제 장면 프레임·기기 채널·저장](evidence/devices.json)과 [원본 RGB](evidence/compute-tools.json) 확인. D10 [Linux](evidence/linux-render.json)와 독립 물리 기기의 상태를 구분한다.
- A01·A06·A07 [프로젝트 기준·실제 SD 1.5 생성과 변형](evidence/generated-art.json) 인수. [초기 팔레트 실패](evidence/art-palette-v1.json)와 [보완 근거](implementation.md). 창작 의도 사람 판정은 미실행.
- D10 [macOS와 Linux 렌더·대기열 회수 및 강제 종료](evidence/cluster.json) 통과. 같은 Mac의 Linux 컨테이너로 두 번째 물리 기기 인수를 대체하지 않는다. 다음 A08·09와 F04.
- A08·09·F04 [타임라인 생산 앱 인수](evidence/timeline.json). 영상 순서·길이·메모, 파형 선택, 분기 전환·채택·취소와 오래된 원곡 거부, 측정값 분리, FFmpeg 대조를 확인했다. [조건과 재현](implementation.md). 다음 F01·02·03·05.
- G04·G15·C07 [세 입력의 실제 적용, 해제·복귀와 원본 불변](evidence/numeric-probes.json) 및 [세 엔진 회귀](evidence/numeric-engines.json). 다음 F05.
- F05 [원본 선택에서 보고서 재현까지](evidence/data-reproduction.json), [실제 화면과 입력 경계](implementation.md). C09 검사기에 원본 일치·실패·편집한 사본 불일치를 연결했다.
- 공통 도구 탐색 [카테고리와 방향키·Esc·검색·실행 취소](evidence/directory.json). [위치와 크기 회귀](implementation.md).
- F01 [실제 Git 이력·TS 진단·QuickJS·독립 Node·원본 변경·적용](evidence/software.json), [로컬 권한 경계와 실패 복구](implementation.md). 원본은 승인한 변경안만 적용하고 Git은 읽기 전용이다.
- F01·LOCAL [무로그인 프로젝트와 실제 연결 원본·충돌·재열기](evidence/local-files.json) 확인. [개발/생산 화면 차이](implementation.md).
- F03 — `scenarios/` 회로와 기준 파형·시간·연결 노드·CSV/.cir, 잘못된 입력과 복구. macOS Electron 44.9.2 · Linux ngspice `WA_ADE_SUITE=scenario task test:ade:ui` [수치 및 결과 해시](evidence/circuit.json) · [화면](../../screenshots/canvas-ade-2026-12-15/rc-linked.png). 다음 F02.
- D01 · M01 · A09 · G01 — `CanvasView` 및 WebGL·미디어·노트북의 네 단계 보기. macOS Electron [실행 결과](evidence/levels.json)와 [세 엔진 회귀](evidence/levels-game.json). 다음 F02.
- 공통 C04가 13종에서 재사용되는 경로, 네 단계 보기와 [실행 대조표](implementation.md). Linux arm64의 React·기기 게이트웨이에서 `task test:ade:x11` [직접 확인](evidence/live-application.json). 다음 F02.
- F02 — `ade/architecture`와 `wa.floor/v1`의 구현·인수 조건은 [실행 기록](implementation.md), macOS arm64 생산 웹 `WA_ADE_SUITE=architecture task test:ade:ui` [GLB·SVG·입력·복원 근거](evidence/architecture.json) · [동일 카메라 비교](../../screenshots/canvas-ade-2026-12-15/floor-comparison.png). 다음 GAME, D10 복수 실기.
- 공통 도구·G03 [숫자와 코드 변경안을 승인한 원문에 연결하고 재열기](evidence/agent-outputs.json). [모델·버전 범위](implementation.md).
- A01·G11·C03 [WebP 원본과 생성한 시안 세 장 비교, 개별 원본과 선택 출처 복원](evidence/image-handoff.json). [SDK 사용 제한](channels.md).
- G02·G04·C07 [화면 밖 실행기로 인한 대기](evidence/paired-layout-before.json). 가까운 빈 공간을 사용하도록 공통 배치 보완 후 동일 간격 회귀 검사와 개발 앱 12단계 통과. 생산 번들은 별도 기록.
- C04 · G04 · F04 [시간 편집 입력과 작은 매개변수의 조작 분리](implementation.md). 27종 줌·입력 검사를 추가했다.
- G01~17 · [개인 프로젝트 12단계](evidence/linked-journey.json)와 [검증 경계](implementation.md). G16~17의 다른 엔진·프로파일링은 앞의 별도 경로를 유지한다. 사람의 창작 의도 평가는 별도.
- 공통 입력과 축소 보기 [27종·4단계](evidence/ux-27.json) 확인. G·D·A·P·M·F 각 오브젝트의 동작 검증은 분야별 기록을 따른다.
- 공통 버전 탐색 · [키보드 다중 선택](evidence/history-scope.json)과 [서로 다른 3D·이미지·표·가설 비교](evidence/history-hunks.json) 통과.
- D10 [두 실행기에서 Blender 5.2.4 네 프레임 배정·회수와 원본 변경 복구](evidence/paired-workers.json). 실제 컴퓨터 두 대의 [확인 조건](devices.md)은 남아 있다.
- 공통 SDK [전달 종류 구독](channels.md) 및 [실제 표시·취소](evidence/delivery-motion.json) 확인.
- 공통 연결 [양 끝 교체·기존 그래프 해제·새 결과 확인](evidence/rewire.json).
- 공통 SDK와 실시간 협업 [선 교체·권한 독립성·실행 취소](evidence/team-rewire.json) 확인.
- A01 · P01 · M01 · D01 · F02 · UX — [23개 도구를 터치 화면에서 열고 닫기](evidence/responsive.json), [이미지 표시 크기와 원본 해시](evidence/image-extent.json). 기기 구성·명령과 한글 실제 조합기 미실행 범위는 [기록](implementation.md)에 남겼다. 다음은 편집 중 창 회전과 데이터가 많은 화면이다.
- P01 · UX — [문서·목표 편집 중 창 크기 변경](evidence/rotation.json), 입력 위치와 배율 복원. 다음은 연결 수와 미리보기 비용 확인이다.
- M01 · UX — [100개 함수의 입력과 분리된 원격 위치 수신](evidence/dense-canvas.json). [반복 측정](evidence/density-runs.json)에 원격 동기화 시간과 구분한 로컬 샘플 및 복원 실패도 남겼다. 다음은 D01의 독립 사용 흐름이다.
- D01 · D03 · UX — [키보드·다중 파일 드롭·오류·한 번의 취소·복구](evidence/model-import.json). 기존 모델을 보존하면서 범용 추가 시 예제 진입을 분리했다. 다음은 A01 파일 입력이다.
- A01 · UX — [이미지 가져오기](evidence/art-import.json)에서 동일한 파일 처리기로 다중 입력 실수·재시도와 원본 해시 보존을 확인했다. 다음은 도구 탐색이다.
- D01 · A01 · TEAM · SDK — [개인 저장·이동과 충돌](evidence/file-regressions.json)·[실시간 편집과 복구](evidence/collaboration-e2e.json)·[SDK 소비자](evidence/sdk-isolated.json) 통과. 여러 실제 기기 분배는 D10·X05에서 별도 확인한다.
- UX · [생산 감사 결과](evidence/audit-production.json)에서 27개 모두 축소·미리보기의 조작부, 편집·전체 보기와 복귀 포커스를 확인했다. 공통 선택 동작을 사용하는 [기존 UI 시안](evidence/design-states-recovery.json)의 다중 선택과 정본 복구도 독립 검사했다.
- UX · 공통 검색은 [실제 계정의 읽기 전용 전환](evidence/command-viewer.json)을 반영한다. 분야별 권한을 부여하는 명령으로 쓰지 않는다.
- UX · [추가 메뉴 1440·1024·390px와 키보드 탐색](evidence/responsive-tools.json)을 공통 도구와 분야별 폴더에 적용했다.
- P · C04 · [기존 프로토타입·협업 회귀](evidence/design-regression.json) 18/18. 오프라인 편집 수렴·개인 메모·초안과 공동 문서 구분을 유지했다.
- F01·M01 등 공통 조작 [좁은 화면의 터치 해제와 카메라·연결 복원](evidence/touch-recovery.json). 44px 조작 영역, 동작 줄이기와 강제 색상은 각각 해당 브라우저 환경에서 검사했다.
- F01·G03 공용 인스펙터에서 [명령 경로를 승인할 때만 쓰기](evidence/inspector-command.json), [네 오브젝트 사이 수치 대조와 확장 원본 보존](evidence/catalog-final.json).
- D01·M01·F01 공통 [한국어·전각 검색과 키보드로 도구 생성](evidence/command-search.json). 생성된 작업을 남긴 채 이전 위치로 돌아갈 수 있다.
- G03·F01 관찰 채널 [화면 밖의 대상 변경과 취소](evidence/edge-pan.json). 별도 메트릭 입력을 옮길 때 선택을 확정해야만 이전 경로가 바뀐다.
- G01~17 [재사용한 ADE 인터페이스와 템플릿의 재인수](evidence/interaction-batch.json). [게임 제작 12단계](evidence/journey-current.json)에서 기준 7,697승과 개선안별 7,870·8,010·7,902승을 대조했다. 이전 이미지를 사용했고 이번 실행에서 새로 생성하지 않았다.
- F01·M01·G03 등 매개변수 조작에 공통으로 쓰는 [고대비의 이동 경로와 터치 검사](evidence/contrast-recovery.json)를 적용했다.
- M01·F01 [함수 5개·세 연결의 순환 방지와 복원](evidence/cycle-picker.json). 연결 가능 여부와 저장 시점의 동시 변경을 별도로 검사한다.
- M01·G03·F01 공통 연결에서 [연속 드래그·동작 설정 우선순위·원상 복구](evidence/motion-preference.json) 확인.
- G01·03·06·15~17 [장식 효과와 원래 시간축을 분리](evidence/playback-preference.json)하고 사용자 시작·별도 관찰·중지·재시작과 세 엔진 기록을 대조했다.
- X05·D10과 분리해 [단일 Linux 호스트와 두 사용자 복구](evidence/team-linux-recovery.json), [X11 입력과 등록 해제](evidence/window-linux-recovery.json)를 재확인했다. G03·M01 등 공통 채널을 쓸 때 발생한 [호환성 안내 오판](evidence/rewire-issue-before.json)을 [동일 연결 재검사](evidence/rewire-issue.json)로 확인했다.
- C03·04·UX [도구 숨김과 복귀](evidence/quiet-workspace.json). 오브젝트 본문과 카메라를 유지한다. [실행 기록](implementation.md)과 [사용법](ux.md) 참조.
- C03·C04·C07·UX [슬라이더·공식·React·메트릭과 탐색](evidence/first-use.json). 360~1440px 제품 웹에서 터치·키보드 검토와 권한 취소·복구 통과. [실패 좌표](evidence/first-use-before.json), [실행 조건과 코드](implementation.md).
- C03·07·TEAM·UX [대규모 탐색과 개인 권한](evidence/navigator-and-grants.json). 새 프로필 2개에서 보기 전용 전환과 재접속에도 다른 편집자의 측정값을 유지했다. [이전 결과](evidence/navigator-before.json)와 [측정 경계](implementation.md)를 구분한다.
- M01·G01·F01 공통 진입에서 [그림의 입력 반응](evidence/template-preview.json), [도구와 실험·엔진을 포함한 20종](evidence/interaction-core.json)을 대조했다. [회전 시 너비 실패](evidence/rotation-panel-before.json)와 수정은 [실행 기록](implementation.md)에 분리했다.
- G03·G14·P03·M01 등 공통 UX에서 [창 회전·편집기 23종·원격 권한·복원](evidence/responsive-final.json), [키보드와 터치](evidence/controls-final.json), [다중 캔버스와 첨부](evidence/files-final.json)를 확인했다. [실행 조건](implementation.md) 참조.

- G03·14·F05·M01 공통 관측 경로. [지연 시점 실패와 수정](evidence/timer-boundaries.json), [실행 복원과 재개](evidence/profile-deferred.json), [같은 빌드 21종](evidence/deadline-electron.json)에서 표본 유지와 현재 값 만료를 구분했다. [브라우저 42건](evidence/controls-channels.json)과 [Linux 협업](evidence/team-linux-deadlines.json)의 조건은 [실행 기록](implementation.md)에 남겼다.
- M01·G03·C07·UX. [원과 넓이](../../screenshots/canvas-ade-2026-12-15/radius.mp4) 및 [수식과 파형](../../screenshots/canvas-ade-2026-12-15/wave.mp4)에서 [연속 변경과 취소](evidence/motion-records.json)를 확인했다. 같은 [기기 설정 API](channels.md)를 [실제 확장](evidence/extension-motion.json)도 사용한다.
- M01·G03·P03 공통 조작에서 [독립된 수치와 파형, 오프라인 재열기](evidence/offline-motion.json), [초점 복원·입력 철회와 취소](evidence/gesture-red-green.json), [창 회전과 복구](evidence/team-motion.json)를 검사했다. 범위는 [실행 기록](implementation.md) 참조.

### 2026-12-16 · 공통 조작을 먼저 검증

C03·C04·C07의 매개변수 → 함수 → 메트릭에서 입력, 이동, 연결, 로컬 보기 설정을 분리했다. [실패와 반복 실행](evidence/direct-manipulation.json)과 [화면](../../screenshots/canvas-ade-2026-12-16/README.md)은 게임에 의존하지 않는 사용자 흐름이다. G01 게임과 CSV는 같은 조작을 적용하는 후속 통합 사례다.

### 2026-12-16 · C03·C04·C07 공통 조작

[빠른 생성과 입력](evidence/creation-entry.json)에서는 숫자·범위·식·그래프를 채널 오브젝트로 만들고, 표와 TypeScript 원본을 재사용한다. [확대와 이동](evidence/focus-viewports.json)에서는 미리보기 상태로 벽을 옮기고 모델 카메라를 제어한다. `ade/architecture/Drawing`, `modeling/Stage`, `useCameraDrag`를 기준으로 값의 문서 저장과 시점의 창 내부 상태를 구분했다. 다음 검증은 선택 설정과 전용 편집기의 값 검증 일치, 직접 조작·편집 전환 회귀다.

### 2026-12-16 · 수식·공간·원본에서 공통 동작 대조

- M01·F05. 빈 캔버스에서 [슬라이더와 식을 연결](evidence/connect-video.json)하고 [값 인식과 잘못된 입력](evidence/parsing-tests.json), [설정과 취소](evidence/compact-controls.json)를 검사했다. 그래프에서 외부 a 값을 쓰는 동안과 연결을 되돌린 뒤의 SVG 경로를 비교했다.
- F02. [벽·모델·취소와 기준선](evidence/architecture-keys.json), [평면도 미리보기에서 면적과 이름 확인](evidence/floor-semantic.json). [이전 접근성 실패](evidence/floor-semantic-before.json)의 재검사는 별도다.
- G03·G12·A02. [채택한 PNG와 원본 파일 대조](evidence/original-image-roundtrip.json), [웹 오프라인 재열기](evidence/browser-storage-entry.json), [4만 회·실패 시드와 채택 필드](evidence/simulation-inline.json). 예제를 입력 자료로 사용했으며 새 작품의 외부 검토와 구분한다. [실행 조건과 후속 검사](implementation.md).
- D09 관련 [Mac 단일 기기의 C++·Metal 화면 표시와 GPU 처리 시간](metal-canvas.md). 별도 프로세스끼리의 텍스처 전달과 X05·D10의 물리 기기 분산 인수는 이 결과에 포함하지 않는다.
