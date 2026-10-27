---
name: design-ui
description: Clarify ambiguous WorkAnything design requests, propose a visual direction, and route UI mockups or selected-element feedback to supported CLI workflows while distinguishing executable HTML and IDE work.
---

# WorkAnything UI 요구 구체화·디자인 제안

사용자가 이미 쓰는 외부 AI 도구에서 수행하는 절차다. 앱 내 채팅·새 모델·WorkAnything AI 구독을 요구하지 않는다. [연결·현재 CLI 안내](../README.md)와 [UI 시안 피처 계약](../../docs/features/ui-design-surface/README.md)을 따른다.

## 의도를 먼저 구분

- **UI 시안**: 페이지 전체·화면/상태·반응형 보기·요소 피드백이 목적이다. 별도 UI 시안 오브젝트 경로를 사용한다.
- **실제 작동하는 게임/웹 결과물**: 단일 HTML은 HTML 오브젝트, 여러 파일·서버가 필요하면 기존 IDE 경로를 사용한다. 실행 권한은 해당 경로에서 확인한다.
- 문장 전체와 대화 맥락으로도 목적이 모호하면 생성 전에 시안/실행 의도를 질문한다. “게임”이라는 단어가 있어도 게임의 UI 시안을 요청한 것일 수 있다.
- 명확한 요청에는 같은 확인을 반복하지 않는다. 시안 생성 기능이 없다는 이유로 HTML 실행 오브젝트나 스크린샷 하나를 시안의 대체 완료물로 만들지 않는다.

## 모호함을 질문하고 디자인 방향 제안

기존 요청·선택 문맥·참조·디자인 규칙에서 목적, 사용자, 핵심 흐름, 필요한 화면/상태와 시각적 방향을 파악한다. 도구로 확인할 환경·파일·CLI 지원 여부를 사용자에게 묻지 않는다.

결과를 크게 바꾸는 미결정 사항은 질문과 추천안으로 좁힌다. 스타일이 열려 있으면 과제에 맞는 색·타이포·레이아웃·이미지·분위기와 선택 이유를 제안한다. 중요한 취향이 모호하면 서로 구별되는 방향을 비교할 수 있게 한다. 고정 질문 수·모든 항목 필수 설문·자동 스타일 승인 단계를 만들지 않는다. 사용자가 자유로운 제안을 맡겼거나 방향을 이미 정했다면 그 범위에서 진행한다.

디자인 시스템이 지정됐다면 해당 원문을 읽는다. WorkAnything 앱 테마를 사용자 시안에 강요하지 않는다. 규칙 정본은 기존 design-system 본문의 YAML frontmatter+Markdown이며 새 JSON 토큰 정본을 만들지 않는다.

핵심 사용자 흐름에 필요한 화면과 주요 메뉴/모달·빈/오류 상태를 도출한다. 생성한 범위와 생략한 범위를 알리며, 가능한 모든 상태를 무조건 나열·생성하지 않는다.

## 자유로운 반응형 시안

Tailwind CSS를 기본 베이스로 사용한다. 기존 `ui-screen` 형식·17종 컴포넌트·shadcn 외형에 새 디자인을 제한하지 않는다. 요청마다 새 디자인을 만들며, 후속 피드백은 현재 시안을 수정하고 다른 안을 요청했을 때만 별도로 만든다.

모바일·태블릿·데스크톱은 같은 반응형 정본의 보기다. 모바일 보기를 보며 요청했다고 그 기기만 수정하지 않는다. 특정 기기 한정 지시가 있으면 해당 조건을 수정한다. 기기마다 무관한 사본을 만들거나 폭별 화면 캡처만으로 반응형 구현을 완료하지 않는다.

## 선택 문맥과 CLI 수정

설치된 `wa --help`·해당 하위 명령 help와 실제 capability를 확인한다. 저장소에서는 `task cli -- --help`를 우선한다. 개인 owner·인증 경로는 연결 안내를 따르고 비밀 값은 공유 문서나 프롬프트에 넣지 않는다.

선택 조회 기능이 지원되면 사용자가 클릭한 시안·내부 요소·관련 원문을 읽고 피드백 대상으로 사용한다. 필수 대상 칩·매 메시지 선택 고정·수동 버전 확인 절차를 새로 요구하지 않는다. 여러 창/문서/요소가 모호하거나 대상이 없어졌다면 필요한 것만 질문한다.

**구현한 신규 경로:** 현재 checkout의 `wa design create/selection/apply`는 새 `ui-design` 정본과 실제 내부 선택을 다룬다. 설치본의 help와 `/api/capabilities`의 `uiDesign` 지원을 확인한다. 기존 `wa context --ids`는 여전히 상위 오브젝트 조회이며 기존 `wa ui propose/review/apply`는 UiScreen 전용이다. 이를 내부 선택 조회로 대신하지 않는다.

```sh
wa design create --canvas <canvas-id> --input <새-시안-오브젝트.json>
wa design selection --output <새-선택-파일.json>
wa design apply --input <피드백.json>
```

`selection`은 현재 계정/개인 owner의 열린 선택 하나를 자동으로 읽는다. 여러 창이면 `AMBIGUOUS_SELECTION`과 창·문서 목록을 반환하므로 필요한 경우에만 `--canvas` 또는 `--window`를 쓴다. 요소 ID·공통 원문·선택한 변형·관련 요소·revision을 반환한다. `--output`은 0600 새 파일에 결과를 저장한다. 이후 다른 클릭으로 대상이 바뀌어도 이 결과를 사용한 변경의 대상은 바뀌지 않는다.

