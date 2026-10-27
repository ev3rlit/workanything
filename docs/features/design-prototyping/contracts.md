# 디자인 프로토타이핑 데이터·변경 계약

작성일: 2026-10-25. 대상: [작업 목록](TODO.md)의 DP-03·DP-04. 상태: **착수 계약 제안 확정, 제품 필드·명령·저장 migration은 아직 미구현**. 이 문서의 새 타입과 namespace는 현재 API의 지원 선언이 아니다. [기획서](README.md)의 R03~R08과 V03/V05/V06/V10/V11에 맞춰 구현할 경계를 고정한다.

## 1. 선택과 현재 구현의 차이

디자인 규칙의 편집 정본은 기존 `markdown` 오브젝트의 `text`로 둔다. DESIGN.md 파일을 가져오면 기존 Markdown 오브젝트로 보존하며 새 오브젝트 kind·별도 규칙 편집 엔진을 만들지 않는다. 화면에서 선택한 규칙의 출처·내용 버전은 아래 `designContext`에 기록한다. 실제 렌더링 값의 정본은 계속 `progressiveUi.design`·요소 `props.style`·`props.responsive`다.

요청과 미적용 결과는 개인 저장이다. 정식 채택 때만 공통 문서 명령으로 화면·연결·규칙 참조를 변경한다. 모델 원문이나 규칙 문서는 실행 코드·권한 지시로 처리하지 않는다. 앱 루트 `DESIGN.md`를 사용자 시안에 자동 적용하지 않는다.

| 영역 | 지금 소스에서 확인한 상태 | 이번 계약의 새 작업 |
| --- | --- | --- |
| 화면 | `UiScreen`, `screenData`, `readScreen`과 Rust 검증. 외부 Spec은 `children`, 정식 저장은 `childOrder` ID map | renderer Spec 밖의 버전 메타데이터 `data.designContext`와 TS/Rust 검증 |
| 요청 | `UI_STREAM_PROMPT`와 사용자 문장 결합 | 명시 대상·자료·수정 범위·고정 기준 snapshot |
| 초안 | 화면당 무버전 `UiDraft` 한 개, 개인 transfer 저장 | 버전이 있는 요청·대안 모음과 기존 초안 읽기 migration |
| 적용 | 전체 `baseScreen` 일치 검사 후 전체 화면 적용 | 허용 path 검사, 변경 leaf별 충돌, 최신 정본에 병합 후 CAS |
| 복제·bundle | 화면 ID와 연결 목적 화면 remap, 화면 연결 dependency closure | 규칙 문서·채택 당시 규칙 snapshot, 새 화면의 내부 ID remap |
| CLI·skills·플러그인 | 오브젝트 수준 context/apply와 공통 권한·revision | 같은 요청·부분 변경안 형식과 요소별 수정 범위 검사 |

## 2. 정식 문서의 규칙 참조

아래 메타데이터는 `ui-screen`의 `object.data` 아래에서 `progressiveUi`와 나란히 둔다. renderer의 허용 카탈로그 필드를 임의 확장하지 않는다. 기존 화면에 이 필드가 없으면 규칙을 아직 참조하지 않는 정상 문서다.

```ts
type UiDesignContextV1 = {
  format: "workanything.ui-design-context.v1";
  rules: Record<string, {
    sourceRevision: string | null;
    sha256: string;
    text: string;
  }>;
};
// object.data.designContext: UiDesignContextV1 | undefined
// rules의 map key는 같은 캔버스에 있는 Markdown 오브젝트 ID다.
```

