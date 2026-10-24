# 저장 경계와 손상 원본 보존

실제 자체 서버·CLI와 독립 계정의 production 브라우저 두 개를 사용했다. 합성 문서이며 인증정보는 화면에 없다. [manifest](manifest.json)에 원본 위치·바이트 수·SHA-256을 기록한다.

- [CLI 변경을 반영한 두 앱](storage-cli-two-apps.png): 한 앱의 선택과 상대 참여자 표시, 서버 저장·기기 저장·다른 참여자 적용 상태를 확인한 화면이다. CLI receipt는 기기와 peer를 관측하지 않았다고 명시하며, 화면 표시 완료는 별도 실제 assertion으로 확인한다.
- [검증된 archive를 별도 복원한 원문](storage-restored-preserved-document.png): 손상시킨 원본을 그대로 둔 채 이전 정상 archive를 새 디렉터리에 복원하고 두 계정이 다시 연 문서다. 손상 원본을 자동 수리하거나 초기화한 화면이 아니다.

[실제7개 경로](../../design/evidence/2026-10-21-storage-integrity.json)는 정상/손상 SQLite·현재 CRDT·이력·고정 공유 세대, API·WS·CLI 오류, 원본 바이트 보존과 잘못된 백업/복원 거부를 검증했다. 캡처만으로 손상 보존·취소·파일 권한을 증명하지 않으며, 해당 assertion과 진단 stdout/stderr는 실행 원본에 별도로 남겼다. 임시 fixture는 원본 보존 확인 뒤 테스트 정리에서 제거했다.

재현은 `task verify:integrity`, 운영 절차는 [손상 진단과 원본 보존](../../../deploy/README.md#손상-진단과-원본-보존)을 따른다. 전원 차단이나 모든 손상 종류의 자동 복구를 주장하지 않는다.
