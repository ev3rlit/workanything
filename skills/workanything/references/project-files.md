# 로컬 .wa 단일 파일 프로젝트

`.wa` 하나가 프로젝트 하나이며 여러 캔버스·내부 오브젝트·첨부를 담는다. 사용자가 선택한 파일이 편집·저장의 원본이다. 저장소 checkout이나 WorkAnything 전용 AI 연결은 필요 없다.

## 기존 파일 열기와 편집

[연결 안내](connection.md)에서 얻은 실제 CLI 실행 파일·개인 owner 데이터 폴더·인증 파일 경로를 사용한다. 아래 경로와 ID는 예시이므로 사용자 파일/실제 조회 결과로 바꾼다. 일반 파일 요청에서 팀 로그인이나 새 capability 생성을 요구하지 않는다.

```sh
'/실제/wa' --local-owner '/실제/앱-데이터/server' \
  --personal-secret-file '/실제/앱-데이터/personal-owner.key' \
  --project-file '/실제/기획안.wa' project list
```

이후 예시의 `wa`에도 **위 실행 파일과 세 연결 옵션을 모두 유지**한다. `--project-file`을 빼면 파일 프로젝트 대신 기존 개인 저장소를 조회할 수 있다. 파일 사본이 같은 프로젝트/캔버스 ID를 가져도 경로가 다르면 별도 작업이다. 모든 조회·변경·재확인에 같은 파일 경로를 지정한다.

```sh
wa canvas list --project <조회한-project-id>
wa context --canvas <조회한-canvas-id>
wa apply --canvas <조회한-canvas-id> --input <command.json>
wa context --canvas <조회한-canvas-id> --ids <변경한-object-id>
```

Command JSON의 revision·idempotency·본문 편집 규칙은 [캔버스 읽기·변경](canvas.md)을 따른다. 새 캔버스도 조회한 프로젝트에 추가하며 별도 프로젝트 파일을 자동 생성하지 않는다. 파일 위치가 불명확하면 다음과 같이 같은 owner의 최근 파일 후보를 조회할 수 있다. 같은 이름/여러 파일 중 수정 대상을 추측하지 않는다.

```sh
'/실제/wa' personal --data-dir '/실제/앱-데이터/server' \
  --secret-file '/실제/앱-데이터/personal-owner.key' --action listProjectFiles
```

파일은 CLI가 owner를 통해 연다. `.wa`의 SQLite 원본을 직접 SQL로 쓰거나 잠금 파일을 지우지 않는다. 읽기 전용·다른 writer 사용·손상·미지원 버전 오류에서 원본을 보존하고 지원되는 재열기/사본 저장 경로를 사용한다.

## 앱을 닫은 상태

기존 개인 owner 연결 정보와 **CLI와 같은 폴더의 `wa-server`**가 있으면, 명시적인 `--project-file` 요청으로 headless 저장 owner를 시작할 수 있다. CLI는 자신이 시작한 owner만 정리하며 이미 실행 중인 owner에는 연결한다. 이는 문서 저장 서비스이며 HTML 플레이·터미널·모델을 실행하는 권한이 아니다.

독립 CLI만 설치한 환경에 sibling 서버가 있다고 가정하지 않는다. 연결 정보가 없으면 앱의 개인 CLI 연결 정보를 받으며, 인증 파일 내용을 채팅에 복사하거나 다른 계정/서버로 자동 전환하지 않는다.

## 새 프로젝트 파일 만들기

사용자가 새 파일 생성을 요청했을 때만 새 경로를 지정한다. 기존 파일을 같은 이름으로 덮어쓰지 않는다. 다음 JSON을 요청 파일로 저장한다.

```json
{
  "path": "/실제/새 프로젝트.wa",
  "title": "새 프로젝트"
}
```

```sh
'/실제/wa' personal --data-dir '/실제/앱-데이터/server' \
  --secret-file '/실제/앱-데이터/personal-owner.key' \
  --action createProjectFile --input '/실제/create-project.json'
```

`--data-dir`/`--secret-file`에는 앞서 확인한 동일 개인 연결의 경로를 쓴다. **생성 전에는 `--project-file`로 아직 없는 파일을 열지 않는다.** 생성 성공 후 반환된 실제 파일과 ID를 확인하고, 이후 명령은 `--project-file`을 포함한 연결로 전환한다. 존재하는 폴더의 프로젝트는 그 안의 `workanything.wa`를 같은 방식으로 연다.

## 파일에 포함되는 범위

내부 콘텐츠·첨부와 외부 연결 파일을 구분한다. 외부 폴더 원본·장치 경로·인증·실행 승인은 파일 하나를 복사했다고 함께 이전되지 않는다. `data.localFileId`가 있는 오브젝트의 문서 본문을 바꾼 것을 외부 원본 파일 저장으로 간주하지 않는다. 연결 원본/관리형 파일 작업은 [파일과 실행](files-and-runtime.md)에서 실제 저장 대상과 권한을 먼저 확인한다. 사용자 요청 없이 전체 폴더 포함·이동·팀 업로드로 확대하지 않는다.
