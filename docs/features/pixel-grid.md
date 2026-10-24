# Pixel grid — 격자 표시와 정수·반픽셀 스냅

대상은 Pen 1.2.18이다. configuration, renderer shader, 도형/펜 좌표 처리에 대한 **정적 구현 분석**이다. 실제 화면·고해상도 디스플레이·포인터 입력은 실행 검증하지 않았다. [공통 분석 기준](README.md)을 함께 읽는다.

## 두 기능의 분리

픽셀 격자 **표시**는 `showPixelGrid`, 좌표 **반올림**은 `roundToPixels`라는 별도 설정이다. 격자를 숨겨도 좌표 반올림을 켤 수 있고, 격자가 보여도 자유 좌표를 허용할 수 있는 구조다. object snapping은 또 다른 `snapToObjects` 설정이다.

“pixels and half-pixels”의 반픽셀 경로도 실제로 존재한다. 다만 조사한 일반 도형 drawing/resize는 주로 정수 반올림이고, path 편집에는 0.5 단위를 쓰는 코드가 있다. 모든 도구가 같은 간격으로 움직인다는 의미는 아니다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `out/editor/assets/index.js` | UTF-8 byte 3366414 부근 | pixel grid와 snap 설정 action |
| `out/editor/assets/index.js` | byte 3922431 부근 | settings menu의 별도 config-toggle |
| `out/editor/assets/index.js` | byte 3681917, `pixelGridEffect` | 격자 합성 RuntimeEffect |
| `out/editor/assets/index.js` | byte 3689182 부근 | zoom 조건과 alpha fade |
| `out/editor/assets/index.js` | byte 3633920, `H5` | 격자를 생략하는 발표 상태의 식별 |
| `out/editor/assets/index.js` | byte 1408467, `Cg` | 주어진 단위로 반올림하는 helper |
| `out/editor/assets/index.js` | byte 3504572, `roundToPixelGrid`; byte 3504658, `roundToPixelGridAlongRay` | 기본 정수와 ray 제약 반올림 |
| `out/editor/assets/index.js` | byte 3595000 부근, `q5=.5`; byte 3604704, `gridPullOffset` | path 편집의 반픽셀 단위 |
| `out/editor/assets/index.js` | byte 3590008, `Shn`; byte 3620347 부근, `RGe` | 펜 배치·초기 위치의 0.5 단위 사용 |
| `out/editor/assets/index.js` | byte 2723192 부근, drawing state; byte 2346820 부근, resize | 일반 도형 정수 좌표·크기 처리 |

byte는 원본 UTF-8 기준이다. source task를 통해 symbol과 함께 재검색할 수 있다.

## 격자를 화면에 합성하는 방법

`pixelGridEffect`는 Skia RuntimeEffect이며 기존 content를 child shader로 받는다. 좌표의 소수 부분으로 가까운 픽셀 경계를 구하고 pixelSize로 화면상 선 coverage를 계산한다. 가로·세로 coverage의 큰 값을 gridAlpha와 곱해 선 강도를 얻는다.

선은 항상 같은 검정색이 아니다. 원래 content의 linear-sRGB luminance를 검사하여 밝은 배경과 어두운 배경에서 다른 혼합색을 고른다. 최종 alpha는 source alpha를 유지한다. 코드 주석은 canvas에 뚫은 browser hole의 투명도를 보존하기 위한 처리라고 설명한다.

즉 격자는 document에 수많은 선 node를 추가하지 않고 기존 content의 화면 합성 shader에서 만들어진다. 주석의 이유와 코드 연산은 확인했지만 모든 live webview 합성 상태를 실행한 결과는 아니다.

## 언제 보이는가

조사한 합성 분기는 다음 조건을 확인한다.

- pixelGridEffect가 생성되어 있다.
- `showPixelGrid`가 켜져 있다.
- 현재 zoom이 **4보다 크다**.
- 발표 state `H5`가 아니다.

zoom 4에서 5.5 사이에 alpha를 0→1로 보간하는 상수 `c=4`, `u=1.5`가 있다. 화면 pixelSize에는 `1 / (zoom × r)`를 넘긴다. 주변 렌더 문맥의 해상도 계수를 포함하므로 document 좌표 1과 물리 디스플레이 pixel 1을 무조건 같다고 부르면 안 된다.

