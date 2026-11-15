# 외부 에이전트에서 WorkAnything 사용하기

## 앱 사용자용 대표 스킬

작동하는 계산·비교·필터·시뮬레이션 요청은 대표 패키지에 포함된 내부 스킬 [wa-gpt-intelligence-ui](workanything/references/wa-gpt-intelligence-ui/SKILL.md)로 연결한다. 외부 에이전트가 단일 HTML을 생성하고 기존 `html` 오브젝트·CLI 계약으로 저장한다. UI 시안의 design-ui 경로와 구분하며, 별도 AI 구독이나 앱 내 채팅을 요구하지 않는다.

```sh
npx skills add https://github.com/ev3rlit/workanything --skill workanything -g
```

[workanything](workanything/SKILL.md)은 연결과 주요 작업 안내를 폴더 안에 함께 제공하는 설치용 스킬이다. 저장소 checkout 없이 사용할 수 있고 별도 팩 등록은 필요하지 않다. 현재 비공개 GitHub 접근, 프로젝트/에이전트별 설치와 검사 범위는 [스킬 설치 안내](../docs/development/install-skills.md)를 따른다. 아래 여섯 기능별 스킬과 상세 문서는 기존 저장소 연동 절차로 보존한다.

## 요구 구체화·디자인 제안

[design-ui](design-ui/SKILL.md)는 요청이 시안인지 실제 실행물인지 문맥으로 구분하고, 모호한 경우 질문하며 필요한 UI 스타일·디자인 방향을 제안하는 스킬 초안이다. 사용자의 외부 AI 도구에서 수행하며 앱 내 채팅은 요구하지 않는다. 명확한 요청에 필수 설문·스타일 승인 절차를 추가하지 않는다.

2026-10-27의 [UI 시안 최종 합의](../docs/features/ui-design-surface/README.md)는 자유 생성·Tailwind CSS 반응형 정본·요소 선택 후 외부 채팅/CLI 피드백을 기준으로 한다. 기존 `ui-screen`·카탈로그 재사용에 묶이지 않는다. 신규 `wa design create/selection/apply`와 `ui-design` 정본을 구현했으며 실제 웹 선택→CLI 수정→undo 인수를 수행했다. 전체 피처 인수는 계속 진행 중이고 [구현 기록](../docs/features/ui-design-surface/implementation.md)에서 범위를 구분한다. 기존 `wa context --ids`는 상위 오브젝트 조회다.

이 폴더는 사용자가 이미 쓰는 에이전트·모델이 실제 `wa` CLI를 호출하는 절차다. WorkAnything 모델 구독이나 AI 크레딧을 구입하지 않는다. 사용하는 외부 도구의 기존 구독·API 한도·요금과 자체 호스팅 비용은 별개다.

앱 사용자는 배포된 앱의 내장 CLI 명령을 복사하거나 독립 CLI 설치본을 사용한다. 개발 checkout에서 빌드할 때는 `task build`와 `target/debug`를 사용할 수 있지만 사용자 스킬 설치의 필수 절차는 아니다. 데스크톱 개인 owner 옵션과 팀 서버의 `WA_SERVER` 연결을 구분한다.

## 로그인 없는 개인 문서

브라우저의 개인 캔버스도 **CLI 연결**에서 일회용 연결 파일을 발급해 `wa design connect --input <파일>`로 연결할 수 있다. 이후 `wa design status/selection/create/apply`와 `wa --browser context/apply`를 사용한다. 변경 권한은 UI 시안에 한정되고 정본·undo·저장은 IndexedDB에 유지한다. 현재 서버는 메모리에서만 전달하며 새 팀 계정이나 AI 구독을 만들지 않는다. 키를 프롬프트에 복사하지 않으며, 연결/만료·범위와 실제 명령은 [design-ui](design-ui/SKILL.md)의 절차를 따른다.

Electron의 개인 문서는 실행 중인 앱의 private owner를 사용한다. 협업 계정이나 `wa login`을 만들지 않는다. 앱의 개인 데이터 폴더와 `personal-owner.key` 파일을 사용자가 지정한 뒤, 다음 두 전역 옵션을 기존 조회·명령에 붙인다. 비밀 값은 명령 인자에 넣지 않는다. `WA_SERVER`·`WA_TOKEN`을 동시에 지정하지 않는다.

