# 로컬 프로젝트 파일 구현과 인수

2026-11-14. [기능 계약](README.md)·[UX](ux.md)·[남은 인수](TODO.md). **React/Electron과 Rust owner의 로컬 파일 경로를 구현했다.** 현재 실행 근거는 macOS ARM64의 production 웹을 개발 Electron host에서 사용하는 범위다. 설치된 배포 앱의 업데이트·새 DMG 게시·Windows/Linux 실기 통과를 뜻하지 않는다.

## 사용자 흐름

- 시작 홈은 프로젝트 목록이다. `프로젝트 추가`에서 새 프로젝트 파일, 기존 폴더에서 시작, 프로젝트 파일 열기를 선택한다.
- 새 파일은 native 저장 창에서 이름/위치를 정하고 첫 빈 캔버스 편집으로 들어간다. 기존 폴더는 `workanything.wa`가 없을 때 생성하고 있으면 기존 캔버스 목록을 연다. 일반 파일·손상·새 버전 파일을 자동 덮어쓰지 않는다.
- 프로젝트 안에서는 캔버스 목록과 `새 캔버스`를 제공한다. 템플릿은 선택했을 때 펼친다. 프로젝트 메뉴에 사본 저장·닫기를 두며 편집기의 문서 메뉴에서도 프로젝트 작업에 접근할 수 있다.
- 프로젝트를 닫거나 다른 프로젝트로 전환할 때 열린 문서와 연결 파일의 저장을 처리한다. 파일의 최근 목록 제거는 파일 삭제가 아니다. 기존 내부 저장 프로젝트는 `이 기기`로 계속 표시하고 프로젝트 파일로 저장할 수 있다.
- 정상 저장 안내를 추가하지 않았다. 실제 미저장/오류·읽기 전용 상태와 복구는 유지한다. 메뉴의 Escape·포커스 복귀, 읽기 전용 생성 금지, 빈 프로젝트의 직접 생성 경로를 별도 검사한다.

## 저장 형식과 권한 경계

정본은 확장자 `.wa`, SQLite `application_id=0x57415046`/`user_version=1`이다. 프로젝트 하나의 메타데이터, 캔버스별 CRDT와 revision, 내부 첨부·SHA-256, 명령 receipt/event, 논리 파일 바인딩과 문서 확장 이력을 담는다. 프로젝트 전체 revision을 새 프로토콜로 도입하지 않고 기존 캔버스 revision과 transaction 계약을 재사용한다.

프로젝트 DB는 `journal_mode=DELETE`, `synchronous=FULL`을 사용한다. 파일별 연결과 기기 임시 영역의 OS lease를 Rust owner가 보유한다. 프로젝트 DB inode에 별도의 flock을 거는 방식은 macOS SQLite 잠금과 충돌했고, SQLite EXCLUSIVE 수명 잠금은 crash 후 보조 journal을 남기는 문제가 있어 채택하지 않았다. 최종 방식은 **프로젝트 밖의 lease + 일반 SQLite transaction**이다. 명시적 닫기 시에는 fork/exec 사이에 상속된 lease handle이 있어도 unlock한다.

정상 닫힌 파일은 하나만 옮겨 새 프로필에서 연다. 저장 중/강제 종료 뒤의 journal은 복구에 필요할 수 있으므로 임의 삭제하지 않는다. 열린 파일의 OS raw copy는 지원하는 snapshot 저장 동작으로 취급하지 않는다. 앱의 사본 저장은 SQLite backup API와 임시 완성 파일의 배타적 공개를 사용한다. 사본/새 생성은 기존 대상 파일을 덮어쓰지 않으며, 새 이름을 요구한다.

앱 private DB는 연결 시 `ATTACH`하고 worker·확장 설치·개인 에이전트 작업·카메라·전송 상태를 기기 쪽으로 라우팅한다. `ATTACH` 경로 자체는 프로젝트에 저장하지 않는다. private 작업/카메라/전송은 열린 파일 세션별로 구분하며 모델 연결·설치는 기기의 registry를 재사용한다. 주 문서와 private WAL DB에 걸친 모든 작업의 전원 차단 원자성을 새로 보장한다고 주장하지 않는다. 문서 commit과 idempotency는 프로젝트 파일의 공통 owner transaction을 사용한다.

같은 내부 ID를 가진 OS 복사본은 서로 다른 열린 파일 세션으로 다룬다. 문서 persistence, 첨부 업로드, 지연 파일 초안, 보기 위치, CLI/agent/device 요청에 세션을 전달한다. 절대 경로·인증키·실행 승인·외부 파일 초안은 프로젝트 파일에 자동 포함하지 않는다. 파일명과 위치는 최근 파일 registry에서 관리한다.

