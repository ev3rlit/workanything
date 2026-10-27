# B 단계 추가 상태·입력·가림 검증

2026-10-25. [첫 구현 기록](implementation.md) 이후 남은 상태와 가림을 검사하고 제품을 수정했다. **현재 웹·Electron의 지정된 상태/배치 검사는 통과했지만 실제 OS IME와 사람의 사용성 승인은 통과하지 않았다.** 전체 DP-01~31 완료 판정은 아니다.

## 발견과 수정

1. **깨끗한 고급 JSON이 일반 제어 변경을 따라가지 않았다.** 실제 renderer·서버 값은 바뀌었으나 `ElementProperties`의 이전 baseline 때문에 JSON만 stale 상태였다. 미편집 JSON은 최신 정본으로 갱신하고, 사용자가 편집한 JSON은 보존·충돌 차단하도록 수정했다. 일반 제어→JSON, JSON→일반 제어, undo/redo, 잘못된 JSON을 편집 중 일반 제어 변경을 모두 재검사했다.
2. **처음 패치만 받은 초안을 중단하면 재시도가 막혔다.** `root=layout/elements={}`의 보존 초안을 전체 화면으로 검사하면서 생성 버튼까지 비활성화했다. 새 생성의 기준인 정식 화면과 현재 미완성 미리보기의 검증을 분리했다. 중단 초안을 그대로 복구한 상태에서 사용자가 명시적으로 새 run을 시작할 수 있고, 정식 화면은 변하지 않는다.
3. **50%에서 도구줄·줌 제어가 시안 입력과 핸들을 덮었다.** 웹과 실제 Electron의 좌표·`elementFromPoint`로 재현했다. 캔버스를 위쪽 도구 행, 안쪽 그리기 영역, 아래쪽 상태/줌 행으로 나눴다. 기존 ref·world·포인터 좌표·wheel·ResizeObserver는 안쪽 영역을 기준으로 유지한다. 카메라를 자동 pan하거나 zoom해서 검사를 통과시키지 않았다.
4. **문맥 메뉴가 큰 시안을 덮었다.** 메뉴는 선택 화면의 보이는 사각형 전체를 피한다. 충분한 공간이 없거나 좁으면 **시안 도구 · 속성**으로 기존 인스펙터를 연다. 작은 보조 화면에서는 실제 메뉴를 열고, 내부 스크롤로 7개 명령에 접근할 수 있음을 확인했다.
5. **새 아래쪽 확대 버튼이 따라가기를 취소하지 않았다.** React portal의 이벤트 전파 중단 때문에 바깥 native listener가 입력을 받지 못했다. 같은 workspace의 capture 단계에서 수동 입력을 확인하도록 수정했다. 확대 후 새 발표자 카메라를 실제 수신해도 관찰자의 카메라가 유지되고, 명시적으로 다시 따라갈 수 있다.
6. **Electron 메뉴의 오른쪽 클릭 영역이 native overlay scrollbar에 가렸다.** 메뉴 offset/client 폭·스크롤 위치와 같은 y의 오른쪽 2~32px hit scan을 기록했다. 2/4/8px는 scrollbar의 컨테이너, 12px 이상은 버튼이었다. trailing padding 24px와 stable gutter를 추가한 뒤 원래의 안전 내부 8px 검사 그대로 7개 명령이 통과했다.

변경 위치: [CanvasView](../../../apps/web/src/CanvasView.tsx), [도구 행 CSS](../../../apps/web/src/canvas-chrome.css), [문맥 메뉴](../../../apps/web/src/DesignCommands.tsx), [메뉴 CSS](../../../apps/web/src/design-commands.css), [발표/따라가기](../../../apps/web/src/PresentationView.tsx), [ProgressivePanel](../../../apps/web/src/ProgressivePanel.tsx). renderer·문서 정본·새 종류·의존성은 추가하지 않았다.

## 현재 실행 근거

