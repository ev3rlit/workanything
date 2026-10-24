# Effects — 그림자, 레이어 흐림, 배경 흐림

대상은 Pen 1.2.18이다. schema와 renderer를 읽은 **정적 구현 분석**이다. 화면 합성·성능·export 비교는 실행하지 않았다. shader 자체의 컴파일 경로는 [Shaders](shaders.md), 공통 증거 경계는 [공통 분석 기준](README.md)을 따른다.

## 확인된 기능

effect는 하나 또는 목록으로 기록한다. outer/inner shadow, node 전체의 blur, backdrop blur, shader effect가 구분된다. “효과를 쌓는다”는 표현은 모델에 부합하지만 모든 효과가 목록 순서대로 독립 filter를 거치는 단순 파이프라인은 아니다. blur는 종류별 합성 반경을 계산하는 코드가 있다.

## 근거 위치

| 원본 ASAR member | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 177–213행, `Effect`/`Effects` | 공개 effect 형식 |
| `out/editor/assets/index.js` | UTF-8 byte 2286657, `l2` | 내부 effects→공개 JSON 변환 |
| `out/editor/assets/index.js` | byte 3751624, `f6` | 공개 type→내부 enum 변환 |
| `out/editor/assets/index.js` | byte 1615900 부근, node `render` | blur 제곱합, backdrop와 layer 순서 |
| `out/editor/assets/index.js` | byte 1616501, `renderShadowsAndContent` | drop shadow→content 연결 |
| `out/editor/assets/index.js` | byte 3651970, `Yhn` | offscreen layer blur 범위와 합성 |
| `out/editor/assets/index.js` | byte 3656483, `Khn`; byte 3657297, `Zhn` | non-GPU shadow fallback |
| `out/editor/assets/index.js` | byte 3658108, `Jhn` | analytic/rasterized/GPU shadow 분기 |
| `out/editor/assets/index.js` | byte 1681523 부근, `blurWithFallback` | ImageFilter blur fallback |

`부근`은 인접한 긴 메서드의 조사 window이며 exact symbol anchor와 함께 제시했다. 재검색은 공통 문서의 task를 사용한다.

## 문서 모델

| 공개 값 | 내부 의미 |
| --- | --- |
| `type: blur`, `radius` | LayerBlur |
| `type: background_blur`, `radius` | BackgroundBlur |
| `type: shadow`, `shadowType: outer` | DropShadow |
| `type: shadow`, `shadowType: inner` | InnerShadow |
| shadow `offset.x/y`, `blur`, `color`, `blendMode` | offsetX/Y, radius, color, blendMode |
| `type: shader`, `url`, `uniforms` | Shader effect |
| `enabled` | 효과별 활성 제어; 변수 허용 |

`effect`는 단일 object 또는 배열이다. 저장 converter `l2`는 하나면 object, 여럿이면 배열을 만들고 기본 enabled·0 offset·0 blur·normal blend 등을 조건에 따라 생략한다. 읽기 converter는 shadowType이 없을 때 outer를 선택한다. 공개 shadow의 `blur`와 내부 `radius`라는 이름을 구분해야 한다.

## 렌더링 경로

node render는 enabled 효과만 훑으며 background blur와 layer blur를 별도로 누적한다. 변환된 각 반경의 제곱을 더하고 마지막에 제곱근을 취한다. 같은 종류의 blur를 여러 개 넣어도 각 항목마다 전체 node를 별도 rasterize하는 코드로 읽히지 않는다.

조사한 흐름은 다음과 같다.

1. node transform·clip·opacity layer 등 렌더 문맥을 준비한다.
2. 필요한 background blur를 node 뒤의 content에 적용한다.
3. 사용 가능한 shader effect가 있으면 그 경로를 사용한다.
4. 일반 경로는 layer blur scope를 열고 shadows/content를 그린다.
5. drop shadow를 먼저 그리고 node content를 그린다.
6. scope를 닫으며 offscreen 결과를 blur하여 destination에 합성한다.

