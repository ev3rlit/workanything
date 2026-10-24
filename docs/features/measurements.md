# Measurements — 선택과 호버 대상 사이의 거리

분석 대상: Pen.app 1.2.18의 제공된 번들. 분석일: 2026-10-20.
분석 수준: 렌더러 JavaScript 정적 확인. 실제 앱에서 거리·키 입력·화면을 검증하지 않았다.
[공통 분석 기준](README.md)과 [기존 앱 분석](../analysis/pen-app.md)을 함께 읽는다.

## 확인된 동작

홍보 문구의 “hover away”에는 조건이 있다. 조사한 구현은 **선택한 객체가 있고 move 도구에서 Alt를 누른 상태**에 거리 보조선을 활성화한다.
일반 선택 상태에서는 선택 전체의 world bounds와 호버 객체의 world bounds를 비교한다.
Alt 복제 드래그 상태에서는 원본들의 bounds와 현재 선택의 bounds를 비교한다. [M1, M5]

결과는 문서에 추가되는 치수 객체가 아니라 화면 위에 그리는 일시적 오버레이다.
이 관리자의 `update()`·`render()`에는 scenegraph 변경 block이나 저장 호출이 없다.
따라서 이 경로의 치수 표시를 영구 annotation이나 공유되는 측정 노드로 해석하면 안 된다. [M1, M3]

## 진입점에서 화면까지

1. 입력 관리자가 포인터 위치와 Alt 상태를 갱신한다. `worldMouse`는 카메라의 `toWorld()`를 사용한다. [M4]
2. 일반 선택 상태 `wa`가 hit test 결과로 highlight를 유지한다. 카메라의 hand/zoom 상태에서는 hover를 비운다. [M6]
3. 장면 관리자의 `beforeUpdate()`가 매 프레임 `measurementManager.update()`를 호출한다. [M3]
4. `zan.shouldMeasure()`가 Alt·move 도구·선택 존재를 확인한다. 만족하면 먼저 `scenegraph.updateLayout()`으로 좌표를 최신 상태로 만든다. [M1]
5. `wa`에서는 파괴되지 않았고 선택 집합에도 없는 `highlightedNode`만 대상으로 쓴다.
6. `_Ve` 드래그에서는 `duplicating`일 때만 `copyOriginalBounds()`를 읽는다. 일반 이동 드래그라는 이유만으로 치수를 표시하지 않는다. [M1, M5]
7. `jan()`이 X/Y 축의 구간 관계를 계산하고, `iz()`가 표시할 선의 시작점·끝점·연장점 구조를 만든다. [M2]
8. `Mdn.renderScreenspace()`가 `zan.render()`를 호출하여 선·bounds·숫자 label을 그린다. [M3]

이 순서는 입력의 world 좌표, 문서 레이아웃, 화면 좌표의 역할을 분리한다.
치수 값은 확대 배율에 따라 바뀌지 않고, label 위치와 선 두께는 화면에 맞춰 계산된다. [M1–M4]

## 거리 계산

`jan()`의 입력은 두 개의 축에 정렬된 bounds다. 각 축에서 다음을 계산한다. [M2]

| bounds 관계 | 생성되는 측정 |
| --- | --- |
| 선택의 최대값이 대상 최소값 이하 | 두 객체 사이의 바깥쪽 간격 |
| 대상 최대값이 선택 최소값 이하 | 반대 방향의 바깥쪽 간격 |
| 측정 축이 겹치고 다른 축도 겹침 | 양쪽 시작 경계 차이와 끝 경계 차이 |
| 측정 축은 겹치지만 다른 축은 겹치지 않음 | 해당 축의 내부 경계 측정은 생략 |

선의 기준 높이 또는 너비에는 선택 bounds의 중심을 쓴다.
대상 bounds까지 중심을 clamp한 위치를 연장선 끝으로 사용한다.
따라서 대상이 멀리 떨어지거나 부분적으로 겹쳐도 선을 대상 영역으로 연결할 수 있다.

`iz()`는 `0.005` 허용 오차로 사실상 같은 좌표인 선을 생략한다.
숫자는 축 끝점의 절댓값 차이를 소수 둘째 자리까지 반올림해 문자열로 만든다.
단위 변환이나 `px`, `mm` 접미사는 이 label 생성 경로에서 확인되지 않았다. [M1, M2]

회전한 객체도 `getWorldBounds()`로 비교한다. 이 값으로부터 회전된 path끼리의 최단거리나 곡선상의 거리를 계산하지는 않는다.
선택이 여러 개면 `getWorldspaceBounds()`가 선택 전체를 합친 bounds를 반환한다.
개별 선택 객체마다 각각 측정하는 구현으로 설명할 근거는 없다. [M1, M5]

## 좌표와 렌더링

`xte()`는 world 좌표에서 카메라 `renderBounds`의 왼쪽·위쪽을 빼고 zoom을 곱한다.
`Din.toScreen()`도 같은 형태의 좌표 변환을 제공한다. [M2, M7]

화면으로 바꾼 선 좌표는 `round(...) + 0.5`로 맞춘다.
1 화면 단위의 stroke가 흐려지는 것을 줄이려는 정렬로 해석할 수 있다.
이 정렬은 표시용이며 원본 객체의 좌표를 pixel grid로 변경하는 연산과 다르다. [M2]

