# 외부 콘텐츠용 Rust WebView

`wa-webview`는 egui 제품 UI 안에서 사용자가 직접 여는 웹페이지·HTML·미디어·PDF와 확장 renderer를 담당한다. 제품 UI·협업 문서·권한·로컬 실행을 WebView에 위임하지 않는다. wry0.53.5(Apache-2.0 OR MIT, upstream MSRV1.77)를 고정해 workspace Rust1.88에서 빌드한다. 필요한 `os-webview`·`protocol` feature만 사용한다.

`Content::remote(url, user_approved)`와 `Content::html(source, user_approved)`는 직접 열기 승인이 필요하다. URL은 credential 없는 HTTP(S)만 허용한다. 원격 페이지에는 IPC handler를 등록하지 않고 인증 header·파일·기기 서비스·CLI·token을 전달하지 않는다. 같은 origin의 탐색만 허용하며 새 창·자동 다운로드와 다른 scheme/origin의 탐색은 차단 이벤트로 표시한다. HTML은 opaque sandbox iframe에서 실행하고 명시적으로 연 콘텐츠의 HTTP(S) 자산·네트워크만 허용한다.

`Content::asset(MemoryAsset)`는 인증된 Rust API에서 받은 bytes를 메모리 전용 custom protocol로 제공한다. 파일 경로나 협업 token을 웹엔진에 전달하지 않는다. `Content::plugin(PluginDocument)`는 기존 package entry HTML과 `window.workAnything`의 `ready/read/patch/asset/onState`와 native 전용 `device(operation)` 계약을 연결한다. 확장 HTML은 `sandbox="allow-scripts"`의 opaque iframe, 별도 CSP, camera/microphone/geolocation/clipboard 비허용과 no-referrer로 감싼다. 외부 요청·다른 frame·worker·object·form·base 변경은 거부한다.

확장의 native IPC는 인스턴스 nonce·64KiB·초당20개·요청 ID 중복·알 수 없는 필드를 검사한다. `ready`, `read`, package 안의 `asset`, 현재 revision·쓰기 허용이 있는 `patch`와 좁은 `device` 제안을 검사한다. patch는 `PluginRequest::ProposePatch`, 기기 요청은 실행 권한 없는 `PluginRequest::Device`로 내보낸다. device는 http.get/workspace.read/code.run/db.query 형식만 제안할 수 있고 실제 권한·실행·결과 전달은 Rust 네이티브 소유자 UI가 별도 확인한다. 무제한 파일·프로세스·네트워크·token API는 없다. 호스트 UI는 대상 오브젝트·역할·manifest permission과 공통 명령 검증을 다시 적용한다. bridge 요청은 세션당4096개까지 기록하며 닫기/새 인스턴스에서 초기화한다. 큰 문서 메시지는3MiB, SDK 자산 응답은2MiB 원본까지 제한한다. 미지원 기능과 오류는 원문 보존 후 표시한다.

`WebContentHost::open(&frame, content, viewport)`를 UI thread에서 호출하고 `layout`, `zoom`, `focus`, `focus_parent`, `events`, `set_plugin_state`, `respond`를 사용한다. `plugin_state`·`plugin_asset`은 기존 SDK 응답을 만드는 도우미다. `close`와 Drop은 native child·bridge와 비영속 context를 정리한다. 한 view마다 incognito context를 만들고 기존 브라우저/협업 쿠키를 복사하지 않는다. 계정·프로젝트 변경과 로그아웃 때 부모 UI가 닫는다. Mac의 incognito는 WKWebsiteDataStore의 nonPersistentDataStore다.

Viewport는 부모 창 기준 OS 논리 좌표다. egui points에는 앱 확대가 반영되므로 UI는 `ctx.zoom_factor()`를 곱해 전달한다. rect와 clip 교집합에 child를 배치하고 숨김/가림/빈 교집합에서 native child도 숨긴다. 숨긴 child에는 focus를 주지 않으며 부모로 입력을 되돌린다. HTML/plugin wrapper는 원래 콘텐츠 영역 크기와 clip offset을 유지한다. 직접 연 원격 페이지는 교집합 viewport로 reflow하므로 부분 clip에서 원래 페이지 layout을 보존하는 기능과 구분한다. OS native child는 egui 그림 위에 놓이므로 부모가 popup/modal 가림을 `occluded`로 전달해야 한다. 자동 egui 그리기 순서 합성과 픽셀 단위 가림 판정을 제공한다는 뜻은 아니다.

macOS는 WKWebView, Windows는 설치된 WebView2, Linux는 GTK3/WebKitGTK4.1을 사용한다. Linux child는 X11에서 GTK loop를 함께 진행하며 Wayland child는 명시적으로 미지원 오류를 반환한다. 보통 Ubuntu 개발 환경에는 `pkg-config libgtk-3-dev libwebkit2gtk-4.1-dev`가 필요하다. Windows 실기는 기존 후속 범위를 유지한다. OS WebView 엔진·codec·버전별 모든 콘텐츠 재현을 보장하지 않고, native 프로그램을 OS sandbox로 격리하는 기능으로 설명하지 않는다. macOS의 clipboard 비활성 API 차이도 있어 opaque plugin의 sandbox permission 경계를 별도로 적용한다.

`task test:rust -- -p wa-webview`는 URL/동의·opaque wrapper·native IPC nonce/기능/크기/권한/revision/중복/횟수 검사를 수행한다. `task verify:rust-webview`는 실제 eframe 부모/Wry child, 자체 HTTP fixture의 두 incognito 쿠키 격리·폐기, opaque plugin SDK와 asset/proposal, DOM/localStorage/외부 fetch 거부, native zoom/clip/가림/초점 수명을 확인하는 창을 열고 자동 종료한다. 이 harness 결과는 실제 제품의 다중 사용자·IME·동영상 codec·PDF 픽셀·Linux/Windows 실기와 별도다.

공식 API: [WebViewBuilder0.53.5](https://docs.rs/wry/0.53.5/wry/struct.WebViewBuilder.html). 실제 채택 crate의 `Cargo.toml`·`src/wkwebview/mod.rs`·`src/lib.rs`도 함께 확인했다.

## 조직 인증

`auth::AuthPrepared`의 start/finish/me/cancel은 background 작업이고 `auth::AuthHost`의 cookies/layout은 UI thread에서 수행한다. IdP만 별도 incognito 창에 표시하고 제품 웹 루트와 IPC를 차단한다. 반환 세션은 endpoint에 묶이며 수령하지 않으면 회수한다. [설계·검증 경계](../../docs/design/rust-native-identity.md)를 따른다. 실제 native OIDC 실기는 현재 Mac 잠금 및 실행 대기로 미통과이며 기존 브라우저 검증으로 대체하지 않는다.

[개인 기기 요청과 명시적 결과 전달](../../docs/design/rust-extension-device.md)을 따른다. SDK의 device proposal timeout은 네이티브 검토를 위해 10분이며 문서 patch는 45초다. 이전 host의 SDK는 device를 갖지 않으므로 확장은 함수 존재를 확인해야 한다. 기존 문서 SDK/hostApiVersion 1 계약은 유지한다.
