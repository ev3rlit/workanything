# WorkAnything Agent Skill 배포

대표 스킬은 로컬 `.wa` 단일 프로젝트 파일도 지원한다. 파일 하나의 여러 캔버스를 조회·편집하고, 요청된 새 파일은 owner를 통해 생성한다. `--project-file` 고정, GUI가 닫혔을 때의 sibling 서버/기존 인증 조건, 외부 연결 원본과 내부 첨부의 차이는 설치 패키지 안의 [파일 절차](../../skills/workanything/references/project-files.md)에 포함한다.

대표 스킬은 `skills/workanything/SKILL.md`와 그 안의 `references/`로 제공한다. 외부 에이전트가 데스크톱 개인 owner에 연결하고 캔버스·UI 시안·관리형 파일을 다루는 절차다. 소스 checkout·Task 설치를 사용 절차의 전제로 삼지 않는다. 앱/CLI 설치는 [별도 안내](install-cli.md)를 따른다.

## GitHub 주소로 설치

```sh
npx skills add https://github.com/ev3rlit/workanything --skill workanything -g
```

Codex만 대상으로 비대화식 설치하려면:

```sh
npx skills add https://github.com/ev3rlit/workanything --skill workanything -g --agent codex --yes
```

프로젝트별 설치는 `-g`를 생략한다. `--list`로 설치 가능한 스킬을 먼저 확인할 수 있고, 복사 설치가 필요하면 `--copy`를 추가한다. 이 스킬 하나에 데스크톱 연결·문서 변경·선택 UI 피드백·관리형 IDE와 실행 경계 안내가 들어 있다. 설치 시 다른 여섯 스킬을 함께 설치할 필요는 없다.

**저장소는 현재 비공개다.** GitHub 주소 설치에는 해당 저장소에 대한 기존 Git 접근 권한이 필요하며, 익명 다운로드가 된다고 안내하지 않는다. 별도의 앱 로그인·GitHub 인증 설치기·public 저장소를 이번 변경에서 만들지 않는다. 이미 checkout한 저장소에서는 다음 명령으로 설치할 수 있다.

```sh
npx skills add ./skills/workanything --skill workanything -g
```

`npx skills`는 Node/npm이 필요하다. 이 작업에서 확인한 skills CLI 1.7.4는 Node 22.20 이상을 요구한다. WorkAnything 앱/CLI 자체의 설치·실행 요구와 구분한다. 앱 개발 runtime의 고정 Node 22.16을 이 도구 때문에 변경하지 않는다.

설치한 에이전트에서 “WorkAnything에 이번 기능의 인수 조건을 정리해 줘”, “WorkAnything에서 선택한 시안 버튼의 문구를 바꿔 줘”처럼 요청한다. 첫 연결에는 앱의 **개인 작업의 CLI 명령 복사**를 사용하며, 비밀 키 파일 내용은 채팅에 붙이지 않는다. 스킬 설치가 CLI 실행 파일·프로세스 실행 권한·팀 문서 접근 권한을 함께 부여하지 않는다.

## 저장소 안 구조와 기존 스킬

`workanything`의 상대 참조는 해당 스킬 폴더 안에서만 해결된다. `npx skills`가 폴더 하나를 복사해도 연결·수정 절차를 읽을 수 있다. `agents/openai.yaml`, plugin manifest, npm 배포 패키지는 이 설치 구조의 필수 요소가 아니다.

기존 `plan-feature`, `review-frame`, `link-workspace`, `design-ui`, `edit-ide-files`, `propose-changes`는 저장소 문서와 연동되는 기존 절차로 이름·본문을 보존한다. 일반 앱 사용자에게는 이 문서의 `--skill workanything` 명령을 제공한다. 전체 저장소의 모든 스킬 설치를 기본 명령으로 안내하지 않는다.

`wa skill register/list/show/remove`는 WorkAnything 장치 설정에 원문을 등록하는 별도 기능이다. 이것만으로 Codex·Claude Code 등 외부 에이전트의 skill 발견 경로가 바뀌지는 않는다.

## 팩은 선택 사항

`skills/<이름>/SKILL.md`를 제공하면 skills CLI가 직접 탐색하므로 팩 등록은 필수가 아니다. 여러 저장소·파일의 스킬을 묶어 하나의 공유 링크로 관리할 때 skills.sh Pack을 선택할 수 있다.

현재 공식 Pack은 Vercel 계정/팀으로 만들고 `npx skills add https://skills.sh/p/<pack-id>`로 설치한다. Pack은 unlisted이며 접근 제어가 없다. 링크를 아는 사람은 내용을 보고 설치할 수 있으므로 저장소가 비공개라는 사실만으로 Pack의 접근이 제한되지는 않는다. 이번 작업에서는 Pack 등록이나 외부 서비스로의 스킬 업로드를 하지 않는다.

## 검사 범위

2026-11-15 `.wa` 안내 갱신에서는 스킬 형식 검사와 `task skills:check`의 6개 파일 탐색·격리 복사 설치·패키지 내부 참조 검사를 통과했다. Node 24.18을 해당 명령에만 지정했고 앱의 기본 Node 22.16은 바꾸지 않았다. 실제 release CLI로 격리 자료의 새 프로젝트 생성·캔버스 조회·공통 apply/재조회, 같은 ID를 가진 사본의 독립 편집과 GUI 없는 owner 시작을 확인했다(`.analysis/skill-project-file-check/1794673591871/result.json`). 현재 Codex 전역 설치본도 원본을 백업한 뒤 갱신했다. 이 결과를 모델 자동 선택 품질·실제 앱 화면·다인 협업의 새 검증으로 취급하지 않는다.

Node 22.20 이상에서 `task skills:check`를 실행한다. 고정된 skills CLI 1.7.4를 npm exec로 받아(최초 네트워크) 임시 프로젝트에 실제로 탐색·복사 설치한다. 사용자 전역 skill 폴더는 바꾸지 않는다. 본문과 모든 참고 파일의 바이트 일치, symlink 없는 복사, 설치 폴더 안 상대 참조의 존재와 경계를 검사한다. 검사 중 telemetry를 끈다.

이 검사는 배포 구조와 실제 installer 동작을 확인한다. 모델의 자동 선택 품질, 실제 앱 입력·화면·공동 편집 수행이나 모든 에이전트의 UI를 통과했다는 의미는 아니다. 실제 GitHub 주소의 탐색/설치는 별도 실행 결과로 구분한다.

자료: [Skills 작성·탐색 형식](https://github.com/vercel-labs/skills/blob/main/docs/creating-skills.md), [add 명령과 비공개 저장소](https://github.com/vercel-labs/skills/blob/main/docs/commands.md), [Pack과 공유 범위](https://www.skills.sh/docs/packs). OpenPencil 고정 commit `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-ai-skills/src/frontmatter.rs`·`build.rs`에서 metadata와 본문, 임베딩 재빌드 경계를 읽기 전용으로 비교했다. WorkAnything의 기존 런타임 스킬 로더는 변경하지 않았고 외부 소스는 복사하지 않았다.
