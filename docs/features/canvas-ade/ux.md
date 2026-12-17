# ADE 오브젝트 사용성 점검

[직군별 시작 화면](templates.md)에서 한 번의 선택으로 연결된 캔버스를 만든다. [화면 자료](../../screenshots/canvas-roles-2026-12-16/README.md)에서 처음 보는 사람의 배치와 저장된 개인 시점을 구분한다.

[제품 기준](README.md) · [검사 목록](TODO.md) · [채널과 SDK](channels.md) · [실행 환경과 날짜별 결과](implementation.md) · [실제 화면](../../screenshots/canvas-ade-2026-12-16/README.md)

작업자는 필요한 대상을 캔버스에서 직접 조작하고, 설정과 검토는 선택한 때만 연다. 실행 결과와 그 결과를 만드는 다른 오브젝트를 나란히 볼 수 있어야 한다. 게임은 이 공통 구조를 확인하는 한 사례다.

[빈 캔버스에서 슬라이더와 그래프 만들기](../../screenshots/canvas-ade-2026-12-16/connect.mp4) · [주파수 → 함수 → 파형](../../screenshots/canvas-ade-2026-12-15/wave.mp4) · [반지름 → 원 → 넓이](../../screenshots/canvas-ade-2026-12-15/radius.mp4)

## 빈 곳에서 시작하기

1. 개인 프로젝트의 캔버스에서 빈 곳을 두 번 누른다. 키보드로는 캔버스에 초점을 두고 선택을 해제한 뒤 Enter를 누른다.
2. `0.5..4`를 입력하고 Enter를 누른다. 다른 빈 곳에서 `y = sin(a*x)`를 입력한다. [완성 화면](../../screenshots/canvas-ade-2026-12-16/connected.png)
3. 슬라이더에 마우스를 올리고 오른쪽 점을 잡아 그래프로 끈다. 입력 후보에서 `a`를 고른다. 슬라이더를 움직이면 값을 놓기 전부터 곡선이 변한다. Esc로 취소하거나 놓은 뒤 실행 취소로 한 번에 되돌린다.
4. 슬라이더 자체를 옮길 때는 위쪽 손잡이를 끈다. ⌘ 또는 Ctrl을 누른 채 본문을 끌어도 된다. Space를 누른 채 끌면 캔버스가 움직인다.
5. 보기 → 관련 연결선만 보기를 켜면 가만히 있을 때 선이 사라진다. 오브젝트를 가리키거나 고르면 관련 선이 보인다. 이 설정은 사용자와 캔버스별로 기억한다.

| 만들고 싶은 내용 | 빈 곳에서 입력하거나 붙여넣을 내용 | 바로 할 수 있는 작업 |
| --- | --- | --- |
| 숫자 | `42` | 숫자를 좌우로 끌거나 방향키로 바꾼다. |
| 범위 | `0..100` | 슬라이더를 움직인다. 선택 도구의 [값과 범위](../../screenshots/canvas-ade-2026-12-16/parameter-options.png)에서 값·최솟값·최댓값·간격·단위를 함께 바꾼다. |
| 식과 그래프 | `sin(x)`, `y = x²` | 다른 오브젝트의 출력을 변수에 연결한다. |
| 색 | `#FF5533` | 해당 색으로 만든 원을 배치한다. |
| 도구 | `원`, `평면도`, `3D` | [검색 결과](../../screenshots/canvas-ade-2026-12-16/find-circle.png)에서 도구를 고른다. |
| 자료 | CSV·TypeScript·이미지 붙여넣기, 공개 웹 주소 | 표의 셀이나 코드를 편집하고 이미지와 브라우저를 배치한다. 붙여넣을 때 코드를 실행하지 않는다. |

## 예제로 시작하기

