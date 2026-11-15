# Base64 이미지 입력 실행 근거

2026-11-16 KST. [기능·저장 계약](../../features/base64-images.md). 현재 dirty 작업 트리에서 실행했다. 사용자 기존 변경과 모바일/설치 문서 작업은 보존했으며 stage·commit·push·설치·배포하지 않았다.

## 실행 환경과 결과

macOS ARM64, Node 22.16, source Electron + production React 웹, debug `wa-server`/`wa`, loopback HTTP/WebSocket과 격리 프로필을 사용했다. 스킬 검사만 기존 별도 Node 24.18을 지정했으며 앱 runtime은 바꾸지 않았다. [실행 결과와 바이너리/웹/소스 SHA-256](final/result.json), [브라우저 상세 결과](final/browser-result.json)를 보관한다. 검사가 사용한 소스와 현재 파일 해시도 일치함을 확인했다.

| 검사 | 결과와 의미 |
| --- | --- |
| `task test:server` | 112 통과, 기존 실제 Chromium opt-in 1개 ignored. 이미지 형식/손상/바이트/픽셀 제한, 개인/팀 명령·seed, CAS/idempotency, 강제 DB 쓰기 실패 rollback, 원문 이력 미포함, 기존 Base64 읽기/삭제 후 복원 포함 |
| `task test:web` | 70 파일·510 테스트 통과. 기존 HTTP(S)/크롭/치수 회귀, 디코딩/업로드 실패, 중복 참조 정규화, 업로드 중 오브젝트 변경·세션 종료 취소, 일반 safeUrl의 data: 거부 포함 |
| `task test:local-projects` | Rust 파일 저장·복원·읽기 전용·잠금·사본 7개, Electron 파일 정책 2개 통과 |
| `task rust:lint:package -- -p wa-server` | clippy all-targets, warnings 오류 처리 통과 |
| `task lint:web`, `task build:web`, `task build:services` | 타입 검사·production 웹·debug 서버/CLI 빌드 통과. 기존 chunk 크기·sourcemap·Rollup 주석 경고 유지 |
| `task test:base64-images:ui` | 실제 Electron/Chromium 8개 흐름 통과. CLI 3형식 표시, GUI 붙여넣기/손상 거부, 같은 ID 파일 사본 격리, 종료 후 `.wa` 단일 파일 이동·새 프로필 표시, 기존 JPEG 6개 읽기 전용 표시, 브라우저 IndexedDB undo/redo/reload, 팀 두 사용자 수렴/HTTPS 인증 경계, viewer 쓰기 거절 |
| `task e2e` | 기존 실제 서버·CLI·WebSocket 협업 suite 통과. 동시 변경·오프라인 복구·사용자별 undo·권한 회수·서버 강제 종료 복구·정지 백업/새 폴더 복원. [새 실행 원본](../../../.analysis/product-runs/2026-11-15T15-09-50-505Z-991bfcc8/e2e.json) |
| `task skills:check` | skills 1.7.4, Node 24.18로 7개 파일 실제 격리 설치·바이트 일치·패키지 상대 참조 통과. 사용자 전역 스킬 미변경 |
| `task docs:check`, `git diff --check` | 로컬 문서 링크·형식·JSON 및 diff 공백 검사 통과. 외부 URL/앵커 검사는 제외 |

## 실제 화면

- [CLI PNG·JPEG·WebP 입력](final/cli-images.png): 새 이미지의 Base64는 서버에 검증 입력으로만 전달하고 `.wa`에는 첨부 바이트·참조로 저장했다.
- [새 프로필에서 이동한 파일 재열기](final/fresh-profile.png): 별도 폴더로 `.wa` 하나만 복사했다. 이전 캐시나 외부 이미지 파일 없이 표시했다. 첫 이미지는 GUI 입력 검사에서 JPEG로 바꾼 결과다.
- [브라우저 개인 저장](final/browser-personal.png): IndexedDB 첨부와 undo/redo·reload 후 표시.
- [팀 두 사용자와 HTTPS 이미지](final/browser-team.png): 다른 사용자가 바꾼 WebP와 외부 HTTPS PNG가 함께 표시된다. HTTPS 응답은 테스트의 로컬 route fixture이며 실제 외부 서비스의 가용성 검사가 아니다.

사용자 자료는 SQLite read-only backup으로 만든 별도 읽기 전용 사본에서만 검사했다. 기존 JPEG 6개를 실제로 디코딩·표시했고 문서 state, 사본 파일, 사용자 원본 파일의 SHA-256 불변을 확인했다. 사용자 자료 화면은 저장소의 공개 가능 근거에 복제하지 않고 로컬 실행 폴더에만 남겼다. 원본 일괄 변환·사용자 캔버스 편집을 하지 않았다.

## 재현과 검증 경계

`task build:services`·`task build:web` 후 `task test:base64-images:ui`를 실행한다. 기존 파일 읽기 전용 검사는 `WA_BASE64_LEGACY_FILE`을 명시했을 때만 실행한다. 자동화는 native 파일 대화상자의 선택 결과를 stub한다. 제품 편집·첨부·디스크·CLI·renderer는 실제 경로다. 저장 상태 완료를 확인한 후 각 Electron 인스턴스를 닫는다.

초기 자동화에서는 이미지 선택 순서, 사본 저장 bridge 이름, 재열기 목록 선택과 초기 렌더 대기를 수정했다. 한 재실행은 저장 완료 전에 종료를 요청해 확인 창에서 대기했고, disposable 프로세스를 정리한 뒤 저장 완료 대기를 추가했다. 이 실패 실행들은 `.analysis/base64-images/`에 보존하며 최종 성공 결과와 구분한다. 최초 서버 회귀 테스트는 정규화 구현 전에 Base64가 그대로 저장되어 실패함을 확인했다.

미실행: 설치된 `/Applications/WorkAnything.app`의 새 기능, DMG/업데이트/배포, Windows/Linux GUI, 실제 native picker 수동 조작, 실제 외부 S3 장애 주입, 모든 브라우저 코덱·대규모 성능·실제 디스크 full/전원 차단 조합. DB trigger 오류는 트랜잭션 실패 테스트이며 실제 디스크 full과 동일한 환경 인수가 아니다. 기존 S3 canonical 복구 단위 테스트는 전체 서버 suite에 포함된다. 루트 `task check` 전체와 모든 브라우저 E2E를 실행한 것은 아니다.

최종 화면·결과는 `final/`에 있다. 이 폴더 루트의 앞선 실행 캡처·JSON은 초기 인수 원본으로 보존하며 최종 소스 해시 근거와 구분한다. 최종 실행 원본은 `.analysis/base64-images/1794755846053/`이다.

후속 사용자 요청으로 실제 macOS 설치 앱의 기존 이미지 6개 표시까지 확인했다. [설치 앱 검증](installed.md)은 위 최초 개발 인수와 별도의 실행 근거다.
