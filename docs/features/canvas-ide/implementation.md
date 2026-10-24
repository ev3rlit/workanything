# 캔버스 IDE 관리형 파일·정적 런타임 구현

작성일: 2026-10-24. [명세](README.md)·[작업 목록](TODO.md)을 구현한 현재 경로의 기록이다. 전체 IDE 완료나 별도 환경 셀프호스팅 통과 기록은 아니다. 도킹은 [별도 피처](../docking-layout/README.md)로 관리한다.

## 현재 범위와 선택

첫 경로는 게임 종류에 독립적인 관리형 UTF-8 HTML/CSS/JavaScript 프로젝트다. 로그인 없는 개인 파일 저장과 기존 팀 문서 저장을 사용한다. 브라우저에서 파일을 가져오면 명시적인 관리형 사본이 되며 원래 디스크 파일을 바꾸지 않는다. Electron의 production 개인 owner·파일/CSV 편집·종료 후 재열기는 새 셸 검사로 확인했고 정적 실행·팀 도킹·OS IME는 별도 항목이다. TypeScript/React 빌드·언어 서버·디버거·checkout 반영은 아직 이 프로필에 포함되지 않는다.

기존 코어는 `objects` 외 CRDT root를 거부하고, 서버·개인 owner·내보내기·CLI도 이 계약을 사용한다. 따라서 새 비공식 writer나 두 번째 파일 저장소를 만들지 않고 세 내장 종류를 추가했다.

| 대상 | 정본·식별 | 보기·실행과의 경계 |
| --- | --- | --- |
| `ide-project` | 기존 canvas 안의 stable object ID, `data.ide` v1 | 관리형 source 선언, entry ID→file ID/profile ID, `web-static` v1과 lock file ID. 기기 경로·환경·실행 키 없음 |
| `ide-file` | stable object ID, `data.ideFile`, 단 하나의 `Object.text` Y.Text | 상대 경로·MIME·UTF-8 또는 저장된 첨부 참조. 파일 정본은 캔버스 렌더 목록에서 숨김 |
| `ide-view` | 보기 object ID, `data.ideView` | project/file/entry ID만 참조. 코드·문서·CSV/JSON 표·실행 보기가 본문 사본을 만들지 않음 |
| 입력 snapshot | SHA-256, project/entry/profile version/lock ID와 파일 목록·원문·첨부 바이트 digest | 동기적으로 입력을 고정하고 async 해시 중 변경되면 거부. 실행 호스트도 파일 digest와 전체 snapshot ID를 재계산 |
| 실행 세션 | 개인 React 상태, host run ID·임시 자원 capability·메시지 nonce | 공유 Yjs·내보내기에 넣지 않음. 연결 키는 서버/계정 범위의 sessionStorage에만 보관 |

Rust `wa-core/src/canvas_ide.rs`는 정확한 namespace·버전·필드·안전 상대경로·MIME·중복 활성 경로·대상 프로젝트를 검사한다. 절대 경로, `.`/`..`, 빈 구간, 역슬래시, 제어문자, `%?:#`는 거부한다. 파일당 UTF-8 1,000,000바이트, 문서 5,000 objects·16MiB의 기존 제한을 유지한다. 바이너리는 기존 첨부 저장을 사용한다. UI 가져오기의 첨부 제한과 정적 실행의 자산당 1,000,000바이트 제한은 다르며, 실행 한도를 넘으면 자산명을 포함해 실패한다.

이름 변경·이동은 file ID를 유지한다. 소스의 상대 import는 자동으로 바꾸지 않으며 누락 자원은 실행 진단으로 표시한다. 삭제는 `deleted` tombstone으로 원문과 보기 참조를 보존하고 복원한다. 같은 경로가 재사용되었다면 복원을 거부해 이름 충돌을 조용히 덮어쓰지 않는다. 실제 누락 참조는 깨진 보기로 남기고, 존재하는 다른 프로젝트의 파일을 연결하는 경우는 거부한다. 알 수 없는 버전은 임의 초기화하지 않고 읽기 실패 상태로 보존한다.

현재 프로젝트의 관리형 파일 집합은 **그 프로젝트 object를 소유하는 하나의 canvas 문서**에 있다. 여러 canvas에 걸친 하나의 파일 저장소는 아직 제공하지 않는다. 연결된 checkout의 기존 기기 file API는 별도 정본이다. IDE에는 자동 양방향 동기화·checkout 전환·덮어쓰기 기능을 제공하지 않으며, 향후 import/검토/명시 반영을 별도 명령으로 연결해야 한다. 이 제한을 두 정본의 동기화 완료로 해석하지 않는다.

## 기존 구현에서 재사용한 것

