# Native finite materials

GLSL `mainImage`를 Naga로 검증하고 별도 `wa-material-worker`의 wgpu Metal/Vulkan/GLES에서 렌더한다. 기존 JavaScript worker·WebView를 시작하지 않는다. 공유 Shader source·typed uniform/variable 계약을 유지하고 개인 시간·포인터·GPU frame·프로세스 수명을 분리한다.

`Host::new(sibling_worker_path)` → `render(&RenderRequest,&AtomicBool)`로 PNG를 받고 `shutdown()`으로 즉시 worker를 회수한다. 활성8/대기32/프로그램16/3초 deadline, source8KiB/uniform16/4chain/1024²를 검사한다. `render_object`는 preview8paint, `render_export`는 cache와 독립적으로 전체64paint를 처리하며 원문과 파생 이미지/자산을 별도 반환한다. 호출자는 인증된 자산 bytes를 제공하며 crate는 URL을 fetch하거나 사용자 경로를 열지 않는다.

실제 GPU pixel 검증은 `task verify:rust-material`, Linux는 `task verify:rust-material:linux`다. 코어 검사는 `task test:rust -- -p wa-material`이다. [UI·정책·라이브러리·근거](../../docs/design/rust-materials.md)를 함께 확인한다.
