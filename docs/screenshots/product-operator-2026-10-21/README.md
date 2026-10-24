# 문서 기반 설치·새 volume 복원

2026-10-21 독립 에이전트가 운영 문서·실제 CLI 도움말·화면을 따라 설치하고 캡처했다. 신규 인간 운영자의 실험은 아니며 기존 전체 검증 scenario helper는 실행하지 않았다. [실제 9개 경로와 artifact hash](../../design/evidence/2026-10-21-installation-operator.json), [운영 절차](../../../deploy/README.md#독립-에이전트의-문서-기반-설치-재현)를 함께 읽는다.

고정 source는 `8b228f1d9cd86d4ae84e6a524ffb0b50a5b4e458245dc0ebb96826044c5703cd`, Linux image는 `sha256:c2c61b444c21ce67a61a47b70d6850addc916be5fb08f852e934cf58b2a3e693`다. 같은 Mac의 Docker Linux arm64 서버·별도 두 계정/Chromium context·서로 다른 Compose project/volume을 사용했다. 인증은 자체 계정이고 AI·OIDC·S3·실행 host는 설정하지 않았다.

| 원본 화면 | 관찰 범위 |
| --- | --- |
| [원본 설치의 관리자](original-0.png) | 동시 입력이 수렴한 메모, 두 줄 코드, 자체 첨부와 서버/기기 저장·참여자 1/1 |
| [원본 설치의 편집자](original-1.png) | 독립 계정의 같은 본문·코드·첨부와 편집 권한 |
| [새 volume 복원의 관리자](restored-0.png) | 기존 계정 로그인 후 양쪽 재편집·개인 undo/redo가 끝난 본문 |
| [새 volume 복원의 편집자](restored-1.png) | 같은 최종 본문과 보존된 코드·첨부, 서버/기기 저장·참여자 1/1 |
| [준비된 초대 가입 화면](signup-settled.png) | 정책·로그인 UI 준비 후 초대 토큰 입력란과 초대 전용 안내. 실제 token 입력 전 캡처 |

최초 가입 화면은 lazy UI가 준비되기 전에 읽어 입력란을 놓쳤다. 새 context의 조건 대기와 JS/CSS HTTP 200·pageerror/requestfailed 0을 확인한 뒤 실제 GUI 초대 가입을 완료했다. 이 정정과 네 번의 자동화 선택자/화면 기대값 수정은 JSON과 원본 로그에 남겼고 제품 오류로 주장하지 않는다.

정지한 data 디렉터리 전체의 tar를 새 빈 volume으로 복원했다. SQLite 단일 archive API·읽기 전용 DB 매체·1시간 TLS·별도 물리 서버 검증과 구분한다. 화면은 독립 에이전트의 자동화 조작 결과이며 사람의 native IME나 전체 제품 기능을 검증한 근거는 아니다. 합성 계정 비밀번호·초대값·세션 token·private archive는 공개하지 않았고 종료 시 해당 container·volume·network·고유 image tag·private 파일을 정리했다.