- `text`는 사용자가 선택·채택한 규칙 버전의 읽기 전용 snapshot이다. `sha256`은 해당 UTF-8 원문 bytes의 SHA-256이며, 정규화·공백 정리 후 값으로 바꾸지 않는다. 현재 Markdown 원문을 편집하는 두 번째 입력란으로 제공하지 않는다.
- `sourceRevision`은 그 원문을 읽은 서버 revision이다. 브라우저 개인 저장처럼 서버 revision이 없으면 `null`이며, 없는 revision을 만든 문자열로 대신하지 않는다. 내용 일치는 `sha256`으로 확인한다.
- 실제 편집은 원본 Markdown에서 한다. 원문 변경·삭제와 snapshot 불일치는 표시하고, 선택 화면의 토큰·요소를 자동 덮어쓰지 않는다. 새 버전 채택은 새 요청 또는 사용자의 검토·명시 적용을 거친다.
- 같은 규칙을 여러 화면에서 사용해도 화면별 채택 버전은 독립적이다. 규칙 map key 중복은 허용하지 않는다. 최대 8개 규칙, 규칙당 65,536 UTF-8 bytes, 전체 규칙 원문 합계 262,144 bytes 이내로 제한한다.
- 새로운 namespace는 공통 core와 웹에서 동일하게 검증한다. `format`을 알 수 없거나 원문/hash가 맞지 않으면 자동 실행·수정하지 않고 보존·export·명시 복구를 제공한다. 잘못된 새 데이터를 조용히 삭제하거나 이전 버전으로 덮어쓰지 않는다.
- 원본 Markdown이 삭제되어도 채택 당시 snapshot과 화면은 보존한다. 삭제된 참조를 자동 복원하지 않고 새 규칙 선택 또는 참조 제거를 제공한다.

이 snapshot은 채택의 근거이며 렌더링 정본이 아니다. 화면의 `design` 또는 요소 override가 규칙과 다르면 차이를 보여 주고 사용자의 수정 의도를 유지한다.

## 3. 개인 생성 요청 snapshot

요청은 생성 버튼을 누르기 전에 구성·검토하고, 실행이 시작되면 바꾸지 않는다. 사용자가 대상이나 자료를 변경하려면 현재 실행을 중단한 뒤 새 `requestId`로 요청한다.

```ts
type UiGenerationRequestV1 = {
  format: "workanything.ui-generation-request.v1";
  requestId: string;
  createdAt: string;
  target: {
    canvasId: string;
    objectId: string;
    screenId: string;
    elementIds: string[];
    scope: "new-screen" | "screen" | "text" | "layout" | "style" | "elements";
  };
  base: {
    revision: string | null;
    screen: UiScreen;
    screenSha256: string;
    designContext?: UiDesignContextV1;
  };
  proposedDesignContext?: UiDesignContextV1;
  brief: {
    prompt: string;
    audience?: string;
    task?: string;
    platform?: string;
    mood?: string;
    screensAndStates?: string;
    assumptions: string[];
  };
  references: Record<string, {
    kind: "markdown" | "image";
    name: string;
    objectId?: string;
    sha256: string;
    text?: string;
    imageId?: string;
    included: boolean;
  }>;
  connection: {
    source: "model" | "file" | "fixture";
    profileId?: string;
    label?: string;
    model?: string;
    capability: "patch-stream" | "final-only";
  };
  resultCount: number;
};
```

`UiScreen`은 기존 외부 Spec 타입을 가리킨다. `screenSha256`은 object key를 재귀적으로 사전순 정렬한 JSON의 UTF-8 bytes에서 계산하며 배열 순서는 유지한다. 화면·요소·규칙 비교는 hash만으로 처리하지 않고 적용 시 필요한 base/current 값도 대조한다.

`base.designContext`는 요청 직전 정식 화면에 이미 채택되어 있던 `object.data.designContext`의 snapshot이다. 새로 고른 규칙이나 원문의 최신 버전을 기준값으로 꾸미지 않는다. 새로 선택한 규칙의 원문·hash·revision은 별도 `proposedDesignContext`에 두며, 기존 채택 버전과 비교한 뒤 명시 적용하는 변경안이다. 이 필드가 없으면 규칙 변경안을 만들지 않은 것이고, 빈 `rules`가 있으면 규칙 참조를 비우려는 명시 변경안이다. 현재 규칙 원문이 삭제되어도 정식 기준의 채택 snapshot을 지우거나 새 버전으로 바꾸지 않는다.

