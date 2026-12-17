# 기능 기획과 참고 분석

## WorkAnything 신규 기능 기획

| 기획 | 범위 | 현재 상태 |
| --- | --- | --- |
| [Canvas 기반 ADE](canvas-ade/README.md) | Three.js·TypeScript 기반 게임 개발부터 시작하는 범용 에이전트 작업 환경과 [분야별 기능](canvas-ade/domains.md) | 2026-12-15 전체 구현 목표 확정. [추적표](canvas-ade/TODO.md)·[구현 메타프롬프트](canvas-ade/implementation-prompt.md) 작성 |
| [직군별 캔버스 템플릿](canvas-ade/templates.md) | 게임 개발, 기획, UI 개발 작업을 편집 가능한 한 캔버스 단위로 생성 | [Studio.wa](../../examples/canvas-templates/README.md) · [여섯 작업](../screenshots/canvas-roles-2026-12-16/README.md) · [Three.js 레벨 조명](../screenshots/harbor-2026-12-17/README.md) |
| [웹 도구 화면 배치](web-tool-screens.md) | 개인 프로젝트 화면 목록·장치별 URL·캔버스 배치와 재사용·독립 Three.js VFX 데모 | 2026-12-04 첫 단계 구현. 분할·전체화면·기기 전환은 후속 |
| [Base64 이미지 입력](base64-images.md) | PNG·JPEG·WebP 검증·기존 첨부 저장·CLI 공통 명령·기존 Base64 읽기 전용 표시 | 신규 구현·격리 인수. 설치 앱 업데이트와 LPF 전체 인수는 별도 |
| [모바일 앱](mobile-app/README.md) | 모바일 자체 프로젝트·캔버스/터치 UX·오프라인 저장·파일 교환·앱 수명·출시 | 2026-11-16 [공통 코어 최소 실험](mobile-app/implementation.md). [MA TODO](mobile-app/TODO.md)의 채택·실기·출시는 미완료 |
| [모바일 커넥션](mobile-connection/README.md) | 내 머신 연결·여러 머신·리버스 터널/릴레이·페어링/권한·문서 동기화·원격 작업 | 2026-11-16 독립 기획·[Orca/Codex 조사](mobile-connection/research.md). [MC TODO](mobile-connection/TODO.md)의 구현·실기 인수는 후속 |
| [GPT Intelligence UI 도입](gpt-intelligence-ui.md) | 외부 에이전트 생성 UI 코드를 기존 HTML 오브젝트로 렌더·조작·저장. 내부 스킬 `wa-gpt-intelligence-ui`의 생성 지침·출력 계약 | 2026-11-15 GIU-01~05 구현·새 생성물 인수. 생산 웹/macOS Electron·협업·격리 Linux ARM64 셀프호스팅, 미실행 플랫폼은 본문 참조 |
| [이미지 원본 비율·가상 자르기](image-sizing.md) | 여백 없는 원본 비율·비율 유지 리사이즈·이미지 직접 드래그 crop | 2026-11-15 React 구현과 검증 범위 |
| [로컬 프로젝트 파일](local-project-files/README.md) | 프로젝트 1파일/다중 캔버스·기존 폴더/새 파일 생성·공통 owner·저장/이행/복구·CLI | 2026-11-14 [구현·macOS 부분 인수](local-project-files/implementation.md). [LPF TODO](local-project-files/TODO.md)의 플랫폼·확장 인수 유지 |
| [프로젝트 폴더·파일 연결](project-folders/README.md) | 다중 로컬 폴더·파일 생성·드래그 배치·원본 편집/외부 변경·내부 오브젝트 보존 | Electron 개인 경로 [구현·부분 인수](project-folders/implementation.md). [PF-01~12](project-folders/TODO.md)의 플랫폼·협업 등 잔여 인수 유지 |
| [Unity UI Toolkit 프리뷰](unity-ui-preview/README.md) | 실제 Unity Editor 렌더·개인 기기 연결·해상도 비교·명시 스냅샷/라이브 공유 | 2026-11-01 기획·정적 조사. [UP-01~13](unity-ui-preview/TODO.md) 구현·실행 인수 미착수 |
| [UI 시안 오브젝트·전체 페이지·통합 뷰어](ui-design-surface/README.md) | 자유 생성·Tailwind 반응형·전체 길이/상태·선택 요소의 외부 AI/CLI 피드백·질문/디자인 스킬·혼합 발표/모의 테스트. HTML/IDE 보존 | 2026-10-27 [UDS-01~12](ui-design-surface/TODO.md) 완료. 생산 웹·실제 Electron/OS IME·두 사용자·복원 검증과 [실행 한계](ui-design-surface/implementation.md)를 구분 |
| [디자인 시스템 오브젝트·DESIGN.md](design-prototyping/design-foundation.md) | YAML 토큰·Markdown 프롬프트·시각적 견본·선택 편집·목업 적용 | 새 오브젝트와 웹 경로 구현. [실행 근거와 잔여 인수](../screenshots/design-system-2026-10-25/README.md) 구분 |
| [패널 간소화](panel-simplification/README.md) | 오브젝트별 선택 도구 막대 중심 편집, 목록·보조 속성 창·배치 도구 정리, 사용 예시와 검증 기준 | 개선 기획 작성. 제품 코드 변경·실제 화면 검증 미실행 |
| [UX·디자인 프로토타이핑 개선](design-prototyping/README.md) | Stitch 관찰 기반의 단계별 도구 노출·디자인 문맥·생성 초안·대안 비교·부분 수정·연결/시연 | A 기준선·계약 확정, B~E 구현 진행. 최신 [맥락·대안·부분 수정](design-prototyping/cde-implementation.md)은 구현 우선·최소 검증. [실행 기록](design-prototyping/implementation.md)과 잔여 인수를 구분하며 [TODO](design-prototyping/TODO.md)에서 새 인수 추적 |
| [HTML 화면 오브젝트·Three.js 템플릿](html-object.md) | 기존 IDE와 별도로 단일 HTML 실행 화면·인스펙터 편집·로컬 템플릿 | 구현 추가·템플릿 자산 생성. 사용자 요청으로 새 테스트·lint·종합 검증 미실행 |
| [도킹 레이아웃 — 탭과 분할 작업 공간](docking-layout/README.md) | 여러 캔버스·탐색·레이어·속성의 탭 이동·분할·개인 배치 복원 | 신규 기획·구현 미착수, IDE보다 우선 |
| [캔버스 IDE — 프로젝트 코어·런타임](canvas-ide/README.md) | 문서·코드·UI·CSV/JSON·실행 화면의 파일/프로젝트 코어, 코드 기반 런타임과 IDE 확장 | 관리형 파일·정적 웹·게임/일반 웹·두 사용자 [새 검증](canvas-ide/validation.md), 전체 진행 중. [작업 목록](canvas-ide/TODO.md)과 도킹 인수 분리 |
| [Progressive UI — shadcn 기반 실시간 목업·프로토타입](progressive-ui/README.md) | JSON 패치의 점진 조립·Spec 편집·화면 연결·Play·개인 저장·협업과 독립 검증 기준 | [제품 구현·검증과 미완료 범위](progressive-ui/implementation.md), 전체 완료 아님 |

