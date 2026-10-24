# Export at any size — PDF·PNG·JPEG·WEBP

대상: Pen 1.2.18의 renderer와 headless 호출부. [공통 분석 기준](README.md)의 정적 관찰이며 실제 출력 파일의 화질·색상·호환성을 검증하지 않았다.

## 핵심 구현

공통 함수 `Nv`가 선택 노드와 export 옵션을 받고 래스터 `ytn` 또는 PDF `vtn`으로 분기한다. 화면 screenshot을 확대하는 방식이 아니라 scene graph의 노드를 export용 surface 또는 PDF canvas에 다시 그린다. 래스터 출력의 기본 해상도 정책은 GPU 텍스처 한계를 고려하므로 “any size”를 무제한 픽셀 크기로 해석하지 않는다.

모든 renderer 위치는 `out/editor/assets/index.js`의 0 기반 UTF-8 byte다.

| 위치 | 역할 |
| --- | --- |
| **1588609** `Nv` | 형식·배율·배경·해상도 정책 설정 |
| **1589385** `ytn` | visual bounds와 raster surface |
| **1590737** `vtn` | 여러 page의 PDF 생성 |
| **1592994** `cX` | 폰트·자산 대기와 prefetch 반복 |
| **1593395** `vHe` | 브라우저/비브라우저 인코딩 분기 |
| **4053244** 부근 | agent export의 PDF/노드별 파일 출력 |
| **7645282** 부근 | slides UI의 전체/선택 슬라이드 PDF 출력 |

## 옵션과 좌표

| 옵션 | 이 공통 함수에서 관찰한 기본값·제약 |
| --- | --- |
| `type` | PNG; JPEG·WEBP·PDF도 명시적 분기 |
| `scale` | 래스터 기본 2; PDF는 내부 job에서 1 |
| `resolution` | `min(8192, GPU maxTextureSize)` |
| `resolutionMode` | `Max`는 한계를 넘을 때만 축소, `Fit`은 긴 변을 지정 크기에 맞춤 |
| `worldTransform` | 기본 true; false는 단일 노드만 허용 |
| 배경 | PNG/WEBP는 투명, JPEG/PDF는 흰색 |
| `quality` | 호출자가 전달; 브라우저 인코딩 시 100으로 나눈 값 |

이 기본값은 호출부가 덮어쓸 수 있다. 명시한 `resolution`은 `Nv`에서 GPU 상한으로 다시 clamp하지 않으므로 8192는 모든 입력에 강제되는 절대 상한이 아니다. 더 큰 값의 surface 생성 성공은 별도 문제다. 예를 들어 노드 thumbnail은 해상도 512·Fit·upright를 사용하고 agent screenshot은 다른 작은 해상도를 지정한다. 공통 기본값을 모든 UI 출력의 설정이라고 일반화하지 않는다.

## 래스터 출력 흐름

1. `assetManager.createConsumer(RasterExport)`로 export 자산 사용 주체를 만든다.
2. 켜진 노드의 visual bounds를 합친다. 그림자 등으로 넓어진 시각적 경계를 사용한다.
3. `ceil(width × scale)`, `ceil(height × scale)`로 픽셀 크기를 계산한다.
4. Max/Fit 정책으로 긴 변과 배율을 조정하고 각 축을 최소 1픽셀로 제한한다.
5. bounds 원점을 음의 translate로 보정하고 export surface를 만든다.
6. `withoutAnimations` 안에서 `yA`가 각 노드의 `render`를 호출한다.
7. flush 후 인코딩하고 surface와 consumer를 해제한다.

부모 transform이 있는 노드는 world transform을 반영한다. Upright 출력은 노드의 변형된 local bounds로 이동시킨다. 유효하지 않은 무한·NaN bounds, surface 생성 실패, 인코딩 실패는 별도 오류 경로다.

`cX`는 render resource와 load를 기다리고 upload를 flush한 뒤 layout을 갱신한다. Prefetch가 새로운 자산을 요구하면 최대 **20회** 반복한다. 20회 뒤에도 자원이 안정되지 않으면 오류를 보고하지만 수집한 job을 반환하는 경로가 있다. 자산이 일부 늦을 때 항상 전체 export를 중단한다고 단정할 수 없다.