```sh
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> project list
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> canvas list --project <개인-project-id>
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> context --canvas <개인-canvas-id> --ids <선택-id>
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> apply --canvas <개인-canvas-id> --input <명령.json>
```

같은 wa-core 명령·revision·idempotency 계약을 사용하고 열린 앱에서는 자신의 CLI 명령도 undo할 수 있다. CLI가 개인 SQLite를 직접 쓰거나 죽은 owner를 자동 실행하지 않는다. `canvas history`의 팀 이력 API는 개인 기록에 적용하지 않으며 개인 `context`와 `personal --action readDocument`의 현재 revision으로 반영을 확인한다. 팀 공유는 앱에서 대상과 첨부를 확인한 명시적인 사본 생성이다.

개인 모델은 앱의 에이전트 패널에서 프로필 JSON을 선택해 연결할 수 있다. stdio 프로필은 실행 대상 확인을 거치고 실제 모델 호출은 작업의 실행 버튼에서만 시작한다. CLI로 등록하려면 같은 전역 옵션과 `--config <앱-데이터/agents.json>`을 사용해 기존 `agent adapter-register`·`agent worker`를 호출한다. 장치 profile·model endpoint·keyEnv와 파일 경로는 개인 설정에만 남는다. 일반 브라우저에는 앱의 private owner capability를 노출하지 않는다.

## Progressive UI 생성과 검토

시안의 레이아웃·스타일은 앱 테마와 별개다. `wa.shadcn.mockup@1.1.0`의 `design`, `viewport`, 내장 `images`, 요소 `props.style`·`props.responsive` 계약과 예시는 [표현 안내](../docs/features/progressive-ui/presentation.md)를 따른다. CLI도 같은 허용 속성·이미지·크기 검증을 거치며 임의 CSS나 외부 URL을 실행하지 않는다. 1.0.0 원문은 유지하고 새 기능을 적용할 때 카탈로그를 명시한다.

[UI 화면](../docs/features/progressive-ui/implementation.md)은 `ui-screen` 오브젝트와 검증된 Spec을 사용한다. 수동 편집·저장·시연에는 모델이 필요하지 않다. 외부 에이전트는 기존 `context`/`apply`로 동일한 문서·revision·권한 계약을 사용한다. 정식 저장의 자식 순서는 `childOrder` ID map이고 외부 UI Spec의 `children` 배열과 구분한다. 연결된 화면 ID를 복제할 때는 [portable import/export](../apps/web/src/importExport.ts)의 remap 계약을 따른다.

실제 스트리밍을 제공하는 개인 profile이 있다면 `request.json`에 `{ "prompt": "화면 요구와 허용 카탈로그..." }`를 쓰고 다음 명령을 사용한다. 개인 owner 전역 옵션은 위 연결 안내와 같으며 team token을 개인 문서에 섞지 않는다.

```sh
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> --config <앱-데이터/agents.json> agent ui-stream --adapter <profile-id> --run-id <새-run-id> --input <request.json>
```

stdout은 `runId/seq/receivedAt/text/capability/done/error` JSONL envelope다. `text`가 실제 도착한 SpecStream 조각이며 완성된 JSON을 타이머로 나눈 결과가 아니다. 승인된 stdio profile은 raw SpecStream stdout을 전달하고, HTTP profile은 SSE의 실제 `delta.content`를 전달한다. `responsePath`·출력 파일 등 완성본 연결은 `final-only`로 표시한다. 자동 재개·유료 모델 전환은 없다.

Electron UI는 같은 전송 경로로 받은 값을 개인 초안에 표시한다. 카탈로그/허용 동작 검사 뒤 사용자 검토·명시 적용을 거치며, 이 CLI 명령만으로 정식 문서가 변경되지는 않는다. 외부 CLI를 stdout 스트림으로 연결하려면 해당 도구가 실제로 패치 JSONL을 출력하는지 확인한다. 도구별 JSON 이벤트 envelope를 raw SpecStream으로 오인하거나 final-only 실행을 점진 생성 성공으로 보고하지 않는다. [실제 전송·모델 검증의 한계](../.analysis/progressive-ui/transport/README.md)를 함께 확인한다.

