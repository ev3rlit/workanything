# 잘못된 디자인 값의 복구 — 실제 제품 캡처

[실행 보고서](../../design/evidence/2026-10-21-design-recovery.json)의 고정 생산 웹·자체 서버·두 계정과 실제 CLI를 사용했다. 원본 이미지는 이동·수정하지 않고 해시와 경로를 [manifest](manifest.json)에 기록했다.

- [소유자 오류 상태](design-invalid-owner.png), [다른 참여자 오류 상태](design-invalid-member.png): CLI가 저장한 `fills.bad:null`은 삭제되지 않고 기본 모양과 경로별 경고로 표시된다.
- [복구 뒤 소유자](design-recovered-owner.png): JSON 복구·개인 undo/redo와 상대 위치 변경 후의 실제 화면이다.

최초 캡처 QA에서 Inspector의 경고가 화면 위로 떠 있는 배치 결함을 확인했다. 이 기능 통과 증거를 수정본 화면으로 오인하지 않도록 보존하고, 고유 in-flow 스타일과 Inspector 내부 bbox assertion은 후속 render 검증으로 확인한다. 캡처만으로 동시 편집을 추정하지 않으며 실제 assertion은 `apps/web/tests/design-recovery.e2e.ts`에 있다.

후속 고정 빌드에서 경고가 Inspector 내부에 들어오는 bbox를 양쪽 앱에서 검사했고 기존 복구 경로도 3.8초에 다시 통과했다. [소유자의 수정 후 경고](design-invalid-owner-inflow.png), [다른 참여자의 수정 후 경고](design-invalid-member-inflow.png)를 최초 캡처와 구분한다. 같은 run의 native 색 표기 fixture 실패는 이 case의 통과와 섞지 않는다.
