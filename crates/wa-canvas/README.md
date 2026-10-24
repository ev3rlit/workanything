# wa-canvas

egui에 종속되지 않는 Rust 캔버스 파생 계산·벡터/문서 입출력이다. 공유 문서의 원본 `wa_core::Object`와 별도 결과를 만들며 renderer가 문서를 자동 수정하지 않는다.

공개 API는 `compute_layout`(계층 결과), `layout_flattened`(표시 오브젝트 배열), `path_to_svg`, `shape_path`, `connector_geometry`, `ink_object`, `Affine`다. 부모·컴포넌트 관계의 순환/깊이/개수 제한, horizontal/vertical flow·padding·gap·align·justify·fixed/hug/fill·absolute·clip 계산을 제공한다. 저장 좌표는 기존 클라이언트와 같은 문서 절대 좌표다. 인스턴스는 원본 계층을 인스턴스 위치로 옮기고 sourceId·기본/encoded override와 변수 바인딩을 해석한다. 원본·인스턴스·변수 데이터는 보존된다.

`native_render_layers`는 SVG 계층·일반 위젯 경계·그리기 순서·역변환 히트 영역을 반환한다. `bounds`는 `[minX,minY,maxX,maxY]` 문서 좌표이며 부모 회전·clip·효과를 한 번 포함한다. `covered_ids`는 이미 그린 하위 픽셀의 중복 표시를 막는다. 혼합 트리는 `Layer/Widget` 순서를 유지하고 위젯 제목을 실제 위젯 화면 대신 굽지 않는다. `native_render_layer_with_previews_visuals`는 선택 하위 트리에 조상의 변환·clip을 보존하고, `native_local_content_layer_with_previews_visuals`는 GPU 입력용으로 자신의 외곽 회전·opacity·효과만 중립화한 논리 viewport를 반환한다. `native_hit_regions`는 SVG를 만들지 않는 가시성·히트 계산이다. legacy `data.rotation/opacity`와 design 값을 합산/곱하여 기존 앱의 표현을 유지한다.

`compute_layout_with_script_previews`는 원본5000개 검사와 파생 표시20000개 한도를 분리한다. Script별250개·원본 ID/부모 관계·기존 VM 출력 allowlist를 다시 검사하고 승인된 출력이 붙은 Script만 파생 frame으로 표시한다. 공유 작성·가져오기의5000개·CRDT 상태 크기 제한은 유지한다. 파생 인스턴스 ID를 영속 ID128byte 검사에 다시 넣지 않는다. `export_svg_with_previews`는 원본·Script 파생·개인 시각 결과·선택을 별도 인자로 받는다.

`export_svg`와 `export_html`은 `ExportResult { content, warnings }`를 반환한다. 경로의 in/out Bézier 제어점·원문 pathD, 도형, 자유선, 연결선, 텍스트의 font family/size/weight/align, 다중 solid/linear/radial/angular/mesh paint, stroke 정렬, drop/inset shadow·blur와 효과 범위, 계층 clipping과 정규화 image crop을 출력한다. Angular/mesh는 기존 웹 worker와 같은 좌표·색상점·bilinear 격자의 CPU 결과를 PNG pattern으로 넣는다(긴 축 최대1024px). 전체 원문은 SVG metadata와 HTML JSON에 보존한다. 동적 오브젝트·미구현 shader를 완성된 시각 출력으로 표시하지 않고 `warnings`로 알려 준다. HTML에 임의 입력 스크립트를 삽입하거나 실행하지 않는다. 외부 자산 URL이 있으면 standalone 오프라인 결과가 아니므로 자산을 수집·변환해야 한다.

`export_svg_with_assets`와 `native_*_with_assets`는 원본·Script 파생·시각 overlay와 자산 URL→data URI `BTreeMap`을 따로 받는다. 원본을 검증하고 계층·인스턴스를 해석한 뒤 표시 트리에만 자산을 연결한다. 큰 정상 첨부를 공유 `Object.data`의1MB 검증 한도에 다시 넣지 않으며 SVG metadata의 원본 URL도 유지한다. 인증 다운로드·개인 URL의 명시적 연결과 바이트 제한은 호출자가 책임진다. 개인 자산 mapping은 자동 공유·내보내기에 전달하지 않는다.