### UI 화면의 범위별 변경안

앱의 **검토한 요청 저장**은 `{format:"workanything.ui-generation-export.v1",prompt,bytes,payload}` 형식의 공개 전송 자료다. 기존 `agent ui-stream --input`은 이 파일의 `prompt`를 사용할 수 있지만 실제 모델 호출은 별도의 명시 실행이다. **초안·요청 원문 저장**과 개인 복구 자료는 제외한 참조 본문·로컬 화면 픽셀·수신 원문까지 보관할 수 있는 개인 백업이다. 이를 모델 입력이나 적용 명령으로 전달하지 않는다. 모델의 UiSpec 출력도 문서 변경 명령이 아니다.

외부 도구용 검토 요청은 이 기기의 별도 보존 목록에 저장된다. 다시 열 때도 원래 기준을 사용하며 결과를 가져오는 순간의 문서로 기준을 바꾸지 않는다. 재열기한 요청의 **전송문 저장**은 정확히 보존한 `prompt`와 `bytes`, `requestId`, `variantIndex`, `outputFormat` 및 시안별 `prompts`를 내보낸다. `payload`는 선택 필드다. 여러 시안은 사용자가 요청한 각 `prompts` 항목을 한 번씩 명시 실행하며 기본 1개 호출을 자동 반복하지 않는다.

외부 결과는 앱에서 해당 검토 요청·시안 순서를 선택해 가져온다. 일반 UI JSON도 받을 수 있지만 연결 확인이 필요하면 `{format:"workanything.ui-generation-result.v1",requestId,variantIndex,output}` 봉투를 사용한다. `output`은 UiSpec·허용 패치 목록 또는 그 JSON 문자열이다. 앱은 다른 요청 ID·순서를 거절한다. 요청 이후의 원본 변경은 적용 단계에서 충돌로 비교하며, 원본이 삭제됐으면 문서별 개인 초안 목록에서 결과를 받아 새 화면으로 복구할 수 있다.

`wa ui propose`는 사용자가 지정한 두 **전체 외부 UiScreen JSON**만 읽는다. 앱의 **Spec 저장** 파일처럼 `format/screenId/catalog/ui/interactions/theme`와 `children` 배열을 포함한 기준·후보를 준비한다. 모델이 UiSpec의 `root/elements`만 반환했다면 기준 메타데이터와 기존 연결을 보존한 후보를 명시적으로 구성한다. CLI가 모델 결과를 실행하거나 전체 checkout·다른 문서를 자동 수집하지 않는다.

```sh
wa ui propose --base base-screen.json --candidate candidate-screen.json --object <화면-object-id> --scope text --element <제목-element-id> --output ui-proposal.json
wa ui review --canvas <canvas-id> --input ui-proposal.json --output ui-review.json
wa ui apply --canvas <canvas-id> --input ui-proposal.json
```

`propose`는 오프라인이며 인증 설정·owner·모델에 접속하지 않는다. stdout의 `valid/violations`를 확인한다. `--output`은 기존 파일을 덮어쓰지 않는 0600 `uiApply` Operation 파일이며, 위반이 있는 제안도 원문 보존을 위해 저장할 수 있다. `review`는 현재 서버 권한·revision을 조회하되 대상 필드의 before/current/proposed와 충돌만 출력한다. `apply`는 최신 값을 다시 읽고 같은 공통 범위·guard·revision·ACL 검사 후 한 명령으로 제출한다. 상대의 무관한 필드는 보존하고, 바뀐 대상 값·요소 종류·subtree 구조는 충돌로 거부한다. 서버 거부·결과 불명확 시 자동 재시도하거나 다른 서버로 전환하지 않고 현재 상태를 재조회한다.

