# DP-01 Electron 현행 흐름 기준선

기록일: 2026-10-25. 제품 소스 변경 전 실제 Electron에서 관찰한 자료다. 신규 UX의 인수 결과나 독립 사용자의 과제 수행 결과가 아니다. 웹 기준선·평가 기준 확정과 함께 DP-01의 입력으로 사용한다.

## 환경과 원본

- 기준 commit: `e25bdd90755057169447327ab47118b8eb3ab331`. 실행 시 제품 소스의 미커밋 변경은 없었고 기존 기획·조사 문서 변경은 보존했다.
- macOS ARM64, 실제 Electron `44.9.2`, Chromium `152.0.7977.167`, Vite `6.4.4`. viewport는 `1440×1000`, 좁은 창은 `760×820`이다. 캔버스 줌은 100%, 새 화면은 `420×560`, 카탈로그는 `wa.shadcn.mockup@1.1.0`이다.
- 기존 `apps/web/tests/progressive-electron.e2e.ts`의 Vite·Electron 실행 방식을 사용했다. 새 임시 JS를 `.analysis/task-runs/design-prototyping-electron-20261025/` 안에 두고 `node …/baseline.mjs`, `node …/team.mjs`, `node …/style-followup.mjs`로 일회 실행했다. 제품 코드·Taskfile·기존 테스트는 바꾸지 않았다.
- 개인 데이터는 이 실행 전용 `profile/`과 개인 저장 owner를 사용한다. 팀은 별도 `http://127.0.0.1:4798`의 테스트 계정·프로젝트·캔버스를 사용했다. 팀 데이터와 개인 저장소를 합치지 않았다.
- 사용자 창을 건드리지 않도록 이 실행이 만든 Electron 창만 숨기고 CDP로 입력·캡처했다. 운영체제 창의 실제 크기·배율·포커스와 IME를 검사한 것은 아니다. 종료 때 저장 확인이 필요한 숨긴 테스트 창에는 테스트 종료 처리에서만 종료 응답을 제공했다. 실행한 앱·Vite·개인 owner는 모두 종료했다. 다른 작업의 서버와 앱은 그대로 두었다.
- 실제 [개인 결과](../../../.analysis/task-runs/design-prototyping-electron-20261025/result.json), [팀 결과](../../../.analysis/task-runs/design-prototyping-electron-20261025/team-result.json), [스타일 후속 결과](../../../.analysis/task-runs/design-prototyping-electron-20261025/style-followup.json), [실행 시작 소스 해시](../../../.analysis/task-runs/design-prototyping-electron-20261025/source-hashes.json)를 보존한다. 개인/팀의 App·Panel·UI 모델 해시가 일치한다. renderer `pageerror`는 두 실행 모두 0건이다.

## 실제 단계와 문제

