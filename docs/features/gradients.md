# Gradients — 선형, 방사형, 각도형, 메시

대상은 Pen 1.2.18이다. 공개 schema와 추출된 renderer의 **정적 구현 분석**이며 앱 실행·화면 비교·내보내기를 수행하지 않았다. [공통 분석 기준](README.md)을 함께 읽는다.

## 기능 범위

일반 gradient는 색 stop과 중심·회전·크기를 가진 fill이다. mesh gradient는 별도 `mesh_gradient` 형식이며 vertex마다 색·위치·네 방향 Bézier handle을 저장한다. 광고의 네 종류 모두에 대해 문서 형식과 렌더링 분기를 확인했다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 102–116행 | gradient 종류와 normalized 좌표 계약 |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 138–157행 | mesh의 rows/columns/colors/points/handles |
| `out/editor/assets/index.js` | UTF-8 byte 1540323, `Ufe` | 크기·회전에서 gradient geometry 생성 |
| `out/editor/assets/index.js` | byte 3651191, `Vhn`; byte 3651457, `Ghn` | stop 정렬·색 배열·Skia shader 선택 |
| `out/editor/assets/index.js` | byte 3463159, `BN` | 일반 gradient의 캔버스 handle 편집 상태 |
| `out/editor/assets/index.js` | byte 3750721, mesh import 분기 | cardinality 검사와 기본 handle 생성 |
| `out/editor/assets/index.js` | byte 3654778, `Xhn`; byte 3703035, `renderMeshGradient` | mesh 분할·보간·triangle strip 출력 |
| `out/editor/assets/index.js` | byte 3694904 부근, `renderFills`의 mesh 분기 | path clip과 opacity 적용 |

위 위치는 `index.js` UTF-8 byte 기준이다. minified 식별자는 이 빌드의 anchor이며 원본 클래스명으로 해석하지 않는다.

## 문서 모델

| 필드 | 의미 |
| --- | --- |
| `type: gradient` | 일반 gradient |
| `gradientType` | linear, radial, angular |
| `center` | bbox에 정규화된 중심; schema 기본 설명은 0.5,0.5 |
| `size` | 정규화된 크기; linear는 height가 길이, radial/angular는 타원 지름 |
| `rotation` | 반시계 방향 degree; schema는 0° 위쪽으로 설명 |
| `colors[]` | color와 position의 stop 목록 |
| `enabled`, `blendMode`, `opacity` | fill 공통 제어 |
| `type: mesh_gradient` | 별도 color grid |
| `columns`, `rows` | row-major grid 크기 |
| mesh `colors[]` | 각 grid vertex의 색 |
| mesh `points[]` | normalized 위치와 선택적인 네 방향 relative handle |

숫자·색 필드 상당수는 변수 참조도 허용한다. 렌더러는 공개 문자열 enum을 내부 `LinearGradient`, `RadialGradient`, `AngularGradient`, `MeshGradient` enum으로 변환한 뒤 처리한다.

## 일반 gradient 렌더링

1. `Ufe`가 normalized center/size와 node width/height로 start, end, ellipsePoint를 계산한다.
2. 회전을 중심 기준으로 적용하고 node 크기에 맞춰 scale한다.
3. `Vhn`이 stop을 position으로 정렬하고 RGBA Float32Array와 위치 배열을 만든다.
4. `Ghn`이 세 점으로 local matrix를 구성한다.
5. linear는 `MakeLinearGradient`, radial은 `MakeRadialGradient`, angular는 `MakeSweepGradient`로 보낸다.
6. fill paint에 shader, dither, opacity를 설정하고 node path를 그린다.

세 shader 생성 경로는 `TileMode.Clamp`를 사용한다. angular라는 공개 이름이 내부 sweep gradient로 구현되는 것을 확인할 수 있다. 정확한 색 공간 변환과 native gradient 보간의 내부 연산까지 조사한 것은 아니다.

`Ufe`는 0 반지름에 작은 epsilon을 대입하고 gradient matrix 생성도 특정 0 성분에 epsilon을 사용한다. 퇴화 입력을 피하려는 코드가 있지만 모든 0 크기·NaN·겹친 stop의 최종 픽셀 결과를 보장하는 검증은 아니다.

## 캔버스에서 일반 gradient를 편집하는 방법

`BN`은 node의 scale을 분리한 변환과 실측 width/height로 handle 배치를 계산한다. linear는 양 끝점, radial/angular는 center·radius·ellipse handle을 만든다. stop 위치도 같은 geometry에서 계산한다.

- linear/radial의 포인터 위치는 축 투영으로 stop position으로 바꾸고 0..1로 제한한다.
- angular는 타원 좌표계에서 `atan2`를 구해 0..1 각도 위치로 바꾼다.
- handle hit 범위와 stop 표시 offset은 zoom으로 나누어 화면상 크기를 유지한다.
- 선택된 stop index가 새 목록 범위를 벗어나면 선택을 해제하고, 드래그 중 stop이 사라지면 drag를 종료한다.
- 해당 상태에 들어가면 기본 resize handle을 끄고 snap manager를 초기화한다.

