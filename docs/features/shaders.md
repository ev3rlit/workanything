# Shaders — 실시간 텍스처와 시각 효과

대상은 Pen 1.2.18이다. 추출된 JavaScript와 번들 안내 문서에 대한 **정적 구현 분석**이다. shader 컴파일이나 앱·WASM 실행은 수행하지 않았다. [공통 분석 기준](README.md)을 함께 읽는다.

## 핵심 구조

사용자 계약은 WebGL 1.0 fragment shader 파일이지만, 조사한 캔버스 실행 경로는 **GLSL 소스를 SkSL로 변환하고 Skia RuntimeEffect로 컴파일**한다. 별도 HTML canvas의 WebGL 프로그램에 사용자 GLSL을 그대로 넣는 구조라고 설명하면 부정확하다.

shader는 fill·stroke·effect에 바인딩할 수 있다. fill은 이미지를 생성하거나 아래 fill을 샘플링하고, effect는 node의 렌더링 결과를 후처리한다.

## 근거 위치

| 원본 위치 | 위치·anchor | 확인 내용 |
| --- | --- | --- |
| `node_modules/@ha/schema/src/generated-types-public.ts` | 67–70, 127–136, 199–207행 | uniform 값, shader fill/effect 계약 |
| `out/editor/assets/index.js` | UTF-8 byte 2514159, `non` | SkSL→`RuntimeEffect.Make` wrapper |
| `out/editor/assets/index.js` | byte 2524474 부근, `bon`; byte 2686819, worker `J1` | source→sksl와 annotation 파싱 결과 |
| `out/editor/assets/index.js` | byte 2519840, `pon` | reflection offset과 uniform metadata 검증 |
| `out/editor/assets/index.js` | byte 2687322, `xon`; byte 2693506, `kon` | URI별 asset·상태·캐시·reload |
| `out/editor/assets/index.js` | byte 2698083, `LU` | fill/stroke/effect binding 수집 |
| `out/editor/assets/index.js` | byte 3698337, `makeNodeShader`; byte 3700573, `renderShaderEffect` | 자동 uniform, texture, effect 적용 |
| unpacked `out/skills/pen-dev/scripts-and-shaders.md` | 43–64, 98–107행 | shader authoring 및 효과 체인 설명 |

표의 JavaScript byte는 원본 UTF-8 기준이다. unpacked 문서는 `Pen.app/Contents/Resources/app.asar.unpacked/` 아래 원본이다.

## 문서와 annotation 모델

문서에는 shader 파일 URL, enabled, fill일 때 opacity/blendMode, `uniforms` 값만 저장한다. shader source는 `.pen` 기준 상대 파일로 참조할 수 있다. numeric/color 변수 바인딩도 public schema에 설명돼 있다.

| 입력 | 처리 |
| --- | --- |
| float/int/bool | scalar 값; int는 쓰기 시 truncate |
| vec/ivec | 숫자 배열; 실제 dimension에 맞춰 buffer 기록 |
| `@color` | vec3/vec4를 color picker용 metadata로 처리 |
| `@default`, `@min`, `@max`, `@range`, `@label` | 기본값·범위·표시 이름 |
| `@resolution` | node local width/height 자동 주입 |
| `@time` | animation time 자동 주입 |
| `@mouse` | shader 좌표계 mouse 자동 주입 |
| `sampler2D` | 이미지 또는 특수 object/background 입력 |
| `@sdf` | shape/content의 distance field texture |
| `@mipmap` | 해당 texture의 mipmap 선택 |

`pon`은 reflection에서 uniform offset을 찾고 annotation과 타입의 조합을 검증한다. 예를 들어 resolution은 vec2/ivec2, time은 float여야 한다. 따라서 annotation은 단순 설명용 주석만이 아니다.

## 파일에서 렌더링까지

1. node의 fills/strokeFills/effects 변경이 shader manager `load`로 이어진다.
2. `LU`가 `{property,index}` binding을 모으고 `kon`이 URL별 `xon` asset을 공유한다.
3. asset은 resource loader로 source를 읽고 `shader-parse` worker에 parse를 요청한다.
4. parser 결과의 `sksl`을 `non`이 `RuntimeEffect.Make`로 컴파일한다.
5. reflection metadata와 annotation을 결합하여 uniform layout을 만든다.
6. `makeNodeShader`가 buffer·texture child를 채우고 `getShader`에 넘긴다.
7. fill은 shape path에 그리며 effect는 visual bounds에 shader 출력을 그린다.

parser에는 main의 반환값과 fragment coordinate를 SkSL용 형태로 바꾸는 코드가 보인다. 이 조사에서 변환기의 모든 GLSL 문법 지원 범위를 검증하지 않았다.

## 텍스처와 자동 입력