| 과제 | 실행한 경로 | 관찰·개선 대상으로 삼을 문제 | 원본 |
| --- | --- | --- | --- |
| 개인 시안 추가 | 개인 홈 → **빈 캔버스로 시작** → **오브젝트 더 보기** → **UI 화면** | 캔버스에 들어온 뒤 화면 추가는 2개 명령이다. 홈과 추가 메뉴의 용어가 다르며 “시안 만들기”로 직접 진입하지 못한다. 새 화면은 로그인·모델 없이 보이고 `이 기기에 저장됨`을 확인했다. | [빈 화면](../../screenshots/design-prototyping-baseline-2026-10-25/electron/01-personal-empty.png), [추가 메뉴](../../screenshots/design-prototyping-baseline-2026-10-25/electron/02-add-menu.png), [선택](../../screenshots/design-prototyping-baseline-2026-10-25/electron/03-screen-selected.png) |
| 생성 진입 | 화면 추가/선택 → 속성 패널 → **점진 생성 · 개인 초안** 펼치기 | 대상 이름·새 화면/원본 수정 구분 없이 접힌 상세에서 시작한다. Electron 모델 선택기는 존재하지만 새 프로필에는 모델이 없어 `모델을 선택하세요` 한 항목만 보이고 실제 생성 버튼은 비활성이다. 자동 호출하지 않았다. | [생성](../../screenshots/design-prototyping-baseline-2026-10-25/electron/04-generation-discovery.png) |
| 화면 스타일 | **시안 스타일·반응형·이미지** → 디자인 토큰 JSON → **요소 속성 적용** | 보통의 색 입력이 없으며 `{ "colors": { "primary": "#a33c28" } }` 구조를 알아야 한다. 큰 JSON 입력이 속성 영역 대부분을 차지한다. 정확한 토큰 적용 뒤 버튼의 실제 배경색 `rgb(163, 60, 40)`과 개인 저장을 확인했다. | [기본 JSON](../../screenshots/design-prototyping-baseline-2026-10-25/electron/05-style-json.png), [유효한 토큰 적용](../../screenshots/design-prototyping-baseline-2026-10-25/electron/18-valid-primary-style.png) |
| 요소 수정 | **편집** → **UI 요소 선택**에서 `Heading · title` | 선택 요소 속성도 JSON 입력이며 사람이 쓰는 화면/요소 이름보다 type·ID가 중심이다. | [요소 속성](../../screenshots/design-prototyping-baseline-2026-10-25/electron/07-element-properties.png) |
| 연결 | **편집** → `Button · button` 선택 → **연결** → **흐름 초기화** → **연결 저장** | 화면 전체의 일반 캔버스 연결과 UI 요소 연결이 다른 위치에 있다. 출발은 `button` ID로 표시된다. 기존 6개 액션을 제공하며 이번 팀 실행에서는 `resetFlow`를 저장했다. | [개인 연결](../../screenshots/design-prototyping-baseline-2026-10-25/electron/08-connect-controls.png), [팀 연결 저장](../../screenshots/design-prototyping-baseline-2026-10-25/electron/16-team-connect.png) |
| Play | 속성 패널 **Play** → 시안의 **시작하기** → **Play 종료** | 원본 `420px`와 보기 폭 선택기가 제공되고 UI 모의 시연으로 열린다. 이번 실행은 단일 화면 `resetFlow` 클릭·종료이며 다화면 예약 흐름이나 실제 DB/기기 실행을 검사하지 않았다. | [개인 Play](../../screenshots/design-prototyping-baseline-2026-10-25/electron/09-play.png), [팀 Play](../../screenshots/design-prototyping-baseline-2026-10-25/electron/17-team-play.png) |
| 좁은 창 | `760×820`로 변경 | 기존 도킹이 캔버스·탐색·레이어·속성을 한 탭 줄로 모은다. 속성이 기본적으로 숨겨져 선택 대상 근처의 수정/시연 진입이 더 중요해진다. 일반 선택 툴바는 큰 시안 하단 내부에 걸쳐 있다. | [렌더 안정 후](../../screenshots/design-prototyping-baseline-2026-10-25/electron/19-narrow-stable.png) |
| 팀 경로 | **계정 및 협업** → 별도 테스트 서버 로그인 → **팀 문서 열기** → 팀 캔버스 → UI 화면 추가/JSON/연결/Play | 로그인 직후 개인 홈을 유지하는 것을 확인했다. 팀 화면은 `팀 서버에 동기화됨`과 기기 저장 상태를 별도로 표시한다. 같은 UI 카탈로그와 편집 패널을 사용한다. | [개인 유지](../../screenshots/design-prototyping-baseline-2026-10-25/electron/11-team-login-personal-preserved.png), [팀 빈 화면](../../screenshots/design-prototyping-baseline-2026-10-25/electron/12-team-empty.png), [팀 선택](../../screenshots/design-prototyping-baseline-2026-10-25/electron/13-team-selected.png), [팀 생성](../../screenshots/design-prototyping-baseline-2026-10-25/electron/14-team-generation.png), [팀 JSON](../../screenshots/design-prototyping-baseline-2026-10-25/electron/15-team-style.png) |

단계 수는 테스트 작성자가 실제 누른 명령의 관찰값이다. 신규 사용자의 발견 시간·완료 시간·오류율은 측정하지 않았다. 모델 요청→수신→표시 시간, 실제 생성 품질, 두 사용자 동시 편집·undo·오프라인 복구도 이 실행 범위에 포함하지 않는다.

## 실패한 관찰 시도와 보정

초기 개인 helper는 예전 테스트처럼 시작부터 에디터를 기대했지만 현재 앱은 개인 홈에서 열렸다. [실패 캡처](../../screenshots/design-prototyping-baseline-2026-10-25/electron/failure.png)를 남기고 홈의 실제 빈 캔버스 버튼으로 수정했다. 팀 helper 첫 시도는 deep link의 서버 필드를 누락해 정확히 다른 origin의 인증으로 판정되었고, 다음 시도는 과거 저장 문구를 기대했다. [실패 캡처](../../screenshots/design-prototyping-baseline-2026-10-25/electron/team-failure.png)를 남기고 현재 `teamCanvasHash` 형식과 `팀 서버에 동기화됨` 표시로 대조해 통과했다. 이 실패를 제품 결함으로 계산하지 않는다.

초기 색 입력 시도는 지원 필드가 아닌 최상위 `accent`를 사용해 실제 스타일을 바꾸지 않았다. [당시 화면](../../screenshots/design-prototyping-baseline-2026-10-25/electron/06-style-json-applied.png)은 색 변경 성공 근거가 아니다. 이후 올바른 `colors.primary`와 iframe의 실제 계산 색을 대조한 18번 캡처를 정식 색 변경 근거로 사용한다. 이 오류는 토큰 구조를 사용자가 기억해야 하는 비용을 보여 주지만, 일반 사용자의 오류 빈도 측정값은 아니다.

10번 [최초 좁은 창 캡처](../../screenshots/design-prototyping-baseline-2026-10-25/electron/10-narrow.png)는 resize 직후 iframe 그림이 비어 있었다. 후속 실행에서 iframe 제목·버튼·계산 색을 기다린 19번은 정상 표시했다. 지속적인 빈 화면 결함으로 판정하지 않는다.

## 아직 증명하지 않은 범위

Windows/Linux Electron 실기, OS 배율·실제 창 조작·IME·스크린리더·모바일 실기, 두 사용자 협업, 실제 모델 출력과 디자인 품질, 클래스 예약 대표 과제의 시간 비교와 독립 리뷰는 미실행이다. 개인 화면을 저장 owner에서 다시 연 뒤 스타일 편집을 수행했으나 새 디자인 맥락·대안·부분 적용의 저장 계약은 아직 존재하지 않아 그 복구 성공으로 확대하지 않는다.
