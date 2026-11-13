# 로컬 프로젝트 파일 — 실제 Electron 화면과 실행

2026-11-14. [구현 기록](../../features/local-project-files/implementation.md)·[남은 인수](../../features/local-project-files/TODO.md). macOS ARM64, production 웹을 개발 Electron host에서 실행한 근거다. 실제 사용자 자료 대신 격리 프로필·임시 폴더·실제 Rust owner와 CLI를 사용했다.

## 화면

| 화면 | 확인한 범위 |
| --- | --- |
| [프로젝트 목록](projects-desktop.png) | 이름·위치·최근 열기·파일 메뉴. 캔버스 목록과 구분 |
| [프로젝트 추가](project-add.png) | 새 파일/기존 폴더/기존 파일 열기와 필요한 폴더 생성 설명 |
| [390px 프로젝트 목록](projects-narrow.png) | 제목·추가·검색·파일 이름/위치·작업 메뉴 유지, 가로 넘침 없음 |
| [프로젝트 안의 캔버스](canvases-desktop.png) | 연결 폴더, 직접 캔버스 생성·선택형 템플릿·프로젝트 작업 메뉴 |
| [읽기 전용 프로젝트](readonly-project.png) | 상태 표시, 생성/템플릿 비활성화, 세 캔버스 보존 |

원본 캡처는 `.analysis/local-project-files/1794592810660/`에 보존한다. [결과·이미지 해시·바이너리/웹 빌드 식별](result.json)은 캡처 5장과 실제 9개 실행 경로를 기록한다. 후속 [기존 자료 이행](migration-result.json)과 최종 [CLI 실제 수정·이행 포함 10개 경로](cli-edit-migration-result.json)는 같은 제품 빌드에서 테스트 범위를 확장한 결과다. 실제 picker 창의 선택 결과는 stub했고, 수동 native picker 조작을 통과했다고 표시하지 않는다.

프로젝트 홈은 기존 흰 본문·청색 주요 동작·회색 구분선·Lucide 아이콘과 포커스를 유지한다. 파일은 이름/위치를 가진 목록, 캔버스는 기존 썸네일 그리드를 사용한다. 기존 DESIGN.md 및 .impeccable 파일은 갱신하지 않았다.

## 실제 실행

`task test:local-projects:e2e`는 debug Rust 서버/CLI와 production 웹을 빌드한 뒤 격리 Electron을 실행한다. 같은 빌드에서 선택자/추가 상태를 확인하는 재실행은 `task test:local-projects:ui`다.

1. native 생성 취소 후 파일/최근 항목을 생성하지 않는다.
2. 새 파일 → 실제 포스트잇 한글 입력 → 저장, 세 캔버스와 첨부를 유지한다.
3. 다른 이름으로 저장한 사본은 내부 ID를 보존하면서 독립 편집한다.
4. 실제 CLI가 같은 owner/파일의 내용을 조회하고 수정한다. 같은 내부 ID를 가진 사본이 변경되지 않음을 확인한다.
5. 기존 폴더에서 최초 생성하고 다시 선택하면 기존 프로젝트를 연다.
6. 앱 종료 후 내장 sibling 서버가 있는 CLI가 headless owner를 시작·조회·정리한다.
7. 닫힌 `.wa` 하나를 옮겨 새 프로필에서 열어 캔버스 3개·CRDT·첨부를 복원한다. 논리 연결은 미연결 상태이고 경로 접근 승인을 이식하지 않는다.
8. root/overview 메뉴 Escape 후 포커스를 복원하고, 캔버스가 없는 프로젝트에서 직접 생성 경로와 불필요한 안내 제거를 확인한다.
9. 템플릿을 펼쳤던 상태에서 읽기 전용 파일로 전환하면 펼침 상태를 초기화하고 생성 제어를 비활성화한다.
10. 기존 내부 프로젝트의 두 캔버스·원문·첨부를 새 파일로 이행한다. 원본 프로젝트와 무관한 별도 프로젝트/캔버스가 보존됨을 실제 디스크 owner로 확인한다.

마지막 실행의 page error는 0개다. 이 결과가 모든 종류/IME·대규모 자료·모든 권한/파일 시스템을 인수했다는 의미는 아니다.

## 검사와 독립 리뷰

- 서버 전체: 108 통과, opt-in Chromium 1개 기본 제외. 로그 `.analysis/local-project-final-server.log`.
- 웹: 475 통과. 로그 `.analysis/local-project-final-web.log`. production 빌드에서 기존 Rollup 주석·sourcemap·chunk 경고는 남아 있다.
- 데스크톱: 67 통과. 로그 `.analysis/local-project-desktop-tests.log`.
- CLI: unit 16·integration 13·streaming/provider 5 통과. 로그 `.analysis/local-project-cli-tests.log`. 실제 모델 구독이나 유료 API를 호출한 검사는 아니다.
- `task rust:lint:package -- -p wa-server -p wa-cli`: all-targets Clippy, 경고를 오류로 처리하여 통과. 로그 `.analysis/local-project-clippy.log`.
- 기존 실제 서버/두 client/CLI 협업·권한·복구·백업 회귀: `.analysis/product-runs/2026-11-13T17-51-15-798Z-4295d220/e2e.json`. 별도 Linux 설치/두 물리 기기 GUI 실행으로 일반화하지 않는다.
- Impeccable detector는 한 번 실행했고 구조적 항목 없이 크기·모서리·선택 색의 advisory를 기록했다. 기존 홈 제목/본문 크기와 국소 값이며 전역 토큰을 임의로 승격하지 않았다.
- 독립 UI 리뷰의 최초 지적 3건(메뉴 Escape/포커스, 읽기 전용 템플릿, 이전 빈 상태 문구)을 수정했다. 새 소스·5개 캡처·상태 E2E를 확인한 **지적 목록 재검토 판정은 `ship`, 3건 모두 resolved**다. 전체 제품/백엔드의 신규 전면 리뷰 판정으로 확대하지 않는다.
- 별도 documenter가 기존 시각 기준과 5개 캡처를 비교했으며 전역 시각 체계 변경이 불필요하다고 판단했다. 파일은 수정하지 않았다.

현재 dirty worktree에는 기존 사용자 수정이 포함된다. 원본 자료/기존 프로필을 변환하거나 삭제하지 않았고 이 캡처와 실행 기록을 만들 때 commit·push·배포를 하지 않았다. Linux/Windows GUI·배포 패키지 설치/OS 파일 연결·전원 차단·대규모 성능·전체 확장/팀 사본 인수는 TODO에 남긴다.

## 커밋 범위 분리 검사

[추가 결과](commit-scope-result.json)는 HTML/Unity 작업을 제외한 index만 별도 폴더에 펼쳐 production 빌드·웹 465개·데스크톱 66개·동일 Electron 10개 경로를 다시 검사한 근거다. 기존 좌측 탐색은 기능 의존성으로 포함했다. 위 475/67 수치를 이 분리된 소스의 테스트 수로 재사용하지 않는다.
