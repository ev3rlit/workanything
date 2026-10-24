# Slides & presentations — root frame 목록과 발표 상태

분석 대상: Pen.app 1.2.18의 제공된 번들. 분석일: 2026-10-20.
분석 수준: 렌더러 slide manager·목록 UI·발표 상태·PDF 호출 경로 정적 확인.
발표·키 입력·PDF를 실제로 실행하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 무엇이 slide인가

조사한 구현에서 slide는 별도 slide 문서 타입이 아니라 **viewport의 직접 자식인 활성 frame**이다.
`sdn.isSlideFrame()`은 `type === frame`과 root parent를 확인하고, `isEnabledSlideFrame()`이 `enabled`를 추가 검사한다. [S1]
중첩 frame, group, note를 자동으로 각각 slide로 취급하는 근거는 없다.

순서는 root의 `children` 문서 순서다.
slide 목록을 드래그하여 순서를 바꾸면 별도의 발표 전용 배열을 수정하지 않고 scenegraph의 자식 순서를 바꾼다.
따라서 발표 순서 변경은 같은 root 안의 layer 순서에도 영향을 줄 수 있다. [S1, S4]

번들 public schema의 Document children은 frame 등을 담지만 전용 slide 타입은 없다.
이 사실만으로 발표 기능을 추정한 것이 아니라, 아래 실제 manager·state·UI 호출을 함께 확인했다. [S1–S6]

## 목록 UI에서 관리되는 것

사이드바에는 `Slides` tab이 있고 `Rnr` 컴포넌트를 보여 준다.
data loader가 `slidesManager.getSlideFrames()`를 읽으며 각 항목 key는 node의 local ID다.
문서 ID와 runtime의 local ID를 혼동하면 안 된다. [S4, S5]

목록 선택과 캔버스 선택은 양방향으로 동기화한다.
slide 목록 선택 변경 때 기존 선택에서 선택된 slide 부분을 빼고 새 slide를 더한다.
다른 종류 노드의 선택을 무조건 비우는 구조는 아니다.
피드백 루프를 막는 ref flag와 box-selection 상태를 기다리는 분기도 있다. [S4]

drag/drop은 read-only 문서에서 금지한다.
허용된 drop은 root에만 가능하고, 기존 index와 이동 집합을 보정한 후 `beginUpdate → changeParent → commitBlock({undo:true})`로 반영한다.
일반 문서 변경·undo 경로로 순서를 남기는 구조다. [S4]

각 썸네일은 `node.getThumbnail()`로 얻는다.
`IntersectionObserver`로 보이는 항목을 추적하며, 보이는 slide의 문서 변경은 1초 debounce로 다시 그린다.
보이지 않는 항목은 thumbnail 상태를 비워 나중에 필요할 때 다시 가져온다.
Blob URL은 항목 수명에 맞춰 revoke한다. [S5]

목록 자체도 virtualizer를 사용한다.
기본 thumbnail 높이 상한은 160, layout 계산은 16:9 기준, overscan은 4다.
이는 목록 행의 표시 규칙이며 모든 slide 문서를 16:9로 강제한다는 뜻은 아니다. [S4, S5]

## 발표 진입과 시작 slide 선택

진입점은 목록의 `Present` button 또는 `Start presentation` action이다.
키 등록은 Mod+Enter이며 Shift modifier는 무시한다. [S2, S5]

`startPresentation()`은 이미 `H5`이면 다시 진입하지 않는다.
`getStartSlide()`는 다음 순서로 시작 frame을 찾는다. [S1]

1. 현재 단일 선택에서 부모를 거슬러 올라가 활성 root frame이 있는지 찾는다.
2. 없으면 카메라 중심과 각 slide world-bounds 중심 사이의 거리가 가장 가까운 frame을 찾는다.
3. 후보가 없으면 첫 slide를 시도한다.
4. slide 자체가 없으면 frame을 만들라는 안내를 띄우고 발표 상태를 만들지 않는다.

`H5` 생성자는 시작 slide와 현재 camera bounds를 보존한다.
`onEnter()`는 move 도구로 바꾸고 cursor·highlight를 정리하며 camera animation-end 이벤트를 구독한다.
animated node 집합을 갱신한 뒤 slide로 animated zoom을 시작한다. [S3]

## 카메라·격리 렌더링

발표는 frame을 별도 창에 복사하는 방식이 아니라 기존 scene의 camera constraint와 root의 `isolatedChild`를 사용한다.
현재 slide를 격리하고 renderer content를 무효화한다.
기본 선택 outline을 숨기고 일반 screen-space 캔버스 UI도 생략한다. [S3, S7]

presentation zoom 설정은 `Fit`과 `ActualSize` 두 가지이며 기본값은 Fit이다.
Fit은 slide bounds를 여백 40으로 맞춘다.
ActualSize는 zoom=1 constraint와 높이가 0인 별도 기준 bounds를 사용한다.
실제 창 크기·종횡비에 따른 위치와 panning 제한은 실행하여 확인해야 한다. [S3, S8]

진입 애니메이션 동안에는 frame path 바깥을 배경색으로 덮는 별도 fade 렌더 경로가 있다.
camera animation이 끝나면 현재 slide를 `isolatedChild`로 고정하고 content를 다시 무효화한다.
이 코드는 slide 사이의 모든 transition 효과나 사용자 지정 애니메이션을 지원한다는 근거가 아니다. [S3]