이는 일반 gradient 상태에 대한 확인이다. 같은 `BN`이 mesh의 모든 handle 편집을 담당한다고 단정하지 않는다.

## Mesh gradient의 실제 계산

import 분기는 rows/columns가 없거나 `rows × columns`, points 길이, colors 길이가 맞지 않으면 해당 fill을 추가하지 않는다. short tuple은 위치만 제공하고, object는 명시적 handle을 제공한다. 기본 handle 길이는 각 축 cell 수를 기준으로 `0.25 / max(count−1,1)`이다.

`renderMeshGradient`는 `Xhn`을 subdivision 인수 **32**로 호출한다. `Xhn`은 각 인접 네 vertex를 patch로 잡고 네 모서리의 handle에서 내부 제어점을 구성한다. 좌표는 두 방향 cubic Bézier 평가 helper `A6e`를 사용한다.

색은 같은 cubic geometry로 보간하는 코드가 아니다. 각 축 parameter에 `t²(3−2t)`를 적용한 뒤 네 모서리 RGBA의 가중합을 구한다. 결과 위치 배열과 packed color 배열, 인접 row를 연결하는 index를 `Vertices.MakeVertices(TrianglesStrip, …)`에 넘긴다.

최종 mesh는 node path로 clip한 뒤 paint의 opacity/blend를 적용한 layer에 그린다. 32는 이 버전의 고정 분할 관찰이며 실측 품질 목표가 아니다. 조밀한 mesh의 vertex 비용과 zoom에 따른 aliasing은 측정하지 않았다.

## 추론과 미확인

schema의 “Bezier-interpolated color grid” 설명보다 코드의 geometry 보간과 color 보간을 구분해 이해해야 한다. 메시의 자동 handle 편집 규칙, 경계점 이동 제한 UI, 색 관리와 export 사이의 일치성은 이번 범위에서 확인하지 않았다. `points` 배열 길이 검사만으로 행·열 값의 모든 유효성을 보장한다고 말할 수 없다.

## 필요한 런타임 검증 — 미실행

1. 각 일반 gradient에 0·중복·역순 stop, 투명 stop을 넣고 화면·파일·PNG/PDF를 비교한다.
2. 비정사각 node, 회전·flip·resize 후 center/size/각도 보존을 확인한다.
3. 2×2와 다중 cell mesh를 구부리고 cell 경계와 투명 색 보간을 확대 검사한다.
4. mesh 잘못된 cardinality, 경계점 이동, 행·열 변경 시 문서 오류와 UI 동작을 확인한다.
5. 두 사용자가 stop 또는 mesh vertex를 동시에 편집하고 재접속·undo·권한 회수 후 수렴을 확인한다.

## WorkAnything에 대한 제안

문서에는 gradient parameter와 안정된 stop/vertex ID를 저장하고 GPU mesh 같은 파생 결과는 로컬 캐시로 두는 설계가 적합하다. 배열 index만으로 공동 편집을 정의하면 stop 삽입·삭제와 mesh 차원 변경의 충돌 규칙이 필요하다. CLI·agent도 같은 validation을 통과해야 하며, 렌더링·자산·백업은 외부 유료 서버 없이 재현 가능해야 한다. 이 제안은 Pen 구현 복사가 아닌 별도 설계 과제다.

## WorkAnything 구현 계약 — 2026-10-21

앞 절은 Pen의 보존된 정적 관찰이며 아래 제품 코드의 실행 증거를 뜻하지 않는다. WorkAnything은 `apps/web/src/paint.ts`, `materials.ts`, `material.worker.ts`, `PaintEditor.tsx`에 독립 구현했다. 선형은 위쪽 0°에서 시계 방향으로 회전하고 `length`는 기본 CSS 축 길이 대비 %, `cx/cy`는 오브젝트 크기 대비 %다. 방사형의 `rx/ry`는 반경 %, `rotation`은 타원 회전이다. 과거 문서에서 반경이 없으면 기존 farthest-corner 표현을 유지하며, 새 채우기는 명시 반경 50%를 저장한다. stop은 안정된 ID별 색·offset·opacity를 가지며 공통 SVG 기하를 화면 CSS와 경로 SVG에서 사용한다.

Angular는 타원 좌표의 각도와 정렬된 stop을 실제 WebGL로 보간한다. Mesh는 2–8행·열의 안정된 점 ID, 위치·RGBA를 저장하고, 각 셀의 쌍선형 위치·색을 실제 삼각형으로 세분화한다. 여러 radial 이미지를 겹친 효과가 아니다. Pen에서 관찰한 cubic Bézier 핸들·32분할을 복제하지 않았다. 격자 재생성은 명시적으로 기존 점을 교체하며 개인 undo 대상이다. 보통 점 속성 변경은 해당 Y.Map 경로만 수정한다.

