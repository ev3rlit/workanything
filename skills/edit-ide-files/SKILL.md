---
name: edit-ide-files
description: Inspect and propose changes to WorkAnything managed IDE files through canonical file IDs, scoped CLI context, revision-checked proposals, and explicit source review. Use for connected code, CSV, document, and runtime views; local checkout writes and execution need separate authorization.
---

# WorkAnything 관리형 IDE 파일

사용자가 이미 연결한 도구·모델·계정을 사용한다. 수동 편집과 파일 조회에는 AI 연결이 필요하지 않다. 모델 endpoint·key·장치 경로·실행 URL은 공유 문서나 이 절차에 넣지 않는다. MCP를 추가하거나 별도 유료 모델로 자동 전환하지 않는다.

1. [CLI 연결](../README.md)의 현재 서버 또는 무로그인 개인 owner 옵션으로 접속한다. `wa context --canvas <canvas-id> --ids <project-or-view-id>`에서 revision·정본·readonly dependency를 확인한다. `ide-view.text`는 파일이 아니며, 실제 원문은 `ide-file.text`의 Y.Text다. file ID·project ID·상대 경로·인코딩·삭제 상태를 함께 확인한다.
2. 조회 문맥의 `editableIds`를 따른다. 프로젝트를 선택하면 파일들이 읽기 전용 문맥으로 들어가고, 코드/표/문서 보기는 연결 파일과 project/lock을 읽는다. **변경을 제안할 canonical file ID는 사용자가 정한 범위에서 명시적으로 선택한다.** 앱의 에이전트 패널에서는 “IDE 파일 변경 제안 범위”로 파일을 고른다. 보기 선택이 기기 파일 쓰기나 실행 권한을 주지는 않는다.
3. `wa context --canvas <canvas-id> --ids <view-id>,<allowed-file-id>`로 변경 대상과 revision을 고정한다. 코드·CSV·JSON·Markdown은 원문 파일의 변경으로 제안한다. 본문은 최소 UTF-16 `textDelete`/`textInsert` 연산이며 `patch.text`나 표의 독립 사본을 쓰지 않는다. 한글·emoji·CRLF 위치를 확인한다. 바이너리·알 수 없는 버전·삭제한 파일은 원문을 유지하고 복구 범위를 먼저 확인한다.

   `wa ide inspect/read/search`로 canonical ID·SHA·위치를 조회할 수 있다. 원문을 만들었다면 `wa ide plan-edit --canvas <id> --file <file-id> --input <UTF8-파일> --expected-revision <revision> --expected-sha256 <SHA> --output <새-command.json>`으로 미적용 Command를 보관한다. 검토 뒤 `wa apply`를 쓰며, 결과가 불명확하면 같은 Command 파일을 재사용한다.
4. 기존 [제안·검토 절차](../propose-changes/SKILL.md)의 `wa agent propose` 또는 사용자가 연결한 adapter/worker로 제출한다. preview의 파일별 diff·revision·그룹을 검토하고 승인된 범위만 같은 common writer로 적용한다. 문서 revision이 바뀌면 이전 제안을 보존하고 새 원문을 확인한다. 네트워크 결과가 불명확하면 같은 payload·idempotency key를 사용한다. 복구 초안과 source ZIP을 덮어쓰지 않는다.
5. 적용 뒤 같은 file ID·본문을 재조회하고 연결 코드/표 보기를 확인한다. 파일 변경·구문 검사·실제 실행은 각각 보고한다. 새 실행·패키지 설치·기기 연결·checkout 반영·결과 팀 공유는 별도 사용자 의도와 원래 권한 계약을 따른다. 문서를 열거나 이 skill을 읽는 것만으로 실행하지 않는다.

관리형 파일 가져오기는 사본이다. 원래 checkout의 자동 양방향 writer로 취급하지 않는다. 이름/경로 변경은 ID를 유지하지만 소스의 상대 import를 자동 수정했다고 가정하지 않는다. [구현 계약](../../docs/features/canvas-ide/implementation.md)·[현재 검증과 제한](../../docs/features/canvas-ide/validation.md)을 확인한다.
