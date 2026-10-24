# Snapping — 모서리·중심·경로 정렬

대상은 Pen 1.2.18이다. snap manager와 호출 지점을 읽은 **정적 구현 분석**이다. 실제 포인터·성능·다인 편집 시나리오는 실행하지 않았다. [공통 분석 기준](README.md), 별도 좌표 반올림 분석 [Pixel grid](pixel-grid.md)를 함께 읽는다.

## 확인 범위와 남은 차이

모서리·중심 후보를 이용한 x/y 정렬, zoom에 따른 임계 거리, guide rendering, path의 점·선분·ray snap을 확인했다. 광고에 있는 **spacing을 자동으로 맞추는 독립적인 등간격 snap 알고리즘**은 이 범위에서 확인하지 못했다. layout의 gap이나 alignment 명령을 발견한 것을 spacing snap의 증거로 사용하지 않는다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `out/editor/assets/index.js` | UTF-8 byte 3407287, `Aun` | snap manager 전체와 임계값 상수 |
| `out/editor/assets/index.js` | byte 3407563, `shouldSnap` | 설정과 Ctrl 임시 해제 |
| `out/editor/assets/index.js` | byte 3407798 부근, `snapPointsToCandidates` | 외부 candidate에 대한 snap |
| `out/editor/assets/index.js` | byte 3408099 부근, `snapPointAlongRay` | ray를 유지하는 snap |
| `out/editor/assets/index.js` | byte 3408600–3411900, `snap`/`findBestCandidate`/`render` | container 후보·최소 delta·guide |
| `out/editor/assets/index.js` | byte 2753175 부근, move 상태 | dragging bounds를 snapBounds로 보정 |
| `out/editor/assets/index.js` | byte 2347304 부근, resize | handle 방향과 회전에 따른 허용 축 |
| `out/editor/assets/index.js` | byte 3604113 부근, `bp.snapPoints`; byte 3604704, `gridPullOffset` | path 특화 우선순위와 반픽셀 fallback |
| `out/editor/assets/index.js` | byte 3469755 부근, gradient 편집 | gradient geometry의 candidate snap 호출 |

byte는 원본 UTF-8 기준이다. 원본 이름이 소실된 class 이름은 이 빌드에 한정한 anchor다.

## Snap manager가 갖는 상태

| 상태 | 의미 |
| --- | --- |
| `bestDeltaPerAxis[2]` | 각 축에서 현재 가장 작은 후보 delta; 초기 Infinity |
| `recordedSnaps[2]` | 실제 선택한 alignment guide를 그릴 기록 |
| `renderSnappedPoints` | 조작 중 point 표시 여부 |
| candidate 목록 | world space의 점 배열 |
| axis mask | x/y별 허용 여부 |

snap 결과는 node를 직접 수정하는 객체가 아니라 `[dx,dy]` 또는 ray 위 point다. 이동·resize·gradient·path 같은 호출자가 자기 mutation에 결과를 적용한다. 공통 후보 탐색과 작업별 좌표 제약이 분리되어 있다.

## Bounds에서 candidate를 만드는 방법

`snapPointsForBounds`는 사각형 네 모서리와 중심, 총 다섯 점을 만든다. `snapPointsForNode`는 node의 `getSnapPoints()` 결과를 사용한다. 특정 node의 모든 candidate가 항상 이 다섯 점뿐이라고 일반화하지 않는다.

`roundToPixels`가 켜져 있으면 candidate 점 좌표 자체를 정수로 반올림한다. object snap과 pixel snap은 별도 설정이지만 후보 생성 시 서로 영향을 주는 경로다.

일반 bounds snap은 선택 첫 node의 부모를 기준 container로 사용한다. 부모가 frame이면 부모 자신의 snap point를 후보에 넣고, container children을 탐색한다. 선택 node는 제외하고 화면 bounds와 교차하는 node를 대상으로 하며 group은 재귀 탐색한다.

scene 전체의 모든 node를 매번 정렬 대상으로 삼는 구조라고 설명하면 과장이다. 부모·group·viewport 범위가 후보를 제한한다. 공간 index를 사용하는지까지 이 manager 코드에서 확인되지 않았다.

## 최소 delta를 고르는 계산

임계값 상수 `s4e`는 5이며 world-space threshold는 `5 / camera.zoom`이다. 이 계산은 zoom이 달라도 화면상 약 5 단위의 감지 범위를 유지하려는 것으로 읽힌다. 물리 디스플레이 pixel까지 동일하다는 측정 결과는 아니다.

