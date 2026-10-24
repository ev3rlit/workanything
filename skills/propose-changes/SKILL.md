---
name: propose-changes
description: Propose WorkAnything canvas or design/code edits using scoped CLI context, review object-level diffs, and apply only explicitly approved groups through revision-checked shared commands.
---

# WorkAnything 변경안 제안·부분 적용

개인 문서는 [연결 안내](../README.md#로그인-없는-개인-문서)의 owner·private 파일 전역 옵션과 앱의 `agents.json`을 사용한다. 개인 agent 요청·문맥·제안·승인 결과도 owner에 보관하며 기존 모델 worker와 공통 명령/CAS를 재사용한다. 협업 계정을 자동 생성하거나 개인 제안을 팀에 자동 게시하지 않는다.

현재 에이전트의 모델·계정을 그대로 사용한다. 팀 문서의 WorkAnything 서버 접근은 기존 개인 설정 또는 `WA_TOKEN`으로 한다. 모델 결제 키·계정 token·장치 절대 경로는 문서·공유 skill·명령 인자에 넣지 않는다.

1. `wa project list`, `wa canvas list --project <id>`, `wa context --canvas <id> --ids <선택-id들>`로 사용자가 지정한 범위와 revision을 읽는다. 파일은 명시적으로 요청받은 내용만 읽고, 공유 문맥에는 논리 이름·필요한 본문만 넣는다. `wa agent context-file --input <로컬파일>`은 경로를 제외한 이름·내용·SHA-256을 반환한다.
2. 현재 도구에서 추론할 때 `wa-core` operations를 제안한다. 본문 교체는 UTF-16 길이의 `textDelete`와 `textInsert`를 같은 오브젝트 그룹으로 묶는다. `patch`의 text 대체·다른 작성자의 의견 변경·자동 runtime 실행·파일 쓰기는 금지된다. 디자인→코드는 코드 오브젝트 본문, 코드→디자인은 지정한 오브젝트 속성의 제안으로 구분한다. HTML 직접 export와 혼동하지 않는다.
3. 현재 외부 도구가 자신의 모델로 이미 결과를 생성했다면 `transport:"external"` profile을 등록하고 `{request:{id,canvasId,adapterId,prompt,ids},expectedRevision,proposal:{summary,operations 또는 edits}}` JSON을 `wa agent propose --input <제출.json>`으로 제출한다. 이 경로는 WorkAnything worker나 모델 키를 요구하지 않는다. 사용자가 앱에서 연결한 장치 worker의 생성을 선택했다면, 이미 등록한 `wa agent adapter-list`에서 모델을 선택한다. 새 JSON에 `id`, `canvasId`, `adapterId`, `prompt`, 명시한 `ids`, 필요 시 `files`, `skillId`, `mode`를 넣고 `wa agent create --input <요청.json>`으로 저장한다. `mode`는 `edit`, `designToCode`, `codeToDesign`이다. 선택한 장치의 `wa agent worker --adapter <id> --run <작업-id> --once`만 실행한다. 다른 모델·요금 경로로 자동 전환하지 않는다.
4. `wa agent show <작업-id>`와 `wa agent preview <작업-id> --groups <오브젝트-id들>`로 변경 이유·문맥·diff를 확인한다. 적용 전 사용자가 승인한 오브젝트 그룹만 선택한다. preview 결과의 `groups`, `revision`→`expectedRevision`, `previewHash`와 새 `idempotencyKey`, 명시적 `confirm:true`를 JSON에 보존해 `wa agent apply <작업-id> --input <승인.json>`으로 적용한다. 이 skill 자체가 새 외부 게시나 사용자가 요청하지 않은 문서 변경을 승인하지 않는다.
5. 최신 `wa context`와 `wa agent show`로 결과를 재조회한다. 부분 적용 뒤 남은 그룹은 새 preview를 검토한다. peer 편집으로 revision이 바뀌면 기존 제안을 보존하고 새 문맥으로 다시 생성하며 자동 rebase하지 않는다. 네트워크 결과가 불명확하면 같은 payload·idempotency key로 재시도한다. `wa agent stop <id>`는 실행을 중지하고 자동 재시작하지 않는다.

모델 성공·구문 검사·실제 실행·전체 테스트는 별도로 보고한다. 생성 코드의 `node --check` 성공만으로 런타임 기능을 보증하지 않는다. 특정 도구의 구독에 API 호출이 포함되는지도 해당 도구에서 확인하며 WorkAnything이 그 요금을 대납하거나 중개하지 않는다.