| 검사 | 결과와 범위 | 원본 |
| --- | --- | --- |
| `task test:web` | **45 파일/310 테스트 통과**. 아래 C 준비 모듈의 14개도 포함 | [로그](../../../.analysis/task-runs/design-prototyping-b-followup-20261025/unit-tests.log) |
| `task lint:web`, `task build:web` | 타입·production 빌드 통과. 기존 chunk 크기·dynamic import·sourcemap 경고 보존 | [빌드 로그](../../../.analysis/task-runs/design-prototyping-b-followup-20261025/build.log) |
| `WA_TEST_URL=http://127.0.0.1:5198 task test:web:e2e -- design-prototyping.e2e.ts design-prototyping-states.e2e.ts design-prototyping-editing.e2e.ts docking.e2e.ts` | **13개 통과, 50.3초**. 실제 제품 진입/저장·검색·상태 4개·일반 편집 3개·도킹 2개 포함 | [결과](../../../.analysis/product-tests/runs/2026-10-25T06-00-04-424Z-65686-bfd9a625/results.json) |
| `WA_TEST_URL=http://127.0.0.1:5198 WA_ELECTRON_E2E=1 WA_ELECTRON_E2E_HIDDEN=1 task test:web:e2e -- design-prototyping-layout.e2e.ts` | **2개 통과, 32.0초**. 웹 9조합·실제 Electron 9조합, 대체 경로·메뉴·배치 복원 | [결과](../../../.analysis/product-tests/runs/2026-10-25T06-06-11-899Z-84188-b90cb824/results.json), [웹 측정](../../screenshots/design-prototyping-b-2026-10-25/web-matrix.json), [Electron 측정](../../screenshots/design-prototyping-b-2026-10-25/electron-matrix.json) |
| `WA_TEST_URL=http://127.0.0.1:5198 task test:web:e2e -- figjam-basics.e2e.ts team.e2e.ts --grep 'native 포인터\|도형선택\|팀 문서함'` | **3개 통과, 15.9초**. 실제 펜/peer/개인 undo, 도형·연결·섹션·Mermaid, 발표·PDF·보기 링크·따라가기/수동 해제 | [결과](../../../.analysis/product-tests/runs/2026-10-25T06-04-48-320Z-81078-b6b8411c/results.json), [world 사각형 비교](../../../.analysis/product-tests/runs/2026-10-25T06-04-48-320Z-81078-b6b8411c/team-follow-world-geometry.json) |
| `task docs:check`, `git diff --check` | 자체 문서 검사·공백 검사. 기능·사용성 검사와 별개 | 문서 완료 후 재실행 |

검사 시간은 runner의 실행 시간이다. 신규 사용자의 과제 시간으로 사용하지 않는다. source hash·fixture·actor·endpoint·원본 정본과 전후 상태는 각 결과에 보존했다. 실제 모델 호출은 없었다. `.analysis`의 테스트 계정·DB·profile은 사용자의 기존 자료와 분리했다.

마지막 capture·scrollbar 수정 이후 위 웹/상태/편집/도킹·웹/Electron 행렬·일반 캔버스/발표를 **한 번의 선택 실행으로 다시 묶어 18개 모두 통과(1.7분)**했다. [최종 통합 결과](../../../.analysis/product-tests/runs/2026-10-25T06-12-43-440Z-8169-26ba4791/results.json)가 이 후속 변경의 최신 실행 근거다. 이 실행에는 실제 OS IME 테스트를 포함하지 않았으며 앞서 기록한 그 실패를 성공으로 대체하지 않는다.

상태 검사는 미선택·화면·요소·긴 한글·다중 선택·다른 종류, 실제 viewer와 서버 403, 키보드 검색/단축키 경계, 잘못된 JSON/파일·타인 후속 변경, fixture 중단·보존·재시도에 대한 근거다. 실제 모델 스트림 오류·새 요청 snapshot 수명까지 검증한 것은 아니다.