| 원자료 | 확인·선택한 부분 | 그대로 사용하지 않은 부분 |
| --- | --- | --- |
| `document.ts`, `content.tsx` | objects 아래 Y.Text, 사용자 UndoManager, CodeMirror 6·y-codemirror, IME·presence·IndexedDB/개인 owner 저장 | 보기마다 독립 텍스트 상태를 만들지 않음 |
| `wa-core/src/lib.rs`, `wa-server/src/store.rs`, `personal_owner.rs` | UTF-16 text 명령, expectedRevision/idempotency, 권한→후보 검증→원자 저장→event, 기존 CLI apply | 별도 SQLite writer·별도 IDE 인증 서버를 만들지 않음 |
| `dataObjects.ts`, Papa Parse 5.7.0 | 검증된 CSV 구문 처리 | 기존 독립 table import는 원문 재직렬화·행 ID 재생성이므로 파일 표의 정본으로 사용하지 않음 |
| `runtime.rs` | 연결 root 안 상대경로 읽기·SHA CAS·원자 쓰기의 기존 checkout 경계 확인 | 관리형 파일을 해당 디스크 파일과 자동 동기화하지 않음 |
| `assets.rs`, `personalStore.ts`, `importExport.ts` | 기존 첨부·사본·내보내기의 저장된 자산 참조 | 실행 코드에 앱 인증·전체 첨부 API를 전달하지 않음 |
| Progressive renderer | opaque sandbox·메시지 source/nonce 확인 패턴 | JSON catalog renderer를 임의 JavaScript 실행기로 바꾸지 않음 |

[고정 reference 안내](../../../reference/README.md)를 따라 FigCraft `594dc8c6`의 `crates/doc/src/node.rs`, Desigma `db4a3cdc`의 `crates/desigma-doc/src/node.rs`, OpenPencil `d155cd08`의 `crates/op-editor-core/src/state.rs`를 비교했다. stable 정본과 layout/selection/viewport, 저장 generation 분리가 참고점이다. 그 소스를 복사하거나 세 앱을 새로 실행한 것은 아니다.

## 텍스트·표·충돌

코드/문서 보기는 canonical file Y.Text에 직접 연결한다. 저장 상태는 기존 문서의 기기 저장과 팀 서버 반영을 나눠 표시한다. 독립 코드 블록과 달리 파일 경로·file ID·본문 SHA revision을 표시한다. 같은 파일의 여러 보기가 문서 undo를 공유한다.

IDE 파일의 로컬 CodeMirror 입력은 UTF-8 한도를 넘으면 기존 정본을 바꾸지 않고 오류를 표시한다. remote Yjs 연산은 필터에서 잘라내지 않아 정본과 보기가 갈라지지 않는다. 한도 초과 복구파일도 탐색·원문 내보내기를 유지하고 수정해 유효 상태로 돌아올 수 있다. 이미 보관된 원문을 크기 검사 때문에 조용히 숨기거나 초기화하지 않는다.

CSV 표는 Papa Parse 결과와 원문 토큰 범위를 대조한다. 셀의 lexeme만 최소 splice하여 BOM·인용·구분자·빈 줄·기존 CRLF를 유지한다. 편집 시작 후 원문이 바뀌면 exact source CAS가 쓰기를 거부하고 초안을 남긴다. 잘못된 CSV는 원문을 초기화하지 않는다. JSON은 단순 값의 객체 배열만 표로 지원하며 적용 시 들여쓰기를 정리한다고 UI에 표시한다. 중첩 객체나 잘못된 JSON은 원문에서 수정한다.

예를 들어 다른 사용자가 행을 삽입한 뒤 옛 2행 셀을 적용해도 최신 2행을 덮어쓰지 않는다. 오프라인 동시 text 연산은 Yjs로 수렴하며, CSV 의미의 충돌은 다시 파싱한 결과에서 표시한다. 신규 키보드 줄바꿈을 파일별 CRLF로 통일하는 정책은 아직 없다. 기존 CRLF 보존과 새 입력의 줄바꿈 정책은 구분한다.

검색 결과는 file ID·line·column·검색 당시 원문을 보관한다. 원문이 바뀌면 오래된 결과로 표시한다. 실행 진단도 해당 snapshot 원문과 현재 원문을 비교한 뒤 이동하며, 오래된 진단을 현재 파일의 다른 위치로 조용히 이동하지 않는다.

## 실제 정적 웹 실행

`apps/ide-host`는 업로드한 snapshot 바이트만 메모리에 제공하는 opt-in Node 호스트다. 디스크 checkout 읽기, shell, package scripts, 네이티브 실행 기능은 없다. 설치된 esbuild 0.25.12의 transform API로 JS/CSS 구문을 검사하고 사용자 코드는 브라우저에서 실행한다. 따라서 이 프로필에 기존 네이티브 기기 권한을 부여하거나 권한을 우회하는 fallback은 없다. Node 빌드 프로필은 기존 기기 승인/해제와 연결할 후속 범위다.

앱은 `http://127.0.0.1:PORT`, 실행은 `http://localhost:PORT`로 제한한다. 포트만 바꾸는 방식에 의존하지 않고 host와 쿠키 범위를 분리한다. iframe은 `allow-scripts`만 허용하는 opaque origin이며 같은 origin 권한·Node/preload·앱 token을 받지 않는다. CSP는 일반 모듈·fetch·이미지 등을 snapshot capability 경로로 제한하고 worker·중첩 frame·폼·기기 API를 차단한다. **CSP는 iframe 자신의 외부 주소 이동을 막지 못하며 실제 외부 요청 도달을 독립 리뷰에서 재현했다.** 따라서 현재 정적 프로필은 신뢰한 코드용이며 실행 전 외부 이동·네트워크 요청을 명시적으로 허용해야 한다. 이는 완전한 네트워크 격리가 아니며 RUN-03은 미완료다. 전체 outbound 차단은 BrowserHost 등 브라우저 네트워크 제어와 통합할 후속 범위다.

