# React 개인 기기·오브젝트 실행 UX 검증

2026-10-23 작업의 현재 React/Electron 경로를 격리한 개인 저장 owner·작업 폴더·Git checkout/worktree·웹 페이지·정확한 X11 창에서 조작했다. 기존 egui 실행 결과를 전용하지 않았고, 원본 Rust 앱·프로필·데이터는 변경하지 않았다. [개인 작업 명세](../design/react-personal-workspace.md)와 [오브젝트 평가 명세](../design/object-ux-review.md)의 실행 경계를 적용했다.

## 실행 결과

| 실행 | 결과 | 근거 |
| --- | --- | --- |
| macOS 소스 Electron | 7/7 통과. 실제 Rust 기기 서비스와 production 웹을 동결했다. macOS 외부 OS 창은 지원하지 않는다는 상태를 검증했다. | [공개 가능한 보고서](evidence/react-personal-runtime/2026-10-22T19-49-33-890Z-066c8d3a/report.json), [원본](../../.analysis/personal-runtime/runs/2026-10-22T19-49-33-890Z-066c8d3a/report.json) |
| Linux X11 소스 Electron | 7/7 통과. 현재 Rust 소스를 별도 이미지에서 빌드하고 production 웹과 현재 desktop 소스를 고정했다. 네트워크가 차단된 컨테이너의 소유 Xvfb·정확히 등록한 fixture 창만 사용했다. | [공개 가능한 보고서](evidence/react-personal-runtime/2026-10-22T19-30-06Z-1f2497e9-linux/report.json), [소스·이미지·정리 기록](../../.analysis/personal-runtime/runs/2026-10-22T19-30-06Z-1f2497e9-linux/linux-wrapper.json) |
| 계정·기기 수명과 viewer 코드 | 4/4 통과. 로그인 전 개인 PID 유지, 숨은 개인 화면의 조회 정지, 팀 A→B 교체 시 이전 PID 종료/팀 재승인, viewer의 본인 기기 코드 실행 및 공유 게시 거부를 확인했다. | [공개 가능한 보고서](evidence/react-personal-runtime/2026-10-22T18-22-05-805Z-4cf16d5d-identity/report.json), [저장·권한 검증 설명](react-personal-storage-verification.md) |
| 개인·두 사용자 터미널 | 6/6 통과. 서로 다른 실제 Electron 프로필에서 관찰 허용·입력 전달·현재 권한 회수·실제 relay 중단과 복구·본인 기기 실행·보기 링크 차단을 조작했다. | [공개 가능한 보고서](evidence/react-personal-runtime/2026-10-22T19-46-40-002Z-88c57d7c/report.json), [원본](../../.analysis/terminal-ux/runs/2026-10-22T19-46-40-002Z-88c57d7c/report.json) |

동결한 웹 manifest와 바이너리·desktop 파일 해시는 각 보고서에 있다. 설치·서명한 배포판, 물리 기기, Windows, Wayland, 일반 사용자 앱의 화면 캡처를 검증했다는 의미는 아니다.

최종 macOS·터미널 실행의 웹 manifest는 `032aeb6344deeedce8e68076c5534f05d022f9168b202ca6f20d14275c0e65d3`이다. Linux의 정적 PNG 날짜·한글 입력 재검증은 `e0478fcd398ecbff9f1609195c21c9dcc50afe28614da0648f59c650e752cd4a`에 대한 결과이며 서로 다른 실행을 하나의 빌드 결과로 합치지 않는다. 최종 macOS·터미널 보고서에는 viewport·DPR·scale과 실제 Electron/Chrome/Node 버전도 있다.

## 실제 조작과 개선 후 재검증