`pencil:object`는 현재 binding보다 아래의 node rendering을 가져오고 `TileMode.Decal`을 사용한다. `pencil:background`는 node 뒤의 content를 가져오며 `TileMode.Mirror`를 사용한다. 일반 이미지 sampler는 asset manager에서 로드하고 Repeat 모드를 사용한다. 세 입력의 경계 샘플링 규칙은 같지 않다.

화면·backdrop 렌더 유형에서는 time/mouse를 node animation 상태에서 읽는다. 다른 렌더 유형에서는 time을 0, mouse를 중앙으로 주입하는 분기가 있다. 따라서 “실시간으로 움직이는 shader”와 특정 export 시점의 출력이 자동으로 같다고 가정할 수 없다.

SDF effect는 렌더된 content의 alpha shape를 사용할 수 있다. 번들 문서는 50% alpha 경계를 설명한다. JavaScript에서 SDF 이미지 생성 호출은 확인했지만 native 계산의 정확도와 비용은 조사하지 않았다.

effect는 목록 뒤에서 사용할 수 있는 shader를 찾고 해당 binding 이전 content를 샘플링하는 경로로 연결된다. 번들 문서도 shader effect를 list order로 체인한다고 설명한다. 순서가 바뀌면 texture 입력 자체가 달라질 수 있다.

resolution 설명에는 자료 차이가 있다. public effect schema 196행은 visual bounds의 크기라고 쓰지만, 번들 안내 102행은 node 크기와 visual bounds에서 좌표가 밖으로 나가는 동작을 설명한다. 조사한 `makeNodeShader`는 `localBounds`의 width/height를 resolution에 쓰고 visual bounds를 별도로 계산하므로 후자의 설명과 맞는다. 이 차이는 schema 주석을 실행 규칙으로 그대로 읽으면 안 되는 사례다.

## 갱신·캐시·실패 처리

- asset은 파일 watcher로 source 변경 시 reload한다.
- loaded 상태에서 `@time` 또는 `@mouse` uniform이 있으면 animated로 분류한다.
- node/binding별 cache는 area, uniform bytes, texture ID, raster 크기를 비교한다.
- 화면용 cached image 크기는 축별 4096으로 제한하는 코드가 있다.
- 크기 변화에는 250ms 지연 갱신 경로가 있으며 선호 크기가 달라지면 content를 invalidate한다.
- URI 오류, 파일 없음, 접근 거절, 디렉터리, timeout, parse/compile 오류를 error 상태로 바꾼다.
- fill loading은 checkerboard, 실패는 붉은 hatch 또는 fallback 색과 외곽선으로 표시한다.
- 참조 node가 없어진 asset은 정리 예약 후 effect·image·watcher를 해제한다.

이는 실제 실패를 유발한 실행 결과가 아니다. 4096 제한과 지연 cache가 모든 export 경로에도 동일하게 적용된다고 일반화하지 않는다.

## 추론과 미확인

로컬 파일과 Skia를 이용하는 구현은 외부 shader SaaS가 반드시 필요하다는 증거를 주지 않는다. 반대로 임의 shader의 GPU 자원 제한, timeout·격리 강도, 공유 파일 배포·동기화 계약까지 입증하지도 않는다. native RuntimeEffect와 SDF 내부는 이 범위에서 미분석이다.

## 필요한 런타임 검증 — 미실행

1. 최소 shader, 잘못된 문법·annotation·파일 경로로 loading/error/reload와 복구를 확인한다.
2. time/mouse/resolution과 image/object/background/SDF를 각각 입력해 좌표·alpha·경계를 검사한다.
3. 여러 shader effect의 순서 변경과 blur/shadow/child가 포함된 visual bounds를 비교한다.
4. zoom·resize·4096 초과 크기·export 후 캐시 선명도와 GPU 메모리를 측정한다.
5. 두 사용자에게 동일 shader 자산이 배포되는지, 오프라인 수정·재접속·권한 회수 후 수렴하는지 확인한다.

## WorkAnything에 대한 제안

공유 source/uniform 계약과 장치별 animation clock·mouse·GPU cache를 분리해야 한다. shader URL을 특정 장치의 임의 절대 경로로 공유하지 않고 셀프호스팅 자산 ID와 버전으로 해석할 필요가 있다. desktop·CLI·agent가 같은 validation·권한을 사용하고 export의 time/mouse 정책도 명시해야 한다. 이들은 별도 구현 제안이다.

## 현재 React 구현 — 2026-10-24