신규 제품 기획은 아래 Pen 원본 분석과 구분한다. 각 폴더의 기획서와 원자료를 함께 읽으며, 라이브러리 조사나 문서 검사만으로 제품 완료를 표시하지 않는다.

## Pen 1.2.18 기능별 구현 분석

분석일: 2026-10-20. 대상은 제공된 **Pen 1.2.18** (`dev.pencil.desktop`)이다. 사용자가 제시한 21개 기능을 각각 독립 문서로 분석했다. “Create every detail”, “Build with structure”, “Feel right at home”은 분류 문구로, “120 FPS”는 성능 주장으로 다룬다.

이 문서 세트는 실제 번들 코드·스키마·가이드에 대한 **정적 역공학**이다. Pen·번들 agent·MCP 서버·WASM을 실행하지 않았다. 기능을 직접 조작한 결과, 출력 이미지의 시각 검증, 성능 benchmark, 두 사용자의 공동 편집 검증은 없다. 현재 공개 서비스나 다른 버전에 같은 구현이 유지된다는 주장도 아니다.

## 기능 목록과 읽을 내용

| 분류 | 기능 문서 | 이번에 추적한 구현 |
| --- | --- | --- |
| Create every detail | [Pen tool](pen-tool.md) | path 생성·곡선 편집·SVG 붙여넣기 |
| Create every detail | [Gradients](gradients.md) | linear/radial/angular, mesh patch·색 보간 |
| Create every detail | [Shaders](shaders.md) | source 변환·SkSL RuntimeEffect·uniform·텍스처 |
| Create every detail | [Effects](effects.md) | 효과 배열·레이어 합성·그림자·blur |
| Create every detail | [Scale](scale.md) | 기하·텍스트·선·padding·효과의 재귀 배율 |
| Create every detail | [Pixel grid](pixel-grid.md) | 그리드 표시와 정수·반픽셀 보정 |
| Create every detail | [Snapping](snapping.md) | 후보 탐색·edge/center·가이드, 독립 등간격 snapping은 미확인 |
| Build with structure | [Flex layout](flex-layout.md) | fill/hug·정렬·절대 배치·layout 계산 |
| Build with structure | [Components](components.md) | prototype·instance·속성 override와 저장 |
| Build with structure | [Component slots](component-slots.md) | slot 후보·고유 children·교체 계약 |
| Build with structure | [UI libraries](ui-libraries.md) | `.lib.pen` import·별칭·복구·문서와 코드의 차이 |
| Build with structure | [Variables](variables.md) | typed 변수·테마·참조 해석·변경 전파 |
| Build with structure | [Layers panel](layers-panel.md) | 트리 가상화·이름·순서·숨김·재부모화 |
| Build with structure | [Built-in design skills](built-in-design-skills.md) | 번들 가이드·스타일 registry·custom 스킬 |
| Feel right at home | [Smooth performance / 120 FPS](smooth-performance.md) | render scheduling·culling·자산·pan/zoom, 측정 한계 |
| Feel right at home | [Familiar shortcuts](familiar-shortcuts.md) | action registry·modifier·키보드 문맥 |
| Feel right at home | [Measurements](measurements.md) | hover/Alt·좌표·거리 계산·화면 표시 |
| Feel right at home | [Open design format](open-design-format.md) | JSON·public/private 스키마·로드·직렬화·복구 |
| Feel right at home | [Export at any size](export-at-any-size.md) | Skia raster/PDF·해상도 제한·자산 settling |
| Feel right at home | [Slides & presentations](slides-presentations.md) | deck 구조·순서·발표 모드·탐색·PDF |
| Feel right at home | [Share your work](share-your-work.md) | snapshot/live 게시·해시·업로드·링크 접근 계약 |

