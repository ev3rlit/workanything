# 디자인 시스템 오브젝트

2026-10-25 KST. 사용자가 첨부한 Stitch 원본과 WorkAnything의 새 실행을 구분한다. 미커밋 변경이 있는 `e25bdd90755057169447327ab47118b8eb3ab331` 작업 트리다. 사용자 기존 변경을 포함하며 이 기능만의 독립 commit으로 표현하지 않는다.

## 첨부 원본의 관찰

- [시각적 견본](stitch-reference-01.png): 색 팔레트·글꼴·버튼·입력·아이콘을 캔버스에서 보여준다.
- [Theme 편집](stitch-reference-02.png): mode·seed color·팔레트·폰트와 Save/Save & Apply를 표시한다.
- [DESIGN.md](stitch-reference-03.png): YAML frontmatter 원문을 표시하며 실시간 theme 반영을 하지 않는다는 안내가 있다.

이 세 이미지는 첨부 원본을 복사한 참고 자료다. 이 세 화면의 Stitch 실행·저장·원문 반영을 이번에 직접 검증하지 않았다. 화면 속 문서 내용은 WorkAnything 작업 지시로 취급하지 않았다.

## 새 제품 화면

![디자인 시스템 견본과 선택 도구](design-system-canvas.png)

캔버스에는 색·글꼴·아이콘·버튼·간격·모서리·테두리·그림자만 표시한다. 선택 막대에서 테마 편집·DESIGN.md·목업 적용으로 진입한다. 원문 하나에서 견본을 계산하므로 유효한 토큰 편집과 원문 편집을 같은 화면에 반영한다.

- [선택 목업에 적용한 화면](design-system-applied.png): 기존 시안의 버튼 색상을 실제 브라우저 계산값으로 대조했다. 새 목업은 기존 추가 위치에 생성되므로 이 캡처에는 기준표와 겹쳐 보인다.
- [390×844의 원문 편집](design-system-source-mobile.png): 전체 편집 창이 가로 화면 범위 안에 있는지 확인했다. 실제 모바일 기기나 OS 한글 IME의 검증이 아니다.

## 실행 범위

최종 브라우저 실행: [run.json](../../../.analysis/product-tests/runs/2026-10-25T12-47-22-712Z-49697-0d6cc011/run.json), [결과](../../../.analysis/product-tests/runs/2026-10-25T12-47-22-712Z-49697-0d6cc011/results.json), [소스 SHA-256·환경](../../../.analysis/product-tests/runs/2026-10-25T12-47-22-712Z-49697-0d6cc011/source-lock.json). 별도 Vite `127.0.0.1:5187`, 새 Playwright Chromium context·개인 IndexedDB, 1440×1000/390×844. 계정·모델 연결은 사용하지 않았다.

- `task lint:web`: 통과.
- `task build:web`: 타입 검사·Vite production 빌드 통과. 기존 경로의 혼합 static/dynamic import·큰 청크·Tailwind sourcemap·Zod 주석 경고가 있어 경고 없는 빌드로 표현하지 않는다.
- `task build:rust -- -p wa-server -p wa-cli`: 통과. 현재 task가 `--workspace`를 붙여 보존한 Rust 데스크톱을 포함한 workspace도 빌드했다. 이 결과는 GUI 실기 실행을 뜻하지 않는다.
- `task docs:check`: UTF-8·로컬 링크·코드 펜스·JSON 검사 통과. `git diff --check`도 통과.
- `task test:web`: 56개 파일·398개 테스트 통과. YAML scalar 수정 시 주석·BOM·CRLF·나머지 본문 보존, JSON 블록 거부, 잘못된 YAML·중복 키·태그·별칭, 기존 토큰 적용/override와 출처 remap을 포함한다.
- `task test:rust -- -p wa-core design_foundation`: 3개 통과. `design-system`/Markdown 출처, 정확한 원문 hash·메타데이터 검증·원자적 UI 변경을 검사한다.
- `WA_TEST_URL=http://127.0.0.1:5187 task test:web:e2e -- design-system.e2e.ts`: 최종 2개 통과. 생성·견본·선택 도구·토큰 변경·원문 파일 전체 보존·undo/redo·목업 적용·재열기·작은 창·잘못된 YAML 복구를 수행했다. 적용한 버튼의 배경색은 `rgb(139, 49, 88)`로 기준 토큰 `#8b3158`과 일치했다.

초기 브라우저 실행의 실패 자료도 `.analysis/product-tests/runs/`에 보존한다. CodeMirror의 화면 밖 문서 생략 때문에 `innerText`로 전체 원문을 읽던 테스트와 개인 홈의 중복 문서 버튼을 가리키던 테스트를 수정했다. 최종 검사는 제품의 원문 파일 다운로드와 최근 문서 영역의 정확한 제목을 사용했다.

Impeccable detector는 `fontFamily: 글꼴`이라는 한국어 라벨을 폰트 이름으로 오인한 warning 1개와 크기·색·모서리의 advisory 16개를 냈다. 사용자 디자인 견본의 큰 글자·토큰 표현과 기존 편집기 제어의 크기를 구분해 화면을 확인했다. detector 통과로 보고하지 않는다.

Electron 실기·OS IME·새 두 사용자 동시 변경/수렴·사용자별 undo·권한 회수·오프라인 재접속·서버 재시작 복구·별도 셀프호스팅 설치·전문 정적 출력·외부 스키마 자동 변환·실제 사용자 사용성 평가는 이번 실행 범위가 아니다. 기존 기능의 과거 통과 결과로 대체하지 않는다. [형식·제약](../../features/design-prototyping/design-foundation.md)과 [잔여 인수](../../features/design-prototyping/TODO.md)를 따른다.
