# Progressive UI 제품 구현·검증 기록

2026-10-24, macOS ARM64. [기획서](README.md)의 PUI-01~PUI-06을 구현 범위로 사용했다. 기획·조사 당시 미구현이라는 문구는 역사 기록으로 보존한다. 이 기록의 실행 근거는 새 React 경로의 결과이며 과거 Rust/오브젝트 UX 결과를 전용하지 않는다. **전체 기능 완료로 표시하지 않는다.**

## 구현한 제품 경로

### 새 캔버스의 shadcn/ui 쇼케이스 템플릿

최신 후속 요청으로 개인 작업을 Canva식 **썸네일 그리드 홈**으로 바꿨다. 홈의 ‘새 캔버스’ 또는 ‘shadcn/ui 쇼케이스’ 카드를 한 번 누르면 자동 이름으로 새 문서를 생성·저장하고 편집기로 연다. 별도 ‘새 개인 캔버스’ 버튼과 개인 캔버스 생성 다이얼로그를 제거했다. 이름은 생성 후 기존 상단 이름 변경에서 수정한다. 기존 문서는 아래 ‘내 캔버스’ 그리드에서 연다. 개인 작업으로 돌아갈 때는 현재 편집 저장을 기다리고, 실패하면 편집기를 유지한다. 썸네일은 정적인 대표 미리보기·문서 표지이며 전체 iframe이나 실제 캔버스 캡처를 홈에 적재하지 않는다.

쇼케이스는 json-render 기반 정식 UI 화면 10개를 3열로 배치한다. 16종 컴포넌트, 버튼 variant·비활성 상태, 입력·예제값 채우기, 표·탭, 밝은/어두운 테마·Skeleton·모달, 목록→상세→완료 흐름을 포함한다. 모델 호출이나 로그인은 개인 템플릿 생성의 조건이 아니다. 팀 캔버스 생성창의 템플릿 선택은 앞선 구현을 유지한다.

템플릿은 생성 시 새 화면·요소·연결 ID를 만들고 `childOrder` 정본으로 저장한다. 기존 캔버스에는 추가하지 않는다. Electron 개인 owner는 기존 생성 transaction에 초기 문서를 함께 저장하고, 팀 서버는 공통 core/UI·plugin/review 검증 후 초기 state를 넣은 canvas row를 생성한다. 웹 개인 저장은 새 문서 DB를 먼저 확정한 뒤 metadata를 공개하며, 실패 정리는 아직 공개하지 않은 새 DB에만 한정한다. 기존 canvas category와 빈 캔버스 생성은 유지한다.

구현: [템플릿 팩토리](../../../apps/web/src/canvasTemplates.ts), [개인 그리드 홈·원클릭 생성](../../../apps/web/src/PersonalWorkspace.tsx), [썸네일](../../../apps/web/src/CanvasTemplateThumbnail.tsx), [홈 스타일](../../../apps/web/src/personal-home.css), [팀 생성 선택창](../../../apps/web/src/App.tsx), [개인 저장](../../../apps/web/src/personalStore.ts), Rust `routes.rs`·`store.rs`·`personal_owner.rs`의 optional `initialObjects` 계약. 쇼케이스의 어두운 기본색은 흰 버튼 글자의 대비를 위해 `#4169e1`로 조정했다.

**확인 범위:** 이 후속 변경은 TypeScript·Rust 컴파일/빌드만 확인한다. 사용자의 직접 테스트 지시에 따라 템플릿 생성·새 시각·입력·저장·협업·Electron E2E는 실행하지 않았다. 아래 이전 기능 검증 결과를 새 템플릿의 통과 근거로 재사용하지 않는다. 현재 실행 중인 구 Rust owner에는 새 생성 계약이 없으므로 개발 앱은 `task desktop:dev`를 종료 후 다시 실행해야 한다.

### 화면 편집과 생성·시연

