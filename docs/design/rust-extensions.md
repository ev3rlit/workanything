# Rust 확장 패키지와 오브젝트 관리

`apps/rust-desktop/src/extension_panel.rs`는 기존 React `ExtensionManager`와 서버 `plugins.rs` 계약을 사용하는 네이티브 관리 UI다. 기존 앱·패키지 JSON·문서 pin·공통 명령 형식을 바꾸지 않는다. 설치한 라이브러리나 웹 화면을 Rust 창에서 열어 관리 UI를 대체하지 않는다.

앱의 **오브젝트 확장**에서 UTF-8 JSON을 입력하거나 파일로 읽어 ID·패키지/콘텐츠/host 버전·선언 권한·원본을 검토하고 설치를 확인한다. 설치 자체는 JavaScript나 외부 명령을 실행하지 않는다. 서버 범위 패키지 자료이므로 인증 사용자가 새 ID를 등록하며 최초 소유자만 동일 ID의 새 버전·활성·비활성·제거와 재설치를 관리한다. 다른 계정은 등록된 원본을 읽고 portable JSON을 저장할 수 있지만 소유권을 가져오거나 같은 버전 코드를 바꿀 수 없다. 같은 `packageVersion`은 불변이다.

활성 버전의 SemVer 추천은 새 오브젝트 삽입용이며 기존 오브젝트를 자동 갱신하지 않는다. 삽입은 `kind:plugin:<id>`, `contentVersion`, `data.pluginId/pluginVersion`과 defaults를 공통 CAS 명령으로 저장한다. 버전 전환은 선택한 오브젝트(선택이 없으면 캔버스의 해당 확장 전체)의 migration diff와 `expectedRevision`을 서버에서 조회한 뒤 확인해 적용한다. GUI는 `DocumentSession::execute_at_revision`으로 실제 WS 명령을 전송하고 `command_result`의 서버 ACK/거부를 기다린다. 전송 대기만으로 저장 성공이라 표시하지 않는다. 변환·직접 삽입은 문서 editor/admin 권한을 사용하며 패키지 소유 여부와 구분한다.

renderer의 payload 편집은 선언된 `document.write`와 현재 문서 role·online·저장 완료·revision의 교집합을 사용한다. `document.read` 선언과 현재 role에서 유효한 쓰기를 따로 표시한다. 기존 renderer의 자기 오브젝트 기본 상태 전달 계약을 새 프로젝트 승인 게이트로 바꾸지 않는다. 이 구현은 새로운 프로젝트별 grant를 자동 생성하거나 기존 문서 ACL을 넓히지 않는다. 파일·프로세스·네트워크 등 실제 기기 capability는 별도 개인 기기 권한이며 이 문서 관리 화면에서 부여하지 않는다.

미설치·비활성·알 수 없는 버전은 전용 renderer를 실행하지 않고 원문 JSON을 유지한다. geometry·제목·레이어·삭제와 복구는 공통 문서 권한을 따르고, 미지원 payload의 임의 변경은 서버가 거부한다. 보관된 패키지·원본 자산·SHA256를 JSON으로 내보내거나 그대로 다시 설치할 수 있다. payload 편집은 예약된 pluginId/pluginVersion과 공통 주석 값을 바꾸지 않는다. renderer는 명시 버튼으로만 기존 `WebPanel`의 opaque Wry 호스트를 열며 token·장치 capability를 전달하지 않는다.

서버의 `plugins` WebSocket 이벤트는 `SessionStatus.metadata_generation`으로 전달된다. 앱은 이 세대가 바뀌면 열린 WebPanel을 닫고 `ExtensionPanel::invalidate(ctx,api)`로 목록과 선택 오브젝트의 가용성을 다시 조회한다. 이전 세대에 시작한 비동기 응답이 회수된 renderer를 가용 상태로 되돌리지 못하도록 작업 epoch도 갱신한다. 계정·서버·캔버스 교체는 관리 상태·원본 편집·검토·요청 수신 채널을 정리한다.

## 검증

`task verify:rust-extension-panel`은 새 독립 authority binary/data와 실제 두 Rust `DocumentSession` WebSocket 참여자를 사용한다. 설치·소유·불변 버전·고정 pin·payload 변경·migration preview/동시 변경·실제 ACK·viewer 거부·개인 undo/redo·타인의 geometry 보존·제거 후 원문/삭제 undo·portable export/reinstall·원격 metadata 회수와 알 수 없는 중첩 payload를 검사한다. 자격 증명이나 개인 프로필 원문은 근거에 넣지 않는다. 기존 서버·사용자 데이터·외부 checkout을 사용하거나 변경하지 않는다.

새 관리 화면의 pointer/IME 실기는 Mac 잠금 상태에서 수행하지 못했다. API·WS·문서 모델 검증을 네이티브 포인터 실기 통과로 표현하지 않는다. Wry renderer의 네이티브 격리 검증과 관리 화면의 lifecycle 검증은 별도 근거이며 과거 React 브라우저 검증을 새 UI 통과로 재사용하지 않는다.

[새 실제17경로 결과](evidence/2026-10-22-rust-extension-panel.json)는 컴파일된 새 관리 패널 소스와 frozen authority binary의 SHA256를 포함한다. `task verify:rust-extension-panel`로 실행한 결과이며, 기존 React 확장 테스트를 새 구조 증거로 재사용하지 않았다. 앞선 첫 실행은 공통 코어가 추가하는 기본 review namespace를 원문 비교의 기대값에 누락해 마지막 비교에서 실패했고, 코어의 정규화 계약에 맞춰 검증을 수정한 뒤 전체를 재실행했다.
