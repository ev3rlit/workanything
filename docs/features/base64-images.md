# Base64 이미지 입력과 첨부 저장

2026-11-16. React 웹·Electron·CLI의 이미지 오브젝트 입력을 구현했다. 로컬 프로젝트 전체 인수나 설치 앱 업데이트를 완료했다는 뜻은 아니다. [.wa 저장 계약](local-project-files/implementation.md)과 [개인 작업 계약](../design/react-personal-workspace.md)을 유지한다.

## 지원 범위와 흐름

`kind: "image"`의 `data.url`에 `data:image/png;base64,...`, `data:image/jpeg;base64,...`, `data:image/webp;base64,...`를 입력할 수 있다. URL 입력란 붙여넣기, 공통 CLI `object create`·`object patch`·`apply`, 초기 캔버스 오브젝트, 가져오기와 복제에서 새 이미지 입력을 첨부로 저장한다. CLI 명령·프로토콜·revision·idempotency 형식은 바꾸지 않았다. CLI는 선택한 저장 owner에 요청하며 SQLite writer를 추가하지 않는다.

1. Base64 형식·패딩, 디코딩 바이트 수와 실제 이미지 형식을 검사한다.
2. PNG/JPEG/WebP 디코더로 원문과 치수를 검사한다. MIME만 바꾼 데이터나 손상 파일은 거부한다.
3. 현재 문서의 첨부 저장소에 바이트를 넣는다. 브라우저 개인 작업은 IndexedDB, Electron 개인 작업은 개인 owner, 열린 `.wa`는 해당 파일의 `personal_assets`·SHA-256, 팀은 해당 프로젝트의 `assets`를 사용한다.
4. `data.url`과 동일 원문을 가리키는 `imageSize.sourceUrl`, `imageView.sourceUrl`을 첨부 참조로 바꾼 뒤 문서를 변경한다. 같은 이미지 데이터 안에서 정확히 같은 원문을 가리키는 참조도 함께 바꿔 크롭·주석 원본 식별을 보존한다. 다른 원본을 가리키는 메타데이터는 각각 검증·저장하며 임의로 같은 이미지로 합치지 않는다.
5. 기존 첨부 해석기를 통해 화면에 표시한다. 개인 첨부 읽기에는 문서의 프로젝트 세션을 고정해 같은 ID의 파일 사본과 섞이지 않게 한다.

새 Base64를 Yjs/Yrs에 먼저 넣고 나중에 지우는 방식은 쓰지 않는다. 삭제된 CRDT 항목·동기화·이력·명령 receipt에도 큰 문자열이 남을 수 있기 때문이다. 명령 receipt는 기존처럼 원래 요청의 digest와 정규화된 결과를 저장한다.

## 형식과 한도

| 검사 | 정책 |
| --- | --- |
| Data URL | `data:image/{png,jpeg,webp};base64,` + 표준 Base64. 추가 MIME 매개변수·공백·URL-safe Base64는 지원하지 않음 |
| 파일 크기 | 디코딩 후 1바이트 이상, 최대 8MiB |
| 치수 | 가로·세로 각각 최대 8,192, 전체 최대 16,000,000픽셀 |
| Rust 디코더 | 기존 `image 0.25.10`의 PNG/JPEG/WebP feature, 할당 한도 128MiB |
| 제외 | SVG, GIF, 비이미지 Data URL, MIME 불일치, 손상·과도한 크기 |

기존 `media::inspect`의 8MiB·픽셀·치수 정책과 `base64 0.22`·`data-url 0.3.2`·`image`를 재사용했다. 새 의존성과 범용 파서는 추가하지 않았다. 웹은 표준 `atob`/`btoa`의 정규 인코딩 왕복, 파일 시그니처와 `createImageBitmap`을 사용하고, 서버에 저장할 때 Rust로 다시 검사한다. 브라우저의 내부 디코딩 메모리를 Rust 할당 한도와 같은 방식으로 제어한다고 주장하지 않는다.

기존 일반 첨부의 16MiB 한도와 HTTP 요청·WebSocket 전체 크기 한도는 별개다. 여러 이미지나 중복 원문을 한 요청에 실으면 전송 전체 한도에 먼저 걸릴 수 있다. 큰 입력은 명령을 적절히 나누거나 기존 파일 첨부 기능을 사용한다. SVG 파일·벡터 가져오기 등 기존의 별도 기능 전체를 제거한 것은 아니다.

## 기존 문서 표시와 보존

공유 `safeUrl`은 계속 HTTP(S)·개인 첨부만 허용한다. 이미지 오브젝트만 별도 경계에서 Base64를 검사·디코딩하고, 임시 Blob URL을 사용한다. 링크·iframe·동영상 등에 `data:` 허용을 확대하지 않는다. Blob URL은 소스 변경·해제 때 반환한다.

