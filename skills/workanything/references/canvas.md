# 캔버스 읽기와 변경

로컬 `.wa` 대상이면 [단일 파일 프로젝트](project-files.md)에서 파일을 선택한 연결을 유지한다. 아래 `wa` 예시의 조회·수정·재확인 모두 같은 `--project-file`을 포함해야 한다.

이 예시의 `wa`에는 connection.md에서 확인한 실행 파일과 연결 옵션을 유지한다. 브라우저 개인 연결에서는 `design status`의 현재 canvas ID를 사용한다. 해당 연결의 변경 권한은 UI 시안에 한정되므로 일반 markdown·댓글 등의 생성이 지원된다고 가정하지 않는다. 지원되지 않는 요청을 다른 계정·서버로 자동 전환하지 않는다.

```sh
wa project list
wa canvas list --project <project-id>
wa context --canvas <canvas-id> --ids <object-id들>
```

문맥이 넓으면 `context --query <주제>`나 `--kind <종류>`로 좁힌다. 일반 `context`는 앱의 임의 내부 DOM 선택을 자동 조회하지 않는다. 여러 캔버스의 이름이 같거나 선택 대상 ID가 없으면 필요한 대상만 확인한다. 검토만 요청했다면 문서 변경 없이 사실·판단·미확인을 구분해 답한다.

## 요청한 기획·메모 추가

현재 `revision`을 기준으로 새 ID와 작업별 idempotency key를 만든다. 아래 예시의 placeholder를 실제 값으로 바꾼 JSON 파일을 사용한다. 재시도에는 같은 ID·key·payload를 유지한다.

```json
{
  "protocolVersion": 1,
  "schemaVersion": 1,
  "idempotencyKey": "new-task-uuid",
  "expectedRevision": "revision-from-context",
  "operations": [{
    "type": "create",
    "object": {
      "id": "new-object-uuid",
      "kind": "markdown",
      "title": "인수 조건",
      "x": 80, "y": 80, "width": 480, "height": 360,
      "z": 0, "color": "#fff4b8", "contentVersion": 1,
      "text": "사용자 요청에서 정리한 인수 조건",
      "data": {}
    }
  }]
}
```

```sh
wa apply --canvas <canvas-id> --input <command.json>
wa context --canvas <canvas-id> --ids <생성한-id>
```

본문의 실제 저장 여부를 재조회한다. CLI가 수락했다고 화면 배치·가독성까지 확인했다고 보고하지 않는다.

## 기존 오브젝트 수정

### Base64 이미지 입력

지원 버전에서는 `kind: "image"`의 `data.url`에 `data:image/png;base64,...`, `data:image/jpeg;base64,...`, `data:image/webp;base64,...`를 넣어 위 `apply` 또는 `object create`·`object patch`를 사용할 수 있다. 큰 문자열은 셸 인자가 아닌 UTF-8 JSON 입력 파일에 둔다. PNG·JPEG·WebP만 지원하며 SVG는 제외한다. 디코딩 후 최대 8MiB, 가로/세로 최대 8,192, 전체 최대 1,600만 픽셀이다. MIME과 실제 파일 형식·손상 여부도 검사한다.

저장 owner가 입력을 디코딩하고 현재 개인/팀/열린 `.wa`의 첨부 저장소에 넣는다. 결과의 `data.url`은 `personal-asset:...` 또는 `/api/assets/...`이고, 같은 원본의 `imageSize.sourceUrl`·`imageView.sourceUrl`도 첨부 참조가 된다. `.wa`에서는 바이트가 파일 내부에 포함된다. 새 Base64를 CRDT에 직접 넣거나 SQLite에 쓰지 않는다. 별도 팀 업로드를 개인 파일 입력의 대안으로 시도하지 않는다.

성공 후 같은 연결로 `context`를 읽어 첨부 참조를 확인한다. 같은 명령의 재시도는 원래 payload·idempotency key를 그대로 사용한다. 응답의 정규화된 참조를 같은 키의 새 payload로 바꾸지 않는다. 기존 Base64는 표시할 수 있지만 읽기만으로 일괄 변환하지 않는다. 설치본이 이 입력을 지원하지 않으면 필요한 업데이트를 알리고 사용자 승인 없이 앱을 설치·교체하지 않는다.

### 필드 수정

위치·크기·스타일은 `wa object patch --help`에서 허용 필드와 revision 옵션을 확인하고 필요한 값만 바꾼다. 본문은 `text-insert`·`text-delete`의 UTF-16 code unit 위치를 사용한다. 이모지 내부 경계를 자르거나 `patch`로 공동 본문을 통째로 교체하지 않는다. 구조·여러 필드 변경은 같은 공통 Command에 묶어 의도와 undo 단위를 유지한다.

전체 `data` 필드를 갱신할 경우 현재 anchor·연결·다른 사람의 값을 보존한다. revision이 달라졌으면 현재 값과 요청 의도를 다시 비교한다. 다른 사람의 변경을 원래 snapshot으로 덮어쓰지 않는다.

## 검토와 댓글

대상 ID, 관련 문맥, 열린 의견을 조회하고 관찰한 사실과 제안을 구분한다. 댓글 추가가 요청됐으면 `kind: "comment"` 오브젝트의 `text`와 `data:{targetId,reviewedRevision,status:"open"}`을 만들고 `wa object create --canvas <canvas-id> --input <comment.json> --expected-revision <revision> --idempotency-key <보존할-key>`를 사용한다. ID·위치·크기도 실제 대상에 맞게 지정한다. 해결 상태는 현재 data를 보존한 `object patch`로 갱신한다. 기존 작성자·본문·anchor를 보존한다. 개인 문서 확인에는 현재 context/revision을 사용하고 팀 전용 `canvas history`가 지원된다고 가정하지 않는다.

권한 오류(exit 3), 충돌(exit 4), 연결 실패(exit 5)는 구분한다. 충돌은 재조회하고, 결과 불명확은 중복 적용 전에 현재 상태를 확인한다. 사용자 요청 없는 팀 공유·발표·외부 게시를 수행하지 않는다.

기존 agent run의 변경안 적용을 요청받으면 해당 `wa agent preview`의 대상 그룹·revision·previewHash를 읽고 지원되는 `wa agent apply`의 confirm 계약을 따른다. 검토가 필요한 제안을 일반 apply로 옮겨 guard를 우회하지 않는다.
