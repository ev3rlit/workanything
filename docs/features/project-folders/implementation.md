# 프로젝트 폴더 연결 구현과 인수

2026-11-01. [기능 계약](README.md)·[남은 인수](TODO.md). Electron 개인 프로젝트 경로를 구현했다. 전체 PF 항목과 플랫폼·협업 완료를 뜻하지 않는다.

## 구현 계약

좌측 탐색 변경은 `task lint:web`, `task build:web`, `task docs:check`와 변경 파일 포맷 검사를 통과했다. E2E·브라우저 화면 검증은 실행하지 않았으며 실제 레이아웃 인수는 TODO에 남긴다.

2026-11-01 좌측 탐색 후속: `ProjectFolders`를 다중 루트의 지연 로딩 트리로 바꾸고 `CanvasNavigator`에 폴더·캔버스 검색·하이어라키 아이콘을 배치했다. 홈도 같은 폴더 트리를 사용한다. 선택과 파일 배치를 구분하며 디렉터리 접기 상태를 프로젝트별 로컬 설정에 저장한다. 캔버스 사이드바는 닫기/재열기와 200~420px 너비 조절을 지원한다. 새 파일 입력 중에는 생성 위치를 고정하며, 비연결 폴더 선택 시 다른 루트로 생성하지 않는다. 기존 `FILE_DRAG`와 파일 바인딩·저장 계약을 재사용한다. 타입 검사를 수행했고 사용자 요청에 따라 E2E/브라우저 실행 인수는 하지 않았다. 소스 리뷰에서 발견한 홈의 좁은 화면 overflow와 비연결 루트의 생성 대상 오류는 수정했다.

2026-11-01 후속: Markdown은 기존 `CollaborativeText` 편집기·`MarkdownToolbar`로 통합했다. 내부 문서는 기존 Y.Text/공동 undo, 연결 파일은 로컬 초안/파일 undo 어댑터를 사용한다. 별도 오브젝트 종류를 만들지 않으며 같은 서식 도구에서 위지윅/Raw를 전환한다. CodeMirror Compartment만 재설정하므로 모드 전환 시 편집기·커서·undo 이력을 다시 만들지 않는다. Raw 선택은 현재 보기의 상태이며 공유 본문이나 저장 위치를 변경하지 않는다.

후속 `task test:project-files:e2e`는 `.analysis/project-files/1793516802774/`에서 통과했다. 기존 내부 Markdown과 파일 Markdown의 모드 왕복·동일 편집기 DOM 유지·undo 중간 상태·redo 복원, 저장 후 Raw 유지·원본 바이트와 기존 파일 연결/HTML/재시작 회귀를 확인했다. `task lint:web`와 웹 442개 테스트도 통과했다. [통합 화면](../../screenshots/project-folders-2026-11-01/README.md). 실제 두 사용자·물리 IME·읽기 전용 참여자 화면은 이 인수에 포함하지 않았다.