연결 폴더는 논리 ID/이름/상대 경로만 포함하며, 새 위치/프로필에서 열면 실제 경로가 없는 미연결 상태다. 다시 폴더를 선택해야 원본에 접근한다. 프로젝트 파일을 일반 연결 소스로 편집하는 동작은 막는다. 내부 오브젝트·첨부와 외부 원본 편집의 저장 queue는 분리한다.

프로젝트 파일의 첨부는 다른 캔버스가 참조할 수 있어 캔버스 삭제만으로 즉시 제거하지 않는다. 파일 크기를 줄이는 도달성 기반 정리는 후속이다. 사용자별 undo는 기존 열린 CRDT session 계약을 유지하며, 닫았다 재열 때 undo stack 전체를 복원하는 기능을 추가한 것은 아니다.

## 파일 오류와 사본 복구

경로/파일 식별과 변경 stamp를 확인하고 외부 삭제·이동·교체/변경이 있으면 쓰기를 거절한다. 미지원 형식/버전, 구조·CRDT·첨부 해시 손상은 원본을 보존한다. 같은 파일을 다른 owner가 사용하면 두 번째 writer를 시작하지 않는다.

원본 저장에 실패한 상태의 `다른 이름으로 저장`은 기존 owner snapshot과 열린 캔버스의 메모리 CRDT를 새 파일에 보존한다. 원본을 되살리거나 덮어쓰지 않는다. 연결 파일의 미저장 초안은 원래 프로젝트의 private 복구 상태에 남으며 새 파일에 자동 이식하지 않는다. 손상된 원본에서 모든 미개방 문서를 복구할 수 있다고 보장하지 않는다.

읽기 전용 파일은 workspace/본문/첨부/논리 바인딩 조회를 허용하고 문서 쓰기를 거절한다. 생성과 템플릿 UI는 비활성화하고 사본 저장 경로를 유지한다. 네트워크/동기화 폴더의 동시 파일 쓰기를 실시간 협업으로 제공하지 않는다. 팀 공유는 기존 명시적 사본/권한 경로이며 로그인은 업로드가 아니다.

## 주요 코드와 의존성

| 책임 | 구현 |
| --- | --- |
| 파일 registry·snapshot·복구 | [project_files.rs](../../../crates/wa-server/src/project_files.rs) |
| 공통 SQLite 스키마·lease·문서 read/write | [wa-project-store](../../../crates/wa-project-store/src/lib.rs), [모바일 추출 범위](../mobile-app/implementation.md) |
| 공통 개인 명령과 private/document 라우팅 | [personal_owner.rs](../../../crates/wa-server/src/personal_owner.rs), [routes.rs](../../../crates/wa-server/src/routes.rs) |
| 에이전트·선택·기기 문맥 | [personal_agents.rs](../../../crates/wa-server/src/personal_agents.rs), [ui_selection.rs](../../../crates/wa-server/src/ui_selection.rs), [device.rs](../../../crates/wa-server/src/device.rs) |
| 제한된 native 대화상자와 논리 폴더 연결 | [local-projects.cjs](../../../apps/desktop/local-projects.cjs), [main.cjs](../../../apps/desktop/main.cjs), [personal-preload.cjs](../../../apps/desktop/personal-preload.cjs) |
| 프로젝트 홈·메뉴·전환 | [LocalProjectHome.tsx](../../../apps/web/src/LocalProjectHome.tsx), [PersonalWorkspace.tsx](../../../apps/web/src/PersonalWorkspace.tsx), [App.tsx](../../../apps/web/src/App.tsx) |
| 문서·첨부·지연 파일 편집의 세션 고정 | [document.ts](../../../apps/web/src/document.ts), [personalStore.ts](../../../apps/web/src/personalStore.ts), [projectFileController.ts](../../../apps/web/src/projectFileController.ts) |
| CLI 파일 대상·headless owner 수명 | [personal.rs](../../../crates/wa-cli/src/personal.rs), [api.rs](../../../crates/wa-cli/src/api.rs) |

