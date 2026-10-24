# WorkAnything(가칭) MVP 로드맵 제안

> 상태: 구현 중 · 일부 통합 경로 실행 검증. 갱신일: 2026-10-21.
> 체크는 연결된 실행 증거의 범위에서 해당 기준을 통과했음을 뜻한다. 이 로드맵의 통과와 TODO 전체 완료는 구분하며, 성능 수치와 실행 환경은 각 검증 기록을 따른다.

> 2026-10-21 범위 결정: 이 문서는 중간 단계의 검증 기준이다. 최종 완료는 [TODO](../../TODO.md)의 P0·P1·P2와 기술 검증 전체에 대응하는 구현·실행 증거가 있어야 한다. MCP만 이번 구현·완료 조건에서 제외하며 CLI·Agent Skills·plugin 요구와 조건부 검토의 원래 취지는 유지한다.

후속 [실제 Linux IBus·원격 수신·커서/선택·재접속/회수 4경로](evidence/2026-10-21-linux-ime.json)는 OS IME 요구의 실행 근거다. [native 자체 창 능력 시험](evidence/2026-10-21-linux-native.json)은 별도 capability이며 임의 외부 OS 창의 제품 통합으로 집계하지 않는다. [조합 경계·한도·원본 실패·플랫폼 범위](linux-input-verification.md)와 함께 읽고 아래 과거 실행의 CDP/IME 미검증 경계를 덮어쓰지 않는다.

이후 [실제 Linux WorkAnything main.cjs·생산 웹·Linux Rust/CLI 7경로](evidence/2026-10-21-linux-desktop.json)는 선택한 Electron BrowserPanel 이미지 합성의 native125%/phone150%·clip·가림·실제 OS click/key·공유 PNG를 검증했다. [macOS와 비교·실패 원본·지원 경계](linux-desktop-verification.md)를 따른다. Windows 미검증을 남기고 미도입 native child WebView를 새 필수 완료 조건으로 삼지 않으며 임의 외부 OS 창 기능과 구분한다.

최신 후속 [Linux 선택 OS 창 제품 7경로](evidence/2026-10-21-linux-native-product-canonical.json)는 실제 입력·두 앱 표시·회수·PNG 보존과 손상 프레임 뒤 입력 차단을 확인했다. [장시간 실패와 검증 도구의 입력·초점 관측 수리](evidence/2026-10-21-native-input-order.json)는 별도 근거이며 1시간 검증 완료로 처리하지 않는다.

[이후 실제 1시간 실행](evidence/2026-10-21-linux-native-one-hour.json)은 3,600.056초·60회 OS 입력·8개 회수/재접속/오프라인 이벤트, 마지막 PNG·호스트 재시작을 통과했다. 고정 Linux 이미지와 실제 240개 자원 표본을 보존하며, 메모리 증가 관측을 숨기거나 1시간을 넘는 안정성으로 확대하지 않는다.

[추가 600초 메모리 분해](evidence/2026-10-21-native-memory.json)는 같은 이미지의 3분·10분에 읽은 역할별 PSS·cgroup·swap·파일시스템 관측이다. 증가가 검증 도구와 두 UI 프로세스에 집중된 사실을 확인했지만, 제품 UI와 검증용 fetch 복사·SHA·픽셀 관측의 영향을 분리하지 못했다. 별도 진단이며 1시간 통과 횟수나 누수 해결로 세지 않는다.

[본문 관측 해제 비교](evidence/2026-10-21-native-memory-without-body.json)는 실제 600.200초·입력 10회와 픽셀·PNG·재시작 조건을 유지했다. GUI 본문 바이트·해시는 미수집으로 기록하고, 더 작은 UI 증가와 남은 Node heap 증가를 단일 회차·수신량·SHM 준비 상태 차이 안에서 해석한다. 제품 수정·강제 GC·추가 1시간 검증은 아니다.

[삭제 후 창 연결 수명 9경로](evidence/2026-10-21-native-window-scope.json)는 실제 네 캡처의 슬롯 회수·다섯 번째 연결, 캔버스·프로젝트 삭제, 단절·서버 재시작·준비 중 취소와 설치 UUID의 백업 복원을 확인했다. 오브젝트만 삭제한 경우 생성자의 CLI 목록·닫기를 유지하며 원본 OS 창은 모든 경로에서 보존했다. 이 후속 코드는 앞선 장시간 스트리밍 이미지와 구분한다.

[정상 macOS 패키지의 종료 정책](evidence/2026-10-21-desktop-quit-policy.json), [owner 11경로 후속](evidence/2026-10-21-owner-quit-policy.json), [중복 종료와 자체 서버 정리](evidence/2026-10-21-desktop-quit-reentry.json)를 해당 시점의 저장·복구 기준 근거로 연결한다. 이 로드맵의 통과가 Windows 실기·원본 미확정 라이브러리 등 TODO 전체의 완료를 뜻하지는 않는다.

[삭제 수리 포함 macOS 패키지 후속](evidence/2026-10-21-desktop-scope-followup.json)은 owner 9경로 후 종료 실패와 디버거 없는 종료 1/3 뒤 실패, 같은 제품 코드의 후속 owner 11경로·종료 3회 성공을 모두 보존한다. 서버 정리 뒤 앱 PID가 남는 간헐 지연의 원인은 아직 확정하지 않았으며 후속 성공을 해결 증거로 바꾸지 않는다.

[저장 확인의 구조화 상태 후속](evidence/2026-10-21-desktop-save-guard.json)은 현재 문서의 pending·기기 저장·연결·오류를 읽어 종료/연결 변경 전에 확인한다. 기존 세 실패를 재현했고, 실제 앱의 denied/connecting 미반영 변경·복권 후 ACK/IDB 완료·문서함과 main의 모의 취소를 포함한 6경로를 통과했다. 문서 없음과 상태 불명을 구분하며 새 쓰기나 강제 flush는 추가하지 않았다. 실제 OS modal 조작과 별도 native 종료 지연의 해결로 집계하지 않는다.

MVP의 목표는 기능 하나를 중심으로 **작업 공간 연결 → 소스 상태 확인 → 실행 프리뷰 → 의견과 결정 → 코드 변경 후 재확인**을 여러 사람이 함께 수행하는 흐름을 증명하는 것이다. 문서·코드·다이어그램·UI 시안·API 명세는 그 판단을 돕는 프레임이다. CLI와 에이전트도 같은 문서를 읽고 바꿀 수 있어야 한다.

이 흐름은 **FigJam에 가까운 다양한 오브젝트의 협업 캔버스**를 검증할 대표 시나리오다. 제품 범위를 개발 프리뷰나 디자인 편집기로 한정하지 않는다. [README의 오브젝트 지원 목록](../../README.md)과 플러그인/확장은 필수 요구이며, 기본 공동 편집과 작은 커스텀 오브젝트로 확장 경로를 먼저 증명한 뒤 오브젝트별 지원을 넓힌다. 확장 지원 여부를 후속 수요 조사로 다시 결정하지 않는다.

**실시간 공동 편집과 셀프호스팅은 가장 먼저 검증할 출하 조건이다.** 아래 1~4단계는 기능 묶음이며 협업을 3단계까지 미루라는 순서가 아니다. M0에서 자체 서버+두 클라이언트의 동시 편집을 먼저 증명하고, 1~2단계에서도 같은 연결을 유지한다. 우선순위 목록은 [TODO](../../TODO.md)를 따른다.

**기존 모델·구독·에이전트 재사용과 CLI·Agent Skills·plugin 지원도 핵심 요구다.** 외부 에이전트가 사용자의 모델·계정으로 실행하며 WorkAnything을 조작하는 경로를 우선하고, WorkAnything의 별도 AI 구독·크레딧·중개요금을 요구하지 않는다. 사용자의 AI 연결 활성화는 선택이며 모델 없는 수동 협업도 검증한다. 외부 구독의 API 요금 포함은 가정하지 않으며, 자기 API 키·로컬·자가호스팅 모델은 선택 확장이다.

구조 제안은 [아키텍처](architecture.md), 프레임 계약은 [프레임 모델](frame-model.md), 참조 앱의 실제 관찰은 [Pen.app 분석](../analysis/pen-app.md), 제품 정의는 [README](../../README.md)와 [제품 설계](product.md)를 참고한다. [기사 분석](../analysis/article-3997.md)의 공동 작업 가설을 반영하되, 참조 자료에서 발견한 기능과 이 제품이 앞으로 구현할 기능을 혼동하지 않는다.

## 1. MVP에서 검증할 한 가지 시나리오

1. 개발자가 기존 일반 Git checkout을 연결하고 기능 하나를 위한 캔버스 공간을 만든다. 별도 Git worktree는 선택한다.
2. 관련 코드 경로와 현재 소스 상태에 UI 시안·실행 프리뷰·짧은 기획 메모를 연결한다.
3. 기획자와 개발자가 같은 프레임의 소스 리비전, 실제 프리뷰 반영 버전과 접근 상태를 확인한다.
4. 화면 또는 프레임에 의견을 붙이고, 구현할 변경과 판단 근거를 결정으로 남긴다.
5. CLI 또는 CLI를 사용하는 에이전트가 해당 맥락을 읽고 문서·프레임을 갱신한다. 소스 변경은 별도 실행 결과로 연결한다.
6. 코드가 바뀌면 프리뷰의 오래됨/확인 불가 상태와 기존 의견의 재검토 여부를 확인하고, 갱신 후 함께 검토한다.
7. 두 사람이 배치·본문을 동시에 수정하고, 한 참여자의 오프라인 편집·재접속 결과를 합친다.
8. 앱을 비정상 종료한 뒤 다시 열어 저장이 확인된 변경과 연결된 의견·결정을 복구한다.
9. 운영자 서버에서 인증·동기화·문서·자산을 제공하고, 외부 SaaS 없이 두 사용자가 위 과정을 재현한다.
10. 서버 재시작과 별도 서버로의 백업 복원 후 같은 문서를 다시 공동 편집한다.

Mermaid와 OpenAPI 등 프레임 종류의 확대는 이 흐름을 지원하는 순서로 진행한다. 여러 뷰어가 열린다는 사실만으로 위 시나리오가 완료되었다고 판단하지 않는다.

프레임을 함께 보는 흐름과 내부 세션 공동 조작은 구분한다. MVP의 웹 프리뷰와 API 요청은 기본적으로 참여자별 세션이며, 커서·배치·원문 문서의 협업을 먼저 검증한다.

## 2. M0 — 구현 전 실험과 채택 조건

