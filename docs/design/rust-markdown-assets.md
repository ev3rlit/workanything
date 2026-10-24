# Rust Markdown 첨부 이미지

2026-10-22. `Content::show`의 Markdown 표시에 기존 인증 자산 캐시를 연결한다. 기존 React/Electron 소스와 실행 경로는 보존한다.

`egui_commonmark`는 상대 이미지 주소를 기본적으로 `file://`로 해석한다. 종전 Rust 경로는 `/api/assets/{id}`를 인증해서 `Content.assets`에 받아 두어도 이 캐시를 Markdown 이미지 URI에 연결하지 않았다. 원래 일반 URI 경로의 실패와 실제 이미지 텍스처 생성을 각각 회귀 테스트한다.

`markdown_assets.rs`는 이미 고정되어 있던 `pulldown-cmark 0.13.4`로 인라인·참조형 이미지를 찾고 표시본만 개인 `bytes://` URI로 바꾼다. 코드 블록·인라인 코드 속 이미지 문법은 변경하지 않는다. 공유 `Y.Text`와 원본 주소·본문은 변경하지 않는다. `egui_commonmark 0.22.0`의 보기와 기존 한국어 안내 스타일을 유지한다.

- `/api/assets/{id}`와 현재 서버 endpoint에 속한 절대 주소는 같은 인증 캐시를 사용한다. 서버의 base path, origin, 자산 ID를 확인하며 다른 설치 경로·계정정보·query·fragment를 가진 주소는 자동으로 가져오지 않는다.
- 인증 헤더·협업 token을 egui 로더에 전달하지 않는다. 외부 HTTP(S), 로컬 파일, 임의 `data:` 이미지 주소는 원문을 보존하고 지원 안내를 표시한다. 외부 이미지는 이미지 오브젝트의 기존 명시 가져오기 흐름을 사용한다.
- 사용자·서버·Content 인스턴스별 표시 URI를 구분한다. 권한 회수·사용자/endpoint 변경·원문에서 이미지 삭제·자산 generation 변경·Content 종료에서 포함 bytes와 decoded/texture 캐시를 해제한다. 회수 전에 시작한 자산 응답이 늦게 와도 캐시에 다시 넣지 않는다.
- 검증된 고정 공유/portable 미리보기에서 이미 전달받은 첨부는 별도 memory-only scope로 표시한다. 이 scope는 endpoint와 네트워크 권한이 없고, 회수된 실제 문서 scope를 다시 활성화하지 않는다.
- 기존 자산 원본 한도인 개별 20MiB·전체 64MiB·512개를 재사용한다. 래스터는 3200만 픽셀 이내에서 검사하고 SVG는 외부 파일/네트워크 해석을 끈 기존 `wa-render::Rasterizer`로 PNG를 만든다. 실패 메시지에 원래 서버 오류·개인 URL·자격증명을 넣지 않는다.
- native 렌더 계획의 공통 SVG/export 준비는 이미지 주소를 `data:`로 치환할 수 있다. Markdown widget의 파생 복사본에 한해 인증 attachment 참조를 되살려 개인 캐시를 거치게 한다. 컴포넌트 override·기하와 공유 원문을 유지한다. 이미지 decode가 끝난 뒤 실제 texture 픽셀을 native GPU group 합성에 넘기며 빈 캡처를 영구 캐시하지 않는다.
- 표시용 native widget의 hit 비활성화는 유지하되 기본 disabled alpha를 끈다. 입력 비활성화만으로 문서의 이미지·배경 색을 섞거나 부모 opacity를 중복 적용하지 않는다. 실제 GPU fixture는 녹색 원본 이미지 1024픽셀과 부모 opacity 0.5를 함께 검사한다.

재현 명령은 기존 Taskfile 진입점을 사용한다.

```sh
task rust:test -- markdown_ -- --nocapture
task verify:rust-markdown
task rust:lint:package -- -p wa-desktop
```

첫 명령의 8개 회귀가 통과했다. 명시 실행한 실제 서버/GPU 두 검사도 통과했으며 기본 테스트에서는 ignored로 구분한다. 실제 서버 검사는 기존 실행 중 서버를 건드리지 않고 현재 `target/debug/wa-server`를 개인 임시 폴더에 복사해 별도 endpoint·계정·문서·프로필로 실행한다. 비관리자 editor와 viewer가 같은 첨부를 실제 API로 받고 headless egui에서 표시하며, 원문 보존·외부 no-fetch·읽기 전용 유지·접근 회수·늦은 응답·이미지 삭제를 확인한다.

새 실행 근거:

- [실제 서버·두 Yrs 참여자·egui 이미지](../../.analysis/task-runs/rust-markdown-assets-20261022T142600Z-97200b-api.json).
- [실제 native GPU 합성](../../.analysis/task-runs/rust-markdown-assets-20261022T142600Z-97200b-gpu.json)과 [픽셀 결과](../../.analysis/task-runs/rust-markdown-assets-20261022T142600Z-97200b-gpu.png).

소스·Cargo lock·서버/test 바이너리 해시를 실행 JSON에 고정한다. `verify:rust-markdown`은 매 실행에 새 stamp 경로를 만들며 앞선 근거를 덮어쓰지 않는다. GPU 검사는 실제 offscreen GPU 제출·readback이며 OS 창의 화면 표시·포인터·IME·스크린리더를 검증한 것은 아니다. 두 독립 egui OS 창의 전체 제품 검증은 [Rust 전환 기록](rust-transition.md)의 별도 범위를 따른다.