범위는 `text`, `layout`, `style`, `elements`, `screen`이다. `--element`를 반복하거나 여러 ID를 지정할 수 있다. `elements`는 기준 subtree ID가 필요하고, 생략한 `text/layout/style`은 화면 전체를 뜻한다. 새 화면은 기존 사본 생성 경로를 사용한다. 일반 모델 경로에서 연결·시작 화면·카탈로그 ID를 자동 변경하지 않는다. root 변경안 `workanything.ui-scoped-change.v1`도 `review/apply --input`에 사용할 수 있다. 선택한 규칙 채택은 Operation의 `designContext:{before,after}`에 유효한 v1 또는 부재를 뜻하는 `null`을 명시하며 현재 메타데이터와 CAS로 대조한다.

미적용 초안에서 여러 번 다듬은 결과를 채택할 때는 별도 `--scope accumulated`를 지원한다. 원래 정식 기준 A와 최종 E를 명시해 누적 diff를 만들고 현재 문서와 검토한다. 이 scope는 생성 지시가 아니며 `--element`를 함께 지정하지 않는다. 기존 수동 연결/start도 누적할 수 있지만 화면·카탈로그 ID는 유지해야 한다. 변경 경로와 연결 출발의 guard로 동료의 무관한 후속 변경을 보존하며, `screen`의 전체 기준 비교 계약은 별도로 유지한다. 앱의 원래 새 화면 초안을 이 명령으로 원본 수정으로 바꾸지 않는다.

개인 문서에는 앞 절의 owner·private capability 전역 옵션을 `review/apply`에 붙인다. `propose`에는 연결 옵션이 필요 없다. 이 명령 추가가 생성 문맥 전체의 이식·portable·모델 품질 인수 완료를 뜻하지 않는다.

## 팀 문서

디자인 기준은 `design-system` 또는 기존 Markdown 오브젝트 본문의 **YAML frontmatter 토큰+Markdown 스타일 프롬프트**를 정본으로 사용한다. JSON 토큰 블록은 지원하지 않는다. [형식과 사용법](../docs/features/design-prototyping/design-foundation.md)에 맞춰 기존 CLI 텍스트 변경으로 원문을 작성/수정할 수 있다. 앱의 **디자인 기준 만들기 / 테마 편집 / DESIGN.md / 목업에 적용**은 같은 출처를 사용한다. 프로그래밍 적용은 기존 `uiApply`에 `sourceGuard:{id,sha256}`와 `foundation:{before,after}`를 붙여 원문·마커 CAS를 함께 확인한다. 임의 문장을 토큰으로 추측하거나 오브젝트 선택만으로 목업 전체를 수정하지 않는다. 외부 에이전트의 자동 생성·GUI 실행까지 검증했다는 뜻은 아니다.

데스크톱 관리 로컬 서버는 장치 설정의 데이터 폴더로 `wa --local-owner <폴더> …`를 사용할 수도 있다. `WA_SERVER`와 함께 지정하지 않는다. CLI는 실제 잠금과 준비된 instance를 확인한 뒤 같은 개인 인증·문서 권한으로 전달하며 DB를 직접 쓰지 않는다. owner가 죽었으면 실패하고 자동 시작·다른 endpoint 전환을 하지 않는다. 이 장치 경로·PID·endpoint 기록은 공유 skill에 넣지 않는다.

일반 계정은 `WA_PASSWORD` 또는 `--password-stdin`과 `wa login --email <이메일> --save`를 사용한다. 조직 로그인 계정은 앱의 계정 화면에서 개인 CLI token을 한 번 발급받고 `wa login-token --token-stdin`의 표준 입력으로 전달한다. 이 명령은 해당 서버의 사용자 확인 후 0600 장치 설정에 저장하고 token을 출력하지 않는다. 이미 비밀 관리 도구 등에서 `WA_TOKEN`을 제공한다면 그대로 사용할 수 있다. 이 token은 공동 편집 서버의 접근 권한이며 모델 결제용 API 키가 아니다.

`wa identity token list`는 이름·fingerprint·만료 시각만 표시한다. `wa identity token revoke <id>`나 앱 계정 화면에서 회수할 수 있다. `wa logout`은 현재 세션을 회수하고 장치 설정에서 제거한다. 연결 실패 시 로컬 제거와 원격 회수의 확인 여부를 구분해 반환한다.

