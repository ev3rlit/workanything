---
name: propose-changes
description: Propose WorkAnything canvas or design/code edits using scoped CLI context, review object-level diffs, and apply only explicitly approved groups through revision-checked shared commands.
---

# WorkAnything 변경안 제안·부분 적용

개인 문서는 [연결 안내](../README.md#로그인-없는-개인-문서)의 owner·private 파일 전역 옵션과 앱의 `agents.json`을 사용한다. 개인 agent 요청·문맥·제안·승인 결과도 owner에 보관하며 기존 모델 worker와 공통 명령/CAS를 재사용한다. 협업 계정을 자동 생성하거나 개인 제안을 팀에 자동 게시하지 않는다.

현재 에이전트의 모델·계정을 그대로 사용한다. 팀 문서의 WorkAnything 서버 접근은 기존 개인 설정 또는 `WA_TOKEN`으로 한다. 모델 결제 키·계정 token·장치 절대 경로는 문서·공유 skill·명령 인자에 넣지 않는다.

## UI 화면의 부분 변경

이 절은 현재 UiScreen 형식의 기존 변경 경로다. 새 자유 생성 시안에는 [최종 피처 계약](../../docs/features/ui-design-surface/README.md)과 [design-ui](../design-ui/SKILL.md)를 적용하며, 시안/실행 의도 질문·스타일 제안·선택 CLI 연결을 구분한다. 사용자 피드백의 범위가 명확하면 그 범위에 대한 수정 권한으로 판단하고 이 스킬이 재승인을 추가 요구하지 않는다. 실제 API의 권한·검토/guard·충돌 절차는 유지한다. 이 경로가 새 시안 형식이나 앱의 현재 내부 선택을 이미 지원한다고 해석하지 않는다.

사용자가 UI 화면의 문구·배치·스타일·선택 subtree 변경을 요청했다면 아래 경로를 우선한다. 앱의 `Spec 저장`과 같은 전체 외부 UiScreen 기준·후보 파일을 명시적으로 준비하고, 공유 정본의 `childOrder` map을 외부 `children` 배열과 혼동하지 않는다. 기준·후보 외의 checkout·다른 문서·비밀정보를 자동 읽지 않는다.

```sh
wa ui propose --base base-screen.json --candidate candidate-screen.json --object <id> --scope text --element <element-id> --output ui-proposal.json
wa ui review --canvas <canvas-id> --input ui-proposal.json --output ui-review.json
wa ui apply --canvas <canvas-id> --input ui-proposal.json
```

`propose`는 모델·서버·인증 파일 없이 두 입력만 읽는다. 출력의 `valid`가 false이거나 `violations`가 있으면 원문을 보존하고 수정 범위를 다시 정한다. 범위 밖 변경을 조용히 버리고 적용하지 않는다. `review`의 대상별 before/current/proposed·충돌을 사용자에게 설명하고 이미 승인된 범위만 `apply`한다. 적용은 최신 revision·공통 `uiApply`·권한·사용자별 undo 경로를 사용한다. peer 변경·권한 회수·네트워크 불명확 뒤에는 자동 rebase·재시도를 하지 않고 현재 문서와 제안을 다시 검토한다. 이력 복원·런타임 실행·원격 게시를 이 경로에 섞지 않는다.

앱의 공개 생성 요청 `{prompt,bytes,payload}`는 사용자의 명시 실행 시 `wa agent ui-stream --input`으로 전달할 수 있다. 개인 초안/복구 백업은 제외 자료·로컬 픽셀까지 포함할 수 있으므로 모델에게 보내지 않는다. 모델의 `{root,elements}` 또는 `{patches:[...]}` 출력은 결과 자료이며 `wa apply` 명령이 아니다. 앱의 검토·범위 검사나 위 `ui propose/review/apply`를 거친다. 이 절은 모델 호출을 자동 승인하지 않으며, 모델 연결이 없으면 수동 편집과 파일 제안을 계속한다.

외부 요청은 앱에서 검토·저장한 원문과 `requestId`·`variantIndex`를 유지한다. 재열기 export의 `payload`는 없을 수 있으며 `outputFormat`과 보존한 `prompt`를 그대로 사용한다. 출력 봉투를 만들면 `{format:"workanything.ui-generation-result.v1",requestId,variantIndex,output}`으로 연결 정보를 보존한다. 결과를 가져오려고 현재 문서에서 새 요청을 만들어 이전 결과의 기준으로 꾸미지 않는다. 앱에서 원래 검토 요청을 선택하고, 기준이 달라진 충돌은 원본 적용 단계에서 처리한다.

## 일반 오브젝트의 에이전트 제안

1. `wa project list`, `wa canvas list --project <id>`, `wa context --canvas <id> --ids <선택-id들>`로 사용자가 지정한 범위와 revision을 읽는다. 파일은 명시적으로 요청받은 내용만 읽고, 공유 문맥에는 논리 이름·필요한 본문만 넣는다. `wa agent context-file --input <로컬파일>`은 경로를 제외한 이름·내용·SHA-256을 반환한다.
2. 현재 도구에서 추론할 때 `wa-core` operations를 제안한다. 본문 교체는 UTF-16 길이의 `textDelete`와 `textInsert`를 같은 오브젝트 그룹으로 묶는다. `patch`의 text 대체·다른 작성자의 의견 변경·자동 runtime 실행·파일 쓰기는 금지된다. 디자인→코드는 코드 오브젝트 본문, 코드→디자인은 지정한 오브젝트 속성의 제안으로 구분한다. HTML 직접 export와 혼동하지 않는다.
3. 현재 외부 도구가 자신의 모델로 이미 결과를 생성했다면 `transport:"external"` profile을 등록하고 `{request:{id,canvasId,adapterId,prompt,ids},expectedRevision,proposal:{summary,operations 또는 edits}}` JSON을 `wa agent propose --input <제출.json>`으로 제출한다. 이 경로는 WorkAnything worker나 모델 키를 요구하지 않는다. 사용자가 앱에서 연결한 장치 worker의 생성을 선택했다면, 이미 등록한 `wa agent adapter-list`에서 모델을 선택한다. 새 JSON에 `id`, `canvasId`, `adapterId`, `prompt`, 명시한 `ids`, 필요 시 `files`, `skillId`, `mode`를 넣고 `wa agent create --input <요청.json>`으로 저장한다. `mode`는 `edit`, `designToCode`, `codeToDesign`이다. 선택한 장치의 `wa agent worker --adapter <id> --run <작업-id> --once`만 실행한다. 다른 모델·요금 경로로 자동 전환하지 않는다.
4. `wa agent show <작업-id>`와 `wa agent preview <작업-id> --groups <오브젝트-id들>`로 변경 이유·문맥·diff를 확인한다. 적용 전 사용자가 승인한 오브젝트 그룹만 선택한다. preview 결과의 `groups`, `revision`→`expectedRevision`, `previewHash`와 새 `idempotencyKey`, 명시적 `confirm:true`를 JSON에 보존해 `wa agent apply <작업-id> --input <승인.json>`으로 적용한다. 이 skill 자체가 새 외부 게시나 사용자가 요청하지 않은 문서 변경을 승인하지 않는다.
5. 최신 `wa context`와 `wa agent show`로 결과를 재조회한다. 부분 적용 뒤 남은 그룹은 새 preview를 검토한다. peer 편집으로 revision이 바뀌면 기존 제안을 보존하고 새 문맥으로 다시 생성하며 자동 rebase하지 않는다. 네트워크 결과가 불명확하면 같은 payload·idempotency key로 재시도한다. `wa agent stop <id>`는 실행을 중지하고 자동 재시작하지 않는다.

모델 성공·구문 검사·실제 실행·전체 테스트는 별도로 보고한다. 생성 코드의 `node --check` 성공만으로 런타임 기능을 보증하지 않는다. 특정 도구의 구독에 API 호출이 포함되는지도 해당 도구에서 확인하며 WorkAnything이 그 요금을 대납하거나 중개하지 않는다.