피드백 파일은 `{ "selection": <저장한 조회 결과>, "changes": { "text": "새 문구" } }`다. `text`, `className`, `style`, `attrs`, `name`, `tag`, `children`, `when`, `bind`, `on` 중 요청한 필드만 넣는다. 전체 원문에서 관련 없는 필드를 복사해 넣지 않는다. 기본은 공통 반응형 정본에 적용하며, 특정 상태만 바꾸라는 명시적 요청에는 `--variant`를 사용한다. 모바일 한정 요청은 같은 요소의 Tailwind breakpoint 조건을 편집한다. 적용 직전 관련 필드가 달라졌으면 `UI_DESIGN_CONFLICT`로 중단하므로 차이를 설명하고 질문한다. 같은 원문의 다른 필드 변경은 보존한다. 추가 승인 없이 공통 명령으로 적용되며 앱의 실행 취소/다시 실행을 사용한다.

시안 데이터는 [구현 계약](../../docs/features/ui-design-surface/implementation.md)을 따른다. `data.uiDesign`의 `format`은 `workanything.ui-design.v1`, `root`는 시작 요소 ID, `elements`는 HTML/SVG 기본 요소 map이다. 스타일은 완전한 Tailwind class 문자열과 선택 CSS를 쓴다. 상태 변형은 `baseId`, `overrides`, `initialState`로 공통 화면을 공유한다. 이미지/글꼴은 `assets` map에 선언하며 CSS에서는 `url(asset:이름)`, 이미지에서는 `src: "asset:이름"`으로 연결한다. 문구와 모의 값은 자산 주소처럼 보여도 원문으로 보존한다. 실행 스크립트는 넣지 않는다.

팀 문서는 동일 계정의 CLI token을 사용한다. Electron 개인 문서는 기존 `--local-owner`·`--personal-secret-file`로 연결하며 개인 실행 승인이 필요하지 않다.

브라우저의 IndexedDB 개인 작업에서는 사용자가 캔버스의 **CLI 연결 → CLI 연결 파일 다운로드**를 한 번 실행한다. 에이전트는 사용자가 지정한 다운로드 파일을 `wa design connect --input <파일>`로 연결한다. 파일은 2분 동안 한 번만 교환할 수 있고, CLI는 새 연결 자격을 0600 개인 설정에 보관한다. 파일 안의 일회용 키나 설정의 token을 채팅·공유 문서에 복사하지 않는다. 별도 계정·AI 서비스 등록은 필요 없다.

```sh
wa design connect --input <workanything-cli-link.json 경로>
wa design status
wa design selection --output <새-선택-파일.json>
wa design apply --input <피드백.json>
wa --browser context --canvas <현재-canvas-id> --ids <object-id>
wa --browser apply --canvas <현재-canvas-id> --input <공통-명령.json>
wa design disconnect
```

연결 뒤 명시적 `--server`·`--token`·`--local-owner`가 없는 `design` 명령은 사용자가 마지막으로 **명시적으로 연결한 브라우저 창**을 사용한다. 기존 팀 인증은 보존하며 명시한 기존 인증이 우선한다. `design status`는 현재 개인 캔버스 ID를 알려 주므로 빈 문서에서도 새 시안을 생성할 수 있다. 공통 조회·구조 변경에는 `--browser`를 사용한다. 이 연결의 변경 권한은 `ui-design` 생성·변경·삭제에 한정하며 HTML·IDE·실행/기기 권한으로 확대하지 않는다. 큰 구조 변경도 요청 범위를 먼저 확인하고 실제 context/revision과 공통 명령을 사용한다.

문서 정본과 undo는 브라우저에 있다. 현재 UI 서버는 연결 중 원문과 요청을 메모리 TEMP 테이블에서 전달하며 팀 문서·backup에 복사하지 않는다. 브라우저가 대상 canvas와 기준 CRDT를 확인하고 기기 저장을 마쳐야 CLI가 성공을 반환한다. 브라우저가 응답하지 않으면 완료로 주장하지 않는다. 연결 해제와 90초 비활성 만료는 문서를 삭제하지 않는다. 다른 빈 캔버스나 뒤늦은 로컬 수정으로 기준이 달라지면 질문하고 재조회하며 자동 적용·재시도하지 않는다.

지원되는 변경 경로에서 요청 범위가 명확하면 그 권한 안에서 수정하고 undo를 제공한다. 사용자 피드백을 받은 뒤에도 매번 별도 승인을 요구하는 절차를 추가하지 않는다. 실제 API가 요구하는 검토·guard·revision·권한은 준수한다. 다른 작성자의 변경과 충돌하거나 요청 밖 변경이 필요하면 질문하며 자동 rebase나 임의 범위 확장을 하지 않는다. 기존 형식의 변경은 [변경 절차](../propose-changes/SKILL.md)를 참고하되 자유 시안을 그 형식으로 강제 변환하지 않는다.

## 결과 확인

새 시안은 캔버스 전체 길이·화면/상태·기기별 보기로 확인하고, 선택 피드백은 실제 대상과 주변/반응형 결과를 다시 확인한다. 시안 테스트에서는 모의 입력·화면 전환·상태 변화를, 실제 HTML/IDE에서는 해당 실행 경로를 구분해 확인한다. 생성 파일·스킬 절차·문서 검사·CLI 저장 성공·실제 화면/입력 검증을 각각 보고한다. 외부 게시·팀 공유·모델 호출 범위를 사용자 요청 없이 확대하지 않는다.