`findBestCandidate`는 움직이는 점과 candidate의 x/y 차이를 독립적으로 비교한다. axis가 허용되어 있고 임계값 안이며 기존 절댓값보다 작거나 같으면 해당 축의 최적 delta를 갱신한다. 같은 delta의 여러 후보는 guide 기록으로 남을 수 있다.

따라서 한 번의 이동에서 x는 A의 모서리, y는 B의 중심에 맞을 수 있다. 2D Euclidean 거리 하나로 단일 대상 node를 선택하는 방식은 아니다. 후보 수·점 수를 순회하는 코드이며 실제 대규모 성능은 측정하지 않았다.

## Guide 표시

`render`는 `recordedSnaps`의 점들에서 같은 정렬 위치에 해당하는 범위를 구하고 양 끝의 cross와 연결선을 그린다. stroke 두께 상수 1과 cross 크기 상수 4를 zoom으로 나눠 화면상 크기를 유지한다.

snap을 계산했다는 사실과 guide를 그렸다는 사실은 분리된다. `renderSnappedPoints`와 최적 delta·기록 유무가 최종 표시를 바꾼다. “모든 가까운 후보에 guide가 표시된다”는 구현은 아니다.

## 작업별 제약과 우선순위

- `shouldSnap`은 snapToObjects가 켜져 있고 Ctrl이 눌리지 않았을 때 true다.
- `snapPointsToCandidates`와 ray snap은 이 helper를 검사한다.
- 일반 `snap`은 자체 설정 검사로 시작한다. 모든 호출자가 Ctrl을 동일한 위치에서 처리한다고 단정할 수 없다.
- 일반 bounds snap은 선택에 layout child가 있으면 `[0,0]`을 반환한다. flex layout이 위치를 결정하는 경우를 고려한 제한이다.
- resize는 handle 방향과 bounding-box 회전에 따라 snap 허용 축을 만든다.
- ray snap은 x/y candidate와 만나는 양의 ray parameter를 검사하고 원래 point와 가까운 후보를 고른다.

path 편집은 일반 bounds보다 더 구체적인 흐름을 가진다. 가까운 point 직접 정렬을 먼저 검사하고, 다음으로 segment placement를 검사하며, 실패하면 반픽셀 grid pull과 일반 candidate snap을 결합한다. sticky edge guide는 경계 교점의 안정성을 유지하는 조건을 가진다. Shift ray는 별도 경로다.

## Spacing 주장에 대한 조사 경계

`Aun`의 전체 manager 범위, move/resize/path/gradient 호출, 제한 literal `equalSpacing`, `spacingSnap`, `snapToObjects`를 확인했다. 앞의 두 literal은 이 renderer에서 검색 결과가 없었다. 이 결과는 minified 별칭·다른 파일·native 코드까지 기능 부재를 증명하지 않는다.

현재 근거로는 edge/center alignment를 설명할 수 있고 등간격 snap은 미확인으로 남기는 것이 정확하다. layout gap과 distribute UI를 추가 조사하더라도 이동 중 등간격 추론의 실제 call path가 필요하다.

## 필요한 런타임 검증 — 미실행

1. 부모 frame·형제·group 내부·화면 밖 node에 대해 edge/center 후보 범위를 비교한다.
2. zoom별 감지 거리와 동률 후보, x/y가 서로 다른 target을 선택하는 경우를 확인한다.
3. Ctrl·pixel rounding·rotated resize·flex child·path Shift ray 조합을 검사한다.
4. 세 개 이상 node 사이에서 같은 간격 guide와 실제 delta가 생기는지 확인해 spacing 주장을 검증한다.
5. 드래그 중 다른 사용자가 target을 움직이거나 삭제할 때 preview·최종 mutation·undo·수렴을 확인한다.

## WorkAnything에 대한 제안

candidate 탐색·guide·pointer preview는 로컬 장치 상태로 두고 최종 위치·크기 mutation만 공통 계약으로 전달할 수 있다. 원격 변경 중 candidate snapshot을 갱신하는 정책과 권한 회수 시 drag 종료가 필요하다. CLI·agent의 정확 좌표 변경에 UI snap 선호가 암묵적으로 끼어들지 않도록 계약을 명시하고, 협업 서버·저장·복구는 셀프호스팅으로 검증해야 한다.