제공하는 절차는 다음과 같다.

- [edit-ide-files](edit-ide-files/SKILL.md): 관리형 IDE의 canonical file ID·원문·읽기 전용 의존성을 조회하고 명시한 파일만 제안·검토·적용한다. 실제 checkout/실행 권한과 분리한다.

- [plan-feature](plan-feature/SKILL.md): 프로젝트·캔버스를 찾고 요구·인수 조건을 조회해 요청된 기획 문서를 작성한다.
- [review-frame](review-frame/SKILL.md): 선택한 오브젝트·검토 기준·미해결 의견을 읽고 검토 결과를 연결한다.
- [propose-changes](propose-changes/SKILL.md): 선택 문맥으로 변경안을 생성하고 오브젝트별 diff를 검토한 뒤 승인한 그룹만 적용한다.
- [link-workspace](link-workspace/SKILL.md): 논리 workspace와 이 장치의 checkout을 연결하고 Git 상태를 확인한다.

사용자 skill을 WorkAnything 장치 목록에 등록하려면 실제 경로로 다음 명령을 사용한다.

```sh
wa skill register --name plan-feature --path ./skills/plan-feature/SKILL.md
wa skill list
wa skill show plan-feature
```

이 등록은 장치의 개인 설정에 경로를 보관한다. 외부 에이전트의 자체 skill 설치 폴더에 자동 복사하거나 실행 권한을 추가하지 않는다. 해당 도구의 설치 기능으로 폴더를 설치하거나 `wa skill show`가 반환한 본문을 읽도록 지시한다. 예제의 `result` envelope·revision·idempotency·권한 오류 처리는 [실제 CLI 계약](../docs/design/cli-and-agent.md)을 따른다.

작업 전 `wa capabilities --canvas <id> --environment headless`로 현재 ACL과 조건을 확인할 수 있다. 파일 출력이 필요하면 `--verify-output <새 개인 폴더>`로 실제 문서 JSON·원본 CRDT 일치·해시를 확인한다. CLI에는 DOM renderer가 없으며 `--environment gui`만으로 PNG/PDF 출력을 했다고 보고하지 않는다. GUI 또는 명시적으로 연결한 BrowserHost의 실제 결과 파일을 별도로 확인한다.

공유하는 SKILL.md에는 절차와 필요한 문맥만 넣는다. credential 원문, provider secret, 장치 절대 경로는 넣지 않고 기존 개인 설정이나 `WA_TOKEN`을 사용한다. WorkAnything 연결 실패를 이유로 다른 유료 모델에 자동 전환하지 않는다. 모델 연결은 선택이며 수동 편집·협업을 계속 사용할 수 있다.

코드 블록의 직접 실행은 문서 읽기·기획·diff 제출 권한에 포함되지 않는다. 사용자가 별도로 실행을 요청한 경우에만 `wa runtime code capabilities`와 `preview`로 운영자 권한·설치 언어·고정 소스/revision을 확인하고, 검토한 digest로 `start --confirm`을 호출한다. `show --output` 결과는 개인 파일이며 문서 공유는 별도의 `publish --confirm`이다. 서버 연결 실패·제한 시간·취소 뒤 자동 재호출하지 않는다. [실제 CLI 실행·취소·공유 계약](../docs/design/cli-and-agent.md#코드-블록-직접-실행--현재-구현)을 따른다.

앱의 개인 작업 패널을 연결하려면 `wa agent adapter-register --input <개인-profile.json>`과 장치의 `wa agent worker --adapter <id>`를 사용한다. 모델 키는 지정한 개인 환경변수에서만 읽으며, 공개 skill이나 서버에 endpoint·키·실행 경로를 넣지 않는다. `wa agent skill-publish`는 원문을 서버 개인 목록에 별도로 저장하고, 프로젝트 공개에는 관리자 권한이 필요하다. 자세한 실제 계약과 확장·비용·중지 경계는 [CLI 설계의 개인 모델 worker 절](../docs/design/cli-and-agent.md#개인-모델-worker와-승인형-변경안--실제-구현)을 따른다.
