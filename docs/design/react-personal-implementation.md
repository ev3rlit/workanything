# React 개인 작업 구현·검증 기록

## 2026-10-23 후속: PostgreSQL DSN의 TLS 옵션

안내한 `?sslmode=disable` URL과 기존 Rust의 query 없는 DSN 계약이 충돌해 일반 `InvalidInput` 오류가 발생했다. React 입력에서 PostgreSQL `sslmode=disable/require/verify-ca/verify-full`을 명시적인 TLS 선택으로 옮기고 query를 제거하여 기존 Rust 계약에 전달한다. 지원하지 않는 옵션·중복 모드·다른 DB scheme은 자격정보가 없는 구체적 안내로 연결 전에 거부한다. 임의 startup 옵션을 서버에서 허용하도록 바꾸지 않았다.

웹 141 tests·production 빌드·새 macOS release 패키징을 통과했다. `task db:demo:up`의 기존 PostgreSQL에 대해 `WA_DB_BUILD`로 새 manifest를 지정한 `task verify:remote-dsn`에서 앞서 안내한 URL을 그대로 붙여넣고 TLS 자동 반영→개인 기기 연결→`public.tasks` 3행 조회까지 확인했다. [실제 패키지 결과](evidence/2026-10-23-postgres-dsn.json)와 [조회 화면](../screenshots/postgres-dsn-2026-10-23.png)을 보존한다. 작업 폴더를 지정하거나 별도 실행 활성 버튼을 누르지 않은 새 개인 프로필이며 기존 사용자 프로필·DB 데이터는 수정하지 않았다.

## 2026-10-23 후속: 개인 실행 기본 활성

사용자 요청에 따라 Electron 연결 설정의 개인 실행은 별도 저장값이 없으면 켜진 상태로 시작한다. `desktop.json`의 `runtimeEnabled`에 명시적인 해제/재활성 선택을 저장하여 재시작해도 유지한다. 이전 버전은 이 선택을 저장하지 않았으므로 저장값이 없는 기존 프로필에도 새 기본값을 적용한다. 협업 기기 실행 승인은 시작 시 별도로 요구하며, 문서를 여는 것만으로 실행 서비스를 시작하거나 명령을 실행하지 않는다.

`task desktop:test` 19개와 새 실제 패키지의 `task verify:runtime-default` 3단계를 통과했다. [격리 프로필의 기본 활성·해제 후 재시작·재활성 후 재시작 결과](../../.analysis/runtime-default/c5b980dc-d7b4-4a35-b79c-af2a96712eba/report.json), [패키지 manifest](../../.analysis/runtime-default/fixed-desktop-build.json)를 보존한다. 두 차례 재시작에서도 협업 실행이 자동 승인되지 않았고, 최초 실행 프로세스가 자동 시작되지 않음을 확인했다. 사용자 프로필은 검증에 사용하지 않았다.

기준일: 2026-10-23(KST). 이번 요청 범위의 구현·실제 실행과 검증 경계를 기록한다. 완료 조건은 [개인 작업 명세](react-personal-workspace.md)와 [오브젝트 UX 명세](object-ux-review.md), [TODO](../../TODO.md)를 그대로 따른다. 이 문서는 명세를 대체하거나 미검증 항목을 완료 처리하지 않는다. 루트는 Git 저장소가 아니므로 새 실행의 source hash·web build manifest·binary hash로 검증 대상을 식별한다.

## 최종 검사와 완료 범위

[전체 `task check` 결과](../../.analysis/task-runs/workspace-check-20261022T201737Z-765a9799/result.json)와 [전체 로그](../../.analysis/task-runs/workspace-check-20261022T201737Z-765a9799/check.log)는 통과다. 검사 시작부터 끝까지 입력 hash 변화가 없었다(`sameInputsForWholeRun: true`, `changedDuringRun: []`). Rust 323 tests·웹 22파일 139 tests, 포맷·clippy/TypeScript·Rust 접근성 검사·데스크톱/Native host 정책·workspace 빌드·고정 라이브러리·문서·존재하는 레퍼런스 3개를 검사했다. 실제 화면·입력·다인 협업·기기 실행·백업 복원은 아래의 별도 새 실행으로 확인했다.