실제 모델 전송에는 사용자가 이번 요청에 명시한 `proposedDesignContext`와 포함한 참조만 넣는다. 정식 기준에 과거 규칙이 있다는 이유로 그 원문을 자동 전송하지 않는다. 로컬 기준 snapshot과 실제 전송 payload를 구분하고, 적용 단계는 정식 `base`와 제안 값을 별도로 대조한다. 요청 문맥 생성 보조 모듈의 존재는 공통 schema·저장·UI·범위 검사·채택의 구현 완료가 아니다.

외부 도구용 검토도 실행 전 별도 개인 저장에 요청 snapshot과 시안별 exact prompt를 보존한다. 결과 가져오기는 이 기록을 선택하고 당시 base를 사용하며, 현재 문서에서 새 base를 만들어 기존 응답에 붙이지 않는다. 결과 봉투 `workanything.ui-generation-result.v1`을 사용하면 requestId·variantIndex를 검사한다. 순수 UI JSON은 사용자가 선택한 검토 요청·시안에 연결한다. 기록은 자동 만료/삭제하지 않으며 최대 100개를 넘으면 명시적으로 내보내고 정리하도록 안내한다. 이 인덱스는 대안 아카이브와 독립적이라 검토 요청 삭제가 이미 보존한 결과·정식 문서의 삭제로 이어지지 않는다.

### 미적용 초안에서 이어서 생성

정식 문서 A에서 만든 개인 초안 D를 입력으로 선택하면 `base`는 A를 유지하고, 별도 `source:{kind:"draft",runId,screen,screenSha256,designContext?,designRuleAssets?,applyAsCopy?}`에 D를 고정한다. 이전 요청 전체를 중첩하지 않으며 반복해도 A와 직전 D만 보존한다. 모델에는 선택한 D의 화면/요소·명시한 자료만 보내고, 상속된 규칙 원문과 첨부 별칭은 자동 전송하지 않는다. 화면/카탈로그 식별과 A·D 해시를 검증한다.

생성 scope는 D→결과 E에만 적용한다. E가 D의 선택 밖 문구·연결·수동 수정을 바꾸면 표시하고 검토한 원본 적용을 막는다. 정식 적용은 A→E의 **누적 변경**을 현재 문서 C에 대조한다. 공통 `uiApply`의 `scope:"accumulated"`는 이 명시 검토용으로만 사용하며 생성 scope가 아니다. 변경 경로의 값·존재와 요소 종류, 새/변경 연결의 출발 ID·종류를 guard로 확인한다. C의 무관한 변경은 유지하고 같은 경로의 변경은 충돌로 남긴다. 기존 `screen` scope의 전체 baseline guard는 그대로 유지한다.

누적 범위는 기존 UI·design·viewport·theme·images 외에 선택한 D에서 이어받은 수동 interactions/start를 담을 수 있지만 format·screenId·catalog는 바꾸지 못한다. 새 모델 출력이 interactions/start를 수정하는 기능은 아니다. 상속된 규칙이 A와 같으면 새 채택 제안으로 보지 않아 동료의 별도 채택을 덮어쓰지 않는다. 상속 규칙이 다르거나 사용자가 새 규칙을 명시하면 별도 metadata CAS를 사용한다. 처음부터 새 화면을 요청한 초안은 `source.applyAsCopy:true`로 의도를 이어받아 후속 부분 수정이 원본 수정으로 바뀌지 않는다. 원래 요청이 없는 구버전 초안은 사본으로 보존한 뒤 정식 기준에서 시작한다.

현재 `UiStreamRun` 수신기의 출력 범위는 UiSpec의 `root/elements`다. 패치 연결은 `/root`·`/elements`만 받고, 완성본 연결은 `candidate.ui ?? candidate`의 UiSpec만 읽는다. 화면의 `theme/design/viewport/images/interactions`나 `designContext`를 모델이 출력해도 이 실행 경로로 반영하지 않는다. 요청 보조 모듈의 transport 정보와 실제 출력 지시는 이 한도를 따른다. 부분 수정의 ID·필드 안내는 강제 검사가 없는 참고 지시이며, DP-17~18의 범위 필터·충돌·공통 적용 구현을 대신하지 않는다. 기획에서 정한 더 넓은 변경 단위는 후속 구현·인수 대상으로 유지한다.