| 대상 | 실제 조작·평가 | 발견한 문제와 선택한 개선 |
| --- | --- | --- |
| OBJ-11 터미널 | 실제 입력·복사·내부 wheel·최신 출력 이동·80→136열 resize, 두 사용자 관찰/입력 전달, viewer 강등·관찰 회수, 실제 relay 15초 timeout과 같은 PTY의 offset 복구, snapshot 자기 undo | 기존 relay API를 React 기기 선택에 연결하고 선택값을 현재 서버·계정·문서 로컬 영역에만 보관했다. xterm scroll 이벤트의 실제 y와 고정 높이 상태 행을 사용해 최신 출력 버튼의 반복 흔들림을 고쳤다. 대기 입력·resize는 현재 입력 담당과 권한을 다시 확인한다. 일반 viewer의 본인 PTY와 공유 문서 게시 권한, 보기 링크의 실행 금지를 분리했다. |
| OBJ-13 Git | 긴 한글 경로의 두 커밋·브랜치·dirty 상태·커밋 간 diff 조회, 결과 고정과 자기 undo, 한글 파일의 추가 행 의견 작성·commit anchor·자기 undo/redo·재열기 | 결과·시점·base/head가 명시된 현재 패널을 보존했다. 파일 경로·before/after·행·base/head·excerpt가 작성 시점에 고정되는지 확인했다. 의견 undo는 snapshot을 남기고 Git/프로세스를 바꾸지 않았다. |
| OBJ-14 작업 공간 | 실제 checkout과 별도 worktree 연결, 서로 다른 HEAD 확인, 작업 공간 연결 해제 | 기존 API에 연결 해제 버튼과 터미널·DB 종료 안내를 연결했다. 경로는 해당 기기에만 두고 공유 문서에는 논리 참조와 명시적 조회 결과만 남겼다. |
| OBJ-15 브라우저 | 개인 Chromium 시작, 투영 pointer·키보드 입력, fresh→stale→fresh 비교, DOM 요소 선택/PNG 고정, 휴대폰 390×844·150% 입력·scroll, 전체 PNG 저장과 종료 | 개인 IPC가 프레임 너비·높이·zoom·revision 헤더를 잃어 입력이 막히던 문제를 고쳤다. 민감 헤더는 전달하지 않고 4개만 복원한다. Rust의 `element` 응답에 기존 필드를 보존한 `pick` 호환 필드를 추가했다. 분수 zoom의 초과 가장자리 픽셀은 기존 image crate로 잘라 정확한 크기를 유지하며, 좌표 안전 검사를 완화하지 않았다. |
| OBJ-16 프리뷰 | 별도 개인 세션의 cookie 부재 확인, 실제 화면 고정·종료·문서 재열기 | 개인 세션 쿠키를 분리하고 앱 인증정보가 대상 페이지로 전송되지 않는 것을 확인했다. 종료·재열기 뒤 PNG는 보이고 브라우저 프로세스는 자동 생성되지 않았다. 소스 표식이 없는 페이지는 확인 불가로 표시한다. |
| OBJ-17 외부 창 | 정확한 window ID·PID·제목을 명시 등록, 실시간 frame·실제 pointer/text 입력, 개인 PNG, 연결 해제 후 원본 앱 유지, 다시 등록/연결, 원본 창 종료 후 PNG fallback | 현재 React 연결 설정과 Linux X11 경계에 맞게 안내를 고쳤다. 소비된 한 번용 등록이 재연결 목록에 남아 권한 오류를 만들던 문제를 고쳤다. 연결 해제 후에는 다시 등록해야 한다고 안내한다. 개인 입력 담당자는 ‘나’로 표시하고 팀 전용 제어 전달 UI를 숨긴다. 종료·미연결의 저장 PNG는 ‘정적 캡처’로 표시하며 입력 모드 버튼을 숨긴다. |

휴대폰 150%의 실패는 [원래 845px 프레임](../../.analysis/personal-runtime/runs/2026-10-22T18-24-58-284Z-c9995942/report.json)과 [CDP 분수 clip이 macOS에서 843px를 만든 실패](../../.analysis/personal-runtime/runs/2026-10-22T18-27-16-638Z-e01262e2/report.json)로 보존했다. CDP clip만으로 플랫폼 차이를 해결하지 않고, 현재 viewport의 초과 가장자리만 잘라 양쪽 플랫폼에서 실제 입력과 PNG 저장을 재검증했다. 선택 요소 crop과 기존 Rust 클라이언트의 응답 필드는 보존했다.

브라우저의 소스 상태는 로드된 페이지 표식과 Git HEAD/dirty fingerprint의 비교다. 빌드 전체의 암호학적 증명을 의미하지 않는다. 실제 URL의 비공개 query, OS 창 ID/PID, 실행 세션/입력 담당, 기기 절대 경로는 문서에 자동 기록하지 않았다.

터미널 복구는 소유한 relay 부모 프로세스만 `SIGSTOP`해 실제 요청 timeout과 UI 오류를 확인한 뒤 `finally`에서 `SIGCONT`한 결과다. PTY 자식은 계속 실행되었고 같은 세션·다음 offset부터 출력이 따라왔다. 기기 프로세스를 종료한 뒤 PTY를 자동 재생성하는 복구로 해석하지 않는다. clipboard 검증은 실제 Electron clipboard를 확인하고, 검증이 쓴 값이 남아 있을 때만 시작 전 값을 복원한다.

보기 링크의 마지막 실제 재검증에서는 일반 viewer가 자신의 기기 PTY를 입력·종료할 수 있고 공유 출력 고정은 불가능했다. `view=1` 전환 뒤 실제 입력 차단·종료 버튼 비활성과 reload 후 관찰 상태 유지를 확인했으며, ‘내 권한으로 편집 모드’로 돌아와 본인 실행을 종료했다. session을 내부에서 바꾸어도 memo된 오브젝트가 이전 제어 상태를 유지하던 문제는 명시적인 viewOnly prop과 동적 session 구독으로 고쳤다.

## 이번 범위의 완료 판단

