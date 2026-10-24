# Rust 정적 출력 확인

2026-10-22의 [새 실행 결과](../../design/evidence/2026-10-22-rust-render.json)에서 보관한 원본 4장이다. [이미지·출력 계약](../../design/rust-images-exports.md)을 따른다. egui 앱 화면을 조작한 캡처가 아니라 Rust renderer가 생성한 독립 HTML을 Chromium에서 렌더링한 screenshot과 발표 PDF를 `pdftoppm`으로 변환한 결과다.

| 파일 | 확인한 내용 |
| --- | --- |
| [CSS HTML](canvas.html.png) | 2개 프레임의 한글·영문, 위치·배경·텍스트 대비 |
| [Tailwind HTML](canvas-tailwind.html.png) | CSS 출력과 동일한 screenshot 바이트. 실제 CSS arbitrary utility 규칙으로 렌더링 |
| [PDF 1페이지](slide-1.png) | 선택한 첫 프레임의 한글·영문과 배경 |
| [PDF 2페이지](slide-2.png) | 두 번째 프레임의 순서·텍스트·배경 |

처음 관찰한 HTML의 같은 글자·배경색 실패는 원시 실행 폴더에 별도로 남겼다. 위 파일은 수정 후 다시 만든 결과이며 resize·crop·색상 변경 없이 복사했다. [manifest](manifest.json)에 원본 경로·크기·SHA-256을 기록했다. PDF의 2페이지 수와 출력 포맷 검사는 별도 실행 assertion이며 screenshot 자체만으로 공동 편집·저장·native 앱 입력을 입증하지 않는다.
