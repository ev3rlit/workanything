# 코드·이미지·영상·PDF·오디오 상세 UX 실행 기록

2026-10-23의 [오브젝트 평가 명세](object-ux-review.md)에 따른 새 실행이다. 원래 35종 평가 캔버스는 보존하고 종료한 fixture의 서버 저장소를 새 임시 포트·계정 프로필로 복제했다. 그 안에 종류별 별도 문서를 만들고 대표·긴 코드 변형을 옮겨 실제로 조작했다. 과거 검증이나 전체 화면 한 장으로 상세 조건을 대신하지 않았다.

[결과 JSON](evidence/2026-10-23-object-media-ux.json), [개별 화면·전후 manifest](../screenshots/product-object-ux-2026-10-23/media-detail/manifest.json), [화면 안내](../screenshots/product-object-ux-2026-10-23/media-detail/README.md)에 입력·저장 readback·원본과 build 식별을 연결했다. 이 문서는 다섯 종류의 평가 범위이며 35종 전체나 모든 OBJ-V 항목의 완료 선언이 아니다.

## 관찰·선택·재검증

| 대상·심각도 | 실제 관찰과 영향 | 변경과 재검증 |
| --- | --- | --- |
| OBJ-05 코드 · P1 | 기본·긴 코드의 복사 제어가 없어 본문을 그대로 재사용하는 직접 경로가 없었다. 첫 실행은 실제 버튼 탐색에서 실패했다. | 본문과 분리된 작은 복사 제어와 성공·실패 피드백을 제공했다. 일반·긴 코드의 클립보드 원문 일치, 잘못된 절대 참조 경로 거부, 저장소·상대 파일·언어·행 범위 적용과 재열기를 확인했다. 실행은 아래 별도 실제 Electron 경로로 확인했다. |
| OBJ-07 이미지 · P1 | crop 화면의 포인터 좌표 변환은 동작했지만 키보드로 원본 좌표를 지정할 수 없었다. | 원본 X/Y 백분율 입력을 제공했다. 잘못된 crop 거부 → 유효 crop 저장 → 원본 URL 보존, crop 중앙 포인터가 원본 (50%, 45%)으로 저장됨, 키보드 (25%, 30%) 의견과 원본 200% 보기를 확인했다. |
| OBJ-08 영상·OBJ-27 오디오 · P1 | 실제 길이를 넘는 999초를 입력해도 오류 없이 이동 요청을 받아들였다. 잘못된 파일을 다시 불러오는 제어가 없었다. | 원본 재생 길이 안의 anchor만 허용하고 오류를 입력 근처에 표시한다. 의견 영역을 유지해 잘못된 값 중에도 작성 중인 의견을 잃지 않는다. 실제 Space 재생·정지, 0.2–0.5초 의견과 readback, 역전·길이 밖 거부, 손상 컨테이너 오류·재시도·유효 원본 복구와 의견 점프를 확인했다. 재생 위치는 각 기기에만 남는다. |
| OBJ-26 PDF · P1 | 손상 PDF의 오류 뒤 재시도 경로가 없었다. 페이지 2의 입력값이 먼저 바뀔 때 이전 페이지의 렌더 완료 상태가 남는 경우도 관찰했다. | 다시 불러오기와 현재 페이지별 렌더 완료 상태를 제공했다. 실제 서로 다른 크기의 2페이지 렌더, 페이지 의견과 점프, 손상 PDF 오류·재시도·원본 교체 복구와 재열기를 확인했다. 스크립트·XFA·PDF 첨부 실행은 추가하지 않았다. |
| 이미지 원본 보기·닫기 · P1 | Electron의 기존 외부 창 정책은 Blob 새 창을 거부한다. 이 경계는 호스트 코드 대조로 확인했다. 새 내부 원본 창의 첫 실제 검증에서는 닫기 뒤 초점 복귀가 실패했다. | 인증된 저장 첨부는 앱 안의 이미지 전용 원본 dialog로 연다. 외부 HTTP(S) 링크의 기존 경계는 유지한다. dialog를 정상적으로 닫고 연결된 이전 제어에 초점을 복원한다. 실제 Electron PNG decode·별도 창 없음·닫기·키보드 열기·200%·Escape·초점 복귀를 모두 재검증했다. |
| 코드 실행 권한 표시 · P1 | 실제 기기 권한 회수 뒤 연결을 다시 확인해도 이전 capabilities가 남아 검토 버튼이 활성화됐다. 서버는 실행을 거부했으며 잘못된 실행은 없었다. | 재조회 시작에 이전 capabilities/작업 공간을 비운다. 기기 소유자의 개인 실행과 문서 결과 고정의 쓰기 권한을 분리하고, 저장 완료·온라인·대기 변경 없음일 때만 현재 소스를 검토한다. 실제 회수 뒤 검토 비활성·저장된 결과 보존을 확인했다. |