실시간 Angular/Mesh/Shader의 GPU 이미지는 공유 문서에 쓰지 않는다. HTML/PDF 등 정적 출력은 `materializePaints`가 유한한 입력으로 PNG를 만든 뒤 기존 공통 렌더러에 넘긴다. native/WebGL 미지원이나 잘못된 mesh는 원문을 보존하고 오류를 표시한다. 정적 출력의 실패 경고를 무시한 상태를 정상 렌더링으로 보지 않는다.

비교한 실제 소스는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/render/src/paint.rs`(handle frame·정렬된 stop·tiny-skia sweep), Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-render/src/paint.rs`(gradient local transform·angular raster), OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-render-export/src/lib.rs`·`scene_painter.rs`(export painted bounds와 gradient 지원 차이)다. 각 루트 LICENSE를 확인했고 앞 둘은 MIT/Apache-2.0 이중 라이선스, OpenPencil은 MIT다. 참조 소스를 복사하거나 실행하지 않았고 MSRV가 다른 Rust renderer를 제품 의존성으로 추가하지 않았다. 이 절의 통과 근거는 후속 실제 실행 보고서에서 구분한다.

Jian `338c0ba7356bef76b0cce670d49742ed456df63c`(MIT)의 `crates/jian-scene/src/layout_scene.rs`는 Mesh를 고정 격자의 row-major 색으로 모델링하고, `crates/jian-skia/src/backend.rs`는 실제 mesh gradient draw 분기를 가진다. WorkAnything은 고정 격자의 색뿐 아니라 점 위치도 안정된 ID별로 편집한다. 외부 enum의 존재를 내보내기 지원 증거로 삼지 않았으며 원본 코드를 제품에 옮기지 않았다. 공식 기능 설명은 [보존된 그리기 요약](../reference/pen-dev/pages/features/drawing-and-editing.md)의 Linear·Radial·Angular·Mesh·효과 목록과 대조했다.


## 실제 제품 검증 — 2026-10-21

[효과 통합 실행 근거](../design/evidence/2026-10-21-effects.json)의 격리 생산 빌드 두 경로가 통과했고, 실행 중 추적 소스 변경은 없었다. [원본 제품 캡처](../screenshots/product-effects-2026-10-21/README.md)는 실제 두 계정과 macOS 패키지에서 얻었다. Linear/Radial 크기·회전·stop alpha, Angular와 Mesh의 점 위치/색 동시 변경·개인 undo, GLSL time/pointer·typed 변수, 실제 인증 이미지·첨부 Inter 폰트·상속 theme, 적용 프레임과 저장 fingerprint 일치, 정적 HTML/PDF/Bundle을 검사했다.

5종 paint의 5지점 RGBA를 웹과 macOS에서 비교했고, inside/center/outside stroke와 다중 fill·opacity·multiply·shadow·blur의 실제 스크린샷 평균 채널 오차는 각각 1.95/2.20/3.34(허용 8/255)였다. 제한 원문 거부와 native compile 오류 후 복구, 9개 고급 채우기 한도 초과의 원문 보존도 통과했다. 이 수치는 모든 shape·GPU·OS 또는 Pen/Skia와의 일치를 뜻하지 않는다.

작업당 Worker 반환 wall time 평균은 약 4.09ms, 최대 152.4ms였고, 별도 DOM 캡처 최대 50.4ms·PNG 인코딩 최대 1.6ms였다. owner 한 페이지의 compile/draw/transfer 비용이며 FPS·GPU 메모리·OS CPU 측정이 아니다. 전체 131초 중 마지막 약 93.5초는 native 결과 저장 후 SDK 종료와 metrics 조회 구간에 포함된다. 물리 OS IME·Windows/Linux native, backdrop/SDF·임의 SkSL·Bezier mesh handles는 검증하거나 지원한다고 주장하지 않는다.

### 기본 각도·정수 값의 GPU 회귀

후속 시험에서 [기본 Angular의 실제 컴파일 실패](../design/evidence/2026-10-21-angular-glsl-red.json)를 발견했다. 생성 GLSL이 기본 각도 0이나 정수 회전을 `float - int`로 연결했고, 음수 회전은 `--` 토큰으로 붙을 수 있었다. 문서의 기본값이나 각도를 바꾸지 않고 `angularShader.ts`의 실제 Worker 생성 경로에서 유한한 숫자를 float literal로 만들고 빼는 피연산자를 괄호로 감쌌다. 기존 분수 각도·기하와 색상점 보간은 유지한다.

[수정 뒤 실제 GPU와 정상 종료 근거](../design/evidence/2026-10-21-desktop-gpu-quit.json)는 고정 macOS 패키지에서 기본값·명시적 0도·360도·−360도, 정수 중심·반경의 네 모델을 세 번 렌더했다. 각 PNG의 서로 다른 불투명 RGBA와 GPU 오류 0건을 확인했다. 같은 생성 함수를 쓰는 단위 회귀는 기존 6실패를 먼저 재현했고 수정 뒤 웹 104개 전체가 통과했다. 이 결과는 해당 패키지와 지원 입력의 회귀이며 모든 GPU나 이후 native host 통합을 검증한 결과가 아니다.