로그인 없는 개인 캔버스의 ‘오브젝트 더 보기 → UI 화면’에서 시작한다. 모델 없이도 문구·속성·테마·컴포넌트·UI Spec JSON을 편집하고 저장한다. ‘3화면·모달 예제 추가’는 목록·상세·완료·확인 화면을 캔버스 아래에 배치한다. 연결 모드에서 출발 요소와 목적 화면·동작을 지정하고 Play로 실제 클릭·입력을 시연한다. Play의 화면 집합은 시작 시 복사하며 설계 문서와 사용자별 입력·history·overlay 상태를 분리한다.

생성은 ‘점진 생성 · 개인 초안’에서 선택한다. ‘고정 스트림 예제’와 ‘선택한 모델로 생성’을 구별한다. 전자는 실제 JSONL 패치를 순차 발행하는 명시적 fixture 송신원이며, 완성된 JSON을 받은 뒤 렌더 타이머로 쪼개는 효과가 아니다. 모델 경로는 HTTP SSE 또는 승인한 CLI stdout의 도착 청크를 종료 전에 전달한다. 완성본 전용 연결은 `final-only`로 표시한다. source와 capability는 서로 다른 정보다.

생성 초안은 개인 저장소에 남고 공유 문서에 자동 적용하지 않는다. 중단·문서/대상 전환 뒤에는 이전 실행을 퇴역시키고 늦은 패치를 거부한다. 불완전 초안도 JSON으로 수동 복구할 수 있다. ‘원본 화면 보기’는 보존 초안을 숨기며 다시 열 수 있다. 적용은 대상·권한·기준 화면과 현재 revision을 확인한 뒤 하나의 undo 단위로 확정한다. 적용된 초안의 개인 저장 레코드는 쓰기 큐 뒤에서 삭제한다.

Spec 파일, 기존 portable ZIP, 고정 renderer·CSS·전체 고지가 포함된 독립 재생 HTML을 내보낸다. 화면 연결의 dependency closure와 import ID remap을 포함했다. 지원하지 않는 카탈로그는 원문을 유지하고 실행하지 않는다. 같은 제품 카탈로그의 버전 변경은 diff·검증된 미리보기·별도 적용·개인 원문 백업·undo 경로로 검토한다. 임의 패키지를 자동 설치하지 않는다.

## 중요한 구현 선택

**표현 후속:** 아래 1.0.0 기록 이후 사용자 요청에 따라 [1.1.0 반응형·독립 스타일·Image 계약](presentation.md)을 추가했다. 1.0.0 문서의 재생을 유지하며 새 표현 기능의 검증은 [별도 기록](presentation-validation.md)으로 구분한다. 앱 디자인 시스템을 시안에 적용하지 않는다.

- **카탈로그:** `wa.shadcn.mockup@1.0.0`의 16종과 6개 시연 동작만 허용했다. UI Spec이 정본이며 임의 HTML·JavaScript·CSS·표현식·실제 URL 요청·기기 실행을 허용하지 않는다. 실제 설치 버전·peer·라이선스·번들 비용은 [의존성 기록](dependencies.md)에 있다.
- **문서:** 화면은 `ui-screen` 오브젝트 하나다. `data.progressiveUi`의 요소·props·연결을 ID별 중첩 Y.Map으로 저장한다. 자식 순서는 원자적인 큰 배열 대신 `childOrder` map으로 보존하고 renderer/외부 Spec에는 표준 `children` 배열로 변환한다. 서로 다른 자식 삽입은 수렴하며 같은 키 경쟁은 Yjs 계약을 따른다.
- **검증:** TypeScript와 Rust `wa-core`에서 제품 schema·한도·순환·복수 부모·동작을 검사한다. 카탈로그 불일치는 실행 차단과 원문 복구로 처리한다. 프레임은 별도 opaque origin·nonce·CSP로 격리하고 Electron preload·개인 저장·인증을 전달하지 않는다. 매 패치마다 iframe을 재생성하지 않는다.
- **입력:** 배치 모드는 프레임 위 투명 hit 영역에서 기존 캔버스의 실제 pointer/wheel/Space 처리를 사용한다. 편집·연결 모드는 요소 ID를 선택하고 Play가 실제 입력을 소유한다. 네이티브 dialog와 iframe 내부 portal의 경계, 화면별 입력과 초점 복구를 따로 다룬다.
- **모델:** 기존 개인 profile과 실행 승인을 재사용한다. 원래 final-only인 agent proposal worker는 보존하고 전용 `wa agent ui-stream`을 추가했다. 새 WorkAnything AI 과금·자동 모델 전환·MCP는 도입하지 않았다. CLI·Electron 전송 근거는 [전송 기록](../../../.analysis/progressive-ui/transport/README.md)에 있다.
- **참고 소스:** FigCraft `594dc8c`의 `crates/doc/src/proto.rs`, Desigma `db4a3cd`의 `crates/desigma-doc/src/prototype.rs`에서 typed action 분리를, OpenPencil `d155cd0`의 `crates/op-preview-core/src/lib.rs`에서 작성 문서와 실행 상태 분리를 비교했다. 실제 checkout HEAD를 대조하고 해당 소스를 읽었으며 코드를 복사하지 않았다. 이 세 프로젝트의 실행 성공을 새 기능의 근거로 삼지 않는다.

