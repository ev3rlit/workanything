# Rust 전체 앱의 Linux X11 GUI 검증

`task verify:rust-desktop:linux`는 소스를 고정한 뒤 실제 `wa-desktop`·서버·CLI·Script/Material worker 5개를 Linux에서 빌드하고 별도 Xvfb·DBus·IBus Hangul·새 프로필 두 개를 준비한다. React·Electron·Node UI 서비스는 실행하지 않는다. 컨트롤러는 fixture PID의 창 소유권과 AT-SPI에서 측정한 컨트롤 영역을 확인하고 XTest 입력을 보낸다. 도구와 실행 절차(당시 `../../scripts/verification-rust-desktop/README.md`, 2026-10-24 폐기 도구 제거)를 따른다.

실행의 `source-lock.json`·소스 archive·이미지 ID·바이너리 SHA256와 `.analysis/task-runs/rust-desktop-linux-*` 결과를 함께 보존한다. 공유 Cargo target cache는 `sharing=locked`로 잠그고 VM 안에서 제품 소스 mtime을 갱신한 뒤 cargo를 실행한다. 이는 host의 원래 mtime을 보존한 사본이 이전 rlib보다 오래된 것으로 오인되는 경합을 피한다. 첫 build에서는 이 barrier 이전에도 제품 12개 crate 전체의 실제 재컴파일이 build.log에 기록됐다. 최신 source를 첫 build의 성공으로 대체하지 않는다.

`WA_GUI_FROZEN_REPORT=원본/report.json task verify:rust-desktop:linux`는 같은 5개 바이너리 hash를 확인하고 별도로 hash를 기록한 검증 컨트롤러만 바꿔 재실행한다. 제품 변경과 fixture 오류를 분리하기 위한 기능이다. 초기 gdbus 경로 오류는 [준비 실패](evidence/2026-10-22-rust-linux-gui-setup-failed.json)로 남겼다. AT-SPI Status의 실제 경로 `/org/a11y/bus`를 사용한 replay에서 실제 두 창·접근성·입력 엔진 준비를 확인했다.

[초기 GUI 부분 검증](evidence/2026-10-22-rust-linux-gui-initial.json)은 다음 범위다.

- 새 두 프로필의 실제 로그인·문서함·같은 문서 열기, 서로 다른 두 계정의 `serverAdmin=false`와 프로젝트 `editor`를 실제 API로 확인했다. 최초 Alice dashboard의 admin 표시는 별도 operator를 추가해 Alice를 editor로 바꾸기 전 캡처이므로 비관리자 근거에서 제외한다.
- Rust 코드 편집기에서 실제 XTest→IBus 한글 preedit 표시·공유문서 미기록, 조합 중 다른 참여자의 CLI 공통 명령, 한글 확정 후 원격 prefix 보존을 확인했다. 이어 Bob의 실제 앱 입력과 Alice/Bob 편집기·서버의 정확한 수렴을 14.983초에 확인했다. 두 앱의 [Alice 화면](../screenshots/2026-10-22-rust-linux-initial-alice.png)과 [Bob 화면](../screenshots/2026-10-22-rust-linux-initial-bob.png)을 보존한다.
- SQL의 같은 시험은 실제 한글 preedit가 보이지 않아 실패했다. 엔진/context 전환과 같은 frame의 빈 preedit·새 preedit 처리 순서는 아직 원인을 단정하지 않은 조사 항목이다. 초기 LF 입력과 SQL `--` 인자 해석은 fixture 오류로 따로 보존하고 실제 Return 키·인자 구분자로 수리했다.
- 20ms XTest 입력을 유지한 채 측정한 포커스·확정값 대기를 기록했다. 비밀 없는 `native123`은 batch 반환 뒤 약 1.96초에 전체 값에 도달했다. 로그인 비밀번호는 내용 없이 마스크 길이와 지연만 기록했다. 다른 Mac release 빌드·Docker 작업과 자원을 공유한 debug snapshot이므로 release 성능 수치가 아니다.