Mac에서 `task ade:solstice`를 실행하고 [천문항](solstice.md)을 연다. 장면을 두 번 누르고 P로 비행하거나 2를 누르고 W로 다리를 걷는다. N으로 밤을 켜고 6으로 등대를 돌아볼 수 있다. 장면 안에 설정이나 수치를 띄우지 않는다. **황혼과 렌더링 지표** 캔버스에만 슬라이더와 두 개의 그래프를 둔다. **네 시점**에서는 언덕·천문대·해협·등대 중 하나를 두 번 눌러 둘러보고 R로 해당 구도로 돌아온다.

1. 개인 프로젝트에서 템플릿 → **오브젝트 연결**을 연다. [넓은 화면](../../screenshots/canvas-ade-2026-12-15/first-1440.png)에서는 오른쪽, [좁은 화면](../../screenshots/canvas-ade-2026-12-15/first-390.png)에서는 아래에 파형이 있다. 슬라이더를 바로 움직여 본다. 움직이는 도중 Esc로 취소하고, 놓은 뒤에는 한 번의 실행 취소로 복구한다.
2. 도구를 추가하려면 ⌘K 또는 Ctrl+K로 [이름을 검색](../../screenshots/canvas-ade-2026-12-15/command-find.png)한다. `함수`, `ADE 슬라이더`, `glTF`처럼 입력한다. 왼쪽 [추가 메뉴](../../screenshots/canvas-ade-2026-12-15/command-add.png)에서도 같은 이름을 사용할 수 있다. 작업 위치가 바뀐 뒤 Alt+←로 돌아가도 추가한 도구는 남는다.
3. 오브젝트에 마우스를 올리거나 선택하면 연결점이 나타난다. 출력을 빈 곳으로 끌어 새 측정기를 만들거나 입력에서 반대 방향으로 끌어 값을 만드는 도구를 추가한다. 선을 누르고 한쪽 끝을 끌면 원본을 바꿀 수 있다. 키보드로는 해당 조작점을 열어 방향키와 Enter로 고른다.
4. 오브젝트 편집은 Enter 또는 두 번 누르기로 시작한다. 전체 보기는 작업 공간을 일시적으로 넓힌다. Esc는 열려 있는 메뉴나 아직 놓지 않은 값을 먼저 취소한다. 편집을 마치면 선택과 카메라를 유지한다. 원본을 따라 이동한 경우 Alt+←로 이전 작업 위치로 돌아간다.
5. 게임에서 움직임만 보려면 게임 화면을 연다. 속도·중력·생성률은 [별도 입력과 메트릭](../../screenshots/canvas-ade-2026-12-15/probe-values.png)으로 관찰한다. 입력 또는 코드 오류는 선택 도구·편집기에서 다룬다. 실행 권한을 선 모양이나 거리에서 추론하지 않는다.

## 꼭 필요한 것만 남기기

- ADE가 있는 캔버스 왼쪽에는 [선택·이동·추가](../../screenshots/canvas-ade-2026-12-15/compact-tools.png)가 남는다. 펜은 P, 그 외의 도구는 추가 메뉴나 명령 검색을 쓴다. 변경 이력이 생기면 실행 취소와 다시 실행이 나타난다.
- **보기 → 도구 숨기기** 또는 ⌘+백슬래시(Ctrl+백슬래시)로 [작업 중인 화면](../../screenshots/canvas-ade-2026-12-15/canvas-only.png)을 넓힌다. 열어둔 메뉴와 입력을 마치고 Esc를 누르거나 ‘도구 표시’를 누르면 [이전 패널과 선택](../../screenshots/canvas-ade-2026-12-15/canvas-return.png)이 돌아온다. 보기를 바꿔도 실행 취소 기록에 들어가지 않는다.
- 검색에는 오브젝트 이름을 먼저 보여 준다. Enter로 첫 결과를 열거나 ↓로 목록에 들어간다. 연결을 찾으면 [실제 연결선과 양 끝](../../screenshots/canvas-ade-2026-12-15/first-path.png)이 보인다. Alt+←로 이전 위치에 돌아온다. 좁은 화면에서는 사이드바를 열고 결과를 고르면 다시 접힌다. 공유는 700px 이하에서 문서 메뉴에 있다.
- **React · 반지름과 넓이**에서 [넓이 → 권한 검토](../../screenshots/canvas-ade-2026-12-15/first-react-review.png)를 연다. 두 데이터 방향을 따로 읽고 허용한 뒤 [메트릭 결과](../../screenshots/canvas-ade-2026-12-15/first-react-value.png)를 확인한다. 이미 허용한 연결은 그 선을 선택해 연결 설정에서 취소할 수 있다. [값 변경 명령은 따로 승인](channels.md)한다.
- [첫 화면·키보드·터치 38건](evidence/controls-final.json) · [키보드·터치 수정 전](evidence/first-use-before.json) · [탐색 성능과 승인 회수](evidence/navigator-and-grants.json). 작품 검토와 복수 실기 인수는 [추적표](TODO.md)에서 구분한다.

