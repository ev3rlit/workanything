# Rust 외부 콘텐츠와 확장 renderer

2026-10-22의 [wa-webview 구현](../../crates/wa-webview/README.md)은 egui의 제품 UI에서 사용자가 직접 여는 웹페이지·HTML·첨부 미디어/PDF·기존 확장 renderer를 위한 OS WebView다. 기존 React 앱을 새 제품 화면으로 사용하지 않는다. wry0.53.5를 고정하고 필요한 feature와 플랫폼 의존성만 사용한다.

[실제 native harness 결과](evidence/2026-10-22-rust-webview.json)는 macOS aarch64에서 eframe 부모/WKWebView child3개·두 독립 비영속 쿠키 저장소·opaque plugin의 기존 SDK와 package 자산·문서 변경 proposal·DOM/localStorage/네트워크 거부·zoom/clip/가림/초점 수명·새 context의 cookie 부재를3.1초에 통과한 실행이다. `task verify:rust-webview`로 자체 창·자체 HTTP fixture만 실행하고 자동 종료한다. 원본 `.analysis/task-runs/rust-webview-20261021T182759Z.json`을 보존했다. 실제 제품 UI·다중 참여자·IME·픽셀·동영상 codec/PDF·Linux/Windows 실행의 통과로 확대하지 않는다.

[소스·binary 식별 후속](evidence/2026-10-22-rust-webview-source.json)은 Rust1.88·wry0.53.5·컴파일에 포함한 소스 해시와 관측한 실행 파일 해시를 함께 기록한 별도3.355초 통과다. 이전 결과를 덮어쓰지 않으며, 이 snapshot 이후의 제품 WebPanel·서버 CAS 연결은 별도 검증한다.

[제품 WebPanel](../../apps/rust-desktop/src/web_panel.rs)은 명시적 열기와 Rust `DocumentSession`을 연결한다. 인증 첨부와 plugin resolve는 부모의 background job이 기존 `ApiClient`로 읽고 bytes/검증 결과만 전달한다. 계정·endpoint·canvas·오브젝트 binding과 현재 역할을 유지하며, 확장은 현재 package/schema/UTF-8·manifest document.write·online/pending/revision을 검사한다. 문서 IPC는 해당 확장의 data 변경 proposal을 공통 문서 명령으로 처리한다. 추가된 device IPC도 좁은 개인 동작의 검토 제안이며 무제한 실행·다른 오브젝트 ID 변경·기기 키 전달 API는 아니다. 실제 기기 grant/실행/결과 전달은 별도 Rust 소유자 확인을 거친다. 로그아웃·문서 닫기로 session이 없어지는 경로는 부모 UI가 WebPanel.close를 호출한다.

네이티브 child는 egui와 별도 OS surface이므로 popup/modal이 가리면 child도 숨기고 입력을 부모로 돌려야 한다. HTML/plugin은 clip offset을 유지하며 직접 연 원격 페이지는 보이는 viewport로 reflow한다. Linux는 GTK3/WebKitGTK4.1과 X11 child를 지원하고 Wayland child는 명시 미지원으로 표시한다. Windows 실기는 기존 후속 상태를 유지한다. 이런 경계와 기능 API·비밀 분리·CSP·IPC 한도는 crate README에서 구분한다.

2026-10-22의 [확장 개인 기기 검토](rust-extension-device.md)는 별도 실제 API 근거를 갖는다. 위 native harness는 그 추가 전 소스의 실행이므로 새 device IPC를 창에서 조작해 통과한 증거로 재사용하지 않는다.
