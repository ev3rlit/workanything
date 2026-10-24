# 오브젝트 후보와 현재 React 표현 대조

확인일: 2026-10-23. [노드 카탈로그](canvas-node-catalog.md)의 51개 콘텐츠 후보를 현재 `CanvasView.kinds`, `content.tsx`, `dataObjects.ts`, `DesignPanel`, `RuntimePanel`, `BrowserPanel`, `NativeWindowPanel`, `AgentPanel`, `PresentationView`와 대조했다. 소스/fixture의 대응표이며 후보별 전체 기능의 실행 통과표가 아니다. 전용 kind가 없는 후보를 누락으로 숨기거나 새 구현으로 확정하지 않는다.

| 후보 | 현재 표현/진입 | 범위와 이번 평가 경계 |
| --- | --- | --- |
| P01 기능 브리프 | markdown | 문서 본문 |
| P02 기획서·PRD | markdown | 문단별 anchor는 이번 평가에 없음 |
| P03 사용자 스토리·인수 조건 | markdown, decision | 인수 조건을 본문/검토로 표현; 전용 시나리오 kind 없음 |
| P04 회의록·결정 기록 | markdown, decision | 결정 상태·의견은 decision/review |
| P05 작업 체크리스트 | markdown, board | 전용 대화형 체크리스트 kind 없음 |
| P06 용어집·도메인 규칙 | markdown | 전용 용어집 kind 없음 |
| P07 메모·포스트잇 | sticky | 현재 전용 포스트잇 |
| U01 시안 이미지·스크린샷 | image | crop·좌표 의견 별도 UI |
| U02 와이어프레임 | frame, shape, text, connector | 정적 편집 요소의 조합 |
| U03 편집 가능한 UI 시안 | frame, component, instance, slot, path, icon | 정적 디자인; 원본 React 이벤트와 동일한 실행을 뜻하지 않음 |
| U04 디자인 시스템·토큰 | variable, theme, font, library | 관리 패널·참조 오브젝트, 독립 카드 아님 |
| U05 클릭 프로토타입·사용자 흐름 | image, mermaid, preview | 전용 클릭 프로토타입 kind 없음; preview 성공 경로 미평가 |
| U06 시안·구현 비교 | image, preview | 전용 비교 kind 없음; live 비교 미평가 |
| C01 코드 블록 | code | 원문·소스 참조 |
| C02 소스 파일·심볼 뷰 | code, workspace | 참조/기기 연결; 전용 심볼 kind 없음 |
| C03 diff·패치 뷰 | git | diff/행 의견; 기기 실행 성공 미평가 |
| C04 파일 트리·모듈 탐색 | workspace | 전용 모듈 탐색 kind 없음; 기기 연결 경로 미평가 |
| C05 실행 가능한 코드 예제 | code | CodeExecutionPanel; 실제 실행 성공 미평가 |
| W01 저장소·checkout 카드 | workspace | 기기 연결 미연결 화면 |
| W02 Git worktree 카드 | workspace | worktree는 기기 binding; 별도 kind 없음 |
| W03 브랜치·커밋 비교 | git | 기기 live/공유 snapshot; 실행 성공 미평가 |
| W04 실행 프리뷰 | preview | 개인 source preview; 실제 host 성공 미평가 |
| W05 터미널·PTY 세션 | terminal | 실행 host·입력 담당; 실제 host 성공 미평가 |
| W06 빌드·작업 실행 카드 | workspace, terminal | 전용 build/task kind 없음; 실제 프로세스 실행 미평가 |
| D01 시퀀스 다이어그램 | mermaid | sequenceDiagram fixture |
| D02 흐름도·업무 플로우 | mermaid, shape, connector | flowchart 및 직접 도형 연결 |
| D03 ERD·데이터 관계도 | mermaid | erDiagram fixture; DB 자동 수집 미평가 |
| D04 시스템·배포 아키텍처 | mermaid, image | architecture-beta fixture; live 관측 미평가 |
| D05 상태 전이도 | mermaid | stateDiagram-v2 fixture |
| D06 마인드맵·의존 관계도 | mermaid | mindmap fixture; 가지 직접 조작 미평가 |
| A01 OpenAPI·Swagger 탐색 | openapi | OpenAPI3 JSON 탐색; YAML/원격 ref 일반 호환 선언 없음 |
| A02 API 요청 실행기 | request | 공유 템플릿·개인 인증/실행; 성공 실행 미평가 |
| A03 JSON·응답 비교 뷰 | json | 트리·원문·두 응답 비교 |
| A04 표·CSV·샘플 데이터 | table | 대화형 셀·정렬/필터 |
| A05 SQL 질의·결과 | database | SQLite/MySQL/PostgreSQL 실제 연결은 이번 평가 미실행 |
| A06 JSON Schema·이벤트 계약 | jsonschema, json | Schema 연결 검증; 모든 규격 준수 선언 없음 |
| Q01 검토 의견·이슈 카드 | data.review, decision | 부모 오브젝트 의견·해결 상태; 전용 thread/reply kind 없음 |
| Q02 테스트 시나리오·재현 절차 | markdown, image, preview; bug 템플릿 | 재현 결과의 조합; 자동 재현 실행 미평가 |
| Q03 테스트·CI 결과 | workspace, code | 전용 test/CI kind 없음; CI 수집 동작 미평가 |
| Q04 로그 스트림 | code, terminal | 전용 로그 stream kind 없음; 실제 수집/입력 미평가 |
| Q05 메트릭·트레이스 | image, preview | 전용 metric/trace kind 없음; 관측 서비스 연결 미평가 |
| H01 작업 보드·담당 카드 | board | 열·카드·담당자·참조 |
| H02 에이전트 대화·요청 | AgentPanel, markdown, code | 에이전트 요청은 패널/산출물; 전용 대화 오브젝트 kind 없음 |
| H03 에이전트 실행·산출물 카드 | workspace, code, markdown | 전용 agent 실행 kind 없음; agent 실행 성공 미평가 |
| H04 의사결정·투표 | decision, data.review | 의사결정·투표 |
| H05 진행 순서·발표 안내 | PresentationView, canvas-info | 관리/발표 UI와 기존 오브젝트 참조; 독립 카드 아님 |
| X01 웹페이지·외부 도구 뷰 | browser, preview | host 화면/입력; 성공 연결 미평가 |
| X02 공유 브라우저 세션 | browser | 공유 세션·입력 담당; 실제 host 성공 미평가 |
| X03 PDF·첨부 문서 | pdf | 페이지 렌더·페이지 의견; PDF 스크립트 실행 없음 |
| X04 영상·오디오·녹화 | video, audio | 개인 재생·시간 anchor; 동시 재생 세션은 별도 |
| X05 외부 OS 앱 창 | native-window | Linux X11 host; macOS의 일반 창 제어 성공으로 해석하지 않음 |

카탈로그의 공통 제목·도형·펜·연결선·섹션·이모지는 각각 text·shape·path·connector·section·emoji에 대응한다. 이 목록은 35종 집계와 별개의 후보 대조다. core html/svg/ink와 legacy group/comment/vote는 현재 팔레트 생성 종류로 세지 않으며, 평가 fixture의 OBJ-C01에서 원문 보존을 확인한다.
