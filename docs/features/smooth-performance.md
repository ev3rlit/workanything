# Smooth performance — 요청형 프레임과 캔버스 재사용

분석 대상: Pen.app 1.2.18의 제공된 번들. 분석일: 2026-10-20.
분석 수준: 렌더러·WebGL bridge의 정적 코드 확인. 앱 실행, FPS·CPU·메모리 측정은 하지 않았다.
[공통 분석 기준](README.md)을 따른다.

## 확인할 수 있는 결론

장면 관리자는 변경이 있을 때 프레임을 요청하고, 렌더러는 여백을 둔 content surface를 캐시하여 화면에 합성한다.
viewport 밖 노드·너무 작은 노드를 건너뛰고, 작은 글자는 단순한 대체 path로 그리는 경로도 있다.
이 구조는 pan·zoom·대규모 문서의 비용을 줄이려는 구현 증거다. [P1–P6]

**120 FPS와 수천 layer에서의 부드러운 편집은 측정되지 않았다.**
`requestAnimationFrame` 사용은 120 FPS 보장이 아니며 디스플레이 주사율, GPU, 문서 내용, 배경화, live browser와 shader 구성에 영향을 받는다.
레이어 개수만으로 프레임 비용을 예측할 수도 없다.

## 입력에서 프레임 요청까지

`Mdn` 장면 관리자가 camera, scenegraph, renderer, input, asset·shader 관리자 등을 가진다.
camera 변경·config 변경·선택 변경·시각 property 변경은 필요한 캐시를 무효화하거나 프레임을 요청한다. [P1, P2]

`requestFrame()`은 이미 루프가 돌고 있으면 새 RAF를 중복 등록하지 않고 `framesRequested=1`로 합친다.
루프가 멈춰 있으면 current time을 갱신하고 `L4e(this.tick)`을 예약한다.
브라우저 환경의 `L4e`는 `window.requestAnimationFrame.bind(window)`다.
비브라우저 분기는 `setTimeout(..., 1000/60)`이지만 `requestFrame()` 자체는 해당 환경에서 빠져나가므로, 이를 데스크톱의 고정 60 FPS 제한으로 설명하면 틀리다. [P1]

`tick()`은 요청 수를 줄이고 `performance.now()`로 delta time을 구한다.
delta는 최대 0.1초로 clamp한다.
`beforeUpdate → afterUpdate → flushDebouncedEvents`를 실행한 뒤 추가 요청이 있으면 다음 프레임을 잡는다.
아무도 재요청하지 않으면 `activeRenderLoop=false`가 된다. [P1]

카메라가 애니메이션 중이면 `beforeUpdate()`가 다음 frame을 요청한다.
visual offset 애니메이션, 선택/발표 슬라이드의 animated node, generating effect, flash 등도 별도 경로에서 갱신과 재렌더 요청을 만든다.
전체 문서의 모든 shader가 항상 같은 주기로 갱신된다고 단정하지 않았다. [P2, P3]

frame update에서 예외가 발생하면 `renderLoopStopped=true`로 바꾸고 `renderLoopFailed` 이벤트를 보낸다.
이는 무한 오류 루프를 막는 경로이며, 오류 뒤 사용자에게 어떻게 복구 UI가 보이는지는 실행하지 않았다. [P1]

## content와 overlay 분리

`cpn` renderer에는 화면 surface와 별도의 content surface가 있다.
content surface의 각 변은 화면보다 양쪽 `512` device 단위만큼 크다.
실제 world 여백은 `512 / (zoom × dpi)`로 계산한다. [P3]

content를 그린 시점의 zoom·world transform·bounds를 저장한다.
pan 후 새 viewport가 저장한 bounds 안에 있으면 기존 이미지를 다시 쓸 수 있다.
저장 bounds 밖으로 나가거나 현재 zoom이 렌더 당시 zoom의 3배를 넘으면 content를 다시 그리도록 표시한다. [P3]

`displayContentCanvas()`는 surface의 snapshot을 shader로 합성한다.
같은 zoom이면 nearest sampling을 쓰고, zoom이 달라졌으면 cubic sampling을 사용한다.
카메라 이동 종료 후 `200ms` debounce 경로도 있어, 저장된 zoom과 현재 zoom이 다르면 content를 무효화한다.
따라서 확대 중 캐시를 변환하여 표시하고 이동이 멈춘 뒤 다시 정밀하게 그릴 수 있는 구조로 해석할 수 있다. [P3, P4]

