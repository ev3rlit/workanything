# Rust 실시간 공동 편집과 셀프호스팅 후보

## 장시간 오프라인 실행 경계

`task verify:offline:start`는 별도 개인 서버·생산 웹·두 Chromium을 고정해 기본 3600초 동안 한 브라우저의 네트워크만 끊는다. 매30초 한글·이모지 본문을 양쪽에서 수정하고 오프라인 중간에 실제 reload한다. 온라인 측의 저장은 계속되며 실제 관리자 이력 보존 정책을20개로 낮춰 과거 snapshot을 삭제한다. 현재 전체 CRDT는 보존한다. 끝나면 재접속·기기별 전체 본문 수렴·본인 undo의 상대 입력 보존·서버 재시작 후 재편집을 확인한다. 긴 본문의 가상화 DOM 대신 실제 각 IndexedDB의 updates를 읽기 전용으로 조회해 Yjs로 decode하고 서버와 대조한다.

시작 호출은 대기하지 않고 새 실행 폴더를 반환한다. `task verify:offline:status -- --run <결과 폴더>`로 상태·경과 시간·실제 입력 수·고정 artifact hash를 읽는다. `task verify:offline:stop -- --run <결과 폴더>`는 그 실행에만 취소를 요청한다. API·브라우저 evaluate·프로세스 종료·개인 fixture 정리는 각각 시간 제한을 갖는다. 인증 token은 메모리에만 두고 상태 파일에 기록하지 않는다. 정상 운영 TLS soak와 이 오프라인 분기를 같은 증거로 집계하지 않는다.

2026-10-21의 단기 control 실행 `e5b77b56`는10초 연속 오프라인·41번 로컬 입력·중간 reload·실제 이력 정리·재접속·개인 undo·서버 재시작의5개 경로를 통과했다. `b6455dd0`는 별도로 실제 실행 중 취소·자원 정리를 확인했다. 둘 다 `oneHourPassed:false`이며 장시간 통과로 표시하지 않는다. 중단된 원본은 보존한다.

후속 [실제1시간 결과](evidence/2026-10-21-offline-one-hour.json)는 연속3,600.002초·120round·로컬601/온라인120 입력으로5개 경로가 모두 통과했다(`oneHourPassed:true`). 1,811.572초에 실제 오프라인 reload 후 이미 저장한 로컬 본문을 읽었고, 온라인 이력12개를 지워 보존20개로 줄인 뒤에도 모든 입력을 양쪽 실제 IndexedDB CRDT와 서버에서 대조했다. 재접속 수렴341ms·개인 undo206ms·서버 재시작/재편집1,158ms는 이 고정 run의 각 단계 소요이며 일반 지연 SLA가 아니다. 다른 캔버스 revision은 변하지 않았다.

페이지 reload 전 UndoManager 스택은 복원하지 않는다. reload 뒤 만든 별도 입력을 되돌려 상대의120개 입력과 기존 본문을 유지한 범위가 개인 undo 통과다. [원본 화면/환경](../screenshots/product-offline-2026-10-21/README.md), 실행 binary·웹/runner hash와 private fixture 정상 삭제를 함께 보존한다. 실제 한 호스트 macOS/Chromium loopback 환경의 결과이며 WAN·다일 오프라인·모든 브라우저로 일반화하지 않는다. 온라인 TLS 장시간 연결과 이 오프라인 분기는 서로 다른 증거다.

기초 조사일: 2026-10-20. 당시에는 공식 문서·저장소와 로컬 레퍼런스의 정적 코드만 확인했고 후보 설치·벤치마크·서버 배포를 하지 않았다. 2026-10-21에는 아래 실행 비교와 실제 서버 E2E를 추가했다. 기초 조사의 한계와 후속 실행 범위를 구분한다.

## 2026-10-21 — 동일 시나리오 실행 비교

`task verify:engines`로 Yjs 13.6.33, Loro 1.16.4, Automerge 3.5.0과 서버 순서 기반 속성 LWW 기준 모델을 실제 실행했다. [결과 JSON](evidence/2026-10-21-engines.json)은 `.analysis/product-runs/2026-10-20T15-57-58-621Z-engines-3104dcaa/engines.json`의 byte 동일 사본이며, 실행 코드와 npm lock의 해시·라이선스 metadata·원시 시간/크기 관찰값을 포함한다. 별도의 [Rust/Yrs 실제 서버 E2E](evidence/2026-10-21-e2e.json)는 Yrs 0.24와 웹 Yjs·Rust CLI의 update 교환, 권한·내구성·재접속을 검증한다.

각 모델에 같은 논리 상태 `text: "한글🙂"`, `x: 0`, `y: 0`을 만들고 독립 writer 두 개로 분기했다. 같은 위치/다른 위치의 동시 삽입, 같은/다른 속성 변경, 오프라인 두 분기의 변경, 동일 패킷 중복, 자신의 undo 뒤 상대 변경 보존을 비교했다. 텍스트 위치는 UTF-16 기준 0과 4로 이모지를 분할하지 않는다. 모델당 warmup 1회 후 시나리오당 5회 실행했으며, 지원되는 26개 조합은 양쪽 수렴과 실제 snapshot 재읽기를 모두 확인했다. 내장 선택적 undo가 없는 2개 조합은 미지원으로 기록했다.

