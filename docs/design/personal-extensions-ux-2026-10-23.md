# 개인 확장의 실제 브라우저·Electron 평가

2026-10-23 KST에 `task verify:personal-extensions`를 새 프로필 세 개씩으로 실행해 **브라우저 11단계·실제 Electron 11단계, 총 22단계 모두 통과**했다. [비밀정보를 제외한 결과](evidence/2026-10-23-personal-extensions.json), [최신 원본 실행 결과](../../.analysis/personal-extensions/runs/2026-10-22T20-05-05-559Z-0f11c1de/report.json), [화면 원본 42장과 manifest](../screenshots/product-object-ux-2026-10-23/personal-extensions/manifest.json)를 연결한다. 화면은 최신 검증 22장, 앞선 e047 검증 18장, 실제 발견한 개선 전 결함 2장으로 구분한다.

최신 생산 웹 manifest는 `6d581b1c0c0f1490345bcd9a26d30c8e74e7044ac658017be51529cb477586e8`이며 기존 확장 fallback 기능 검사와 구분한다. 실제 개인 설치·renderer·SDK 입력·저장·다시 열기까지 실행했다. 로그인이나 팀 계정 생성은 하지 않았다. 앞선 e047의 [20단계 결과](evidence/2026-10-23-personal-extensions-20-tests-e047.json)도 보존하며 후속 source의 통과 근거로 대신 사용하지 않는다.

## 실제 환경과 저장 확인

| 환경 | 실제 입력·저장 확인 | 실행 크기 |
| --- | --- | --- |
| Chromium 156.0.8078.4 | 파일 선택·개인 확장 Dialog·팔레트·iframe SDK를 조작하고 실제 IndexedDB 문서와 별도 package registry를 읽어 확인 | 1440×1000, DPR1, 캔버스 100% |
| Electron 44.9.2 / Chromium 152.0.7977.167 | 실제 앱의 개인 owner IPC로 저장하고 CLI `readDocument`·`pluginRequest`로 본문·package export를 대조 | 1440×968, DPR2, 캔버스 100% |

두 모드는 macOS arm64의 격리된 테스트 프로필을 사용했다. native main source SHA는 `b696b78a4200ddbef16a4e17a1b2007fb934c5c32f01f25b65a6ff3200377bb7`이며 실행물과 binary hash를 원본 결과에 기록했다. [런타임 메타데이터](../../.analysis/personal-extensions/runs/2026-10-22T20-05-05-559Z-0f11c1de/runtime-metadata.json)의 native 버전·viewport는 실제 실행 fixture에서 기록했다. Chromium 버전 조회는 동일 설치 binary의 별도 프로세스에서 수행했으며 기능을 다시 실행한 결과로 세지 않는다.

브라우저의 팀 서버 DB는 `users=0`, `plugin_versions=0`, 팀 API 쓰기는 0건이었다. native도 읽기 전용 SQLite 조회에서 `users=0`, 팀 `plugin_versions=0`을 확인했다. 개인 worker를 가짜 팀 계정으로 등록하지 않았다. 브라우저 문서는 실제 Yjs update를 읽고, native는 저장 owner의 응답과 CLI 결과를 사용했으며 SQLite 원본을 직접 덮어쓰지 않았다.

## 개별 조작과 결과

| 단계 | 두 모드에서 실제 실행한 조작·판정 |
| --- | --- |
| 빈 개인 저장소 | 무로그인 진입·빈 registry·팀 계정 없음 확인 |
| 명시 설치·생성 | MIT counter-v1 portable 파일 선택·설치, 팔레트 생성, 한글·이모지·중첩 opaque 데이터를 추가해 저장 |
| SDK·수명 | iframe의 증가 버튼, 개인 undo/redo, 새로고침, 오프라인에서 증가·저장·재열기 후 count2 유지 |
| 사용 중지·제거 | 비활성화·활성화·제거·정확한 동일 package 재설치, 미설치 상태의 원문 보존과 공통 X 좌표 편집 확인 |
| 버전 변환 | v2 설치·차이 검토만으로 본문이 변하지 않음 확인, 명시 적용, count→total 변환, 개인 undo/redo, opaque 필드 보존·올바른 renderer 표시 |
| 잘못된 입력 | 잘못된 schema와 `hostApiVersion`, `title`, `fields`, `dataSchema`, `permissions`의 present-null 5개 설치 거부·registry와 문서 불변, SDK의 schema 위반 count−1 거부 |
| renderer 오류 | 제어한 renderer 예외로 원문 fallback 표시, 명시 다시 확인 후 정상 renderer·SDK 입력 재개·저장 |
| 휴대 가능한 내보내기 | package의 실제 자산을 포함한 export와 Bundle 다운로드, native는 CLI package export·문서 readback 대조 |
| 새 프로필 가져오기 | 독립된 빈 개인 저장소에 Bundle 가져오기, package가 자동 설치되지 않고 원문 fallback을 보존함 확인 |
| 명시 재설치 | portable v2를 직접 설치, 레이어에서 해당 객체를 선택·이동·맨 앞으로 한 뒤 실제 SDK 입력2→3, 저장·재열기와 팀 계정0 유지 |
| 확정 원문 복원 | package 미설치 상태에서 count가 문자열인 원문을 Bundle로 가져와 저장, 같은 버전의 정수 schema package 명시 설치·fallback, 삭제→개인 undo→저장→reload 뒤 객체 원형 일치, 새 잘못된 문자열의 import는 내구 저장 거부·오류 표시·기존 저장 불변, undo와 필요한 명시 저장 재시도로 정상 복구 |

