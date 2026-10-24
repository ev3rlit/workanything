# Rust native Shader·paint·효과

최신 원문 경계 보강은 [macOS 실제 21경로](evidence/2026-10-22-rust-material-opaque-macos.json)와 [Linux 새 소스 빌드·실행](evidence/2026-10-22-rust-material-opaque-linux.json), [Linux 실제 21경로](evidence/2026-10-22-rust-material-opaque-linux-cases.json)로 검증했다. 확장의 원문 `__materialized*`·`__native*` 필드는 그대로 보존하고, materializer가 직접 계산한 최소 필드만 별도 `visuals`에 넣는다. 동일 이름의 원문 필드를 승인된 개인 PNG·텍스트 레이아웃으로 해석하지 않는다. Linux 패키지 저장소 연결 실패와 Dockerfile의 bare image ID 실패는 각각 `.analysis/task-runs/rust-material-linux-20261021T235700Z-528577f0`와 `rust-material-linux-20261021T235900Z-d2fc0562`에 보존했다. 새 실행은 이미 고정한 Vulkan 런타임만 입력으로 재사용하고 현재 Rust 소스 4개 패키지를 다시 컴파일했다. 이전 실행의 통과 결과를 새 소스 검증으로 재사용하지 않았다.

기준일: 2026-10-22. 기존 `shaderPolicy.ts`, `material.worker.ts`, `materials.ts`, `ShaderSurface.tsx`, `ShaderPanel.tsx`의 원본은 보존한다. 새 앱은 Shader를 WebView·기존 React·JavaScript worker로 우회 실행하지 않는다.

## 사용과 공유 경계

Shader 오브젝트의 본문은 기존 공통 CRDT 원문 편집기로 함께 편집한다. 디자인 패널의 **Native Shader**에서 number/color/boolean 입력과 typed variable ID를 연결한다. `u_resolution`은 픽셀 크기, `u_time`은 개인 시간, `u_pointer`는 개인 포인터 픽셀 위치, `u_content`는 해당 노드와 자식의 콘텐츠 텍스처다. 시간 고정과 포인터 입력은 이 기기의 미리보기 상태이며 문서에 자동 쓰지 않는다.

일반 디자인 오브젝트에는 Shader paint와 최대 4개 콘텐츠 효과를 연결하고 순서·사용 여부·해제를 편집한다. paint는 기존 path/텍스트/클립·자식 렌더와 합성한다. 자식 효과를 먼저 렌더하고 부모 콘텐츠 효과를 뒤에 적용한다. 화면에 보이는 노드만 최대 8개 처리하며 전체 worker 요청은 최대 8fps로 시작한다. 화면 밖의 문서 전체를 계속 애니메이션 처리하지 않는다.

콘텐츠 GPU 입력은 정확한 resolved subtree를 로컬 좌표로 만들고 자신의 바깥 회전/투명도/blend/그림자/blur만 중립화한다. 자식 스타일과 자신의 clip은 유지한다. 최종 PNG는 공통 native layer에서 상위 회전·clip과 바깥 효과를 한 번 적용한 world bounds와 covered IDs를 함께 반환한다. 캔버스는 그 bounds에 이미지를 배치하고 같은 자식의 시각 요소를 다시 그리지 않는다. 인스턴스의 긴 가상 ID는 `visuals`에만 넣으며 원문 5000개/ID 제한을 완화하거나 영속 문서에 추가하지 않는다.

개인 PTY·DB·코드·파일/Git·브라우저/창의 `WidgetRaster`는 캔버스에 보이는 동일 PNG로만 미리보기에 전달한다. `__materializedWidget`은 own body만 대체해 디자인 자식을 보존하고, 최종 `__materializedEffect`는 GPU가 처리한 전체 subtree를 대체한다. 기기/scope/원문/개인 binding revision이 바뀌면 오래된 결과를 폐기한다. 실제 개인 픽셀이 없는 live widget을 제목 placeholder로 굽고 성공한 콘텐츠 효과로 표시하지 않는다. 새 정적 내보내기 API는 이 개인 입력 배열을 받지 않는다.

사용자가 명시 연결한 외부 이미지 원본도 개인 입력이다. `MaterialPanel`은 `Content.external_revision`이 바뀔 때만 원본을 받고 Arc로 공유하며, 선택한 subtree에서 사용하는 URL만 GPU 콘텐츠 자산에 포함한다. 연결 해제 후 늦은 프레임뿐 아니라 진행 중이던 공유 PNG 게시 응답도 폐기한다. 개인 원본이 들어간 화면을 게시할 때 경고하고 `inputs.privateRuntimeContent`를 남긴다. 원본을 연결하지 않은 외부 이미지를 빈 성공 화면으로 처리하지 않는다. 이 캐시는 정적 문서 내보내기에 자동 전달하지 않는다.