| 관찰 | Yjs | Loro | Automerge | 서버 순서 속성 LWW |
| --- | --- | --- | --- | --- |
| 같은 위치 본문 삽입 | 두 입력 보존·수렴 | 두 입력 보존·수렴 | 두 입력 보존·수렴 | 서버에 나중 도착한 B의 본문이 A 입력을 덮어씀 |
| 다른 위치 삽입·오프라인 분기 | A/B 입력 보존 | A/B 입력 보존 | A/B 입력 보존 | 위치가 달라도 본문 전체 대입이므로 A 입력 유실 |
| 같은 x 수정 | 한 값으로 수렴 | 한 값으로 수렴 | 한 값으로 수렴하며 `getConflicts`에서 10·20 모두 조회 | 고정한 A→B 서버 순서에서 20 |
| 서로 다른 x/y 수정 | 10/20 보존 | 10/20 보존 | 10/20 보존 | 필드별 대입이므로 10/20 보존 |
| 동일 패킷 재적용 | 중복 삽입 없음 | 중복 삽입 없음 | 중복 삽입 없음 | 명시적인 request ID 중복 제거로 재적용 방지 |
| 선택적 로컬 undo | `Y.UndoManager`로 A만 제거·B 보존 | `UndoManager`로 A만 제거·B 보존 | 설치한 공개 API에 내장 undo/redo/UndoManager가 없음 | 순서·필드 대입만으로 제공되지 않음 |