## PDF 출력 흐름

`vtn`은 노드마다 visual world bounds로 page job을 만든다. `ge.PDFDocument`의 byte callback으로 조각을 수집하고 `beginPage → yA(..., PDF) → endPage`를 반복한 뒤 `close`한다. 조각을 하나의 `Uint8Array`로 합쳐 반환한다.

각 page job은 선택 노드 목록 전체와 해당 page의 cull bounds를 가진다. 따라서 “선택 노드 한 개만 고립시켜 한 페이지에 출력”한다고 요약하면 정확하지 않다. 겹친 노드·효과의 실제 페이지 결과는 추가 확인 대상이다.

PDF 경로는 Skia PDF canvas를 사용한다. 모든 shader·blur·이미지·텍스트가 순수 벡터로 보존된다는 보장은 확인하지 않았다. PDF backend 내부의 효과 fallback, 폰트 포함, 색상 프로파일은 별도 분석·출력 검증이 필요하다.

## PNG·JPEG·WEBP 인코딩

`vHe`는 `window`가 있으면 surface 픽셀을 sRGB·RGBA8888·unpremultiplied 형태로 읽는다. 임시 DOM canvas의 `ImageData`에 넣고 MIME별 `toBlob`으로 인코딩한다. 브라우저가 없는 경로는 Skia image snapshot의 `encodeToBytes`를 사용한다. MIME과 Skia format 대응은 `xtn`, `ktn`에 명시돼 있다.

별도로 `out/png-encode-worker.js:45` 이후에는 BGRA와 premultiplied alpha를 보정하고 PNG chunk·CRC·deflate·선택 Display P3 ICC chunk를 만드는 worker가 있다. 이번에 확인한 `Nv → vHe` 경로와 그 worker를 동일 경로로 합치지 않았다. 파일이 존재한다는 이유만으로 디자인 export가 worker의 P3 출력을 사용한다고 주장하지 않는다.

## GUI·agent·headless의 연결

Agent export는 renderer byte **4052794–4053837**에서 node ID를 찾아 PDF는 한 파일, 래스터는 노드별 파일을 반환한다. HTML export는 별도 코드 생성 경로다. Copy as PNG는 byte **3355162**에서 `Nv(scale:2)` 결과를 clipboard에 넣는다.

`node_modules/@ha/headless/src/preview-process.ts:54–73`도 같은 editor export를 PNG·Fit 옵션으로 호출한다. 제공된 headless 코드를 읽었으며 프로세스를 실행하지 않았다.

## 미확인과 검증 시나리오

- 1×·2×·큰 배율과 8192 근처 크기를 지정해 실제 픽셀 수와 GPU별 차이를 비교한다.
- 회전·부모 transform·음수 좌표·그림자를 가진 노드의 잘림을 비교한다.
- 투명 이미지와 반투명 경계의 PNG/WEBP alpha, JPEG 배경을 확인한다.
- 한글·variable font·이미지·mesh·shader·blur가 있는 PDF를 독립 뷰어에서 비교한다.
- 로딩 지연·누락 자산·메모리 부족과 20회 settling 초과 시 결과를 확인한다.
- PDF의 여러 page와 겹친 선택 노드의 포함 범위를 확인한다.

실제 export 및 시각 비교는 미실행이다. 동일 입력이 GUI와 headless에서 픽셀 단위로 같다는 결론도 내리지 않는다.

## WorkAnything에 적용할 설계 제안

CLI·agent·GUI가 같은 export 계약을 쓰고, 문서 revision·자산 준비 여부·해상도 조정 사실을 결과에 남기는 구조가 유용하다. 공동 편집 중 export는 기준 snapshot을 고정해야 하며 자체 서버에서 필요한 폰트·자산을 복구할 수 있어야 한다. 특정 GPU의 메모리 한계를 제품의 무제한 크기 약속으로 바꾸지 않는다.


## WorkAnything 래스터 계약과 실제 검증 — 2026-10-21

