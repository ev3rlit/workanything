# UX·디자인 프로토타이핑 개선의 근거

작성일: 2026-10-25. 이 문서는 [개선 기획](README.md)과 [작업 목록](TODO.md)의 근거를 묶는다. 아래 내용은 기획 당시의 조사 근거다. 현재 구현·새 실행 결과는 [구현 기록](implementation.md)에서 따로 갱신하며, 외부 화면 관찰·기존 구현·설계 제안·실행 검증을 구분한다.

## 먼저 보는 원자료

1. [Stitch 벤치마크 분석](../../analysis/stitch-ux-2026-10-25/README.md)과 [관찰 원문](../../analysis/stitch-ux-2026-10-25/benchmark.json): 직접 조작한 화면과 그에 대한 해석을 분리한 1차 입력이다.
2. [원본 스크린샷 목록](../../screenshots/stitch-ux-2026-10-25/README.md): 1920×815 JPEG 10장과 WorkAnything 정리 캔버스의 결과 화면을 구분한다. [확인 기록](../../analysis/stitch-ux-2026-10-25/evidence-manifest.json)은 원본·첨부 해시와 캔버스 저장을 확인한 자료다.
3. [Progressive UI 구현·검증 기록](../progressive-ui/implementation.md)과 [표현 계약](../progressive-ui/presentation.md): 새 개선이 재사용할 제품 기반을 확인한다. 최초 [Progressive UI 기획서](../progressive-ui/README.md)의 당시 미구현 문구를 현재 상태로 인용하지 않는다.

Stitch 관찰은 한 계정·데스크톱 Chrome의 시작 화면과 기존 프로젝트를 대상으로 했다. 편집기 외곽 UI가 분석 대상이며, 캔버스 내부의 F1 생성 웹사이트는 제외했다. **새 AI 생성·가져오기·Play 실행·공유·내보내기의 성공을 직접 확인하지 않았다.** 모드 메뉴·명령 메뉴·미리보기 메뉴의 존재가 해당 기능의 품질이나 동작 성공을 증명하지는 않는다.

## 관찰에서 개선안으로 연결

아래 오른쪽 열은 WorkAnything의 제안이며 Stitch의 내부 구현을 설명하지 않는다. A1~A10은 관찰 원문의 ID다.

