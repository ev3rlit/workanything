# Pen tool — 경로 작성, 곡선 편집, SVG 붙여넣기

대상은 Pen 1.2.18 (`dev.pencil.desktop`)이다. 앱을 실행하지 않고 추출한 렌더러·public schema를 읽은 **정적 구현 분석**이다. 포인터 동작과 파일 round-trip은 실행하지 않았다. [공통 분석 기준](README.md)을 함께 읽는다.

## 기능과 구현 경계

Pen tool은 캔버스에 path 노드를 만드는 진입점과 기존 경로의 anchor·handle·segment를 편집하는 상태를 묶는다. SVG 붙여넣기는 이 편집 상태의 입력 처리와 별개로 clipboard decoder와 SVG importer를 거친다. 두 경로는 최종적으로 문서의 path geometry를 사용한다.

앱에서 보이는 이름을 원본 클래스명으로 복원할 수는 없다. 아래 `bp`, `G4e`, `Shn`은 해당 빌드에 남은 minified 식별자다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 262–270행, `Path` | 공개 path 계약과 viewBox |
| `out/editor/assets/index.js` | UTF-8 byte 1576398, `htn` | SVG path를 editable contour로 변환 |
| `out/editor/assets/index.js` | byte 1577735, `d8` | contour를 SVG path 문자열로 직렬화 |
| `out/editor/assets/index.js` | byte 3557683, `G4e` | geometry/world 좌표, hit test, 문서 쓰기 |
| `out/editor/assets/index.js` | byte 3590008, `Shn` | 펜 append, 닫기, 연결, modifier 분기 |
| `out/editor/assets/index.js` | byte 3595148, `bp` | path 편집 상태와 `startPenPath` |
| `out/editor/assets/index.js` | byte 3538816, `decodeClipboardNodes` | text/plain SVG 판별과 importer 호출 |
| `out/editor/assets/index.js` | byte 3803559, `o6`; byte 3808493, `Ime` | SVG shape→path와 전체 import |

모든 byte 위치는 원본 `index.js`의 UTF-8 기준이다. 로컬 추출 경로와 재검색 방법은 공통 문서에 있다.

## 문서 모델과 편집 모델

| 계층 | 데이터 | 의미 |
| --- | --- | --- |
| 공개 문서 | `type: path`, `geometry` | SVG path 문자열 |
| 공개 문서 | `viewBox: [x,y,w,h]` | geometry 좌표를 노드 크기에 매핑 |
| 공개 문서 | `fillRule: nonzero / evenodd` | 내부 채우기 판정 |
| 내부 노드 | `pathData`, `pathViewBox` | 공개 필드와 구분되는 내부 속성 |
| 편집 세션 | `contours[]` | 여러 개의 열린/닫힌 subpath |
| contour | `anchors[]`, `closed` | 점 목록과 닫힘 상태 |
| anchor | `x/y`, 선택적인 `in/out` | anchor와 두 Bézier 제어점 |
| 선택 | anchors Set, segments Set, handles Map | 점·선분·양쪽 handle을 독립 선택 |

`htn`은 Skia `MakeFromSVGString`과 `readSegments`로 move/line/quad/cubic/close를 읽는다. quadratic segment는 두 제어점을 가진 cubic 표현으로 바꾼다. close 시 마지막 점이 첫 점과 일치하면 중복 점을 제거하고 incoming handle을 이전한다.

`d8`은 contour를 `M`, `L`, `C`, `Z` 문자열로 재구성한다. 좌표 출력 helper는 소수 세 자리로 반올림한다. 따라서 편집 후 원래 SVG의 명령 종류·소수 정밀도·문자열 모양이 그대로 보존된다고 볼 수 없다.

## 확인된 호출 경로

1. `bp.startPenPath`가 scenegraph update를 시작한다.
2. 위치에 맞는 frame 또는 viewport를 찾고 world 위치를 부모 local 위치로 바꾼다.
3. 0×0 path, 기본 검정 1px stroke, 시작 geometry를 생성한다.
4. `bp` 편집 상태로 전환하고 `Shn.startContour`로 첫 점을 만든다.
5. 포인터에 대해 anchor·handle·segment를 hit test하여 action을 선택한다.
6. 작업한 contour를 `G4e.write`가 pathData로 기록하고 update batch를 종료한다.

`G4e.geometryToWorld`는 node 크기, viewBox, world matrix를 비교하여 변환 행렬을 캐시한다. anchor hit test는 변환된 점의 거리로, segment hit test는 제어점 bbox로 후보를 줄인 뒤 곡선 최근접점 또는 직선 투영으로 판정한다.