요청한 LOCAL 11개와 UX/OBJ 55개만 [TODO](../../TODO.md)에 완료 표시했다. [전종·상세 UX](object-ux-2026-10-23.md), [개인 확장22단계](personal-extensions-ux-2026-10-23.md), [실제 기기 실행·터미널·Git](../analysis/react-personal-runtime-verification.md)과 이 문서의 저장·DB·공유·복구 결과를 합친 판단이다. 기존 제품 전체 TODO, 비활성 Rust 전체 전환 계획, Windows 실기·Wayland·실제 스크린리더 청취·OS 고대비 설정 조작·배포 notarization은 이 완료에 포함하지 않는다. 이후 결과 링크·완료 설명만 문서에 추가하고 제품 코드는 바꾸지 않았다.

## 저장과 인증의 선택

브라우저의 개인 프로젝트·캔버스·작업자 ID·보기 위치·첨부 바이트는 계정 캐시와 분리한 IndexedDB에 둔다. 기존 Yjs 문서 모델·변경·undo를 재사용한다. 개인 저장 adapter는 IndexedDB transaction 완료와 실패를 직접 관찰하며, 저장 오류 때 메모리의 편집을 유지하고 같은 문서에 재시도한다. 팀 캐시는 기존 y-indexeddb를 유지하되 endpoint·계정·문서별로 격리한다. 기존 캐시는 같은 origin과 현재 서버 권한을 확인한 다음 읽어서 이행하며 원본을 삭제하지 않는다.

Electron은 renderer가 SQLite에 쓰지 않는다. 앱 private 데이터의 Rust 저장 owner가 개인 metadata·Yjs 상태·첨부·공통 명령을 저장한다. `--personal-secret-file`은 명시적인 loopback owner에만 적용되며 0600 capability 파일을 사용한다. renderer에는 경로·비밀·범용 HTTP 권한을 노출하지 않고 기본 편집 프레임에서 검증한 제한된 IPC만 제공한다. 개인 작업자를 협업 `users`나 `sessions`에 자동 등록하지 않는다. 기존 원격 UI origin은 보존해 그 origin의 인증·캐시를 잃지 않으며 개인 저장 owner는 협업 endpoint와 독립적으로 유지한다.

UI와 개인 CLI는 같은 `wa-core` 문서·명령 검증을 거친다. owner는 명령의 idempotency와 actor·순서를 저장하고 열린 React 세션이 이를 수신한다. 개인 CLI는 실행 중인 owner 잠금과 instance를 확인한 뒤 HTTP로 호출하며 DB를 직접 열지 않는다. 예시는 비밀 값 대신 private 파일 경로를 사용한다.

```sh
task cli -- personal --data-dir /absolute/profile/server --secret-file /absolute/profile/personal-owner.key --action ensurePersonalWorkspace
task cli -- personal --data-dir /absolute/profile/server --secret-file /absolute/profile/personal-owner.key --action readDocument --input /absolute/request.json
```

두 번째 요청 파일은 `{"id":"개인 캔버스 ID"}`다. `--action command`는 `{"id":"개인 캔버스 ID","command":{...}}`의 기존 wa-core Command를 사용한다. 개인 명령과 팀 명령의 인증 범위를 혼합하지 않는다.

## 로그인과 팀 사본

개인 Editor는 설정 로그인 성공·취소·실패로 교체하지 않는다. 팀 문서는 명시적으로 별도 작업 공간에서 연다. 개인과 팀을 전환할 때 숨긴 Editor의 전역 입력·dialog를 활성 화면으로 제한하며, 개인 undo와 보기 위치를 보존한다.