정상 신규 오브젝트의 review는 기존 `sharedData`가 정규화한다. 추가로 review가 실제 미정의인 자료는 첫 의견에서 namespace와 작성자를 같은 변경으로 시작하도록 경계를 보완했다. null·다른 namespace의 기존 자료는 읽기 전용 원형을 보존한다. 이 보완을 신규 코드 전체가 기존에 댓글 불가였다는 관찰로 일반화하지 않는다.

## 실제 실행 범위

- `task verify:object-media-ux`: 최신 실행 `2026-10-22T18-26-39-142Z-CpLLFX`의 **5/5 통과**. 1440×1000, DPR 1, 캔버스 100%의 Chromium production 화면에서 위 조작을 수행했다. 종류별 실제 두 사용자의 anchor 의견을 동시에 입력하고 수렴을 확인했다. 내 의견만 undo한 뒤 상대 의견 유지, viewer 작성 차단, 권한 회수 뒤 내용 접근 차단도 다섯 종류에서 확인했다. [원시 결과](../../.analysis/object-ux/runs/2026-10-22T18-26-39-142Z-CpLLFX/tests/results.json)를 보존한다.
- `task verify:object-code-native`: `2026-10-22T18-43-01-108Z-7ccb51c8`의 **6/6 통과**. 실제 Electron의 무로그인 상태 → 기기 설정에서 명시 승인 → 고정 소스·버전·digest 검토 → 변경된 검토 차단 → 동의 뒤 소유한 Node 프로세스 한 번 실행 → stdout 개인 유지 → 별도 동의로 개인 문서에 결과 고정 → 재열기·권한 회수 뒤 자동 재실행 없음을 확인했다. 임시 작업 폴더의 실행 횟수 파일은 1이었고 공유 문서에 기기 경로를 넣지 않았다. [원시 결과](../../.analysis/object-code-native/runs/2026-10-22T18-43-01-108Z-7ccb51c8/report.json)를 보존한다.
- `task verify:object-media-native`: `2026-10-22T18-43-01-108Z-21e91a73`의 **3/3 통과**. 자체 생성한 480×240 PNG와 개인 저장 owner를 사용했다. 완료된 production 웹을 별도 디렉터리에 동결했고 build SHA는 결과 JSON에 기록했다. [원시 결과](../../.analysis/object-media-native/runs/2026-10-22T18-43-01-108Z-21e91a73/report.json)를 보존한다.
- viewer도 자신이 승인한 기기에서 읽기 전용 소스를 개인 실행할 수 있고, 문서 고정은 쓰기 권한이 필요하다. 별도 [실제 identity 4단계 실행](../../.analysis/personal-runtime/runs/2026-10-22T18-22-05-805Z-4cf16d5d-identity/report.json)의 viewer JS 검토·실행/stdout, pin UI 차단·직접 API 403·문서 불변으로 확인했다. [저장·계정 수명 기록](../analysis/react-personal-storage-verification.md)과 구분해 연결한다.

실패·진단 실행도 `.analysis/object-ux/runs/`, `.analysis/object-code-native/runs/`, `.analysis/object-media-native/runs/`에 보존한다. PDF 동시 의견 검증은 포인터 단일 의견 동작을 먼저 확인한 뒤 두 참여자가 키보드로 제출해 입력 위치가 다른 사용자의 새 의견 때문에 이동하는 영향을 분리했다. 결과 화면은 내부 스크롤을 원점으로 돌리고 현재 PDF 렌더 완료를 기다려 재생·페이지·오류 제어를 확인할 수 있게 했다.

## 재현과 경계

종료한 평가 환경을 재사용하려면 다음과 같이 실행한다. 기존 DB나 프로필을 덮어쓰지 않으며 새 실행 폴더를 만든다.

```sh
WA_OBJECT_UX_REPLAY_FROM=/absolute/path/.analysis/object-ux/runs/<종료한-실행> task verify:object-media-ux
task verify:object-code-native
task verify:object-media-native
```

