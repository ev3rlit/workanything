# WorkAnything 실제 브라우저 실행 캡처

보관일: 2026-10-21. `.analysis/product-tests/`의 WorkAnything PNG 5장과 이후 조직 로그인·개인 CLI token·자체 S3 검증 PNG 3장을 **byte 변경 없이** 복사했다. 기존 Pen 원본 11장은 덮어쓰지 않았고 기존 manifest의 SHA-256과 다시 대조했다. [manifest.json](manifest.json)에 각 원본 경로·크기·해상도·해시와 검증 범위를 기록했다.

출처는 macOS arm64에서 실행한 Playwright 1.64.1의 기본 **headless Chromium**과 실제 자체 서버 `http://127.0.0.1:4782`다. 데스크톱 viewport는 1440×1000, 좁은 viewport는 390×844다. 브라우저 화면이며 macOS 네이티브 데스크톱 셸이나 실제 모바일 장치의 검증은 아니다.

## 화면과 실행 근거

| 캡처 | 보이는 상태 | 실행 근거·구분 |
| --- | --- | --- |
| [01 · 데스크톱 협업 캔버스](01-desktop-plugin.png) | 프로젝트·캔버스 목록, 확장 오브젝트의 횟수 7, 선택과 속성·저장 상태 | [협업 E2E](../../../apps/web/tests/collaboration.e2e.ts)의 독립 사용자 두 browser context·원문 편집·개인 undo·확장·권한 회수 경로 뒤 캡처 |
| [02 · 좁은 viewport](02-mobile-viewport.png) | 390×844에서 패널 접기·모두 보기·75% 배율과 선택 오브젝트 | 위 협업 테스트의 viewport 변경. 실제 휴대전화·터치·모바일 OS 지원 결과로 일반화하지 않음 |
| [03 · 오프라인 재로딩](03-offline-reload.png) | 오프라인·기기 보관 표시, 재로딩 전후 메모와 후속 입력 | [production 앱 E2E](../../../apps/web/tests/collaboration.e2e.ts)에서 네트워크를 의도적으로 끊고 reload한 상태. 이후 재접속·서버 본문 확인은 테스트 결과로 별도 확인 |
| [04 · 미디어·Mermaid·배치](04-media-mermaid-geometry.png) | 이미지·Mermaid·도형·메모의 레이어, 도형 이동·크기 변경 후 배치와 선택 | production E2E에서 첨부·Mermaid 표시와 실제 mouse drag/resize 뒤 캡처. 이미지 crop·모든 diagram 종류·전체 디자인 편집 검증은 아님 |
| [05 · 실행 결과 snapshot](05-runtime-snapshots.png) | macOS Bash PTY 출력, DB 행 결과, Git 이력 snapshot과 실행 호스트 패널 | [runtime E2E](../../../apps/web/tests/runtime.e2e.ts)의 실제 PTY·SQLite 조회·취소·Git 조회와 명시적 결과 공유. Windows 셸·다른 DB driver·원격 실행을 검증한 화면은 아님 |
| [06 · 계정·서버 관리](06-identity-admin.png) | 사용자 상태·프로젝트 역할·초대 목록. 실제 역할 변경 후 modal을 아래로 스크롤한 상태 | [조직 로그인 검증](../../design/evidence/2026-10-21-identity.json)의 실제 Keycloak 26.8.1·브라우저 로그인·명시적 연결·가입 정책·사용자 비활성화/재활성화·공간 역할 변경. macOS arm64·headless Chromium 1440×1000·임시 loopback 서버이며 앞선 4782 실행과 별도 fixture |
| [07 · 조직 계정 CLI 변경과 관리](07-identity-cli-tokens.png) | 뒤쪽 캔버스에 개인 token으로 CLI가 만든 두 메모, 앞쪽 사용자·공간 관리와 고정된 제목/닫기 | [후속 10개 경로](../../design/evidence/2026-10-21-identity-cli-tokens.json)에서 실제 token 발급·마스킹·명시적 복사·CLI 변경·폐기 후 캡처했다. token 입력은 상단으로 스크롤돼 화면 밖이고 token 원문은 보이지 않는다. 실제 CLI stdin import와 0600 개인 저장·회수도 별도 assertion으로 확인 |
| [08 · 자체 S3 첨부와 공동 편집](08-s3-collaboration.png) | 실제 업로드한 PNG와 CLI가 만든 메모, 두 참여자, 서버 저장·참여자 반영 표시 | [S3·참여자 적용 6개 경로](../../design/evidence/2026-10-21-s3-peer-applied.json)의 두 production 브라우저와 실제 S3 PUT/GET 뒤 캡처. 고정 snapshot·Bundle·변조/장애 fallback·새 저장소 복원은 같은 실행의 assertion으로 구분하며 정지 화면만으로 증명하지 않음 |

03의 `Failed to fetch` toast는 의도적인 오프라인 상태에서 보인다. 04에는 저장 표시와 오류 toast가 함께 보이는 상태를 그대로 보관했다. 원본에서 오류 표시를 지우거나 원인·해결 상태를 정지 화면만으로 단정하지 않는다.

[브라우저 실행 결과 JSON](../../design/evidence/2026-10-21-browser-3cases.json)은 세 테스트 통과, skip 0·unexpected 0·flaky 0과 실행 시간 12,283ms를 기록한다. 실행 시작은 2026-10-21 00:59 KST다. 원본 `.analysis/product-tests/browser-results.json`을 변경 없이 보관한 사본이며 출력·오류·첨부에 계정 비밀번호·token·cookie·공유 문서 원본이 없는 것을 확인했다. 보고서에는 실행 파일·checkout의 장치별 절대 경로가 환경 metadata로 남아 있으며 제품 공유 payload에 저장한 경로가 아니다.

## 이 자료로 확인하지 않은 것

캡처의 테스트 이름·숫자·ID·Git revision은 일회성 fixture다. 실제 사용자의 개인 문서·계정·비밀정보를 담은 자료가 아니다. 화면과 자동 assertion의 통과를 구분하며, OS의 실제 한글 IME 조합·실제 두 물리 장치·독립 인간 운영자의 설치·전체 TODO 완료를 이 자료로 주장하지 않는다. 새 기능과 후속 캡처는 날짜와 파일을 구분해 추가한다.
