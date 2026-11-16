# 관리형 파일과 기기 실행

`.wa` 프로젝트 파일 자체의 조회·편집·생성은 [단일 파일 프로젝트](project-files.md)를 따른다. 아래 관리형 파일 명령도 선택한 `--project-file` 연결을 유지한다.

예시 명령에 connection.md에서 확인한 연결 옵션을 유지한다. `wa ide --help`, 해당 하위 명령의 `--help`로 현재 인자를 확인한다.

## 관리형 IDE 파일

`wa ide inspect`로 프로젝트·파일 ID·정본 경로·digest·entry/profile을 읽고, `wa ide read`와 `search`로 필요한 파일 원문만 조회한다. 표시 이름이나 UI 제목을 파일 ID로 추측하지 않는다. 독립 코드 블록과 관리형 파일은 서로 다른 오브젝트다.

현재 파일 ID·원문 SHA·revision을 기준으로 `wa ide plan-edit`의 변경 Command를 만든다. 이 명령은 제안만 만들며 실제 쓰기·실행을 하지 않는다. 요청한 변경 범위를 검토한 뒤 `wa apply --canvas <canvas-id> --input <command.json>`로 반영하고 다시 읽어 확인한다. 같은 파일의 코드/CSV/JSON 보기 정본을 복제하지 않는다.

앱 내 관리형 파일 수정은 사용자의 실제 checkout 파일 쓰기와 별개다. 로컬 디스크 반영은 대상 경로·기준 source revision·diff와 명시된 요청 범위에 따라 수행한다. 원문이 바뀌었으면 자동 rebase나 덮어쓰기 대신 현재 diff를 확인한다.

## 기존 checkout 연결

```sh
wa workspace attach --canvas <canvas-id> --workspace <논리-workspace-id> --path <사용자가-지정한-경로>
wa workspace status --canvas <canvas-id> --workspace <workspace-id>
```

`attach`는 장치별 경로 매핑이며 worktree 생성·프로세스 실행·공유 문서 쓰기를 하지 않는다. `status`의 정규화 경로·존재 여부·Git sourceRevision을 확인한다. 공유할 때는 논리 ID·저장소 식별자·상대 파일 경로·source revision만 사용하고 장치 절대 경로·PID·포트·환경변수·token은 남기지 않는다.

## 실행과 DB

캔버스/파일 수정 요청과 실제 실행·DB 조회 요청을 구분한다. 실행을 요청받으면 앱의 기기 승인과 해당 세션의 현재 capabilities·연결 상태·권한을 확인한 뒤 지원되는 `wa runtime ...` 경로를 사용한다. 독립 CLI만 설치했다고 앱 전용 `device serve`나 sibling 서버가 함께 설치됐다고 가정하지 않는다.

공유된 터미널·DB·OS 창 snapshot은 촬영 시각의 결과이며 현재 실행 상태가 아니다. 실제 조회·입력·명령 실행은 현재 세션을 확인한다. 등록된 장치/대상 범위를 넘어 OS 앱 캡처·입력·셸·네트워크 권한을 확대하지 않는다.

프로필·DB 비밀번호·device descriptor 원문은 장치에만 보관한다. 명령 저장 성공, 실제 파일 반영, 프로세스 실행, 테스트 통과를 각각 구분해 확인한다. 선택한 외부 모델·프로필이 실패해도 다른 유료 제공자나 호출 경로로 자동 전환하지 않는다.