renderer 전체에서 `requestFullscreen`·`setFullScreen` literal은 찾지 못했다.
따라서 이 발표 상태를 OS 전체 화면 모드라고 단정하지 않는다.
Electron 메뉴나 미조사 코드에서 별도 전체 화면을 켜는지까지 부재를 입증한 것은 아니다.

## 이동·종료·입력 차단

발표 상태의 좌우 화살표는 `getAdjacentSlide(current, ±1)`로 이동한다.
root child index에 modulo를 적용하므로 마지막 slide 다음은 처음, 처음 이전은 마지막으로 순환한다.
중간의 비-frame·disabled frame은 건너뛴다. [S1, S3]

목록 포커스 상태에서는 상하·좌우 화살표 모두 이전/다음 slide 선택과 camera zoom을 실행한다.
발표 상태의 구현과 목록 탐색 키를 구분해야 한다. [S4]

Escape 또는 Mod+Enter가 `stop()`을 호출한다.
시작 slide에 그대로 있거나 현재 slide가 파괴되었으면 진입 전 camera bounds로 돌아간다.
다른 slide로 이동했다면 그 slide bounds로 돌아가며, 파괴되지 않은 현재 slide를 선택한다. [S3]

종료 시 camera constraint와 isolated child를 해제하고 이벤트를 구독 해제한다.
발표 중 Undo·Redo·Cut·Paste는 현재 state가 소비한다.
pointer down/move/up은 비어 있으며, 일반 문서 편집 도구 동작으로 바로 전달하지 않는다. [S3]

현재 slide가 협업 변경으로 삭제·비활성화되는 경우의 UI 전환과 카메라 복구는 확인하지 않았다.
인접 slide 함수에는 파괴/비활성 현재 slide를 첫 slide로 대체하는 guard가 있지만 모든 발표 lifecycle 예외가 이것으로 해결된다고 볼 수 없다. [S1]

## PDF 내보내기

`Export all slides`는 manager의 전체 활성 root frame 목록, `Export selected slides`는 선택된 slide 목록을 사용한다.
`Nv(..., {type: PDF, scale:1})`로 보내고, 받은 bytes를 PDF Blob으로 만들어 다운로드한다.
선택이 없을 때 선택 내보내기 메뉴는 비활성이다. [S4, S5]

PDF 내부 경로 `vtn()`은 visual world bounds별 page 크기를 만들고 `ge.PDFDocument.beginPage()`와 `yA(..., PDF)`로 page를 렌더한다.
애니메이션은 `withoutAnimations()`로 제외한다.
기능별 vector/raster 보존, 폰트 embedding, 효과 clipping은 실제 출력 QA가 필요하다. [S6]

## 실행하지 않은 검증

- root frame·중첩 frame·disabled frame·group이 섞인 파일의 slide 목록과 순서 확인.
- 목록 reorder가 canvas layer 순서와 undo에 미치는 영향 확인.
- 선택한 하위 노드, 선택 없음, 카메라 중심 동률에서 시작 slide 확인.
- 첫/마지막 slide 순환, 발표 중 삭제·비활성화·원격 변경 처리 확인.
- Fit/ActualSize·창 resize·DPR 변경·발표 종료 시 camera 복구 확인.
- 비율이 다른 slide들의 다중 PDF page 크기·폰트·shader/blur 결과 확인.

## WorkAnything에 적용할 때

frame을 발표 단위로 재사용하는 접근은 기존 캔버스와 agent 문서 계약을 유지하는 데 도움이 된다.
발표 순서를 layer 순서에 묶을지는 제품 결정으로 명시해야 한다.
발표자의 camera·현재 slide는 장치별 상태로 두고, 원할 때만 별도 presence 채널로 공유하는 편이 문서 변경과 구별하기 쉽다.
순서 변경·slide 삭제는 기존 권한·사용자별 undo·오프라인 복구 계약을 따라야 한다.
PDF 생성과 발표를 외부 SaaS 없이 수행하는 경로도 필요하며, Pen의 다인 공동 발표·셀프호스팅 지원은 이번 정적 분석으로 확인하지 않았다.

## 원본 근거

S1–S8의 JS 경로는 ASAR member `out/editor/assets/index.js`, offset은 UTF-8 0 기반 byte다.
SHA-256: `932665e5eb0a9c7b9ef60b36b583ec0defe50ce9bcd50fc2a940d56abe2a2f46`.

| ID | 위치·anchor | 내용 |
| --- | --- | --- |
| S1 | byte 3455785–3458400, `class sdn` | slide 정의·순서·인접 탐색·시작 선택 |
| S2 | byte 3366060 부근 `Q3e`, `Start presentation` | action·Mod+Enter |
| S3 | byte 3633920–3638190, `class H5` | 발표 lifecycle·키·zoom·격리 |
| S4 | byte 7641677, `Rnr`; 7643484–7645780 | 목록 선택·reorder·virtualizer·PDF 호출 |
| S5 | byte 7646500–7652100, `Present`, `Export PDF`, `Onr` | UI 진입·썸네일·visibility·debounce |
| S6 | byte 1590700 부근 `vtn`, `PDFDocument` | page별 PDF 생성 |
| S7 | byte 3689600 부근 renderer `render`; 3498388, `updateCameraInsets` | 발표 화면 UI·camera 여백 |
| S8 | byte 5632013, `presentationZoom` | Fit 기본값·허용 값 |
| S9 | unpacked `out/skills/pen-dev/pen-schema.md:162–170,220` | frame·Document 계약, 별도 slide type 미기재 |

재현 검색: `task analysis:feature-source -- out/editor/assets/index.js 'class sdn' 'class H5' 'function Onr' --context 2000 --limit 2`.