일반 편집 검사는 실제 두 사용자 세션으로 dirty field 충돌·무관한 수정 보존·개인 undo와 ID/연결 보존을 확인했다. 직접 그린 80×40 PNG를 업로드하고 Image의 선택·alt·contain·크기, Grid·줄바꿈·너비, Play 390/768 반응형을 검사했다. [이미지 fixture](../../screenshots/design-prototyping-b-2026-10-25/authored-image-fixture.png)는 이 검사에서 작성한 단순 색상 견본이며 외부 사진을 재사용하지 않았다.

## 가림 행렬의 정확한 범위

1440×900·1024×768·390×844와 편집기 zoom 50/100/200%를 각각 실행했다. 웹은 Headless Chromium 156.0.8078.4, Electron은 44.9.2/Chromium 152.0.7977.167, 모두 macOS arm64·DPR 1이다. 양쪽의 제품 소스 hash 15개가 일치하며 실행 중 변경과 pageErrors는 없었다.

900×1200 긴 한글 시안에 명시적으로 Fit을 실행한 다음 실제 Ctrl+wheel로 각 zoom을 맞췄다. 선택 내용과 보이는 핸들·입력의 여러 내부 지점, 메뉴·인스펙터 입력을 hit-test했다. 검사 중 임의로 시안을 축소하거나 화면 밖 부분을 통과 처리하지 않았다.

- 이동/resize 핸들이 모두 보인 1440×900·50%에서는 양쪽 모두 클릭 지점이 명확했다. 나머지 화면 밖 핸들은 **offscreen**으로 기록했다.
- 실제로 보이는 입력 부분은 웹 3조합·Electron 4조합에서 명확했다. 다른 경우는 화면 밖으로 구분하고, 9조합 모두에서 명시적 인스펙터 진입·입력과 viewport 제어를 확인했다.
- 메뉴 대체 진입 전후 카메라가 같고, 넓은/좁은 개인 배치가 서로 덮어쓰이지 않으며, 최대화 복귀의 카메라·그리기 영역 크기가 보존됐다.
- 모든 큰 시안 조합은 인스펙터 대체 경로를 사용했다. 별도 240×240 보조 화면은 native 메뉴 배치와 내부 스크롤을 검사하기 위한 것이며, 긴 문구가 잘린 그 시안을 디자인 품질 성공 예시로 제시하지 않는다.

현재 기획의 큰 시안·좁은 창 처리에 대한 근거다. **모든 화면 밖 요소가 보인다**, **모바일 실기/OS 배율/스크린리더를 통과했다**는 주장이 아니다. [대표 전후 캡처](../../screenshots/design-prototyping-b-2026-10-25/README.md)를 실제로 검토했다.

## 실패 원본과 테스트 보정

- [최초 18조합 실패](../../../.analysis/product-tests/runs/2026-10-25T05-47-55-401Z-43851-47bda2fb/results.json)의 toolbar/zoom/input 가림은 제품 결함이었다. 결과와 캡처를 보존했다.
- [초기 중단 초안 재시도 실패](../../../.analysis/product-tests/runs/2026-10-25T05-45-01-142Z-40981-dae97491/results.json)는 제품 결함이었고 정식 화면 기준 검사로 수정했다.
- [Electron scrollbar 진단](../../../.analysis/product-tests/runs/2026-10-25T06-04-53-647Z-81961-ece5eb63/design-prototyping-layout-electron/electron-native-menu-scroll-diagnostics.json)은 여백 수정의 측정 근거다.
- 둥근 input의 2px 모서리 샘플, 숨겨진 FlexLayout 중복 라벨 조회, resize 직후 아직 compact인 크기를 wide baseline으로 읽은 경우, 이미 scroll 끝에서 추가 이동을 요구한 경우는 테스트 문제였다. 안전 내부 지점·보이는 실제 탭·완료한 배치·스크롤 가능 범위로 고쳤다. 가려진 내용·버튼을 통과시키는 방식으로 바꾸지 않았다.
- 기존 두 사용자 따라가기의 픽셀 transform 문자열 비교는 서로 다른 그리기 영역에 맞지 않았다. 실제 DOMMatrix 역변환으로 world 중심·포함·한 축 맞춤을 대조했다. 수동 확대의 따라가기 해제 실패는 별도의 제품 결함이었으며 capture 수정 전후로 검증했다.