`POST /api/projects/{id}/personal-copies`는 현재 쓰기 권한을 검사하고 문서·첨부 바이트·재시도 receipt를 하나의 SQLite transaction에 저장한다. 이 경로는 로그인 동작에서 호출하지 않는다. requestId는 계정·프로젝트에 귀속되며 같은 ID의 다른 본문을 거부한다. 전송 중 창을 닫거나 응답이 끊겼다면 보존한 요청과 GET receipt 조회로 기존 사본을 찾는다. 개인 원본은 유지한다. 개인 의견·투표의 출처는 검증되지 않은 가져오기 자료로 보존하며 대상 팀의 실제 계정이 작성한 의견으로 위장하지 않는다.

자체 서버의 다른 origin에 브라우저로 연결하려면 운영자가 `WA_ALLOWED_ORIGINS`에 허용할 UI origin을 쉼표로 구분해 지정한다. 기본은 cross-origin 허용 없음이다. bearer와 JSON을 사용하는 제한된 CORS이며 wildcard·credential cookie 허용으로 원격 인증을 해제하지 않는다. 새 문서·프레임 링크는 대상 server를 명시하고 기존 링크는 링크 origin의 접근 정책을 적용한다.

첨부의 개인 URI는 `personal-asset:UUID`다. 미디어·Markdown·폰트·CSS 배경과 Bundle 가져오기/내보내기가 같은 첨부 접근 경로를 사용한다. 선택한 팀 authority 외부로 bearer를 보내지 않는다. 브라우저 저장 지속성·용량과 사용자 데이터 삭제의 한계를 UI에 표시하며 첨부 포함 내보내기를 제공한다.

## 개인 확장의 저장 경계

미설치 상태에서 보존하던 원문이 나중에 설치한 schema와 맞지 않을 때도, 삭제 undo는 그 캔버스·오브젝트의 정확한 과거 원문만 복원할 수 있다. 복원한 데이터는 계속 schema fallback으로 표시하며 새 임의의 invalid payload는 거부한다. 이 경계와 URI에 인코딩된 한글·`:`·`/` 오브젝트 ID의 resolve 실패를 새 회귀로 재현한 뒤 고쳤다. URI 해석은 기존 workspace의 `percent-encoding`을 직접 선언해 재사용한다.

미설치 확장을 원문 fallback으로 보존하는 것과 설치한 개인 확장의 renderer·편집 지원을 구분한다. 후자를 위해 명시적인 개인 package 설치를 연결한다. 기존 팀 `plugin_versions.owner`는 협업 사용자 FK이므로 개인 작업자를 가짜 팀 계정으로 넣지 않는다. Electron은 개인 owner의 `personal_records`에 별도 registry·portable 자산을 저장하고 같은 Rust `normalize`·schema·migration 검증을 사용한다. `pluginRequest` IPC는 기존 plugin API의 제한된 경로만 처리하며 팀 인증을 해제하지 않는다.

같은 package version의 소스 교체를 거부하고 비활성·제거 후에도 package와 문서 원문을 보존한다. 버전이 없는 legacy 오브젝트는 최초 대응 package가 제거됐다는 이유로 다른 버전의 코드를 자동 실행하지 않는다. 개인 migration은 공통 CAS 명령을 사용하며 undo에는 그 개인 캔버스에서 검증된 과거 content hash만 허용한다. 팀 이력을 개인 문서 복구의 권한으로 사용하지 않는다. 설치·iframe·SDK·개인 undo·설치 뒤 과거 원문 복원의 [실제 브라우저 11단계·Electron 11단계](personal-extensions-ux-2026-10-23.md)는 6d 동결 실행물에서 별도로 통과했다.

공통 진단·백업·복원의 CRDT 무결성 검사에는 `personal_documents`도 포함한다. 손상된 개인 state를 검사에서 누락하거나 자동 재초기화하지 않는다. 저장 실패와 손상 원본은 보존하고 검증된 백업을 빈 디렉터리에 복원한다.

