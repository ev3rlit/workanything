# 관리형 파일과 개인 Git checkout 비교

구현 확인일: 2026-10-25. F단계 DEV-03/IDE-06과 FILE-01의 첫 checkout 경로다. 관리형 `ide-file`·Y.Text 정본을 유지하며, 기기 폴더는 명시적으로 읽어 가져오거나 검토한 바이트만 반영한다. 파일 공동 편집·Git 자동 전환·관리형/디스크 자동 동기화를 구현했다는 뜻은 아니다.

## 재사용과 선택

기존 `runtime.rs`의 workspace 연결, 1MiB 파일 목록/읽기/저장, SHA-256 비교, 같은 폴더의 임시파일·fsync·원자 교체·신규 파일 noclobber를 그대로 재사용했다. 파일 writer를 하나 더 만들지 않았다. 기존 Git API의 status·branch·log·commit/worktree diff와 기기 owner 승인·native key 경로를 사용한다. 문서 write를 별도로 확인해야 하는 파일 PUT만 owner+현재 문서 write를 요구하도록 좁혔다. owner인 viewer의 기존 read/list 권한과 Terminal/DB/Git 정책은 바꾸지 않았다.

Git 원문은 설치된 [parse-diff](https://github.com/sergeyt/parse-diff) 0.12.0의 MIT parser로 표시한다. 독자 diff 엔진이나 Git writer를 만들지 않았다. 기존 고정 package/lock을 재사용하며 새 의존성을 설치하지 않았다. 파싱/화면 한도를 넘겨도 원래 조회 문자열과 양쪽 전체 바이트를 보존하고 내려받을 수 있다.

[Git worktree 공식 설명](https://git-scm.com/docs/git-worktree)의 각 작업 트리별 HEAD·index·작업 폴더 구분과 [git diff 공식 설명](https://git-scm.com/docs/git-diff)의 commit/working tree 비교를 기준으로 UI 문맥을 구분한다. 제품 API는 Git 읽기만 제공하므로 **이미 존재하는 worktree 폴더를 별도 연결·선택**하는 데까지 지원한다. branch/worktree 생성·Git checkout/switch·commit·reset·stash·merge/rebase는 수행하지 않는다. 새 Git 저장소·commit·worktree 생성은 격리 테스트 fixture 준비에서만 실행한다.

고정 레퍼런스는 [안내](../../../reference/README.md)의 FigCraft `594dc8c6` `crates/doc/src/node.rs`, Desigma `db4a3cdc` `crates/desigma-doc/src/node.rs`, OpenPencil `d155cd08` `crates/op-editor-core/src/state.rs`를 대조했다. 공통 문서/파생 보기 모델을 참고했으며 해당 소스에 개인 checkout 반영 계약이 구현됐다고 추론하거나 코드를 복사하지 않았다. 실제 기기·파일 통합 근거는 WorkAnything의 새 실행으로 판단한다.

## 사용과 정본

프로젝트의 **개인 Git checkout 연결·비교**를 연다. 이 동작과 이전 개인 기록의 복원은 파일을 읽거나 기기를 자동 연결하지 않는다. 사용자가 실제 기기 실행 설정에서 승인한 뒤 **기기 owner 확인·연결**, **이 폴더 명시적으로 열기**를 차례로 실행한다. 다른 checkout/worktree는 승인 root 안의 폴더를 입력해 별도 alias로 연결한다. 절대 경로는 연결 요청에서만 사용하고 공유 문서와 개인 연결 기록에 저장하지 않는다.

목록의 일반 파일 또는 정확한 상대 경로를 직접 선택해 원문을 읽는다. 가져오기는 UTF-8 텍스트 또는 바이너리 첨부의 **새 file ID를 가진 관리형 사본**이다. 같은 관리형 경로가 존재하면 거부한다. UTF-8에는 fatal decode를 적용하고 BOM·CRLF를 바이트 비교에 포함한다. 바이너리는 기존 개인/팀 asset 저장 계약을 사용한다. 가져오기만으로 디스크 원본을 변경하지 않는다. 새 줄 입력의 전역 파일별 개행 정책은 별도 미완료 범위다.

반영은 사용자가 관리형 file ID와 디스크 상대 경로를 선택하고 양쪽 바이트·SHA·Git HEAD/branch 문맥을 고정한 뒤 파일별로 체크한다. 반영 확인을 한 번 더 선택해야 PUT을 보낸다. 미저장 표 셀 초안은 검토 원문으로 사용하지 않으며, 팀 문서의 미확정 전송이 있으면 비교를 보류한다. 검토 후 관리형 원문·메타데이터·경로·권한·Git 문맥이 바뀌면 다시 비교한다.

새 경로를 선택하면 이미 존재하는 폴더 아래 새 사본 생성이며 기존 파일 삭제나 이름 변경을 수행하지 않는다. 신규 생성 전용은 expected SHA 없이 기존 noclobber API를 호출하고 이미 생긴 파일을 덮어쓰지 않는다. 원래 관리형 file ID는 보존한다. 디스크 폴더 생성·rename/delete나 rename 후 추적 관계의 자동 갱신은 지원하지 않는다.

## 연결·충돌·저장 계약

개인 검토 기록은 기존 private 저장소에 `authScope/canvas/project`로 나누어 보관한다. binding에는 host 실행 인스턴스·workspace alias·불투명 `bindingId`를 넣는다. 계정·협업 서버·기기 변경에 재사용하지 않으며, 닫기·비활성 보기·권한 회수·앱 재열기 후에는 다시 명시적으로 연결한다. 관리형 문서·WAzip·팀 공유에는 기기 경로·key·환경·PID·연결·검토 원문/영수증을 자동 추가하지 않는다.

`bindingId`는 기기의 hostId와 canonical root에서 계산한 SHA-256이고 Unix에서는 directory device/inode도 포함한다. 실제 경로는 반환하지 않는다. GET 목록/파일에서 identity를 확인하고 새 IDE PUT은 항상 `expectedBindingId`를 전송한다. 서버는 파일 경로를 해석하기 전과 교체 직전에 검사하며 최종 검사부터 persist까지 alias map을 잠근다. 같은 alias가 동일 HEAD·동일 바이트의 다른 폴더로 바뀌어도 옛 검토를 반영하지 않는다. 기존 호출자가 이 새 필드를 생략하는 계약은 유지한다.

디스크 파일의 SHA는 실제 읽은 바이트에서 다시 계산한다. PUT은 원본 SHA·confirm·root identity를 요구하고 temp 쓰기 이후 원본 SHA·현재 문서 역할을 다시 검사한다. 외부 변경이 확인되면 원본과 관리형 초안·검토 바이트를 보존한다. 다른 프로세스가 최종 SHA 재검사와 OS rename 사이에 변경하는 극히 짧은 구간까지 원자 비교·교체한다고 보장하지 않는다. 임의 외부 편집기와 공유하는 filesystem transaction은 없다.

여러 파일은 하나의 filesystem transaction이 아니다. 파일마다 성공/거부/미확정/미요청 영수증을 저장하고 첫 실패·권한/기기/연결 변경 후 남은 요청을 중지한다. 이미 성공한 파일은 자동 rollback하지 않으며 네트워크/IPC 결과가 미확정이면 자동 재시도하지 않는다. 정상 server 오류 CODE는 Desktop IPC에서도 보존해 FILE_CHANGED 거부와 결과 미확정을 구분한다. 이미 보낸 정확한 snapshot 요청 도중 관리형 정본이 바뀌면 응답 영수증에 따로 표시한다.

고정 검토는 최대 4개, 파일 원문은 기기 API 1MiB/관리형 1,000,000바이트, 개인 복구 기록은 16MiB다. 기록을 읽거나 저장하지 못하면 반영을 중지한다. 손상 원본을 덮어쓰지 않고 내보내기·명시적 private 기록 비우기를 제공한다. 둘 다 실제 관리형/디스크 파일은 바꾸지 않는다.

같은 프로젝트의 여러 보기는 하나의 controller를 공유한다. private 기록을 저장하는 동안 두 번째 검토 추가·삭제·비우기·재저장을 거부해 배열의 마지막 저장이 앞선 고정 원문을 잃지 않게 했다. 연결 중지로 화면의 busy 상태가 풀려도 진행 중인 저장/반영 guard는 응답이 끝날 때까지 유지한다. 이 경쟁 조건은 먼저 실패한 재현 테스트를 추가한 뒤 수정했다.

## 검증 범위

`canvasIdeCheckout.test.ts`는 실제 Y.Text 정본과 controller를 사용해 바이트/BOM/CRLF·바이너리, 사용자 선택만 PUT, 관리형/Git stale, 외부 SHA 변경과 부분 영수증, 신규 noclobber·후속 권한 중단, host/alias 변경·손상 private 원본 보존을 검사한다. 이 단위 테스트의 transport/storage는 fixture이며 실제 파일 쓰기 증거와 구분한다.

`runtime_tests.rs`의 새 HTTP 회귀는 실제 두 개의 임시 Git checkout에 같은 HEAD·바이트를 만든 뒤 alias 재바인딩에 대한 GET/PUT 409와 양쪽 불변, legacy 호환을 검사했다. 별도 실제 authority/device HTTP 회귀는 다른 사용자·잘못된 key 거부, owner viewer의 read 허용/PUT 거부, temp 이후 역할 강등에서 최종 PUT 거부와 원본 불변을 확인했다. localhost listener가 필요한 검사는 sandbox의 bind 제한을 제외한 승인된 로컬 테스트 환경에서 실행했다.

새 실행은 다음과 같다. 각 테스트 fixture와 원본 결과를 보존했으며, 과거 기기/언어 도구 검증을 이 경로의 성공 근거로 사용하지 않았다.

| 실행 | 확인한 결과 |
| --- | --- |
| `task test:server -- file_binding_rejects_rebound_checkout` | 실제 동일 HEAD·bytes의 두 임시 Git checkout에서 alias root 변경을 거부하고 두 원문을 보존. 1개 통과 |
| `task test:server -- native_file_write_follows_current_document_role` | 실제 authority/device의 nonowner·잘못된 key·viewer PUT 거부, temp 뒤 역할 회수의 최종 거부와 원문 보존. 1개 통과 2.37초 |
| `task test:web`·`task lint:web` | 다중 보기 guard·계정/서버/canvas/project private 분리 포함 전체 웹 42파일·275개 통과와 native TypeScript7 타입 검사 통과. Electron/파일시스템 성공과 구분 |
| `task build:services` | 새 서버/CLI debug 빌드 성공. Electron 검사는 실행 전에 두 binary와 Desktop 소스를 fixture 경로로 복사·SHA 고정 |
| `WA_ELECTRON_E2E=1 task test:web:e2e -- canvas-ide-checkout-electron.e2e.ts` | 실제 source 앱 승인·파일/바이너리 import·원문 편집·선택 SHA PUT·외부 충돌·기존 worktree·재열기. 1개 통과 12.6초 |
| `task build:web` | 첫 production 42.68초, 다중 보기 guard 포함 최종 production 36.91초 통과. 최종 opt-in checkout JS chunk 42,278바이트 |
| `WA_ELECTRON_E2E=1 WA_CHECKOUT_PRODUCTION=1 task test:web:e2e -- canvas-ide-checkout-electron.e2e.ts` | 같은 흐름을 production 앱에서 반복하고 실제 개인 owner에 보관한 양쪽 원문/영수증의 재시작 전후 동일함까지 확인. guard 후 최종 1개 통과 10.6초 |
| `task test:web:e2e -- canvas-ide-checkout-browser.e2e.ts` | 새 일반 브라우저의 opt-in/미연결 패널, bridge 없는 연결 거부, runtime 네트워크 요청 0개. 1개 통과 3.4초 |

최초 source 실행은 `.analysis/product-tests/runs/2026-10-24T15-43-43-661Z-75791-d4fae240/ide-checkout-electron/`, 최초 production 실행은 `.analysis/product-tests/runs/2026-10-24T15-46-32-143Z-81438-5035a15d/ide-checkout-electron/`다. 다중 보기 guard 수정 후 최종 production 실행은 `.analysis/product-tests/runs/2026-10-24T15-53-41-556Z-87980-dd5a437c/ide-checkout-electron/`이며 이전 원본을 덮어쓰지 않았다. 일반 브라우저는 `.analysis/product-tests/runs/2026-10-24T15-43-16-652Z-75562-442afcaa/ide-checkout-browser/`다. UTC 실행 이름은 KST 2026-10-25에 해당한다. macOS ARM64·같은 기기 loopback·인위적 지연 없음·새 프로필, Electron 44.9.2/Chromium 152.0.7977.167로 실행했다. [화면과 결과 JSON](../../screenshots/canvas-ide-checkout-2026-10-25/README.md)을 보존한다.

최초 production build marker SHA-256은 `cc0f62916cc02876aa064edd9b622d85888b67445c32a5607d1b2b08e890494b`, lazy checkout JS는 `b9a9cad62831a1c3281062bdd8b47adedd40f7223b81b1ab5c9bd96969c0a320`이다. 최초 고정 모듈 SHA는 model `4024d9109fb2`, store `7961a3f75b5a`, panel `a90bd68d7a80`, css `2bafff667723`, 통합 Panel `2e9473dae5d4`, runtime `32aed384bc1c`이며 전체 값·실행 binary 값은 결과 JSON에 있다.

다중 보기 guard 수정 후 최종 store SHA는 `8806078ce2083bfa1af63a5e7c1905f9c5ad74493c44f507a5af3c2e74024b9e`, 새 production marker는 `08da9f6b42623bab422375cdb2703f5d4e2033617183a3852457c9f3258a6c82`, lazy checkout JS는 `d823aec5e543ab7d7c2505594839e2e346573c93220520d719615171831c2876`이다. 후속 root CSS Inspector/Debugger 소스도 안정된 후 만든 통합 build지만 이 검사는 해당 도구 기능을 실행하거나 인수한 근거로 사용하지 않는다. [최종 결과](../../screenshots/canvas-ide-checkout-2026-10-25/result-review-guard.json)에 실행 전후 source 일치와 새 frozen binary·기록을 보존한다.

실제 Electron 검사는 실행 미승인 거부→설정의 명시 승인→승인 root의 선택 폴더→BOM/CRLF와 바이너리 새 file ID 가져오기→원문 편집→선택 검토→SHA 저장 성공→외부 파일 수정 후 409와 원문 불변→기존 feature worktree 선택→앱 재시작의 paused/옛 검토 비활성→실행 승인 해제를 수행했다. 원래 HEAD·사용자 dirty·untracked 파일은 유지했다. 실제 owner의 private 기록에 `applied`/`refused` 영수증과 검토 당시 disk1/disk2/managed3 바이트가 남았고 재시작 후 동일했다. 바이너리도 owner asset에서 실제 바이트를 재조회했다. 스크린샷만으로 저장이나 권한을 판단하지 않았다.

일반 브라우저에는 개인 기기 bridge가 없어 연결을 거부하며, 사용자 디스크 권한을 새로 요청하거나 서버의 임의 폴더로 우회하지 않는다. 실제 두 사용자 checkout UI·Windows·Linux 새 설치·OS IME는 이 검사의 범위가 아니다. 별도 Linux 셀프호스팅 R04는 기본 A–E와 F1을 사용한 checkpoint이며 이 F03과 후속 CSS Inspector/Debugger를 포함했다는 근거로 사용하지 않는다. 실행 ZIP은 관리형 snapshot의 복원이고 실제 checkout 파일/Git 이력이나 새 filesystem 반영 데이터를 자동 병합하지 않는다.

추가 `task rust:lint:package -- -p wa-server`는 당시 병행 변경 중인 `wa-core/src/progressive_ui.rs:202`의 `clippy::nonminimal_bool`에서 중단했다. 이 경고를 새 file API 테스트 실패나 전체 Rust lint 성공으로 바꾸어 보고하지 않았다.