원본 replay는 최신 폰트 no-op·명시 입력 ID·JS/TS·미디어 MIME·InitializeReview 경계 수정 이전의 준비 바이너리다. PTY·DB·미디어·플러그인·이미지 fixture 생성은 API 설정이며 해당 전체 native UI 경로를 통과했다는 뜻이 아니다. 최신 source의 외부 이미지 private cache→명시 첨부·crop·정규화 point 의견, 미디어 첨부와 나머지 기기 흐름은 후속 새 freeze에서 검증한다. Linux XTest 결과는 물리 키보드·사용자 macOS 잠금 해제·Windows 실기·실제 음향 출력을 대신하지 않는다.

[release 부분 검증](evidence/2026-10-22-rust-linux-gui-release.json)은 새 소스 고정 `8e003966fb`·release 5개 바이너리에서 수행했다. 두 계정은 프로젝트 editor이며 서버 관리자가 아니다. Rust·SQL 모두 실제 한글 조합을 공유하지 않고 유지하면서 peer 공통 변경을 받아들였고, 확정 후 Bob의 실제 앱 추가 편집까지 양쪽 위젯과 서버의 정확한 원문 수렴을 확인했다. SQL의 첫 재실행은 검증 CLI에 `--`로 시작하는 본문을 별도 인자로 전달해 실패했고, `--text=value`로 교정한 재실행이 통과했다. 첫 Rust 결과의 오래된 `debug` 설명문은 상위 빌드 manifest의 release profile·바이너리 hash로 바로잡아 기록했다. 이 시간은 여러 확인 단계를 포함하며 입력→원격 화면 지연 지표가 아니다.

같은 release 앱의 `파일 첨부` 버튼이 실제 XDG GTK 파일 선택창을 열었다. 알려진 portal 프로세스의 측정한 location에 XTest로 파일 경로를 입력하고 Return으로 선택했다. 앱이 생성한 이미지·공유 자산을 두 사용자가 다운로드해 선택한 파일의 바이트·decoded pixel과 같음을 확인했고, 개인 절대경로는 문서에 들어가지 않았다. 기본 portal이 이 환경에서 동작했으므로 GTK backend로 기능을 바꾸지 않았다.

Alice는 앱에서 개인 작업 폴더와 기기 실행 서비스를 시작했다. 전용 internal Docker network의 MySQL 8.4·PostgreSQL 17에 최소 SELECT 계정·개별 연결 옵션·CA와 호스트 검증을 켜고 연결한 뒤 실제 catalog 메뉴에서 한국어 행을 표시했다. MySQL은 SQL 42 결과와 연결 해제까지 확인했다. PostgreSQL SQL 단계는 30분 fixture 종료와 겹쳐 exit137이므로 통과로 세지 않았다. SQLite native 흐름과 DB 취소도 미완료다. 취소용 긴 입력은 값 확인 제한에 걸렸고, 짧은 재입력의 첫 W 누락은 새 OS clipboard 복사로도 확인했다. 원인과 최신 계측 소스의 재현은 별도 조사 중이며 API의 취소 성공으로 앱의 취소 UI를 대신하지 않는다.

검증 도구의 두 좌표 오류도 구분했다. Openbox에서 `xdotool getwindowgeometry`는 frame extents를 이중 적용했으나 `xwininfo` absolute client와 AT-SPI는 일치했다. 초기 캡처 상단 20px 잘림을 기록하고 이후 범위·캡처는 후자를 사용한다. 수평 스크롤된 TextEdit 전체 bounds가 창 밖으로 늘어났을 때 가려진 inspector를 선택한 helper는 소유 패널과 client의 교차 영역으로 교정했다. 원본 실패를 보존했다. 이 실행은 정상 종료했고 해당 GUI와 전용 DB 컨테이너·volume·network는 정리됐다. 최신 cache·검색·frame 계측 소스를 고정한 후속 `fe34e72311` 빌드와 나머지 실제 자원·확장·미디어·DPI·BrowserHost 검증은 별도 결과로 기록한다.
