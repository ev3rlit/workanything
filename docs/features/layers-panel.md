# Layers panel — 문서 트리와 선택·이름·순서·표시 편집

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. layer tree UI, scenegraph mutation, 선택 동기화, virtualization, 파일 모델을 정적으로 읽었다. 실제 keyboard·drag·대규모 트리의 접근성 및 성능 테스트는 수행하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

Layers panel은 scenegraph와 별도 문서 사본을 편집하지 않는다. `nodeByLocalID`로 동일 노드를 조회하고 중앙 `selectionManager`를 공유한다. rename·hide·reparent는 일반 scenegraph update block을 사용한다. React UI의 tree state는 펼침·선택·이름 편집 상태를 관리하고 문서 구조는 노드 트리를 기준으로 읽는다. [S1]

| 관심사 | 확인한 상태·함수 | 문서 저장 여부 |
| --- | --- | --- |
| 노드 정체성 | `id`, hierarchy path | 문서 계약 |
| UI tree key | `localID` 문자열 | 이 패널의 런타임 주소 |
| 표시 이름 | `properties.resolved.name` | `name` 속성 |
| 이름 fallback | text content → 노드 종류 이름 | 표시를 위한 계산 |
| 펼침 | `expandedItems` React state | 조사한 경로에서 document serialize 없음 |
| 선택 | `selectionManager.selectedNodes` | 편집기 상태 |
| 숨김 | `enabled` | 문서 속성·변수 binding 가능 |
| 순서·부모 | `children`, `changeParent` | 문서 트리 |

frame/group은 folder로 취급한다. children을 가진 모든 노드 타입을 폴더로 일반화하지 않는다. component와 instance는 prototype/reusable 상태에 따라 별도 색·아이콘 표현을 갖는다. [S1][S2]

## tree와 canvas 선택 동기화

패널 `Tnr`은 초기 selectedItems를 현재 selection에서 만들고 rootItemId를 viewport root의 localID로 잡는다. tree 선택이 바뀌면 ID를 nodeByLocalID로 해석하고 파괴된 노드를 제외한 Set을 `selectionManager.setSelection`에 넘긴다. [S1]

canvas의 `selectionChange`가 오면 선택 노드의 조상을 expandedItems에 넣어 경로를 펼친다. `c.current` 같은 guard로 tree에서 시작한 선택 변경의 되먹임을 구별한다. 선택한 row로 스크롤할 때는 virtualizer의 index·offset 계산을 사용한다. [S1]

row는 Ctrl/Meta 클릭으로 toggle, Shift로 범위 선택, 일반 클릭으로 단일 선택을 처리한다. mouse enter/leave는 중앙 node highlight를 갱신하고 canvas의 highlight 변화도 row에 `data-highlighted`로 반영한다. 다른 사용자 presence나 원격 selection이 아니라 현재 편집기 선택·hover 연동이다. [S2]

## rename·숨김 변경

row double-click은 `startRenaming()`을 호출한다. input은 focus 시 전체 선택하고 blur 또는 Enter에서 완료, Escape에서 취소한다. 연결된 tree library에는 F2 rename hotkey도 정의돼 있다. 그 hotkey가 모든 플랫폼 focus 상황에서 작동하는지는 미검증이다. [S2][S3]

`onRename`은 readonly를 검사하는 UI 설정과 함께, `beginUpdate → update(node,{name:newName}) → commitBlock({undo:true})`를 실행한다. rename 전용 파일 포맷이나 별도 layer-name store는 확인되지 않았다. [S1]

visibility 버튼 `Cnr`은 resolved enabled로 Show/Hide를 표시한다. 클릭은 `enabled: !current`를 update한다. enabled가 variable이면 binding 상태를 표시하고 별도 picker도 제공한다. 따라서 숨김 속성을 boolean로만 다룬다고 가정하면 변수 연결을 손상할 수 있다. [S2]

enabled 변경은 렌더뿐 아니라 `onPropertyChanged`와 layout invalidation으로 이어진다. `Gqe.affectsLayout()`은 enabled가 false인 자식을 제외하므로 layout 안에서 숨기면 형제 위치와 부모 hug 크기도 달라질 수 있다. [S4]

## drag로 부모·순서 바꾸기

```text
tree drag selection
  → canDrag / canDrop / canAcceptChildren
  → beginUpdate
  → 표시 순서와 실제 children index 보정
  → changeParent(node, target, index)
  → 이전 world position을 새 부모 local position으로 변환
  → update x/y → commitBlock(undo:true)
```

`canDrag`는 readonly를 제외하고, inherited instance children처럼 구조를 직접 바꿀 수 없는 부모를 제한한다. `canDrop`은 대상 노드의 `canAcceptChildren`에 실제 노드 목록을 넘긴다. UI row가 보인다는 이유만으로 모든 위치로 reparent할 수 있지는 않다. [S1]

`onDrop`은 source rows를 정렬하고, 같은 부모 안에서 옮길 때 기존 index 때문에 target이 밀리는 것을 보정한다. world position을 먼저 저장한 뒤 새 parent의 `toLocal`로 좌표를 바꾼다. 자유 container 사이에서 이동할 때 시각적 위치를 유지하려는 구조다. 새 parent가 layout이면 최종 위치는 layout 계산의 영향을 받는다. [S1]

