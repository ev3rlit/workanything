---
name: plan-feature
description: Read a WorkAnything project and canvas, plan a feature with linked requirements and acceptance criteria, and apply requested canvas changes through the wa CLI.
---

# WorkAnything 기능 기획

개인 문서는 [연결 안내](../README.md#로그인-없는-개인-문서)의 `--local-owner`·`--personal-secret-file`을 아래 CLI에 붙이며 협업 로그인을 요구하지 않는다. 팀 문서는 기존 서버 인증을 유지한다. 개인 작업의 최종 확인은 현재 context/revision으로 하고 팀 전용 `canvas history`를 호출하지 않는다.

사용자의 기존 에이전트·모델로 추론하고 설치된 `wa` CLI를 호출한다. 별도 WorkAnything AI 계정·크레딧·API 키는 필요하지 않다. 팀 문서의 CLI는 `WA_SERVER`와 `WA_TOKEN` 또는 `wa login --save`의 장치 인증정보를 사용한다. token·비밀번호·장치 절대 경로를 공유 오브젝트에 넣지 않는다.

1. `wa capabilities`, `wa project list`, `wa canvas list --project <조회한-project-id>`로 대상과 지원 기능을 확인한다. 이름을 ID로 추측하지 않는다. 성공 envelope의 실제 데이터는 `result`에 있다.
2. `wa context --canvas <canvas-id> --query <관련-주제>`로 현재 요구·결정·소스 참조를 읽는다. 필요하면 `--ids id1,id2` 또는 `--kind markdown`으로 범위를 좁힌다. 반환한 `revision`을 저장한다. 분석만 요청받았다면 여기서 기획 결과를 답하고 변경하지 않는다.
3. 요청된 범위에서 요구사항·인수 조건·미결정 사항을 구분한다. 기획 오브젝트는 `kind: "markdown"`, 공동 본문은 `text`, 관련 오브젝트 ID·검토 revision은 `data`에 둔다. 새 ID는 UUID로 생성하고 재시도 동안 유지한다.
4. 변경은 파일의 `wa-core Command`로 만든다. 다음 구조를 실제 조회한 revision·새 UUID·작업별 key로 채운 뒤 `wa apply --canvas <canvas-id> --input <batch.json>`을 실행한다. `operations`는 원자적으로 적용된다.

```json
{
  "protocolVersion": 1,
  "schemaVersion": 1,
  "idempotencyKey": "persist-this-task-key",
  "expectedRevision": "revision-from-context",
  "operations": [
    {
      "type": "create",
      "object": {
        "id": "new-uuid",
        "kind": "markdown",
        "title": "로그인 인수 조건",
        "x": 80,
        "y": 80,
        "width": 480,
        "height": 360,
        "text": "요구사항과 인수 조건",
        "data": { "relatedIds": [], "reviewedRevision": "revision-from-context" }
      }
    }
  ]
}
```

5. `wa context --canvas <canvas-id> --ids <생성-id>`로 반영을 확인하고 생성 ID·변경 revision·미결정 사항을 보고한다. `wa canvas history <canvas-id>`는 서버의 실제 작성 이력을 조회한다.

`REVISION_CONFLICT`(exit 4)는 재조회 후 다른 참여자의 변경과 의도를 비교해 새 요청을 만든다. `IDEMPOTENCY_CONFLICT`에서 key만 바꿔 중복 실행하지 않는다. 연결 실패(exit 5)로 성공 여부가 불명확하면 같은 파일·key로만 재시도한다. 권한 오류(exit 3)는 우회하지 않는다. 자동 재시도나 유료 모델 전환을 만들지 않는다.
