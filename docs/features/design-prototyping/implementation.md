# 디자인 프로토타이핑 구현·검증 기록

최신 상태는 [C~E 구현 기록](cde-implementation.md)을 따른다. 아래는 B 첫 구현 당시의 보존 기록이다.

2026-10-25. **A 단계 확정, B 단계 구현과 첫 실제 웹·Electron 회귀 통과. 전체 DP-01~31 인수는 미완료**다. 이후 상태·18개 창/줌 조합·일반 캔버스의 추가 검사와 수정, 실제 OS IME 제한, C 준비 모듈은 [B 후속 기록](b-validation.md)을 최신 근거로 읽는다. [기준선](baseline.md)과 [작업 목록](TODO.md), [화면 설계](editor-design.md), [데이터 계약](contracts.md)을 함께 읽는다.

## 이번에 구현한 동작

- 빈 캔버스와 추가 메뉴에 **시안 만들기**를 제공한다. 기존 홈·UI 화면 경로를 보존하고 기존 `createUiScreen`·문서 변경 경로로 화면을 만든다. 로그인·모델·JSON을 요구하지 않는다.
- 문서 헤더의 **명령 검색**과 `⌘/Ctrl+K`로 만들기·선택 화면 수정·스타일·생성 초안·연결·시연·복제·삭제에 접근한다. 검색·방향키·Enter·Escape·초점 복귀를 제공한다. 입력 중 단축키와 IME 조합 이벤트를 가로채지 않는다.
- 단일 UI 화면에는 상단 문맥 도구를 제공하고 오브젝트 하단을 덮던 일반 선택 toolbar를 숨긴다. 다중 선택은 첫 화면을 임의로 수정하지 않으며 화면 하나를 선택할 이유와 경로를 표시한다. 읽기 전용에서 변경 명령은 차단한다.
- 일반 제어로 화면 색·글꼴·크기·줄 높이·여백·모서리·viewport와 요소 문구·이미지·색·간격·크기·정렬·Grid·반응형을 편집한다. 기본값 복귀와 출처를 표시하고 JSON은 고급 복구 경로로 남긴다. native 색상 선택기를 제공하며 미지정 값을 가짜 검정색으로 표시하지 않는다.
- 각 필드는 blur/Enter에서 확정한다. 입력 시점의 해당 값과 최신 값을 비교해 같은 필드의 후속 변경을 거부하고, 무관한 필드는 최신 화면에서 보존한다. 유효하지 않은 값·원격 변경·권한 변화는 입력을 지우지 않는다. breakpoint 전환에도 dirty 입력을 보존한다. 1.0.0의 표현 확장은 명시 migration 전까지 비활성화한다.
- 도킹의 논리 문서 활성 상태와 캔버스 가시성을 분리했다. 같은 문서에서 속성 탭으로 이동·닫기·재열기를 해도 생성·초안·선택·요청을 보존한다. 실제 다른 문서/대상/권한으로 전환하는 기존 중단 경계는 유지한다. 도구 열기는 toggle과 분리했고, compact에서 캔버스 복귀 버튼·Escape와 헤더 검색을 유지한다.
- `toolRequest`는 개인 메모리의 일회성 UI 의도다. 처리 후 소모해 패널 재열기 때 시연이 자동으로 다시 열리지 않게 한다. 도구 진입은 모델 실행·정식 적용을 의미하지 않는다.

새 renderer·도킹 엔진·의존성·오브젝트 kind·별도 저장 owner는 도입하지 않았다. DP-03의 `designContext`·요청 snapshot·복수 대안·부분 적용 형식은 **설계만 확정됐으며 아직 제품 데이터에 추가하지 않았다**. 현재 “시안 대안” 진입은 기존 개인 초안 도구를 연다. 복수 안 비교를 구현한 것으로 표시하지 않는다.

주요 소스는 [명령 UI](../../../apps/web/src/DesignCommands.tsx), [캔버스 통합](../../../apps/web/src/CanvasView.tsx), [일반 스타일 제어](../../../apps/web/src/UiStyleControls.tsx), [필드 변경·상속](../../../apps/web/src/uiStyleEditing.ts), [패널 통합](../../../apps/web/src/ProgressivePanel.tsx), [도킹](../../../apps/web/src/DockWorkspace.tsx)이다. React·Yjs·기존 허용 카탈로그·TS/Rust validation을 재사용한다.

## 실행 결과

기준 HEAD는 `e25bdd90755057169447327ab47118b8eb3ab331`이며 이번 변경은 미커밋 작업 트리다. 새 웹/Electron E2E는 실행 전후 제품 소스 hash 일치를 확인한다. 아래 성공은 각 행의 범위에 한정된다.