`H5`는 시작 slide·진입 전 카메라를 보관하고 slide zoom과 발표 lifecycle을 관리한다. 따라서 발표 중 격자 합성을 생략하는 조건으로 해석할 근거가 있다. 연결된 진입·종료 코드는 [Slides & presentations](slides-presentations.md)의 S1–S3에 정리했다. 이 조건만으로 모든 export의 격자 처리까지 설명하지는 않는다.

## 정수 좌표 처리

`Cg(value, step)`는 `round(value / step) × step`이다. `roundToPixelGrid`의 step 기본값은 1이며 설정이 켜졌을 때만 x/y를 바꾼다.

일반 shape drawing 상태는 시작·이동·pointer up 위치를 `Math.round`로 처리한다. resize 경로도 조건이 맞으면 width/height 또는 handle 위치를 정수로 반올림한다. 반면 이미지 crop의 일부 경로는 이미지 local 좌표로 바꾼 후 정수화하는 분기가 있다.

같은 “픽셀 스냅” UI 설정을 사용해도 반올림을 적용하는 좌표계와 시점은 작업별로 다르다. 저장된 소수 좌표를 문서 전체에서 일괄 정수화하는 동작은 이 코드로 확인되지 않는다.

## 반픽셀과 방향 제약

path 편집 상수 `q5`는 0.5다. `Shn.placementTarget`, path 시작 위치 helper `RGe`, handle·point 편집 경로가 이 단위를 `roundToPixelGrid` 또는 `roundToPixelGridAlongRay`에 넘긴다.

`gridPullOffset`은 선택 point 각각에 필요한 반픽셀 delta를 구하고 x/y별 절댓값이 가장 작은 delta를 선택한다. 그 delta를 point 집합 전체에 적용하므로 선택 점 사이의 상대 위치를 모두 독립 반올림하는 방식과 다르다.

Shift 방향 제한과 함께 쓰는 ray 반올림은 ray의 x 또는 y가 격자선과 만나는 parameter를 계산한다. 음의 parameter를 제외하고 원래 위치의 parameter 1에 더 가까운 후보를 선택해 ray 위 위치를 갱신한다. 각 축을 독립 반올림해서 각도 제약을 깨는 단순 방식은 아니다.

이것으로 펜 경로에서 반픽셀 배치를 의도함은 확인된다. stroke 두께의 홀짝에 따라 자동으로 0/0.5를 선택한다는 규칙은 이번 조사에서 찾지 못했다.

## 설정과 명령

action registry는 표시 토글과 snap 토글을 분리하고 단축키 registry에도 별도로 등록한다. help 데이터에는 표시가 platform modifier+quote, snap이 platform modifier+Shift+quote로 표현돼 있다. 구체적인 OS key 이벤트와 사용자 remapping은 실행하지 않았다.

문서 schema에 grid node나 pixel-grid 저장 필드는 확인하지 않았다. configuration에 존재한다는 사실만으로 이 설정의 장치 간 동기화 여부나 파일별 저장 정책을 확정할 수 없다.

## 필요한 런타임 검증 — 미실행

1. zoom 4 전후와 5.5 전후에서 fade·화면 선 두께·투명 webview hole을 확인한다.
2. 표시와 반올림을 각각 켜고 끄며 서로 독립적인지 확인한다.
3. 일반 도형, path point/handle, 이미지 crop, rotated parent에 같은 입력을 적용해 좌표를 비교한다.
4. Shift 45° ray와 반픽셀 스냅이 함께 켜질 때 각도와 endpoint 정밀도를 확인한다.
5. 두 사용자의 표시·snap 설정이 다를 때 공유 geometry 수렴과 각자 undo가 유지되는지 확인한다.

## WorkAnything에 대한 제안

격자·hover·화면 DPR은 로컬 표시 상태로, 최종 geometry는 공유 문서로 구분하는 설계가 참고된다. desktop·CLI·agent의 변경 계약은 필요한 quantization 단위를 명시해야 한다. 기기별 snap 선호와 무관하게 같은 mutation이 적용되도록 하고, 셀프호스팅 동기화·권한·복구를 별도로 검증해야 한다. Pen의 반픽셀 코드를 제품 코드로 복사하는 제안은 아니다.