통합 웹 `3ccc9c6c7eb0f7e56c81900b600ff78bf2a482c853a565f31709f4ea5510a4c7`의 [실제 Electron 12단계 재검증](../../.analysis/personal-desktop/runs/2026-10-22T19-12-35-126Z-a14df4da/result.json)은 개인 package·자산 export hash 일치와 빈 프로필 복원 후 iframe 표시까지 포함해 통과했다. [복원한 확장 원본 화면](../screenshots/product-personal-2026-10-23/recovery-with-plugin/manifest.json)은 앞선 확장 없는 복구 화면과 별도로 보존한다. SDK 편집·migration 수명 검증은 별도 개인 확장 실행으로 판단한다.

## macOS 패키지의 새 실행

`WA_DESKTOP_BINARY_PROFILE=debug task desktop:package`로 macOS arm64 `.app`를 새 timestamp에 만들고 로컬 ad-hoc 서명을 검증했다. [패키지 manifest](../../apps/desktop/dist/2026-10-22T19-29-55-270Z-e628bfb3/desktop-build.json)의 Electron은 44.9.2, 생산 웹 manifest는 `e0478fcd398ecbff9f1609195c21c9dcc50afe28614da0648f59c650e752cd4a`다. 기존 Rust/데스크톱 패키지는 교체하지 않았다.

실제 패키지 executable에서 `app.isPackaged`와 ASAR의 main/preload hash, 포함된 Rust/CLI·웹 hash를 확인한 뒤 [개인 작업·복구 12단계](evidence/2026-10-23-personal-package.json)를 통과했다. CLI·자기 undo, 개인 프로젝트/문서 CRUD, 기기 실행 승인, 정상/강제 종료, 실제 저장 실패의 메모리 내보내기·재시도, 새 프로필로 문서·첨부·개인 확장 복원과 renderer 표시를 포함한다. [원본 화면 3장](../screenshots/product-personal-2026-10-23/packaged/manifest.json)을 별도로 보관했다. debug Rust binary를 포함한 이 호스트의 로컬 패키지 검증이며 notarization·배포·Windows 설치 성공을 뜻하지 않는다.

같은 패키지로 반복하려면 `WA_PERSONAL_DESKTOP_BUILD=/absolute/path/desktop-build.json task verify:personal-recovery`를 사용한다. `WA_PERSONAL_DESKTOP_BUILD`를 생략하면 기존 소스 stage 검증 경로를 사용한다. 사용자 프로필 대신 매번 별도 테스트 프로필을 만든다.

최종 [20-09-19-073Z-fffd46fa 패키지](../../apps/desktop/dist/2026-10-22T20-09-19-073Z-fffd46fa/desktop-build.json)는 생산 웹 `acecc3299d76404969cffaf028cb43b351dc68941ec3260a9b142fd43de7efc8`, 원문 복원/UTF-8 ID 검증을 포함한 Rust owner를 사용한다. [실제 패키지 12/12 결과](evidence/2026-10-23-personal-package-final.json)와 [마지막 원본 3화면](../screenshots/product-personal-2026-10-23/packaged-final/manifest.json)을 따로 보존했다. `task desktop:run`은 이 가장 최근 패키지를 실행한다.

전체 workspace 검사에서는 보존한 Rust 앱의 `render_worker.rs`가 테스트 모듈 뒤에 기능 항목을 선언하여 clippy가 중단됐다. [원본·전후 해시와 보존 확인](../../.analysis/task-runs/workspace-check-20261022T200917Z-ae2b9532/lint-repair.json)을 남기고 동일한 테스트 블록을 파일 끝으로 옮겼다. 기능 코드 바이트와 테스트 본문은 바꾸지 않았으며 `wa-desktop` clippy를 다시 통과했다. 기존 앱·실행 명령·데이터·과거 검증은 유지한다.

## 순수 데이터 검증과 기기 실행