| 실행 | 결과·실제 범위 | 원본 근거 |
| --- | --- | --- |
| `task lint:web` | TypeScript 통과 | 현재 소스에서 실행. 웹 production build도 타입 검사 포함 |
| `task test:web` | **44 파일, 296 테스트 통과**. 필드 범위/삭제/CAS/상속/구버전·dirty cache 등의 신규 회귀 포함 | [스타일 테스트](../../../apps/web/src/uiStyleControls.test.ts) |
| `task build:web` | production 빌드 통과. chunk 크기·기존 dynamic import·Tailwind sourcemap 경고 남음 | [빌드 로그](../../../.analysis/task-runs/design-prototyping-baseline-web-20261025/build-after-b.log) |
| `WA_TEST_URL=http://127.0.0.1:5198 task test:web:e2e -- design-prototyping.e2e.ts` | **4개 통과, 17.5초**. 실제 제품의 무로그인 생성·일반 문구/색·undo/redo·재열기, 입력 경계·다중 선택, 세 viewport 제어 경계·Play 폭, 실행 중 패널 닫기/복원·compact 초안 보존 | [실행 결과](../../../.analysis/product-tests/runs/2026-10-25T05-35-37-426Z-32700-cea16bef/results.json), [소스 식별](../../screenshots/design-prototyping-2026-10-25/design-prototyping-browser-source-32703.json) |
| `task test:web:e2e -- docking.e2e.ts progressive-ui.e2e.ts` | **3개 통과, 18.1초**. 기존 도킹 복구, 두 사용자 Spec/연결/순서/undo·권한 회수·서버 재시작·정지 백업 복원 | [실행 결과](../../../.analysis/product-tests/runs/2026-10-25T05-31-19-657Z-28581-70cda024/results.json). 기존 화면 계약의 회귀이며 아직 없는 새 규칙·대안 필드의 V10 통과가 아님 |
| `WA_ELECTRON_E2E=1 WA_ELECTRON_E2E_HIDDEN=1 task test:web:e2e -- progressive-electron.e2e.ts --grep '실제 Electron: 점진'` | **1개 통과, 16.6초**. 기존 고정 스트림·JSON 편집·연결/Play·저장 재시작·native download·portable HTML·카탈로그 migration/undo/redo | [실제 Electron 결과](../../../.analysis/product-tests/runs/2026-10-25T05-34-34-307Z-31892-ad3480ce/electron/result.json) |
| `WA_ELECTRON_E2E=1 WA_ELECTRON_E2E_HIDDEN=1 task test:web:e2e -- design-prototyping-electron.e2e.ts` | **1개 통과, 12.1초**. 실제 Electron 44.9.2에서 새 일반 제어·undo/redo, compact 헤더 검색·탭 전환, 같은 fixture run 보존, owner 정본 불변·앱 재시작 후 정본/개인 초안 보존. pageErrors 0 | [결과](../../screenshots/design-prototyping-2026-10-25/electron/result.json), [테스트](../../../apps/web/tests/design-prototyping-electron.e2e.ts) |
| `task docs:check` | UTF-8·로컬 링크·fence·JSON 통과 | 제품 실행·외부 URL·앵커 확인을 대신하지 않음 |

새 E2E의 시간은 테스트 runner의 실행 시간이며 사용자 과제 완료 시간이 아니다. 웹은 Chromium 156.0.8078.4/macOS arm64·새 context·IndexedDB, Electron은 새 격리 profile·실제 private owner를 썼다. 웹 1440×900/1024×768/390×844, 새 Electron 1440×900/390×844를 검사했다. 외부 모델 호출은 없고 fixture만 사용했다. Electron 창은 테스트 소유 창만 숨겼으며 종료 정리의 테스트 전용 응답은 실제 종료 UX 검증 근거가 아니다.

`impeccable detect`는 변경 UI를 한 번 검사했다. [원본 JSON](../../../.analysis/task-runs/design-prototyping-baseline-web-20261025/design-detector.json)의 **41개 모두 advisory**이며 기존 선택색·밀도용 폰트 크기·radius와 DESIGN.md의 간략 토큰 목록 차이다. 이를 자동 수정하거나 DESIGN.md를 새 UI에 맞춰 재작성하지 않았다. 렌더 확인과 별개로 기록하며 디자인 승인으로 세지 않는다.

최종 헤더·도킹 수정 뒤 기존 도킹 2개·Progressive UI 협업 1개·기존 Electron 1개를 같은 작업 트리에서 다시 실행해 **4개 모두 통과(32.2초)**했다. [최종 회귀 결과](../../../.analysis/product-tests/runs/2026-10-25T05-39-12-665Z-35124-3c17d613/results.json)를 최신 기존 경로 근거로 사용한다. 서버 재시작 시나리오의 일시적인 proxy 연결 거부 로그는 보존했다. 해당 테스트는 재접속·복구 후 성공을 확인한다.