inner shadow는 content 렌더링과 연결된 별도 shadow renderer를 사용한다. shader가 앞선 효과와 자식까지 texture로 잡는 경우에는 해당 binding까지의 재귀 렌더 경계가 추가된다. effect 배열만 보고 최종 합성 순서를 추측하면 놓치는 부분이다.

## Layer blur의 범위와 자원

`Yhn.beginBlur`는 node visual local bounds와 보이는 bounds를 교차하고, source 범위를 반경의 세 배만큼 확장한 뒤 blur plan과 render target을 만든다. 보이지 않거나 유효 면적이 없으면 offscreen blur가 생략될 수 있다.

렌더링 중 inherited opacity를 별도로 보관하고 source에서는 1로 설정한 뒤, 최종 blur 합성 때 원래 opacity를 적용한다. 자식마다 opacity가 중복 적용되는 것을 피하는 구조다.

scope는 재사용 배열과 depth로 중첩을 관리한다. target surface·snapshot·paint는 사용 후 delete하는 경로가 있다. GPU 경로 외에는 `ImageFilter.MakeBlur`를 사용한 fallback이 보인다. 이 사실로 GPU 메모리 누수 없음이나 모든 장치의 fallback 성공을 확인했다고 말할 수는 없다.

## Shadow의 여러 구현 경로

`Jhn.drawDropShadows`와 `drawInnerShadows`는 우선 해당 종류의 enabled effect 존재를 확인한다. prefetch 렌더에는 그림자를 생략하는 분기가 있다.

- GPU effect를 사용하지 않으면 `Khn`/`Zhn` fallback으로 간다.
- analytic shadow가 사용 가능하고 node silhouette가 analytic shape로 표현되면 해당 빠른 경로를 쓴다.
- 다른 shape는 silhouette raster와 blur를 이용한다.
- 색 alpha가 0 이하이면 건너뛴다.
- inner shadow의 blur와 offset이 모두 실효적으로 0이면 생략하는 분기가 있다.

fallback outer shadow는 `MakeDropShadowOnly`와 silhouette를 사용하고 불투명하지 않은 형태에는 DstOut 조합을 적용한다. inner shadow는 interior silhouette와 DstOut layer를 조합한다. 각 effect의 blendMode도 paint에 반영한다.

모든 shadow를 단일 사각형 CSS box-shadow로 처리하는 구조가 아니다. 실제 stroke·children·clip이 포함되는 silhouette 설명이 별도로 있으며 node 종류에 따라 빠른 경로와 raster 경로가 달라질 수 있다.

## 추론과 미확인

analytic/raster/fallback 분기는 비용과 장치 호환성을 고려한 설계로 해석할 수 있다. 하지만 실제 fallback 발생 빈도, 고배율 blur 품질, 색 공간, 그림자와 blendMode의 export 일치성은 측정하지 않았다. 내부 반경 변환 helper를 근거 없이 CSS blur와 동일한 수치라고 설명하지 않는다.

## 필요한 런타임 검증 — 미실행

1. 겹친 shadow·inner shadow·두 blur·shader의 목록 순서를 바꾸며 최종 합성을 비교한다.
2. 반투명 fill/stroke, clip된 child, 바깥으로 나온 child에서 silhouette와 visual bounds를 확인한다.
3. 0·음수·매우 큰 반경, 투명 색, non-normal blend와 변수 값 변경을 검사한다.
4. GPU 사용/미사용 환경과 PNG/PDF export에서 같은 문서의 결과·메모리·시간을 비교한다.
5. 두 사용자가 effect 추가·삭제·재정렬·parameter 변경을 동시에 수행하고 사용자별 undo와 재접속 수렴을 확인한다.

## WorkAnything에 대한 제안

공유 effect 목록과 장치별 raster/GPU cache를 분리하고 effect별 안정된 ID 및 재정렬 계약을 정의할 필요가 있다. blur의 결합 규칙과 shadow 범위가 desktop·headless export·agent screenshot에서 같아야 한다. 실시간 권한 검사, 서버 재시작 복구, 자산을 포함한 셀프호스팅 저장·백업은 이 렌더링 참고와 별도로 충족해야 한다.