개인 저장 key의 authority scope는 기존 `authScope`를 재사용한다. 요청 본문에 서버 endpoint·로컬 경로·token·keyEnv·프로필 원본을 넣지 않는다. 대상은 같은 캔버스에서 실제 선택한 UI 화면/요소이고, 참조는 사용자가 추가한 자료만 포함한다. 관련 없는 캔버스·전체 checkout·주변 파일을 자동 수집하지 않는다.

기본 결과 수는 1이다. 복수 결과는 사용자가 개수를 바꾸고 실제 요청 횟수를 확인한 경우에만 실행한다. 연결 profile은 공개 ID·표시 이름·모델·실제 capability만 snapshot에 남긴다. 프로필 변경은 현재 요청에 반영하지 않는다. profile이 사라지면 자동 대체 연결을 선택하지 않는다.

`included: false` 자료는 검토 UI의 제외 목록에만 남기며 실제 모델 prompt에 넣지 않는다. 이미지 참조는 기존 화면의 `images` ID와 hash를 가리킨다. 현재 progressive 경로는 문자열 prompt 전송이므로 이미지 픽셀 전송은 지원 완료로 표시하지 않는다. 지원하지 않는 자료는 실행 전 제한을 설명하고, 포함된 척하는 빈 값이나 자동 원격 수집으로 대신하지 않는다.

## 4. 개인 대안과 복구

기존 transfer 저장·직렬 write·retired run 보호를 확장한다. 저장 scope는 계정/팀 서버·캔버스·원본 오브젝트이며, 서로 다른 scope 사이의 복구·늦은 응답을 섞지 않는다.

```ts
type UiRecoveredRequestV1 = {
  format: "workanything.ui-recovered-request.v1";
  requestId: string;
  recoveredAt: string;
  target: { canvasId: string; objectId: string; screenId: string };
  base: { revision: string | null; screen: UiScreen; screenSha256: string };
  // 원래 요청·참조·프로필을 알 수 없는 기존 초안만 표시한다.
};
type UiAlternativeV1 = {
  format: "workanything.ui-alternative.v1";
  alternativeId: string;
  request: UiGenerationRequestV1 | UiRecoveredRequestV1;
  name: string;
  runId: string;
  source: "fixture" | "model" | "file";
  capability: "patch-stream" | "final-only";
  status: "streaming" | "ready" | "canceled" | "error";
  screen: UiScreen;
  errors: string[];
  events: UiStreamEvent[];
  change?: UiScopedChangeV1;
  adopted?: {
    objectId: string;
    submittedRevision: string | null;
    adoptedAt: string;
  };
};
```

새 저장은 요청·대안별 record와 화면별 개인 index로 구성한다. 원본/대안의 비교 선택은 개인 index이며 공유 문서에 넣지 않는다. `adopted`는 적용 당시 기록이고 현재 정본·현재 저장 완료를 대신하지 않는다. 대안 이름 변경·수동 수정·비교는 원본에 적용하기 전까지 개인 상태다.

