# 프로젝트 폴더·연결 파일 화면

구문 강조 후속은 `.analysis/project-files/1793517169452/`에서 확인했다: [위지윅의 Python 코드 블록](markdown-highlight.png), [연결된 Rust 파일과 HTML 소스](code-highlight.png). Electron에서 위지윅/Raw Python 키워드와 연결 TypeScript/Rust의 토큰 표시·실제 색상, 원문 저장·undo·재시작을 검사했다. 모든 언어의 화면을 실행했다는 뜻은 아니다.

Markdown 통합 후속 화면은 `.analysis/project-files/1793516802774/`에서 추가했다: [기존 내부 Markdown 위지윅](markdown-internal.png), [같은 편집기의 파일 Raw 모드](markdown-raw.png). 두 저장 방식에서 모드 왕복 후 편집기 DOM 유지·실제 undo 중간 상태·redo 복원, 파일 저장 후 Raw 모드 유지와 정확한 원문 바이트를 확인했다. 아래 최초 파일 연결 화면과 실행 시점을 구분한다.

2026-11-01, macOS ARM64 실제 Electron 개발 실행. 사용자 프로필과 분리한 `.analysis/project-files/1793515030897/`의 파일·프로필을 사용했다. 네이티브 폴더 선택기의 반환값만 테스트 폴더로 대체했다.

- [데스크톱](desktop.png): 연결 폴더의 HTML과 상대 CSS·JS 실행, 외부 CSS 변경 후 실제 본문 표시. 1440×1000.
- [좁은 화면](narrow.png): 430×900으로 조정한 렌더러에서 폴더 목록·행과 도구의 배치. 실제 모바일/브라우저 파일 접근 검증이 아니다.
- [초안 복구](recovery.png): 원본이 외부에서 바뀐 경우 보존된 초안과 충돌 안내. 정상 저장 문구를 상시 추가하지 않는다.

`task test:project-files:e2e`는 파일 생성 시 배치 수 불변, 실제 드래그, 원본 저장/외부 변경/충돌, 재열기, HTML 표시·입력·Escape, 원본을 남기는 배치 삭제/undo, Mermaid·SVG, 같은 파일 두 보기, 코드 CRLF 보존, 앱 전체 재시작 뒤 복구를 검사한다. 화면에는 이 중 일부 상태만 담겨 있다. [구현·검증 경계](../../features/project-folders/implementation.md)를 함께 읽는다.