[생산 빌드 실제 다운로드 3경로](../design/evidence/2026-10-21-layout-raster.json)에서 PNG/JPEG/WebP의 0.5×/2× 치수·alpha/JPEG 흰 배경, 음수 좌표의 전체 영역, 개별 ZIP 2파일·PDF 2페이지와 이미지 해상도를 검사했다. 변수·테마·폰트는 의존성으로 보존하되 빈 raster 파일이나 출력 bounds를 만들지 않는다. 선택한 Hug/Fill child는 전체 resolved scene에서 찾아 부모가 배분한 실제 크기·상속 theme를 유지한다. HTML이 생성한 같은 model box를 raster가 사용하므로 raw 저장 치수로 잘리지 않는다. JSON/Bundle의 원문·metadata는 이 시각 root 필터로 삭제하지 않는다.

OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-render-export/src/lib.rs`(MIT)는 layout-resolved scene을 다시 layout하지 않고 출력하며 format별 alpha와 측면/총픽셀 상한을 나눈다. 소스를 복사하거나 외부 renderer를 실행하지 않았다. WorkAnything은 이미 채택한 `html-to-image` 1.11.13(MIT)와 브라우저 인코더·`pdf-lib`를 통합한다. PDF는 실제 raster image page이며 벡터/검색 가능한 글자를 약속하지 않는다.

표준 출력 bounds는 선택한 파생 오브젝트의 축 정렬 model box다. 경계 밖 그림자·회전 외곽 확대·임의 visual bounds까지 보존한다는 뜻은 아니다. 큰 배율/장치 전체에서 무제한 출력하거나 GPU별 동일 색 관리를 보장하지 않는다. 후속 frozen 모델·16384px side 상한·연결선 endpoint 기하 검증은 별도 실행 근거로 추가한다.


후속 `24a7047c` 실행은 all-Fill/Hug fallback과 원본/파생 선택 크기, 자산 대기 중 상대 UI는 red로 바뀌어도 이미 시작한 ZIP은 blue를 유지하는 동작을 확인했다. 10개 파일 다운로드 뒤 11번째 개별 WebP는 UI가 생성 성공을 표시했지만 browser download event가 없어 실패했다. 인코더가 계속 동작 중이라고 추측하지 않으며 파일 저장 ACK 없이 “내보냈습니다”를 표시한 UX 문제와 구분해 추적한다. 후속 fixture는 browser 보호 설정을 바꾸지 않고 선택/전체와 개별 형식 흐름을 독립 페이지로 검증하며 모든 파일 assertion을 유지한다. side 상한은 잘못된 내부 100% DOM 필드 비교 때문에 이 실행에서 미확인이다. 원본 실패와 다음 통과 근거를 덮어쓰지 않는다.


최종 구현은 한 작업의 model을 첫 비동기 작업 전에 고정한다. 상한은 한 변16384px·전체4000만pixel·개별64파일/페이지·누적encoded64MiB와최종PDF64MiB이며, 부분 파일은 반환하지 않는다. 자동 축소 대신 반올림을 올린 실제 배율을 사용한다. 최근 생성 결과 한 개를 직접 다운로드하는 링크와 생성 시각/크기를 보관하고, 브라우저의 저장 완료 ACK가 없는 자동 요청을 성공 완료로 표시하지 않는다. 최종 Blob도64MiB를 확인하고 교체/닫기때URL을해제한다. 정책 단위와 별개로 실제 UI 상한/재다운로드 검증을 후속 실행으로 추적한다.


최종 `f086ff0a`의 5/5 실제 UI 검증이 통과했고 source 변경은 없었다. 두 계정의 all-Fill/Hug fallback, 상대 변경 중 고정 ZIP, 명시 재다운로드의 같은 bytes와 Blob URL 해제, 20000px/65개 거부를 추가했다. [공개 후속 근거](../design/evidence/2026-10-21-layout-raster.json)에 이전 실패와 최종 통과를 함께 연결한다. 40MP·64MiB 집계 정책은 단위 경계 검사와 코드 연결로 검증하며 실제 최대 메모리 부하를 만든 stress test와 구분한다.