- 기존 무버전 `UiDraft`는 검증 후 `UiRecoveredRequestV1`을 가진 개인 대안으로 읽는다. 복구 record ID와 복구 시각은 새로 기록하되 원래 요청 ID·실행 시각으로 표시하지 않는다. 원래 `baseScreen`·revision·source·capability·events·errors를 보존한다. 존재하지 않았던 모델 요청·자료·프로필을 추정해 채우지 않고 UI에 기존 초안임을 표시한다. 기존 raw record는 새 저장 성공 전까지 삭제하지 않는다.
- 앱 종료 후 `streaming` 복구는 `canceled`로 전환한다. 자동 재시작·자동 적용하지 않는다. 마지막 정상 조립본과 원문 export를 유지한다.
- 초안은 사용자가 폐기하거나 해당 개인 저장소를 지울 때까지 보존한다. 브라우저 데이터 삭제·프로필 삭제로 잃을 수 있는 범위와 export 경로를 설명한다. 저장 용량 오류를 성공으로 표시하지 않고 현재 메모리 초안의 JSON 다운로드를 제공한다.
- 폐기는 실행 중단·retired run 처리·기존 write 완료 뒤 삭제 순서를 지킨다. 폐기된 run의 늦은 write가 record를 되살리지 않아야 한다. 폐기 전 복구 불가 여부를 알린다.
- 패널 닫기는 실행 중단·폐기와 별개다. 현재 `ProgressivePanel` unmount cleanup의 stop 동작은 그대로 완료 조건으로 인정하지 않는다. 실행 owner를 패널 수명보다 긴 문서/scope controller로 옮겨 닫기·재열기를 지원해야 한다.

## 5. 부분 변경안과 적용

```ts
type UiScopedChangeV1 = {
  format: "workanything.ui-scoped-change.v1";
  requestId: string;
  targetObjectId: string;
  targetScreenId: string;
  scope: "screen" | "text" | "layout" | "style" | "elements";
  elementIds: string[];
  changes: Array<{
    path: string;
    beforePresent: boolean;
    before?: unknown;
    afterPresent: boolean;
    after?: unknown;
  }>;
};
```

path는 외부 `UiScreen` 기준 JSON Pointer다. 누락과 `null`을 구분하며 `beforePresent/afterPresent`가 값의 존재를 결정한다. JSON을 직렬화하면 사라지는 JavaScript `undefined`를 저장 형식의 삭제 표식으로 쓰지 않는다. prototype 관련 path, 중복·상하위 중첩 path, 범위 밖 ID, 지원하지 않는 필드는 거부한다. 결과 전체는 기존 화면 검증도 통과해야 한다.

| 범위 | 허용 변경 | 보존할 정보 |
| --- | --- | --- |
| `text` | 대상 요소의 카탈로그가 허용하는 `text/label/title/description/placeholder/alt` 등 문구 필드 | 요소 type·ID·children·배치·스타일·연결·입력 name |
| `layout` | 대상의 허용 gap/padding/columns와 크기·정렬·간격·줄바꿈 style/responsive 필드 | 문구·요소 ID/type·색/타이포·연결. 구조 변경은 `elements`로 명시 |
| `style` | 대상의 허용 색·타이포·모서리·border·shadow style/responsive, 화면 전체가 대상일 때 화면 `design` | 문구·요소 ID/type·children·연결·입력 name |
| `elements` | 명시한 요소 subtree 안의 허용 type/props/children와 새 내부 요소 | subtree 밖 요소·연결·ID. 삭제되는 요소의 기존 연결은 표시·검토 없이 제거하지 않음 |
| `screen` | 한 화면의 UI·허용 표현. 화면/연결 ID 변경은 별도 검토 | 오브젝트 geometry·다른 화면·다른 namespace·선택 밖 첨부 |

정확한 속성 목록은 `progressiveUi.ts`의 컴포넌트 schema와 `ui-presentation-rules.json`에서 파생한다. layout/style를 이름 추측으로 나누거나 schema에 없는 임의 CSS를 허용하지 않는다. 새로운 scope 필터의 분류표·TS/Rust 회귀를 같은 변경에서 추가한다.

현재 `UiStreamRun`은 생성 시작 때 UI와 interactions를 비우므로 부분 변경에 그대로 적용하지 않는다. 수신기는 기존 검증된 조립 기능을 사용하되, 범위 검토는 원본과 완성 후보의 실제 diff로 한다. 부분 요청의 후보를 원본에 합칠 때 연결·선택 밖 요소를 baseline에서 유지하고 범위 밖 출력은 진단·거부한다. 출력이 유효한 JSON이라는 이유로 범위 밖 변경을 채택하지 않는다.

