# HTML 입력·Electron 실행 계약 후속

2026-10-25 macOS ARM64, 실제 WorkAnything Electron 44.9.2·Vite 개발 앱, 기존 개인 저장 프로필의 `Three.js · 작은 블록 월드 4`에서 수행했다. 기존 문서와 HTML 소스는 바꾸지 않았고 블록 변화는 실행 중인 게임의 개인 상태다. 두 사용자·다른 OS·생산 패키징 검사로 일반화하지 않는다.

## 원인과 수정

이전 Electron main이 실행 중인 상태에서 갱신된 preload가 로드되어 `desktop:html-input` 함수는 있지만 main 핸들러는 없는 조합이 되었다. 기존 개발 실행기는 main/preload 변경을 감시하지 않았다. 완전 종료 후 실제 앱에서 같은 HTML을 실행하면 기존 pointer-lock 정책으로 클릭과 블록 편집이 가능했다. 이후 main/preload 계약 응답을 확인하도록 보완하고, 개발 실행기가 desktop 소스 변경을 감지하면 정상 저장·종료를 기다린 뒤 같은 프로필로 새 Electron을 실행하도록 수정했다. 네이티브 frame 비교도 JS wrapper 참조 대신 processId/routingId를 사용한다.

## 실제 플레이

- CUA의 실제 앱 클릭·키 입력으로 HTML 실행 → 화면 더블클릭 → 게임 클릭 → WASD 이동 → Space 점프를 수행했다.
- `final-block-broken.png`: 좌클릭으로 나무 앞쪽 블록이 없어지고 뒤 블록이 드러난 상태다.
- `final-stone-placed.png`: 3번 돌 선택 후 우클릭으로 회색 블록을 실제로 놓은 상태다. `stone-placement.png`는 변경 전 권한 코드로 완전 재시작해 원인을 확인하던 첫 플레이다.
- 첫 Escape 뒤 인스펙터는 입력 상태와 한 번 더 누르라는 안내를 유지했다. 두 번째 뒤 `입력 시작`으로 바뀌고 AX의 실제 포커스는 `편집 캔버스`였다. `escape-focus.txt`와 `final-canvas-focus.png`를 보존했다.
- 최신 launcher에서 실제 desktop 소스 변경을 발생시켜 저장 종료 요청을 관찰했다. 종료 확인 대화상자는 자동으로 누르지 않고 그대로 기다렸다. 편집하지 않은 초기 화면의 종료를 선택한 후 같은 14문서·동일 프로필로 다시 열렸으며, 위 플레이를 다시 수행했다. 최신 main/preload 계약에서도 missing-handler·pointer-lock 오류는 나타나지 않았다.
- CUA의 절대좌표 드래그는 잠금 상태의 상대 마우스 운동을 충분히 재현하지 못해 카메라 회전각에 대한 수치 검증은 포함하지 않는다. 키 이동·점프·잠금이 필요한 좌/우클릭 게임 동작·Escape 포커스는 실제 화면으로 확인했다.

`task desktop:test`는 55/55 통과했다. fake child의 정상 종료 대기·변경 병합·재시작 취소 6개와 권한 범위·다른 native frame wrapper·구 main/신 preload 계약 불일치 회귀 3개를 포함한다. 이 단위 결과와 위 실제 앱 플레이를 구분한다. 새 실행 호스트나 추가 SaaS·별도 기기 실행 승인은 사용하지 않았다.
