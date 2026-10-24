# 결정·작업 보드와 세 캔버스 템플릿

`task verify:decisions`는 macOS arm64·실제 Rust/Yrs 서버·고정 production 웹·독립 Chromium 두 계정에서 [2개 경로를 통과](../../design/evidence/2026-10-21-decisions-templates.json)했다(2026-10-21 07:57:48 UTC, 총8.9초). binary·웹 사본을 실행 전에 고정했고 추적 소스 변경은 없으며 개인 fixture는 종료 후 삭제됐다. 원본은 `.analysis/product-runs/2026-10-21T07-57-45-229Z-decisions-2e8497bc/`다.

| 원본 캡처 | 직접 확인한 상태 |
| --- | --- |
| [작성자의 결정·보드](decisions-board-owner.png) | 결정 이유·동료 담당자·현재 검토 revision·두 선택지 각각1표·연결한 기능 프레임, 동료 담당/결정 참조를 가진 진행 중 카드 |
| [재열린 참여자](decisions-review-peer.png) | 다른 계정의 같은 담당자·revision·투표·관련 프레임, 오른쪽 본문과 보드 상태 |
| [기능 검토 템플릿](template-feature-peer.png) | 작업 보드·JSON Schema·결정과 실제 동료의 한국어 원문 수정 |
| [API 설계 템플릿](template-api-peer.png) | OpenAPI·명시적 요청·결정. 실제 요청 실행이나 endpoint가 없는 빈 계약을 자동 완성한 화면은 아님 |
| [버그 재현 템플릿](template-bug-peer.png) | 재현/수정 보드·기대/실제 표·결정과 실제 동료 원문 수정 |

[결정·보드 assertion 요약](decisions-board-verification.json)과 [템플릿 assertion 요약](templates-verification.json)은 같은 실행의 원본 JSON이다. 세 템플릿 각각 section 한 개·종류가 다른 자식 세 개, 결정의 두 관련 원본 ID, 초기 문구·동료 변경·작성자 reload 후 원문/참조 보존을 검사했다. 템플릿 캡처의 결정 하단은 내부 스크롤 밖이므로 모든 관련 ID가 이미지에 동시에 보인다는 뜻은 아니다. 개별 앱 캡처만으로 공동 편집·서버 저장을 추론하지 않고 두 앱과 실제 API readback을 함께 사용했다.

검토 revision은 사용자가 명시적으로 기록한 현재 문서 버전이다. 외부 저장소나 실행 결과의 검토를 자동 인증하지 않는다. 파일 bytes는 [manifest](manifest.json)에 기록했으며 계정 token·비밀번호는 공개 파일에 포함하지 않았다. 새로운 인간 운영자·다른 물리 장치/OS 검증을 이 결과로 대신하지 않는다.

## 문서 가져오기의 현재 연결·과거 의견 후속

09:04 UTC의 [후속1개 실제 경로](../../design/evidence/2026-10-21-portable-review-followup.json)는 고정 생산 웹·Rust 서버·독립 두 계정에서4.5초에 통과했다. [새 원본 화면](portable-decision-links.png)에서 가져온 결정이 `portable-target`을 실제 관련 오브젝트로 표시하고 삭제된 참조로 나오지 않는 상태, 가져온 작성자 미검증 기록을 직접 확인했다. [assertion 요약](portable-review.json)과 [별도 manifest](portable-followup-manifest.json)는 이전 다섯 화면/원본 결과를 덮어쓰지 않고 추가했다.

실제 입력은 `schemaVersion:1` JSON 문서다. `review.relatedIds`의 현재 연결 map key와 connector의 fromId/toId는 복사한 새 ID로 이어지고, 과거 imported 댓글의 anchor.targetId·값·sourceRevision은 작성 당시 원문으로 유지됐다. `legacy-plugin.review` 같은 확장의 비공식 namespace와 payload는 바꾸지 않았다. 반면 공식 예약 namespace `workanything.review.v1`의 가져온 작성자/투표는 기존 정규화 계약대로 미검증 imported 기록에 보존하며, plugin 종류라는 이유만으로 공식 review 처리를 통째로 건너뛰지 않는다.

[사전 실패 단위 원본](../../design/evidence/2026-10-21-portable-review-red.log)은 현재 연결 key가 유실되고 과거 anchor ID가 새 ID로 바뀌던 두 문제를 보여 준다. 수정 뒤 웹 단위94개와 이 실제 두 앱 경로가 통과했다. 이번 후속은 JSON 가져오기이며 같은 run에서 ZIP의 모든 의존성을 다시 검증했다고 주장하지 않는다. 원본은 `.analysis/product-runs/2026-10-21T09-04-29-060Z-decisions-73c96002/`다.