- 프로젝트별 다중 폴더를 앱 프로필의 `project-files.json`에 저장한다. 폴더 식별자·실제 경로·파일 바인딩·초안·직전 저장 원본은 장치별 정보다. 사용자에게는 폴더 이름과 위치 툴팁으로 구분한다.
- 캔버스 오브젝트에는 `data.localFileId`만 기록한다. 본문과 실제 경로를 공유 문서에 복제하지 않는다. 툴바 생성의 기존 저장 방식은 유지한다. 새 파일 생성과 캔버스 배치는 별개다.
- 폴더 탐색의 파일 드래그 또는 배치 버튼으로 연결한다. 같은 프로젝트의 같은 파일은 하나의 로컬 바인딩과 편집 상태를 공유하고 배치는 독립적이다.
- 파일 본문은 CodeMirror에서 편집한다. Markdown 보기·텍스트·코드·Mermaid 소스/다이어그램·이미지·HTML 소스/미리보기를 연결한다. 코드 오브젝트의 선택 언어, 연결 파일/IDE의 파일명, Markdown 코드 블록의 언어 표식을 공통 언어 목록으로 해석해 구문 강조한다. 알 수 없는 언어는 일반 텍스트로 유지한다.
- 입력이 750ms 멈추면 원본에 자동 저장한다. 저장 버튼 또는 ⌘/Ctrl+S는 대기 중인 저장을 즉시 실행한다. IME 조합 중에는 자동 저장을 보류한다. 저장 중 추가 입력도 별도 초안으로 보존해 이어서 저장하며 자신의 저장으로 편집기·undo를 재생성하지 않는다. 초안은 로컬 프로필에 보관한다. 원본을 1.5초 간격으로 읽어 외부 변경을 반영하며, 화면에서 구독이 없어지면 해당 파일의 폴링을 해제한다. 파일 시스템 watcher는 사용하지 않는다.
- 외부 변경과 초안이 겹치면 저장을 막고 원본 비교·초안 다운로드·명시적인 새 기준 선택을 제공한다. 원본 교체 전 내용 해시와 파일 식별자를 확인한다. 임시 파일의 전체 쓰기·sync 후 교체하고 이전 원본도 로컬에 남긴다. 외부 프로세스와의 최종 검사/rename 사이까지 배타적으로 잠그는 파일시스템 CAS는 아니며, 협력하지 않는 프로세스와의 완전한 원자적 동시 편집을 보장하지 않는다.
- 폴더 해제는 접근을 멈추며 파일을 삭제하지 않는다. 바인딩을 남겨 원래 폴더 재추가 또는 명시적 재연결로 복구한다. 폴더가 끊겨도 초안 저장·복구는 유지한다. 개별 파일의 자동 rename 추적은 제공하지 않는다.
- 경로 이탈·심볼릭 링크·바이너리 텍스트 편집을 거부한다. 파일당 8 MB, HTML 자원 64개/전달 크기 합계 24 MB로 제한한다. UTF-8을 사용하며 잘못된 인코딩을 변환해서 저장하지 않는다.
- HTML은 사용자가 실행하며 폴더 내부의 상대 CSS·JS·이미지·폰트를 data URL/인라인 CSS로 묶는다. sandbox와 CSP로 네트워크·상위 탐색·임의 프레임을 제한한다. 일반 외부 스크립트는 지원하나 상대 ES module 그래프·동적 fetch·조건부 CSS import는 지원하지 않는다. Markdown 상대 이미지는 같은 폴더 접근 계약을 사용한다.
- 팀 문서에서는 로컬 파일 renderer를 열지 않는다. 현재 명시 공유/내보내기는 파일 본문을 포함하지 않는 참조로 남는다. 내부 사본으로 전환하거나 팀의 같은 원본을 공동 편집하는 기능은 미구현이다. 브라우저에는 데스크톱 사용 안내를 표시하고 사본을 실제 파일 연결로 취급하지 않는다.

## 구현 위치와 실행 명령

- [로컬 파일 저장·접근](../../../apps/desktop/project-files.cjs), [제한된 IPC](../../../apps/desktop/personal-preload.cjs), [Electron 등록](../../../apps/desktop/main.cjs).
- [폴더 탐색](../../../apps/web/src/ProjectFolders.tsx), [원본 편집과 초안](../../../apps/web/src/LinkedFile.tsx), [HTML 상대 자원](../../../apps/web/src/linkedFilePreview.ts), [캔버스 연결](../../../apps/web/src/CanvasView.tsx).
- `task test:project-files`: 임시 디스크를 사용하는 저장·충돌·경로·실패 복구 테스트.
- `task test:project-files:e2e`: 격리된 앱 프로필과 임시 프로젝트, 실제 Electron·현재 Vite 소스·기존 debug Rust owner로 실행한다. 폴더 선택 대화상자의 반환만 테스트 폴더로 대체한다. 실제 네이티브 선택기 조작을 통과했다고 주장하지 않는다. 근거는 매번 새 `.analysis/project-files/<실행 식별자>/`에 남긴다.

## 검증 경계

자동 저장 후속은 사용자 요청에 따라 E2E를 실행하지 않았다. 분리한 커밋 상태에서 타입 검사와 `projectFileController.test.ts` 5개(입력 debounce/즉시 저장, 감지된 외부 충돌, 저장 시점 충돌과 재시도 억제, 저장 중 추가 입력, IME 보류/복구 초안)를 통과했다. 앱을 다시 열어 복구한 초안은 원본을 자동으로 덮어쓰지 않으며 저장 버튼이나 새 편집으로 이어간다. 앱 종료 직전 대기 중인 변경의 디스크 반영은 여기서 실행 인수하지 않았고 로컬 초안 복구 경로를 유지한다.

커밋 분리 시 원격 릴리즈 변경과 기존 로컬 커밋을 병합한 별도 체크아웃에서 구문 강조 기반과 파일 연결·Markdown 통합을 각각 타입 검사/웹 458개 테스트로 확인했다. 파일 연결 커밋은 데스크톱 64개 테스트와 별도 Electron 실행도 통과했다. 이 실행은 E2E 생략 요청 전에 완료됐으며, 이후 추가한 자동 저장의 E2E 통과 근거가 아니다. 아래 468개/65개 기록은 당시 다른 미커밋 작업도 포함된 기존 체크아웃의 실행 기록이다.