OBJ-11과 OBJ-13~17은 이 문서의 지원 환경에서 실제 화면·입력 평가, 발견한 문제 개선, 개선 후 재검증을 완료했다. Git 파일·행 의견은 목록/배치만으로 완료하지 않고 마지막 macOS 7단계 실행에 별도로 보강했다. OBJ-17의 Linux X11 성공과 macOS 미지원 안내는 구분하며 Windows·Wayland 성공을 주장하지 않는다. 전체 종류·변형의 일반 선택/권한/문서 입력 평가는 [오브젝트 평가 문서](../design/object-ux-review.md)의 별도 근거와 함께 대조한다.

LOCAL-08/09의 실행 연결 수명은 계정 변경 전에 개인 실행을 유지하고, 이전 팀 프로세스는 새 실행 요청을 기다리지 않고 정리하며, 숨은 화면이 예전 계정 기기를 다시 띄우지 않는 것을 확인했다. LOCAL-10의 협업 로그인과 개인 실행 승인 분리, 기기 범위·비밀정보 격리, viewer 본인 실행과 팀 결과 게시 권한의 분리는 이 실행에서 통과했다. 개인 모델/CLI 에이전트는 [저장·에이전트 검증](react-personal-storage-verification.md)의 실제 6단계 근거를 결합한다. 원격 DB·인증 링크와 LOCAL 전체 저장·공유 완료 판단은 해당 전용 검증과 결합하며 이 문서만으로 전체 LOCAL-01~11을 완료 처리하지 않는다.

## 실제 Electron 한글 입력

Linux에서 실제 IBus Hangul 엔진과 XTest OS 키로 `gksrmf`를 입력해 `한글`을 만들었다. trusted compositionstart·compositionupdate·input, 저장 owner의 정확한 본문, 저장 후 reload를 확인했다. 이 Electron 환경의 compositionend는 `isTrusted=false`로 관찰되므로 trusted 종료 이벤트로 보고하지 않는다. 하네스는 CompositionEvent를 주입하지 않았으며 관찰한 이벤트를 [보고서](evidence/react-personal-runtime/2026-10-22T19-30-06Z-1f2497e9-linux/report.json)에 그대로 남겼다. focus 전후와 commit 뒤의 앱 헤더 계측은 scrollY=0, headerTop=0, headerHeight=56, bodyScrollHeight=viewportHeight=973이었다. 해당 실행에서 헤더 잘림은 재현되지 않아 CSS는 변경하지 않았다. 원격 편집 경합을 포함한 다른 IME 경로는 별도 IME 검증 근거와 구분한다.

## 화면과 반복 실행

- [Git 조회](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-30-06Z-1f2497e9-linux/git-live-log.png)
- [한글 파일·고정 commit의 행 의견](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-49-33-890Z-066c8d3a/git-line-review.png)
- [두 참여자의 터미널 관찰](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-46-40-002Z-88c57d7c/shared-observer.png)
- [터미널 내부 출력·resize](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-46-40-002Z-88c57d7c/terminal-scroll-resize.png)
- [휴대폰 150% 브라우저](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-30-06Z-1f2497e9-linux/browser-phone150-element.png)
- [정확한 외부 창의 입력·개인 PNG](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-30-06Z-1f2497e9-linux/native-live-fixed.png)
- [원본 창 종료 뒤 저장 PNG](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-30-06Z-1f2497e9-linux/native-window-ended-fallback.png)
- [실제 OS 한글 입력](../screenshots/product-personal-runtime-2026-10-23/2026-10-22T19-30-06Z-1f2497e9-linux/electron-native-hangul.png)

`task verify:personal-runtime`, `task verify:personal-runtime:linux`, `task verify:personal-runtime:identity`, `task verify:terminal-ux`를 사용한다. 완료 manifest가 있는 웹과 준비한 서비스 바이너리를 읽어 별도 디렉터리에 고정하며 production 웹을 다시 빌드하지 않는다. Linux task는 현재 Rust 소스를 고정해 별도 이미지에서 빌드한다. 각 실행은 임시 개인 프로필·포트·작업 폴더·기기와 생성한 fixture 창만 사용하고 끝에 프로세스·임시 프로필·컨테이너를 정리한다. 실제 실행 세션을 문서의 저장 snapshot으로 복구하거나 자동 실행하지 않는다.

전체 오브젝트 평가 캔버스를 여는 절차는 [오브젝트 평가 문서](../design/object-ux-review.md)를 따른다. 이 문서의 실행 fixture는 그 평가에 필요한 실제 기기 경로를 독립적으로 재현하는 절차다. 공개 가능한 보고서/화면은 `scripts/verify/collect_personal_runtime.py`로 통과한 실행만 수집하며, key·DB·개인 프로필·로그 원문은 복사하지 않는다. [수집 해시](evidence/react-personal-runtime/index-v2.json)를 함께 보관한다.