| ID·원본 | 직접 관찰 | 이번 기획에 적용할 방향 |
| --- | --- | --- |
| A1 · [시작 화면](../../screenshots/stitch-ux-2026-10-25/03-home.jpg) | 중앙의 큰 프롬프트, 입력창 안 App/Web 선택, 왼쪽 프로젝트 목록, 두 보조 시작 버튼이 있다. | 빈 캔버스·템플릿의 빠른 진입을 유지하고, 생성 진입은 선택적으로 제공한다. 생성 전에 긴 필수 설정 폼을 강요하지 않는다. |
| A2 · [기본 편집기](../../screenshots/stitch-ux-2026-10-25/01-editor-idle.jpg) | 좁은 주변 도구와 하단 입력창·로그를 사용하며 넓은 고정 인스펙터가 보이지 않는다. | 콘텐츠 공간을 우선하고 기존 탐색·속성 도킹의 접기·재열기·복원을 활용한다. 저장·오프라인·권한 상태의 가시성은 유지한다. |
| A3 · [선택 상태](../../screenshots/stitch-ux-2026-10-25/07-object-selected.jpg) | 화면 선택 후 Generate·Modify·Preview·More와 선택 테두리·대상 칩이 나타났다. | 현재 대상에 필요한 짧은 동작을 가까이 표시하고, 생성에 포함되는 화면·요소를 명시한다. 도구가 콘텐츠를 가리는 비용도 평가한다. |
| A4 · [Modify 메뉴](../../screenshots/stitch-ux-2026-10-25/08-modify-menu.jpg) | Edit·Annotate·DESIGN.md가 하위 메뉴로 나타나고 단축키를 함께 표시한다. | 목적별 메뉴와 이해하기 쉬운 동사를 사용한다. 스타일·연결·생성의 상세 기능은 필요한 단계에서 펼친다. |
| A5 · [생성 모드](../../screenshots/stitch-ux-2026-10-25/04-mode-disclosure.jpg) | 기본 표시에는 짧은 이름만, 펼친 메뉴에는 설명·모델 정보·선택 표시가 있다. | 기본 표시를 짧게 유지하되 연결을 선택할 때 실제 capability·실행 위치·비용 경계를 설명한다. 확인하지 않은 속도·품질 모드를 약속하지 않는다. |
| A6 · [가져오기 화면](../../screenshots/stitch-ux-2026-10-25/05-import-dialog.jpg) | DESIGN.md·파일·GitHub·웹사이트·추가 지시를 별도 세로 폼으로 모았다. | 디자인 맥락·참조 입력을 별도 단계에 정리하되, 지원 형식과 완료 동작을 명확히 한다. URL 추출·파일 변환 지원은 실제 구현 범위를 따로 정한다. |
| A7 · [로그 패널](../../screenshots/stitch-ux-2026-10-25/06-agent-panel.jpg) | 작은 Agent log 요약과 상세 설명 패널이 있으며 접기·재열기 진입점을 확인했다. | 생성 상태 요약과 상세 로그를 나눈다. 취소·실패·미저장·마지막 정상 초안의 복구 경로는 접근 가능하게 유지한다. |
| A8 · [명령 메뉴](../../screenshots/stitch-ux-2026-10-25/10-command-menu.jpg) | ⌘K로 검색 입력·명령·단축키 목록이 열리고 Escape로 닫혔다. | 숨긴 기능을 찾을 공통 경로를 제공하며 메뉴 이름·검색어·단축키를 맞춘다. 기본 작업은 기능 이름을 몰라도 시작할 수 있어야 한다. |
| A9 · [프로젝트 메뉴](../../screenshots/stitch-ux-2026-10-25/02-project-menu.jpg) | 돌아가기·공유·다운로드·복제·설정·삭제가 한 메뉴에 모였다. | 문서 관리와 화면 편집 명령의 위치를 구분한다. 개인 저장과 팀 공유의 대상·범위를 계속 알려준다. |
| A10 · [Preview 메뉴](../../screenshots/stitch-ux-2026-10-25/09-preview-menu.jpg) | 새 탭·QR·기기 크기·Full Height가 함께 표시되고 기기 치수를 제공한다. | 시연 진입과 보기 크기 선택을 연결한다. 실제 화면 이동·입력·초점 복구·반응형 결과를 별도로 인수한다. |

`01`과 `07`은 줌이 20%·24%로 달라 공간 절감률을 계산할 수 없다. 가져오기 캡처는 하단이 잘려 폼 끝과 완료 버튼을 확인하지 못했다. 작업 시간·오류율·학습 비용을 측정하지 않았으므로 “Stitch 방식이 더 빠르다”는 결론은 내리지 않는다.

## Google 공식 발표의 사용 범위

[Introducing “vibe design” with Stitch — Google Labs, 2026-03-18](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/)는 무한 캔버스, 프로젝트 맥락을 이용하는 에이전트, DESIGN.md, 프로토타입 미리보기라는 제품 방향을 설명한다. 앞선 벤치마크에서 확인한 **과거 공식 발표**를 참고하며 이번 문서 작성에서 새 웹 조사나 기능 실행을 하지 않았다.

이 발표는 디자인 맥락을 재사용하고 화면을 반복 개선하는 흐름의 참고다. 발표의 기능 설명을 이번 Stitch 실행 성공이나 WorkAnything 구현 완료로 옮기지 않는다. 발표에 포함된 MCP 지원도 WorkAnything의 새 요구로 가져오지 않는다.

## 재사용할 WorkAnything 기반

