# 코드 블록 직접 실행

실제 운영자 opt-in 서버와 생산 웹·독립 계정2개를 사용했다. 합성 코드·문서이며 인증 token·작업 공간 절대 경로는 화면에 없다. [manifest](manifest.json)에 원본·hash를 기록한다.

- [개인 실행 결과](code-private-reviewed.png): 고정 소스·언어·버전을 확인해 실행한 뒤 stdout을 개인 패널에서 읽는다. 이 시점에는 원본 문서 revision과 다른 참여자 문서가 바뀌지 않는다.
- [명시적으로 고정한 공유 결과](code-shared-fixed-result.png): 상대 앱의 실제 JSON 트리에 고정 source·stdout·stderr·종료 상태가 표시된다. lazy-loading placeholder가 사라진 뒤 캡처했다. 이어진 개인 undo가 이 결과만 제거하고 원본 코드를 보존하는지 확인했다.

[실제11개 실행 경로와 GUI 후속1개](../../design/evidence/2026-10-21-code-execution.json)는 단순 버튼·화면 존재와 별도로 실제 프로세스, 취소·권한 회수·서버 죽음·독립 deadline·CLI 파일을 검증한다. OS sandbox나 모든 OS의 실행 완료를 주장하지 않는다.

08:45 UTC의 마지막 GUI 후속1경로는 공유 직후 `결과 사본을 문서에 공유했습니다` 안내와 실제 상대 JSON 렌더·개인 undo를 확인했다. 원래 실행 기록은 개인 상태로 남고 공유 사본의 후속 변경은 문서 이력을 따른다. 앞선 두 원본 캡처는 그대로 보존하며 마지막 문구 assertion은 [동일 근거의 sharingStatusFollowup](../../design/evidence/2026-10-21-code-execution.json)에 구분했다.