이미지 native 검증에 특정 동결 웹을 사용하려면 `WA_OBJECT_MEDIA_WEB_DIR=/absolute/frozen/web/dist`를 지정한다. 평가 캔버스를 계속 열어 보려면 `task ux:objects`를 사용하고 출력된 URL·fixture 계정으로 접속한다. 레이어 검색의 `OBJ-05`, `OBJ-07`, `OBJ-08`, `OBJ-26`, `OBJ-27`로 원래 대표 사례를 찾는다. 자동 검증이 만든 상세 문서 제목은 `<OBJ-ID> · 미디어 상세 UX`다. 검증 명령은 종료 때 자체 서버를 정리하므로 종료한 URL이 계속 실행 중인 것으로 안내하지 않는다.

Electron 결과는 현재 source shell·별도 개인 프로필의 실행이다. 설치·서명·Windows 실기, 물리 입력 장치나 화면 낭독기의 검증이 아니다. 일반 오프라인·서버 재시작 전체 계약은 [개인 작업 UI의 새 검증](react-personal-implementation.md)과 일반 오브젝트 실행의 별도 근거로 판단한다. 라이브러리는 기존 clipboard·브라우저 미디어·pdf.js·Yjs 통합을 재사용했고 외부 소스를 복사하거나 의존성을 늘리지 않았다.

앞선 native 두 실행은 공통 production manifest `b4db2a8ba4f8e958777410fb67a71f317efac7abfcdd4a8537e06bd3318e6631`에서 다시 통과했다. 이전 native 성공 원본도 결과 JSON의 `previousNative`와 화면의 기존 폴더에 보존한다.

## 코드 실행의 보기 전용 경계 추가 검증

생산 웹 `542b09a19d76618222ba0130ed7357b4a5b83bec25ad72d5c4cd83c0879205df`에서 `task verify:object-code-native`를 다시 실행해 **7/7 통과**했다. [새 실제 Electron 결과](../../.analysis/object-code-native/runs/2026-10-22T19-59-36-284Z-3e441fa7/report.json)와 [원본 화면 manifest의 native-code-542b](../screenshots/product-object-ux-2026-10-23/media-detail/manifest.json)를 연결한다. 앞선 개인 실행 6단계를 새로 실행한 뒤, 별도 팀 fixture의 프레임 안 코드에 `view=1` 보기 링크를 적용했다.

동의된 검토가 이미 있어도 **현재 소스·버전 검토**와 **확인한 코드 실행**이 모두 비활성화되고 실행 횟수 파일은 1을 유지했다. 같은 보기 링크의 reload 뒤에도 새 검토가 차단되고 자동 실행되지 않았다. **내 권한으로 편집 모드**로 복귀한 뒤 새 검토·동의를 통해서만 실제 Node stdout `CODE-UX-OK 2`와 횟수2가 나타났으며 팀 소스와 문서 결과는 바뀌지 않았다. 일반 viewer의 승인한 자기 기기 실행은 앞선 identity 결과와 구분하며 서버 권한을 내리는 방식으로 보기 모드를 구현하지 않는다.

진단 중의 실패도 보존한다. 프레임 자식에 최상위 객체 DOM 속성을 기대한 대기, 개인 IPC로 팀 canvas를 요청한 setup, Electron session의 기기 routing을 통과하지 않는 Node fetch, 프레임 이동으로 선택이 바뀌어 패널이 닫힌 경우를 실제 화면·gateway 코드와 대조해 평가 도구만 수정했다. 최종 실행은 앱 renderer의 동일 session·인증 요청과 코드 대상 보기 링크를 사용했다. 이 단계에서 제품 실행 권한을 넓히지 않았다.

후속 생산 웹 `6d581b1c0c0f1490345bcd9a26d30c8e74e7044ac658017be51529cb477586e8`에서도 [같은 7단계를 새 프로필로 다시 실행](../../.analysis/object-code-native/runs/2026-10-22T20-03-09-083Z-c990fe9a/report.json)해 **7/7 통과**했다. 이 실행의 `native-code-6d/` 화면을 함께 보존했다. 보기 모드에서 일반 viewer용 실행 가능 안내가 중복되지 않도록 문구 조건을 좁혔으며 preview/start 차단·reload·명시 편집 복귀의 실행 경계는 유지했다. 일반 viewer 본인 기기 실행 권한은 그대로다.