## 실제 화면과 수정 후 재검증

[전후 화면 목록](../../screenshots/design-prototyping-2026-10-25/README.md)과 [기준선](baseline.md)에 원본을 연결했다. 원본·중간 실패 캡처는 덮어쓰지 않았다.

| 발견한 문제 | 수정·재검증 |
| --- | --- |
| 숨긴 속성을 다시 열면 canvas tabset으로 들어가 캔버스의 명령 검색도 사라짐 | 새 웹 첫 실행 3개 성공/DP-07 실패로 재현. 검색을 문서 헤더로 이동하고 명시 openTool이 기존 properties 슬롯을 재사용. 후속 4개와 새 Electron 통과 |
| compact에서 canvas 가시성=false가 inspector unmount로 이어짐 | `contextActive` 분리, 복귀 경로 추가. 같은 run·요청·선택·초안 JSON을 닫기/복원 전후 대조 |
| 처리한 Play 요청이 다시 mount될 때 남아 있음 | 요청을 처리 후 소모. 새로운 요청 없이 자동 실행하지 않음. 전체 DP-21 초점/카메라 행렬은 후속 |
| 기본 색상이 검정 swatch로 오해될 수 있음 | 미지정/transparent는 중립 팔레트 표시, 주요색/배경/본문을 우선 표시, 보조색·추가 스타일은 접기. 실제 웹·Electron 캡처로 확인 |
| breakpoint 전환에서 잘못된 입력 유실, 일부 상속 안내 부정확 | 필드별 dirty cache와 renderer에 맞는 출처 안내. 단위 회귀 추가. 실제 OS IME는 후속 |
| 기존 Electron 테스트가 현재 홈 대신 곧바로 editor를 기대하고 migration 1.0.0을 기대 | 실패 원본 보존. 현재 홈에서 같은 저장 캔버스를 다시 열고 실제 1.1.0 기대값을 사용하도록 **테스트만** 갱신. 후속 전체 선택 테스트 통과 |

첫 웹 실패 근거는 [이전 실행](../../../.analysis/product-tests/runs/2026-10-25T05-32-20-196Z-29993-01995b12/results.json), 기존 Electron의 낡은 진입 실패는 [이전 실행](../../../.analysis/product-tests/runs/2026-10-25T05-31-28-371Z-29101-5df52810/results.json)에 남긴다. 통과한 후속 결과로 이전 실패 기록을 덮어쓰지 않았다.

## 첫 구현 당시 인수와 다음 구현

이 표 이후의 상태·줌 행렬 갱신은 [B 후속 기록](b-validation.md)을 따른다.

| 요구·인수 | 현재 판정 |
| --- | --- |
| R01/R02, V01/V02 | 새 개인 웹·Electron의 시작/수정/저장·검색·다중 선택·패널 복구는 실행 확인. 읽기 전용·다른 종류·긴 제목의 모든 새 문맥 도구 조합은 추가 평가 필요 |
| R06, V06 일부 | 일반 필드·허용 값·undo/redo·상속/초기화 계약과 개인 저장 확인. 대안/부분 생성의 범위 검토·타인 후속 변경 적용은 DP-16~18 미구현 |
| V08/V09 | 세 desktop viewport의 일반 controls 경계와 키보드/합성 composition 검사. 50/100/200% 전체 조합·모바일 실기·OS IME·스크린리더·Windows 실기는 미완료 |
| R03/R04, V03~V05 | 기존 생성 수명 회귀는 일부 통과. 새 디자인 요구/규칙 참조/자료 snapshot·실제 요청 전송·진행 요약은 DP-10~15 미구현 |
| R05/R09, V06/V12 | 복수 대안·부분 적용·요구 기반 품질 진단·실제 자유 생성과 독립 사람 평가 미구현/미실행 |
| R07, V07 | 기존 연결·Play 회귀 통과. 새 연결 복구 UX·원본 변경 안내·전체 초점/카메라 복귀는 DP-20~21에서 추가 구현·검사 |
| R08, V10/V11 | 기존 저장/협업/portable 회귀만 통과. 새 metadata/대안의 공유·CLI/skills/plugin·dependency closure·별도 자체 설치는 DP-22~24/28~29 미완료 |

B의 모든 상태·환경 인수를 완료했다고 표시하지 않는다. 다음은 B의 남은 상태·가림·입력 인수를 보완하고, 선행 조건에 따라 DP-10~15의 요구·자료 snapshot과 초안 수명, DP-16~18의 범위별 변경/비교/CAS를 구현한다. B의 추가 시각·입력 상태는 DP-26과 함께 추적한다. DP-30의 실제 신규 사용자 6명·독립 리뷰어 2명은 [사전 기준](baseline.md)만 확정했으며 모집·수행·승인이 없다. 에이전트 테스트를 사람 평가로 대신하지 않는다.
