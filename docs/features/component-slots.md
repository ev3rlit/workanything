# Component slots — 인스턴스별 콘텐츠를 담는 빈 frame

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. frame의 slot 상태, 생성 조건, 자식 구조 변경, 해칭 렌더, 직렬화를 정적으로 조사했다. 실제 canvas drag·추천 UI·저장 round-trip은 실행하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

slot은 독립 노드 타입이 아니다. reusable component 안의 frame에 `slot` 메타데이터를 붙이고, 그 frame의 instance에서 자식 콘텐츠를 개별적으로 바꿀 수 있게 하는 구조다. 추천 reusable ID 배열과 실제 자식 콘텐츠는 서로 다른 데이터다. [S1][S2]

| 상태 | 저장·내부 표현 | 해석 |
| --- | --- | --- |
| 일반 frame | `slot` 없음 | 보통 container |
| slot 선언 | `slot: []` | 추천이 없는 slot |
| 추천 포함 선언 | `slot: [componentId, ...]` | 사용할 수 있는 추천 component ID |
| 비활성 표현 | 공개 schema의 `slot: false` | false 허용 계약; 일반 round-trip과 동일 보존은 미확인 |
| slot instance | prototype chain에서 slot 발견 | `isSlotInstance === true` |
| 콘텐츠 override | prototype의 `childrenOverridden` | 상속 children 대신 instance 콘텐츠 |

공개 schema 주석은 배열을 **recommended** reusable child components라고 정의한다. 이 배열을 허용 타입의 강제 목록이나 실제 children으로 해석할 근거는 없다. 조사한 일반 `canAcceptChildren`은 slot 추천 배열과 대조해 거부하는 검증을 하지 않는다. 별도 추천 picker의 완전한 동작은 확인하지 않았다.

## slot 생성 조건과 명령

frame 클래스 `O_`의 `canBeSlot`은 다음 조건을 요구한다. 현재 frame에 prototype이 없어야 하고, children이 비어 있어야 하며, 자신 또는 조상 중 reusable 노드가 있어야 한다. 따라서 임의의 채워진 frame을 그대로 slot으로 바꾸는 구현이 아니다. [S2]

`Make slot` 명령 `Tae`는 선택된 frame 중 `canBeSlot`이며 아직 slot이 아닌 것에 `setSlot(rollback, [])`를 적용한다. `Remove slot`인 `Aae`는 같은 종류의 frame에서 `setSlot(..., undefined)`를 적용한다. 변경은 undo 가능한 scenegraph block으로 commit한다. [S3]

`setSlot`은 이전 값을 rollback에 넣고 새 배열을 `structuredClone`한 뒤 `notifyPropertyChange(node, "slot")`을 보낸다. slot 추천 배열을 외부 코드가 같은 배열 객체로 계속 바꾸는 방식보다 명시적인 mutation 경로를 갖는다. [S2]

## instance 판정과 콘텐츠 삽입

```text
component의 빈 frame → slot=[] 선언
  → ref 로딩 때 prototype chain 연결
  → frame.isSlotInstance가 조상 prototype.slot 확인
  → instance의 빈 slot에 자식 삽입/이동
  → setChildrenOverridden(true)
  → instance 콘텐츠를 독립 children으로 저장
```

`isSlotInstance`는 바로 한 prototype만 검사하지 않고 chain을 따라간다. 중첩 인스턴스에서도 원본 slot 성질을 찾을 수 있는 코드다. 단, 이를 모든 nested path 조합에 대한 실행 성공으로 주장하지 않는다. [S2]

기본 노드의 `canAcceptChildren`은 상속 구조를 가진 일반 instance를 제한한다. 예외로 `frame && isSlotInstance && children.length === 0`인 경우 빈 instance도 자식을 받을 수 있다. 삽입 후 `childrenOverridden`이 설정되면 그 instance 콘텐츠는 일반 원본 children과 다르게 취급된다. [S4]

`insertNodesIntoParents`는 prototype이 있고 비어 있지 않으며 children override도 없는 부모에 삽입하려 하면 Update 또는 Replace를 사용하라는 오류를 낸다. 빈 부모에 허용된 삽입을 수행할 때는 먼저 `setChildrenOverridden(rollback, true)`를 호출한다. `moveNodes`에도 같은 구조 변경 guard와 children override 설정이 있다. [S5]

이는 slot 자체를 완전히 다른 component로 바꾸는 subtree replacement와 다르다. slot frame을 유지하며 children만 채우는 경로와 `Replace(instance/descendant, completeNode)`로 descendant를 교체하는 경로를 구분해야 한다. 번들 guide의 slot 예시는 Replace로 content frame을 교체한 뒤 Insert하는 방식이다. [S6]

## 캔버스 drag와 렌더

캔버스 drag 시작에서는 부모가 inherited instance여도 `parent instanceof O_ && parent.isSlotInstance`이면 선택 자식을 drag 집합에 넣는 예외가 있다. drop 대상이 layout container 또는 slot instance이면 deferred drop과 삽입 위치 계산을 사용하는 분기도 보인다. [S7]

