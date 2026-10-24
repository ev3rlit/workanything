# 터미널 추가와 즉시 셸 표시

2026-10-24 사용자 요청에 따라 터미널을 실제 개인 기기 PTY에 바로 연결했다. 후속 요청으로 시작/다시 시작 버튼도 제거했다. 기존 Rust PTY·입력 제어권·출력 polling·resize를 재사용하며 새 실행 엔진을 도입하지 않는다.

## 사용자 흐름과 보존

- 개인 활성 캔버스의 터미널은 화면을 열면 기기 capability를 확인하고 기본 작업 공간과 셸에 자동 연결한다. 시작 버튼은 없다. 셸을 종료한 뒤에는 화면에서 Enter로 새 셸을 연다. 기본 크기는 640×400이며 중앙에 배치한다.
- 작업 폴더를 고르지 않은 프로필은 앱 `userData/workspace`를 0700으로 준비한다. 사용자 홈 전체나 DB·키가 있는 userData 자체를 실행 root로 삼지 않는다. 기존에 선택한 폴더와 개인 실행 끄기는 유지한다. 이 root는 API 경로 기준이며 터미널의 OS 프로세스 sandbox를 의미하지 않는다.
- 기기 실행을 껐거나 일반 브라우저에서 열면 필요한 설정을 같은 오브젝트에서 안내한다. 협업 기기 승인·입력 제어권과 다른 기기의 관찰 권한은 유지한다.
- 후속 사용자 결정은 앞선 생성/시작 버튼 전용 정책을 대체한다. 개인 문서 재열기·가져오기·복제 등으로 표시한 터미널도 기본 셸을 연결한다. 살아 있는 기존 세션은 재사용하며, 종료한 현재 화면의 셸은 Enter를 누르기 전에는 반복 생성하지 않는다. 팀·보기 전용 화면에는 이 자동 연결을 적용하지 않는다. 문서의 command/text나 저장된 명령 기록은 실행 인자가 아니며 자동 재생하지 않는다.
- 터미널을 화면 밖으로 옮기거나 선택을 바꿔도 xterm과 입력 중인 내용을 유지한다. 오브젝트 삭제·undo는 이미 실행한 프로세스의 부작용을 되돌리지 않는다.

## 비동기 요청 경계

기기 바인딩 세대, Y.Map의 오브젝트 삭제·교체, Canvas 활성 세대를 확인한다. 시작 대기 중 대상이 바뀌면 이후 작업 공간 등록·PTY 생성 요청을 중단한다. 같은 작업 공간의 동시 등록과 같은 오브젝트의 동시 시작은 진행 중 Promise를 공유한다. 활성 세대가 다른 작업은 공유하지 않는다.

같은 활성 기기에서 취소 후 생성 응답이 도착하면 자신이 방금 만든 세션만 정리한다. 화면/기기 전환 뒤에는 늦은 DELETE가 새 기기를 연결하거나 종료하지 않도록 네트워크 정리를 보내지 않고 이전 scope의 개인 바인딩에 받은 ID를 보관한다. 생성 응답을 확인하지 못한 경우에는 불확실 상태를 개인 바인딩에 남겨 재시도가 새 생성 POST를 조용히 반복하지 못하게 한다. 사용자는 속성의 `터미널 세션·출력 고정`에서 기존 세션을 확인해 연결한다. 실제 running 세션 확인 후 불확실 표시를 해제한다. 서버의 exactly-once 생성이나 원격 장애 자동 복구를 구현했다고 주장하지 않는다.

## 최초 구현 검증 (시작 버튼 제거 전)

- `task test:web`: 154 tests 통과. 시작·binding 전환·삭제/redo·활성 전환·응답 유실 및 늦은 작업 공간 등록의 지연/오류 모델 13 tests를 포함한다.
- `task desktop:test`: 28 tests 통과. 기본 폴더·기존 설정·symlink/파일 충돌 보존, 설정 창 origin/main-frame 제한을 포함한다.
- TypeScript·production 웹 빌드와 새 macOS ARM64 패키징 통과. 최종 manifest는 `apps/desktop/dist/2026-10-23T15-39-35-925Z-e54d12e0/desktop-build.json`이다. 기존 Vite chunk와 Packager 신규 icon 형식 경고는 남는다.
- `WA_TERMINAL_BUILD=<manifest> task verify:terminal-inline`: [실제 패키지 8단계 통과](../screenshots/terminal-inline-2026-10-24/report.json). 새 프로필의 기본 실행/전용 폴더·생성 전 세션 없음, 실제 생성/printf, pointer resize와 입력 draft/오프스크린 유지, 종료/새 PTY 재시작, 복제/undo, 원격 command 및 파일 import의 자동 실행 방지, reload/프로필 재열기, 마지막 명시 재시작/종료를 확인했다.
- [생성 직후 실제 셸](../screenshots/terminal-inline-2026-10-24/created-real-pty.png), [resize·오프스크린 복귀](../screenshots/terminal-inline-2026-10-24/resize-offscreen-return.png), [재열기 후 명시 시작 상태](../screenshots/terminal-inline-2026-10-24/reopened-disconnected.png)를 보존한다. 사용자 프로필은 사용하지 않았다.

초기 패키징은 샌드박스의 macOS Mach 포트 권한 때문에 Chromium 실행이 차단됐으며, 승인된 동일 task를 샌드박스 밖에서 실행했다. 첫 native 검증의 마지막 단계는 복제 fixture가 재시작 버튼을 가려 실패했다. 원본 보고서 `.analysis/terminal-inline/runs/2026-10-23T15-34-58-933Z-01de578c/report.json`을 남기고 실제 `맨 앞으로` UI로 배치를 정리하여 다시 통과했다.

디자인 검사에는 기존 terminal 폰트·어두운 palette와 전체 stylesheet의 기존 token 권고가 남았다. 실제 렌더링을 확인했으며 전체 디자인 무경고로 보고하지 않는다. 이번 실제 실행은 macOS 개인 프로필의 POSIX PTY이며, Windows·실제 다인 협업의 timing race·물리 IME는 별도 검증 범위다. 비동기 identity 경합은 지연 API 모델로 확인했다.

## 시작 버튼 제거 후 검증

사용자의 후속 요청을 반영한 `2026-10-23T16-03-21-284Z-d9de0dc6` 패키지에서 `task verify:terminal-inline`의 [실제 10단계](../screenshots/terminal-automatic-2026-10-24/report.json)를 새로 통과했다. [시작 버튼 없는 실제 셸 화면](../screenshots/terminal-automatic-2026-10-24/created-real-pty.png)을 함께 보존한다. 웹 154 tests와 production 빌드도 통과했다.

검증은 생성·입력·resize·오프스크린 입력 보존, 종료 후 Enter, 개인 복제/import/undo와 reload/앱 재열기의 기본 셸 자동 연결을 포함한다. 모든 상태에서 시작/다시 시작 버튼이 없고, 문서에 심은 명령 원문과 이전 명령은 실행되지 않았음을 확인했다. 개인 실행 꺼짐과 보기 전용에서는 새 셸이 생성되지 않았다. 팀 화면의 자동 연결은 추가하지 않았으며 이번 팀 실기 검증도 수행하지 않았다. 앞선 8단계의 자동 시작 금지 결과는 이전 정책의 근거로 남기며 새 정책의 통과 근거로 재사용하지 않는다.