일반 선과 대상 bounds는 snap 색상의 stroke로 그린다.
연장점의 다른 축 좌표가 실제 끝점과 다르면 `[3, 3]` dash 효과를 잠시 적용해 연장선을 그린다.
숫자 label은 Inter 11, weight 500, 흰 글자, snap 색 배경과 반경 3의 작은 컨테이너로 구성한다. [M1, M2]

label은 필요한 수만큼 생성하고 재사용한다.
텍스트가 바뀔 때만 paragraph를 dirty로 표시하고 layout을 다시 한다.
폰트 변경 이벤트가 오면 기존 label의 layout을 갱신하고 프레임을 요청한다.
`destroy()`는 font 이벤트를 해제하고 label 컨테이너를 파괴한다. [M1]

## 예외와 확인 한계

| 조건 | 정적 코드에서 보이는 처리 |
| --- | --- |
| Alt 해제, 도구 변경, 선택 없음 | 매 update에서 측정 배열을 비우고 inactive 유지 |
| 선택한 객체 자체를 hover | 측정 대상에서 제외 |
| 파괴된 hover 객체 | 측정 대상에서 제외 |
| 복제 원본 bounds가 유한하지 않음 | 복제 측정 활성화 안 함 |
| 발표 모드 | 기본 renderer가 `renderScreenspace()`를 건너뛰므로 치수 오버레이도 생략 |
| 폰트 교체 | label 재배치 후 frame 요청 |

모든 입력 장치에서 Alt 조합이 가능한지, macOS Option 메뉴와 충돌하지 않는지, 복제 해제 지연 중 어떻게 보이는지는 실행하지 않았다.
원본 드래그 컨트롤러에는 Alt 해제 후 복제를 정리하는 별도 타이머 경로가 있으므로, 치수의 순간적 표시 수명은 런타임 확인이 필요하다. [M5]
CSS transform이 적용된 DOM·webview 콘텐츠의 내부 요소 간 치수, 원격 사용자의 hover 치수 공유도 이 경로에서는 확인되지 않았다.

## 실행하지 않은 검증

- 단일/다중 선택, 포함/부분 겹침/완전 분리에서 수동 계산한 간격과 label 비교.
- 0.004·0.006 거리와 소수점 좌표에서 생략·반올림 확인.
- 25%·100%·800% zoom 및 서로 다른 DPR에서 값 불변성과 선 선명도 확인.
- 회전 프레임·회전 path의 bounds 측정임을 시각적으로 확인.
- Alt 복제 중 원본 이동·삭제·선택 변경 시 stale label이 남는지 확인.
- 발표 진입·폰트 변경·문서 닫기 후 오버레이와 이벤트 정리 확인.

## WorkAnything에 적용할 때

치수 계산을 읽기 전용의 공통 geometry 연산으로 두면 데스크톱과 agent가 같은 bounds 기준을 쓸 수 있다.
hover·Alt·label 상태는 장치별 UI 상태로 두고, 사용자가 저장을 요청한 annotation만 문서 변경 계약을 거치게 하는 구분이 유용하다.
협업 중 원격 변경이 오면 같은 문서 revision의 layout과 selection bounds로 다시 계산해야 한다.
측정 기능 자체에 외부 서비스는 필요하지 않으며, 셀프호스팅 동기화와 별개로 동작할 수 있어야 한다.
이 제안은 Pen에서 다인 동시 측정·권한 회수·오프라인 수렴을 확인했다는 뜻이 아니다.

## 원본 근거

아래 byte는 `app.asar` member `out/editor/assets/index.js`의 **UTF-8 0 기반 byte offset**이다.
동일 파일 SHA-256은 `932665e5eb0a9c7b9ef60b36b583ec0defe50ce9bcd50fc2a940d56abe2a2f46`이다.

| ID | 위치와 anchor | 뒷받침하는 내용 |
| --- | --- | --- |
| M1 | byte 3304286–3306270, `class zan`, `shouldMeasure`, `update`, `createLabel` | 조건, 상태 분기, label·값 계산 |
| M2 | byte 3303739, `function jan`; 3306457 부근 `render`, `xte`, `$3e` | 축 구간 계산, 선·숫자 좌표 변환 |
| M3 | byte 3502494, `beforeUpdate`; 3505729, `measurementManager.render`; 3689710 부근 `render` | 프레임 실행, 화면 overlay·발표 분기 |
| M4 | byte 6452240 부근 `updateModifiers`, `updateMousePosition`, `worldMouse` | Alt·포인터 좌표 갱신 |
| M5 | byte 2755316, `copyOriginalBounds`; 3548484, `getWorldspaceBounds` | 복제 원본과 다중 선택 bounds |
| M6 | byte 3620639, `class wa`; 3631100 부근 `refreshHover` | 기본 선택 상태·hover 수명 |
| M7 | byte 2309516–2311900, `Din`, `refresh`, `toScreen`, `toWorld` | world/screen 좌표 계약 |

재현 검색 예: `task analysis:feature-source -- out/editor/assets/index.js 'class zan' 'function jan' 'measurementManager.render' --context 1800 --limit 2`.
