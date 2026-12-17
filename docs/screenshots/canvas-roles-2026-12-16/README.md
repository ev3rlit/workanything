# 직군별 캔버스의 첫 화면과 상호작용

[사용법](../../features/canvas-ade/templates.md) · [실행 기록](../../features/canvas-ade/implementation.md) · [당시 프로젝트](../../../examples/canvas-templates/Studio-Metal.wa) · [현재 Three.js 레벨 조명](../harbor-2026-12-17/README.md)

[여섯 템플릿 시연 영상 보기](studio-tour.mp4) · 30초 · 1440×900 · 무음

2026-12-16 KST, macOS 26.2 arm64에서 진행했다. 각 사진은 앱을 직접 실행한 캡처다. 브라우저의 너비를 바꾼 결과와 실제 기기 시험을 구분한다.

영상은 프로덕션 웹을 Chromium에서 열고 실제로 조작한 장면이다. 캔버스 전환과 빌드·실험 대기 구간을 덜어 냈다. 약 2초부터 이동 속도와 플레이, 9초부터 두 시점의 낮·황혼 비교, 13초부터 인원·예비 일수 조절, 16초부터 밸런스 실험, 23초부터 두 크기의 시안과 예약 테스트가 나온다. 웹에서 본 조명 비교는 미리 렌더한 이미지를 사용한다. 녹화본의 초당 30프레임은 인코딩 설정이다.

## macOS Electron 44.9.2

[변경 전 개인 목록](before-1280.png)은 Chromium 1280px에서 예제 위주로 제공되던 모습이다. 아래는 새 프로젝트를 만들고 여섯 캔버스를 저장한 개발용 Electron의 화면이다. 앱 콘텐츠 크기는 1440×900이다.

![직군별 선택 화면](templates.png)

[두 시점의 낮](templates-day.png) · [두 시점의 황혼](templates-dusk.png) · [다른 프로필에서 처음 연 조명](templates-fresh.png) · [데스크톱 재시작 후 인원 변경 복구](templates-reopened.png)

생성 시 두 Metal 카메라의 위치와 입력을 메인 프로세스에서 대조했다. 같은 화면 영역의 픽셀 평균 밝기는 낮 141·140, 황혼 73·69였다. 노출 변화의 확인값이며 성능 수치는 아니다. [원본 캡처 해시와 검사 결과](../../features/canvas-ade/evidence/studio-electron.json)를 함께 보관한다. 배포용 예제는 인원과 조명 변경 전, 앱을 종료하고 복사한 파일이다.

## 프로덕션 웹

Chromium에서 창 크기를 바꾸며 실행했다. 375px와 768px는 브라우저의 뷰포트 폭이다. 팀 화면은 로컬 서버에 만든 두 개의 테스트 계정에서 촬영했다.

| 작업 | 실제 화면 | 확인한 동작 |
| --- | --- | --- |
| 개인 프로젝트 | [1440px](role-gallery-1440.png) · [375px](role-gallery-375.png) | 직군별 두 가지 작업과 기존 예제를 키보드로 탐색한다. |
| 팀 초안 | [1440px](role-team-1440.png) · [375px](role-team-375.png) · [다른 참여자의 첫 화면](role-team-peer.png) · [두 입력 변경 후 재접속](role-team-reopened.png) | 작은 창에서도 이름과 저장 동작은 그대로 두고 목록 안에서 항목을 선택한다. 한 사람이 인원을 줄이고 다른 사람이 예비율을 내렸다. 다시 열어도 19일, 6,680,000원이 보인다. |
| 플레이 테스트 | [열었을 때](role-game-playtest-1440.png) · [실행 중](role-game-running.png) | 달빛 정원에는 게임만 나온다. 왼쪽 입력으로 속도를 조절하고 오른쪽에서 프레임 표본을 확인한다. |
| 레벨 조명 | [브라우저의 황혼](role-game-dusk.png) | 낮과 황혼을 같은 두 구도에서 비교한다. 실시간 Metal 실행은 위의 macOS 기록에서 확인한다. |
| 출시 일정과 비용 | [768px](role-plan-release-768.png) · [375px](role-plan-release-375.png) | 입력을 위에, 일정과 두 결과를 아래에 둔 세로 배치다. |
| 밸런스 실험 | [실행 전 세 가지 변경안](role-plan-balance-1440.png) · [실행 결과와 기록](role-balance-record.png) | 네 조건을 각각 50회 실행한 뒤 Esc와 **모두 보기**로 돌아온 모습이다. |
| 반응형 화면 | [처음 연 원본과 변형](role-ui-responsive-1440.png) · [오프라인에서 원본 수정](role-offline-edit.png) | 한 곳에서 공연명을 ‘새벽의 잔향’으로 바꾸자 두 크기에 함께 반영됐다. |
| 예약 흐름 | [세 단계](role-ui-booking-1440.png) · [15시 예약 완료](role-ui-booking-complete.png) | 매진된 20시는 비활성이다. 18시를 고른 뒤 15시로 바꿔 확정했다. 모의 테스트로 실제 예약은 발생하지 않는다. |

시안 테스트의 기기 높이는 800px로 유지된다. 수정 전 1440×900에서 기기 화면의 약 89%만 노출돼 마지막 버튼이 가려졌다. 수정 후 완료 화면을 같은 크기에서 촬영했다. [검사 항목과 수치](../../features/canvas-ade/evidence/studio-validation.json)에서 기기와 빌드, 캡처 파일의 SHA-256을 확인할 수 있다.