사용자 결정에 따라 Shader 사용량을 앱의 고정 숫자로 차단하지 않는다. 동시 오브젝트 8개, 전체 초당 GPU 작업 8회, 대기열 32개, 1024² 렌더 크기, 3초 Worker deadline, 채우기 8개·정적 출력 64개, 콘텐츠 효과 체인 4개 제한을 제거했다. 콘텐츠 캡처의 512 DOM 요소·첨부 폰트 개수/크기 제한과 8초 deadline도 제거했다. 원본 길이·문장 수·uniform 개수와 반복문·배열·전처리·보조 함수의 별도 거부 정책을 제거하고 실제 GLSL 컴파일 결과를 사용한다. `mainImage` 진입점, 자동 선언 uniform과 충돌하지 않는 입력 이름, 유한한 크기·숫자, 문서 첨부의 인증·권한 계약은 유지한다.

Shader 원본 오브젝트는 Worker의 `ImageBitmap`을 canvas에 직접 그린다. 이 경로의 매 프레임 PNG 인코딩·CSS 배경 이미지 교체·React 상태 갱신을 제거했다. Shader 원본과 콘텐츠 효과는 `requestAnimationFrame`으로 갱신하며 공유 Worker는 임의 간격 없이 대기 작업을 순서대로 실행한다. 고정 FPS를 보장하거나 장치 처리량을 초과해 프레임을 예약하지 않는다. 화면 밖/비활성 페이지의 갱신은 생략하고, 원본과 연결은 보존한다. 일반 디자인 채우기의 CSS/SVG·정적 출력은 기존 PNG 변환 경로를 사용한다.

렌더 크기는 작성한 크기를 유지하며 지원하지 않는 크기는 WebGL 컨텍스트가 보고한 실제 texture/viewport 능력과 렌더 오류를 표시한다. 원본별 컴파일 성공/실패를 캐시하고 16개 초과 시 매 프레임 재컴파일하던 고정 eviction도 제거했다. 캐시는 Worker 종료·명시 재시작 시 함께 해제된다. GPU 오류와 사용자의 명시적인 재시작, 비트맵·Worker·관찰자·프레임 요청의 해제를 유지한다. JavaScript 실행·파일 접근·임의 네트워크 접근을 Shader에 추가하지 않는다.

비교한 OpenPencil/Jian 원본은 `reference/openpencil/vendor/jian/crates/jian-skia/src/shader_cache.rs`, 부모 commit `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`, Jian commit `338c0ba7356bef76b0cce670d49742ed456df63c`다. 원본 소스별 성공/실패 컴파일 결과를 재사용하는 경계를 참고했으며 소스를 복사하거나 해당 renderer를 실행하지 않았다. 기존 WebGL2·Worker·Canvas API와 설치된 html-to-image를 재사용한다.

이 절은 소스 변경 설명이다. 사용자가 화면 검증을 직접 수행하기로 했으므로 새 실측 FPS·다수 효과 동작·다인 협업·내보내기 통과 근거로 사용하지 않는다. 보존한 Rust 데스크톱/wa-material의 별도 renderer는 이번 React 변경 대상이 아니며 아래 과거 제한을 유지한다.

## 과거 WorkAnything 구현 계약 — 2026-10-21

WorkAnything의 `kind: shader`는 별도 공유 Y.Text 원문과 `data.shader.namespace: workanything.shader.v1`의 안정된 ID별 uniform metadata를 가진다. `Paint.shaderId`와 `Design.shaderEffects`가 이 원본을 참조한다. 입력은 number·boolean·color이며 기존 문서 변수·별칭·테마 해석을 재사용한다. 시간·포인터와 파생 GPU 이미지는 장치별 값이며 공유 원문을 매 프레임 갱신하지 않는다. Script 생성기의 JavaScript/QuickJS 계약과 섞지 않는다.

