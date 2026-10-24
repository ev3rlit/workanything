# WorkAnything 실행 브라우저 검증

[원격 Linux 실행물 PNG](remote-linux-preview.png)는 별도 Docker Linux VM/network namespace의 실제 Chromium을 CLI로 클릭한 후 Rust proxy가 전달한 화면이다. 클라이언트 호스트에서 직접 resolve할 수 없는 private DNS를 사용했고 버튼의 “원격 1”이 실제 입력 결과다. [3개 실행 경로](../../design/evidence/2026-10-21-browser-remote.json)는 별도 source-pinned image·non-root/sandbox·실제 CLI·JPEG/PNG·0600 출력·인증 거부와 정리를 검증했다. 두 물리 장치·WAN이나 외부 OS 창 캡처로 일반화하지 않는다.

[manifest](manifest.json)에 원본 위치와 바이트/hash를 보존한다. 원본 `.analysis` 이미지와 사용자가 제공한 Pen 화면은 변경하지 않았다. 화면은 프리뷰 사이트 자체의 픽셀이며 캔버스 UI·팀 공유·권한 회수의 전체 증거를 이 이미지 하나로 대신하지 않는다.

[최종 제품 8경로](../../design/evidence/2026-10-21-browser-ui.json)는 실제 두 계정·GUI·CLI·macOS 앱을 연결했다. 테스트 중 소스 변경은 없으며 웹 완료 manifest와 binary/source hash를 보고서에 기록했다.

- [공동 편집자의 실제 공유 세션](shared-browser-member.png): 같은 DOM 상태와 단일 입력 담당자.
- [macOS125% 확대·클립·가림 후 입력](native-browser-zoom125-clip.png): 패키지 셸이 동결된 자체 웹을 연 상태. native child WebView·외부 OS 캡처로 일반화하지 않는다.
- [실제 v2 소스가 로드된 화면](source-v2-loaded-after-rebuild.png): 갱신된 HTML 제목과 GUI의 소스 일치 표시. API 결과뿐 아니라 표시된 프레임 revision도 기다려 캡처했다.
- [독립 HTML의 고정 PNG](browser-static-html.png): 정확한 첨부 hash·외부 요청0, PDF image와 ZIP 자산도 같은 실행에서 검사했다.
- [host 종료 뒤 고정 화면](browser-fixed-snapshot.png): 연결 오류와 저장한 PNG·캡처 당시 소스/현재 미확인 상태가 구분된다. Rust 서버 자체 재시작 시험은 별도 근거다.

외부 OS 창의 별도 [bounded 시험](../../design/evidence/2026-10-21-native-window.json)은 권한 granted·자신의 native ID 일치 이후에도 still PNG와 첫 decoded streaming frame을 얻지 못해 blocked다. 브라우저에서 생성한 위 PNG를 OS 창 캡처 성공으로 집계하지 않는다.
