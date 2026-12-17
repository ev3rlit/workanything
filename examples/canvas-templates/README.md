# Templates · 직군별 캔버스 6종과 추가 예제 5종

[새 레벨 조명 영상](../../docs/screenshots/harbor-2026-12-17/harbor.mp4) · [이전 여섯 작업 시연](../../docs/screenshots/canvas-roles-2026-12-16/studio-tour.mp4) · [PC와 모바일 너비에서 본 실제 화면](../../docs/screenshots/canvas-roles-2026-12-16/README.md)

[Templates.wa](Templates.wa)를 복사해 열고 에이전트에게 “밸런스 실험의 첫 안을 체력 +55로 바꾸고 각 40회 실행하도록 설정해 줘”라고 요청한다. **승률 비교**를 열고 **기준 + 세 안 병렬 실행**을 누른다. [11종별 수정 범위와 CLI 예시](../../docs/features/canvas-ade/templates.md#에이전트로-11종-수정하기)를 참고한다.

저장소 루트에서 실행한다.

```sh
task ade:templates
```

첫 실행에서만 [Templates.wa](Templates.wa)를 `.analysis/canvas-templates/demo-three/Studio.wa`로 복사해 전용 Electron 개발 프로필에서 연다. 기존 복사본이 있으면 그대로 연다. 기존 [Studio-Source.wa](Studio-Source.wa)와 [Studio.wa](Studio.wa)는 보존했다. 이전 문서의 데이터는 자동으로 교체하지 않는다. 다른 프로젝트에 같은 구성을 만들려면 해당 프로젝트에서 **템플릿…**을 연다.

이전 [Studio-Metal.wa](Studio-Metal.wa)와 기존 작업 복사본 `.analysis/canvas-templates/demo/Studio.wa`는 보존된다. C++·Metal 천문항을 따로 보려면 Mac에서 [기존 예제](../solstice/README.md)를 연다.

- **플레이 테스트**에서 이동 속도를 바꾼다. 정원 화면을 선택하고 **빌드 · 플레이**를 누른 뒤 방향키로 움직인다. 프레임 기록은 오른쪽 오브젝트에 표시된다.
- **레벨 조명**에서 황혼을 0부터 1까지 움직여 전망대와 다리의 낮과 밤을 비교한다. 안개·구름·바람·등불도 두 화면에 함께 반영된다. 한 화면을 두 번 누른 뒤 P로 자동 비행한다. Windows와 macOS에서 같은 Three.js 장면을 사용하며 실시간 렌더링에는 WebGL 2가 필요하다.
- **출시 일정과 비용**에서 인원을 1명으로 바꾼 뒤 예비 일수를 0%로 내린다. 16일이 25일을 거쳐 19일로 바뀌고 비용은 860만 원에서 668만 원으로 줄어든다.
- **밸런스 실험**에서 승률 비교 오브젝트를 두 번 눌러 기준과 세 가지 조정안을 실행한다. CSV 표와 게임이 같은 입력을 쓴다.
- **반응형 화면**에서 에이전트가 정본의 공연명을 고치면 모바일에도 반영된다.
- **예약 흐름**에서 첫 화면을 선택하고 **발표 / 테스트 → 시안 테스트**를 연다. 회차 변경, 매진, 확정과 뒤로 이동을 시험한다. 실제 예매나 결제는 일어나지 않는다.

프로젝트 안의 열한 캔버스는 각각 독립적이다. [시작 화면과 작동 원리](../../docs/features/canvas-ade/templates.md)에서 연결 방식과 검증 범위를 볼 수 있다.
