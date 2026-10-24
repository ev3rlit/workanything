# Scale — 텍스트·선·효과를 함께 확대·축소

대상은 Pen 1.2.18이다. renderer의 scale 도구와 관련 속성을 읽은 **정적 구현 분석**이다. 포인터·수치 입력·실제 문서 결과는 실행하지 않았다. [공통 분석 기준](README.md)을 함께 읽는다.

## 핵심 구조

Scale은 node의 width/height만 변경하는 resize와 다른 변경 경로다. 선택 subtree의 원래 값을 수집한 뒤 동일 factor로 텍스트 크기·자간·stroke·corner·padding·gap·그림자/흐림을 함께 다시 쓴다. shader effect의 uniform 값은 이 과정에서 그대로 둔다.

이 관찰은 단순히 “scale” 문자열을 발견한 결과가 아니다. 재귀 수집과 실제 property별 update switch를 확인했다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `out/editor/assets/index.js` | UTF-8 byte 3309310, `LVe` | scale 대상으로 수집하는 속성 목록 |
| `out/editor/assets/index.js` | byte 3309550, `Uan`; byte 3309670, `kae` | pivot scale matrix와 subtree snapshot |
| `out/editor/assets/index.js` | byte 3309957, `U3e` | 실제 property별 배율 update |
| `out/editor/assets/index.js` | byte 3312806, `qan` | 3×3 anchor 위치 |
| `out/editor/assets/index.js` | byte 3314690, `Wan` | 수치 입력·factor·drag·bounds 관리 |
| `out/editor/assets/index.js` | byte 3313300 부근, `j_` | 선택 node 분할, 부모 중복 제거 |
| `out/editor/assets/index.js` | byte 2344788 부근 | resize 상태에서 activeTool scale 분기 |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 14–49, 162–213, 272–286행 | layout/stroke/effect/text의 공개 속성 |

offset은 원본 `index.js` UTF-8 기준이다. `Wan` 등은 해당 빌드에 남은 minified 이름이다.

## 상태와 호출 경로

`Wan`은 현재 factor, 선택 bounds, 9개 중 하나의 anchor, dragTargets, dragStartFactor를 보관한다. selection/tool 변경은 factor와 bounds를 초기화하고, 관련 node property 변경은 측정 갱신을 유발한다.

수치 입력의 흐름은 다음과 같다.

1. 요청 factor를 **0.01..100** 범위로 clamp한다.
2. scenegraph layout을 최신 상태로 계산한다.
3. 선택 node를 `j_`로 분할하고 선택 부모에 포함된 자식 중복을 제거한다.
4. 각 partition의 bounds와 anchor로 pivot을 구한다.
5. `kae`가 선택 node와 descendant의 원래 속성을 재귀 수집한다.
6. `U3e`가 `새 factor / 현재 factor`로 값을 변경한다.
7. factor·bounds를 갱신하고 UI change event를 보낸다.

drag는 시작할 때 snapshot을 수집하고 매번 그 원래 값에 transform/factor를 적용한다. 이전 pointer event의 반올림 결과를 계속 곱하는 방식과 구분된다. 단, 모든 내부 수치의 정밀도 보존을 실행 검증한 것은 아니다.

## 어떤 속성을 어떻게 바꾸는가

| 대상 | 확인된 처리 |
| --- | --- |
| x/y | 선택 node는 world pivot 변환 후 parent-local 좌표로 환산; descendant는 local 값 × factor |
| layout 안의 x/y | 직접 쓰지 않음 |
| fixed width/height | 원래 값 × factor |
| 선택 node의 FillContainer size | 크기를 쓰고 해당 축 sizing을 Fixed로 전환 |
| fontSize, letterSpacing | text일 때 resolved 숫자 × factor |
| strokeWidth | 네 변 값 각각 × factor |
| cornerRadius | 네 corner 값 각각 × factor |
| layoutChildSpacing | 존재하면 resolved 값 × factor |
| layoutPadding | scalar/2개/4개 배열 형태를 유지하며 각 값 × factor |
| outer/inner shadow | radius와 offsetX/Y 각각 × factor |
| layer/background blur | radius × factor |
| shader effect | effect object를 그대로 사용; uniform 자동 배율 없음 |
| flipX/flipY | 선택 node role에 transform flip을 반영 |