## 공통 기준과 검사 범위

[27종의 4단계 측정표](evidence/ux-27.json)의 `audit.states` 키와 아래 행의 영문 이름이 일치한다. 각 항목을 실제 개인 프로젝트에 배치하고 개별 선택 → 축소 → Enter 편집 → 전체 보기와 Tab → Esc로 복귀했다. 기존 오브젝트와 다른 도구의 결과로만 생성되는 실행 기록도 포함한다. 축소에서는 조작면을 없애고 미리보기에서는 도구 버튼을 감춘다. 값 자체를 조절하는 슬라이더는 보통 배율에서 즉시 조작할 수 있다.

표의 오른쪽은 확대 검사만으로 확인할 수 없는 입력·오류·복구의 관찰이다. 일부 실패 입력은 의도적인 음성 사례다. [수정 전 상태](evidence/ux-audit-before.json)와 [공통 단계별 스크립트](../../../scripts/dev/ade-audit-e2e.mjs), [직접 조작](evidence/viewport-usability.json), [키보드 탐색](evidence/directory.json)을 함께 본다.

| 대상 | 바꾼 조작과 화면 | 정상·오류·복구를 구별한 근거 |
| --- | --- | --- |
| 매개변수 `parameter` | 한 번에 드래그하고 키보드로 정밀 조정한다. 축소 시 정적 바만 남긴다. | [중간 값 미저장·잘못된 입력 복구](evidence/direct-slider.json) · [설정 복원](evidence/viewport-usability.json) |
| 함수 `formula` | 수식과 입력값을 먼저 보여주고 Enter로 원문에 진입한다. | [실제 201점과 CLI 변경값](evidence/channels.json) · [다른 출력으로 전환](evidence/rewire.json) |
| 메트릭 `metric` | 단일 값과 곡선, 키보드로 움직이는 커서, 연결이 끊긴 상태를 구분한다. | [연결 해제·복구](evidence/channels-focus.json) · [연속 입력과 동작 줄이기](evidence/delivery-motion.json) |
| 규칙 `decision` | 현재 조건의 결과만 요약하고 편집할 때 순서·조건을 연다. | [입력 누락·두 전환·재접속 시 중복 없음](evidence/decisions.json) |
| 프로파일러 `profiler` | 게임과 독립된 측정기에서 목표와 구간을 고른다. | [연결 만료와 저장 결과·프레임 예산 통과/실패](evidence/profile.json) |
| 게임 화면 `game` | 본문은 장면만 표시한다. 선택 도구는 장면 밖에 둔다. | [엔진 세 종·실제 입력·재시작](evidence/scene-and-probes.json) · [입력 거부](evidence/numeric-probes.json) |
| 게임 편집기 `gameEditor` | 원본과 나란히 놓고 장면의 대상과 경로를 편집한다. | [드래그 취소·경로·상태·대화 왕복](evidence/authoring.json) · [공간 부족 재현](evidence/paired-layout-before.json) · [수정 후 재열기](evidence/linked-journey.json) |
| 에이전트 `agent` | 목표·입력·허용 범위와 전달 직전 검토를 분리한다. | [비공개 자료 제외·멈춤·잘못된 응답 거부](evidence/personal-agent.json) · [두 사용자별 문맥과 거부](evidence/team-model.json) |
| 실험 `simulation` | 조건과 결과 비교를 나누고 다르게 바꾼 값만 강조한다. | [중단과 재검사·독립 집계·재생](evidence/simulation.json) · [부분 채택](evidence/partial-adoption.json) |
| 실행 흐름 `workflow` | 실행·연결·함수로 나누고 필요한 세부 단계만 펼친다. | [순서와 오류](evidence/workflow-order.json) · [검사에 따른 중단과 재사용](evidence/viewport-workflow.json) |
| 버전과 분기 `history` | 검색 후에도 선택을 유지한다. Tab을 한 번 누르면 목록에 진입한다. | [화살표·Home·End·Space, 취소와 복원](evidence/history-scope.json) · [둘의 변경 병합](evidence/history-hunks.json) |
| 검증 `verification` | 검사 대상을 선택하고 결과·증거·평가자를 확인한다. | [실패·미실행·검토 대기·원본 변경](evidence/verification.json) · [상충하는 두 의견](evidence/team-review.json) |
| 프로젝트 탐색 `intelligence` | 답에서 원본으로 이동하고 바뀐 근거를 표시한다. | [출처와 버전, 되돌린 뒤 재판정](evidence/viewport-intelligence.json) · [범위](evidence/intelligence-scopes.json) |
| 실행 문서 `document` | 직접 작성 또는 연결한 본문과 명시적으로 갱신한 결과를 함께 본다. | [응답·그래프·플레이, 재열기 때 자동 실행 없음](evidence/living-documents-fit.json) |
| 앱 내보내기 `application` | 포함할 대상과 결과물을 고르고 원본 변경은 따로 검토한다. | [독립 실행·충돌·일괄 취소](evidence/application.json) |
| 도구 만들기 `generator` | 바로 바꿔 보는 값과 실제 표에 적용하는 동작을 나눈다. | [열 가지 인스턴스와 수치 복원](evidence/generated-tools.json) · [권한별 동작](evidence/team-tools.json) |
| 3D와 애니메이션 `model` | 정지 프레임과 회전·재생, 연결한 여러 투영을 구분한다. | [모델 검사·재료와 조명](evidence/model-rules.json) · [네 보기·실행 취소](evidence/levels-model.json) |
| 아트와 미디어 `art` | 원본을 유지하고 선택 구역·레이어·마스크를 편집한다. | [취소·저장·픽셀 대조](evidence/drawings.json) · [생성 실패와 기준 이미지 변형](evidence/generated-art.json) |
| 영상과 사운드 `timeline` | 시간에 포커스를 주고 파형과 구간 편집을 분리한다. | [시간 오류·원본 변경·오디오 디코드](evidence/levels-timeline.json) |
| 기획과 제품 `planning` | 한 원본의 요구·여정·일정·검사를 전환한다. | [제품 기록](evidence/product-plan.json) · [금지된 구현과 오래된 검사 탐지](evidence/product-trace.json) |
| 수학과 연구 `math` | 그래프·수치 실험·증명·인용을 따로 검토한다. | [초안과 실행값](evidence/math-edit.json) · [검산과 Lean 결과 분리](evidence/math-proof.json) |
| 데이터 분석 `laboratory` | 허용한 열과 변환, 비교 대상과 재현 결과를 나란히 확인한다. | [다른 입력·수정 사본·원본 재현](evidence/data-reproduction.json) |
| 시뮬레이션 `scenario` | 조건을 외부 입력과 연결하고 시간·곡선·기준선을 비교한다. | [해석해와 ngspice·잘못된 입력](evidence/circuit.json) |
| 평면도와 공간 `architecture` | 도면에서 벽과 방을 조절하면 별도 3D 보기와 측정치가 바뀐다. | [취소·잘못된 배치·동일 파일 복원](evidence/architecture.json) |
| 실행 기기 `devices` | 허용한 기기만 선택하고 대기열과 받은 결과를 분리한다. | [권한·작업 이력·재연결](evidence/devices.json) · [접수 유실](evidence/paired-workers.json). 별개 실기 2대는 대기. |
| 확장 보관함 `marketplace` | 버전을 선택해 설치·변경·제거한다. | [아홉 종류와 미설치 원본 보존](evidence/shelf.json) · [다시 허용하기](evidence/extension-catalog.json) |
| 실행 기록 `record` | 결과·제안·사람 판정·후보 이미지를 유형별로 열고 채택한다. | [권한 없는 변경과 오래된 제안 거부](evidence/agent-outputs.json) · [파일 순서·해시와 선택 복원](evidence/image-handoff.json) |