각 실험은 작은 실행 예제와 결과 기록으로 끝낸다. “라이브러리가 지원한다고 설명한다”는 근거만으로 통과시키지 않는다. 아래 기준이 통과되기 전에는 스택과 비용을 확정하지 않는다.

| 실험 | 최소 입력 | 통과 기준 | 결정할 사항 |
| --- | --- | --- | --- |
| 최우선: 자체 서버 공동 편집 | 자체 서버 한 대, 별도 사용자·저장소를 가진 두 클라이언트, 프레임·텍스트 하나씩 | 같은 본문과 프레임을 동시에 수정하고 재접속 후 결과가 수렴하며 저장된 변경을 복구 | 동기화 엔진·서버의 조합 |
| 최우선: 셀프호스팅 독립성 | 운영자 지정 URL·계정·저장소, 외부 SaaS 연결 없는 환경 | 자체 인증·문서 생성·초대·공동 편집·자산 읽기가 가능 | vendor 서비스 의존성 제거·배포 방식 |
| 오브젝트 확장 | 자체 설치한 작은 커스텀 오브젝트, 두 client와 CLI | 데이터·편집 명령이 공통 검증·권한·동기화·undo·저장 경로를 사용하고 확장 없는 client도 원본을 보존 | 확장 등록·스키마·버전·호스트 경계 |
| 브라우저 합성 | 신뢰할 수 있는 DOM 프레임과 별도 외부 브라우저 WebView를 같은 캔버스에 배치 | pan·zoom·크기 변경·클리핑·가림 후 위치와 hit test가 맞고, live/스냅샷 전환 시 콘텐츠와 입력이 일치 | Tauri와 브라우저 프레임 합성 구조의 채택 여부 |
| 포커스와 입력 | 한글 IME, 텍스트 선택, 내부 스크롤, 캔버스 드래그, 단축키 | 편집 중 글자 누락·중복과 의도하지 않은 캔버스 이동이 없고, 포커스 전환 규칙이 일관됨 | 캔버스 조작/내부 조작 방식 |
| 소스와 프리뷰 연결 | 기존 일반 checkout, 미커밋 변경, 실행 프리뷰 하나 | 현재 소스와 실제 반영 소스를 구별하고, 증거가 없을 때 최신으로 오표시하지 않음 | 소스 지문·실행 참조·freshness 모델 |
| 의견과 결정 | 프레임 의견 하나와 연결한 소스 변경 | 변경 전 논의 대상을 찾을 수 있고, 대상 변경 후 재검토 상태를 표시 | annotation anchor와 decision 모델 |
| 동시 편집 | 서로 다른 로컬 저장소를 가진 두 클라이언트 | 문서·배치 변경을 합치고 재접속 후 같은 결과를 조회 | CRDT와 명령 모델 |
| headless CLI | 디스플레이와 데스크톱 앱이 없는 실행 환경 | 생성·조회·변경·JSON 내보내기가 GUI 초기화 없이 완료 | 코어와 UI의 의존성 경계 |
| 기존 모델 재사용 | 사용자가 이미 쓰는 외부 에이전트, CLI와 예시 skill/plugin | 외부 에이전트의 모델·계정으로 조회·변경하고 추가 WorkAnything AI 결제가 없으며 미연결 참여자도 편집 가능 | 연결 계약·호스트별 적용 범위·비용 표시 |
| 충돌·복구 | 저장 중 강제 종료와 재시작 | 정상 저장이 확인된 변경이 복구되고 손상·복구 실패를 명확히 표시 | 변경 기록·스냅샷·잠금 방식 |

브라우저 합성은 **스택 채택을 막을 수 있는 선행 조건**이다. [Pen.app 분석](../analysis/pen-app.md)의 Electron webview 합성, 카메라 변환과 스냅샷 동작을 Tauri가 같은 방식으로 제공한다고 가정하지 않는다. 내부 DOM 프레임이나 iframe의 성공을 임의 사이트용 별도 WebView의 성공으로 대체하지 않는다. 실패하면 다른 합성 구조를 비교하거나 지원 콘텐츠를 제한하는 결정을 제품 문서에 명시한다.