`LVe`에는 lineHeight·rotation·shader uniform·임의 metadata가 들어 있지 않다. “모든 숫자 속성이 확대된다”는 설명은 틀리다. lineHeight의 실제 시각 결과는 별도의 text layout 계약까지 확인해야 한다.

## 좌표·layout 경계

`kae`는 선택 node role에는 world matrix를 저장하고 descendant role에는 local 속성을 저장한다. 이 구분으로 선택 전체를 pivot 주변으로 옮기는 작업과 subtree 내부 간격을 확대하는 작업을 나눈다.

`qan`은 bounds의 left/center/right × top/center/bottom에서 pivot을 구한다. 초기 anchor는 MiddleCenter다. `j_`는 서로 다른 화면/상위 frame 문맥을 나누고 문서 순서가 필요한 호출에서는 순서도 유지할 수 있는 helper다.

일반 resize 상태는 activeTool이 scale이면 scaleTool.beginDrag로 가고 다른 경우에는 별도 initial state 수집으로 간다. 따라서 비율을 유지한 resize와 Scale이 언제나 같은 mutation을 만든다고 생각하면 안 된다.

## 변수와 편집 가능한 값

`U3e`는 fontSize·strokeWidth·padding·effect radius 등의 변수 값을 resolve하고 숫자를 곱한 결과를 update한다. 코드상 해당 값은 숫자로 구체화된다. 변수의 선언 자체에 factor를 곱하는 경로는 아니다.

이 때문에 변수 바인딩 보존 여부는 중요한 확인 지점이다. 복잡한 variable wrapper/serialization까지 모두 시험하지 않았으므로 “어떤 변수든 반드시 끊긴다”로 일반화하지는 않는다. 선택한 scalar 속성별로 저장 결과를 확인해야 한다.

## 추론과 미확인

subtree snapshot과 단일 update 경로는 undo를 하나의 사용자 작업으로 묶기 쉬운 구조다. 그러나 실제 undo group 수, 다른 사용자의 동시 수정과 scale snapshot의 충돌 규칙은 확인하지 않았다. 수치 입력의 clamp 범위가 pointer drag에도 동일하게 적용되는지는 별도 경로 검증이 필요하다.

## 필요한 런타임 검증 — 미실행

1. text·stroke·padding·corner·각 effect가 포함된 frame을 0.5×/2×로 바꾸고 속성별 결과를 비교한다.
2. 회전·flip·중첩 부모, 서로 다른 frame의 다중 선택과 9개 pivot을 확인한다.
3. Hug/Fill/Fixed, flex child와 absolute child를 조합하여 sizing 변화·재배치를 검사한다.
4. 변수 바인딩, shader uniform, 상대 lineHeight를 넣고 저장→재열기·undo 결과를 비교한다.
5. scale drag 중 다른 사용자의 text·child 추가·effect 변경이 들어올 때 수렴과 사용자별 undo를 확인한다.

## WorkAnything에 대한 제안

데스크톱·CLI·agent가 공유하는 “선택 subtree를 어떤 factor와 pivot으로 변경했는가”라는 명령 계약을 먼저 정하는 편이 좋다. 원래 값 snapshot은 로컬 상호작용 상태로 두되 원격 동시 수정 위에 적용할 병합 정책을 정의해야 한다. 변수·layout·shader마다 scale 정책을 명시하고 실시간 권한 회수와 셀프호스팅 저장·복구까지 검증해야 한다. 이는 Pen과 별도의 구현 제안이다.
