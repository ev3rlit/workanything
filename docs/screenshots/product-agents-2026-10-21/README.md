# 제품 에이전트·외부 도구 검증 화면

2026-10-21 실제 production 웹과 자체 서버·CLI를 사용한 캡처다. 원본은 `.analysis/product-tests/runs/2026-10-21T03-59-57-229Z-47139-ae2b9e39`에 있다. 화면의 문서·프롬프트는 검증 전용이며 사용자 원본이나 계정 비밀정보를 포함하지 않는다. 이미지를 자르거나 합성하지 않았다.

- `agent-diff-desktop.png`: 실제 Qwen Coder가 제안한 변경의 현재 값과 변경안을 비교하고 오브젝트 한 그룹만 승인하기 전 상태.
- `agent-alternatives-desktop.png`: 두 실제 로컬 모델의 역할별 대안, 한 대안 채택과 다른 대안의 오래된 원문 보존.
- `agent-alternatives-mobile.png`: 같은 대안 비교의 모바일 레이아웃.
- `agent-dependency-context.png`: CLI와 같은 원본·변수·폰트·첨부 의존성 범위를 요청 전에 확인한다. 이 특정 문맥 경계 테스트는 모델을 실행하지 않으며 실제 추론은 나머지 네 테스트에서 별도로 검증했다.

기능·실행·실패와 검증 경계는 [설계 근거](../../design/evidence/2026-10-21-agents.json)를 따른다. 각 파일의 원본 SHA-256은 [manifest](manifest.json)에 있다.

- `agent-vision-applied.png`: 실제 SmolVLM 캡션 어댑터가 선택 이미지 원본에서 생성한 원문을 두 앱에 적용한 상태. 이 후속 실행 원본은 `.analysis/product-tests/runs/2026-10-21T04-09-12-301Z-54867-2241077f`다.