SkSL 변환기·범용 3D 라이브러리를 추가하는 대신 브라우저 표준 WebGL2 GLSL ES 3.0 컴파일러와 OffscreenCanvas Worker를 사용한다. [`transferToImageBitmap`](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/transferToImageBitmap), [Khronos context-loss 계약](https://wikis.khronos.org/webgl/HandlingContextLost), [WebGL 자원 관리 지침](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices)을 확인했다. 기존 `html-to-image` 1.11.13(MIT)는 실제 콘텐츠 텍스처 캡처에 재사용한다. 변환 라이브러리 선언만으로 SkSL·GLSL1·Pen annotation 지원을 주장하지 않는다.

허용 원문은 `void mainImage(out vec4 color, in vec2 coord)` 함수 하나이고, 반복문·배열·전처리·외부 buffer/resource 선언·추가 함수는 거부한다. JavaScript로 실행하거나 네트워크·파일 접근을 제공하지 않는다. `u_resolution`, `u_time`, `u_pointer`, `u_content`와 명시 uniform만 주입한다. 콘텐츠 효과는 실제 아래쪽 텍스트·채우기·자식을 캡처한 텍스처를 순서대로 처리한다. 원문 파서 전체를 직접 구현하지 않고 유한 정책 검사 후 표준 GLSL 컴파일 오류를 표시한다.

공유 Worker 컨텍스트 하나, 최대 16 cached programs·32 pending jobs·8 visible effect objects, 총 8 GPU jobs/초, 최대 1024² pixels와 3초 작업 deadline을 적용한다. timeout은 Worker를 중지하며 자동 무한 재시작하지 않는다. 콘텐츠 캡처는 1024×1024·512 DOM 요소 이내다. GPU·컴파일 실패 시 원문과 명시 저장 캡처를 보존하고 원본 또는 과거 캡처임을 표시한다. 이는 OS GPU 드라이버 전체를 별도 프로세스보다 강하게 격리한다는 보장은 아니다.

정적 shader fill은 기본 time=0·중심 pointer의 유한 PNG로 내보낸다. Shader effect는 사용자가 저장한 `data.effectSnapshot` 첨부만 출력한다. 이 PNG는 회전 전 오브젝트 width×height 안의 전체 합성이며 경계 밖 그림자까지 확대한 visual bounds가 아니다. SHA-256은 정렬된 원문·입력·대상 콘텐츠의 동일성 비교용이고 신뢰 attestation이 아니다. 원문·변수·하위 콘텐츠가 바뀌면 과거 프레임으로 표시한다. 배경 텍스처·SDF·임의 shader 파일 URI와 Pen annotation은 현재 계약에 포함되지 않는다.

OpenPencil이 고정한 Jian submodule `338c0ba7356bef76b0cce670d49742ed456df63c`(MIT)의 실제 `crates/jian-scene/src/layout_scene.rs`와 `crates/jian-skia/src/shader_cache.rs`도 비교했다. SceneShader는 raw SkSL·float-vector uniforms·fallback을 분리하고, native Skia host만 컴파일하며 다른 painter의 fallback 차이를 명시한다. ShaderCache는 원문 hash로 성공·실패를 캐시해 매 프레임 재컴파일을 피한다. WorkAnything은 이 경계를 참고했지만 소스를 복사하지 않았고, 웹과 desktop에서 같은 제한된 WebGL2 모델을 사용한다. 프로그램 LRU와 명시 실패 후 자동 반복 중지 정책은 제품 코드의 독립 구현이다. 해당 외부 renderer를 실행했다는 뜻은 아니다.


## 실제 제품 검증 — 2026-10-21

[효과 통합 실행 근거](../design/evidence/2026-10-21-effects.json)의 격리 생산 빌드 두 경로가 통과했고, 실행 중 추적 소스 변경은 없었다. [원본 제품 캡처](../screenshots/product-effects-2026-10-21/README.md)는 실제 두 계정과 macOS 패키지에서 얻었다. Linear/Radial 크기·회전·stop alpha, Angular와 Mesh의 점 위치/색 동시 변경·개인 undo, GLSL time/pointer·typed 변수, 실제 인증 이미지·첨부 Inter 폰트·상속 theme, 적용 프레임과 저장 fingerprint 일치, 정적 HTML/PDF/Bundle을 검사했다.

5종 paint의 5지점 RGBA를 웹과 macOS에서 비교했고, inside/center/outside stroke와 다중 fill·opacity·multiply·shadow·blur의 실제 스크린샷 평균 채널 오차는 각각 1.95/2.20/3.34(허용 8/255)였다. 제한 원문 거부와 native compile 오류 후 복구, 9개 고급 채우기 한도 초과의 원문 보존도 통과했다. 이 수치는 모든 shape·GPU·OS 또는 Pen/Skia와의 일치를 뜻하지 않는다.

작업당 Worker 반환 wall time 평균은 약 4.09ms, 최대 152.4ms였고, 별도 DOM 캡처 최대 50.4ms·PNG 인코딩 최대 1.6ms였다. owner 한 페이지의 compile/draw/transfer 비용이며 FPS·GPU 메모리·OS CPU 측정이 아니다. 전체 131초 중 마지막 약 93.5초는 native 결과 저장 후 SDK 종료와 metrics 조회 구간에 포함된다. 물리 OS IME·Windows/Linux native, backdrop/SDF·임의 SkSL·Bezier mesh handles는 검증하거나 지원한다고 주장하지 않는다.


후속 `48eef011`의 필터된 native/웹 통합 1경로도 소스 변경 없이 통과했다. 최소화 후 복원한 effect canvas의 새 GPU frame 시간이 증가했고 실제 `app.quit`→소유 프로세스 종료는 96.38ms였다. UI/static export까지 20.13초, native 시작→paint 준비 1.71초, style 비교 0.87초, 최소화/복원 4.07초(명시 3.5초 대기 포함)를 별도 timer로 기록했다. 이전 131초와 장시간 SDK context-close는 원본에 보존했으며 FPS나 GPU 비용으로 합산하지 않는다. [공개 후속 근거](../design/evidence/2026-10-21-effects.json)를 따른다.
