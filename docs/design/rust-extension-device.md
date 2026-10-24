# 확장의 개인 기기 요청과 네이티브 승인

`wa-webview`의 native SDK는 기존 document SDK를 보존하고 `workAnything.device(operation)`을 추가한다. 이는 실행 API가 아니라 좁은 요청 제안이다. nonce·opaque source/origin·64KiB·중복/횟수 제한과 operation schema를 먼저 검사한다. 지원 제안은 `http.get`, `workspace.read`, `code.run`, `db.query`뿐이다. 임의 shell 명령·파일 쓰기·token 조회·unknown fields는 제공하지 않는다. document readOnly 상태에서도 개인 동작을 제안할 수 있으나 문서 쓰기 권한은 늘어나지 않는다.

Rust `WebPanel`이 현재 계정/authority 소유의 `DeviceClient`에 연결한다. 기기가 없으면 DEVICE_REQUIRED로 거부한다. 별도 네이티브 검토 창이 열린 동안 iframe child를 숨겨 그 위에 입력을 가리지 못하게 한다. 이 창의 operation·개인 ID·응답은 공유 문서나 renderer state에 자동 저장하지 않는다.

1. 사용자가 네이티브 화면에서 정확한 URL/headers 또는 상대 파일·개인 workspace ID·DB connection ID·기존 code preview ID를 확인·보충한다. `code.run`은 실행 전 기존 private preview GET으로 고정된 source·language·workspace·sourceRevision·digest·인터프리터를 표시한다. 코드 실행은 OS sandbox가 아님을 명시한다.
2. 별도 확인으로 개인 grant를 만든다. 이 단계는 자원을 실행하지 않는다. 실제 package ID/version/SHA256, operation requestDigest, grant 수명을 표시한다.
3. 그 지문을 확인한 뒤 별도 명시 실행으로 현재 소유자의 기기 서비스에 run을 보낸다. `code.run`은 이미 검토한 private preview만, `db.query`는 개인 연결의 실제 읽기 전용 드라이버만 사용한다. 아직 결과를 iframe에 전달하지 않는다.
4. 소유자가 native 개인 결과를 검토하고 **검토한 결과만 확장에 전달**을 명시적으로 선택한다. 이때만 원래 요청에 결과를 응답하고 grant를 회수한다. document.write가 있는 확장은 전달받은 내용을 문서에 쓸 수 있음을 표시한다. 이를 원하지 않으면 거부·회수하여 결과를 넘기지 않는다.

응답은 동작별 데이터 필드만 골라 반환한다. 기기 key·Auth token·grant/connection/workspace/preview ID·실행 interpreter 설정을 반환하지 않는다. workspace 결과는 content/encoding/SHA256, DB는 columns/rows/limits 결과, 코드 실행은 상태·출력·종료 코드·시간, HTTP는 상태·본문·타입·한도 정보를 사용한다. 응답은 최대 2MiB이고 native 개인 미리보기는 앞부분과 명시적 전체 복사를 제공한다. 요청한 프로그램의 출력 자체에 개인정보가 있으면 소유자가 결과 전달 여부를 결정한다.

서버의 grant는 owner/canvas/device/object·package hash·contentVersion·operation digest에 묶인 메모리 상태다. 10분 후 만료하고 package 가용성/권한을 실행 중 재확인한다. grant 발급/실행은 document editor/admin 권한과 별개이며 다른 사용자의 기기 권한을 받지 않는다. native 창·scope·host가 닫히거나 device가 바뀌면 승인 대기를 버리고 기존 grant를 DELETE한다. 비동기 grant 응답이 늦게 와도 소유 Lease가 회수한다. 진행 중 코드/DB 등의 취소는 기존 기기 서비스의 실제 취소 경로를 사용한다. 결과 전달 전까지 문서 변경이 없으며 문서에 쓰려면 기존 role·manifest·revision/CAS를 그대로 통과해야 한다.

## 앱에서 실행

[device-review-v1.json](../../crates/wa-server/tests/fixtures/device-review-v1.json)을 오브젝트 확장 창에서 설치하고 해당 버전의 오브젝트를 삽입한 뒤 격리 renderer를 명시적으로 연다. 내 기기 연결에서 실제 workspace·DB 연결 또는 코드 실행 preview를 먼저 준비한다. 예제의 버튼이 제안한 요청은 네이티브 창에서 개인 ID를 보충해 검토한다. 예제는 document.read만 선언하고 결과를 자동 게시하지 않는다. 이전 React SDK에는 device가 없으므로 함수 유무를 확인하여 Rust native 호스트 필요 안내를 표시한다. 기존 패키지·문서·기본 SDK 계약은 유지한다.

## 검증과 한계

[현재 실제17경로 결과](evidence/2026-10-22-rust-extension-device-bridge.json)는 새 독립 authority·viewer 소유 기기 서비스·실제 로컬 HTTP·파일·SQLite·Python을 사용한 native 승인 상태 및 background API 검증이다. grant 전/실행 전 HTTP 요청 수가 0이며 코드가 preview 상태임을 관찰했고, 실행 후에도 3차 전달 확인 전 reply가 없음을 확인했다. close는 20초 코드의 자연 종료를 기다리지 않고 5초 안에 cancelled로 만들었다. 문서 state/revision 불변, viewer의 문서 변경 403과 개인 실행 허용, 응답의 개인 설정 배제, host close와 grant 회수를 검사했다. [앞선 실행](evidence/2026-10-22-rust-extension-device-bridge-initial.json)도 보존한다.

`wa-webview` 8개 정책 단위와 opt-in verification example 컴파일도 통과했다. 이 결과는 잠긴 Mac의 실제 iframe 버튼→포인터→native 승인 창→iframe 표시를 조작한 증거가 아니다. 해당 GUI 경로와 새 SDK의 OS WebView 실기는 잠금 해제 후 현재 소스를 고정해 재검증해야 한다. 추가 전 native Wry harness나 기존 React 증거로 이를 대신하지 않는다. 코드/DB 드라이버·device backend의 독립 취소 실기는 각각의 별도 근거와 범위를 따른다.