`new-screen` 요청은 기존 화면을 수정하지 않고 검토한 결과의 새 사본을 create한다. 기존 화면에서 시작해도 원본의 ID·문구·연결을 바꾸지 않는다. 아래 부분 적용 경로는 기존 화면을 수정하는 명시 요청에만 사용한다.

적용 순서는 다음과 같다.

1. 현재 실행을 종료하고 대안·요청 ID와 편집 권한·대상 존재를 확인한다. 원본·초안 저장 실패를 표시한다.
2. 로컬 변경을 flush하고 최신 snapshot을 읽는다. 대상 ID와 요청 scope를 다시 검증한다. 전체 화면 적용은 전체 base/current 일치, 부분 적용은 touched path의 존재·값 일치를 요구한다.
3. 허용 diff를 **최신 화면**에 합쳐 관련 없는 후속 변경을 보존한다. 충돌 path에는 base/current/proposed 값을 표시하고 적용을 멈춘다. 재검토 또는 새 사본으로 보존하며 자동 덮어쓰기·자동 재시도하지 않는다.
4. candidate와 최신 `object.data` 전체를 검증한다. 팀 또는 Electron owner 경로는 현재 revision의 CAS 공통 명령 하나로 제출한다. 서버가 권한·revision·schema 검사를 다시 수행한다.
5. 브라우저 개인 owner는 같은 허용 diff를 하나의 `DocumentSession` transaction/undo 경계로 적용한다. 서버 경로의 명령도 기존 `COMMAND_ORIGIN` 사용자별 undo를 사용한다.
6. 한 번의 undo/redo에서 해당 변경만 복구한다. 상대의 변경과 채택 전 대안·원문을 보존한다. 문서 저장 완료와 대안 보존 완료를 별도로 표시한다.

**현재 API의 두 data 의미를 섞지 않는다.** 웹 `session.update`→`reconcileShared`는 sparse patch와 `undefined` 삭제다. Rust `Operation::Patch.data`→`set_shared`는 누락 key를 삭제하는 전체 정합화다. API에 부분 data를 직접 보내지 않고 최신 전체 data에 diff를 합친 값을 보낸다. 공통 API가 바뀌기 전까지 이 차이가 제품 적용 경계다.

2026-10-25 구현 갱신: 생성 결과의 공통 연산은 `uiApply`다. `change`는 `workanything.ui-scoped-change.v1`이며 대상·scope·elementIds·기준 guards·존재 여부를 포함한 경로별 변경을 담는다. 전체 화면은 모든 UiScreen 최상위 필드(미지정 optional 포함)의 guard를 요구하고, 부분 범위는 변경 경로와 요소 종류·필요한 subtree 구조를 대조한다. 새 규칙 채택은 `designContext:{before,after}`를 별도 CAS로 붙이며 null은 부재다. 브라우저 개인 경로도 같은 TS 범위 검사를 거친 뒤 위 sparse patch 계약을 사용한다. 서버는 같은 Rust 검사 후 최신 전체 data를 정합화한다. 명시적으로 수동 연결을 편집한 전체 화면 초안은 기존 전체 snapshot 비교 경로를 유지한다.

## 6. ID·버전·portable

기존 요소 부분 수정은 object/screen/element/interaction ID를 유지한다. 새 화면·복제·대안 사본에는 새 object/screen ID와 내부 element/interaction ID를 주고, root·children/childOrder·elementId·내부 screen action을 함께 remap한다. 이미지 ID는 새 사본의 images map과 참조가 같은 mapping을 쓰게 한다. 외부 화면 연결은 대상까지 복제한 경우 함께 remap하고, 복제하지 않은 목적 화면은 literal로 유지해 끊어진 연결 진단에 포함한다.

`designContext.rules`의 map key는 현재 문서 참조이므로 함께 가져온 Markdown의 새 ID로 remap한다. hash와 채택 당시 text·sourceRevision은 역사 근거여서 remap하지 않는다. generic 문자열 치환으로 원문·요청·hash를 수정하지 않는다.