매 render는 content 합성 후 world-space 선택·snap 상태, screen-space resize handle·frame name·측정 등 overlay를 나눠 그린다.
overlay가 바뀌었다는 이유로 문서 content 전체를 매번 생성해야 하는 구조는 아니다.
발표 모드에서는 일반 screen-space UI를 생략한다. [P3]

## culling과 낮은 세부도

`yA()`는 root node들에 `cullBounds`와 현재 scale을 넘겨 렌더링을 시작한다.
노드의 `render()`는 다음 조건에서 그리기를 건너뛴다. [P5]

- 파괴되었거나 `enabled`가 거짓인 노드.
- opacity와 visual opacity를 곱한 값이 0 이하인 노드.
- visual world bounds가 cull bounds와 겹치지 않는 노드.
- Canvas/Backdrop 경로에서 최대 변 길이가 현재 scale 기준 0.5 미만인 노드. 중단 지점 관련 예외가 있다.

컨테이너의 render content는 자식들을 순서대로 호출한다.
이 부분에서 bounds 조건을 확인했지만, 전용 quadtree/R-tree가 있다고 확인한 것은 아니다.
이번 제한 검색의 `rtree`, `quadtree`, `boundsTree` 문자열은 렌더러 전체에서 찾지 못했다.
minified 이름, WASM 내부, 다른 자료구조까지 부재라고 주장하지 않는다.

text renderer는 Canvas/Backdrop에서 font size × scale이 2 미만이고 SDF shader 조건이 없으면 `getLowDetailPath()`를 사용한다.
glyph 대신 각 줄의 line metrics로 만든 얇은 사각형 형태를 캐시한다.
작은 글자에서의 모양·선택·확대 복원 품질은 런타임 검증 대상이다. [P6]

## 무효화 범위와 asset 수명

`invalidateContent(node, binding)`은 node별 dirty 정보를 map에 합치고 content redraw를 요청한다.
재렌더 준비 때 마지막 render bounds와 현재 visual bounds를 함께 고려하여 backdrop 캐시를 정리한다. [P3]

filtering shader와 background blur가 겹치면 dirty 영향 bounds를 확장하는 반복 계산이 있다.
하지만 실제 `yA()` 호출은 저장 content bounds 전체를 대상으로 한다.
`dirtyNodes`라는 이름만 보고 dirty rectangle만 GPU에서 부분 갱신한다고 결론내릴 수 없다. [P3]

Canvas consumer와 overlay consumer는 asset 사용을 별도로 `beginFrame/endFrame` 처리한다.
font 변경은 각 노드의 `onFontsChanged()` 결과에 따라 content를 무효화한다.
shader·font·script 대기는 별도 resource 대기 경로로 제공된다. [P1, P3]

WebGL context 생성은 Skia `GetWebGLContext → MakeWebGLContext → MakeOnScreenGLSurface` 경로다.
resource cache limit은 `512 MiB`, content surface sample 수는 `min(4, maxSamples)`다.
이 제한은 전체 앱 메모리 상한이 아니다. [P7]

context loss 시 context 자원을 해제하고, 복구 이벤트에서 backdrop·asset 캐시를 정리한 뒤 surface를 다시 만든다.
resize는 CSS 화면 크기와 `floor(screen × dpi)` GPU 크기를 분리한다.
기존 surface가 충분히 크고 DPR이 같으면 재할당을 피한다. [P3, P7]

## pan·zoom 입력의 비용 조절

포인터 move handler는 `getCoalescedEvents()`의 마지막 이벤트만 상태 관리자에 보낸다.
wheel zoom은 마우스 아래 world point를 기준으로 zoom하고, 일반 wheel pan은 delta 길이를 제한한 뒤 zoom으로 나눈 world 이동량을 적용한다. [P8]
이 경로가 입력량을 조절하는 증거는 있지만, 펜 장치의 모든 샘플 보존이나 압력 기반 stroke 품질을 입증하지는 않는다.