시험 package는 기존 [counter-v1](../../crates/wa-server/tests/fixtures/counter-v1.json)·[counter-v2](../../crates/wa-server/tests/fixtures/counter-v2.json)와 제어된 오류용 파생 package다. 임의 외부 확장 배포처의 코드를 내려받거나 사용자 설치물을 실행하지 않았다. SDK 변경은 저장된 문서 revision과 검증한 package/schema를 기준으로 공통 변경·undo 계약을 통과해야 한다.

## 발견한 결함과 개선 후 확인

| 중요도 | 실제 개선 전 관찰 | 변경·재검증 |
| --- | --- | --- |
| P1 | native SDK 증가가 `지원하지 않는 개인 저장 동작입니다`로 거부돼 count0 유지 | 개인 저장 IPC allowlist에 `command`만 추가. 기존 main-frame·origin·capability·owner-ready 검사는 유지하고 실제 SDK/owner/CLI 저장 일치를 재확인 |
| P1 | v2 문서·owner resolve는 total2인데 iframe은 v1 count renderer로 남아 화면0 표시 | 저장 ACK·현재 object revision 구독, 정확한 package/schema 쌍 확인, 늦은 응답 폐기. migration·undo/redo 후 renderer와 저장 내용의 일치를 양모드에서 확인 |
| P1 | 브라우저 정규화가 누락과 present-null을 구분하지 않아 공통 Rust 검증과 달라질 여지 | 실제 누락에만 기본값 적용. null5 패키지 설치 거부와 registry·문서 불변을 양모드에서 확인 |
| P1 | 독립 core 회귀에서 미설치 때 확정 저장한 원문까지 schema 설치 후 삭제·undo의 저장 검증이 거부됨 | 같은 canvas·object의 확정 과거 content hash와 정확히 일치할 때만 복원 허용. 양모드 실제 11번째 경로에서 원문 복원·schema fallback 유지·새 invalid 저장 거부를 재확인 |

개선 전 원본은 [첫 native command 실패](../../.analysis/personal-extensions/runs/2026-10-22T19-12-12-047Z-bc674aa4/report.json)와 [renderer 버전 불일치](../../.analysis/personal-extensions/runs/2026-10-22T19-20-53-590Z-8e5d1bbf/report.json)에 보존한다. 후자의 private 진단은 실제 iframe 소스가 count, 저장 SDK 상태·owner resolve가 total2인 차이를 기록했다. 원문·토큰을 포함할 수 있는 전체 진단은 공개 결과 JSON에 복사하지 않았다.

평가 도구도 바로잡았다. Bundle에서 겹친 오류용 객체가 증가 버튼을 가리던 경우 실제 레이어 검색·reveal·맨 앞으로로 독립 조작 대상을 확보했다. native 다운로드는 앱 창의 `persist:workanything` session을 관찰하도록 바꿨다. 새 invalid의 저장 거부 뒤 undo만으로 자동 저장 완료를 가정하지 않고 실제 안내의 **저장 다시 시도**를 눌러 복구했다. 이들은 제품 SDK 저장 결함과 구분한다.

![Electron 명시 변환 검토](../screenshots/product-object-ux-2026-10-23/personal-extensions/verified22-6d/electron-migration-preview.png)

![새 프로필의 명시 package 재설치와 SDK 저장](../screenshots/product-object-ux-2026-10-23/personal-extensions/verified22-6d/browser-portable-reinstalled.png)

## 반복과 근거 경계

최신 소스는 `task build:services`, `task build:web` 뒤 `task verify:personal-extensions`로 양모드를 실행한다. `task verify:personal-extensions -- --browser` 또는 `--electron`은 실패 원인을 좁힐 때 해당 모드만 실행한다. helper는 완료 manifest의 웹·서버·CLI·shell을 새 `.analysis/personal-extensions/runs/` 디렉터리에 동결하며 원래 사용자 프로필을 사용하지 않는다. 개인 사이드바 **개인 확장 → 확장 패키지 파일**로 같은 portable fixture를 설치하고 팔레트에서 **협업 카운터**를 만들 수 있다.

확장 package·renderer 자산의 백업·빈 프로필 복원은 [별도 실제 Electron 12단계](../../.analysis/personal-desktop/runs/2026-10-22T19-12-35-126Z-a14df4da/result.json)에서 package/export SHA 일치와 `복원한 개인 확장` iframe 표시까지 통과했다. 이 결과의 웹은 3ccc이며 여기의 6d SDK22단계와 범위를 구분한다. 실제 `.app` 패키지 검증은 [개인 작업 구현 기록](react-personal-implementation.md)의 해당 manifest와 별도 실행을 따른다.

이 실행으로 외부 확장 전체의 안전성, Windows, 코드서명 배포나 모든 확장의 호환성을 보장하지 않는다. 팀 확장 협업·권한 검증은 [전체 객체 실행 기록](object-ux-2026-10-23.md)과 연결하며 개인 저장소의 성공을 그 대신 사용하지 않는다. 마지막 viewOnly·viewport 통합 변경 뒤의 전체 검사와 실제 터미널 회귀도 각각의 새 결과로 구분한다.
