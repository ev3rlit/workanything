# JSON·표·OpenAPI·의사결정·보드 상세 UX 실행

2026-10-23의 [오브젝트 평가 명세](object-ux-review.md)에 따른 새 상세 실행이다. 원래 평가 캔버스·기존 투표·의견은 보존하고, 종료한 자체 fixture 저장소를 복제한 별도 서버에서 종류별 새 문서를 만들었다. 실제 UI 입력·저장 readback·두 사용자 변경과 화면을 함께 확인했다. [비밀정보 제외 결과 JSON](evidence/2026-10-23-object-data-ux.json), [대표 원본과 manifest](../screenshots/product-object-ux-2026-10-23/data-detail/manifest.json)를 연결한다.

## 실제 조작과 관찰

| 대상 | 실제 조작·판단 | 저장·복구·협업 근거 |
| --- | --- | --- |
| OBJ-21 JSON | 깊이 15의 원문을 편집기로 입력하고 최상위 트리를 접었다. 접힌 하위의 키와 값을 각각 검색해 전체 경로와 값이 보였고, 없는 검색어는 0개 결과를 표시했다. 비교 대상 JSON의 깊은 replace 경로를 골라 의견을 남겼다. | 정확한 원문, json-change anchor·대상 ID·경로를 API로 읽었다. 잘못된 원문 오류 → 실제 수정 → 저장·재열기 뒤 깊은 값 검색 복구를 확인했다. |
| OBJ-23 표·CSV | 80행×12열을 기본 540×400에 놓고 실제 가로 550·세로 360 wheel, 정렬·필터를 조작했다. 세로 이동 뒤 열 이름이 사라지는 **P2 가독성 문제**를 화면에서 발견했다. | `thead`를 scroll 영역 상단에 고정하고 배경·겹침 순서를 지정했다. 동일 크기·배율의 새 실행에서 header bounding box, 실제 hit와 입력 focus를 확인했다. 쉼표·인용·줄바꿈이 들어간 셀을 포함한 CSV 다운로드/재가져오기의 80×12·원문 보존, 원래 표 보존, 서로 다른 두 셀의 동시 변경과 내 undo 뒤 상대 셀 유지까지 확인했다. |
| OBJ-24 OpenAPI | 새 UI의 검색 결과 없음 안내, 경로·메서드 탐색, local ref 요청 본문과 응답 schema를 실제로 펼쳐 읽었다. | 별도 요청 템플릿을 명시 생성해 method·URL template·원본 spec ID를 읽었다. 잘못된 원문 오류 → 수정 → 저장된 명세 일치를 확인했다. 실제 HTTP 전송은 이 브라우저 시험에서 실행하지 않았으며 [별도 실제 Electron 요청 실행](object-request-ux-2026-10-23.md)으로 구분한다. |
| OBJ-28 의사결정 | 상태·실제 팀 담당·관련 메모를 선택하고 현재 저장 revision을 검토 기준으로 기록했다. 대안을 두 개 만들고 두 사용자가 각자 투표·의견을 입력했다. | 기록한 revision이 기록 직전 실제 서버 revision과 일치했다. 사용자별 투표·의견이 수렴했고 내 undo는 **기존 내 투표를 복원**해 상대 투표를 보존했다. viewer의 상태·의견 작성 차단을 확인했다. 기존 fixture 의견과 표를 지우지 않았다. |
| OBJ-29 보드 | 25개 카드·빈 완료 열에서 시작해 새 열·카드를 추가하고 기존 카드의 이동·팀 담당·관련 객체를 선택했다. | 실제 readback, 두 사용자의 서로 다른 카드 제목 변경과 내 undo 뒤 상대 변경 유지, 320px로 줄인 보드를 390×844에서 실제 수평 wheel로 읽고 조작하는 경로를 확인했다. 이 좁은 상태의 실제 캔버스 배율은 91%이며 100% 결과로 바꾸어 기록하지 않았다. |

JSON 키·값 검색과 OpenAPI의 빈 검색 안내는 해당 제품 보완을 포함한 소스를 이번 실행에서 실제 검증했다. 그 두 변경 전 화면을 이번 하네스에서 관찰했다고 주장하지 않는다. 표 헤더는 이번에 실제 발견·수정·재검증한 문제다. [수정 전](../screenshots/product-object-ux-2026-10-23/data-detail/obj-23-scrolled.png)과 [수정 후](../screenshots/product-object-ux-2026-10-23/data-detail/after-sticky/obj-23-scrolled.png)는 같은 80×12·540×400·100%·1440×1000 조건이다. 헤더 고정은 CSS로 해결했고 새 그리드 의존성이나 문서 데이터 형식을 추가하지 않았다.

## 실행과 남긴 경계

`task verify:object-data-ux`의 최신 실행 `2026-10-22T18-48-18-651Z-VT8jaZ`은 **5/5 통과**했다. [원시 결과](../../.analysis/object-ux/runs/2026-10-22T18-48-18-651Z-VT8jaZ/tests/results.json), 종류별 `data-obj-*.json`, source·서버·production manifest SHA와 helper/test SHA를 보존한다. Chromium 156.0.8078.4, DPR 1, 기본 1440×1000에서 실제 입력했고 각 캡처의 창 크기·배율은 `views`에 기록했다.

처음 두 실패 실행도 보존한다. 기존 투표가 undo로 복원되는 동작을 총표수 감소로 잘못 가정했던 검증과, 창 크기 변경으로 닫힌 drawer/레이어를 재클릭하던 검증을 고쳤다. 전자는 기존 데이터를 유지한 실제 투표값 대조로, 후자는 실제 Escape와 닫힌 상태 확인으로 재검증했다. 이를 제품 데이터 손실이나 새 제품 결함으로 기록하지 않는다.

```sh
WA_OBJECT_UX_REPLAY_FROM=/absolute/path/.analysis/object-ux/runs/<종료한-실행> task verify:object-data-ux
```

이 명령은 root 배포 폴더를 변경하지 않고 별도 동결 소스·production 웹·새 서버 저장소에서 실행한다. 원래 캔버스를 여는 방법은 `task ux:objects`의 출력 URL과 fixture 계정을 따르며, 자동 상세 문서는 `<OBJ-ID> · 데이터 상세 UX`로 구분한다. 자동 검증 종료 뒤 자체 서버는 정리한다.

이 기록은 다섯 종류의 상세 범위다. 전종 35개 전체, 모든 OBJ-V 조건, 실제 기기 HTTP 요청, Electron 설치·서명, 화면 낭독기·물리 입력 장치·Windows 실기, 외부 환경 셀프호스팅 전체의 완료를 뜻하지 않는다. [공통 오브젝트 실행](object-ux-2026-10-23.md), [개인 작업 UI의 새 회귀](react-personal-implementation.md), [코드·미디어 상세](object-media-ux-2026-10-23.md)와 각각의 실제 검증 범위를 구분한다.