## WorkAnything 표현 경계 — 2026-10-21

WorkAnything의 기본 사각형·텍스트 레이어는 표준 CSS opacity·mix-blend-mode·box-shadow·filter를 사용한다. inside stroke는 inset shadow, center/outside는 outline 위치로 표현한다. Bezier path는 같은 공유 모델에서 SVG clip/mask·stroke와 silhouette 기반 morphology/blur filter를 만든다. CSS 사각형 그림자와 SVG 경로 silhouette가 모든 형태에서 같은 연산이라고 설명하지 않는다.

Shader 콘텐츠 효과는 실제 현재 레이어·자식의 합성을 텍스처로 전달하고, 안정된 ID와 order를 가진 최대 4개 원본 참조를 순서대로 적용한다. 효과 PNG를 저장하면 캡처 시점의 전체 width×height 내부 합성을 출력하므로 이후 export에서 stroke·opacity·shadow·자식을 다시 덧씌우지 않는다. 경계 밖 그림자와 visual bounds 확장, 배경 레이어 SDF 계산은 이 캡처 계약에 포함되지 않는다. 기본 효과와 고급 shader의 native/웹 결과 및 비용은 별도 실제 실행 증거가 있어야 검증 완료로 다룬다.


## 실제 제품 검증 — 2026-10-21

[효과 통합 실행 근거](../design/evidence/2026-10-21-effects.json)의 격리 생산 빌드 두 경로가 통과했고, 실행 중 추적 소스 변경은 없었다. [원본 제품 캡처](../screenshots/product-effects-2026-10-21/README.md)는 실제 두 계정과 macOS 패키지에서 얻었다. Linear/Radial 크기·회전·stop alpha, Angular와 Mesh의 점 위치/색 동시 변경·개인 undo, GLSL time/pointer·typed 변수, 실제 인증 이미지·첨부 Inter 폰트·상속 theme, 적용 프레임과 저장 fingerprint 일치, 정적 HTML/PDF/Bundle을 검사했다.

5종 paint의 5지점 RGBA를 웹과 macOS에서 비교했고, inside/center/outside stroke와 다중 fill·opacity·multiply·shadow·blur의 실제 스크린샷 평균 채널 오차는 각각 1.95/2.20/3.34(허용 8/255)였다. 제한 원문 거부와 native compile 오류 후 복구, 9개 고급 채우기 한도 초과의 원문 보존도 통과했다. 이 수치는 모든 shape·GPU·OS 또는 Pen/Skia와의 일치를 뜻하지 않는다.

작업당 Worker 반환 wall time 평균은 약 4.09ms, 최대 152.4ms였고, 별도 DOM 캡처 최대 50.4ms·PNG 인코딩 최대 1.6ms였다. owner 한 페이지의 compile/draw/transfer 비용이며 FPS·GPU 메모리·OS CPU 측정이 아니다. 전체 131초 중 마지막 약 93.5초는 native 결과 저장 후 SDK 종료와 metrics 조회 구간에 포함된다. 물리 OS IME·Windows/Linux native, backdrop/SDF·임의 SkSL·Bezier mesh handles는 검증하거나 지원한다고 주장하지 않는다.


후속 `48eef011`의 필터된 native/웹 통합 1경로도 소스 변경 없이 통과했다. 최소화 후 복원한 effect canvas의 새 GPU frame 시간이 증가했고 실제 `app.quit`→소유 프로세스 종료는 96.38ms였다. UI/static export까지 20.13초, native 시작→paint 준비 1.71초, style 비교 0.87초, 최소화/복원 4.07초(명시 3.5초 대기 포함)를 별도 timer로 기록했다. 이전 131초와 장시간 SDK context-close는 원본에 보존했으며 FPS나 GPU 비용으로 합산하지 않는다. [공개 후속 근거](../design/evidence/2026-10-21-effects.json)를 따른다.
