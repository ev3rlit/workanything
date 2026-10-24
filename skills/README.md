# 외부 에이전트에서 WorkAnything 사용하기

이 폴더는 사용자가 이미 쓰는 에이전트·모델이 실제 `wa` CLI를 호출하는 절차다. WorkAnything 모델 구독이나 AI 크레딧을 구입하지 않는다. 사용하는 외부 도구의 기존 구독·API 한도·요금과 자체 호스팅 비용은 별개다.

먼저 저장소의 `task build`로 CLI와 앱을 빌드한다. 외부 도구가 `wa --help`를 실행할 수 있도록 `target/debug`의 실행 파일을 PATH에 추가하거나 설치한 배포본의 경로를 사용한다. 서버 주소는 `WA_SERVER`로 지정한다.

## 로그인 없는 개인 문서

Electron의 개인 문서는 실행 중인 앱의 private owner를 사용한다. 협업 계정이나 `wa login`을 만들지 않는다. 앱의 개인 데이터 폴더와 `personal-owner.key` 파일을 사용자가 지정한 뒤, 다음 두 전역 옵션을 기존 조회·명령에 붙인다. 비밀 값은 명령 인자에 넣지 않는다. `WA_SERVER`·`WA_TOKEN`을 동시에 지정하지 않는다.

```sh
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> project list
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> canvas list --project <개인-project-id>
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> context --canvas <개인-canvas-id> --ids <선택-id>
wa --local-owner <앱-데이터/server> --personal-secret-file <앱-데이터/personal-owner.key> apply --canvas <개인-canvas-id> --input <명령.json>
```

같은 wa-core 명령·revision·idempotency 계약을 사용하고 열린 앱에서는 자신의 CLI 명령도 undo할 수 있다. CLI가 개인 SQLite를 직접 쓰거나 죽은 owner를 자동 실행하지 않는다. `canvas history`의 팀 이력 API는 개인 기록에 적용하지 않으며 개인 `context`와 `personal --action readDocument`의 현재 revision으로 반영을 확인한다. 팀 공유는 앱에서 대상과 첨부를 확인한 명시적인 사본 생성이다.

개인 모델은 앱의 에이전트 패널에서 프로필 JSON을 선택해 연결할 수 있다. stdio 프로필은 실행 대상 확인을 거치고 실제 모델 호출은 작업의 실행 버튼에서만 시작한다. CLI로 등록하려면 같은 전역 옵션과 `--config <앱-데이터/agents.json>`을 사용해 기존 `agent adapter-register`·`agent worker`를 호출한다. 장치 profile·model endpoint·keyEnv와 파일 경로는 개인 설정에만 남는다. 일반 브라우저에는 앱의 private owner capability를 노출하지 않는다.

## 팀 문서

데스크톱 관리 로컬 서버는 장치 설정의 데이터 폴더로 `wa --local-owner <폴더> …`를 사용할 수도 있다. `WA_SERVER`와 함께 지정하지 않는다. CLI는 실제 잠금과 준비된 instance를 확인한 뒤 같은 개인 인증·문서 권한으로 전달하며 DB를 직접 쓰지 않는다. owner가 죽었으면 실패하고 자동 시작·다른 endpoint 전환을 하지 않는다. 이 장치 경로·PID·endpoint 기록은 공유 skill에 넣지 않는다.

일반 계정은 `WA_PASSWORD` 또는 `--password-stdin`과 `wa login --email <이메일> --save`를 사용한다. 조직 로그인 계정은 앱의 계정 화면에서 개인 CLI token을 한 번 발급받고 `wa login-token --token-stdin`의 표준 입력으로 전달한다. 이 명령은 해당 서버의 사용자 확인 후 0600 장치 설정에 저장하고 token을 출력하지 않는다. 이미 비밀 관리 도구 등에서 `WA_TOKEN`을 제공한다면 그대로 사용할 수 있다. 이 token은 공동 편집 서버의 접근 권한이며 모델 결제용 API 키가 아니다.

`wa identity token list`는 이름·fingerprint·만료 시각만 표시한다. `wa identity token revoke <id>`나 앱 계정 화면에서 회수할 수 있다. `wa logout`은 현재 세션을 회수하고 장치 설정에서 제거한다. 연결 실패 시 로컬 제거와 원격 회수의 확인 여부를 구분해 반환한다.

제공하는 절차는 다음과 같다.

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