프로젝트별 storage/cookie·앱 DOM 접근은 sandbox가 차단한다. 운영자 키를 요구하는 자원 준비 API는 정확한 앱 Origin과 Host를 확인한다. 공개 snapshot 경로는 임의 추측할 수 없는 수명 제한 capability이며 실행 중지 시 폐기한다. 준비 중 취소도 끊긴 응답을 확인해 새 run을 남기지 않는다. 속성 패널은 runtime renderer를 중복 mount하지 않으므로 선택만으로 별도 실행이나 예산을 만들지 않는다.

실행은 명시적 시작이다. 승인한 정적 watch는 저장 뒤 새 전체 snapshot으로 재시작하므로 게임·DOM 상태가 초기화된다. 준비·구문 검사·화면 로딩·실행·이전 snapshot·실패·중지를 구분한다. 구문 오류에서는 마지막 정상 iframe을 보존해 오래된 결과임을 표시한다. 모듈·fetch·이미지 실패, console 오류와 WebGL context 손실은 해당 실행의 진단에 남는다.

입력은 별도 버튼으로 넘기고 Escape로 돌아온다. 메시지는 frame source·opaque origin·nonce·run ID·snapshot ID를 모두 확인한다. 비활성/숨김/화면 밖/권한 변경/닫기에서 iframe을 중지한다. 한 창 최대 두 실행, 호스트 최대 여덟 snapshot, 파일 512개·원문 합계 16MiB·유휴 5분 한도를 둔다. host 종료·연결 해제는 파일 정본과 분리된다. worker·오디오·네이티브 빌드는 아직 지원하지 않으므로 그 종료 검증의 완료로 표시하지 않는다. 악성 무한 루프의 CPU 강제 종료나 여러 앱 창을 묶는 전체 GPU 예산은 후속 범위다.

캡처는 프로젝트 canvas의 PNG만 지원한다. 고정 결과를 명시적으로 기존 image/첨부로 저장하고 당시 모든 source·바이너리와 snapshot/entry/profile/lock 식별을 검증하는 ZIP도 함께 연결한다. PNG가 오래된 실행의 결과여도 ZIP은 캡처 당시 입력을 사용하며 현재 파일로 바꾸지 않는다. ZIP은 코드·자산만 포함하고 실행 URL·연결 키·PID·기기 설정을 넣지 않는다. 파일 SHA·전체 snapshot ID·버전·경로·크기와 압축 해제 한도를 확인한다.

빈 관리형 프로젝트의 “실행 원본 ZIP에서 복원”은 파일·바이너리를 새 ID로 만들고 entry/profile/lock을 연결한다. 기존 파일을 덮어쓰지 않으며 읽는 중 파일/권한이 바뀌면 중단한다. 복원은 실행 승인이 아니며 시작 버튼을 다시 눌러야 한다. 원본 snapshot과 새 프로젝트 snapshot의 ID가 다름을 표시한다. 기존 선택/전체 WAzip에는 이 고정 결과와 source ZIP 첨부도 함께 들어간다. 일반 DOM 전체 캡처는 아직 지원하지 않는다.

사용자 CSS·자산은 프로젝트가 소유하며 WorkAnything 테마를 주입하지 않는다. 기존 Progressive JSON UI는 그대로 공존한다. 선택적인 기존 기기 브라우저와의 [HTTP 자원 필터 backend](browser-backend.md)는 실제 Chromium으로 별도 검증했으며 현재 React 제어와 전체 네트워크 차단을 완료했다는 뜻은 아니다.

## 실행 방법

앱을 `127.0.0.1`에서 열고 운영자 환경에 32자 이상의 임시 연결 키를 설정한다. 같은 키를 실행 보기의 연결 설정에 입력한다. 셸 이력·공유 문서·예제 소스에 실제 키를 적지 않는다.

```sh
# WA_IDE_HOST_TOKEN은 개인 환경에서 설정한 값이다.
WA_IDE_APP_ORIGIN=http://127.0.0.1:5173 task ide:host
task dev
```

개인 캔버스의 더 많은 오브젝트 → 프로젝트 파일에서 빈 관리형 프로젝트를 만든다. 파일을 추가하거나 고정 Three.js/일반 웹 예제를 가져온다. 예제는 코드·문서·CSV·실행 entry 보기를 연결하지만 실행은 사용자가 시작한다. 공급 버전·라이선스·원본 해시는 [고정 의존성](dependencies.md)을 따른다.

현재 실제 실행 근거와 TODO 판정은 [검증 기록](validation.md)에 둔다. 전문 언어 도구·디버거·Git 검토·에이전트 UI·별도 설치 복원과 전체 인수 조건은 아직 남아 있다.
