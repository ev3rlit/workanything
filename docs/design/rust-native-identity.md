# Rust 조직 인증과 계정 운영

새 클라이언트는 로그인 상태·서버 URL·계정 연결·토큰 처리와 운영 UI를 Rust에서 소유한다. 기존 React/Electron 로그인은 보존한다. 조직 인증에서만 `wa-webview::auth`의 별도 incognito Wry 자식 창으로 외부 IdP 페이지를 표시한다. 제품 웹 루트를 띄워 로그인 화면을 대체하지 않으며, 인증 창에는 JavaScript IPC나 문서·기기 실행 API를 설치하지 않는다.

## 인증 경계

`AuthPrepared::prepare`는 background worker에서 기존 Rust 서버의 `/api/identity/oidc/start`를 호출한다. 새 공개 메타데이터 `issuer`, `authorizationEndpoint`, `redirectUrl`, `publicUrl`을 검증하고 HTTPS(개발 loopback만 HTTP)·콜백 origin/path·단일 state·nonce·S256 PKCE 설정에 연결을 고정한다. 서버가 생성한 HttpOnly 브라우저 쿠키만 이 인증 전용 데이터 저장소에 넣는다. 계정 연결 bearer는 서버 start 요청에만 전달한다.

`AuthHost`는 설정된 issuer/authorization origin의 제공자 화면, 정확한 state가 붙은 콜백, 콜백 이후의 단일 완료 리다이렉트만 처리한다. 완료 리다이렉트는 네비게이션 전에 가로채 기존 제품 웹 루트를 로드하지 않는다. 다른 origin·file/data URL·팝업·다운로드를 거부한다. 제공자 자체가 다른 origin의 연합 로그인으로 이동하는 구성은 허용하지 않으며 별도 신뢰 경계 확장 없이 자동 완화하지 않는다.

쿠키는 네이티브 WebView API에서만 읽는다. Rust background 작업이 단회 `/finish` 및 새 세션의 `/api/me`를 검증한 뒤 `(고정 ApiClient, Auth)` 쌍을 앱에 전달한다. IdP 서명·issuer·audience·nonce·만료 및 PKCE 교환은 기존 `openidconnect` 서버 구현이 검증한다. 네이티브 코드가 ID token을 자체 판정하거나 JWT 검증을 생략하지 않는다.

취소·로그아웃·scope 교체는 네이티브 창과 개인 쿠키 저장소를 파기한다. 새 `/api/identity/oidc/cancel`은 same-origin 및 해당 browser cookie에 속한 미완료 흐름·완료 티켓만 삭제한다. 다른 브라우저 흐름이나 기존 로그인 세션은 회수하지 않는다. 수령하지 않은 인증 결과는 폐기할 때 세션을 회수한다. 인증 토큰·쿠키·초대 비밀은 제품 설정이나 공유 문서에 저장하지 않는다.

## 계정·고정 공유 UI

`apps/rust-desktop/src/account_panel.rs`는 개인 CLI 토큰 목록·발급·회수, 서버 관리자 사용자 활성/관리자 설정, 프로젝트 멤버 권한, 이메일에 묶인 초대 발급·회수, 운영자 제한을 따르는 공개 가입 설정을 기존 API로 처리한다. 모든 HTTP와 사본 쓰기는 background channel로 수행하고 endpoint/user/canvas scope 및 epoch를 검사한다. 토큰 원문은 발급 시에만 메모리에서 가려 표시하며 복사는 명시 버튼으로만 한다. 마지막 관리자 보호, 권한 회수와 세션 무효화의 최종 판정은 서버가 맡는다.

고정 공유는 저장된 revision 게시, `expectedGeneration` CAS 갱신, 다운로드, 회수, 읽기 링크 회전을 제공한다. 링크 티켓은 URL fragment로만 공유하고 API에는 기존 `X-Snapshot-Ticket` 헤더로 보낸다. 익명 `open_public`은 링크의 서버로 새 무인증 클라이언트를 만들며 기존 계정 bearer를 보내지 않는다. native preview는 `DocumentSession`을 보유하지 않는 별도 읽기 전용 CanvasView다. 포함된 첨부만 메모리에서 사용하고 외부 URL·기기 자원·플러그인 실행은 자동으로 열지 않는다. 읽기 전용 원본과 첨부 JSON을 명시적으로 사본 저장할 수 있다. 서버의 최대 100MiB 첨부에 맞춰 snapshot 전용 API는 실제 streaming 160MiB, decode 후 첨부는 100MiB로 제한한다.

## 검증 상태

- `task test:identity`: 기존 서명·issuer/audience/nonce·만료, 브라우저 쿠키·단회 완료, 초대, CLI 토큰, 관리자 권한 회귀와 새 browser 범위 취소 검사를 실행한다.
- `task test:rust -- -p wa-webview`: 네이티브 origin·콜백 state·리플레이·제품 루트 차단 정책 단위 검사다.
- `task verify:rust-oidc`: 독립 Keycloak 26.8.1 컨테이너와 별도 authority 데이터, frozen 서버/native binary, 실제 eframe/Wry 창을 사용한다. 테스트 전용 `verification` feature에서만 제공자 DOM 입력을 자동화한다. 제품에서는 스크립트 실행 API를 노출하지 않는다.
- 2026-10-22 첫 native 실기는 제공자 입력 폼을 감지한 뒤 잘못된 암호 응답 대기 단계에서 만료했다. 뒤이어 CUA가 Mac 잠금 상태를 확인했다. 두 번째 실행은 Cargo 잠금 대기 중 실행 시간 제한을 소진했다. 두 경우 모두 **미통과**이며 Mac 잠금 해제 후 현재 소스를 다시 고정해 오류·성공·리플레이·취소·회수 전체를 재검증해야 한다. 기존 브라우저 OIDC 검증을 새 native 통과 근거로 사용하지 않는다.

[미통과 실기 기록](evidence/2026-10-22-rust-native-oidc-status.json), [첫 실행 원본 결과](evidence/2026-10-22-rust-native-oidc-failed.json). macOS 잠금을 우회하거나 기존 실행 서버·사용자 DB·외부 컨테이너를 변경하지 않았다.

계정·고정 공유는 `task verify:rust-account-panel`의 새 독립 authority에서 14개 실제 API 경로를 통과했고, 마지막 폰트 연동 소스에 대해 `task rust:test -- account_panel::tests -- --include-ignored --nocapture`로 두 단위 및 동일 실제 API 검사를 다시 통과했다. [최종 근거](evidence/2026-10-22-rust-account-panel.json)는 컴파일된 AccountPanel 소스 SHA256와 frozen 서버 binary hash를 포함하며 비밀번호·token·snapshot ticket을 제외한다. 이는 실제 HTTP·백그라운드 UI 코드·읽기 전용 preview 모델과 파일 저장 검증이다. 잠긴 Mac에서 포인터·IME로 새 계정 화면을 조작한 결과로 표현하지 않는다. 네이티브 OIDC 창 전체 성공 검증은 위 미통과 상태를 유지한다.