JSON Schema 검증은 계정이나 실행 호스트를 요구하지 않는 로컬 Web Worker로 옮긴다. 검증기를 직접 작성하지 않고 MIT 라이선스의 Ajv 8.20.0·ajv-formats 3.0.1을 고정했다. [공식 draft 지원 안내](https://ajv.js.org/json-schema.html)에 따라 draft-07·2019-09·2020-12를 구분한다. 스키마/본문은 각각 1MiB, worker는 3초 제한이며 외부 참조를 자동 다운로드하지 않는다. main UI 스레드를 막는 정규식/검증을 종료할 수 있다. 라이브러리 추가와 실제 오브젝트 검증 성공은 별도로 기록한다.

터미널·DB·기기 실행은 기존 `wa-device`와 Rust 실행 서비스를 재사용한다. 개인 owner로 인증된 실행은 팀 relay에 자동 등록하지 않는다. 앱의 `연결 설정 → 내 기기의 개인 실행`에서 별도로 승인하며 재시작·해제 뒤 자동 실행하지 않는다. 로그인·팀 계정 전환은 기존 개인 실행의 동의를 변경하지 않는다. 이전 팀 기기는 계정/서버 전환 시 종료하고 새 팀 실행에는 다시 승인을 받는다. 숨긴 Editor의 실행 surface는 주기적 요청을 멈추어 활성 팀 기기를 개인 기기로 재연결하지 않는다. 개인 경로·세션·자격증명은 공유 문서에 저장하지 않는다. 일반 브라우저의 기기 미연결 상태는 안내하며 운영자 서버로 대신 실행하지 않는다.

## 현재 실행 근거

아래 경로는 새 실행 원본이며 이후 source 변경 전체에 대한 보증이 아니다. 최종 source의 재검증 결과를 추가하고, 실패 기록은 유지한다.

| 실행 | 확인 범위 | 근거 |
| --- | --- | --- |
| `task test:server -- personal_` | 개인 owner·안정 작업자·미설치 확장 보존, 팀 사본 idempotency·현재 권한·첨부 rollback, 개인 에이전트 CAS/검토·실행 lease 등 7 tests | `personal_owner.rs`·`personal_copy.rs`·`personal_agents.rs`의 새 회귀. 단위 검증이며 실제 UI는 아래 별도 실행 |
| `task test:web:e2e -- personalPersistence.e2e.ts` | 실제 Chromium IndexedDB 보존·첨부·오프라인·거부/quota·기존 캐시 이행·다른 탭 삭제·설명 투영 6 tests | [실행 결과](../../.analysis/product-tests/runs/2026-10-22T17-56-23-829Z-83054-60dcd81b/results.json); [저장 계층과 mock 경계](../analysis/react-personal-storage-verification.md) |
| `task verify:personal-desktop` | 실제 Electron+Rust owner+CLI, 한글·이미지·공통 CLI/skills 명령과 자기 undo, 개인 UI 프로젝트/캔버스 CRUD, 개인 PTY 승인/실행/해제, 정상/강제 종료 복원 10 steps | [실행 결과](../../.analysis/personal-desktop/runs/2026-10-22T17-50-07-500Z-5fd6489e/result.json) |
| `task verify:personal-recovery` | 기본 Electron 10단계와 실제 owner 트랜잭션 실패의 메모리 편집 유지·첨부 Bundle 내보내기·자동 owner 재연결·동일 문서 재시도, 정지 백업·빈 프로필 복원 등 12단계 | [새 12단계 결과](../../.analysis/personal-desktop/runs/2026-10-22T18-30-43-909Z-cc829d0e/result.json), [앞선 결과](evidence/2026-10-23-personal-owner-recovery.json). 자기 테스트 DB에 실패 trigger를 넣었으며 실제 디스크 고갈과 구분 |
| `task verify:personal-owner-startup` | 최초 owner 디렉터리 열기 실패를 native 설정 오류로 표시, 장애 원본 불변, 장애만 제거한 뒤 재시작 버튼으로 무로그인 개인 저장 복구 3단계 | [실행 결과](../../.analysis/personal-owner-startup/runs/2026-10-22T18-38-27-825Z-a5b89670/report.json). 비어 있는 자체 프로필에 디렉터리 대신 sentinel 파일을 생성한 오류 주입 |
| `task verify:react-db` | 실제 Electron의 SQLite·MySQL·PostgreSQL, 인증 실패·TLS verifyFull·100+3행·NULL·열 조절·filter·SQL 오류/취소·다음 조회·명시 고정·연결 종료 | [결과](evidence/2026-10-23-react-db.json). 별도 fixture DB만 사용 |
| `task verify:personal-agents -- --electron` | 기존 CLI의 stdio/HTTP fixture 모델과 실제 worker·명시 검토/적용·undo·429 자동 재시도/대체 없음 6 tests | [저장·에이전트 실행 기록](../analysis/react-personal-storage-verification.md). 외부 구독 호출 성공을 뜻하지 않음 |
| `task verify:personal-runtime:identity` | 개인 PID/승인 유지, 팀 A→B 이전 PID 종료·재승인, viewer 본인 기기 실행과 문서 결과 쓰기 거부 4 tests | [실행 결과](../../.analysis/personal-runtime/runs/2026-10-22T18-22-05-805Z-4cf16d5d-identity/report.json) |
| `task verify:ime` | 새 React 경로의 Linux XTest/IBus 실제 조합 입력·원격 변경·재연결·viewer 전환 | [결과](evidence/2026-10-23-react-ime.json). 사람이 누른 물리 키보드·macOS/Windows IME 검사와 구분 |
| `task desktop:test` | 기기 요청 origin·frame/header·종료 보호·개인 CLI prefix·기존 문서 상태 정책 19 tests | 최종 source와 함께 재실행 |
| `task rust:lint:package -- -p wa-server -p wa-cli -p wa-device` | 변경한 Rust package의 모든 target clippy | 통과. 실제 제품 실행·DB 엔진별 검증과 구분 |

브라우저 전체 개인 작업·공유·두 서버·두 사용자·권한/복구는 `task verify:personal-workspace`, 현재 Electron 통합은 `task verify:personal-desktop`으로 새 격리 디렉터리에서 실행한다. 실행 전 `task build:services`와 `task build:web`가 필요하다. 동결한 실행물과 새 데이터·프로필을 사용하며 기존 사용자 데이터를 건드리지 않는다.

전체 오브젝트 평가 캔버스는 `task ux:objects`로 만들고 출력된 URL과 해당 실행 디렉터리의 fixture 계정으로 연다. `task verify:object-ux`는 별도 새 캔버스에서 자동 조작과 캡처를 실행하고 종료한다. 객체 이름에 TODO ID가 들어 있어 레이어 검색으로 개별 이동할 수 있다. 배치·입력 테스트만으로 전체 UX 완료를 뜻하지 않으며 [개별 카탈로그 대조](object-ux-catalog-mapping.md)와 평가 기록을 함께 본다.

## 참조한 소스와 적용 경계

[레퍼런스 안내](../../reference/README.md)의 고정 checkout을 읽었다. FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/engine/src/lib.rs`는 UI/CLI 명령·undo 경계, Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-engine/src/edit.rs`는 드래그 transaction과 undo 단위, OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-editor-core/src/command.rs`는 producer 공통 검증 경계를 참고했다. 외부 소스를 복사하거나 해당 앱을 실행 검증한 것은 아니다. 기존 Rust 앱·crate·데이터·명령·과거 검증은 보존한다.

현재 남은 검증은 [오브젝트별 실제 확인/공백 표](object-ux-2026-10-23.md)의 세부 조작, 실행 host의 마지막 복구 경로와 최종 통합 회귀다. 위의 새 DB·IME·개인 agent 결과를 다른 종류나 미실행 플랫폼의 통과 근거로 일반화하지 않는다. 목록은 TODO 원래 범위의 진행 상태이며 후속으로 범위를 줄이거나 완료한 것으로 바꾸지 않는다.


## 2026-10-23 개인 작업 UI의 첫 10개 production 검증

`task verify:personal-workspace`의 당시 격리 실행은 **10 tests 통과**다. [당시 비밀정보를 제외한 결과 JSON](evidence/2026-10-23-personal-workspace-10-tests-a30.json), [원시 실행 결과](../../.analysis/personal-workspace/runs/2026-10-22T17-34-23-299Z-r5gZC3/tests/results.json), [대표 화면 manifest](../screenshots/product-personal-2026-10-23/verified10/manifest.json)에 대상 build와 결과를 연결했다. 검증한 웹 manifest는 `a30b162ef3c1caa3f84141b22d795123cbac5ca450b8d2c55b4c45cad467d213`다. 이후 소스 변경 전체를 이 결과로 대신 완료 처리하지 않는다.

| 실행한 경로 | 확인한 결과 |
| --- | --- |
| 작업자 초기화의 부분 실패 | 작업자 조회는 성공하고 metadata 저장만 QuotaExceeded로 실패해도 기존 작업자와 의견 작성자 ID를 유지하고 저장 복구·재실행 뒤에도 일치 |
| 새 개인 저장소·프로젝트·캔버스·첨부 | 무로그인 시작, 이름 변경·삭제, 내용·보기 위치 복원, 오프라인 새 문서와 이미지 첨부, 첨부를 포함한 Bundle 내보내기·복원 |
| 브라우저 프로세스 수명 | 같은 private test profile에서 정상 종료 후 오프라인 재실행, 저장 완료 후 소유한 Chromium의 실제 SIGKILL과 재실행으로 문서·첨부·보기 위치 복원 |
| 설정 로그인 | 성공·취소·잘못된 비밀번호·잘못된 서버 주소 후 개인 내용·선택 유지, 로그인 전 개인 입력을 로그인 뒤 개인 undo로 취소, 로그인만으로 팀 캔버스를 만들지 않음 |
| 명시적 팀 사본 | 개인 원본과 첨부 보존, 네트워크 실패 재시도, 서버 commit 뒤 응답을 늦추고 창을 닫아도 receipt로 같은 팀 문서 1개만 복구 |
| 새 팀 사본의 협업 | 실제 두 사용자 동시 입력·수렴, 개인 undo, 오프라인 변경·재접속, 같은 서버 데이터의 실제 재시작, 인증 만료 중 미전송 변경 보존과 재인증 복구, viewer·권한 회수 |
| 링크·접근 제한 | 공개·팀원 전용 snapshot, 설정 로그인, 회수 링크, 프레임 보기 모드와 권한 내 편집 복귀, 권한 회수 뒤 프레임 접근 제한과 개인 작업 복귀 |
| endpoint·계정·같은 ID | 저장 owner의 정지 상태 backup/restore로 user·project·canvas·object ID가 같은 두 서버를 만들고, 다른 계정으로 전환해 미전송 변경과 팀 캐시가 다른 대상으로 섞이지 않음 |
| 기존 캐시의 현재 ACL | 실제 서버의 editor 권한에서만 기존 origin 캐시를 이행, viewer·denied·다른 endpoint에서는 미이행, 원본 유지, 이행 transaction abort 뒤 오류 안내·원본 보존·재연결 복구 |
| 실패와 화면 입력 | 저장소 거부 중 메모리 편집과 같은 문서 복구, lazy Dialog·Inspector 로딩 실패 후 캔버스 편집 계속, 390×844 상단 작업 접근·한쪽 패널만 열기·닫기·Escape, 숨긴 개인 Editor가 팀 입력·전역 dialog 이벤트에 반응하지 않음 |

실패 기록도 `.analysis/personal-workspace/runs/`에 유지한다. 실행 중 발견한 숨겨진 개인 modal의 입력 차단은 Editor·Canvas·발표 기능의 active scope와 hidden dialog 수명으로 고쳤다. CORS의 `Vary: Origin` 때문에 준비된 오프라인 앱 자산을 찾지 못한 문제는 인증 API를 제외한 공개 build 자산의 Service Worker cache에서만 `ignoreVary`를 적용해 재검증했다. lazy 기능이 준비되지 않았을 때는 현재 문서 세션을 유지하는 오류 경계를 제공한다.

이 표는 production Chromium UI의 실제 실행 범위다. 저장소 거부·QuotaExceeded와 이행 transaction abort는 브라우저 API 실패 주입이며 디스크를 가득 채운 실험은 아니다. 외부 OIDC 제공자의 redirect 로그인을 실행한 결과도 아니다. [별도 Linux 실제 IME 근거](evidence/2026-10-23-react-ime.json), [별도 실제 DB 엔진 UI 근거](evidence/2026-10-23-react-db.json)와 Electron·개인 owner·CLI·agent의 실행은 각각의 source와 manifest 범위로 따로 판단한다. TODO의 완료 표시는 전체 조건을 대조한 뒤 결정한다.


## 2026-10-23 통합 production의 개인 UI 재회귀

후속 통합 build `b4db2a8ba4f8e958777410fb67a71f317efac7abfcdd4a8537e06bd3318e6631`(2026-10-22T18:41:18.274Z)에서 같은 열 가지 시나리오를 새 프로필·저장소·두 서버로 다시 실행해 **10/10 통과**했다. [당시 비밀정보 제외 JSON](evidence/2026-10-23-personal-workspace-10-tests-b4.json), [원시 실행](../../.analysis/personal-workspace/runs/2026-10-22T18-43-00-982Z-c25jsO/tests/results.json), [대표 원본 6개와 manifest](../screenshots/product-personal-2026-10-23/verified10-b4/manifest.json)를 연결한다. 앞선 a30 결과를 새 build의 통과 근거로 재사용하지 않았으며 당시 JSON과 화면은 보존했다.

설정 로그인·사본 재시도·숨긴 개인 세션·링크·390px 입력·실제 같은 ID의 두 endpoint·현재 ACL 안의 기존 캐시 이행·브라우저 정상/강제 종료와 오프라인 재열기·부분 초기화의 작업자 보존을 새 실행으로 확인했다. 숨긴 실행 화면의 조회는 `EditorActivity` 경계에서 중단하고, 상위 Editor의 문서·선택·보기 위치·undo는 유지한다. 실제 기기 identity 전환과 viewer 개인 실행은 [별도 저장·수명 실행](../analysis/react-personal-storage-verification.md)에 연결한다.

동일 production의 [실제 Electron 코드 실행 6단계·이미지 원본 보기 3단계](object-media-ux-2026-10-23.md)와 데이터 오브젝트 상세 실행은 각각의 fixture·source·manifest로 구분한다. 이 재회귀가 외부 OIDC 제공자, 별도 외부 셀프호스팅 설치, Windows 실기나 모든 객체 세부 조건의 완료를 뜻하지 않는다.

## 2026-10-23 e047 개인 UI·확장 통합 재검증

생산 웹 `e0478fcd398ecbff9f1609195c21c9dcc50afe28614da0648f59c650e752cd4a`에서 개인 작업 전체 시나리오를 새로 실행해 **10/10 통과**했다(34.2초). [현재 비밀정보 제외 결과](evidence/2026-10-23-personal-workspace.json), [새 실행 원본](../../.analysis/personal-workspace/runs/2026-10-22T19-29-56-158Z-zzlCok/tests/results.json), [e047 원본 화면 6장](../screenshots/product-personal-2026-10-23/verified10-e047/manifest.json)을 연결한다. 같은 ID의 두 서버·현재 ACL 이행·실제 서버 재시작·미전송 변경·정상/강제 종료 복원까지 같은 열 가지 시나리오의 새 실행이며 앞선 근거는 보존했다.

개인 확장은 같은 e047 생산 웹의 첫 20단계와 후속 6d 생산 웹의 [최신 실제 22단계](personal-extensions-ux-2026-10-23.md)를 구분한다. 일반 브라우저 IndexedDB와 실제 Electron 개인 owner·CLI에서 명시 설치·SDK 입력·오프라인·비활성/제거·버전 검토/적용/undo·오류 복구·Bundle 자동설치 없음·명시 portable 재설치와 팀 계정0을 확인했다. 최신 실행은 미설치 때 확정 저장한 schema 불일치 원문의 설치 뒤 삭제·undo·reload 복원과 새 invalid 저장 거부도 포함한다. 마지막 통합 검사·패키지는 각각의 새 manifest와 실행 근거로 판단한다.