`text_specs`는 기존 웹 CSS의 디자인 문맥·부모 typography 상속과 일반 카드/포스트잇/이모지의 패딩·행간·자기 영역 clip을 계산한다. `wa-render::Rasterizer::layout_text`가 같은 폰트 DB·첨부 폰트 alias로 실제 줄바꿈과 baseline을 만들어 `__nativeTextLayout` 표시 overlay에 넣는다. COSMIC Text0.15.0(MIT OR Apache-2.0, MSRV1.80)의 `std` 기능과 shaping/UAX 줄바꿈을 사용한다. `pre-wrap`·`overflow-wrap:anywhere`·`overflow:hidden`을 따라 긴 단어도 줄을 바꾸고 자기 텍스트 상자 밖의 글리프는 자른다. 글리프 ink를 측정하는 일반 SVG 도구가 제품 텍스트 상자를 자동 확장하지 않는다. 폰트 배치를 공급하지 않은 순수1차 SVG는 명시적인 경고를 반환한다. 이 측정 필드와 줄 배치는 원본 metadata·공유 명령에 넣지 않는다. 현재 범위는 일반 텍스트 배치 계약이며 브라우저 전체 shaping·모든 CJK/emoji 글리프의 픽셀 일치를 뜻하지 않는다.

`rasterize_paint`는 native texture에 넣을 unpremultiplied RGBA, `rasterize_paint_png`는 PNG를 반환한다. 최대400만 픽셀이다. `mesh_triangles`의 정규화 좌표·RGBA는 egui mesh에도 직접 쓸 수 있다. 각 점의 opacity를 포함하고 layer의 paint opacity/blend는 호출자가 적용한다. 메시는2~8행·열, 역전/접힘 거부, 기본12분할 bilinear patch를 기존 웹과 공유한다. `image`0.25.10의 PNG 기능만 사용하여 검증된 codec을 재사용한다.

SVG는 각 fill의 opacity·blend를 독립 레이어로 출력하고 비활성 paint를 제외한다. 글자의 다중 fill도 글리프 레이어로 만들며 포스트잇 전경색과 배경색을 구분한다. HTML/CSS는 text clip과 background blend로 같은 문서 속성을 표현한다. 숨긴 노드는 inspector 파생 트리에 유지하지만 visible flat·SVG·HTML에는 해당 하위 트리 전체를 표시하지 않는다. `visible` 변수 바인딩을 적용한 뒤 표시 여부를 결정한다.

`export_document_json`/`import_document_json`은 기존 객체 배열과 schemaVersion 1 문서를 다룬다. `export_bundle`/`import_bundle`은 기존 웹 클라이언트의 `workanything.bundle` v1 ZIP(`manifest.json`, `document.json`, `state.ydoc`, `assets/*`)과 같은 파일·SHA256 계약이다. 최대 압축/전개 64MiB·4096개 파일, 중복 경로·경로 이탈·누락·해시/크기 불일치를 검사한다. 디스크에 임의 archive 경로를 풀지 않는다. 필요한 서버 자산 바이트가 누락되면 내보내기를 실패시킨다. 가져온 첨부는 `Asset { reference, mime, bytes }`로 반환하므로 UI가 인증 업로드 후 `rebind_assets`를 호출한다. 기기 URL이나 세션을 자동 공개하지 않는다. 원본 CRDT는 별도 반환하며 새 캔버스의 이력에 자동 병합하지 않는다.

`remap_objects`는 새 ID와 offset을 만들고 공통 live 참조를 새 객체로 연결한다. 공식 검토의 과거 댓글·앵커는 imported 기록에 보존하고 새 댓글/투표를 비운다. 플러그인 원문 필드와 script 입력은 임의로 바꾸지 않는다. `import_svg`는 검증된 XML·SVG path/transform 파서를 이용하여 path·rect·circle·ellipse·line·polyline·polygon과 중첩 변환을 편집 가능한 path로 만든다. 지원하지 않는 SVG 요소는 경고와 함께 frame 원문에 보존한다. SVG 전체 CSS cascade·필터·마스크·text/foreignObject의 의미 보존과 HTML/Figma 가져오기는 이 API의 완료 범위에 포함하지 않는다.

