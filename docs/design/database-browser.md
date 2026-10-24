# SQL 실행과 테이블 탐색의 분리

2026-10-23 사용자 요청에 따라 추가 메뉴를 **DB SQL 실행**과 **DB 테이블 탐색**으로 나눴다. 기존 SQL 오브젝트의 데이터·위치·결과는 바꾸지 않는다. 두 오브젝트는 같은 캔버스에 함께 배치하고 각각 연결할 수 있다.

테이블 탐색은 연결 후 스키마별 테이블·뷰를 보여 주고, 목록을 클릭하면 곧바로 데이터를 읽는다. 검색, 컬럼 타입·NULL 허용 정보, 헤더 정렬, 포함값 필터, 이전/다음 100행과 목록 새로고침을 제공한다. 테이블을 바꾸면 이전 테이블의 정렬·필터를 초기화하며 늦게 도착한 이전 응답으로 현재 표를 덮어쓰지 않는다. 컬럼 구조 화면에는 행 페이지 동작을 표시하지 않는다.

800×520 기본 배치에서는 목록과 내용을 좌우로, 좁아진 500px 오브젝트에서는 위아래로 배치한다. 검색과 새로고침은 테이블 목록 스크롤과 분리해 계속 접근할 수 있다. 기존 SQL 입력·실행 화면은 탐색 오브젝트에 중복 표시하지 않는다.

문서 형식은 기존 `kind: database`를 재사용하고 탐색 오브젝트만 `data.databaseView: tables`로 구분한다. 서버·CLI·Rust 앱을 재작성하지 않고 기존 연결·catalog·columns·rows API를 재사용한다. 연결·비밀번호는 각 오브젝트의 기기 전용 상태이며 문서에 넣지 않는다. 탐색 결과는 기본적으로 개인 화면에만 표시하고 명시적으로 결과를 고정했을 때 테이블 이름과 표를 저장한다. 저장한 결과와 오브젝트 종류는 재열기해도 복원되지만 DB에 자동으로 재접속하지 않는다. SQL 오브젝트의 개인 결과 자동 저장은 [기존 SQL 동작](database-canvas.md)을 유지한다.

## 검증

- 웹 141 tests, TypeScript·production 빌드, 새 macOS ARM64 패키징 통과. 최종 manifest는 `apps/desktop/dist/2026-10-23T14-51-56-728Z-400808cf/desktop-build.json`이다.
- `WA_DB_BUILD=<manifest> task verify:database-browser`: [실제 패키지 8단계 통과](../screenshots/database-browser-2026-10-23/report.json). PostgreSQL의 고유 임시 schema에 105행 테이블·2행 테이블·뷰를 만들어 검색/클릭·100/5행 페이지·정렬/필터·컬럼 정보·빠른 테이블 전환·뷰·목록 새로고침·빈 결과·500px 배치·두 오브젝트 공존·비밀정보 미저장·재열기를 확인했다. 임시 schema는 종료 후 제거했고 기존 `public.tasks`는 수정하지 않았다.
- 같은 최종 패키지의 `task verify:database-canvas`: [SQL 경로 8단계 회귀 통과](../screenshots/database-browser-2026-10-23/sql-regression.json). 직접 실행·오류·취소·오프스크린 연결 유지·저장·재열기를 다시 확인했다.
- [기본 탐색 화면](../screenshots/database-browser-2026-10-23/browser.png), [컬럼 구조](../screenshots/database-browser-2026-10-23/columns.png), [500px 탐색 화면](../screenshots/database-browser-2026-10-23/narrow-browser.png)을 실제 실행에서 확인했다. 첫 작은 화면 확인 뒤 검색 영역을 스크롤 목록과 분리하고 다시 검증했다.
- 디자인 검사에는 기존 DB 표와 같은 12px 크기 및 기존 고급 화면의 색에 대한 권고가 남았다. 새 UI의 구조적 오류나 무경고 전체 디자인 검사로 과장하지 않는다.

실기 범위는 macOS의 격리된 개인 프로필이다. 이번 변경으로 다인 협업·다른 OS 전체를 새로 검증했다고 주장하지 않는다. 앱을 정상 종료하고 `task desktop:run`으로 새 패키지를 열면 추가 메뉴에서 두 종류를 선택할 수 있다.