이식으로 첨부 주소가 바뀌는 경우에는 원문 밖의 `data.designRuleAssets`를 사용한다. v1 형식은 `{format:"workanything.ui-design-rule-assets.v1",aliases:{원본첨부주소:현재첨부주소}}`다. 규칙 Markdown의 실제 이미지 목적지만 수집하며 예제 문자열이나 코드 블록을 첨부로 추정하지 않는다. 변환은 alias의 대상만 바꾸고 규칙 text/hash와 `progressiveUi` 표현 데이터는 보존한다. 기존 첨부 저장·bundle manifest hash·권한 검사를 재사용한다. 지원하지 않는 alias 버전도 원문을 남기고, 읽지 못하는 첨부를 조용히 빼서 이식 성공으로 표시하지 않는다.

portable dependency closure는 선택 화면에서 연결된 화면과 존재하는 규칙 원문 오브젝트를 포함한다. 삭제된 규칙은 literal ID와 채택 당시 snapshot으로 보존하며 누락을 알린다. 기존 첨부 수집·manifest hash·`state.ydoc` 보존을 재사용한다. 모델·원본 서버에 연결하지 않고 가져온 문서를 편집·시연할 수 있어야 한다.

공유·bundle 포함: 정식 화면/연결, 실제 사용 이미지·첨부, 규칙 참조와 채택 당시 규칙 snapshot, 필요한 기존 Markdown, 카탈로그 버전. 제외: 미적용 대안·생성 원문 로그·개인 비교 선택·패널 배치·Play 입력/history/overlay·장치 profile·경로·비밀정보. 별도 개인 초안 export는 사용자가 명시할 때만 수행하고 이 포함 범위를 설명한다.

`wa.shadcn.mockup@1.0.0`·`1.1.0` 문서를 보존한다. 규칙 metadata는 renderer 카탈로그 전환을 강제하지 않지만 1.0.0 화면에 표현 확장을 쓰려면 기존 명시 migration 절차가 필요하다. 불명/비호환 카탈로그와 namespace는 원문 보존·읽기 전용 복구 경로로 두며 임의 자동 upgrade를 하지 않는다. `prepareUiCatalogMigration`의 기존 검토·적용 전 backup과 새 규칙 metadata의 호환성을 함께 검사한다.

## 7. 재사용 위치와 실제 한도

| 소스 | 재사용·변경 책임 |
| --- | --- |
| [progressiveUi.ts](../../../apps/web/src/progressiveUi.ts) | `UiScreen`·`validateScreen`·`screenData/readScreen`·카탈로그 migration. 기존 renderer 필드를 유지 |
| [progressivePresentation.ts](../../../apps/web/src/progressivePresentation.ts)·[공통 style rules](../../../crates/wa-core/src/ui-presentation-rules.json) | 일반 입력과 scope 필터의 허용 값·상속·반응형 검증 |
| [progressiveSession.ts](../../../apps/web/src/progressiveSession.ts)·[personalStore.ts](../../../apps/web/src/personalStore.ts) | 개인 요청/대안의 scope·write 순서·복구·폐기. 새 버전 migration 추가 |
| [ProgressivePanel.tsx](../../../apps/web/src/ProgressivePanel.tsx) | 요청 검토·대안 비교·범위 진단·충돌·명시 적용. 패널 밖 실행 owner 연결 |
| [progressiveStream.ts](../../../apps/web/src/progressiveStream.ts) | 실제 수신 framing·UTF-8·seq·조립·부분 검증. scope 검사와 독립 유지 |
| [document.ts](../../../apps/web/src/document.ts)·[api.ts](../../../apps/web/src/api.ts) | 개인/팀 authority·transaction·사용자별 undo·flush·서버 요청 |
| [progressive_ui.rs](../../../crates/wa-core/src/progressive_ui.rs)·[lib.rs](../../../crates/wa-core/src/lib.rs) | 공통 namespace/허용 scope·결과 검증과 명령. 기존 schema validation 우회 금지 |
| [context.rs](../../../crates/wa-core/src/context.rs)·[CLI agent.rs](../../../crates/wa-cli/src/agent.rs)·[skills 안내](../../../skills/README.md) | 명시 자료·오브젝트/요소 범위·revision을 앱과 같은 계약으로 전달. 전체 자동 수집 금지 |
| [progressive-stream.cjs](../../../apps/desktop/progressive-stream.cjs)·[CLI progressive_stream.rs](../../../crates/wa-cli/src/progressive_stream.rs) | 실제 profile/capability·명시 실행·중단·private 임시 입력·전송 경계 |
| [importExport.ts](../../../apps/web/src/importExport.ts) | dependency closure·규칙 map/내부 ID remap·bundle/export/import |