텍스트는 전체 raw+Script 파생 문맥에서 폰트·상속 typography를 해석하고, 같은 Rasterizer의 실제 폰트로 줄바꿈/기준선을 계산한다. `__nativeTextLayout`은 resolved ID의 개인 visual overlay로만 전달하고 own-local 기준선을 local GPU 입력과 최종 world 합성에서 함께 사용한다. 가상 인스턴스 자식이나 계산한 줄바꿈을 원문에 저장하지 않는다.

**검토한 GPU 화면을 정적 PNG로 공유**는 현재 원문 fingerprint를 다시 확인하고 공유 자산 업로드와 일반 `effectSnapshot` 변경으로 게시한다. 업로드 중 원문이 바뀌면 문서에 적용하지 않는다. 다른 참여자의 무관한 변경은 공통 명령·서버 권한·undo 계약을 따른다. GPU 사용을 끄거나 사용할 수 없는 기기에서는 권한을 확인한 공유 PNG를 표시하며 원문과 일치/오래됨을 구분한다. fingerprint는 원문 동일성 표시이고 신뢰·서명 증명이 아니다.

공유 URL의 PNG는 기존 React가 자신의 CSS transform 안에서 사용할 수 있는 object-local 좌표다. Rust 표시용 world PNG와 별도 `local_snapshot`으로 보관해 두 번 회전하지 않는다. 새 producer는 기존 namespace v1에 `fingerprintVersion:2`, `rasterSpace:"object-local-v1"`을 덧붙이며 과거 PNG와 metadata를 다시 쓰지 않는다. v2는 missing/null parent를 정규화하고 ECMAScript 숫자·UTF-16 key 정렬을 맞춘다. 기존 웹 producer의 정확한 legacy 지문도 읽기 경로에서 허용한다. Rust DTO만으로 raw missing/null 조합을 복원할 수 없는 unversioned 불일치는 손상/stale로 단정하지 않고 **이전 지문 방식 · 재검증 필요**로 표시한다. GPU 없는 Rust fallback도 object-local PNG를 현재 상위 transform/clip과 CPU 합성해 표시한다.

내보내기는 화면 캐시를 복사하지 않는다. `wa_material::render_export`가 전달받은 인증된 자산과 전체 원문을 시간·포인터 고정값으로 새로 평가한다. 원본 `source`와 개인 시각 `objects/assets`를 분리해 반환하므로 JSON/Bundle과 SVG/PDF/HTML metadata는 원문을 유지하고, 이미지·시각 출력에는 새 파생 결과를 사용할 수 있다. 화면 미리보기 한도는 paint8, 정적 전체 출력은 paint64이며 각 콘텐츠 체인은 4개까지다. 시간·포인터 값과 출력 한도는 명시하며 이전 캐시의 성공을 최신 출력으로 표시하지 않는다.

`render_export_with_previews`는 원문과 승인된 Script 출력(`previews`), resolved paint/효과 PNG(`visuals`)를 분리한다. 원문이 5000개여도 Script의 독립 파생 예산에서 추가 결과를 표시할 수 있으며, JSON/Bundle 원본에는 실행 결과를 append하지 않는다. Shader 원본은 metadata 정책을 유지하고 표시 시에만 같은 raw ID의 frame proxy로 다룬다. `source`에는 Shader 코드와 kind를 그대로 남긴다.

GPU 실행이 실패하면 `render_saved_snapshots`는 전달받은 **이미 공유한 인증된** `/api/assets/` PNG만 정적 대체 자료로 사용한다. 개인 device widget·파일·네트워크·현재 화면 캐시는 읽지 않는다. fresh/stale/legacyUnknown, 캡처/첨부 부재와 잘못된 PNG는 경고로 구분하고 새 live 효과 통과로 표기하지 않는다. 취소한 작업은 fallback으로 계속하지 않는다. 정적 PNG는 각5MiB/1024²·최대64개·전체 자산64MiB 한도를 따른다.

## GPU와 수명

`wa-material`은 GLSL 정책·typed 변수 해석·native GPU·fingerprint·정적 materialization을 담당한다. `wa-material-worker`는 같은 배포의 별도 Rust 바이너리다. 데스크톱은 길이가 제한된 프레임 메시지로 개인 shader/texture 데이터만 전달한다. worker에 협업 bearer·기기 key·모델 키·DB 비밀·명령 경로를 넘기지 않는다. 파일/네트워크/범용 IPC API가 없다. GPU 드라이버가 요구하는 OS 자원 접근까지 차단하는 범용 sandbox를 주장하지 않으며, 제품이 고정한 worker와 유한한 Shader 계약으로 제한한다.