구문 강조 후속은 공통 언어 모듈에 대해 파일명/별칭 감지, Python·Rust·C#·PHP·SQL·JSON 토큰, Markdown 코드 펜스의 LF/CRLF 위치 보존을 추가 검사했다. `task test:web` 64개 파일/468개 테스트와 타입 검사가 통과했다. 실제 Electron `.analysis/project-files/1793517169452/`에서는 Python 위지윅·Raw 코드 토큰 색상, 연결 TypeScript/Rust 강조와 기존 파일 연결·저장·undo·재시작 경로를 확인했다. [화면 근거](../../screenshots/project-folders-2026-11-01/README.md). 새 직접 의존성은 `@codemirror/language-data` 6.5.2(MIT) 하나이며 언어 패키지는 지연 로딩한다. [라이브러리 선택·공식 API](../../design/markdown-inline.md).

새 검증 결과와 화면 근거는 아래에 기록한다. 기존 HTML·IDE 및 다른 작업의 테스트 결과를 이 피처 인수에 재사용하지 않는다. macOS 실행을 Linux/Windows 인수나 패키징된 배포 앱 검증으로 확대하지 않는다.

- `task test:project-files`: 4개 통과. 다중 폴더·한글/CRLF 원본 저장·외부 충돌·새 인스턴스 초안 복구·디스크 교체 실패 시 원본/초안 보존·경로 이탈/심볼릭 링크·다른 프로젝트·삭제·바이너리 거부·외부 교체 저장·상대 자원을 검사했다.
- `task desktop:test`: 65개 통과. 새 파일 테스트를 포함하는 현재 데스크톱 단위 회귀다.
- `task test:web`: 63개 파일, 442개 테스트 통과. 실제 Electron/파일 인수와 구분한다.
- `task lint:web`: TypeScript 검사 통과.
- `task build:web`: TypeScript·production 웹 빌드 통과. 기존 큰 청크·sourcemap/annotation 경고는 남아 있으며 데스크톱 패키지 빌드를 뜻하지 않는다.
- `task docs:check`: UTF-8·로컬 링크·코드 펜스·JSON 검사 통과. 외부 URL/앵커 대상은 검사 범위 밖이다.
- `task test:project-files:e2e`: macOS ARM64 Electron 실행 통과, `.analysis/project-files/1793515030897/`. 파일만 생성·실제 드래그·정확한 한글 원본 바이트 저장·외부 변경·충돌 초안·재열기, HTML 상대 CSS/JS 및 외부 CSS 변경 뒤 실제 표시, 더블 클릭 입력/Escape, 원본을 남기는 배치 삭제/undo, Mermaid·SVG 표시, 같은 Markdown의 두 보기, 코드 파일 CRLF 보존, 저장 완료 후 앱 전체 종료/재실행 복구를 검사했다. [보존 화면](../../screenshots/project-folders-2026-11-01/README.md).

HTML 화면은 빈 `srcDoc` 프레임을 먼저 만들면 이 실행 환경에서 DOM/스크립트는 동작해도 레이아웃이 0으로 남았다. 같은 HTML을 새 프레임에 넣는 비교로 원인을 분리하고, 번들이 준비된 뒤에만 프레임을 생성하도록 수정했다. source key로 매번 프레임을 교체하지 않으며 실제 CSS 갱신 뒤에도 표시·입력을 검사했다. 초기 실패 캡처를 통과 근거로 사용하지 않는다.

혼합 개행과 CR 단독 파일은 변환 손상을 피하기 위해 편집을 거부한다. LF·CRLF는 유지한다. 미등록 언어는 일반 텍스트로 표시한다. 실제 OS IME, 큰 프로젝트 성능, Markdown 상대 이미지 파일만 교체했을 때의 자동 갱신, 상대 JS module 그래프, Linux/Windows 실기, 실제 팀 공유/백업·별도 자체 설치는 잔여 항목이다. 배포 패키지를 만들거나 게시하지 않았다.

## 참고 소스와 적용 차이

기존 레퍼런스의 공통 명령과 undo 경계를 읽기 전용으로 비교했다. 외부 코드를 복사하지 않았다.

- FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`, `crates/engine/src/lib.rs`: UI/CLI의 공통 명령 경계. WorkAnything 배치는 기존 `DocumentSession.add`를 사용하되 파일 쓰기는 공유 문서 명령과 분리한다.
- Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`, `crates/desigma-engine/src/edit.rs`: 이동 중 상태와 undo batch 경계. 파일 본문을 배치 undo에 넣지 않는 데 적용했다.
- OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`, `crates/op-editor-core/src/command.rs`: 입력 생산자와 검증/변경 경계. 파일 접근을 Electron의 제한된 IPC/선택 폴더 바인딩으로 모으되 현재 외부 CLI의 파일 연결 관리 명령까지 구현했다고 주장하지 않는다.

레퍼런스 앱 실행·성능 비교는 수행하지 않았다. 새 범용 의존성은 추가하지 않고 Node fs/crypto, 기존 CodeMirror·Mermaid·PostCSS를 재사용했다.