주요 파일: [문서·Play 모델](../../../apps/web/src/progressiveUi.ts), [공통 Rust 검증](../../../crates/wa-core/src/progressive_ui.rs), [스트림 경계](../../../apps/web/src/progressiveStream.ts), [개인 초안](../../../apps/web/src/progressiveSession.ts), [제품 패널](../../../apps/web/src/ProgressivePanel.tsx), [격리 renderer](../../../apps/web/src/progressiveRenderer.tsx), [CLI](../../../crates/wa-cli/src/progressive_stream.rs), [Electron bridge](../../../apps/desktop/progressive-stream.cjs).

## 독립 검증과 실행 상태

단위 테스트·빌드·실제 실행·협업·자체 운영을 구분한다. 아래 표는 하위 근거의 범위만 인정한다.

| 범위 | 실제 확인과 근거 |
| --- | --- |
| 단위·타입 | 웹 30파일·215 테스트와 TypeScript 통과. TS/Rust 검증, UTF-8 모든 byte 분할, 반쪽 JSONL, 중복/누락/역순, 잘못된 type/props/action, 취소·퇴역 실행·초안 저장 경쟁, 요소/연결/순서 수렴, ZIP 왕복, migration version-only 변경, 가상 입력의 최신 액션 적용을 검사했다. [최종 단위 결과](../../../.analysis/progressive-ui/state-fix-web-tests.log) |
| Rust·Electron 정책 | wa-core 15개, wa-server 88개, CLI 29개, Electron 37개 회귀 통과. 첫 서버 실행의 loopback/PTY 권한 실패는 sandbox 밖 동일 검사로 분리했다. [서버 최종 로그](../../../.analysis/progressive-ui/server-tests-escalated.log), [CLI·정책 기록](../../../.analysis/progressive-ui/transport/README.md) |
| 빌드 | 가상 입력 수정까지 포함한 `task build:web` 통과. [생산 빌드 로그](../../../.analysis/progressive-ui/build-web-state-fix.log). ProgressivePanel은 min 1,442.38kB / gzip 349.85kB였다. `task fmt`·TypeScript·변경 Rust package clippy도 통과. 전체 workspace check 또는 패키지 release 성공으로 일반화하지 않는다 |
| 독립 renderer | 입력·이동·모달·Escape·뒤로 가기·오프라인 재생·부분 props, 3 viewport × 3 CSS zoom과 빈/오류 화면. [실행·측정](renderer-validation.md), [화면](../../screenshots/progressive-ui-renderer-2026-10-24/README.md) |
| 전체 카탈로그 | 별도 실제 회귀 2개에서 16종 전체 표시·Grid 반응형·Table 행/열·Skeleton 치수·한글 입력·Select·Checkbox·Tabs·Dialog와 authored disabled를 확인했다. 원문 불변·외부 HTTP 요청/브라우저 예외 0. [원본](../../../.analysis/progressive-ui/catalog-showcase-run-01/catalog-showcase.json), [화면](../../screenshots/progressive-ui-renderer-2026-10-24/catalog-catalog-showcase-run-01/README.md) |
| 수신 파이프라인 성능 | 실제 UiStreamRun→부분 Spec→ProgressiveFrame→opaque DOM 경로의 100/500요소 × 1/4/12 resident 화면 × local/10ms 청크 조건 p95는 26~35ms였다. UTF-8 분할과 모든 stable ID의 최초 DOM 표본을 포함했다. [범위·원자료](renderer-validation.md#수신-파이프라인-후속-측정). 모델·프로세스·네트워크·저장·전체 앱 지연은 포함하지 않는다 |
| 실제 모델 | 캐시 Qwen 0.5B의 자유 출력은 전송에 성공해도 잘못된 Spec으로 거부했다. 별도 명시적 GBNF 구조 제약 서버에서는 실제 토큰으로 5개 패치·4개 요소를 생성했다. [실제 수신 원문](../../../.analysis/progressive-ui/transport/constrained-events-2.jsonl), [구조 제약](../../../.analysis/progressive-ui/transport/ui-layout.gbnf). 고정 구조 안의 문구 생성 결과이며 자유 생성 품질·일반 모델 호환을 증명하지 않는다 |
| 실제 Electron | 별도 새 프로필·현재 소스·실제 Rust owner의 최종 run12에서 고정 fixture와 실제 모델의 종료 전 조립, 수동 편집·본문 선택·모드 경계, 화면 연결·버튼/Tab/Enter/입력·모달·back/reset, 원문 불변·종료 후 재열기, native DownloadItem 저장·카탈로그 검토/원문 보존/undo·redo 통과. 페이지 예외 0. [최종 결과](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/result.json), [실제 화면과 입력 근거](../../screenshots/progressive-ui-electron-2026-10-24/README.md), [진단 구분](../../../.analysis/progressive-ui/transport/electron-final-findings.md). 45% 축소 iframe의 Playwright 좌표 오류는 물리 좌표 입력으로 구분했으며 제품 선택·권한 동작을 우회하지 않았다 |
| 협업 | 실제 두 계정·두 Chromium·격리 Rust 서버에서 동시 props/자식/연결 수렴, 개인 undo, 오프라인 재접속, editor→viewer 편집 권한 회수, 서버 재시작 후 복구·개인 Play 분리 통과. [최신 실행 원본](../../../.analysis/progressive-ui/collaboration/run-07/collaboration/evidence.json) |
| 자체 운영 | 새 Linux ARM64 이미지·별도 named volume·외부 route 없는 namespace에서 production UI 편집·저장·재열기·Play·정지 백업·새 volume 복원·같은 계정/문서/재생을 통과했다. [별도 설치 보고서](selfhosting-validation.md), [화면](../../screenshots/progressive-ui-selfhost-2026-10-24/README.md). 최초 표준 Task 빌드의 npm ECONNRESET와 npm 재시도/timeout 옵션을 한정한 실제 성공을 구분한다. 같은 Mac의 Linux 컨테이너이며 다른 물리 서버·TLS·장기 운영 검증은 아니다 |

### PUI-01~PUI-06 판정

| 단계 | 현재 상태 |
| --- | --- |
| PUI-01 | 배포물 재조회·정확 lock·고지·16종 renderer·생산 빌드 구현. 최종 run12의 실제 Electron에서도 고정 카탈로그 화면·입력을 확인했다 |
| PUI-02 | 수동 생성·요소/JSON·테마 편집·개인 저장 통합. 최종 run12의 새 프로필에서 수동 편집·저장·종료 후 같은 프로필 재실행과 5개 화면 복구를 확인했다 |
| PUI-03 | SSE/stdio 경로·부분 미리보기·중단·수동 인수·검토 적용 구현. 실제 Electron에서 고정 fixture와 별도 구조 제약 Qwen의 149개 수신 envelope·5개 유효 패치, 종료 전 1→2→3→4개 요소 표시를 확인했다. 자유 모델의 무효 출력 실패는 보존하며 일반 자유 생성 품질로 확대하지 않는다 |
| PUI-04 | 요소 연결과 3화면+모달, navigate/back/openOverlay/closeOverlay/setMockState/resetFlow 구현. 직접 입력값이 새 가상 값보다 우선하던 결함은 공통 helper로 수정했다. 실제 Player/portable·ID/name 4조합과 reset, 수정 소스의 실제 Electron embedded/portable/reopened 18단계에서 최신 액션 반영·원문 불변을 확인했다. [수정 기록](../../../.analysis/progressive-ui/state-fix-candidate/README.md), [실제 Electron 결과](../../../.analysis/product-tests/runs/2026-10-24T11-07-20-243Z-43192-f30a88cc/electron-mock-state/result.json) |
| PUI-05 | 실제 서버 두 사용자의 동시 편집·개인 undo·오프라인·편집 권한 회수·재시작, 개인 재생 분리 통과. 전체 접근 `none` 회수와 다른 기기/OS는 후속 |
| PUI-06 | 고정 renderer 독립 재생·ZIP·카탈로그 검토/복구·시각/제한적 성능 구현. 별도 Linux 폐쇄망 설치·저장·백업/복원·재생도 통과했다. 후속 실제 대상 사용자 검사는 사용자의 ‘테스트는 내가 직접합니다’ 지시에 따라 인계했으며, 결과 확인 전 전체 완료로 표시하지 않는다 |

### V01~V14 판정 경계

| ID | 상태·한계 |
| --- | --- |
| V01 | 고정 fixture와 실제 Electron 모델 연결에서 종료 전 유효 요소 추가 표시를 확인했다. 실제 모델 종료 수신 1792838633720ms 전에 1개(1792838632730), 2개(1792838633049), 3개(1792838633342), 4개(1792838633718)가 별도 DOM 렌더로 관찰됐다. [수신·표시 원자료](../../screenshots/progressive-ui-electron-2026-10-24/README.md) |
| V02 | 모든 UTF-8 byte 분할·JSONL 분할·중복/누락/역순·참조 선도착·안전 경계 단위 테스트 통과 |
| V03 | 실제 로컬 모델 SSE/CLI 전송과 최종 run12 Electron의 수신·표시 대응 통과. 실제 Qwen 구조 제약 실행의 runId로 분리한 149개 envelope와 5회 유효 패치 반영을 확인했다. 고정 fixture·자유 생성의 무효 출력·구조 제약 생성 결과를 각각 구분한다 |
| V04 | invalid type/props/action·실행 경로·한도 거부 및 마지막 정상 초안 보존 검사. 임의 코드 실행 없음 |
| V05 | 실제 Electron 새 프로필에서 Enter 문서 전환·Delete 생성 대상 삭제 시 취소와 초안 보존, 취소된 실제 실행의 늦은 유효 패치 거부·상태 불변, A/B 문서·새 화면 오염 없음, undo로 원본 복구·초안 재표시·다운로드를 확인했다. 사용자 평가 창과 분리한 숨김 Electron 창의 CDP 입력이며 새 전용 삭제 복구 UI는 없다. [실행 원본](../../../.analysis/product-tests/runs/2026-10-24T10-52-49-785Z-37345-ac950687/electron-v05/result.json) |
| V06 | 최종 run12의 새 프로필 실제 Electron에서 AI 없는 화면 생성·수동 수정·개인 저장과 종료 후 동일 프로필의 5개 오브젝트 재열기를 확인했다. 로그인과 모델 호출 없이 시작하는 경로다 |
| V07 | 실제 Electron의 미선택 본문·축소 iframe 요소 선택, 배치/편집/연결/Play 입력 경계, Space pan과 Tab/Enter/Escape를 확인했다. Playwright의 45% 축소 iframe 좌표 계산 오류는 내부 DOMRect와 실제 frame 크기의 물리 좌표로 진단·보정한 자동화 입력 근거이며 제품 선택 버그로 판정하지 않는다 |
| V08 | 실제 브라우저와 최종 run12 Electron에서 3화면·모달의 직접 버튼 이동·입력·back/reset과 Play 전후 설계 원문 불변을 확인했다 |
| V09 | 독립 renderer 9개 viewport/CSS zoom 조합과 빈/오류 캡처·모달 clipping 확인. 승인된 사용자 평가·OS 배율·스크린리더는 미실행 |
| V10 | 실제 두 사용자·서버에서 동시 편집·개인 undo·오프라인·편집 권한 회수·서버 재시작 통과. 전체 접근 회수는 별도 |
| V11 | 두 사용자의 실제 Play 이동·입력·모달이 상대 재생·설계 문서에 영향 없음 |
| V12 | 준비한 의존성으로 새 Linux ARM64 이미지·새 volume 설치, 외부 route/DNS 차단 상태의 접속·GUI 편집·저장·재열기·Play·portable replay·정지 백업·새 volume 복원과 원래 계정/문서/재생을 통과했다. [manifest](../../../.analysis/progressive-ui/selfhost/run-01/manifest.json). 최초 npm 네트워크 실패 및 빌드 재시도 옵션 차이를 보고서에 기록했다. 별도 물리 서버·TLS·장기 운영 검증은 별개다 |
| V13 | 카탈로그 고정·누락 버전 원문 보존·명시 migration·흐름/ZIP 왕복 통과. 최종 run12 Electron에서 실제 버전 diff/미리보기·명시 적용·개인 원문 백업·native 원문 파일 저장·undo/redo와 UI Spec·연결 보존을 확인했다. 독립 HTML도 실제 DownloadItem 완료로 저장했다 |
| V14 | **사용자에게 인계:** 요청자의 참여 동의 후 별도 검증 프로필 Electron을 열고 ‘제목 수정 → 버튼 추가·연결 → Play 이동’ 목표를 제시했다. 이후 사용자가 ‘테스트는 내가 직접합니다’라고 지시해 추가 자동 검사는 중단했다. 과제 수행 완료·사용성 승인을 관찰했다고 표시하지 않는다 |

## 재현과 남은 작업

```sh
task build:services
task desktop:dev
task lint:web
task test:web
task test:rust -- -p wa-core
task test:cli
task desktop:test
task test:server
task build:web
task test:web:e2e -- progressive-renderer.e2e.ts
task test:web:e2e -- progressive-ui.e2e.ts
WA_ELECTRON_E2E=1 task test:web:e2e -- progressive-electron.e2e.ts
task docs:check
```

Electron 테스트는 격리 프로필과 전용 Vite 포트를 사용한다. 실제 모델 검사는 명시한 개인 profile과 실행 중인 endpoint가 필요하다. 모델 준비 없이 고정 fixture를 실제 모델 성공으로 바꾸지 않는다. 새 `verify` 계열이나 동등한 자동화 태스크·Python 스크립트는 만들지 않았다. 기존 Python 기반 Taskfile 명령은 그대로 재사용했다.

작업 시작 시 루트 `.git`이 없어 Git 변경 목록·커밋·push를 만들지 않았다. 기존 수정 대상 원본은 `.analysis/progressive-ui/originals/`의 상대 경로에 보존했다. 기존 데이터·Rust 앱·외부 checkout·과거 증거는 수정/삭제하지 않았다. 테스트는 새 프로필/저장소를 사용하고 실패 로그도 남겼다.

남은 범위는 V14 실제 대상 사용자의 과제 결과·개선/재검증, 전체 접근 회수·크래시/프로필 전환의 추가 조합, 생산 웹의 실제 수신→표시 성능과 지연/재접속 조건, 다수 활성 화면의 메모리/CPU·번들 최적화, 별도 물리 서버·TLS·장기 운영, 플랫폼별 접근성·Windows 실기다. 임의 React의 양방향 시각 편집·상세 애니메이션은 요청대로 후속 범위다. React 프로젝트 소스 내보내기도 독립 재생 HTML/JSON과 구분해 후속으로 남긴다.