기존 Base64를 열거나 표시하는 동작은 첨부 업로드·문서 이행을 하지 않는다. 원본 치수도 메모리에만 관찰하고 Base64를 포함한 `imageSize` 자동 쓰기를 하지 않는다. 읽기 전용 파일에서도 표시한다. 같은 기존 원문을 그대로 포함한 일반 편집은 자동 변환하지 않으며, 새 입력·명시적인 가져오기/복제는 첨부 저장 대상이다. 기존 파일의 일괄 변환은 제공하지 않는다.

## 실패·재시도·권한

- 개인/`.wa`와 팀 공통 명령은 권한·파일 세션·receipt·revision 검사 후, 첨부와 문서·이벤트·receipt를 같은 SQLite 트랜잭션에서 저장한다. 잘못된 다른 operation이나 디스크 쓰기 실패도 전체 rollback한다. 동일 키·동일 요청 재시도는 기존 첨부 참조를 반환한다. 동일 키의 다른 요청과 stale revision은 기존 충돌 정책대로 거절한다.
- 팀 첨부의 정본은 기존 SQLite 바이트다. 공통 명령은 이를 원자적으로 저장하며, 선택 S3 미러는 기존 읽기 시 backfill 경로를 사용한다. 명령 성공은 S3 선행 업로드 성공을 의미하지 않는다. 일반 GUI 업로드의 S3 정책은 기존 API를 따른다.
- GUI는 업로드 성공 전 문서를 바꾸지 않는다. 업로드 중 원본 오브젝트·편집 권한·세션 수명이 바뀌면 적용을 거절한다. 업로드가 성공한 후 적용이 취소되면 참조되지 않은 첨부가 남을 수 있으며, 기존 undo/참조를 위해 이를 자동 삭제하지 않는다. `.wa`의 도달성 기반 첨부 정리는 기존 후속 범위다.
- 새 Base64를 직접 넣은 CRDT 업데이트는 서버가 거부하고 공통 명령/이미지 입력을 안내한다. 이미 저장된 Base64를 그대로 읽거나 보존하는 업데이트는 허용한다. 기존 이미지의 삭제/교체 undo는 실제 편집 때만 남긴 원문 해시로 허용한다. 원문을 기록에 복제하지 않으며 `.wa`에서는 이 기록도 파일 세션별 기기 private 영역에 둔다. 서버의 기존 이력 복원은 권한·확인 계약을 따른다. 개인 파일 이미지를 팀 서버로 자동 보내지 않는다.
- 이미지 변경은 기존 사용자별 undo 계약을 따른다. 개인/팀 첨부의 HTTP(S) 인증 경계와 읽기 전용 권한은 유지한다.

## 참고한 원자료와 차이

[레퍼런스 안내](../../reference/README.md)에 고정된 실제 소스를 읽었다. 코드·자산은 복사하지 않았다.

- FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`: `crates/engine/src/lib.rs`의 `Session::execute`, 공통 명령·실패 보존 경계. WorkAnything은 Yrs와 저장 owner 트랜잭션에 적용한다.
- Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`: `crates/desigma-engine/src/edit.rs`의 transaction cancel/commit와 단일 undo. 비동기 첨부를 문서 편집 전에 완료하고 하나의 편집으로 반영하는 데 참고했다.
- OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`: `crates/op-editor-core/src/image_aspect.rs`의 원본 치수·크롭 비율 구분. WorkAnything의 기존 `imageSize`·`imageView` 참조 의미를 유지했다.

위 내용은 소스 비교이며 레퍼런스 앱 실행 인수가 아니다.

## 실행 검증

실행 명령은 `task test:server`, `task test:web`, `task lint:web`, `task build:services`, `task build:web`, `task test:base64-images:ui`다. UI 태스크는 준비된 production 웹과 debug Rust를 source Electron에서 사용한다. native 파일 선택 결과는 stub하고 실제 renderer·Rust owner·디스크·CLI를 사용한다. 선택 환경변수 `WA_BASE64_LEGACY_FILE`은 사용자 파일을 읽기 전용 SQLite backup으로 복사해 사본에서만 검사한다.

구체적인 실행 결과·화면과 미실행 범위는 [최종 인수 기록](../screenshots/base64-images-2026-11-16/README.md)에 있다. 서버 112개·웹 510개, 실제 Electron/Chromium 8개 흐름과 공통 협업 E2E를 통과했다. 설치·업데이트·패키징·배포·commit·push는 하지 않았다.

### 후속 설치 앱 확인 — 2026-11-16

사용자의 별도 설치 요청으로 `task desktop:install`을 실행했다. `/Applications/WorkAnything.app`의 release 서버/CLI·웹 해시를 확인하고, 실제 설치 앱의 별도 프로필에서 읽기 전용 사본의 기존 이미지 6개를 native UI로 직접 확인했다. 원본·사본 파일 해시는 검사 전후 동일했다. [설치 및 화면 검증 기록](../screenshots/base64-images-2026-11-16/installed.md). 앞 절의 설치 미실행 설명은 최초 개발 인수 당시의 경계이며, 이 후속 검사가 macOS 설치 앱의 기존 Base64 표시 범위를 추가 확인한다.