특징적으로 `mNe(node) = !node.hasLayout()`이다. 자유 배치 container의 children은 tree에서 reverse해 보여주고 layout container는 정방향으로 보여준다. drop index도 이 표시 방향을 반영해 뒤집는다. 화면의 위쪽 row index와 저장 children index를 항상 같다고 보면 순서가 틀릴 수 있다. [S1][S3]

slot의 canvas drag 경로와 이 panel의 `canDrag` 조건은 동일 함수가 아니다. 슬롯의 첫 콘텐츠 이동처럼 경계 사례는 두 UI를 별도 검증해야 한다. [Component slots](component-slots.md)에 확인한 예외와 한계를 남겼다.

## group·frame·z-order와 문서 구조

`Group selection`과 `Frame selection`은 `eGe`를 통해 wrapper를 만들고 선택 노드를 reparent한다. `Ungroup`은 자식을 기존 wrapper의 부모로 옮기고 wrapper를 지우며 새 선택을 갱신한다. 상속된 component 구조 아래에서는 guard 때문에 무조건 풀리지 않는다. [S5]

Bring to Front/Bring forward/Send backward 등의 action은 `reorderNodesInParents`를 undo block으로 실행한다. panel drop과 메뉴 z-order 명령은 진입점이 다르지만 같은 children 순서를 바꾸는 문서 변경으로 연결된다. [S6]

공개 스키마의 `Frame/Group.children`, `Entity.name`, `Entity.enabled`가 저장 경계다. file manager는 일반 frame/group을 직렬화할 때 children 순서대로 재귀 저장한다. instance는 `ref`와 `descendants` override로 저장하므로 panel에 펼쳐 보이는 모든 row가 파일에 독립 노드로 반복 저장되는 것은 아니다. [S7]

## 큰 트리 처리

tree는 Headless Tree 계열 상태·drag·rename 기능과 virtualizer `$ye`를 조합한다. 확인한 상수는 row 높이 28, indent 12, overscan 12, 시작 padding 6, 끝 padding 4다. 전체 row DOM을 한 번에 렌더하지 않고 virtual items 앞뒤에 spacer를 둔다. 이 숫자는 이 버전의 관찰이며 성능 목표가 아니다. [S1][S3]

`nodePropertyChange`에서 layoutMode·children·name·reusable·prototype·enabled·textContent 변경을 감지해 tree를 갱신한다. 여러 갱신은 requestAnimationFrame에 모아 처리한다. 가상화와 갱신 묶음의 존재는 수만 노드 편집 시 메모리·프레임률 보장을 뜻하지 않는다. [S1]

## 확인 범위와 미실행 검증

선택·계층·rename·순서·숨김·group과 virtual row 렌더를 확인했다. 이 분석에서 lock, 검색, 필터, 임의 깊이의 접근성 품질, 원격 사용자 row 표시를 완전하게 추적하지 않았다. 홍보 문구의 group/rename/reorder/hide 범위를 넘어 미확인 기능을 추가하지 않았다.

1. frame/group/free-layout/flex-layout에서 row와 실제 z-order·문서 children 순서를 비교한다.
2. 여러 row drag, 같은 부모 index 보정, 회전된 부모 간 이동 후 world position을 확인한다.
3. rename/hidden variable binding/undo를 저장·재열기하고 readonly에서 같은 명령을 시도한다.
4. 키보드만으로 확장·선택·rename·스크롤하고 screen reader의 트리 계층을 확인한다.
5. 큰 트리와 두 사용자 동시 reparent·delete·rename에서 수렴과 선택 경로 복구를 검증한다.

## WorkAnything에 대한 제안

문서의 stable ID와 패널의 localID·펼침·hover를 분리하고, GUI와 CLI·agent가 동일한 rename/reparent/visibility 명령을 쓰는 방향이 유용하다. 실제 구조·순서·권한 변경은 공유 계약에 넣고 로컬 선택·스크롤은 장치 상태로 남길 수 있다. 이는 설계 제안이다.

실시간 이동에는 동시 reparent의 cycle 방지·형제 순서 수렴·원격 삭제 후 선택 해제가 필요하다. 로컬 undo와 readonly UI만으로 사용자별 undo·서버 권한 회수·셀프호스팅 복구가 완성되지는 않는다.

## 근거 위치

- **[S1]** `out/editor/assets/index.js` UTF-8 byte **7634400–7641000** 부근 — `Tnr`, `Lft` config, selection·rename·drop·virtualizer·이벤트.
- **[S2]** 같은 파일 byte **7629600–7634400** 부근 — `Cnr`, `Enr`, row highlight·이름 편집·visibility.
- **[S3]** 같은 파일 byte **7627200–7629800** 부근 — rename hotkeys, `Lft`, row·indent·overscan 상수, `mNe`.
- **[S4]** 같은 파일 byte **1541800–1544310**, **1607860** 부근 — enabled와 layout 참여·무효화.
- **[S5]** 같은 파일 byte **3343735–3345042** 부근 — group/frame/ungroup 명령.
- **[S6]** 같은 파일 byte **3350583** 부근 — `yX`, z-order actions.
- **[S7]** `node_modules/@ha/schema/src/generated-types-public.ts:211–229,300–316`; `out/editor/assets/index.js` byte **3733177–3735100** 부근 — name/enabled/children 저장과 instance 직렬화.