새 의존성은 이 계약의 선행 조건이 아니다. 기존 React·Yjs·json-render·Web Crypto·Rust 공통 모델과 개인 저장을 사용한다. 새 엔진이나 범용 diff 라이브러리 도입은 필요성·라이선스·플랫폼·크기를 별도로 확인한 뒤 결정한다.

| 한도·지원 | 현재 소스의 실제 값·이번 적용 |
| --- | --- |
| renderer | `wa.shadcn.mockup@1.0.0`, `1.1.0`. 1.0.0의 표현 확장 금지 유지 |
| UI 화면 | 900,000 UTF-8 bytes, 1,000 요소, 깊이 48, 요소당 자식 128, interaction 1,000 |
| viewport | 폭 240~2560, 높이 240~4096. 캔버스 오브젝트 크기·편집기 줌과 별개 |
| 이미지 | 화면당 32개, src 240,000 chars 이하, PNG/JPEG/WebP base64 data URL, alt 500 chars 이하 |
| 전체 오브젝트 | data 1,000,000 bytes 이하. UI와 새 metadata의 합계도 통과해야 함 |
| 공통 문서·명령 | 문서 5,000 오브젝트, 명령 batch 1~1,000 operations |
| Electron/CLI 생성 prompt | 20,000 UTF-8 bytes. 기존 `UI_STREAM_PROMPT`와 조립한 실제 자료·사용자 요청의 합계로 검사 |
| stream | 수신 전체 900,000 UTF-8 bytes. 순번·run ID·UTF-8·검증 실패 시 마지막 정상 초안 보존 |
| bundle | 압축 입력·확장 및 첨부 합계의 기존 64MiB 제한 재사용 |

요청이 한도를 넘으면 실행 전에 실제 bytes와 큰 자료를 표시한다. 자료 제외·짧은 규칙 선택·범위 축소를 사용자가 선택하며 조용한 truncation·임의 원격 수집·자동 모델 전환을 하지 않는다. 연결별 실제 모델 context 한도와 이미지 입력은 profile 이름만으로 추정하지 않고, 실행으로 확인한 범위만 안내한다.

## 8. 검증 책임

이 계약은 설계 확정과 제품 구현·인수를 구분한다. B~E 구현에서 다음 증거를 연결한다.

- TS/Rust의 정상·금지 필드, scope 밖 변경, 누락/null, rule hash·크기, 구버전·비호환 원문 보존 회귀.
- 권한/대상 삭제·계정/서버 전환·패널 닫기·앱 재실행·취소 뒤 늦은 출력과 대안 저장/폐기 경쟁.
- 원본의 무관한 후속 편집 보존, touched path 충돌 거부, 하나의 undo/redo, 새 사본 전체 ID 참조 remap.
- 두 사용자 규칙/요소/연결 변경·오프라인·권한 회수·서버 재시작 및 개인 대안/Play 분리.
- 모델/원본 서버 없이 별도 저장소에서 bundle 복원·편집·시연과 backup/restore. metadata·규칙·첨부·버전 보존.
- 실제 생성의 전송 자료·profile·모델 원문·첫 수신/유효 표시/검토 가능/중단 시간. fixture 성공과 모델 성공을 구분.

현재 소스 확인은 위 실행 결과를 대신하지 않는다. 실제 인수는 [작업 목록](TODO.md)의 DP-25~31과 V01~V12 판정에 따로 기록한다.