각 문서는 제품 동작, 데이터 모델, 실제 코드 경로, 예외와 미확인, 후속 실행 시나리오를 구분한다. WorkAnything 적용 부분은 원본 구현의 사실이 아니라 **별도 설계 제안**이다. 선택한 UI·Rust·협업 엔진이 확정됐다는 의미가 아니다.

## 원본 식별과 근거 경로

| 입력 | 식별 |
| --- | --- |
| `Pen.app/Contents/Resources/app.asar` | 235,862,899 bytes; SHA-256 `6faaaf51626805f37818da3d6a3a8af89be004b8e915042f8725d3aa9a2eb439` |
| renderer `out/editor/assets/index.js` | 8,507,287 bytes; SHA-256 `932665e5eb0a9c7b9ef60b36b583ec0defe50ce9bcd50fc2a940d56abe2a2f46` |
| packed 텍스트 추출본 | 389개; [추출 manifest](../analysis/evidence/extracted-files.json)의 member·크기·해시·archive offset |
| unpacked `pen-dev` 문서 | 15개; [문서 manifest](../analysis/evidence/packaged-skill-documents.json)의 경로·크기·해시 |

본문의 `out/...`, `node_modules/@ha/...`는 **ASAR member 경로**다. 로컬에서는 `.analysis/pen-extracted/` 아래 같은 상대 경로로 읽는다. 번들 가이드의 `pen-dev/...`는 `Pen.app/Contents/Resources/app.asar.unpacked/out/skills/` 아래 경로다. `.analysis`의 추출 코드는 분석 입력이며 제품 소스나 배포할 문서의 복제물이 아니다.

줄 표기는 읽기 쉬운 파일의 1 기반 행 번호다. Minified renderer는 **0 기반 UTF-8 byte offset**과 함수·literal을 함께 적었다. UTF-16 JavaScript 문자열 index와 다르며, 동일 파일의 hash를 먼저 확인해야 한다. “부근” 또는 범위 표기는 주변 제어 흐름을 가리키며 exact 함수 시작점으로 해석하지 않는다. 난독화된 짧은 symbol은 이 번들에만 유효하다.

