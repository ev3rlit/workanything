# UI 시안과 선택 피드백

예시 명령에는 connection.md의 연결 옵션을 유지한다. 설치본의 `wa design --help`와 개인/팀의 `wa capabilities`에서 `uiDesign` 지원을 확인한다. 브라우저 연결은 `design status`와 실제 design 명령을 기준으로 한다.

## 의도와 디자인 방향

페이지·화면/상태·반응형 보기를 위한 UI 시안과 실제로 실행할 HTML/IDE 결과물을 구분한다. 문맥으로 목적이 분명하면 곧바로 진행한다. 모호한 경우 목적·주요 흐름·스타일 중 결과를 바꿀 미결정 사항만 질문하고 구별되는 추천안을 제안한다. 필수 설문이나 같은 승인 질문을 반복하지 않는다.

UI 시안은 앱 테마와 독립된 Tailwind CSS 반응형 정본이다. 기존 ui-screen·고정 컴포넌트 카탈로그로 제한하지 않는다. 사용자 디자인 시스템은 해당 design-system 본문의 YAML frontmatter+Markdown을 읽는다. 아이콘·배치·색상 견본으로 충분한 의미를 중복 설명하는 UI 텍스트를 덧붙이지 않는다. 색상 선택은 원형 견본 그리드와 무지개 원형 직접 선택을 기본으로 하고 접근성 이름·포커스·필요한 상태/오류 안내를 유지한다.

## 선택한 요소 수정

```sh
wa design selection --output <새-selection.json>
```

반환한 내부 요소 ID·공통 원문·선택 변형·주변 요소·revision을 읽는다. 여러 창이면 `AMBIGUOUS_SELECTION`을 임의로 고르지 않고 대상에 맞는 `--canvas` 또는 `--window`를 사용한다. `context --ids`의 상위 오브젝트 조회를 내부 요소 선택으로 대신하지 않는다.

피드백 파일에는 저장한 selection 결과와 요청한 필드만 넣는다.

```json
{
  "selection": "replace-with-the-actual-saved-selection-object",
  "changes": { "text": "요청한 문구" }
}
```

위 `selection`의 문자열 placeholder는 실제 조회한 JSON 객체로 교체한다.

```sh
wa design apply --input <feedback.json>
```

공통 반응형 원문이 기본 대상이다. 특정 상태만 변경하라는 요청에는 `--variant`를 사용하고, 모바일 한정 피드백은 같은 요소의 Tailwind breakpoint 조건을 바꾼다. 적용 직전 대상 필드가 달라진 `UI_DESIGN_CONFLICT`는 재조회해 해결하며 동료의 무관한 필드를 덮어쓰지 않는다.

## 새 시안

`wa design create --canvas <canvas-id> --input <ui-design.json>`은 ui-design 오브젝트 또는 배열을 받는다. `data.uiDesign`은 `format: workanything.ui-design.v1`, 시작 `root` ID, HTML/SVG 기본 요소의 `elements` map을 사용한다. 상태는 `baseId`·`overrides`·`initialState`, 자산은 `assets` map과 `asset:이름` 참조를 사용한다. 세부 허용 필드는 연결된 버전의 도움말과 실제 조회한 기존 ui-design 문서에서 확인한다. 실행 script를 넣거나 임의 구조를 추측해 검증 실패를 우회하지 않는다.

`wa ui propose/review/apply`는 기존 UiScreen 전용 경로다. 해당 형식의 기존 문서 수정에만 사용하고 ui-design 정본과 혼합하지 않는다. HTML 오브젝트와 관리형 IDE는 실제 실행 결과물에 사용하며 자동 실행 허가로 해석하지 않는다.

반영 후 같은 오브젝트·요소의 값과 공통 원문을 재조회한다. 앱 화면을 볼 수 있으면 요청한 기기 보기·상태·주변/반응형 결과와 undo를 확인한다. 화면/입력을 확인하지 못했다면 CLI 저장 확인과 구분해서 보고한다.
