---
name: review-frame
description: Review selected WorkAnything objects and unresolved comments using scoped wa CLI context, distinguish observed facts from judgments, and add requested revision-linked review comments.
---

# WorkAnything 오브젝트 검토

개인 문서는 [연결 안내](../README.md#로그인-없는-개인-문서)의 owner·private 파일 전역 옵션으로 같은 조회/명령을 사용한다. 개인 worker와 팀 계정은 별개이며 개인 변경을 팀 서버로 보내지 않는다. 기기 실행·공유는 검토와 별도의 명시적 요청을 따른다.

팀 문서의 `wa`는 자체 서버의 권한을 그대로 사용한다. 모델은 현재 사용자의 에이전트가 제공한다. token·계정·장치 경로는 댓글과 공유 문서에 포함하지 않는다.

1. 대상이 없으면 `wa project list`, `wa canvas list --project <project-id>`로 찾는다. `wa context --canvas <canvas-id> --ids <대상-id>`로 현재 오브젝트와 `revision`을 읽는다. 응답의 실제 데이터는 성공 envelope의 `result` 안에 있다.
2. `wa context --canvas <canvas-id> --unresolved`로 아직 열린 의견을 읽는다. 필요한 소스 참조는 대상 `data`에서 읽으며, 원문 코드·실행 결과를 실제로 확인하지 않았다면 검증 완료로 표현하지 않는다. `data.url` 존재만으로 preview가 최신이거나 접근 가능하다고 판단하지 않는다.
3. 관찰한 사실, 검토 의견, 미확인 항목을 구분해 답한다. 사용자가 검토 의견 기록을 요청했을 때만 `kind: "comment"` 오브젝트 JSON 파일을 작성한다. `id`는 새 UUID, `text`는 의견, `data`는 `targetId`, `reviewedRevision`, 필요 시 `sourceRevision`, `status: "open"`을 담는다. `x`, `y`, `width`, `height`도 필수다. 기존 의견이 같은 의도를 이미 기록했다면 중복 생성하지 않는다.
4. `wa object create --canvas <canvas-id> --input <comment.json> --expected-revision <조회-revision> --idempotency-key <보존할-key>`로 기록한다. 성공 후 `wa context --canvas <canvas-id> --ids <댓글-id>`로 다시 읽는다.
5. 해결 상태 변경이 요청되면 최신 댓글을 읽고 기존 `data` 필드를 보존한 `{"data":{...}}` JSON 파일을 만든 뒤 `wa object patch <댓글-id> --canvas <canvas-id> --input <changes.json> --expected-revision <최신-revision> --idempotency-key <새-작업-key>`를 사용한다. `data`는 하나의 필드이므로 필요한 기존 anchor를 버리지 않는다.

본문 동시 편집은 `wa object text-insert`·`text-delete`의 UTF-16 위치를 사용한다. 본문 전체를 `patch`로 바꿀 수 없다. 충돌(exit 4)은 재조회 후 의도를 재검토하고, 권한 오류(exit 3)는 사용자에게 알린다. 연결 실패(exit 5)의 재전송은 동일 payload와 key를 유지한다. 파일 내용을 공유하거나 프로세스를 실행하는 권한이 이 skill에 추가되지는 않는다.

`kind: "native-window"`를 검토할 때 `data.nativeWindow.snapshot`은 촬영 시각의 정적 공유 이미지다. 현재 OS 창 상태라고 표현하지 않는다. 사용자가 현재 연결된 창의 관찰을 요청한 경우 `wa runtime native-window capabilities`, `list --canvas <id>`, `show <session-id> --canvas <id>`로 활성 상태와 관찰 권한을 확인하고, 허용된 `frame <session-id> --canvas <id> --output <새-file.jpg>`를 개인 파일로 읽는다. 창 등록·팀 공유·입력 담당 변경·OS 입력은 별도 명시적 요청 없이 실행하지 않는다. CLI 캡처는 팀 문서 게시와 다르며 세션 ID·OS 식별자·장치 경로는 의견에 넣지 않는다.