## 근거 수준과 REA 범위

| 수준 | 뜻 |
| --- | --- |
| 코드 확인 | 제공된 byte에서 실제 조건·데이터 변환·호출을 읽음; 실행 성공과 다름 |
| 스키마 확인 | 저장·요청 타입과 제약을 확인; 모든 호출부·서버 강제와 다름 |
| 번들 문서 주장 | 사용자·agent용 가이드의 설명; 구현 또는 실행 증명이 아님 |
| 추론 | 관찰한 구조가 시사하는 설계 이유·적용 가능성 |
| 미확인 | 미분석 native/WASM·서버·실행·복수 사용자·배포 환경의 영역 |

기존 REA parent Evidence `ev_870bf0ef466827d8d6853497627dd7077bb763aab36c0ec87edb147ff03d10f4`는 **14개 선별 desktop/IPC/storage 파일**의 분석이다. Application coverage `partial`, semantic coverage `unknown`이다. 이번 기능 문서의 대형 renderer 제어 흐름은 직접 소스 독해로 확인했으며, 이 REA 그래프가 21개 기능 전체의 의미 분석을 완료했다고 주장하지 않는다.

이번 작업에서는 원본 REA Evidence로부터 `task analysis:summary`를 실행해 새 요약을 `.analysis/task-runs/summary-7uo21g7n/summary.json`에 남겼다. 기존 Evidence ID·한계는 [기존 재현 기록](../analysis/reproduction.md)에서 확인한다. 전체 ASAR 분석의 unpacked Claude 실행 파일 해시 불일치도 해소됐다고 주장하지 않는다.

## 재현과 문서 검증

원본 앱·plist, 389개 추출본, 15개 가이드 **406개 파일**을 보존된 manifest의 hash와 크기로 대조했다. 결과는 `.analysis/task-runs/feature-sources-btlhmzwh/verification.json`이다. 이는 기존 기록과 입력 byte의 일치이며 게시자 신원 인증·실행 검증이 아니다.

```sh
task analysis:features:verify
task analysis:feature-source -- out/editor/assets/index.js 'async function Nv(' --context 900 --limit 1
task analysis:feature-source -- out/editor/assets/index.js --at 1588609 --context 1200
task analysis:feature-source -- pen-dev/guide/components.md 'cross' --context 500
task docs:check
task check
```

검색 도구는 입력을 literal로 처리하고 제한된 문맥·hash·byte·행만 출력한다. 대상 코드를 import/require/eval하지 않는다. `analysis:features:verify`는 실행할 때마다 새 `.analysis/task-runs/` 기록을 만들며 이전 증거를 덮어쓰지 않는다. 추출본이 없는 환경은 [분석 재현](../analysis/reproduction.md)과 `task analysis:extract`를 먼저 확인한다. 새 추출 디렉터리는 별도 생성되므로 두 기능 task에 `--extracted-root .analysis/task-runs/<새 extract 디렉터리>/pen-extracted`를 전달한다. 이 옵션을 생략하면 기존 `.analysis/pen-extracted/`를 사용한다.

`task check`는 문서 형식과 존재하는 레퍼런스 checkout 검증이다. 기능 동작·120 FPS·내보내기 품질·실시간 협업·셀프호스팅 테스트를 뜻하지 않는다.

## 후속 조사에서 우선 구분할 것

1. **가이드와 코드의 차이:** cross-file component 참조는 가이드의 제한 설명과 달리 library import·별칭·loader 코드가 확인된다.
2. **포맷과 구현의 차이:** shader 문서의 WebGL fragment GLSL 표현과 실제 SkSL 변환·RuntimeEffect 경로를 구분한다.
3. **홍보와 측정의 차이:** 큰 캔버스 최적화 코드가 있어도 120 FPS를 측정한 것은 아니다.
4. **게시와 동기화의 차이:** live 링크 업데이트가 사람 간 동시 편집·수렴을 증명하지 않는다.
5. **client와 서버의 차이:** access schema·signed URL이 있어도 서버 권한·회수·백업 구현은 미확인이다.

WorkAnything은 [README](../../README.md), [TODO](../../TODO.md), [설계 문서](../README.md)의 **실시간 공동 편집과 완전한 셀프호스팅**을 최우선으로 유지한다. 각 문서의 확인되지 않은 동작을 제품 완료 항목으로 옮기지 않는다.