live browser는 일반 vector layer와 비용 특성이 다르다.
기존 분석에는 선택된 browser의 wake, 나머지 freeze, idle 정리 경로가 기록되어 있다.
이를 포함한 실제 부하는 [기존 분석의 live browser 제한](../analysis/pen-app.md#선택-포커스-성능)과 함께 평가해야 한다.

## 실행하지 않은 검증

- 단순 도형 1천·1만 개와 blur/shader/text가 섞인 문서를 구분하여 frame-time p50/p95/p99 측정.
- 60/120Hz 디스플레이에서 pan·zoom·다중 선택 drag의 실제 제출·표시 FPS 측정.
- idle·배경화 상태에서 RAF·CPU 사용이 줄어드는지 확인.
- zoom 도중 sampling과 200ms 후 redraw의 선명도·frame spike 확인.
- DPR·창 크기 변화, 최대 zoom, WebGL context loss·restore에서 표면·캐시 복구 확인.
- viewport 밖 거대 shadow/blur, 반투명 중첩, live browser 위 filtering shader의 culling 정확성 확인.

## WorkAnything에 적용할 때

문서 상태, layout 결과, GPU cache, 선택·hover 같은 장치별 상태를 나누는 접근이 유용하다.
공유 명령의 revision에 맞춰 dirty 원인을 기록하고, 원격 변경도 같은 무효화 경로로 들어오게 해야 한다.
네트워크 동기화·오프라인 수렴의 정확성을 위해 렌더링을 억지로 매 프레임 실행할 필요는 없다.
실시간 협업 성능은 두 사용자 동시 입력·재접속·권한 회수 시나리오와 함께 별도로 측정해야 한다.
셀프호스팅 서버·첨부 저장·복구 없이 단일 장치의 120 FPS만 달성한 상태는 제품 완료가 아니다.

## 원본 근거

경로는 ASAR member `out/editor/assets/index.js`, offset은 UTF-8 0 기반 byte다.
SHA-256: `932665e5eb0a9c7b9ef60b36b583ec0defe50ce9bcd50fc2a940d56abe2a2f46`.

| ID | 위치·anchor | 내용 |
| --- | --- | --- |
| P1 | byte 3493543, `L4e`; 3498000–3500160, `tick`, `requestFrame` | RAF·수요형 loop·실패·resource 대기 |
| P2 | byte 3502494, `beforeUpdate`, `invalidateAnimatingNodes` | camera·node animation의 frame 갱신 |
| P3 | byte 3680800–3690200, `class cpn`, `resize`, `redrawContentIfNeeded`, `displayContentCanvas`, `invalidateContent`, `render` | surface 캐시·bounds·dirty·overlay·DPR |
| P4 | byte 3500320, `debouncedMoveEnd` | 200ms 뒤 zoom 정밀 redraw |
| P5 | byte 1592277, `yA`; 1615140, 노드 `render`; 2265504, 컨테이너 `renderContent` | 렌더 호출·bounds/작은 노드 culling |
| P6 | byte 3709569, `getLowDetailPath`; 3709961, text `render` | 작은 text 대체 path |
| P7 | byte 3528869, `class zdn`; 3529419 부근 `createContext`, `handleContextLost` | WebGL·GPU cache·context 수명 |
| P8 | byte 6447400 부근 `handlePointerMove`; 6449804, `handleContainerWheel` | 입력 coalescing·pan/zoom |

재현 검색: `task analysis:feature-source -- out/editor/assets/index.js 'requestFrame(){' 'contentRenderPadding=512' 'getLowDetailPath' --context 1800 --limit 2`.

## WorkAnything의 화면 밖 표시 정책 — 2026-10-21 구현

`CanvasView`는 문서/드래그 초안이 바뀔 때만 공통 디자인 scene을 다시 해석하고, 한 scene의 원본·자식 index를 root끼리 재사용한다. ResizeObserver가 기록한 viewport와 CSS 기준 180px 여유 영역을 사용하므로 오브젝트마다 layout을 강제로 읽지 않는다. `canvasVisibility.ts`의 보수적 world bounds는 회전·stroke·shadow/blur와 clip 없는 자식 overflow를 포함한다. 화면 밖의 일반 root 본문과 중첩 디자인 자식은 마운트하지 않고, 선택 외곽과 원문은 유지한다. Shader 후처리 원본 texture 전체가 필요한 subtree, 해석하지 못하는 imported transform은 잘못 자르는 대신 유지한다. 이 정책은 공유 문서·undo·권한이나 runtime host 프로세스를 중지/변경하는 정책이 아니다.

FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/ui-egui/src/canvas.rs` 365줄 주변은 pan 중 이전 texture를 사용할 overscan과 최대 표면 크기를 분리한다. Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-app/src/canvas/draw.rs`는 frame label의 world AABB를 화면 좌표로 옮겨 viewport와 교차하는지 확인한다. OpenPencil의 고정 Jian `338c0ba7356bef76b0cce670d49742ed456df63c`의 `crates/jian-core/src/viewport.rs`는 screen/scene 변환과 inverse-zoom visible rect를 분리한다. 앞의 두 프로젝트는 MIT OR Apache-2.0, Jian은 MIT manifest와 해당 소스 범위에서 읽기만 했으며 코드를 복사하지 않았다. WorkAnything은 기존 DOM/SVG renderer를 유지하므로 Rust texture/tile cache를 추가하지 않고 제품의 subtree·실행물·편집 상태 경계를 통합한다.

실제 제품 검증은 `render-performance.e2e.ts`에서 자체 서버의 5,000개 문서·두 계정과 macOS 패키지/웹의 대표 디자인 행렬을 사용한다. CPU 누적 초(CDP SystemInfo/Electron getAppMetrics), renderer JS heap(CDP Performance), RAF 콜백 간격, GPU worker 작업 수를 각각 구분한다. RAF 빈도를 실제 compositor 제출 FPS나 전체 GPU 메모리로 표현하지 않는다. 구현/단위 검사와 이 후속 실제 실행 결과는 구분하며, 통과 전 TODO를 완료로 표시하지 않는다.

## 실제 제품 측정 결과

[원시 지표·고정 build/hash·과거 실패·통과 집계](../design/evidence/2026-10-21-render-performance.json)와 [원본 화면](../screenshots/product-render-2026-10-21/README.md)에 연결했다. 최종 대규모/대표 모델2경로와 좌표·정상종료 후속1경로가 통과했고, 별도 고정 실행에서 CM/조합·개인 초안과 복구 경로도 통과했다. 각 run과 필터를 기록했으며 전체 case가 한 번에 통과했다고 표현하지 않는다. 신규 renderer 의존성은 추가하지 않았다.

| 실제 조건 | 관측 결과 |
| --- | --- |
| 두 계정·5,000개 원문·중첩 자식200개 | 보이는 root4/design7, 다른 영역으로 이동하면 root1/design19. 원문5,000개와 상대 위치 변경 유지 |
| 실제 pan2.207초 | RAF133회, callback p95 16.8ms. 두 active context를 포함한 idle+pan 구간의 전체 격리 브라우저 CPU 누적 차이4.685초 |
| 화면 밖2.212초 | 원격 Script 입력이 달라도 VM1→1, GPU60→60. 카메라 복귀 후 VM2/GPU78로 실제 재계산 |
| 5,000개 JS heap | 111.98→88.91MB(10⁶ bytes). 장시간 누수 부재나 앱 전체 메모리 상한을 뜻하지 않음 |
| macOS 앱/웹14모델 | 동일 viewport/DPR2에서 x/y/크기·authored style exact. 요소 PNG mean channel error 최대5.60/255(text), 차이16 초과 채널 최대6.06% |
| 대표 모델2.2초 pan | 웹 callback p95 16.8ms, native9.9ms. 전체 snapshot 구간의 CPU 누적 차이 웹2.292초/native1.621초; JS heap 웹12.58→13.29MB/native15.48→16.45MB |
| 측정된 resource 비용 | 대규모 pan 구간 Shader17작업/2.207초. 재노출 후 유한 worker 작업 최대843.9ms(compile/draw/transfer wall 포함), 3초 deadline 안에서 완료 |

RAF는 관측용 콜백 빈도다. 최신 native의 약120.5 callbacks/s를 물리 display 제출 FPS나 일정한120FPS로 주장하지 않는다. 이전 통과 실행은 초기 native callback gap549.8ms를 포함했고 보고서에 함께 남겼다. 렌더 조건, 초기화·입출력·전체 runner 시간과2.2초 측정 구간을 구분한다. 같은 장치에서 웹 Chromium156과 Electron44.9.2/Chromium152를 비교했으며 다른 OS/GPU나 모든 입력 조합으로 일반화하지 않는다. GPU 메모리는 측정하지 않았고, per-process working set은 공유 page 중복을 제거한 앱 전체 footprint가 아니다.

현재 편집 중이거나 포커스된 본문과 선택된 API request의 장치별 초안은 pin한다. 실제 CodeMirror DOM identity·selection·scroll을 유지한 채 화면 밖 한글 CDP composition 도중 다른 사용자의 Y.Text를 받고 다시 편집했다. request의 URL/헤더 초안도 유지되며 공유 원문에는 없음을 검사했다. 이것을 OS 물리 IME 입력의 새 증거로 세지 않는다. 명시적으로 보이는 Script Inspector는 독립된 실행 surface이므로 원문이 바뀌면 재계산할 수 있다. Inspector를 닫은 비활성 상태의 VM/GPU 중단과 구분한다.

표현 차이도 숨기지 않았다. 가운데 stroke의 authored offset은 양쪽-2.5px이지만 computed 값은 웹-2px/native-2.5px으로 관측돼 해당 속성만0.5CSSpx 차이를 기록·허용하고 실제 edge pixel을 비교했다. DPR만으로 설명하려던 가설은 실패로 보존했다. 테마 CSS와 sRGB2D source RGB55/163/138은 exact지만 native PNG 중앙은53/163/138이었다. native PNG의 iCCP와 P3 display, 웹의 forced sRGB를 확인했으며 최종 인과를 확정하지 않았다. 기존 native paint의3/255 RGB 허용과 exact alpha를 적용했고 기대색을53으로 바꾸지 않았다.

native 종료도 성능과 별도다. 저장 완료 후 will/quit40~468ms·창0까지 진행했는데 SDK 소유 PID가12초 남는 direct/SDK 실패가 있었다. 마지막 supported SDK 경로는 실제 app.quit→exit0/stdio close315ms로 통과했지만 간헐 지연 원인이 해결됐다고 주장하지 않는다. 강제 cleanup은 성공으로 세지 않으며, Node inspector 없는 정상 AppKit 종료 시험은 별도 근거로 취급한다.

추가 [디버거 없는 정상 macOS 종료](../design/evidence/2026-10-21-desktop-quit.json)는 최신 release 패키지와 같은 private local-server profile을 세 번 재사용해 통과했다. 본인이 spawn한 정확한 PID/실행파일만 `NSRunningApplication.terminate()`로 정상 종료했고 exit0/close는701/260/1883ms였다. 앱·Rust 자식 PID 소멸과 owner record 삭제를 확인했으며 강제 종료를 성공으로 세지 않았다. 이것은 GPU-heavy SDK 경로의 간헐 지연 원인 해결과 별도다.


낮은 배율 후속1경로는 실제 wheel의15%→100% 전환과 객체 bbox360→54px를 확인했다. 같은 CM DOM·원문·선택·포커스를 유지하고 원래 보이던 코드 줄을 모두 보존했으며, 선택 request의 URL/헤더 초안도 남았다. 가상gap688.672px 제거로 contentHeight1385→1368·scrollTop1210→1186·선택 viewportY146.75→153.95로 재측정됐다. font/padding/clientHeight는 같고 보이던line70~79가 모두 남아line69만 추가됐으므로 rawscroll 동일성을 주장하지 않고 실제1줄높이16.797px 안의 문맥을 검사했다. [통과/과거 실패·측정 원문](../design/evidence/2026-10-21-render-performance.json)을 함께 보며, LOD/제품소스 변경은 없다.

[GPU 활성 문서의 정상 종료 후속](../design/evidence/2026-10-21-desktop-gpu-quit.json)은 시간 Shader fill/내용 효과·Mesh·네 Angular를 실제 표시한 고정 macOS 패키지의 3회다. main Node inspector 없이 renderer CDP만 잠시 사용하고 해제한 뒤에도 같은 문서 연결의 새 revision 적용을 확인했다. 정상 AppKit 요청부터 exit0/stdio close까지 861/270/371ms였고 앱·자체 Rust 서버·owner record가 정리됐다. 첫 GPU 초기화 최대 255.8ms도 원문에 남겼으며 이 짧은 종료 probe를 FPS·전체 성능 재측정으로 해석하지 않는다. 이전 SDK 종료 지연의 원인 해결이나 후속 native host 통합의 검증으로 확대하지 않는다.

[SDK 종료 진단과 owner 후속](../design/evidence/2026-10-21-desktop-sdk-quit.json)은 별도 고정 패키지 `4a6d51f1`에서 진행했다. 작은 두 경로는 직접 quit·공개 SDK close 모두 통과해 이전 간헐 12초 지연의 원인을 재현하지 못했다. 설치 SDK의 공개 close가 실제 app.quit·Node inspector 연결 정리를 수행함을 확인해 제품 변경 없이 검증 도구를 교정했다. [교정 뒤 전체 owner 11경로](../design/evidence/2026-10-21-owner-sdk-close.json)는 저장 guard·12초 상한·exit0/PID/서버/owner 정리와 두 재시작 복구를 통과했다. 이는 종료 harness 회귀이며 디자인 성능 행렬의 재측정이나 이전 지연 원인 해결은 아니다.

[새 패키지의 전체 SDK 수명 진단](../design/evidence/2026-10-21-owner-sdk-lifecycle.json)에서는 공개 close도 9경로 후 12초 timeout이 다시 관측됐다. 종료 이벤트·자체 PID·stdio 관측을 추가한 동일 패키지의 4회는 각각 11경로를 통과해 원인을 재현하지 못했다. 모든 성공·실패와 원본 hash를 구분하고 추가 반복을 종료했다. 이 결과를 성능 개선이나 SDK 간헐 지연 해결로 보고하지 않으며, 이후 native UI 이미지 자원 수리는 이 고정 Mac 패키지의 검증 범위가 아니다.

live canvas 변경 뒤 고정 패키지의 [Node inspector 없는 종료 후속](../design/evidence/2026-10-21-desktop-gpu-quit-live-frame-diagnostic.json)은 원래 AppKit 12초 실패와 읽기 전용 관측판 3회 성공을 구분한다. 성공 시 종료 직전 기기 저장은 완료됐고, 서버 정리 뒤 앱 PID가 남는 꼬리를 관측했다. 첫 회의 정상 종료 5.7초를 숨기지 않으며, main 이벤트·native 대화상자가 미관측인 이전 실패의 원인을 확정하지 않는다. 종료 관측은 GPU 성능이나 메모리 개선의 인과 검증이 아니다.

한 번의 추가 3회는 1278/279/229ms에 종료했다. 2초 뒤 앱만 남을 때 수집할 자체 PID 스레드 표본 조건이 발동하지 않았으므로 native 대기 stack은 미확보다. 같은 근거의 `slowTailFollowup`에 별도 원본·소스 hash·기존 실패를 연결하고, 실제 수집하지 않은 stack을 원인 증거로 삼지 않는다.

이후 [별도 진단 복사본의 추적](../design/evidence/2026-10-21-desktop-quit-native-trace.json)에서 첫 회의 12초 실패를 재현하고 자기 PID 스레드 표본을 확보했다. 저장 경고 분기는 실행되지 않았고 서버·창 정리와 quit/Node exit 이벤트가 112ms 안에 끝났는데 실제 PID가 남았다. 따라서 이 실행에서는 이벤트 완료와 실제 native 종료를 구분할 수 있다. 원본 제품 수정 없이 내부 대기 단계의 정확한 심볼 분석을 진행 중이며, 표본의 근접 export 이름이나 이 진단의 관측 시간을 성능 개선·최종 원인 증명으로 보고하지 않는다.

같은 진단 앱의 [DPO 단일 기능 비교](../design/evidence/2026-10-21-desktop-quit-dpo-comparison.json)는 기존 GPU와 보안 설정을 유지한 채 실험 성능 보고용 영속 store 경로만 제외했다. 3회 정상 종료와 DPO DB 파일 부재를 관측했으며 새 macOS 제품의 한정 opt-out 근거로 사용한다. 이는 일반 JavaScript 성능 API나 GPU를 끄는 변경이 아니고, 새 정상 패키지의 실제 검증이나 모든 native 대기 원인 규명을 대신하지 않는다.

[정상 제품 패키지의 GPU 종료](../design/evidence/2026-10-21-desktop-quit-policy.json) 3회와 [같은 패키지의 owner 11경로](../design/evidence/2026-10-21-owner-quit-policy.json)는 별도로 통과했다. 전자는 GPU·픽셀·문서 연결과 DPO DB 부재를, 후자는 실제 일반 `PerformanceObserver` mark 전달·해제와 기존 복구 흐름을 확인한다. 짧은 종료·API 회귀이며 별도 장시간 native-window 입력 실패를 성공으로 바꾸지 않는다.

## 2026-12-10 화면 이동과 드래그의 장면 계산

React 캔버스는 문서에서 해석한 최상위 오브젝트와 연결선의 경계를 Flatbush에 색인한다. 화면 이동·확대 시 화면과 겹치는 항목을 조회하고, 선택·편집 중인 오브젝트와 실행 상태를 보존해야 할 오브젝트를 더한 뒤 문서의 그리기 순서를 적용한다. 계산에는 기존 회전·넘침·효과 경계를 사용한다. Flatbush는 경계 사각형 일괄 색인과 조회를 지원하며 앱의 문서·저장 포맷과 독립적이다. [장면 코드](../../apps/web/src/canvasScene.ts) · [Flatbush](https://github.com/mourner/flatbush)

독립적인 최상위 오브젝트의 이동은 위치와 해당 연결선의 임시 값만 교체한다. 그룹·인스턴스 의존성과 크기 변경은 디자인 레이아웃 해석을 거친다. 드래그 미리보기는 디스플레이 프레임에 맞춰 합치고, 놓을 때 최신 좌표를 하나의 문서 변경으로 확정한다. 검색과 하이어라키는 해당 탭이 열릴 때 목록을 마운트하며, 접힌 하이어라키 가지는 펼칠 때 표시한다. [캔버스 입력](../../apps/web/src/CanvasView.tsx) · [탐색 패널](../../apps/web/src/CanvasNavigator.tsx)

Windows Node.js 24.19에서 격자에 분산한 포스트잇과 1,400×1,000 뷰포트 360개로 표시 대상 조회를 비교했다. 전체 순회와 색인 조회는 모든 오브젝트 ID와 순서가 같았다. 5회 실행 중앙값은 5,000개에서 59.13→1.53ms, 20,000개에서 274.77→2.17ms였다. 최초 장면 색인 준비는 각각 18.86ms와 34.05ms였다. 수치는 360회 조회 합계이며 브라우저 프레임 시간은 별도 측정 대상이다.

Windows의 Chrome 두 컨텍스트에서 프로덕션 웹 빌드와 격리 서버 데이터로 5,000개 문서를 열었다. 팬·줌 중 화면 안 오브젝트 표시, 화면 밖 Script·셰이더 실행 중단과 복귀, 다른 참여자의 위치 편집 수신, 닫힌 검색·하이어라키 목록의 DOM 제거를 확인했다. 팬 측정 구간에는 최상위 오브젝트 4개가 마운트됐고 RAF 콜백 간격 p95는 16.8ms였다. [5,000개 브라우저 테스트](../../apps/web/tests/render-performance.e2e.ts)

## 밀집 캔버스의 축소 보기

배율이 35% 이하이고 화면에서 짧은 변이 36 CSS px 이하인 단순 포스트잇·텍스트·도형은 선택과 드래그를 담당하는 바깥 요소만 그린다. 텍스트에는 본문을 나타내는 짧은 선을 쓰고 단순 도형의 단색 채우기·윤곽·회전·불투명도를 유지한다. 선택·편집 중이거나 포커스를 가진 오브젝트와 하위 디자인, 가져온 스타일, 복합 효과, 실행형 콘텐츠는 전체 렌더러에서 처리한다. 연결선 레이블은 40%부터 또는 해당 연결선을 선택했을 때 표시한다. [표시 규칙](../../apps/web/src/canvasDetail.ts) · [축소 보기 입력 테스트](../../apps/web/tests/object-selection.e2e.ts)

Windows Chrome 158에서 1,440×1,000 뷰포트, DPR 1, 배율 15%, 닫힌 사이드바로 두 프로덕션 웹 빌드를 비교했다. 동일 문서에 포스트잇·텍스트·도형 5,000개를 격자로 배치해 모두 표시했다. 전후 캔버스 영역의 DOM 요소는 23,336개에서 5,004개로 줄었고 오브젝트 5,000개는 모두 표시됐다. 프레임마다 좌우로 흔드는 1.6초 측정 4회에서 RAF 콜백 간격 p95의 중앙값은 225.1ms에서 33.5ms로 줄었다. 이 값은 합성 테스트의 콜백 간격이다.