미지원 undo에 임의의 실패 구현을 붙이지 않았다. Automerge의 추가 undo 라이브러리나 제품 이력 정책을 평가하려면 별도 실험이 필요하다. Yjs는 transaction origin을 범위로 설정했고 Loro는 하나의 peer를 추적하는 공식 manager를 사용했다. [Yjs undo API](https://docs.yjs.dev/api/undo-manager), [Loro undo와 peer 제약](https://www.loro.dev/docs/advanced/undo), [Automerge 공개 API](https://automerge.org/automerge/api-docs/js/index.html), [동시 property 충돌 조회](https://automerge.org/automerge/api-docs/js/functions/getConflicts.html)

실험 코드는 각 라이브러리의 text/map·분기·update export/import·선택적 undo API만 사용한다. 서버 LWW 기준은 CRDT가 아니며 A 요청 다음 B 요청을 적용하는 작은 중앙 순서 모델이다. 본문은 한 필드의 새 문자열로 전송한다. 텍스트 CRDT·OT를 직접 구현하거나 실제 제품 서버 전체를 이 기준 모델로 대체하지 않았다. [Loro text/map 의미](https://loro.dev/docs/tutorial/text), [Automerge splice 기반 본문 편집](https://automerge.org/docs/reference/documents/text/)

### 크기·시간과 재현 경계

JSON에 각 반복의 실제 update byte 합계, 최종 encoded snapshot byte, 시나리오 시간과 p50/p95를 남겼다. 모든 writer는 공통 초기 버전 이후의 update를 내보내며, undo는 3회 교환, duplicate는 같은 패킷을 2회 전달한다. 시간에는 local mutation·update 직렬화·양쪽 병합·시나리오 내부 불변식 확인이 포함되고 초기화·WASM 기동·최종 snapshot 직렬화/재읽기는 제외한다.

이것은 작은 입력에서의 기능·비용 관찰이다. 각 포맷의 이력·메타데이터·압축과 서버 기준의 JSON/dedup 상태가 달라 같은 byte 수가 같은 제품 기능을 뜻하지 않는다. 5회 표본의 시간으로 엔진 성능 순위를 만들거나 대표 캔버스·네트워크의 지연 목표를 통과했다고 판단하지 않는다. 실행 환경은 macOS arm64·Node 22.16.0이며 Loro·Automerge native Rust build, 브라우저 IME, tree move/delete, 다른 OS와 실제 서버 운용은 이 비교에서 실행하지 않았다.

### 설치 metadata·라이선스·MSRV

Loro·Automerge는 루트 devDependencies에만 정확한 버전으로 설치했고 비교 스크립트에서만 import한다. 제품 앱의 runtime import에는 추가하지 않았다. 설치된 LICENSE의 MIT 본문과 해시·package metadata를 실행 기록에서 확인한다. npm registry에서 2026-10-21에 확인한 발행일은 Loro 1.16.4가 2026-09-30, Automerge 3.5.0이 2026-09-16이며, 최근 release의 존재가 장기 운영 지원을 보장하지는 않는다. [Loro registry](https://registry.npmjs.org/loro-crdt), [Automerge registry](https://registry.npmjs.org/@automerge%2Fautomerge)

| 조건 | 확인 결과 |
| --- | --- |
| 개발 의존성 크기 | registry unpacked 기준 Loro 20,760,604 bytes, Automerge 47,529,812 bytes. 비교용 JS/WASM package 크기이며 브라우저 제품 bundle 크기가 아님 |
| JS 플랫폼 | Loro·Automerge는 Node/browser 관련 entry를 제공하지만 npm `engines` 최소 버전은 명시하지 않음. 실제 실행 성공은 이 기록의 Node/OS 범위에 한정 |
| Yrs 0.24 | 내려받은 Cargo.toml의 license MIT·edition 2018·명시 rust-version 없음 확인. WorkAnything Rust 1.88 build/test와 실제 서버 E2E를 별도로 실행했으며 이것을 upstream 전체 MSRV 선언으로 일반화하지 않음 |
| Loro native | npm gitHead `45708d059d8620fb53066c9f86cefa1601e0e1c6`의 core crate는 1.16.2·MIT·edition 2021이며 core/workspace에 rust-version이 없음. native MSRV는 미확정 |
| Automerge native | npm gitHead `4d2a8f6bfecfb7f1e4fca126e6d2122ac526f903`의 core crate 0.12.0은 Rust 1.90.0을 명시. 현재 제품 MSRV 1.88에 이 버전의 native crate를 그대로 추가하지 않음 |

Native metadata 근거: [Loro 고정 commit Cargo.toml](https://raw.githubusercontent.com/loro-dev/loro/45708d059d8620fb53066c9f86cefa1601e0e1c6/crates/loro/Cargo.toml), [Automerge 고정 commit Cargo.toml](https://raw.githubusercontent.com/automerge/automerge/4d2a8f6bfecfb7f1e4fca126e6d2122ac526f903/rust/automerge/Cargo.toml). JS package 실행 성공으로 Rust crate 호환성을 대체하지 않는다.

### 현재 채택 판단

**현재 제품은 Yrs/Yjs를 유지한다.** 세 CRDT 모두 시험한 동시 입력·오프라인 변경은 보존했지만, Yrs/Yjs에는 현재 Rust 서버·CLI·CodeMirror와 실제 update 호환·개인별 undo·복구를 통과한 제품 통합 근거가 있다. 속성 LWW만으로는 위치가 다른 본문 입력도 유실되어 본문 협업 엔진으로 채택하지 않는다. Loro는 이동 트리 요구를 검증할 대안으로 유지하며, Automerge는 충돌 값 보존 장점과 별도 undo·native MSRV 과제를 함께 평가한다. 작은 byte/시간 관찰만으로 엔진 우열을 단정하지 않는다.

## 결론과 비교 순서

**Yrs/Yjs와 Loro를 같은 작은 캔버스로 우선 비교하고, Automerge를 이력·문서 중심 대안으로 둔다.** 셀프호스팅은 어느 후보를 선택해도 첫 프로토타입부터 검증한다.

| 우선 비교 조합 | 유리한 조건 | 우리가 구현·검증할 부분 |
| --- | --- | --- |
| Yrs/Yjs + Rust 서버 또는 Y-Sweet | 웹 텍스트·코드 편집기와 Rust CLI를 연결 | 정확한 프로토콜 버전, 프레임 트리·이동 규칙, 계정·ACL·저장 운영 |
| Loro + Rust protocol server 또는 자체 서버 | 프레임 계층·부모 변경·순서 이동을 적극 사용 | 편집기 binding·Undo·presence, 서버 인증·복구·운영 완성도 |
| Automerge + 자체 Rust 서비스 | 문서 이력·분기·충돌 값 보존의 비중이 큼 | Rust/JS repo 호환 경계, 편집기 연결, presence·선택적 undo |
| Rust 서버가 명령 순서를 확정하는 구조 | 온라인 협업과 중앙 권위 모델을 우선 | 동시 텍스트 편집·오프라인 명령 재적용을 별도로 설계 |

Rust만으로 모든 UI를 작성해야 한다는 결정과, Rust가 문서·CLI·서버의 핵심이라는 결정은 구분한다. 네이티브 UI라도 한글 입력·커서·편집기 연결은 직접 검증해야 한다.

## 가장 중요한 요구사항

- 두 사용자가 같은 문서의 **프레임과 본문을 동시에 편집**한다.
- 각자의 변경이 합쳐지고 연결 복구 후 같은 결과를 조회한다.
- 운영자가 자기 서버에 인증·동기화·문서·자산 저장을 설치한다.
- 데스크톱·CLI·agent가 운영자 지정 endpoint와 같은 권한 계약을 사용한다.
- 특정 SaaS 계정·비공개 ticket issuer·외부 license server 없이 핵심 협업이 가능하다.
- 서버 재시작과 다른 서버로의 백업 복원 후에도 계속 편집할 수 있다.

같은 화면 보기, 커서 공유, 브라우저 화면 전송은 유용하지만 본문 동시 편집의 대체물이 아니다. CRDT 라이브러리 하나가 계정·권한·영속 저장·배포까지 제공하는 것도 아니다.

## 후보를 나눠 보는 기준

| 계층 | 담당하는 문제 | 후보 예 |
| --- | --- | --- |
| 문서 엔진 | 텍스트·map·list·tree 변경의 병합 | Yrs, Loro, Automerge |
| 동기화 프로토콜 | 변경 교환·상태 비교·재접속 | y-sync, Loro protocol, Automerge sync |
| 서버·전송 | 연결 수명·문서 room·중계·저장 연결 | Y-Sweet, Loro server, 자체 Rust 서비스 |
| 제품 서비스 | 계정·초대·ACL·자산·운영·백업 | WorkAnything에서 완성할 영역 |
| 편집기 binding | 입력·selection·IME와 문서 엔진 연결 | 각 엔진의 JS binding 또는 native 편집기 어댑터 |

Presence는 별도 수명의 데이터다. 커서·선택·드래그 중간점은 만료시키고, 프레임 위치의 확정값·본문·결정은 영속 문서로 저장한다.

## 1. Yrs / Yjs

Yrs는 Rust에서 Yjs 문서와 프로토콜의 호환을 목표로 한다. Text·Map·Array·XML 계열, origin을 추적하는 UndoManager, Awareness와 sync API가 있다. JS Yjs의 편집기 생태계를 활용하면서 Rust CLI가 같은 문서 형식을 다루는 방향에 적합하다. 선언 라이선스는 MIT다. [Yrs 저장소](https://github.com/y-crdt/y-crdt), [Rust API](https://docs.rs/yrs/latest/yrs/), [Yjs와 편집기 binding](https://github.com/yjs/yjs)

주의할 경계:

- 조사 시 최신 API 문서는 yrs 0.28 계열이며 `small-client`와 과거 Yjs/yrs 조합의 ID 호환 차이를 설명한다. README의 오래된 parity 표만으로 최신 호환성을 판단하지 않는다.
- 현재 Array API에 movable tree 기능이 있다고 가정하지 않는다. 프레임의 `parentId`, 순서, 동시 재부모화와 순환 처리 규칙을 별도로 설계한다.
- Rust와 JS의 텍스트 위치 계산은 UTF-8 byte와 UTF-16 차이를 명시해야 한다. 이모지·조합 문자를 포함한 cursor와 selection을 검증한다.

근거: [Array API](https://docs.rs/yrs/latest/yrs/types/array/trait.Array.html), [OffsetKind](https://docs.rs/yrs/latest/yrs/doc/enum.OffsetKind.html).

**WorkAnything 판단:** 웹 편집기를 사용하는 구성이면 첫 비교 후보. 같은 캔버스를 위한 Rust·JS 버전을 고정하고, update와 텍스트 위치가 양방향으로 일치하는지 먼저 확인한다. Y-Sweet를 선택해도 임의의 최신 Yrs와 자동 호환된다고 간주하지 않는다.

## 2. Loro

Loro는 Rust 기반 CRDT 엔진이며 JS/WASM API도 제공한다. Text·Map·List 외에 MovableList와 MovableTree가 있어 레이어 순서·프레임 부모 변경을 직접 모델링할 수 있다. 공식 텍스트 문서는 ProseMirror·CodeMirror binding을 안내한다. 선언 라이선스는 MIT다. [엔진 저장소](https://github.com/loro-dev/loro), [트리 모델](https://www.loro.dev/docs/tutorial/tree), [텍스트와 binding](https://www.loro.dev/docs/tutorial/text)

로컬 UndoManager, stable cursor와 일시 데이터 API를 조사했다. Undo는 로컬 peer 기준이며 peer ID 변경의 영향을 확인해야 한다. Rust `EphemeralStore`는 존재하지만 TTL 정리를 앱이 주기적으로 수행해야 한다. 문서 요약의 오래된 presence 설명보다 실제 API를 기준으로 검증한다. [Undo](https://www.loro.dev/docs/advanced/undo), [EphemeralStore](https://docs.rs/loro/latest/loro/awareness/struct.EphemeralStore.html)

동시에 같은 이름의 child container를 생성하는 경우 일반 child 생성과 mergeable container의 의미가 다르다. 또한 shallow snapshot이 제거한 과거에 머문 peer의 재접속에는 제한이 있다. 초기 공통 문서 생성과 장기간 오프라인 정책을 함께 정해야 한다. [동기화](https://www.loro.dev/docs/tutorial/sync), [shallow snapshot](https://www.loro.dev/docs/concepts/shallow_snapshots)

**WorkAnything 판단:** 중첩 프레임과 이동이 중심이면 Yrs와 동등한 우선순위로 비교한다. movable tree가 있어도 사용자 의도, 삭제·이동 충돌, 접근 권한이 자동 해결되는 것은 아니다.

## 3. Automerge

Automerge는 Rust 코어와 JS/WASM 경로를 제공하며 map/list/text, rich-text marks, stable cursor, 바이너리 저장과 변경 이력을 다룬다. 같은 속성의 충돌 값도 조회할 수 있어 기획서의 이력·대안 검토에 참고할 만하다. Rust API는 저수준 API이며 공식 문서는 autosurgeon도 안내한다. 선언 라이선스는 MIT다. [저장소](https://github.com/automerge/automerge), [Rust API](https://docs.rs/automerge/latest/automerge/), [충돌 의미](https://automerge.org/docs/reference/documents/conflicts/)

중요한 구분은 **core 형식 호환과 repo 서비스 호환이 다르다**는 점이다. `automerge-repo-rs`는 JS repo와 디스크 형식·WebSocket 프로토콜이 호환되지 않는다고 명시한다. JS 호환을 목표로 하는 `samod`도 조사 시 README에서 experimental이라고 설명한다. [repo-rs](https://github.com/automerge/automerge-repo-rs), [samod](https://github.com/alexjg/samod)

Core sync는 순서가 보장되는 신뢰성 있는 전송을 전제한다. JS Repo의 ephemeral 메시지가 Rust repo에서도 동일하다고 가정하지 않는다. 범용 사용자별 선택적 undo와 movable tree는 이번 자료에서 확인하지 못했으므로 별도 검증 대상으로 둔다. [sync 계약](https://docs.rs/automerge/latest/automerge/sync/), [JS Repo ephemeral](https://automerge.org/docs/reference/repositories/ephemeral/)

**WorkAnything 판단:** 이력 중심 대안으로 유지한다. 자체 Rust 서비스에서 core sync를 사용할 수 있지만, JS repo 서버를 그대로 연결하는 구성을 검증 없이 채택하지 않는다.

## 셀프호스팅 서버와 다른 접근

| 후보 | Rust와의 관계 / 선언 라이선스 | 확인한 범위 | 채택 판단 |
| --- | --- | --- | --- |
| **Y-Sweet** | Rust Yjs 서버 / MIT | filesystem·S3 호환 저장, 자체 auth key·URL 설정, Docker 실행 | Yrs/Yjs 조합의 서버 PoC 후보 |
| **Loro protocol** | Rust protocol·client·최소 async 서버 / MIT | WebSocket, 선택적 SQLite snapshot, auth/storage hooks | Loro 조합의 서버 출발점 |
| **FigCraft 방식** | Rust / MIT OR Apache-2.0 | 서버 순서 기반 property LWW·optimistic client·undo·재연결·독립 서버 | 문서 명령·협업 경계의 로컬 참고 구현 |
| **Hocuspocus** | Node/TypeScript / MIT | Yjs 서버, 인증·readOnly·load/store hook | Rust 외 서버를 허용할 때의 비교 기준 |
| **SpacetimeDB** | Rust 기반 DB·서버, Rust reducer / BSL 1.1 | 서버 권위형 table subscription, standalone 배포 | 텍스트 병합·오프라인과 라이선스 조건을 별도 검토 |
| **iroh** | Rust 전송 계층 / MIT OR Apache-2.0 | QUIC·relay·연결, 자체 relay 운영 | 이후 P2P/LAN 전송 후보 |

### Y-Sweet

자체 운영이 가능하고 Jamsocket SaaS는 필수 조건이 아니다. 기본 `serve`는 디스크에 저장하지 않으므로 영속 경로를 지정해야 한다. 실행 소스에서 `Y_SWEET_AUTH`, `Y_SWEET_URL_PREFIX`, `Y_SWEET_STORE`, `AWS_ENDPOINT_URL_S3`를 확인했다. 우리 계정·공간 ACL을 문서 token 발급과 연결하는 서비스는 따로 필요하다. [실행·저장 문서](https://github.com/jamsocket/y-sweet/blob/main/docs/running.md), [설정 소스](https://github.com/jamsocket/y-sweet/blob/main/crates/y-sweet/src/main.rs)

조사한 history 페이지의 캐시만으로 2026년 유지보수 활동을 확정할 수 없었다. 도입 전 release·이슈 대응·사용하는 Yrs/Yjs 버전·장애 시 내구성을 다시 확인한다. 소스상 기능 지원과 운영 준비 상태를 구분한다. [upstream](https://github.com/jamsocket/y-sweet)

### Loro protocol server

공식 저장소가 Rust 프로토콜·client·최소 서버를 제공한다. SQLite snapshot과 auth/storage hook이 있어 자체 서버 실험에 쓸 수 있다. README의 표현대로 **최소 서버**이며, 계정 관리·운영·백업·장기 재접속을 완성한 제품 서비스로 취급하지 않는다. [공식 protocol 저장소](https://github.com/loro-dev/protocol)

### 서버 권위 방식과 보조 후보

FigCraft의 [collab protocol](../../reference/figcraft/docs/collab-protocol.md)은 서버가 변경 순서를 확정하는 모델이다. 문서 속성 전체를 last-writer-wins로 교체하는 정책을 코드·본문 동시 입력에 그대로 적용하면 한쪽 의도를 잃을 수 있다. [서버 문서](../../reference/figcraft/docs/server.md)는 공유 링크·서버 key 기반 접근을 설명하므로 우리 계정·역할 요구를 별도로 구현해야 한다.

Hocuspocus는 Tiptap Cloud 없이 운영할 수 있는 비교군이지만 Rust 서버는 아니다. [인증·저장 hook](https://tiptap.dev/docs/hocuspocus/server/hooks), [저장소](https://github.com/ueberdosis/hocuspocus)

SpacetimeDB의 table subscription은 CRDT 텍스트 편집 기능과 다르다. 자체 배포 경로가 있으나 현재 루트 라이선스는 BSL 1.1이므로 production·서비스 제공 조건과 선택 component의 라이선스를 확인한 뒤 판단한다. [저장소](https://github.com/clockworklabs/SpacetimeDB), [루트 라이선스](https://github.com/clockworklabs/SpacetimeDB/blob/master/LICENSE.txt)

iroh는 문서 병합 엔진이 아니다. 자체 relay가 가능해도 discovery·relay 설정, 인증과 문서 저장은 별개다. 첫 제품은 운영하기 쉬운 서버 연결부터 검증하고 P2P는 후속으로 비교한다. [iroh](https://github.com/n0-computer/iroh), [relay 운영](https://github.com/n0-computer/iroh/blob/main/iroh-relay/README.md)

## 그대로 채택하기 어려운 참고 구현

**AppFlowy-Cloud:** 현재 공식 README는 archived/no longer maintained 상태와 신규 self-host의 commercial 구성 전환을 안내한다. 과거 Rust 코드의 구조는 참고할 수 있지만 신규 오픈소스 운영 backend의 우선 후보에서는 제외한다. [현재 upstream 안내](https://github.com/AppFlowy-IO/AppFlowy-Cloud)

**OpenPencil:** 공개 협업 core·transport·host가 있지만 production ticket issuer/provider는 별도 조건으로 명시되어 있다. 로컬 clone이 있다는 이유만으로 외부 의존성 없는 production 셀프호스팅을 확보한 것은 아니다. 경계 설계 자료로 활용하고, 우리 서비스의 자체 인증을 설계한다. [op-collab README](../../reference/openpencil/crates/op-collab/README.md), [auth bridge NOTICE](../../reference/openpencil/crates/op-auth-bridge/NOTICE)

**Desigma:** 조사한 모델은 single-user 보드 설명을 포함한다. 노드와 입력 처리 참고 자료이며 실시간 협업 서버 후보로 세지 않는다. [레퍼런스 조사](../../reference/README.md)

## WorkAnything의 최소 자체 운영 구성 제안

```mermaid
flowchart LR
    Desktop["데스크톱 A / B"] <-->|"인증된 동기화 + presence"| Server["WorkAnything 자체 서버"]
    CLI["Rust CLI / agent"] <-->|"같은 문서·권한 계약"| Server
    Server --> Identity["운영자 계정 · 공간 ACL"]
    Server --> Documents["변경 기록 · snapshot"]
    Server --> Assets["이미지 · 첨부 저장"]
    Documents --> Backup["백업 · 복원"]
    Assets --> Backup
    Identity --> Backup
```

처음에는 작은 배포 단위로 시작한다. 자체 Rust 서비스를 선택한다면 HTTP/WebSocket 서버, 저장 어댑터, 선택한 문서 엔진을 결합하고 계정·초대·자산 API를 제공하는 방향이다. 파일/SQLite와 로컬 자산 저장부터 검증하고, 다중 인스턴스·외부 DB·S3 확장은 필요가 확인되면 추가한다. 구체 crate와 데이터베이스는 아직 확정하지 않았다.

Y-Sweet나 Loro 서버를 재사용하면 문서 동기화 프로세스가 하나 더 생길 수 있다. 배포 구성이 몇 프로세스이든 운영자가 모든 필수 구성 요소를 소유하고 복원할 수 있어야 한다.

권한은 CRDT에 맡기지 않는다. 서버는 문서 연결·쓰기 권한과 회수를 처리해야 한다. 프레임별 필드 권한까지 추가하려면 바이너리 update의 검증·거부·클라이언트 복구를 따로 설계해야 한다. 첫 단계는 문서 단위 역할부터 검증한다.

병합은 사용자 의도까지 보장하지 않는다. 같은 프레임의 이동, 서로 교차하는 parent 변경, 삭제된 부모의 자식 처리에 대해 수렴하는 제품 규칙을 정한다. 단순히 로컬 명령을 transaction으로 묶는 것만으로 원격 충돌 문제가 해결된다고 간주하지 않는다.

## 동일 조건으로 비교할 PoC

| 실험 | 입력 | 통과 기준 |
| --- | --- | --- |
| 실제 동시 편집 | 데스크톱 2개 + Rust CLI 1개 | 프레임·본문 변경이 서로 반영되고 재접속 후 동일 상태 |
| 텍스트와 IME | 한글 조합, 이모지, 결합 문자, 원격 삽입·삭제 | 문자·selection·cursor 손상 없음 |
| 트리와 순서 | 같은 프레임 이동, 교차 재부모화, 부모 삭제·자식 수정 | 중복·순환·설명되지 않는 노드 소실 없음 |
| 사용자별 undo | 각자의 편집과 agent batch | 다른 사용자의 무관한 변경 보존 |
| 재접속 | 연결 끊김·중복·프로세스 재시작·오래된 snapshot | 해당 프로토콜의 전송 전제를 지키며 복구, 불가능한 경우 명확한 resync |
| 자체 운영 | 자체 계정·URL·저장소, 외부 SaaS 없는 환경 | 생성·초대·편집·첨부·백업·새 서버 복원 완주 |
| 권한 회수 | editor→viewer 전환, 연결 중 접근 취소 | 이후 쓰기 거부와 클라이언트의 명확한 상태 |
| 비용 | 같은 프레임 수·텍스트·작업량 | 초기 로딩·메모리·snapshot 크기·p50/p95·rejoin 시간을 동일 조건으로 기록 |

패킷 순서가 필요한 엔진에 비순서 전송을 그대로 연결하지 않는다. 전송 어댑터의 책임과 엔진의 병합 책임을 각각 시험한다. 공식 벤치마크 수치를 서로 다른 조건에서 가져와 순위를 매기지 않는다.

## 결정 기준

1. 자체 운영에서 핵심 협업을 끝까지 재현할 수 있는가.
2. 텍스트와 프레임 계층의 동시 편집이 사용자 기대와 맞는가.
3. native Rust·웹 편집기·CLI 사이의 형식과 protocol이 검증됐는가.
4. 삭제·undo·장기 오프라인·서버 재시작 결과를 설명하고 복구할 수 있는가.
5. 유지보수·라이선스·업그레이드 경로를 감당할 수 있는가.

이번 조사는 스택 확정이 아니다. 우선 두 조합(Yrs/Yjs, Loro)을 동일 PoC로 좁히고 결과를 [TODO](../../TODO.md)와 [MVP 로드맵](mvp-roadmap.md)에 반영한다. 새 후보 저장소는 아직 `reference/`에 추가하지 않았다.

## 실제 제품 저장 상태·성능 — 2026-10-21

11:25~11:26 KST의 `task verify:performance`는 고정한 Rust release binary·생산 웹·실제 Chromium 156.0.8078.4의 독립 사용자/IndexedDB/연결 두 개를 사용했다. [원시 수치·artifact hash](evidence/2026-10-21-sync-performance.json)에 입력 24회씩의 모든 sample, 재접속, 양방향 트래픽을 기록했다. 원본은 `.analysis/product-runs/2026-10-21T02-25-35-720Z-performance-c5c2a5f8/`이며 실행 중 추적한 소스 변화는 없었다. 5개 경로는 25.6초에 통과했다.

| 오브젝트 수 | 추가 편도 지연 | 입력→상대 표시 p50 | p95 | 재접속→상대 반영 |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 0ms | 42.8ms | 47.8ms | 81.9ms |
| 100 | 50ms | 142.9ms | 145.6ms | 363.5ms |
| 1,000 | 0ms | 107.2ms | 128.2ms | 802.6ms |
| 1,000 | 50ms | 194.5ms | 224.9ms | 800.2ms |

문서는 포스트잇·Markdown과 각 배경 오브젝트의 360자 본문으로 구성하며 화면에 표시되는 오브젝트는 1개다. 화면 밖 콘텐츠는 mount하지 않지만 문서·레이어 목록·서버 검증에는 전체가 남는다. 각 조건에서 p95 목표는 추가 지연 0ms일 때 500ms 미만, 50ms일 때 750ms 미만, 재접속은 5초 미만으로 정하고 검사한다. 목표를 맞추기 위해 실제 실패한 sample을 제외하지 않는다.

입력 측정은 실제 키 입력의 `beforeinput` 시점부터 상대 본문 DOM 변경 뒤 두 animation frame까지다. 같은 호스트의 고해상도 clock을 사용한다. WebSocket proxy는 실제 서버 연결을 유지하면서 양쪽 각 메시지에 고정 지연을 추가하며 손실·대역폭 제한은 없다. 트래픽은 두 client의 WebSocket JSON payload 합계로, 24회 입력의 송신 약 9.9~12.4KB·수신 약 51.1~63.0KB다. TLS/TCP overhead는 포함하지 않는다. 재접속 수치는 조건별 한 번이며 물리 WAN·모바일·손실망·5,000개 상한 성능으로 일반화하지 않는다.

같은 실행은 실제 IndexedDB write를 abort해 기기 저장 오류·사본 export 표시를 확인하고, 서버 ACK와 다른 참여자 반영은 계속 진행되는지 검증했다. 오프라인 입력은 기기 트랜잭션 완료 후에만 저장됐다고 표시한다. [오류 상태 화면](../screenshots/product-observability-2026-10-21/01-storage-error.png)은 서버 저장 성공과 기기 저장 실패를 동시에 보여 준다. 참여자 반영은 client의 적용 응답이며 사람이 읽었다는 뜻이 아니다.

앞선 debug 실행 `.analysis/product-runs/2026-10-21T02-20-23-840Z-performance-ce1793c5/`은 1,000개 문서 생성 중 180초 timeout으로 실패했다. 신규 빈 review마다 모든 역사 CRDT를 복원해 비교하던 불필요한 비용을 제거하고 작성자 보호·개인 undo·snapshot 복원 4개 회귀를 통과했다. 최종 측정은 release build이므로 이전 debug와의 시간 차이 전부를 이 수정의 효과라고 주장하지 않는다. 서버의 Prometheus histogram은 검증·commit 처리 시간이며 위 입력→표시 측정과 별도다.

## 제품 충돌 규칙과 삭제 전 기기 사본 — 실행 검증

[2026-10-21 실제 서버·생산 웹 4개 시나리오](evidence/2026-10-21-conflicts.json)는 서로 다른 인증·IndexedDB를 쓰는 두 브라우저에서 56.6초에 통과했다. `task verify:conflicts`가 빌드된 웹·서버를 임시 디렉터리에 고정해 실행하고 원본 사용자 데이터는 사용하지 않는다.

| 겹치는 변경 | 제품 규칙과 검증 |
| --- | --- |
| 같은 속성·부모·z 값 | Yjs map의 결정된 충돌 순서를 따른다. 실제 벽시계의 마지막 입력이라는 뜻은 아니다. 다른 속성의 너비·높이는 각각 보존하고 두 UI·서버 결과를 비교한다. |
| 부모 순환 | 서버가 변경을 거부한다. 로컬 렌더러는 순환·깊이를 제한해 오류 배너·사본 내보내기·수정을 계속 사용할 수 있게 한다. 관계 수정 뒤 열린 socket도 교체해 인증·state vector를 다시 교환한다. |
| 부모만 삭제하는 명령 | 자식과 원래 parent 참조를 보존하고 캔버스에 독립적으로 표시한다. 부모를 자동으로 되살리지 않는다. |
| GUI에서 선택한 부모와 하위 항목 삭제 | 현재 선택에 포함된 하위 항목의 삭제가 동시 본문 입력보다 우선한다. 삭제자의 undo는 삭제 시점 내용을 복원한다. 원격 삭제와 겹친 다른 기기의 편집은 그 기기의 삭제 전 사본으로 내보내고 새 ID로 가져와 복구한다. |
| Markdown·코드·Mermaid 본문 | Y.Text 위치 기반 병합으로 같은 위치·다른 위치의 한글·이모지 입력을 보존한다. 본인 undo가 상대 입력을 지우지 않는지 두 앱과 서버에서 확인한다. |

삭제 전 사본은 공유 CRDT와 별도로 사용자·캔버스별 IndexedDB custom store에 저장한다. 최근 20묶음·약 32MiB 범위에서 보관하며 새로고침 후 내보내기와 실제 재가져오기를 검증했다. 기기 저장 실패는 사본 파일을 내보내도록 알린다. 보관함은 공유 서버 백업이나 무한 이력을 대신하지 않는다. 다른 기기·에이전트로 자동 전송하거나 삭제된 내용을 자동 복원하지 않는다.

숫자 필드를 실제로 변경하지 않은 focus/blur는 mutation을 만들지 않는다. 재접속 시 누락된 leave 이벤트의 오래된 peer를 비우고 현재 참여자를 다시 찾는다. presence는 40ms 구간에서 합치되 마지막 커서·선택·카메라는 trailing 전송하며, 본문 편집 상태·오브젝트 선택·본문 선택 범위·커서를 표시한다. 송신을 실제로 중단한 뒤 35초 만료 기준과 15초 정리 주기에 따라 사라지는지 확인했다.

이전 Chromium CDP composition(ㅎ→한글) 시험은 OS 입력기와 구분해 보존한다. 후속 [실제 Linux IBus Hangul 시험](evidence/2026-10-21-linux-ime.json)은 visible X11 Chromium과 XTest 키를 사용해 세 본문·동일 조합 시작 index·실제 커서/선택·재접속과 권한 회수를 통과했다. 조합 중 받은 원격 메시지는 유한 큐에서 최종 native input 뒤 적용하며 현재 권한·socket을 다시 확인한다. [조합/한도/복구 계약과 초기 ㅎ중복 오류](linux-input-verification.md)를 따른다. 물리 키보드·사람 입력이나 모든 OS의 후보창 검증으로 확대하지 않는다. 기존 숫자 덮어쓰기, 순환 렌더러 crash, 재접속 중복 peer와 테스트 선택자·원격 커서 비교 실패 원본도 보존한다.