기존의 `void mainImage(out vec4 color, in vec2 coord)` 원문을 Naga GLSL parser·validator로 검사하고 wgpu의 native Metal/Vulkan/GLES에서 렌더한다. shader source는 8KiB·2048 tokens·128문장, custom uniforms16개, 최대1024×1024/1048576 pixels다. 반복문·배열·전처리·추가 함수·외부 uniform/resource 선언·atomic/discard를 허용하지 않는다. 입력 숫자는 f32에서도 유한해야 한다. 내부 texture·uniform binding과 상수 wrapper는 제품이 생성하며 사용자에게 임의 GPU binding을 열지 않는다.

GPU compile/draw/readback은 worker에 격리한다. 각 요청의 3초 watchdog이 응답하지 않는 프로세스 그룹을 종료하고 다음 명시 시도에서 새 worker를 만든다. native GPU readback 자체에도 2초 제한을 적용한다. 프로그램 LRU16, 활성 worker8, 대기 요청32, 메시지12MiB, 원본 자산64MiB를 제한한다. 문서/사용자/기기 scope 변경·앱 종료는 진행 중 worker를 중지한다. source가 바뀌면 화면 cache를 무효화하고 실패한 원문·공유 문서를 지우지 않는다.

## 라이브러리와 실제 검증