SQLite/rusqlite·backup, fs2와 기존 Yjs/Yrs 명령을 재사용했다. Windows 파일 식별에는 lock에 이미 있던 `same-file 1.0.6`을 Windows 전용 직접 의존성으로 추가했다(Unlicense/MIT, upstream `winapi-util` 사용). 파일 크기/시각을 파일 ID로 직접 사용하지 않는다. Rust std의 Windows file index API는 아직 experimental이라는 [공식 문서](https://doc.rust-lang.org/std/os/windows/fs/trait.MetadataExt.html#tymethod.file_index)를 확인했다. Windows 실기/해당 target 컴파일 통과로 표시하지 않는다.

새 프로젝트용 Python·verify 태스크는 추가하지 않았다. 테스트/실행은 기존 Taskfile 원칙을 따른다.

## CLI와 개발 실행

앱이 제공한 개인 연결 옵션에 `--project-file /absolute/project.wa`를 붙여 공통 문서 API를 사용한다. 개인 endpoint의 명시 동작도 사용할 수 있다.

```sh
wa --project-file /absolute/project.wa personal \
  --data-dir /absolute/profile/server \
  --secret-file /absolute/profile/personal-owner.key \
  --action readPersonalWorkspace
```

`personal --action`의 `openProjectFile`/`createProjectFile`/`listProjectFiles`/`saveProjectCopy` 등은 JSON 입력 파일과 같은 owner 경로를 사용한다. CLI가 SQLite writer를 추가하지 않는다. GUI가 닫혀 있으면 **동일 폴더의 wa-server와 기존 private capability가 있는 경우** 명시적 파일 요청에 한해 headless owner를 시작하고 자신이 시작한 프로세스만 종료한다. 데스크톱 내장 CLI의 sibling 서버로 검사했다. 독립 CLI archive는 여전히 서버를 설치하지 않으므로 sibling이 없으면 실행 중인 owner가 필요하다. 인증 파일 원문을 인자로 넘기지 않는다.

```sh
task desktop:dev
task test:local-projects
task test:local-projects:e2e
```

개발 실행의 기본 프로필은 기존 배포 앱과 분리된다. 이 실행 기록을 작성할 때는 설치 앱/DMG 배포와 Git commit/push를 하지 않았다.

## 실행 근거와 검증 경계

최초 7개 기본 경로는 `.analysis/local-project-files/1794592268316/result.json`에 기록했다. 이후 메뉴/빈 상태/읽기 전용과 기존 자료 이행을 포함한 **최종 10개 경로**와 캡처·빌드 식별은 [화면 및 실행 기록](../../screenshots/local-project-files-2026-11-14/README.md)에 연결한다.

- 서버 전체 회귀 108개 통과, 실제 Chromium opt-in 테스트 1개는 기본 suite에서 ignored. 저장·복구·읽기 전용을 포함한 최종 수치는 화면/실행 기록에 명시한다.
- 웹 475개 통과, 타입/production 빌드 통과. 기존 Rollup 주석·sourcemap·chunk 크기 경고는 남아 있다.
- 데스크톱 정책/수명/파일 단위 67개 통과. 새 OS 인자 처리를 위해 기존 VM fixture에 `process.argv`를 제공했다.
- 실제 서버/두 클라이언트/CLI의 협업·권한 회수·강제 종료 복구·정지 백업/새 디렉터리 복원은 `task e2e`의 `.analysis/product-runs/2026-11-13T17-51-15-798Z-4295d220/e2e.json`에 새로 실행했다. 두 물리 기기 GUI나 별도 Linux 설치의 새 인수는 아니다.
- 프로젝트 파일 저장 테스트는 프로세스 종료 전/후 commit, 첨부 손상·새 형식 버전·충돌 파일 보존, 별도 owner 잠금, 상속된 lease handle의 명시 닫기, 원본 위치 소실 후 메모리 CRDT 사본 보존을 검사한다.
- Electron E2E의 native 대화상자는 선택 결과를 stub했다. 실제 편집 화면·한글 입력·디스크·Rust owner·CLI와 프로세스 수명은 실제 경로다. 수동 native picker 조작·OS 파일 연결 설치는 별도 인수다.

**남은 범위:** Linux/Windows 실제 파일·GUI·권한/잠금 검사, 패키지 설치와 OS 연결, 대규모 성능·디스크 full/전원 차단·모든 IME/다중 창 조합, 기존 데이터 이행의 모든 종류/확장/다중 폴더와 팀 사본 참조 인수, 별도 Linux 셀프호스팅 재설치/복원. 현재 호스트 Docker daemon은 실행 중이지 않아 Linux 컨테이너 인수를 실행하지 못했다. 자동 형식 migration과 orphan 첨부 정리는 제공하지 않는다. 일부 경로의 성공으로 LPF 전체를 완료 처리하지 않는다.

## 커밋 대상만 분리한 추가 확인

기존 HTML 프리뷰 개선과 Unity 기획은 제외하고, 이 기능에 필요한 좌측 탐색 UI를 포함한 index를 별도 폴더로 펼쳤다. 그 버전에서 production 웹 빌드·웹 465개·데스크톱 66개·Electron 실제 10개 경로를 다시 통과했다. Rust 소스는 앞서 검사한 소스와 같으며 기존 debug binary를 사용했고 의존성/cache만 공유했다. 프로필·자료·웹 산출물은 분리했다. 최초 475/67 수치는 HTML 변경을 포함했던 당시 dirty 작업 트리의 기록이며 커밋 대상 재검사의 수치와 구분한다. [분리 검사 결과](../../screenshots/local-project-files-2026-11-14/commit-scope-result.json).