새 path의 creation block은 유효한 contour가 생길 때 commit된다. 편집 종료 시 남은 미완성 생성은 rollback하고 비어 있는 contour/node를 정리하는 경로가 있다. 단순히 포인터 down만으로 영구 path가 완성된다는 모델은 아니다.

## 포인터·키 동작에서 읽히는 것

- append 중 첫 endpoint를 잡으면 contour 닫기, 같은 model의 다른 열린 contour endpoint를 잡으면 연결 action을 선택한다.
- 기존 endpoint는 작성 재개 대상이며, 닫힌 경로의 점이나 선분은 새 contour 시작점이 될 수 있다.
- platform modifier는 anchor의 handle 당기기 또는 segment 구부리기 분기를 선택한다.
- Alt는 점 이동 또는 segment 위 점 삽입 분기를 선택한다.
- Shift는 새 점 방향을 45° 단위 ray로 제한하고 그 ray 위의 snapping을 적용한다.
- append 중 Enter는 편집 종료로 연결된다. Escape와 undo에는 빈 contour 처리 경로가 있다.
- 편집 진입은 readonly일 때 거절한다. 기존 prototype가 붙은 노드도 `pathModelForNode`에서 편집 model 생성을 거절한다.
- undo/redo 중 geometry 변경은 reload 대기 목록에 모으고 세션을 재연결한다. 외부 geometry 변경은 조건에 따라 편집 상태를 종료한다.

이 분기들은 코드에서 확인한 의도다. OS별 실제 키 조합과 모든 복합 modifier의 우선순위를 시험한 결과는 아니다.

## SVG 붙여넣기 경로

`decodeClipboardNodes`는 먼저 Pen 자체 HTML clipboard, 이어 다른 HTML import를 검사한다. text/plain은 `DOMParser`로 SVG root와 parsererror 유무를 검사한다. SVG이면 `Ime`로 가져오고, 아니면 text 노드로 만든다.

`Ime`는 SVG를 파싱하고 symbols·gradients·patterns·images·clipPaths 맵과 viewport 문맥을 만든 뒤 `bWe`로 노드를 재귀 변환한다. `o6`은 SVG path arc를 풀고 행렬을 적용하여 tight bounds를 구한 뒤 원점 기준 geometry와 path 노드를 만든다. `evenodd`와 그래픽 속성도 전달한다.

모든 SVG 요소가 지원되는 것은 아니다. importer에는 지원하지 않는 node를 건너뛰는 분기가 있으며, 조사한 `<image>` 분기는 clip-path outline이 없는 경우 처리하지 않는다고 기록한다. SVG 렌더링 전체와 편집 가능한 벡터 변환의 지원 범위를 동일시하면 안 된다.

## 추론과 미확인

확인한 데이터 구조는 Bézier contour 편집기와 일치한다. 특정 외부 라이브러리의 펜 알고리즘을 그대로 채택했다거나 Figma와 동일한 UX라는 결론은 근거가 없다. self-intersection, 매우 큰 path, SVG mask/filter/font 호환성과 공동 편집 중 anchor 충돌은 실행 증거가 없다.

## 필요한 런타임 검증 — 미실행

1. 열린 선·cubic·닫힌 contour·복수 subpath를 작성하고 저장→다시 열기 후 geometry를 비교한다.
2. quadratic/arc/transform/clip-path가 있는 SVG를 붙여넣고 원본과 시각·편집 결과를 비교한다.
3. 선택 점·handle·segment 삭제와 undo/redo를 조합하고 미완성 path 정리를 확인한다.
4. 반픽셀, 회전된 부모, 0 크기와 singular transform에서 hit test·snapping을 확인한다.
5. 두 사용자가 같은 path의 다른 점과 같은 점을 동시에 편집하여 수렴·사용자별 undo를 확인한다.

## WorkAnything에 대한 제안

공유 geometry 계약, 임시 펜 세션, 로컬 selection/hover를 분리하는 설계가 참고된다. path 전체 문자열을 충돌 단위로 쓸지 안정된 anchor ID를 사용할지는 별도 협업 설계가 필요하다. 데스크톱·CLI·agent는 같은 geometry 변경 검증과 권한을 적용해야 하며, SVG 자산과 저장·복구까지 셀프호스팅 경로를 가져야 한다. 이는 제품 구현 제안이며 Pen의 다인 편집 능력을 확인한 결과가 아니다.