`wgpu 27.0.1`은 MIT/Apache-2.0·MSRV1.88, `naga 27.0.3`은 MIT/Apache-2.0·MSRV1.82다. native backend·Naga IR·GLSL parser·고정 WGSL vertex만 선택하고 WebGPU/WebGL 브라우저 feature는 사용하지 않는다. 기존 `wa-canvas`의 typed 변수·색 파서·도형/path/paint·layout과 `wa-render`의 PNG/정적 콘텐츠를 재사용한다. Rust 1.88 workspace의 실제 빌드 도구와 고정 lock에 맞춰 컴파일했다. 공식 계약은 [wgpu 27.0.1](https://docs.rs/wgpu/27.0.1/wgpu/), [Naga GLSL frontend](https://docs.rs/naga/27.0.3/naga/front/glsl/index.html)를 따른다. 라이브러리 feature 존재와 실행 통과는 구분한다.

`task test:rust -- -p wa-material`은 유한한 작성 정책·이름/크기 한도와 원문 fingerprint 변경/캡처 제외를 검사한다. `task verify:rust-material`의 [새 native GPU 결과](evidence/2026-10-22-rust-material-native.json)는 Apple M1 Max Metal에서 실제 RGBA/PNG readback, 상단 기준 좌표·시간·포인터, 콘텐츠 4단계, ellipse clip+Shader paint 합성, 화면과 독립적인 fresh export, number variable/color/boolean, GLSL 오류·재시도·종료, 응답하지 않는 개인 fixture의 3초 process-group 종료를 확인했다. `.analysis/task-runs/rust-material-20261021T195650Z.json`을 보존하며 이 native API 결과를 egui 조작·Linux GPU·모든 출력 형식의 통과로 확대하지 않는다. Linux 고정 소스 검증은 `task verify:rust-material:linux`로 별도 실행한다.

후속 [Mac world 합성 19경로](evidence/2026-10-22-rust-material-world-macos.json)는 새 고유 `verify_material` 바이너리와 worker를 임시 폴더에 고정해 실행했다. standalone Shader, own 90° 회전/투명도 한 번 적용, 상위 90° 회전+clip, 바깥 shadow 픽셀/확장 bounds, 동일 object-local 공유 PNG의 GPU 없는 재합성, 개인 widget own body+디자인 자식 보존/원문 변경 거부/정적 export 비노출, 128byte를 넘는 인스턴스 가상 자식, 원문5000+Script 파생과 worker 종료 뒤 명시 공유 PNG fallback을 실제 픽셀로 검사했다. worker/verifier/source hash를 각 보고서에 남긴다. 이 headless 결과는 egui의 실제 포인터 조작이나 물리 GPU가 다른 Linux 기기의 통과를 뜻하지 않는다.

여러 package의 `examples/verify` 충돌을 발견해 `verify_device`, `verify_material`, `verify_render`, `verify_webview`로 분리했다. 이전 결과와 실패는 지우지 않으며, 이전 바이너리 hash/검사 범위를 새 경로의 통과로 재사용하지 않는다. Linux는 현재 source archive와 read-only/nonroot/network:none 실행을 별도로 고정한다. `WA_MATERIAL_GPU_BASE=검토한_런타임_이미지 task verify:rust-material:linux`는 이미 설치한 Vulkan/Mesa만 재사용하고 제품/검증 소스·worker는 새로 빌드한다. runtime image ID·실제 package 버전·adapter와 Dockerfile을 보고서에 기록하며, Mesa llvmpipe를 물리 GPU로 표시하지 않는다.

[Linux world 합성 19경로](evidence/2026-10-22-rust-material-world-linux.json)와 [픽셀별 결과](evidence/2026-10-22-rust-material-world-linux-cases.json)는 Mesa llvmpipe LLVM15/Vulkan에서 같은 회전·clip·자식·가상 ID·Script·공유 fallback 계약을 실행한 근거다. 앞선 `.analysis/task-runs/rust-material-linux-20261021T215100Z-84098075/report.json`의 worker EOF 실패와 apt 준비 취소 원본도 보존했다. 후속 진단 stderr를 켠 실행은 통과했으나 앞선 EOF의 정확한 원인은 확정하지 않았고, 드라이버 문제 해결로 표시하지 않는다. Linux 소프트웨어 Vulkan의 성공을 Windows나 다른 물리 GPU로 확대하지 않는다.

[후속 macOS 20경로](evidence/2026-10-22-rust-material-asset-bindings-macos.json)는 1MiB를 넘는 실제 PNG 첨부를 추가했다. 인증된 바이트는 원문 검증 뒤 resolved tree에만 asset binding으로 적용한다. 큰 data URI를 공유 오브젝트의 `data`에 쓰거나 공통 명령의 1MiB 한도를 완화하지 않는다. CPU 원본과 identity GPU 결과의 실제 픽셀 일치 및 원문 불변을 확인했고 앞선 회전/clip/개인/Script/수명 계약도 다시 실행했다.

같은 큰 첨부를 포함한 [Linux 20경로](evidence/2026-10-22-rust-material-asset-bindings-linux.json)와 [개별 결과](evidence/2026-10-22-rust-material-asset-bindings-linux-cases.json)도 통과했다. [macOS 21경로](evidence/2026-10-22-rust-material-text-layout-macos.json)는 실제 폰트 줄바꿈·상속 typography·증가하는 로컬 baseline과 CPU/GPU 픽셀 일치를 추가했다. 첫 Linux 21경로의 `.analysis/task-runs/rust-material-linux-20261021T224644Z-b0f0ff30/report.json`은 실행 90초 제한으로 실패했으며 아래 최종 실행과 분리해 보존한다. Linux20 성공을 이 새 텍스트 통합의 통과로 재사용하지 않는다.

[Linux 빌드 freshness 진단](evidence/2026-10-22-rust-linux-cache-freshness.json)과 [복원한 실제 BuildKit 로그](evidence/2026-10-22-rust-linux-cache-freshness.log)는 source archive에 있는 새 필드를 이전 rlib가 없는 것으로 보고한 실패를 기록한다. 보존한 mtime와 공유 target cache의 freshness 오판이 원인이라는 해석과 실제 타입 불일치 관찰을 구분한다. 새 검증기는 target cache를 `sharing=locked`로 독점한 뒤 VM에서 workspace 제품 파일의 mtime를 올리고 빌드한다. 외부 의존성 원본을 고치거나 공유 문서 정책을 완화하지 않는다. `WA_MATERIAL_REPLAY_REPORT=.analysis/task-runs/실행/report.json task verify:rust-material:linux`는 hash를 확인한 기존 immutable image/source archive만 새 실행에 재사용하며, 현재 작업 트리를 새로 빌드했다는 증거로 표시하지 않는다.

마지막 [macOS 21경로](evidence/2026-10-22-rust-material-final-macos.json)와 [Linux 21경로](evidence/2026-10-22-rust-material-final-linux.json)·[개별 결과](evidence/2026-10-22-rust-material-final-linux-cases.json)는 decoder 입력 예산까지 반영한 새 바이너리를 사용했다. Linux는 실제 core/canvas/render/material 재컴파일과 source archive·`build.log`를 보존한다. 응답하지 않는 worker 검사는 시작 표식과 자식 PID가 실제 만들어졌고 약3초 뒤 자식도 종료됐음을 요구한다. readonly 이미지의 고정 test fixture를 사용해 `/tmp`의 실행 제한을 완화하지 않으며 fixture는 제품 배포 helper가 아니다.

Linux 최종 실행에서 렌더·폰트·fallback·자식 종료는12.82초, 동결 바이너리 hash 기록까지17.18초였다. 앞선 같은 이미지 재실행은 기능 검사가11.98초에 끝났지만 289/287MiB debug binary를 최적화하지 않은 SHA로 기록하는 과정까지79.46초가 걸렸다. 검증기의 Linux hash 기록만 고정 runtime의 streaming `sha256sum`으로 바꿨고 제품 GPU3초 제한은 유지했다. 이전90초 실패와 첫 worker EOF는 보존하며 첫 EOF의 정확한 원인은 확정하지 않았다. 최종 성공을 물리 GPU·Windows·egui 포인터 조작의 통과로 확대하지 않는다.
