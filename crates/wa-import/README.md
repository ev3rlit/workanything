# Rust 데이터 변환

HTML5 정제와 CSS 자산 참조 수집, CDP로 측정한 HTML/SVG의 편집 레이어 변환, Figma REST/선택 레이어 JSON을 담당한다. 파일·네트워크·인증·Chromium 프로세스를 직접 소유하지 않는다. 이를 기기 실행 서비스가 수행하고, UI가 검토한 결과를 기존 공통 명령으로 게시한다.

`prepare_html`, `prepare_css` → `PreparedHtml`의 명시 자산 참조를 기기에서 해결한 뒤 `LayoutSnapshot` → `layout`을 호출한다. `figma`는 JSON 데이터를 변환한다. 기존 모델의 절대좌표·부모 ID·본문·typed data와 protocol/schema1을 유지한다.

`scraper 0.24.0`(ISC, Servo html5ever), `cssparser 0.35.0`(MPL-2.0)을 파싱에 활용하며 SVG는 공통 `wa-canvas`를 재사용한다. 원본 script·이벤트·로그인 정보는 정적 측정에서 실행하지 않는다. Chromium의 DOM 측정·실행은 별도 기기 host의 책임이다.

사용법·지원 범위·원본/비밀/자산 수명·실제 검증은 [설계 기록](../../docs/design/rust-imports.md)에 있다. `task test:rust -- -p wa-import`와 `task verify:rust-device`로 각각 코어와 실제 기기·Chromium 경로를 검사한다. 기존 앱 소스나 과거 검증을 새 구현의 통과로 재사용하지 않는다.