C04의 실행 유형 13종은 ADE 도구와 일부 겹친다. 웹 화면·셰이더·터미널·DB·API·외부 창 등은 [실행 기록의 13종 표](implementation.md)에서 플랫폼별 실제 입력과 정지·회수, 재접속 조건을 따로 구분했다. 기존 제품의 독립적인 [35종 UX 과제](../../design/object-ux-review.md) 전체를 이 기록으로 닫지 않는다.

## 재현

`task build:services`와 `task build:web`을 완료하고 별도 프로필에서 실행한다. [SDK 독립 설치](channels.md)를 먼저 실행해 팀 검사에서 쓸 확장 파일을 준비한다.

```sh
task test:ade-sdk
WA_ADE_CAPTURE=1 task test:web:e2e -- /ade-motion.e2e.ts
WA_ADE_SUITE=audit task test:ade:ui
WA_ADE_SUITE=usability task test:ade:ui
WA_ADE_SUITE=compose task test:ade:ui
WA_ADE_SUITE=motion task test:ade:ui
WA_ADE_SUITE=rewire task test:ade:ui
WA_ADE_SUITE=reach task test:ade:ui
WA_ADE_SUITE=cycles task test:ade:ui
WA_ADE_SUITE=inspector task test:ade:ui
WA_ADE_RESPONSIVE=1 task test:ade:team
WA_ADE_DENSITY=1 task test:ade:team
```