| 근거 | 문서에서 확인되는 기반 | 새 개선과의 경계 |
| --- | --- | --- |
| [Progressive UI 구현 기록](../progressive-ui/implementation.md) | AI 없는 UI 화면 편집, 개인 생성 초안, SSE/CLI 스트림, 검토 적용, 화면 연결·Play, portable 출력과 기록에 명시한 실행 근거 | 생성 결과의 일반적인 자유 출력 품질과 실제 대상 사용자 평가를 통과한 것으로 확대하지 않는다. 초기 템플릿·홈 후속의 검증 한계도 별도로 유지한다. |
| [반응형·시안 스타일](../progressive-ui/presentation.md) | `wa.shadcn.mockup@1.1.0`, 화면별 design·viewport·내장 이미지·허용 style/responsive, 앱 테마와 시안 스타일 분리 | 새 기획은 이 표현 계약을 재사용한다. 임의 HTML·CSS·JS를 UI Spec으로 개방하거나 앱 DESIGN.md를 시안에 강제하지 않는다. |
| [도킹 구현](../docking-layout/implementation.md)·[요구사항](../docking-layout/README.md) | 탐색·레이어·속성·캔버스 탭과 개인 배치, 최대화·복귀, 활성 문맥 | 새 UX의 패널 배치에 기존 도킹을 활용한다. 동일 문서의 여러 보기·독립 카메라 같은 후속 항목을 이미 지원한다고 가정하지 않는다. |
| [HTML 오브젝트](../html-object.md) | 캔버스의 실행 화면, 인스펙터의 원문·실행 제어, 로컬 제한 프레임 | UI 화면의 선언형 Spec과 HTML 원문을 하나의 정본으로 합치지 않는다. 캔버스 IDE를 HTML 오브젝트로 대체하지 않는다. |
| [캔버스 IDE](../canvas-ide/README.md)·[작업 목록](../canvas-ide/TODO.md) | 파일·프로젝트·코드 기반 실행과 해당 인수 범위 | 디자인 프로토타입 개선이 IDE의 파일 정본·기기 실행·권한을 다시 정의하지 않는다. |
| [개인 작업 요구](../../design/react-personal-workspace.md)·[CLI·에이전트 절차](../../../skills/README.md) | 무로그인 개인 저장, 명시적 팀 공유, 기존 사용자 모델·CLI·Agent Skills·플러그인 연결 | 생성은 선택적이다. 개인 자료의 외부 전송 범위와 정식 문서 적용 범위를 각각 보여준다. |

위 표는 기존 문서에 기록된 범위를 읽은 결과다. 이번 기획 작성에서 제품 코드·renderer·모델·협업·자체 설치를 새로 실행 검증하지 않았다.

### 이번 기획 준비에서 확인한 생성 경로의 간극

[현재 ProgressivePanel](../../../apps/web/src/ProgressivePanel.tsx)의 `generate`·`applyDraft`를 읽어 다음을 확인했다. 아래는 소스 확인이며 이번 실행 검증 결과가 아니다.

- 실제 모델 생성은 Electron의 `workanythingPersonal` 스트림 bridge를 요구한다. bridge가 없는 웹에서는 JSON 파일과 수동 편집을 안내한다. 개선 기획이 일반 브라우저의 모델 연결을 이미 제공하는 것으로 표현해서는 안 된다.
- 현재 모델 요청은 공통 `UI_STREAM_PROMPT`와 사용자 프롬프트를 결합한다. 선택한 원본 화면·요소·디자인 규칙·자산을 명시적으로 묶은 생성 맥락 계약은 이 요청에 없다. 이번 개선에서 대상·참조·전송 범위를 보여주는 입력을 설계할 이유다.
- 초안 적용은 기준 화면의 정본 비교와 권한·미전송 변경 검사를 거친 화면 단위 diff다. 현재 코드를 복수 시안 관리나 요소별 부분 적용의 구현으로 세지 않는다. 부분 수정·안 비교는 새로운 계약과 인수 기준이 필요하다.
- [기존 실제 모델 기록](../progressive-ui/implementation.md)의 소형 Qwen 성공은 고정 구조 제약 아래 문구를 생성한 결과다. 자유 생성 품질이나 다양한 디자인의 일관성을 입증한 결과로 사용하지 않는다.

