---
name: link-workspace
description: Link an existing checkout or Git worktree to a WorkAnything canvas through device-local wa workspace bindings and inspect source revision without syncing paths or launching processes.
---

# WorkAnything 로컬 작업 공간 연결

개인 문서의 조회에는 [연결 안내](../README.md#로그인-없는-개인-문서)의 owner·private 파일 전역 옵션을 사용한다. 아래 `workspace` 연결은 장치의 명시적 경로 매핑이며 협업 로그인이나 프로세스 실행 권한을 대신하지 않는다. 실제 실행에는 앱의 별도 기기 승인이 필요하다.

이 skill은 기존 디렉터리를 연결한다. `wa workspace attach`는 프로세스를 실행하거나 worktree를 생성하지 않으며 공유 문서를 수정하지 않는다. 로컬 경로는 다른 참여자에게 동기화되지 않는다.

1. `wa project list`, `wa canvas list --project <project-id>`에서 대상 ID를 확인한다. 사용자에게 지정받은 checkout 또는 기존 Git worktree 경로를 사용한다. 경로가 주어지지 않았고 문맥으로도 확정할 수 없으면 필요한 경로만 확인한다.
2. `wa canvas show <canvas-id>`로 접근 권한과 revision을 확인한다. 응답은 JSON envelope의 `result`에 있다. 팀 문서는 `WA_SERVER`와 `WA_TOKEN` 또는 `wa login --save`가 인증을 제공한다. 인증정보는 공유 문서에 넣지 않는다.
3. `wa workspace attach --canvas <canvas-id> --workspace <논리-workspace-id> --path <사용자-경로>`로 연결한다. `WA_CONFIG_HOME` 또는 전역 `--config <장치-설정.json>`으로 설정 위치를 분리할 수 있다. 설정 파일은 Unix에서 0600이다.
4. `wa workspace status --canvas <canvas-id> --workspace <workspace-id>`로 실제 정규화 경로·존재 여부·Git `sourceRevision`과 repository root를 확인한다. 일반 디렉터리는 revision이 null일 수 있다. 일반 checkout과 기존 worktree 모두 같은 방식으로 연결된다.
5. 결과에는 장치 전용 연결 여부와 실제 source revision을 설명한다. 공유 문서와 연결할 필요가 있으면 사용자가 요청한 논리 workspace ID·저장소 식별자·상대 파일 경로·source revision만 오브젝트 `data`에 기록한다. 절대 경로·환경변수·token·PID·로컬 포트는 기록하지 않는다.

연결 목록은 `wa workspace list --canvas <canvas-id>`, 장치 연결 제거는 `wa workspace detach --canvas <canvas-id> --workspace <workspace-id>`다. 제거해도 checkout과 공유 문서는 삭제되지 않는다. 새 worktree 생성·명령 실행·원격 공개가 추가로 필요하면 사용자의 해당 요청 범위를 별도로 따른다.