자동 검사는 도구 영역·입력값·초점·현재 문서·수신 결과를 비교한다. WCAG 2 A~2.2 AA 태그 검사는 외부 프레임이나 그래픽 전체의 접근성, 보조기기 사용자의 판단을 대신할 수 없다. 좁은 터치 화면과 고대비는 Chromium에서 재현한 환경이다. 실제 모바일 OS·모바일 키보드·화면 읽기 도구 인수와 구분한다.

## 창 너비와 오브젝트 수

- [카드별 편집과 3개 화면 크기](evidence/responsive.json) · [목표·문서 입력 중 회전과 23개 편집기](evidence/responsive-final.json) · [수정 전 실패와 검사 오류](evidence/narrow-before.json). 390px에서도 미리보기 화면은 유지한다. 편집을 시작한 뒤 본문을 읽기 어려운 작업만 같은 창에서 펼치며 Esc로 원래 위치에 복귀한다. 메뉴가 열려 있거나 드래그 중이면 그 상태부터 취소한다.
- [301개 오브젝트의 화면 이동](evidence/dense-canvas.json) · [수치와 한계](evidence/density-runs.json). 화면 밖에 있는 값·함수·메트릭은 표시만 생략한다. 여기서 측정한 것은 실제 전달 값, 브라우저 요소 수와 로컬 프레임 콜백 시점이다.
- [에이전트 결과 비교](evidence/image-extent.json). 화면에 필요한 크기만 읽어 보여주되 채택·재열기는 저장된 원본 해시를 기준으로 확인한다.

## 입력과 움직임