## 세 레퍼런스의 소스 비교

[레퍼런스 안내](../../../reference/README.md)를 먼저 읽고 [고정 commit 목록](../../../reference/sources.lock.json)과 실제 checkout HEAD를 대조한 뒤 아래 파일을 확인했다. 전부 읽기 전용 소스 비교이며 외부 앱의 실행·성능·협업 성공을 확인한 결과가 아니다. 외부 소스를 제품에 복사하지 않았다.

| 프로젝트·commit | 읽은 소스 | 적용할 점과 차이 |
| --- | --- | --- |
| FigCraft · `594dc8c6cf50a03b6d88abce877794f286f759b9` | [proto.rs](../../../reference/figcraft/crates/doc/src/proto.rs)의 `Trigger`·`Action` | 이벤트와 화면 이동·뒤로 가기·overlay 등의 동작을 명시적 타입으로 구분한다. WorkAnything은 기존 허용 액션과 검증 경계를 유지하며 레퍼런스의 전체 이벤트·조건식·외부 URL 기능을 자동 도입하지 않는다. |
| Desigma · `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [prototype.rs](../../../reference/desigma/crates/desigma-doc/src/prototype.rs)의 `Action` | 출발 이벤트와 목적 화면·overlay·변수 동작을 구분해 연결을 검토하는 데 참고한다. 원문의 외부 URL·미디어·표현식 기능은 WorkAnything의 지원 선언이 아니다. |
| OpenPencil · `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [op-preview-core/src/lib.rs](../../../reference/openpencil/crates/op-preview-core/src/lib.rs)의 Preview 세션 설명 | 작성 문서와 시연의 입력·history·상태를 분리하는 경계를 참고한다. 해당 Rust/Jian 런타임을 React renderer에 이식한다는 결정은 하지 않는다. |

신규 의존성 설치나 라이브러리 선정은 하지 않았다. 기존 React·json-render/shadcn·Yjs·Rust 검증·도킹을 우선 재사용하며, 부족한 부분은 구현 단계에서 적합성·라이선스·유지보수·배포 비용을 확인한 뒤 결정한다.

## 기획 전체에 적용되는 제품 요구

[루트 제품 정의](../../../README.md), [작업 규칙](../../../AGENTS.md), [전체 TODO](../../../TODO.md)가 우선한다. WorkAnything은 다양한 오브젝트를 함께 편집하는 FigJam에 가까운 캔버스이며, 디자인 프로토타이핑은 그 안의 작업 흐름이다.

- 로그인·모델 연결 없이 수동 생성·편집·저장·재열기를 제공한다. 개인 저장과 팀 공유는 명시적으로 구분한다.
- 사용자의 기존 모델·구독·에이전트를 재사용한다. WorkAnything 전용 AI 구독·크레딧·토큰 중개 요금이나 자동 유료 전환을 추가하지 않는다. CLI·Agent Skills·플러그인 연결을 유지하며 MCP는 이번 구현·완료 조건에서 제외한다.
- 공동 편집·권한·사용자별 undo·오프라인 복구와 셀프호스팅 요구를 유지한다. 개인 생성 초안과 장치별 경로·프로세스·비밀정보는 공유 문서에서 분리한다.
- 새 검증은 현행 Taskfile의 일반 test·lint·check·build·e2e 경로를 따른다. 제거한 verify 계열 태스크나 프로젝트용 Python 스크립트를 새로 만들지 않는다.

이 근거 문서의 작성은 개선 구현·생성 품질·사용성 인수의 완료가 아니다. 후속 결과는 [작업 목록](TODO.md)의 개별 항목과 새 실행 근거로 판정한다.