WebView 실험은 데스크톱 대상 OS별로 수행한다. macOS 결과만으로 Windows/Linux를 통과 처리하지 않는다. 대표 캔버스의 프레임 수, 콘텐츠 크기, 메모리와 입력 반응 시간을 측정하고 목표값은 측정 결과와 제품 대상에 맞춰 정한다. [Tauri 프로세스 모델](https://v2.tauri.app/concept/process-model/)

## 3. 1단계 — 문서 모델과 headless CLI

공유 Rust 코어와 CLI로 문서 생성·수정·저장·복구를 검증한다. 화면 없이 제품의 데이터와 명령을 다룰 수 있어야 한다.

제안 범위:

- 프레임 ID, 종류, 제목, 위치·크기, 종류별 콘텐츠와 형식 버전.
- 기존 checkout 연결, 소스 경로·리비전·미커밋 상태 참조와 실행 프리뷰 상태 기록.
- 프레임에 연결한 의견과 결정, 작성 당시 소스/프리뷰 버전.
- 문서 생성, 프레임 추가·조회·변경·삭제, JSON 가져오기·내보내기.
- 구조화된 오류와 종료 코드, 문서 잠금과 저장 결과.
- 이미지 등 자산의 참조와 누락 상태 표시.

통과 기준:

- [x] GUI 없는 환경에서 CLI만으로 작업 공간과 서로 다른 종류의 프레임을 생성할 수 있다. 근거: [실제 CLI/skill 생성·프로젝트/문서/오브젝트](evidence/2026-10-21-e2e.json), [폐쇄망 nonroot Linux CLI](evidence/2026-10-21-selfhost-one-hour.json).
- [x] CLI 출력이 유효한 JSON이며, 표준 출력의 결과와 표준 오류의 진단이 섞이지 않는다. 근거: [실제 CLI JSON 재파싱](evidence/2026-10-21-e2e.json), [실제 파일/출력 검증](evidence/2026-10-21-owner-capabilities.json). 오류·종료 코드별 회귀는 [CLI 테스트](../../crates/wa-cli/tests/contract.rs)를 따른다.
- [x] 잘못된 ID·문서 버전·콘텐츠는 원본을 손상시키지 않고 실패한다. 근거: [실제 atomic invalid batch·stale revision·idempotency 거부](evidence/2026-10-21-e2e.json), [미래 DB 버전 write 전 거부](evidence/2026-10-21-operations.json).
- [x] 커스텀 오브젝트의 식별자·버전·payload를 보존하고 CLI에서도 공통 계약으로 조회·변경한다. 확장 미설치·버전 불일치 시 원본을 조용히 덮어쓰지 않는다. 근거: [실제 CLI/renderer·schema migration·제거/재설치·원형 보존](evidence/2026-10-21-extensions.json).
- [x] 입력한 한글·코드·다이어그램 원문을 저장 후 다시 읽어 동일하게 얻는다. 근거: [세 종류의 본문 동시 편집·UTF-16·저장/복구](evidence/2026-10-21-conflicts.json), [실제 Mermaid 원문/렌더 오류·복구](evidence/2026-10-21-figjam-basics.json). OS IME 조합 자체는 별도 미완이다.
- [x] 기존 일반 checkout을 연결할 수 있으며 Git worktree 생성을 필수로 요구하지 않는다. 근거: [실제 skill/CLI 일반 checkout binding·readback·공유 문서 불변](evidence/2026-10-21-e2e.json), [host 연결](evidence/2026-10-21-runtime-ui.json).
- [x] 커밋이 같아도 미커밋 소스 변경을 감지하고, 프리뷰 반영 버전을 확인할 수 없을 때 최신이라고 응답하지 않는다. 근거: [실제 Git dirty 지문·DOM build marker·stale/unknown/fresh](evidence/2026-10-21-browser-ui.json).
- [x] CLI로 프레임·소스 참조·프리뷰 상태·의견·결정을 함께 조회할 수 있다. 근거: [실제 context/skill의 관련ID·검토 revision·미해결 의견](evidence/2026-10-21-e2e.json), [GUI와 CLI의 전체 문서/CRDT 동일성](evidence/2026-10-21-owner-capabilities.json), [브라우저 source 조회](evidence/2026-10-21-browser-ui.json). 장치 private cookie/프로세스는 공유 조회에서 제외한다.
- [x] 동시에 원본 저장소에 접근할 때 잠금 또는 명령 라우팅이 작동하며 조용한 덮어쓰기가 없다. 근거: [닫힌 문서의 실제 두 CLI·다른 서버 lock 거부·stale owner 거부](evidence/2026-10-21-owner-capabilities.json).
- [x] 데스크톱 렌더링 의존성을 초기화하지 않고 문서 테스트와 CLI 검증을 수행할 수 있다. 근거: [headless 서버/CLI 통합](evidence/2026-10-21-e2e.json), [브라우저 없는 Linux CLI](evidence/2026-10-21-selfhost.json).

이 단계의 JSON 내보내기 성공을 이미지/PDF 렌더링 성공으로 보고하지 않는다.

## 4. 2단계 — 로컬 데스크톱 캔버스

사람이 같은 실행 화면의 맥락을 확인하고 의견·결정을 남기는 흐름을 구현한다. 먼저 메모·코드 참조·실행 프리뷰·annotation을 잇는 한 기능의 흐름을 통과시킨 후 프레임 종류를 넓힌다. 별도 디자인 편집기 전체를 만들기보다 연결된 작업 흐름과 캔버스 입력을 검증한다.

| 초기 프레임 | 제안 기능 |
| --- | --- |
| 이미지/UI 시안 | 이미지 배치, 원본 비율, 확대 보기 |
| 기획서 | Markdown 원문 편집과 미리 보기 |
| 코드 블록 | 코드 텍스트와 언어 표시·편집 |
| 시퀀스 다이어그램 | Mermaid 원문 편집과 렌더링 오류 표시 |
| API 명세 | OpenAPI 가져오기와 명세 탐색. 요청 실행은 명시적으로 활성화한 선택적 실험 |
| UI 프리뷰 | 임베드 가능한 자체/로컬 프리뷰 연결 실험 |
| 작업 공간 참조 | 기존 checkout 연결, 소스 상태·프리뷰 반영 버전·접근 가능 여부 |

프레임 공통 기능으로 의견과 결정, 연결된 소스 및 실행물의 상태를 표시한다. 위 표의 모든 렌더러를 같은 시점에 완성해야 한다는 의미는 아니다.

통과 기준:

- [x] pan·zoom, 선택, 이동, 크기 변경과 저장 후 재열기가 일관되게 동작한다. 근거: [실제 포인터/키보드·기하·저장](evidence/2026-10-21-editing.json), [native 정상 종료/재열기](evidence/2026-10-21-owner-capabilities.json).
- [x] 같은 문서를 CLI로 읽었을 때 데스크톱의 프레임 모델과 내용이 일치한다. 근거: [실제 native·두 CLI·JSON/decoded CRDT 동일성](evidence/2026-10-21-owner-capabilities.json).
- [x] 작은 오브젝트 확장을 자체 설치하여 캔버스에 배치·편집하고, 두 참여자의 변경·개인별 undo·저장 후 재열기를 확인한다. 근거: [실제4개 확장/복구 경로](evidence/2026-10-21-extensions.json).
- [x] 프리뷰에서 관련 소스와 현재/반영 리비전을 찾을 수 있고, 오래됨·확인 불가·접근 불가 상태를 구분한다. 근거: [실제 DOM marker/Git 지문·stale/unknown·runtime 종료](evidence/2026-10-21-browser-ui.json).
- [x] 특정 프레임에 의견과 결정을 남기고, 코드 변경 후 원래 대상을 다시 확인할 수 있다. 근거: [Browser 요소/출처 anchor](evidence/2026-10-21-browser-ui.json), [JSON 과거 값](evidence/2026-10-21-json-change-review.json), [고정 Git commit/행](evidence/2026-10-21-git-review.json), [결정·관련 frame/revision](evidence/2026-10-21-decisions-templates.json).
- [x] 의견의 대상 소스가 바뀌면 자동 해결 처리하지 않고 재검토 필요 상태를 표시한다. 근거: [Browser 이전 source 의견의 재검토 표시](evidence/2026-10-21-browser-ui.json), [JSON 변경 뒤 과거 값 보존·새 변경 재선택](evidence/2026-10-21-json-change-review.json). 공통 의견 상태는 작성자가 명시적으로 변경한다.
- [x] 앱이 열린 문서에 CLI가 변경을 요청하면 같은 명령 규칙으로 반영되거나 명확한 접근 오류를 받는다. 근거: [실제 native/두 앱 반영·viewer/회수·owner 종료 거부](evidence/2026-10-21-owner-capabilities.json).
- [x] 한글 IME, 텍스트 선택, 내부 스크롤과 캔버스 드래그가 의도한 대상에 전달된다. [실제 Linux IBus·조합 중 원격 입력·커서/선택·재접속/권한 회수](evidence/2026-10-21-linux-ime.json), [편집 키보드/포인터](evidence/2026-10-21-editing.json), [브라우저 프레임의 내부 스크롤/입력](evidence/2026-10-21-browser-ui.json). OS별 입력기 전체 호환성을 주장하지 않는다.
- [x] 낮은 배율과 화면 밖 프레임 처리에서도 원문과 편집 상태를 잃지 않는다. 근거: [실제15%→100%·화면밖 전환·같은CM/선택/원문·기존visible줄·개인요청초안 및5,000개VM/GPU중단/복원](evidence/2026-10-21-render-performance.json), [pan/zoom·선택](evidence/2026-10-21-editing.json), [화면밖 본문검색/이동](evidence/2026-10-21-search.json). CM 가상gap 재측정의rawscroll24px/선택viewport7.2px 보정을 공개하고 실제1줄 안의 문맥을 확인했으며 제품/LOD코드를 변경하지 않았다.
- [x] 임베드 불가·자산 누락·명세 오류가 빈 화면 대신 이해할 수 있는 상태로 표시된다. 근거: [Browser 접근/runtime 오류와 고정 snapshot](evidence/2026-10-21-browser-ui.json), [실제 자산404·Mermaid 구문 오류/복구](evidence/2026-10-21-figjam-basics.json), [명세 탐색](evidence/2026-10-21-data-collaboration.json)과 [파서 진단 회귀](../../apps/web/tests/dataObjects.test.ts). 모든 외부 사이트 임베드를 지원하는 것은 아니다.
- [x] API 인증정보와 장치별 세션이 공유 문서에 자동 저장되지 않는다. 근거: [실제 HTTP private header·명시적 결과 고정](evidence/2026-10-21-runtime-ui.json), [Browser cookie/세션 공유 동의와 회수](evidence/2026-10-21-browser-ui.json).

외부 사이트 임베드는 사이트 정책의 영향을 받는다. 모든 URL을 열 수 있는 기능을 출하 기준으로 삼지 않는다. [W3C CSP frame-ancestors](https://www.w3.org/TR/CSP3/#directive-frame-ancestors), [Swagger UI 설치](https://swagger.io/docs/open-source-tools/swagger-ui/usage/installation/)

## 5. 3단계 — 두 참여자의 협업

M0부터 동작한 협업을 제품 수준으로 강화한다. 동일 문서의 영속 변경과 일시적 참여 상태를 자체 서버에 연결한다. 처음에는 작은 서버 배포 단위로 검증하고, 여러 서비스로 나누는 작업은 운영상 필요가 생겼을 때 결정한다.

제안 범위:

- 작업 공간 참여와 제한된 공유 권한.
- 프레임 생성·삭제·배치와 본문 변경 동기화.
- 접속자, 커서, 선택과 드래그 미리 보기.
- 오프라인 편집, 재접속과 로컬 저장/원격 동기화 상태 표시.

통과 기준:

- [x] 서로 다른 저장소를 가진 두 클라이언트에서 프레임 추가·수정·삭제 결과가 수렴한다. 근거: [독립 IndexedDB·실제 본문/속성/삭제 충돌](evidence/2026-10-21-conflicts.json), [전체 프로젝트/다중 문서 CRUD](evidence/2026-10-21-project-canvases.json).
- [x] 두 참여자가 같은 실행 참조와 소스 반영 상태를 조회하며, 접근하지 못하는 실행 화면은 명확히 구분된다. 근거: [같은 명시 공유 세션·source/freshness·회수/연결 오류](evidence/2026-10-21-browser-ui.json).
- [x] 한 참여자가 남긴 의견·결정과 작성 당시 소스 참조를 다른 참여자가 확인할 수 있다. 근거: [작성자·원본 anchor 보존](evidence/2026-10-21-review-snapshots.json), [두 계정 결정·reviewedRevision/관련ID](evidence/2026-10-21-decisions-templates.json).
- [x] 같은 본문과 같은 프레임을 동시에 바꿨을 때의 결과를 재현하고 사용자에게 설명할 수 있다. 근거: [실제 충돌 행렬](evidence/2026-10-21-conflicts.json)과 [동작/복구 규칙](realtime-collaboration.md).
- [x] 한 클라이언트를 오프라인으로 두고 양쪽에서 수정한 뒤 재접속해도 변경을 조용히 유실하지 않는다. 근거: [실제1시간·601/120 입력·중간 reload·이력 pruning·각 기기 전체 CRDT 대조](evidence/2026-10-21-offline-one-hour.json).
- [x] 재접속과 중복 전달 이후에도 프레임이 중복 생성되거나 삭제된 프레임이 의도치 않게 복원되지 않는다. 근거: [중복 update/idempotency](evidence/2026-10-21-e2e.json), [삭제 우선·오프라인 기기 사본의 명시 복구](evidence/2026-10-21-conflicts.json).
- [x] 종료된 참여자의 커서·선택은 만료되고, 영속 문서 이력에 presence가 계속 쌓이지 않는다. 근거: [실제 송신 중단 만료·중복 제거](evidence/2026-10-21-conflicts.json), [본문/기하 불변인 키보드 탐색](evidence/2026-10-21-navigation.json). presence는 snapshot/command가 아닌 일시 채널이다.
- [x] 한 사용자의 실행 취소가 다른 사용자의 무관한 변경을 함께 되돌리지 않는다. 근거: [본문/속성/삭제의 개인 undo](evidence/2026-10-21-conflicts.json), [실제1시간 뒤 reload 후 개인 undo](evidence/2026-10-21-offline-one-hour.json). reload 전 undo 스택은 복원하지 않는다.
- [x] 접근 권한이 없는 클라이언트의 읽기·쓰기가 거부된다. 근거: [HTTP/WS viewer·active 회수](evidence/2026-10-21-e2e.json), [공유 GUI/권한 변경](evidence/2026-10-21-project-canvases.json).
- [x] 로컬 저장 완료와 다른 참여자에게 전달 완료를 UI와 CLI 결과에서 구분할 수 있다. 근거: [실제 GUI의 IndexedDB 실패·서버 ACK·peer 적용 표시](evidence/2026-10-21-sync-performance.json), [실제 CLI·두 앱·오프라인 상대·같은 ACK 계약·0600 파일·불변 receipt 재생](evidence/2026-10-21-storage-integrity.json). 서버 commit 응답은 기기/peer를 `not-observed`로 표시하고, UI의 실제 적용 회신과 CLI 결과 파일 저장을 구분한다. 원격 표시를 관측하지 않은 쓰기 성공을 전달 완료로 집계하지 않는다.
- [x] 운영자가 문서만 보고 자신의 서버에 설치하고 초기 관리자·초대·공동 편집을 재현한다. 근거: [새 독립 에이전트의 문서 기반 설치9경로](evidence/2026-10-21-installation-operator.json). 관리자 bootstrap·GUI/CLI 초대·두 GUI 편집·첨부·정지 tar·빈 새 volume 복원·기존 계정 재편집/개인 undo를 확인했다. 자동화 조작을 사용한 독립 운영 재현이며 신규 인간 실험으로 확대하지 않는다.
- [x] 데스크톱·CLI가 운영자 지정 서버 URL을 사용하며 벤더의 비공개 인증·ticket 서비스 없이 동작한다. 근거: [실제 native 독립 endpoint/CLI](evidence/2026-10-21-owner-capabilities.json), [external egress 없는 자체 인증·편집](evidence/2026-10-21-selfhost-one-hour.json).
- [x] 서버 재시작과 백업 복원 후 문서·자산·권한이 유지되고 두 사용자가 다시 편집한다. 근거: [새 Linux volume·두 앱 재편집](evidence/2026-10-21-selfhost-one-hour.json), [계정/설정·자산·권한 이관](evidence/2026-10-21-operations.json), [OIDC/token 실제 복원](evidence/2026-10-21-identity-settings-restore.json).
- [x] 배포 버전, migration, health check, 로그와 장애 복구 절차를 제공한다. 근거: [실제 보존/실패 rollback/health·지표](evidence/2026-10-21-operations.json), [구버전 binary upgrade/복귀](evidence/2026-10-21-upgrade-rollback.json), [운영 절차](../../deploy/README.md).

CRDT의 수렴만 확인하고 협업 기능 전체를 완료 처리하지 않는다. 전송, 권한, 복구와 사용자별 실행 취소도 제품 동작에 포함된다. 후보의 동기화 전제와 문서 이외의 일시 데이터 처리는 공식 문서로 확인한다. [Automerge 동기화](https://automerge.org/automerge/automerge/sync/index.html), [Automerge 일시 데이터](https://automerge.org/docs/reference/repositories/ephemeral/)

## 6. 4단계 — 작업 공간 연결 확장과 에이전트 사용 흐름

일반 Git checkout 연결과 소스·프리뷰 상태는 앞 단계의 핵심 흐름이다. 이 단계에서는 선택 Git worktree 생성·연결과 자동화 사용 흐름을 확장한다. “워트크리/워킹트리”라는 표현만으로 Git worktree를 필수 기능으로 확정하지 않는다. 원격 개발 환경 전체를 제공하는 범위는 분리한다.

제안 범위:

- 선택 Git worktree 연결·생성과 작업별 로컬 경로 관리.
- 이미 연결한 저장소와 실행 상태를 에이전트가 조회하는 흐름.
- CLI를 이용해 프레임·소스·의견·결정을 읽고 관련 문서를 갱신하는 예시 skill.
- CLI의 같은 명령을 사용하는 호스트 연동용 plugin 예시. 제공은 핵심 요구이며 호스트별 지원 범위·형식은 검증 후 정한다.

통과 기준:

- [x] 같은 작업 공간 참조를 열어도 다른 참여자에게 소유자의 절대 경로나 `localhost`를 유효한 경로처럼 제시하지 않는다. 근거: [실제 CLI private binding·공유 문서 불변](evidence/2026-10-21-e2e.json), [host 경계](evidence/2026-10-21-runtime-ui.json), [링크 localhost 기기별 안내](evidence/2026-10-21-figjam-basics.json).
- [x] 저장소 연결이 없는 장치는 연결 필요 상태와 공유 문서를 계속 볼 수 있다. 근거: [runtime 없이 재시작 시 binding 비자동 복구·공유 결과 유지](evidence/2026-10-21-code-execution.json), [브라우저 세션 종료 뒤 고정 문서 유지](evidence/2026-10-21-browser-ui.json).
- [x] Git 조회 실패, 빌드 실패, 프리뷰 실행 실패가 문서 저장 성공과 구분된다. 근거: [별도 실행 pass/fail/timeout 근거 UI](evidence/2026-10-21-team.json), [runtime 오류/공유 snapshot](evidence/2026-10-21-browser-ui.json), [실제 code exit/deadline 실패](evidence/2026-10-21-code-execution.json).
- [x] 예시 skill이 캔버스·관련 소스 버전·미해결 의견을 읽고, 관련 프레임 ID를 찾고, CLI로 변경하고, 결과를 다시 확인하는 흐름을 완료한다. 근거: [실제3개 skill의 CLI/readback](evidence/2026-10-21-e2e.json), [현재 Codex 대화의 실제 skill/CLI 제안·두 앱 반영](evidence/2026-10-21-agents.json).
- [x] 에이전트가 잘못된 ID나 오래된 사전 조건으로 쓰기를 요청하면 안전하게 실패하고 최신 문서를 다시 읽을 수 있다. 근거: [invalid/atomic/CAS 거부·readback](evidence/2026-10-21-e2e.json), [실제 에이전트 부분 적용·동시 변경](evidence/2026-10-21-agents.json).
- [x] 기존 외부 에이전트의 모델·계정으로 skill/plugin을 통해 캔버스를 조회·변경하고, 모델 미연결 사용자도 같은 문서에서 수동 협업한다. 근거: [기존 Codex 외부 경로·두 사용자 모델/확장·미연결 수동 편집](evidence/2026-10-21-agents.json). 지원한 도구/버전과 별도 상용 계정 미호출 범위를 구분한다.
- [x] 개인 모델 설정·token·실행 세션이 공유 문서로 전파되지 않으며, 결과와 작성 주체·변경 ID는 함께 확인할 수 있다. 근거: [실제 private profile/문맥/작업·공통 command receipt](evidence/2026-10-21-agents.json), [비밀 없는 명시적 실행 결과 게시](evidence/2026-10-21-code-execution.json).
- [x] 연결별 인증·한도·과금 조건을 확인하며, 연결 실패 시 유료 API·대체 모델로 자동 전환하지 않는다. 근거: [실제 선택 제공자·사용량/알 수 없는 비용·실패/취소·수동 협업](evidence/2026-10-21-agents.json), [지원 도구별 계약](cli-and-agent.md).

skills는 실행 기능을 대체하지 않는다. CLI·plugin은 공유 명령과 권한 계약을 사용한다. 이전 MCP 동등성 기준은 이번 범위에서 제외하며 완료로 집계하지 않는다. [Git worktree](https://git-scm.com/docs/git-worktree.html)

## 7. 전체 단계에 적용할 crash recovery 검증

| 중단 지점 | 기대 결과 |
| --- | --- |
| 변경 기록 저장 전 | 성공을 응답하지 않은 변경의 상태를 분명히 표시 |
| 변경 저장 확인 후, UI 반영 또는 원격 전송 전 | 재시작 후 로컬 변경 복구, 연결 시 재전송 가능 |
| 스냅샷 교체 중 | 마지막 정상 문서 또는 변경 기록으로 복구 |
| 자산 저장 중 | 문서 전체 손상 없이 불완전 자산을 식별 |
| 문서 소유 프로세스 종료 | 남은 잠금을 식별하고 확인 가능한 규칙으로 재열기 |

통과 기준:

- [x] 강제 종료 지점을 통제한 반복 실험에서 저장 확인된 변경을 복구한다. 근거: [서버 ACK 뒤 SIGKILL](evidence/2026-10-21-e2e.json), [실제 owner SIGKILL/native parent 종료·잠금 재획득](evidence/2026-10-21-owner-capabilities.json), [게시/공유 상태의 서버 종료·복원](evidence/2026-10-21-review-snapshots.json). 임의 디스크/전원 장애의 모든 지점을 검증한 것은 아니다.
- [x] 복구 결과를 CLI와 데스크톱에서 동일하게 조회한다. 근거: [native supervisor 복구 뒤 실제 CLI/두 앱·문서/CRDT 동일성](evidence/2026-10-21-owner-capabilities.json).
- [x] 복구 불가능한 데이터는 정상 문서처럼 열지 않고 진단과 원본 보존 경로를 제공한다. 근거: [실제 SQLite/현재 CRDT·이력·공유 세대 손상, API/WS/CLI 진단·바이트 보존·잘못된 백업/복원 거부·검증된 archive의 새 디렉터리 복구](evidence/2026-10-21-storage-integrity.json). 읽기 전용 진단은 정지 owner의 lock 아래 DB+WAL 사본을 검사하며 자동 reset/수리를 하지 않는다. [미래 schema·legacy initializer rollback](evidence/2026-10-21-operations.json)은 별도 호환성 경로다. 모든 손상 종류의 자동 복구를 주장하지 않는다.
- [x] crash recovery 결과와 네트워크 재접속 결과를 각각 기록한다. 근거: [owner/process 종료](evidence/2026-10-21-owner-capabilities.json)와 [실제1시간 오프라인/재접속](evidence/2026-10-21-offline-one-hour.json)을 별도 원본·artifact로 기록했다.

## 8. 출하 판단과 후속 범위

MVP의 중간 통과 판단은 1~3단계와 공통 복구 검증에 더해, 기존 외부 에이전트로 CLI·skill/plugin을 사용하는 흐름을 통과하는 것이다. 이것은 전체 완료 조건이 아니다. 모델 재사용 경로는 M0부터 검증하고 4단계에서 호스트별 연결과 작업 흐름을 넓힌다. 최종 출하는 TODO의 P0·P1·P2와 기술 검증 항목 전체의 결과를 대조해 판단한다.

필수 플러그인/확장은 위 공통 계약과 최소 오브젝트로 먼저 검증하고, 터미널·DB 테이블·미디어 등 [필수 지원 대상](../../README.md)의 기능을 단계적으로 완성한다. 각 실행 연동의 기술 검증은 지원 요구를 선택 사항으로 낮추는 절차가 아니다. 원격 실행 세션 공동 조작, 대규모 캔버스 최적화, OS 임의 창 삽입·원격 제어와 공개 확장 마켓의 범위는 별도 제품·운영 검증으로 정한다. 구체 일정·SDK·런타임은 미정이다.

구현이 시작되면 각 단계에 실행 환경, 명령, 입력 데이터, 실제 결과와 제한을 남긴다. 문서 작성, 정적 검토, 빌드, 자동 테스트, 두 클라이언트 실행과 배포를 서로 다른 완료 증거로 기록한다.

## 9. 구현 검증 기록

2026-10-21 KST, macOS arm64·Node 22.16.0에서 `task e2e`를 실행했다. 샌드박스의 loopback listen은 EPERM으로 거부되어 허용된 별도 실행에서 실제 Rust 서버와 두 독립 Yjs WebSocket client·Rust CLI를 연결했다. 최종 [11개 통합 경로 결과](evidence/2026-10-21-e2e.json)는 모두 통과했다. 기록은 원본 `.analysis/product-runs/2026-10-20T15-48-18-801Z-34a91df1/e2e.json`을 byte 변경 없이 보관한 사본이며 소스 lock·테스트·실행 binary 해시를 포함한다. 테스트 계정·token·문서 DB는 임시 디렉터리에서 사용한 뒤 삭제하며 공개 결과에는 남기지 않는다.

| 로드맵 영역 | 실행된 경로 | 판정의 한계 |
| --- | --- | --- |
| M0·1단계 공통 계약 | 자체 계정 3개, 프로젝트와 캔버스 2개, 원자적 잘못된 batch 거부, idempotency 재실행·충돌, 오래된 revision 거부, 유효하지 않은 CRDT update 거부 | 모든 충돌·스키마 migration·렌더링·오브젝트의 기능 검증은 아님 |
| 3단계 협업 | 같은 위치의 한글·이모지 본문에 두 client 동시 삽입, x/y 동시 변경, 오프라인 변경과 재접속, 개인별 undo/redo가 상대 변경 보존, presence와 퇴장, viewer 전환과 active 권한 회수 | 실제 두 물리 장치·브라우저 CodeMirror·IndexedDB·IME 조합·장시간 연결 검증은 별도 |
| 4단계 CLI·skills | CLI 로그인·0600 로컬 인증정보, 단일 JSON stdout·실패 인자의 token 비노출, CLI 변경이 열린 두 client에 반영, `plan-feature`의 기획 생성·재조회, `review-frame`의 revision anchor·열린 의견, `link-workspace`의 실제 Git checkout 로컬 연결과 source revision 조회 | 자동화된 CLI 절차이며 모든 외부 에이전트 제품·모델 계정·로컬 모델·유료 전환 UX의 호환성 검증은 아님 |
| 확장·자산 | 자체 서버 첨부 저장·권한, 설치된 선언형 확장 schema 위반 거부, 미설치 확장 payload 보존, 자산·확장의 백업 복원 | 임의 plugin 코드·PTY·DB 실행 host·renderer·migration 지원 완료는 아님 |
| 공통 crash recovery | durable ACK 후 SIGKILL·같은 디렉터리 재시작·두 client 재편집, 실행 중 별도 writer 거부, 정지 SQLite 백업·새 디렉터리 복원, 기존 계정 로그인·역할·자산·확장·다시 동시 편집 | 이 경로의 프로세스 강제 종료 검증이다. 저장 중 모든 fault point·전원 차단·디스크 장애·다른 Linux 서버 복원은 별도 |

최초에는 `task doctor`·`task deploy:check`로 구문만 확인했다. 이후 [고정 source의 Linux 자체 운영 실행](evidence/2026-10-21-selfhost.json)에서 실제 image build·폐쇄망·내부 CA TLS·새 volume 복원까지 통과했다. 설치·백업 문제의 발견과 수정은 [운영 기록](../../deploy/README.md)에 남긴다. [CI workflow](../../.github/workflows/check.yml)는 기본 검사와 선택적인 Linux 자체 운영 task를 제공하지만 원격 CI 통과를 주장하지 않는다.

### Linux 설치·TLS·새 volume 복원 — 2026-10-21

Docker 29.3.1·Linux aarch64 kernel 6.12.76-linuxkit에서 09:35~09:39 KST에 실행했다. 고정 context SHA-256 `2d9be4b2e7739e2c18a3c0a7d5b9f8612c1a6786b5a8637d9250bd4efe405cf0`를 build한 이미지 `sha256:d401583af41520c318436a526f32fd1b618753f058f6b611de040a6f8fff1257`가 UID/GID 10001, glibc 2.36에서 실행됐다. 두 독립 계정·Yjs 문서·WebSocket, 실제 CLI, 첨부·선언형 확장, 재시작과 백업 후 새 volume 복원·재편집이 통과했다.

Caddy 내부 CA를 신뢰한 TLS WebSocket은 90,000.5ms 동안 18회 양방향 변경을 처리했고 기록된 예상 밖 종료는 0, client 오류는 0이었다. 반영 관찰 p50은 26.7ms·p95는 51.5ms이며 25ms polling 해상도의 작은 입력 관찰이다. 대표 문서·네트워크 성능 목표나 몇 시간 이상의 안정성 결과로 일반화하지 않는다. 복원 입력 volume은 읽기 전용이었으며 archive header `[1,1]`로 정규화한 백업에서 기존 계정·역할·문서·자산·확장과 후속 변경을 확인했다.

이 실행은 같은 Mac의 Linux VM·독립 client 환경이다. 물리 장치 분리 여부는 실행 환경의 경계이며 독립 계정·저장소·연결 요구에 새 hardware 완료 조건을 추가하지 않는다. 검증 이미지는 runtime Git 설치 추가 전 context다. 기본 협업·백업 검증에 Git은 필요하지 않았으며, 최신 이미지의 Git 실행 host와 이후 추가된 기능은 별도 검증해야 한다. 원본·공개 사본·전체 file hash는 [결과 JSON](evidence/2026-10-21-selfhost.json)에 있다.

이 기록은 TODO 전체 완료나 MVP 전체 출하 판정이 아니다. 위 한계와 각 단계의 원래 체크 항목을 유지하고 후속 실행 근거를 추가한다.

### 고정 Linux 설치·실제 1시간 TLS·호스트 접속 후속

13:45~14:46 KST의 [폐쇄망 7단계](evidence/2026-10-21-selfhost-one-hour.json)와 14:19 KST의 [기본 bridge 5단계](evidence/2026-10-21-installation-ingress.json)는 각각 새 Compose project·volume에서 통과했다. 공통 제품 source context는 `06202ed53633e6d3c5375f0e58f1552b6d3f84b66ea940a1ae5af35ec523b08f`, Linux arm64/UID10001 image는 `sha256:6006c99d0d4f78e063775f5ec974008fe64c0b40c1c2afc8ca2ef21cf8d467f0`이다. source는 04:31 UTC에 복사하고 파일별 hash를 검사한 실제 source build이며, 이후 가져오기·고급 디자인 등 전체 변경을 이 image가 포함한다고 일반화하지 않는다.

폐쇄망의 같은 인증 TLS WebSocket 두 개는 **3,600,053.142ms·713회 양방향 변경**에서 종료/오류 0을 기록했다. 관찰 p50/p95 26.710/30.958ms는 25ms polling 해상도의 소규모 active 내부망 입력이며 WAN·대규모 부하·idle·다일 운용 결과가 아니다. 서버를 정지해 `[1,1]` header의 archive를 만들고 읽기 전용 volume에서 새 data volume으로 복원했다. 기존 두 계정·역할·문서·자산·확장·CLI 변경을 읽고 다시 편집했으며 실제 Linux Chromium 두 context가 신뢰한 내부 CA HTTPS로 재로그인·동시 편집·원래 브라우저 메모 보존까지 확인했다. 임시 NSS profile만 사용하고 sandbox·TLS 검증을 해제하지 않았다.

일반 bridge 경로는 **macOS native Chromium 두 context와 실제 Rust CLI → Linux published port 4796**이다. 화면에서 새 계정·프로젝트·캔버스·공유를 만들고 동시 편집했다. 호스트 CLI 변경의 두 앱 반영, 첨부 인증 바이트 일치·익명 401·32×24 PNG 디코드를 확인했다. native CLI는 image 속 CLI와 별도로 실행 시점 binary를 복사·hash 기록했다. 이 망은 egress 차단 근거가 아니며, internal Docker망의 호스트 published port 제약과 별도로 기본 배포 ingress를 확인한 결과다.

원본 실행은 `.analysis/product-runs/2026-10-21T04-45-06-697Z-installation-soak-be7a5108/`와 `.analysis/product-runs/2026-10-21T05-19-29-405Z-installation-ingress-dafbc457/`에 보존했다. [실제 화면·hash](../screenshots/product-selfhost-2026-10-21/README.md), [start/status/cleanup과 재현 명령](../../deploy/README.md)을 연결한다. 정상 종료 cleanup 오류와 private fixture 잔존은 없었다. 같은 Mac의 Linux VM·독립 계정/연결/저장소라는 환경 경계를 기록하며 물리 hardware 분리를 새 필수 조건으로 만들지 않는다. 이후 [독립 에이전트의 문서 기반 설치 재현](evidence/2026-10-21-installation-operator.json)을 별도 고정 source·image에서 완료했다. 아래 후속 기록과 구분하며 이 이전 1시간 실행 자체를 독립 운영자 실험으로 바꾸어 해석하지 않는다.

### 선택 OIDC·서버 계정 관리 — 2026-10-21

10:58~10:59 KST에 `task verify:identity`로 [9개 경로](evidence/2026-10-21-identity.json)를 모두 통과했다. macOS arm64·Rust 1.88.0·Node 22.16.0의 자체 서버·실제 Rust CLI·headless Chromium과 disposable Keycloak 26.8.1 container를 연결했다. 서버·CLI binary와 웹 파일 전체를 시작 전에 별도 디렉터리로 복사하고 hash를 기록했으며 실행 중 관련 source 변경은 없었다. 원본은 `.analysis/product-runs/2026-10-21T01-58-46-392Z-identity-0cdeee01/identity.json`이고 공개 사본은 byte를 바꾸지 않았다.

실제 discovery·JWKS·authorization code·PKCE S256·nonce·일회용 완료, 잘못된 nonce와 브라우저 binding 거부, 이메일 일치에 의한 기존 계정 흡수 방지, 명시적 자체 계정 연결과 기존 subject 탈취 거부, 기존 조직 계정의 추가 프로젝트 초대, 초대 전용 신규 가입과 한글 이름 저장을 확인했다. 관리자는 실제 CLI와 UI로 가입 정책·사용자 비활성화와 재활성화·프로젝트 역할을 변경했고 회수된 계정의 자체 로그인·SSO·기존 세션은 거부됐다. 같은 브라우저의 제공자 세션으로 비밀번호 재입력 없이 다시 로그인했으며 관리 화면에서 기존 계정 연결을 마쳤다. [실제 화면](../screenshots/product-2026-10-21/06-identity-admin.png)을 별도로 보관한다.

`task test:identity`의 8개 회귀는 마지막 활성 관리자 보호·초대 원자성/단일 사용·SDK의 잘못된 서명/issuer/audience/nonce/만료 거부·브라우저 완료 cookie와 origin·UTF-8 이름·초대에 의한 기존 관리자 강등 방지를 검사했다. `task lint`의 Rust clippy·웹 타입 검사도 통과했다. 운영자의 provider secret은 환경에만 두고 공유 문서에 넣지 않는다. 이 실행은 로컬 개발용 IdP와 loopback HTTP 검증이며 운영용 IdP 배포·SSO TLS·모든 제공자·모든 OS의 호환성 검증이 아니다. 개인 CLI token 발급·목록·폐기는 이 snapshot 다음 구현으로 구분한다.

### 조직 계정의 개인 CLI 연결 token — 2026-10-21

11:29~11:30 KST의 [후속 실행](evidence/2026-10-21-identity-cli-tokens.json)은 기존 인증·관리 경로와 새 개인 token 경로 **10개를 모두 통과**했다. raw 원본은 `.analysis/product-runs/2026-10-21T02-29-55-866Z-identity-5f9303aa/identity.json`이며 공개 사본은 byte를 바꾸지 않았다. 서버/CLI binary와 완성된 웹 파일 364개를 복사 전·후 manifest/hash로 검증해 고정했고 관련 source·검증 script는 실행 중 바뀌지 않았다.

로컬 비밀번호가 없는 순수 OIDC 계정이 1시간 개인 token을 만들고, metadata만 목록으로 읽고, 실제 `wa`로 프로젝트를 조회했다. viewer의 변경은 거부됐고 editor로 바뀐 뒤 같은 token으로 메모 생성·재조회·같은 사용자 actor를 확인했다. CLI의 `identity token list/create/revoke`와 `login-token --token-stdin`의 server별 0600 저장·stdout token 비노출, 폐기 뒤 저장 credential의 거부와 logout 정리도 통과했다. token 폐기는 그 token의 활성 WebSocket을 닫았으며 다른 앱 세션은 계속 사용할 수 있었다.

실제 조직 로그인 화면에서도 명시적 발급·password형 마스킹·명시적 clipboard 복사·CLI 변경·폐기를 마쳤고 열린 앱에서 새 메모를 확인했다. URL·공유 문서·브라우저 local/session storage에는 새 token을 저장하지 않았다. [최종 관리 화면](../screenshots/product-2026-10-21/07-identity-cli-tokens.png)을 보관했다. 이어 IdP 기존 세션의 SSO 재진입과 별도 browser context의 실제 자체 운영자 로그인·명시적 조직 연결·관리 작업을 재확인했다.

`task test:identity`는 11개를 통과했다. 추가된 세 회귀는 소유자별 목록/폐기·TTL 1~720시간·만료·일반 logout의 FK cascade·SQLite 전체 backup 후 개인 metadata와 session hash의 복원 및 token 원문 비저장을 확인한다. 운영자의 실제 token·provider secret은 공개 결과에 없다. 이 결과의 환경은 앞선 macOS arm64·headless Chromium·개발용 Keycloak container와 같으며 production IdP/TLS·모든 OS 검증으로 일반화하지 않는다.

### private 설정을 포함한 실제 조직 로그인 복원

12:09~12:10 KST의 [11개 경로 실행](evidence/2026-10-21-identity-settings-restore.json)은 앞선 인증·관리·개인 CLI 경로와 새 설정 복원을 모두 통과했다. 원본은 `.analysis/product-runs/2026-10-21T03-09-04-761Z-identity-7c4d4cf1/identity.json`이며 공개 사본은 byte를 바꾸지 않았다. 복사 전후 manifest로 고정한 웹과 별도로 복사한 server/CLI binary를 사용했다. 실행 중 `App.tsx` source가 후속 개발로 바뀌었지만 검증 대상의 복사본과 manifest는 바뀌지 않았으므로 그 이후 source까지 통과했다고 일반화하지 않는다.

정상 실행에서 저장한 private IdP 설정과 서버 가입 정책·보존 정책·계정·권한·개인 CLI session hash를 SQLite archive로 만든 뒤 파일을 읽기 전용으로 바꿨다. 새 디렉터리에 복원하고 `WA_OIDC_*`·`WA_PUBLIC_*` 환경을 하나도 넘기지 않은 새 서버에서 실제 Keycloak authorization code 로그인을 다시 마쳤다. `issuer+subject`와 운영자 ID·관리자 역할, 닫힌 공개 가입, 이력 보존 7개, 기존 개인 token metadata와 접근 권한이 유지됐다. 기존 조직 계정 token과 자체 운영자 계정이 각각 실제 CLI로 새 메모를 생성하고 재조회했다. 원본 archive hash도 유지됐다.

이 snapshot의 네트워크 없는 회귀는 계정 12개와 운영 7개를 통과했다. 저장된 설정에 대한 명시적 환경 재정의와 public URL 변경 시 callback 재계산, private secret 비노출, 전체 migration rollback, 이력 pruning 이후 현재 CRDT/오래된 receipt/오프라인 분기 보존, symlink·경로 탈출·덮어쓰기 거부를 포함한다. 실제 TLS/proxy 파일 이관과 과거 바이너리 rollback의 별도 실행 결과는 해당 후속 기록으로 확인한다. 이 증거는 macOS arm64와 로컬 Keycloak fixture의 범위다.

### 운영 보존·전체 설정 이관·업그레이드 실패 복구

12:11 KST의 `task verify:operations`는 [8개 실제 경로](evidence/2026-10-21-operations.json)를 통과했다. 원본은 `.analysis/product-runs/2026-10-21T03-11-25-324Z-operations-54ff230e/operations.json`이며 공개 사본은 동일하다. server/CLI와 완성된 웹을 별도로 복사하고 binary·manifest·관련 source hash를 기록했으며 실행 중 관련 source와 fixture 변경은 없었다. 환경은 macOS arm64·Node 22.16.0·loopback HTTP/WebSocket이다.

독립 Alice/Bob 계정과 실제 Yjs 두 client를 사용했다. 한 client를 오프라인으로 두고 본문을 수정한 상태에서 다른 사용자 변경과 이력 보존 3개 pruning을 수행했다. 과거 idempotency key를 다시 보내도 최초 receipt를 돌려주며 중복 적용하지 않았다. 서버를 정지하고 설정·첨부·확장·TLS/proxy 경로의 운영 fixture 파일을 archive에 담았다. symlink 입력과 기존 archive 덮어쓰기, 기존 복원 DB와 export 디렉터리 덮어쓰기는 거부됐다. 읽기 전용 archive의 hash를 유지한 채 새 데이터 디렉터리에 복원하고 운영 파일을 private 새 폴더에 export했다.

새 서버는 닫힌 가입·이력 보존·계정·역할·첨부·plugin을 유지했다. 이전 workspace root를 자동 활성화하지 않았고 상태에서 재승인 필요를 표시했다. pruning 전에 오프라인에서 만든 분기를 재접속하여 온라인 변경과 수렴시켰으며 두 기존 사용자의 실제 CLI 변경을 두 socket에서 확인했다. 익명·일반 사용자 metrics/저장 정책 접근은 거부되고 서버 관리자만 접근했다. 비밀 설정과 문서 본문은 지표·정책 결과에 포함하지 않았다.

실제 저장 문서에서 만든 legacy layout fixture를 v1→v2로 변환하고 원래 v1 archive·문서/프로토콜 1 편집을 확인했다. 잘못된 legacy plugin 행으로 production initializer를 실패시켰을 때 전체 migration과 version을 rollback했고, 복제 자료의 해당 행을 명시적으로 수리한 뒤 기존 문서를 복구했다. 미래 version 999는 read-only 사전 검사 후 write 전에 거부하여 원본 DB byte를 바꾸지 않았다. 이 legacy layout 시나리오는 실제 구버전 binary 실행과 구분하며, 별도 `task verify:upgrade`가 보존된 binary의 upgrade/rollback을 검증한다. Linux 설치·실제 CA 파일의 proxy 재활성화·모든 예전 버전의 upgrade를 이 native 결과로 일반화하지 않는다.

### 실제 보존한 구버전과 업그레이드·이전 버전 복귀

12:12 KST에 `task verify:upgrade -- --legacy-server <보존된-v1-wa-server>`의 [3개 경로](evidence/2026-10-21-upgrade-rollback.json)를 모두 통과했다. 원본은 `.analysis/product-runs/2026-10-21T03-12-39-062Z-upgrade-78697402/upgrade.json`이다. 앞선 desktop package `02-18-05-595Z-8ce7eaf9`의 실제 v1 서버·CLI와 새 서버·CLI를 각각 별도 temp 파일로 복사했다. 구버전 서버 SHA-256은 `006b439e703f625790ee31d3deda7fe54957ab7cf94eb74d8b39629b21a9ec2b`, 새 서버는 `422ca0450d4fabc6dafa44c0fbc4b841e464770ec5bdd4c245c21ee5640cd4b7`이며 CLI hash도 결과에 기록했다. 원래 앱 bundle은 변경하지 않았다.

구버전을 실제 실행하여 새 v1 설치·Alice/Bob 계정·역할·문서·첨부를 생성했다. 새 서버가 그 데이터를 v2로 업그레이드한 뒤 **구버전 CLI**가 프로토콜 1로 읽고 수정했으며 계정 ID·기존 revision·권한이 유지됐다. 자동 저장된 v1 archive를 읽기 전용으로 바꾸고 구버전의 실제 restore 명령으로 또 다른 새 디렉터리에 복원했다. 두 기존 사용자가 구버전 서버·CLI로 다시 편집하고 첨부를 읽었다. 복귀 자료에는 업그레이드 이후의 새 변경이 없다는 점을 확인했으며 원래 v2 DB의 hash는 그대로 유지됐다.

이는 수동으로 pragma만 바꾼 layout fixture와 별개의 실제 binary 호환·복귀 근거다. 업그레이드된 DB를 구버전 writer에 직접 연결하지 않았고, 모든 과거 binary·배포 버전·OS까지 검증했다고 주장하지 않는다. 운영 복귀는 변환 전 백업 시점의 내용으로 돌아가는 절차이며 업그레이드 이후 변경을 자동 역변환하는 기능이 아니다.

### 선택 자체 S3·두 브라우저 적용 회신 지표

13:03~13:04 KST의 `task verify:storage`는 [6개 경로](evidence/2026-10-21-s3-peer-applied.json)를 모두 통과했다. 원본은 `.analysis/product-runs/2026-10-21T04-03-39-093Z-storage-3352149e/storage.json`이며 공개 사본은 byte를 바꾸지 않았다. server·CLI binary와 검증된 완성 웹 manifest를 복사해 고정했고 관련 source·검증 script의 실행 중 변경은 없었다. 환경은 macOS arm64·Node 22.16.0·실제 headless Chromium 두 독립 context다. 저장소는 고정 MinIO 2025-10-15 보안 태그와 mc 2025-08-13 소스를 Go 1.24.9로 빌드한 별도 Linux arm64/UID10001 fixture다. 이미지 ID `1e4fb66b…bcc`와 Caddy 2.9.1 relay ID·각 source hash를 결과에 기록한다. fixture를 제품 runtime에 링크하거나 번들하지 않는다.

실제 SDK의 S3 PUT과 MC의 원문 바이트 조회, 같은 앱의 인증 GET을 확인했다. 문서·일반 저장 현황·지표에 S3 endpoint나 credential을 넣지 않았다. 두 production 브라우저가 업로드 PNG를 실제 decode하고 CLI 메모를 적용한 뒤 기존 `DocumentSession`의 두 animation frame 회신으로 sync 2개·update 2개 표본을 관찰했다. sync 합계 0.045925459초·update 합계 0.028822084초이며 소표본의 수치를 성능 목표나 WAN 결과로 확대하지 않는다. 이 지표는 서버의 `Instant`만 사용한 송신→client 문서 적용/스케줄링→회신 왕복이고 사람의 읽기 완료나 단방향 지연이 아니다. 서버 검증/commit histogram과 별도로 등록했다. [실제 캔버스 화면](../screenshots/product-2026-10-21/08-s3-collaboration.png)을 원본 그대로 보관한다.

production UI에서 Bundle을 내려받아 첨부 원본·CRDT와 manifest의 모든 SHA-256·크기를 확인했다. S3 원격 파일을 변조했을 때 canonical SQLite 바이트와 명시적 fallback header/지표를 제공했고, 삭제한 object는 실제 PUT/GET으로 다시 채웠다. 과거 고정 snapshot의 원본과 다운로드는 유지됐으며 권한을 회수한 사용자의 자산 접근은 거부됐다. S3를 중지한 뒤 읽기 fallback과 업로드 503·DB 신규 자산 행 0개를 확인했다.

S3가 중단된 상태에서 offline archive를 만들고 읽기 전용 파일을 새 서버에 복원했다. S3 환경을 넘기지 않아도 저장한 private 설정·기존 계정·권한·문서 revision을 유지하고 첨부와 고정 snapshot을 읽었다. 이어 별도의 새 MinIO/volume·bucket을 준비하고 명시적 operator 설정으로 바꿔 원본 첨부를 다시 채웠다. 기존 두 사용자가 복원 문서를 재편집했다. 원본 archive hash는 바뀌지 않았다.

검증 준비 중 Docker Desktop의 internal network는 같은 MinIO 이미지/UID가 정상 기동해도 native host published port에서 `ECONNREFUSED`가 발생했고, 일반 bridge에서는 health가 200이었다. 이 네트워크 진단 도구(당시 `../../scripts/tests/storage-network.mjs`, 2026-10-24 폐기 도구 제거)는 제품 통과와 구분한다. 실제 검증은 MinIO를 internal network 한 곳에만 두고 loopback relay가 그 망으로 연결하도록 수정했다. 최초 SDK PUT에서 `with_client_options`가 앞서 설정한 HTTP 허용을 덮어쓰는 통합 오류도 찾아 최종 `ClientOptions`에 함께 설정하도록 고쳤다. 성공 실행에서 실제 S3 서명 요청·바이트·실패 복구까지 재검증했다.

자산 회귀 3개·socket의 bounded/중복/알 수 없는 ACK 회귀 1개·metrics 저장 실패 회귀 1개를 통과했다. static 오류 분류만 로그에 내보내 SDK 원문·서명 정보·키를 출력하지 않는다. canonical SQLite 사본을 유지하는 S3 hybrid이며 DB 공간 절감 기능이 아니다. remote 미참조 copy의 정리는 운영자의 bucket 정책을 따른다. 이 native 제품+Linux S3 조합을 최신 전체 제품의 Linux 배포·모든 S3 제공자·production S3 TLS/CA 검증으로 일반화하지 않는다.

### 선택 미디어의 개인 작업·승인·복구 후속 검증

15:37 KST의 `task verify:media` [11경로](evidence/2026-10-21-media.json)는 실제 NASA 사진의 rembg/u2netp CPU 배경 제거, vtracer의806-path SVG와 두 번째 앱의 디코드, 외부 도구가 실제 새로 생성한1254² 파일을 실제 CLI로 제출한 뒤 개인 preview·명시적 적용·양 앱 표시를 확인했다. 원본 SHA를 보존하고 자신의 undo가 결과만 지우며 상대의 다른 오브젝트는 유지했다. 미설치 도구 실패·실제 프로세스 중단503ms 뒤 수동 협업, queued 이후 profile 변경 거부·viewer/회수, 실제 PNG/WebP 압축 치수 제한, 첨부4개 Bundle·결과3개 pinned snapshot·새dir 복원·기존 두 사용자 재편집도 통과했다.

원본은 `.analysis/product-runs/2026-10-21T06-37-26-984Z-media-ada4155b/media.json`, 공개 사본 SHA는 `d14ae218da0aa2211e60be43faa00638d986e0153fa43e6039ccf3b9073f0cb5`다. server/CLI/완성 웹을 private 사본으로 고정했고 관련 소스 변경0·fixture cleanup을 확인했다. 모델4,574,861B·optional Python30개 버전/분포hash는 실제 설치와 함께 고정한다. [원문과 화면](../screenshots/product-media-2026-10-21/README.md), [실패 원인과 가공 계약](frame-model.md#선택-미디어-가공과-외부-생성-도구--2026-10-21), [선택 설치](../../deploy/README.md#선택-미디어-도구-연결)를 연결했다. macOS arm64·두 Chromium 계정·단일 사진/모델 조합의 결과이며 모든 모델·OS·GPU·임의 생성 도구를 검증한 것은 아니다. 기본 서버/데스크톱에 모델을 넣거나 필수 AI 요금을 만들지 않았다.

### 기존 에이전트와 P2 팀 작업 후속 검증

[에이전트 근거](evidence/2026-10-21-agents.json)는 실제 두 로컬 모델 동시 작업·개인 endpoint/stdio 확장·선택 문맥·부분 승인·실패/중지·대안 비교의 5개 경로23.2초, 별도 이미지 모델4.7초와 현재 사용 중인 Codex 대화가 실제 skill·CLI로 작성/제출한 제안의 두 앱 반영2.3초를 구분한다. 기존 도구 경로에 새로운 API 키·WorkAnything AI 과금이 필요하지 않다. 모든 상용 계정·native 도구 전용 포맷·Windows 종료 계약으로 확대하지 않는다. 위 최초 CLI 통합 snapshot의 미검증 영역과 이 후속 실행의 긍정 증거를 혼동하지 않는다.

[팀 기능 근거](evidence/2026-10-21-team.json)는 실제 문서함·분류/되돌리기·색인 복구·모바일·발표 순서/개인 undo·빠른 카메라 따라가기·프레임 보기 링크·fullscreen/키보드·2페이지 PDF/개별 PDF ZIP과 시안/명시적 실행 캡처 비교·실제 Node 테스트 pass/fail/timeout·선택 로그/소스/문서 revision/대상/의견 연결을 포함한다. 첫 전체2개22.8초, 최종 카메라 누락을 발견한 실패와 공통 trailing presence 수정 후 발표5.3초 통과, 같은 비교/CI UI 소스의4.5초 통과를 따로 기록한다. 현재 동결된 빌드의 기능별 실행 근거이며 원격 CI 계정 자동 통합·서버 테스트 인증이나 TODO 전체 완료를 주장하지 않는다.

### 결정·보드·세 템플릿 후속 검증

`task verify:decisions`의 [실제2개 경로](evidence/2026-10-21-decisions-templates.json)는 07:57 UTC에 총8.9초로 통과했다. 두 계정이 공유한 결정 이유·담당자·관련 기능 frame·명시적 검토 revision·상태/행위자·개인 투표, 카드의 담당자/결정 참조/동료 열 이동과 재열기를 확인했다. 기능 검토·API 설계·버그 재현 각각의 GUI 생성·section/세 자식 종류·초기 문구·두 관련 원본 ID·동료 수정/작성자 reload도 검증했다. 원본은 `.analysis/product-runs/2026-10-21T07-57-45-229Z-decisions-2e8497bc/decisions.json`, 공개 동일 사본 SHA는 `3990759d030191ad6304d23548c0916cb0ff2f2094255b65c712ce0fee2187af`다. 고정 binary/생산 웹·추적 소스 변경0·개인 fixture 삭제를 확인했고 [다섯 원본 화면과 세부 assertion](../screenshots/product-decisions-2026-10-21/README.md)을 보존했다. 템플릿은 시작 틀이며 외부 소스 검토·API 실행·신규 인간 운영자의 설치 검증을 자동 충족하지 않는다.

### 실제1시간 오프라인 후속 검증

`task verify:offline:start`로 시작한 [5개 실제 경로](evidence/2026-10-21-offline-one-hour.json)는 07:16–08:16 UTC에 통과했다. 연속3,600.002초 동안 한 Chromium의 네트워크를 차단하고 로컬601회·온라인 상대120회를 편집했다. 1,811.572초에 오프라인 reload, 실제 이력12개 pruning·보존20개를 적용한 뒤 양쪽 IndexedDB의 전체 CRDT와 서버 본문을 대조했다. 재접속·reload 후 본인 입력 undo·서버 재시작 뒤 상대 재편집과 다른 문서 revision 불변도 확인했다.

원본은 `.analysis/product-runs/2026-10-21T07-16-08-943Z-offline-soak-d9ac1ce9/offline-soak.json`, 공개 동일 사본 SHA는 `5983c0afea4250a9ed77f12957b8ee174ccfcda7eca9b1e7d4a396e70c3cc75e`다. 고정 server/web/runner hash·정상 private fixture 삭제와 [원본 화면](../screenshots/product-offline-2026-10-21/README.md)을 보존했다. reload 전 undo 스택은 복원하지 않으며 reload 후 별도 본인 입력의 undo만 검증했다. 단기 control·취소 시험, 온라인 TLS soak와 한 호스트 macOS/Chromium의 이 장시간 분기를 구분한다.

### 기본 표현·다각형/세그먼트 후속 검증

08:45 UTC의 `task verify:runtime-ui -- --figjam` [실제3경로](evidence/2026-10-21-figjam-basics.json)와 `task verify:vectors` [실제1경로](evidence/2026-10-21-vectors.json)가 통과했다. 전자는 native pointer25점/획 undo/취소/tap, 도형·연결선 본문/끝점 이동·섹션, 세 Mermaid 문법의 양쪽 실제 SVG/오류 복구, 이모지/팀 의견·링크 PNG/MP4의 실제 decode·기기별 재생/404를 확인했다. 후자는5점 다각형·닫힘·서로 다른 사용자 in/out 동시 변경·양쪽 cubic 제어 좌표와 native 길이·점 추가/상대 삭제·ID/제어값과 reload 보존이다.

원본은 `.analysis/product-runs/2026-10-21T08-45-34-349Z-runtime-ui-82fc01e3/runtime-ui.json`과 `.analysis/product-runs/2026-10-21T08-45-34-263Z-vectors-256a9a8b/vectors.json`이다. 공개 동일 사본 SHA는 각각 `c525d040276f90a813644945d9c2c1b3cb3365983f96c5d14046fd89304f754b`·`7655088b0f27601ae6e38f5a24a93d2b724999f1b0c38b211c5b1ba71687ec9e`다. [기본 표현 화면](../screenshots/product-figjam-2026-10-21/README.md)과 [벡터 화면](../screenshots/product-vectors-2026-10-21/README.md), 비밀 없는 assertion 원본을 보존했다. toolbar 겹침 최초 실패는 삭제하지 않았고 위치 분리 뒤 최신 고정 웹에서 재검증했다. 물리 펜 압력·전체 Mermaid·임의 영상 서비스·boolean/path topology 호환을 이 결과로 일반화하지 않는다.

### 문서 복사 참조와 headless 통합 후속

09:04 UTC의 [결정 JSON 가져오기1경로](evidence/2026-10-21-portable-review-followup.json)는 현재 relatedIds map key·connector fromId/toId를 복사 ID로 재연결하면서 과거 imported 댓글의 anchor ID·값·sourceRevision과 비공식 plugin review 원문을 보존했다. 사전 [RED 단위 원본](evidence/2026-10-21-portable-review-red.log)은 연결 key 유실·과거 anchor 재작성을 재현한다. 수정 뒤 웹94단위와 실제 두 앱/API 검증이 통과했다. 공식 예약 review의 외부 작성자 정규화는 유지하고 plugin 전체 review를 무조건 건너뛰지 않는다. [새 화면과 별도 manifest](../screenshots/product-decisions-2026-10-21/README.md#문서-가져오기의-현재-연결과거-의견-후속)는 초기 결정/3템플릿 원본을 덮어쓰지 않는다.

08:55 UTC의 [headless 통합11경로](evidence/2026-10-21-e2e-followup.json)는 실제 새 Rust 서버/CLI·두 Yjs의 계정·다중 문서·동시/오프라인·개인 undo·CAS·세 skill·자산/확장·권한 회수·ACK 뒤 SIGKILL·새dir 백업 복원을6.1초에 통과했다. 원본은 `.analysis/product-runs/2026-10-21T08-55-00-563Z-7921c75a/e2e.json`, 공개 동일 사본 SHA는 `decce2370c0c48220b8bbd2ad3f1d41423ebdeedbf251260e91bea397d9b815f`다. 앞선 `f6f07cce` 실패는 새 shared Y.Map의 내부 값/공식 review 예약 필드를 예전 plain-object 기대값과 비교한 fixture 문제였고 실제 wire JSON과 공통 review 계약으로 helper를 고쳐 재실행했다. 실패 원본은 보존했으며 이 headless run을 GUI·IME·Linux 설치·전체 제품 완료로 일반화하지 않는다.

결정 후속 원본은 `.analysis/product-runs/2026-10-21T09-04-29-060Z-decisions-73c96002/decisions.json`, 공개 사본 SHA는 `a5c97bc1345ace4b992ca8608429d441b2256230fe4a0456c49e9eb82e78437e`다. 고정 binary/생산 웹·추적 소스 변경0·private fixture 삭제를 확인했고 두 후속은 서로 다른 시각의 artifact를 기록했다.

### 독립 에이전트의 문서 기반 설치·복원

18:22 KST에 시작한 [실제 9개 운영 경로](evidence/2026-10-21-installation-operator.json)는 새 운영 주체인 독립 에이전트가 문서·CLI 도움말·실제 화면으로 재현했다. 기존 전체 scenario helper를 호출하지 않고 `task deploy:build`·정지 관리자 bootstrap·`task deploy:up`·자체 초대/공유·두 GUI 동시 입력·코드·첨부·정지 tar·실제 빈 새 volume 복원과 기존 계정 재편집/개인 undo·redo를 확인했다. 독립성이란 구현자의 비공개 fixture 절차에 의존하지 않았다는 뜻이며 신규 인간 운영자가 실험했다는 뜻은 아니다.

source `8b228f1d9cd86d4ae84e6a524ffb0b50a5b4e458245dc0ebb96826044c5703cd`의 288개 파일 해시가 빌드 전후 일치했고, Linux image는 `sha256:c2c61b444c21ce67a61a47b70d6850addc916be5fb08f852e934cf58b2a3e693`다. 52,381 bytes·0600 tar에는 정지한 DB·WAL·SHM을 함께 보관했다. 복원 후 관리자/편집자·가입 정책·세 합성 계정·메모·코드 두 줄·동일 SHA/229 bytes 첨부 decode를 확인했다. 두 사용자의 최종 본문과 저장/참여자 1/1이 일치했고 개인 undo가 상대 입력을 유지했다.

원본은 `.analysis/product-runs/2026-10-21T08-22-12-operator-400878cb/operator.json`, 공개 동일 사본 SHA는 `93f704aac3ef021edbaed274281ab64d54cf77d5f8ffbb3c717a397ae479648c`다. [다섯 원본 화면](../screenshots/product-operator-2026-10-21/README.md), [운영 명령·격리/백업 설명](../../deploy/README.md#독립-에이전트의-문서-기반-설치-재현)을 연결한다. 초기 lazy 가입 화면은 준비 후 초대 입력란이 나타나는 것을 재확인했고 네 번의 자동화 선택자/기대값 오류를 원본에 남겼다. 제품 수정 없이 실제 경로가 통과했으며 공개 비밀 일치 검사 0건·해당 container/volume/network 잔존 0·고유 tag/private 파일 제거를 확인했다.

같은 Mac의 Docker Linux arm64·별도 계정/브라우저 저장소·서로 다른 project/volume이라는 환경 경계를 유지한다. 브라우저 외부 요청 제한 아래 외부 시도와 pageerror는 0이었지만 서버 egress 차단·공개 TLS·1시간 soak·모든 선택 실행 host·전체 제품 기능을 이 실행으로 추가 검증했다고 표현하지 않는다. 이전 Linux/TLS 고정 snapshot과 각 기능의 근거는 별도로 유지한다.

### 로컬 workflow의 Linux selfhost CI와 파일시스템 경계

09:33–09:39 UTC의 `task verify:ci -- --job selfhost`는 [실제 GitHub workflow의 로컬 실행](evidence/2026-10-21-ci-selfhost.json)을 act0.2.89·Linux arm64/Ubuntu24.04·Docker Desktop에서 통과했다. setup actions·의존성 설치·`task verify:selfhost -- --soak-seconds 90`와 성공한 실제 통합 결과를 요구하는 완료 marker를 확인했다. ACT에서 원격 cache/upload 단계만 생략했으며 명령이나 assertion을 생략한 성공으로 취급하지 않는다. 원격 hosted GitHub 실행이나 별도 product CI의 완료를 이 결과로 대신하지 않는다.

source 아래의 [실제5개 selfhost 경로](evidence/2026-10-21-ci-selfhost-installation.json)는 source build·UID10001/glibc2.36 Linux image·폐쇄망 두 Yjs/CLI·재시작·TLS90.005초/18회·정지 backup/새 volume 복원을 통과했다. browser UI는 이 job에서 실행하지 않았다. [manifest](evidence/2026-10-21-ci-selfhost-manifest.json)에 wrapper/통합 JSON의 원본 동일 hash, source/workflow/image·marker/log hash를 연결한다. 원본 wrapper는 `.analysis/product-runs/2026-10-21T09-33-02-576Z-ci-57f517c0/ci.json`이며 nested 설치는 그 `source/.analysis/product-runs/2026-10-21T09-34-17-017Z-selfhost-6675b279/selfhost.json`에 있다.

별도 product job의 첫 `8b8de380` 실패는 Docker Desktop host 공유 bind 경로의 독점 파일 잠금 경계였다. [동일 image의 실제2프로세스 재현](evidence/2026-10-21-filesystem-locks.json)에서 native Linux `/tmp`는 두 번째 `flock`을 거부했고 macOS 공유 `/probe`는 허용했다. 제품 CI의 TMPDIR만 Linux 내부 `/tmp`로 바꾸고 원래 독점 owner assertion은 유지했다. selfhost의 nested Compose orchestration 파일은 host 공유 경로가 필요하지만 제품 DB는 named Linux volume을 사용한다. 이 진단은 모든 bind mount·SQLite 내구성·다른 OS의 잠금 특성을 판정하지 않는다. 당시 product job은 완료 marker/실제 결과 확인 전까지 미완으로 유지했고 아래 후속에서 통과했다.

### 최종 product workflow의 통과 snapshot

09:53–10:07 UTC의 `task verify:ci -- --job product`는 [실제 act/Linux workflow](evidence/2026-10-21-ci-product.json)로 통과했다. Rust91·웹95·desktop 정책4, fmt/lint·생산 build·문서/라이브러리 검사와 [headless11경로](evidence/2026-10-21-ci-product-e2e.json), [실제 브라우저 CRUD1](evidence/2026-10-21-ci-product-crud.json)·[충돌4](evidence/2026-10-21-ci-product-conflicts.json)·[결정/템플릿3](evidence/2026-10-21-ci-product-decisions.json), [4-way 엔진 비교](evidence/2026-10-21-ci-product-engines.json)·Compose 검사·실제 완료 marker를 확인했다. 이 결과와 앞선 selfhost CI를 연결해 TODO의 Taskfile/CI 재현 기준을 완료했다.

첫 [파일잠금 실패](evidence/2026-10-21-ci-product-lock-failure.json) 뒤 [배포 불가 문서 링크 실패](evidence/2026-10-21-ci-product-links-failure.json)도 보존했다. 실제 원본 JSON을 공개하고 private 링크를 정리한 [수리 대응](evidence/2026-10-21-public-link-repair.json), `.analysis` 없는 새 source의 docs preflight를 적용한 `ea762ccc`가 최종 통과다. [manifest](evidence/2026-10-21-ci-product-manifest.json)에 source/workflow/image·원본/로그/marker hash와 하위 결과를 연결했다. 외부 reference3개는 CI 사본에서 미클론 SKIP이며 [호스트 task check의 실제3개 통과](evidence/2026-10-21-check.json)를 대체하지 않는다. ACT의 원격 cache/upload만 생략했고 기존 의존성/build cache를 재사용했으며 테스트 assertion은 유지했다.

통과 source는 `a6e0186b6b82b80fad6e5d53071af6297f5dd844b413ff23701a809528a42ece`다. 이 snapshot 이후의 `document.ts` navigator.onLine guard 제거와 `BrowserPanel` pointerdown 초점 수정2건은 이CI의 통과 범위가 아니며 새 dist·실제 Linux network:none/OS 입력 등 후속 검증으로 구분한다. hosted GitHub 실행과 모든 후속 소스·전체 제품 완료를 이 로컬 workflow 결과로 확대하지 않는다.
