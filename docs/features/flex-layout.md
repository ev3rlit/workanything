# Flex layout — 채우기·내용 맞춤·정렬과 자유 배치

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. 번들 스키마와 렌더러의 레이아웃 계산·편집·직렬화 코드를 정적으로 읽었다. 앱 실행과 결과 치수 비교는 수행하지 않았다. 근거 표기와 경로 해석은 [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

홍보 문구의 `Fill, hug, align and position freely`는 각각 부모의 남은 공간 분배, 자식의 크기 합산, 주축·교차축 정렬, 레이아웃에서 제외한 절대 배치로 대응한다. 캔버스 레이아웃은 scenegraph의 `Gqe` 상태와 `Yoe → Xoe → Wqe` 계산으로 구현되어 있다. HTML 내보내기의 CSS flex 생성 함수 `Ien`은 별도 경로다. 캔버스가 브라우저 DOM flex에 맡겨진다고 해석하면 안 된다.

| 사용자 개념 | 파일에 저장하는 속성 | 내부 상태 |
| --- | --- | --- |
| 가로·세로·자유 배치 | `layout: horizontal / vertical / none` | `layoutMode`, `layout.direction` |
| 고정 크기 | 숫자 `width`, `height` | `gn.Fixed = 0` |
| Hug | `fit_content`, `fit_content(100)` | `gn.FitContent = 2`, fallback 치수 |
| Fill | `fill_container`, `fill_container(100)` | `gn.FillContainer = 3`, fallback 치수 |
| 간격 | `gap` | `layoutChildSpacing`, `childSpacing` |
| 안쪽 여백 | 숫자 또는 2·4원소 `padding` | `[top,right,bottom,left]` |
| 주축 정렬 | `justifyContent` | start, center, end, space-between, space-around |
| 교차축 정렬 | `alignItems` | start, center, end |
| 독립 배치 | `layoutPosition: absolute` | `jh.Absolute = 1` |
| stroke 포함 | `layoutIncludeStroke` | `layout.includeStroke` |

공개 계약상 frame의 기본값은 horizontal, 양 축 fit-content, clip false다. 일반 `x/y`는 부모가 flex layout일 때 무시되며, `layoutPosition: absolute`로 제외한 자식은 직접 좌표를 갖는다. 숫자·간격에는 `$variable` 참조도 들어갈 수 있다. [S1]

## 입력에서 변경까지

`Add flex layout` 명령 `tGe`는 선택을 문서 순서로 묶고 `scenegraph.beginUpdate()`를 시작한다. 기존 frame 하나가 아직 layout을 갖지 않으면 `sCe(children, inverseMatrix, bounds)` 결과를 frame 속성과 자식 순서에 반영한다. 여러 노드를 선택했으면 새 frame을 만들고 기존 자식을 reparent한다. 따라서 단순히 boolean 하나를 켜는 명령이 아니다. 현재 위치에서 layout 속성과 순서를 유도하는 변환이다. [S2]

`Remove flex layout`인 `nGe`는 `layoutMode = None`으로 바꾸고 현재 local bounds의 너비·높이를 fixed 크기로 보존한다. 양쪽 명령은 `commitBlock(..., {undo: true})`로 끝난다. 이는 로컬 undo block을 갖는다는 증거이며 사용자별 분산 undo의 증거는 아니다. [S2]

개별 속성이 바뀌면 노드의 `onPropertyChanged`가 layoutMode, gap, padding, align, sizing, enabled, position 변경을 받아 `updateLayoutConfiguration()`과 `invalidateLayout()`을 호출한다. 크기·회전·좌표 변화도 레이아웃을 무효화한다. `updateLayoutConfiguration`은 resolved properties를 `Gqe` 계산 상태에 옮긴다. [S3]

## 계산 순서와 분배 규칙

```text
문서/선택 명령 → update block → properties 변경
  → updateLayoutConfiguration + invalidateLayout
  → scenegraph.updateLayout → 각 document root의 Yqe
  → Yoe(X), Xoe(X), Yoe(Y), Xoe(Y), Wqe
  → layoutCommitSize / layoutCommitPosition
  → 노드 bounds·transform을 사용하는 캔버스 렌더
```

`Yoe(node, axis)`는 자식을 먼저 계산한다. 현재 노드가 fit-content이면 layout에 참여하는 자식의 외곽 크기를 모은다. 주축에서는 합, 교차축에서는 최댓값을 쓴다. 주축 gap과 양 끝 padding을 더해 부모 크기를 정한다. 같은 축이 fill-container인 자식은 이 합산에서 제외한다. 자식이 하나도 합산되지 않으면 현재 크기를 유지하는 조기 반환이 있다. [S4]

`Xoe`는 부모의 내부 크기에서 고정·hug 자식과 gap을 빼고, 남은 주축 공간을 fill 자식 수로 나눈다. 교차축에서는 내부 크기를 fill 자식에게 적용한다. 분배 크기에는 `Math.max(1, value)`가 적용된다. CSS의 임의 flex-grow 가중치나 음수 공간 축소 규칙과 동일한 계약이라고 주장할 수 없다. [S4]

`Wqe`는 실제 배치 단계다. 시작 좌표는 left/top padding이며, 주축 정렬에 따라 초기 오프셋이나 gap을 계산한다. `space_between`은 남은 공간을 `count - 1`로, `space_around`는 `count`로 나누고 처음에 반 gap을 더한다. 각 자식의 교차축 오프셋을 적용한 뒤 `layoutCommitPosition`을 호출하고 끝에서 dirty를 해제한다. [S4]

`Gqe.affectsLayout()`은 `enabled && position === Auto`이다. 숨겨진 자식과 absolute 자식은 크기 합산·간격·배치에서 빠진다. 숨기기는 시각적 표시만 바꾸는 것이 아니라 부모의 hug와 형제의 위치까지 바꿀 수 있다. [S4]

## 좌표·drag·stroke와의 연결

`layoutCommitPosition`은 layout 좌표를 그대로 x/y에 넣지 않고 `layoutPositionToLocalPosition`을 거친다. 이 함수는 transformed local bounds와 local matrix의 원점을 이용한다. 회전된 자식을 배치할 때 보이는 외곽과 노드 원점의 차이를 보정하는 구조다. `layoutGetOuterSize()` 역시 transformed bounds의 폭·높이를 반환한다. [S3]

캔버스 drag의 `reorderNodes`는 `findInsertionIndexInLayout`으로 삽입 위치를 구하고 `changeParent`로 순서를 바꾼다. 별도 `YQt`는 주축의 자식 중심점과 포인터 좌표를 비교한다. 자유 이동과 레이아웃 내부 순서 변경을 나누는 경로를 확인했다. [S5]

`layoutIncludeStroke` 상태와 관련 invalidation은 확인했지만, 모든 stroke alignment·회전 조합의 포함 치수를 이 조사에서 검증한 것은 아니다. padding이 음수인 경우, 과도한 gap, 한 자식의 space-between 결과도 실행 확인이 필요하다.

## 파일 저장과 코드 내보내기

`X6/Iin`은 내부 sizing enum과 fallback 숫자를 `fit_content(...)` 또는 `fill_container(...)`로 직렬화한다. `Min`은 layout 관련 속성을 공개 형식으로 옮긴다. frame의 `serialize`가 이 경로를 호출하며, instance에서는 `collectOverrides`가 변경된 sizing·gap·layout·padding·alignment만 저장한다. [S6]

HTML exporter `Ien`은 내부 방향을 `display:flex`, `row/column`으로 바꾸고 gap·padding·justifyContent·alignItems를 CSS로 출력한다. 이는 편집기 계산의 출력 어댑터다. CSS가 동일 결과를 내는지는 별도 round-trip 검증 항목이다. [S7]

## 확인 범위와 남은 질문

이 경로에서는 방향·고정/hug/fill·간격·padding·정렬·absolute를 확인했다. 공개 `Layout` 인터페이스에는 wrap, grid, baseline, flex-grow 가중치가 없다. 미조사 내부 기능 전체의 부재를 뜻하지는 않는다. fit 부모와 fill 자식의 순환 수요를 완전한 제약 solver로 해결한다는 증거도 없다.

정적 코드만으로는 긴 텍스트 재줄바꿈 후 양 축 재계산의 안정성, 폰트 비동기 로딩, 깊은 중첩, 여러 문서의 대규모 layout 비용을 판단할 수 없다. `updateLayout`은 재진입 guard를 두고 document roots를 순회하지만 FPS는 측정하지 않았다. [S8]

아직 실행하지 않은 검증은 다음과 같다.

1. 같은 frame에서 fixed/hug/fill 조합과 절대 배치를 변경하고 저장·재열기 후 동일 치수를 비교한다.
2. 긴 한글·fallback 폰트·회전·stroke·enabled 변수 조합에서 overflow와 snap 좌표를 확인한다.
3. layout 추가·제거·drag 재정렬을 undo/redo하고 원본 좌표·형제 순서가 돌아오는지 본다.
4. 두 사용자가 같은 부모의 gap과 자식 순서를 동시에 바꿀 때 수렴과 사용자별 undo를 검증한다.

## WorkAnything에 대한 제안

채택한다면 layout 입력 계약과 파생 좌표를 구분하는 편이 유용하다. 데스크톱·CLI·agent가 같은 layout 명령과 결정적인 계산을 써야 한다. 협업 중 파생 좌표를 각 클라이언트가 서로 다른 원본 변경으로 다시 송신하는 문제도 피해야 한다. 이는 설계 제안이며 구현 확정이 아니다.

실시간 공동 편집과 셀프호스팅이 선행 요구다. Pen의 로컬 update/undo 구조를 그대로 옮기는 것으로 동시 편집·권한·오프라인 병합·서버 복구가 완성되지는 않는다.

## 근거 위치

- **[S1]** `node_modules/@ha/schema/src/generated-types-public.ts:20–61,211–229,303–310` — Layout, SizingBehavior, Position, Entity, Frame.
- **[S2]** `out/editor/assets/index.js` UTF-8 byte **3345015** 부근 — `tGe`, `nGe`, `sCe`, update/commit.
- **[S3]** 같은 파일 byte **1607860**, **1618200** 부근 — `onPropertyChanged`, layout 설정·commit·bounds 변환.
- **[S4]** 같은 파일 byte **1541800–1544310** 부근 — `Gqe`, `Yoe`, `Xoe`, `Wqe`, `Yqe`.
- **[S5]** 같은 파일 byte **2751857**, **1544200** 부근 — `reorderNodes`, `YQt`.
- **[S6]** 같은 파일 byte **2292869**, **2261586**, **3747600** 부근 — `Iin/X6`, frame serialize, `collectOverrides`.
- **[S7]** 같은 파일 byte **1560490** 부근 — CSS exporter `Ien`.
- **[S8]** 같은 파일 byte **3785401** 부근 — `scenegraph.updateLayout`.


## WorkAnything 구현과 실제 검증 — 2026-10-21

WorkAnything은 `design.ts`의 공유 원문을 변경하지 않는 파생 geometry 계산을 DOM·정적 HTML·래스터 출력이 함께 사용한다. 방향 미설정/none은 자유 좌표를 유지하며 명시 horizontal/vertical만 flow를 재배치한다. gap·padding은 음수를 0으로 제한하고 고정/Hug 형제를 제외한 나머지를 Fill에 같은 비중으로 배분한다. absolute·hidden은 합산/정렬에서 제외한다. 분산 정렬은 양수 여유 공간만 추가 분배하므로 고정 자식이 넘칠 때 지정 gap이 음수가 되지 않는다. clip은 파생 CSS overflow로 적용한다.

[실제 생산 웹 두 사용자와 파일 출력](../design/evidence/2026-10-21-layout-raster.json)은 가로/세로×주축5×교차축3의 30조합, padding·gap·Hug/Fill/fixed·free/absolute·clip·overflow, 상대 align 변경을 보존하는 개인 gap undo를 검사했다. [원본 화면](../screenshots/product-layout-2026-10-21/README.md)과 실제 DOM 치수 assertion을 구분한다. 최초 clip-only 배치·음수 gap 및 export 저장/파생 치수 차이의 실패 근거도 남겼다.

FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/layout/src/lib.rs`는 주축/교차축과 제한된 Hug/Fill 정책을 구분하고 음수 auto gap을 막는다. Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-engine/src/layout.rs`는 순수 compute와 undo를 적용하는 Edit 경계를 나누고 wrap/grow도 구현한다. 둘의 해당 소스는 MIT/Apache-2.0 이중 조건을 확인했으며 복사·실행하지 않았다. WorkAnything은 원문 보존·공동 편집과 동일 export geometry에 필요한 제한된 계산을 통합했으며, 범용 CSS flex 엔진이나 Rust layout library 전체를 재구현하지 않는다. 실제 픽셀 렌더는 검증된 브라우저 CSS/SVG 엔진을 사용한다. wrap/grid/baseline/가중 grow/min-max/자동 폰트 측정·회전된 visual bounds 기반 배치는 현재 계약에 없다.


최종 `f086ff0a`의 5/5 실제 UI 검증이 통과했고 source 변경은 없었다. 두 계정의 all-Fill/Hug fallback, 상대 변경 중 고정 ZIP, 명시 재다운로드의 같은 bytes와 Blob URL 해제, 20000px/65개 거부를 추가했다. [공개 후속 근거](../design/evidence/2026-10-21-layout-raster.json)에 이전 실패와 최종 통과를 함께 연결한다. 40MP·64MiB 집계 정책은 단위 경계 검사와 코드 연결로 검증하며 실제 최대 메모리 부하를 만든 stress test와 구분한다.