`impeccable detect`를 이번 변경 UI에 실행한 [17개 advisory](../../../.analysis/task-runs/design-prototyping-b-followup-20261025/design-detector.json)는 기존 선택색·밀도용 크기와 간략 DESIGN.md 토큰 목록 차이다. 검사 대상이 첫 실행과 달라 41→17을 품질 개선 수치로 비교하지 않는다. DESIGN.md를 자동 재정의하지 않았다.

## 실제 OS IME는 아직 통과하지 않음

[새 명시 실행 테스트](../../../apps/web/tests/design-prototyping-macos-ime.e2e.ts)는 기존 [mac-ime.swift](../../../apps/web/tests/mac-ime.swift)의 PID·실행 파일·새 profile·창 제목·AX 입력 필드 확인을 재사용한다. 소프트웨어가 virtual hardware keycode를 보내 실제 2-Set 입력기가 조합하는 검사를 의도하며, 사람이 물리 키보드를 누른 검사는 아니다.

접근성/event 권한과 2-Set 설치는 확인했으나 Electron이 visible=true/DOM focused=true여도 native focused=false, AX active=false였고 AX 창 제목도 지정한 테스트 제목과 일치하지 않았다. 테스트 소유 PID만 활성화하는 native 호출이 true를 반환한 뒤에도 같았다. **정확한 필드 초점을 확인하지 못해 키 전송 단계에 진입하지 않았다.** 입력기를 복원했고 사용자 앱에 키를 보내거나 권한/입력기 설정을 바꾸지 않았다.

[최종 진단 결과](../../../.analysis/product-tests/runs/2026-10-25T05-55-41-119Z-62138-b9b6cd18/design-prototyping-macos-ime/result.json)와 앞선 실패 원본을 보존한다. 실제 OS IME V09와 Windows/다른 물리 기기·스크린리더·독립 사람 과제는 미완료다. 동일 환경에서 반복 실행만으로 통과를 기대하지 않으며, native 초점을 얻을 수 있는 인터랙티브 실행 환경에서 다시 수행해야 한다. 이 한계로 전체 목표를 완료 처리하지 않는다.

## 다음 구현을 위한 C 계약 모듈

[uiGenerationContext.ts](../../../apps/web/src/uiGenerationContext.ts)와 [14개 단위 회귀](../../../apps/web/src/uiGenerationContext.test.ts)는 **아직 UI·개인 초안 저장·Electron/CLI 호출·적용에 연결하지 않은 준비 모듈**이다. DP-10~15 구현 완료나 실제 전송 증거로 세지 않는다.

명시 대상·선택 Markdown/이미지 metadata만 고정하고 공개 프로필 필드만 복사한다. 실제 prompt는 `UI_STREAM_PROMPT`를 포함한 20,000 UTF-8 byte 한도를 검사하며 자동 절단하지 않는다. 이미지 픽셀을 전송하지 않는 현재 text-only 경계를 표시한다. `base.designContext`는 원래 정본, `proposedDesignContext`는 명시 선택한 규칙 제안으로 분리했다. 기존 역사 규칙을 자동 전송하지 않는다.

현재 transport의 writable 범위는 UI Spec의 root/elements다. 화면 토큰·viewport·연결·규칙 채택은 읽기 문맥/별도 제안이고, 부분 범위 지시는 강제 검증이 아니다. final-only의 실제 backend system prompt 정합성과 모델 출력, 공통 TS/Rust metadata 검증·개인 대안 migration·범위 diff/CAS·CLI/skills/plugin/portable는 다음 구현에서 연결해야 한다. [계약](contracts.md)에 이 경계를 반영했다.