빈 slot은 시각적 placeholder를 그린다. `drawsSlotHatch()`는 slot 선언 또는 slot instance이고 children이 비었을 때 true다. frame `renderContent`의 마지막에서 `renderSlot(canvas, getSlotPath(), slot === undefined)`를 호출한다. 선언된 원본 slot과 상속 instance의 표시를 구별할 인자를 전달한다. [S8]

`getSlotPath`는 frame 안쪽에 10 단위 inset을 두고 너비·높이를 0 이상으로 제한한 path를 만든다. cornerRadius도 inset만큼 줄인다. 경로는 캐시되며 치수·cornerRadius 변경 때 dirty가 된다. 실제 해칭 색과 density, zoom별 가독성은 실행 확인하지 않았다. [S8]

콘텐츠가 추가되면 해칭 조건이 false가 된다. slot은 별도 실제 콘텐츠와 placeholder를 동시에 저장하는 방식이 아니라, 같은 frame의 children 상태에 따라 렌더를 바꾼다.

## 파일과 library 경계

frame `serialize`는 `slot` 배열을 출력하면서 `cf`로 현재 document에 맞는 ID를 만든다. library를 import할 때 loader는 slot 추천 ID에도 `sm(id, importedDocument)`를 적용한다. 컴포넌트의 `ref`뿐 아니라 추천 대상에도 library namespace를 유지하는 구현이다. [S9]

`collectOverrides`는 `childrenOverridden`이면 해당 노드의 실제 children을 직렬화한다. 그렇지 않으면 prototype children을 따라 descendant override만 모은다. 이 분기가 instance별 slot 콘텐츠를 파일에 남기는 핵심이다. [S10]

public schema는 `slot:false`를 허용하지만 일반 frame serialize는 truthy slot만 저장하며 import 시 array가 아닌 slot을 undefined로 바꾸는 경로가 있다. false가 명시적 “상속된 slot 해제”로 작동하는지는 이 코드만으로 확정할 수 없다. 이 조사에서는 빈 배열 선언을 확인된 기본 표현으로 기록한다. [S1][S9]

## 확인하지 못한 동작

추천 component ID 배열의 편집 UI, 추천 목록 필터·자동 삽입, 최대 콘텐츠 수, 강제 타입 제약은 확인 범위 밖이다. schema의 “recommended”를 “오직 이 component만 허용”으로 확대하지 않았다.

원본 slot을 삭제하거나 일반 frame으로 바꾸었을 때 이미 채워진 instance 콘텐츠의 처리, slot frame 자체를 Replace한 뒤의 원본 변경 전파도 실행 검증이 필요하다. code path가 있다는 사실은 데이터 손실이 없음을 보장하지 않는다.

아직 실행하지 않은 검증은 다음과 같다.

1. 같은 component의 두 instance slot을 서로 다른 children으로 채우고 원본 변경이 각각 보존되는지 본다.
2. canvas drag와 layers-panel drag에서 동일한 자식 이동이 허용되는지 비교한다. 두 UI의 guard가 같다고 가정하지 않는다.
3. 빈 slot·채워진 slot·nested slot·library slot을 저장·재열기하고 undo/redo한다.
4. 두 사용자가 같은 slot에 동시에 삽입·이동·삭제할 때 순서 수렴과 사용자별 undo를 확인한다.

## WorkAnything에 대한 제안

재사용 container에서 사용자가 채울 영역을 명시적으로 선언하고, 구조 override를 property override와 나누는 접근은 참고할 수 있다. slot 추천은 UX 힌트, 권한은 서버 계약, 실제 child 삽입은 문서 명령으로 각각 분리하는 것이 좋다. 이는 미구현 설계 제안이다.

실시간 slot 편집에는 child order와 stable ID의 동시 변경 규칙이 필요하다. 파일 import와 로컬 rollback만으로 오프라인 병합·권한 회수·셀프호스팅 복구가 해결되지는 않는다.

## 근거 위치

- **[S1]** `node_modules/@ha/schema/src/generated-types-public.ts:303–310,372–386` — slot과 Ref.descendants 계약.
- **[S2]** `out/editor/assets/index.js` UTF-8 byte **2256735–2257200** 부근 — `O_`, `setSlot`, `isSlotInstance`, `canBeSlot`.
- **[S3]** 같은 파일 byte **3353522** 부근 — Make/Remove slot.
- **[S4]** 같은 파일 byte **1611028** 부근 — `canAcceptChildren`의 빈 slot 예외.
- **[S5]** 같은 파일 byte **3735640**, **3738705** 부근 — insert/move guard와 children override.
- **[S6]** unpacked `out/skills/pen-dev/guide/components.md:12–18,23–29,39–45` — replacement와 slot 사용 예시.
- **[S7]** `out/editor/assets/index.js` byte **2747873**, **2751288** 부근 — canvas drag slot 예외·drop.
- **[S8]** 같은 파일 byte **2258508**, **2259375**, **2260971** 부근 — slot path, 빈 해칭 조건, renderSlot.
- **[S9]** 같은 파일 byte **2261586**, **3727917** 부근 — slot ID serialize/import 정규화.
- **[S10]** 같은 파일 byte **3747600–3749100** 부근 — `collectOverrides`의 childrenOverridden 직렬화.