- [새 연결과 선의 끝점 이동](evidence/edge-pan.json)은 캔버스 가장자리에서 잠시 기다리면 자동으로 이어진다. 대상에 입력이 여러 개면 선이 보이는 상태에서 선택한다. 확정하기 전의 Esc는 이동 전 위치와 선택을 복원한다.
- [하나의 함수로 돌아오는 순환](evidence/cycle-picker.json)은 끌 때 점선으로 표시하고, 키보드 목록에서 제외한다. 기존 선을 옮기는 동안에는 원래 입력이 살아 있다.
- **보기 → 화면 설정 → 동작 줄이기**는 운영체제 설정과 함께 적용된다. [연결선·그래프](evidence/motion-preference.json)는 실제 값만 계속 갱신한다. [대기 중인 게임](evidence/playback-preference.json)은 한 프레임만 표시한다. 실제 플레이·영상·사운드는 사용자의 시작과 정지 조작을 따른다.
- [강제 색상의 조작점과 선](evidence/contrast-recovery.json)을 별도 캡처에서 검사했다. [390px 터치 환경](evidence/touch-recovery.json)은 데스크톱 Chromium의 터치 에뮬레이션으로, 모바일 기기 실측과 구분한다.
- **React · 반지름과 넓이**를 열어 둔 채 동작 줄이기를 바꿔도 적용된다. [네 가지 조합](evidence/motion-records.json)에서 앱과 운영체제 모두 해제했을 때만 원이 부드럽게 크기를 바꿨다. 손으로 끌거나 값이 빠르게 바뀌면 곧바로 따라온다. [다른 오브젝트에서 같은 설정 읽기](channels.md).
- 메트릭의 유효 시간이 지났다면 그래프의 과거 표본을 현재 값으로 읽지 않는다. [실행을 재개하면](evidence/profile-deferred.json) 선을 다시 만들 필요 없이 새 값이 들어온다.

## 2026-12-16 · 캔버스에서 직접 작업하기

합의한 기본값은 **콘텐츠 중심 외형**, **첫 동작부터 직접 조작**, **평소 흐린 연결선과 관련된 선만 표시하는 선택 모드**다. 영역 경계가 필요한 편집기에는 카드형 외형을 유지한다. 사용자·캔버스별 보기 설정과 임시 조작은 공유 문서나 자동 실행 권한에 포함하지 않는다.

1. 첫 화면에서 바로 값을 조작한다. 호버·선택으로 이동 핸들과 입출력점을 찾고 ⌘/Ctrl 드래그와 Space 이동을 구분한다. 터치·키보드는 호버에 의존하지 않는다. 도중 취소, 확정 뒤 한 번의 undo, 잠금과 보기 전용을 확인한다.
2. 보기에서 관련 선만 보이도록 한다. 숨겨진 선은 빈 곳을 막지 않고 채널은 계속 동작해야 한다. 보통 다이어그램 선에는 적용하지 않는다. 호버로 시작한 연결과 기존 연결점의 도착·취소를 실제 입력으로 비교한다.
3. 빈 곳을 두 번 눌러 입력 또는 검색으로 생성한다. 값, 범위, 식, 그래프, 색상, 링크와 붙여넣기를 캔버스 좌표에 적용한다. 원래 입력기·도구·권한·undo를 보존하고 잘못된 식을 실행하지 않는다.
4. 선택한 오브젝트에서 설정하고 같은 화면을 확대·복귀한다. 확대 전후 카메라와 실행 상태, 편집 취소, OS와 앱의 모션 감소를 점검한다. 템플릿의 표는 읽는 동안 값에 집중한다.

비교한 소스는 [고정 checkout](../../../reference/README.md)의 FigCraft `594dc8c` crates/ui-egui/src/canvas.rs 도구 우선 처리, Desigma `db4a3cd` crates/desigma-app/src/canvas/interact.rs의 펜·텍스트 더블클릭 분기, OpenPencil `d155cd0` crates/op-editor-ui/src/widgets/press_flow.rs의 대상 구분이다. 정적 비교만 했고 여기서는 DOM의 기본 더블클릭과 기존 카메라·포인터 처리, 채널 권한과 명령을 재사용한다.