기존 동작 비교 기준은 `apps/web/src/design.ts`의 layoutNode/pathSvg/resolveDesignTree, `paint.ts`의 선형/방사형 gradient 계산, `figjamDrawing.ts`의 자유선·연결선, `importExport.ts`의 Bundle v1/ID·검토 기록 경계다. 외부 reference 구조는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/engine/src/lib.rs`, Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-engine/src/edit.rs`, OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-editor-core/src/command.rs`에서 문서/파생 처리 책임만 참고했다. 외부 코드를 복사하지 않았다.

파서는 [svgtypes 0.15.3](https://docs.rs/svgtypes/0.15.3/svgtypes/)(MIT OR Apache-2.0), [roxmltree 0.21.1](https://docs.rs/roxmltree/0.21.1/roxmltree/)(MIT OR Apache-2.0), Bundle은 [zip 2.4.2](https://docs.rs/zip/2.4.2/zip/)(MIT) deflate 기능만 채택했다. SVG 문법/아카이브를 직접 구현하는 대신 제품 좌표·문서·자산 계약 통합에 집중한다. 잠긴 dependency의 실제 MSRV·라이선스는 `task rust:licenses`와 함께 확인한다.

`export_css_html`/`export_tailwind`는 의미 있는 HTML 요소·CSS 또는 arbitrary Tailwind 유틸리티와 함께 동작에 필요한 로컬 CSS를 출력한다. Markdown은 raw HTML을 이스케이프하고 Mermaid는 Rust에서 정적 렌더링한다. 외부 CDN·JavaScript 실행·기기 연결을 요구하지 않는다. `asset_references`는 정확한 서버 자산·스냅샷 자산 경로, CSS URL/image-set, XML 속성, Markdown 이미지와 font 필드를 수집하며 CSS escape·XML entity도 해석한다. 호출자가 인증 자산을 모두 공급해야 standalone 출력이 된다. 임의의 플러그인 실행소스는 고쳐 쓰지 않는다.

슬롯은 원본 기본 자식 또는 인스턴스의 지정 콘텐츠를 올바른 좌표에 배치한다. 문서 테마·부모 테마·조건값·별칭·타입 검사를 같은 계산에서 처리하며 `resolve_variable`은 Shader 등 다른 Rust 런타임에도 이 계약을 제공한다. `instance_override_key`는 웹의 encoded overrideFields와 호환된다. `detach_instance`는 새 자식 ID와 내부 참조를 재작성하고 원본 컴포넌트를 유지한다.

라이브러리는 `collect_library`·`read_library_package`·`preview_library`·`library_operations`로 선택·비교·적용한다. namespace·변수·테마·폰트·출처·원본 revision을 보존하고, 직접 수정한 정의는 명시적 덮어쓰기 전까지 보호한다. 제거된 원본 정의는 missing 표시와 고정 사본으로 보존한다. `library_rebind_assets`는 인증 복제한 첨부와 fingerprint를 갱신하고, 인스턴스 삽입·독립 복사·연결 해제도 공통 명령을 반환한다. 한 서버 CAS 명령의1000개 operation 한도는 이 API에도 적용되며 초과하면 실패한다.

`run_script_isolated`는 별도 `wa-script-worker`의 QuickJS를 통해 기존 `(inputs,canvas)=>nodes` 계약을 실행한다. 파일·네트워크·모듈 loader·기기 bridge를 제공하지 않는다. 메모리8MiB·stack128KiB·VM250ms·프로세스3초·원문64KiB·결과512KiB·250개 drawable 제한, 취소·부모 pipe 종료 시 worker 회수를 검사한다. Date·임의 난수도 제거한다. 화면의 자동 파생 결과는 로컬 캐시에 두고 `flatten_script`만 명시적 공통 명령으로 독립 오브젝트를 만든다.

CSS 토큰은 `cssparser`0.35(MPL-2.0)로 실제 문법을 파싱하여 타입·테마·별칭·diff·선택 적용·stale preview 검사를 제공한다. Color4/OKLCH는 `csscolorparser`0.9(MIT OR Apache-2.0), Script는 `rquickjs`0.9(MIT)를 사용한다. MPL 패키지 원본과 고지는 `third_party/`에 보존한다. `decode_font`는 `wuff`0.2.9(MIT, MSRV1.85)의 Rust WOFF1/2 decoder와 `ttf-parser`0.25.1(MIT OR Apache-2.0)로 TTF/OTF 파생 바이트를 만든다. 원문16MiB·table4096·압축/원본 테이블 합32MiB·실제 결과32MiB를 제한하고 원본 자산은 변경하지 않는다. 작은 고정 폰트 fixture와 원본 고지·hash는 `third_party/fonts/`에 있다.

`icon_catalog`/`icon_svg`는 기존 웹의12개 Lucide ID와 같은 정적 벡터를 제공한다. lucide-react1.60.0의 원본 module·home/house alias·ISC 및 Feather MIT 고지·hash는 `third_party/lucide/`에 보존한다. 변환기는 고정 literal만 JSON으로 파싱하며 upstream JavaScript를 실행하지 않는다. 새 Rust 제품은 npm 패키지나 React를 실행하지 않는다.

별도 시각 overlay로 받은 개인 GPU 결과 `__materializedPaints`는 제한된 PNG로만 SVG paint에 합성한다. `__materializedEffect`는 콘텐츠 하위 트리 전체, `__materializedWidget`은 일반 위젯의 본문만 대체한다. Widget 아래 디자인 자식·clip·그룹 효과는 유지한다. 생성한 overlay는 공유 원문·SVG metadata·HTML document JSON에 넣지 않고 원본 Shader source/id를 보존한다. 이 이름은 예약된 공유 namespace가 아니다. 원본 플러그인 데이터가 같은 이름의 필드를 가지고 있으면 원본 검증과 metadata에 그대로 보존하고 렌더용 복사본에서만 해석 대상에서 제외한다. `__nativeText*` 등 native 파생 필드도 같은 경계를 따른다. 실제 GLSL 실행은 `wa-material`이 책임진다. 데스크톱의 `widget_gpu.rs`는 egui-wgpu0.33.3(MIT OR Apache-2.0, MSRV1.88)/기존 wgpu27을 사용해 실제 위젯 메시와 폰트 아틀라스만 별도 작업에서 PNG로 만든다. 효과가 필요한 가시 위젯의 변경된 입력·줌/DPI bucket만 처리하며2개 대기·64장/32MiB 캐시·개별5MiB/1024² 제한이다. 데스크톱 framebuffer를 읽거나 이 개인 픽셀을 공유 export에 자동 넣지 않는다. GPU 오류 시 원문과 실제 native 메시를 보존하고 오류를 표시한다.

`JsonComparison`은 기존 json-patch4.2.0(MIT OR Apache-2.0)으로 RFC6902 diff를 만든다. source/target digest·기준 revision과 선택한 경로의 이전 값을 확인하여 관련 없는 동료 필드를 유지한다. 배열 선행 변경에 의존하는 부분 적용은 거부한다. `json_source_digest`는1/1.0 같은 의미상 동일한 수를 정규화하지만 큰 정수 ID를 f64로 반올림하지 않는다. 실제 게시·개인 undo는 `wa-client`의 서버 WS CAS를 사용한다.

검증은 `task test:rust -- -p wa-canvas`, 포맷과 lint는 `task rust:fmt:package -- -p wa-canvas`, `task rust:lint:package -- -p wa-canvas`다. `task verify:rust-canvas`는 기존 fflate/Yjs와 Bundle·첨부·manifest SHA256·CRDT/한글·emoji의 실제 양방향 왕복 및 기존 TS `resolveDesignTree`/`pathSvg`와 Rust의 동일 입력5종(가로 fill, 세로 hug, instance/slot/theme/alias, Bezier, 숨김)의 표시 트리·segment를 비교한다. `WA_CANVAS_EVIDENCE`로 소스/lock/binary hash를 포함한 JSON을 남긴다. Node/esbuild는 기존 구현을 실행하는 검증 도구이며 새 제품 실행 경로가 아니다. 단위·headless 왕복 검증을 egui 화면·두 사용자 편집·모든 기존 P0/P1/P2 기능의 전환 완료로 일반화하지 않는다. HTML/Figma 가져오기와 raster/PDF 변환은 별도 `wa-import`/`wa-render`의 실제 연결·검증 범위다. CSS 전체 cascade·브라우저 반응형/상호작용의 완전한 재현, 고급 blend의 모든 시각 조건과 원본 미확정 라이브러리는 별도 추적한다.
