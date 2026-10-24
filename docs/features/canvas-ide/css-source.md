# CSS 요소 선택과 실제 원문 변경

확인일: 2026-10-25. 첫 지원은 직접 브라우저 프로필의 **외부 link CSS·기존 flat/@media 선언**이다. 사용자 시안의 CSS·자산·스타일을 수정하며 앱 테마를 주입하지 않는다. 임의 JS/JSX의 완전한 시각 왕복은 지원하지 않는다.

## 실제 연결

[원문 어댑터](../../../apps/web/src/canvasIdeCssSource.ts)는 기존 PostCSS를 사용해 실행 snapshot의 CSS file ID·SHA·선택자·media·선언을 읽는다. 새 CSS 파서나 게임 전용 편집 모델을 만들지 않았다. 선택 모드에서는 sandbox에 선택자·경로·속성 이름만 보내고 앱 원문·연결 키는 보내지 않는다.

화면을 클릭하면 직접 로드된 stylesheet의 href와 현재 selector/media 매칭을 확인한다. Pointer 이벤트를 소비해 프로젝트 버튼의 원래 클릭 동작을 실행하지 않는다. 응답은 기존 frame source·opaque origin·nonce·run/snapshot ID와 새 선택 request ID를 통과해야 한다. 알려진 snapshot 규칙만 UI에 표시하며 응답 자체가 코드를 바꾸지는 않는다.

[속성 패널](../../../apps/web/src/CanvasIdeCssInspector.tsx)에서 기존 선언 하나를 고르고 변경을 검토한 뒤 **검토한 CSS 코드 변경**으로 canonical Y.Text에 최소 splice를 적용한다. 원문 전체의 exact CAS·현재 project/file·UTF-8·삭제/권한 상태를 확인한다. 다른 선언/규칙을 주입하는 값은 거부한다. BOM·CRLF·주석·다른 선언은 보존한다. Watch는 사용자가 승인한 세션만 새 snapshot을 실행한다.

입력은 기존 authScope/canvas/view/file별 private 복구 초안 저장을 재사용한다. 원문이 달라지면 이전 좌표에 쓰지 않고 입력을 남긴다. 같은 선언이 다른 규칙에 덮이면 computed 값과 소스 값이 다를 수 있어 두 값을 표시한다.

## 새 실행 근거

`task test:web:e2e -- canvas-ide-runtime.e2e.ts --grep '사용자 CSS'`: **실제 Chromium 1개 통과**. 원본 `.analysis/product-tests/runs/2026-10-24T15-45-07-544Z-80337-16b50274/`의 `ide-css-source-cas.png`, 후속 전체 Runtime 5개 통과 원본 `.analysis/product-tests/runs/2026-10-24T16-01-15-299Z-92265-b892afcd/`를 보존한다.

실제 HTML의 h1을 선택해 원래 business click이 실행되지 않음을 확인했다. CSS의 `#f2cc72`→`#22bb88` 변경을 검토·적용하고 같은 CSS 원문과 실제 화면의 RGB(34,187,136) 반영을 확인했다. 이후 `#cc3377` 입력 도중 원문이 바뀌면 적용 버튼이 비활성이고 입력·peer 변경이 모두 유지됐다. 별도 단위 3개는 BOM/CRLF/주석·media·stale·선언 주입/잘못된 소스·지원하지 않는 중첩을 검사했다.

## 지원하지 않는 경계

- 기기 JPEG 화면의 CSS 매핑, inline style·임의 JS/JSX/TSX·shadow/adopted stylesheet·CSS import의 자동 역변환.
- @supports/@container·중첩 선택자·복잡한 generated source의 속성 변경. 해당 원문은 보존하고 코드 편집으로 안내한다.
- Cascade 전체의 원인을 증명하거나 선택한 선언이 항상 최종 computed 값을 지배한다고 보장하는 기능.

이 범위는 파일 기반 시안의 실제 속성 왕복이며, [언어 도구](language-tools.md)·[디버거](debugger.md)·[전체 검증](validation.md)과 각각 완료 조건을 구분한다.
