# Linux 가상 상태 추가 실행·중단 기록

2026-10-24. `setMockState`가 직접 입력한 값보다 우선 적용되도록 공유 helper를 수정한 뒤, [앞선 자체 설치 실행](selfhosting-validation.md)과 분리한 새 `run-02`를 시작했다. 이후 사용자가 **“테스트는 내가 직접합니다.”**라고 지시해 추가 자동 검사를 중단했다. 이 문서는 그 시점의 기존 실행 결과와 보존 상태만 기록하며 전체 기능 완료 판정이 아니다.

## 중단 시점에 이미 남아 있던 결과

- [source-final-03](../../../.analysis/progressive-ui/selfhost/run-02/source-final-03.json)의 최종 Linux 이미지 `workanything:pui-selfhost-20261024-final-r3` 빌드가 끝났다. 이미지 ID는 `sha256:f9bf97847b99661ed6e68e00a3ee890579d5b71f7a7220f05a51900dadbe32fb`다. Rust/npm cache를 재사용하고 변경된 웹 소스를 빌드했다. 앞선 실행과 같은 npm 네트워크 제한 옵션의 Dockerfile 사본을 사용했다.
- 새 r3 프로젝트·새 named volume에서 production GUI의 수정·저장·재열기·Play와 제품이 내보낸 HTML 재생이 통과했다. Input의 element ID는 `note`, name과 동작 key는 `reviewNote`로 달리 구성했다. 직접 입력→`setMockState`→재입력→모달·완료·뒤로 가기→가상 상태 재적용→초기화를 실제 클릭·입력으로 확인했다. [원래 설치 결과](../../../.analysis/progressive-ui/selfhost/run-02/original-result.json), [실제 Player 화면](../../../.analysis/progressive-ui/selfhost/run-02/original-mockstate-play.png), [portable 화면](../../../.analysis/progressive-ui/selfhost/run-02/original-portable-mockstate.png)을 보존한다.
- r3를 정상 정지하고 정식 backup을 만든 뒤, 읽기 전용 원본을 새 r4 volume으로 restore했다. archive는 425,984 bytes·0600·SQLite header `[1,1]`이고 SHA-256은 `2ee8b717eb3ffc7854566304dc9827a0bf28174215fde2a195a87b59162e46d6`이다. [백업 metadata](../../../.analysis/progressive-ui/selfhost/run-02/backup-metadata.json), [복원 응답](../../../.analysis/progressive-ui/selfhost/run-02/restore.log)을 남겼다.
- 중단 요청 뒤 상태를 읽었을 때 복원 GUI 브라우저는 이미 종료 코드 0으로 끝나 자동 제거된 상태였다. [복원 실행 결과](../../../.analysis/progressive-ui/selfhost/run-02/restored-result.json)에는 같은 계정·동일 4화면과 입력 name 매핑·가상 상태·시연·portable 검사의 통과 결과가 있다. objects SHA-256은 원래 설치와 복원 설치 모두 `9128388221abfc1a5f6c2af4cfa460c7cb47af5e57041ee9263c661a9ccd914b`다. 이를 확인하기 위해 실행을 다시 시작하지 않았다.

원래 설치·복원 GUI의 기존 결과는 pageerror 0·다른 origin HTTP 요청 0이다. 첫 r3 서버에는 internal network·default route 없음·외부 DNS 실패 기록이 있다. 복원 서버의 egress 재검사는 수행하지 않았다. 같은 Mac의 Docker Linux VM·단일 운영자·headless Chromium 실행이며 사용자 자신의 Electron 평가와 구분한다.

## 중단과 보존

[중단 상태 정본](../../../.analysis/progressive-ui/selfhost/run-02/user-stop.json)을 확인한다. 새 build/test·복원 서버 egress 반복·마지막 현재 소스 동일성 검사·일괄 산출물/자격정보 검사·문서 검사는 중단 뒤 실행하지 않았다. 새 round 전체를 최종 검증 완료로 표시하지 않는다.

이번 round의 r3/r4 컨테이너·network와 정지된 일회성 backup/restore 컨테이너만 정상 정리했다. [정리 로그](../../../.analysis/progressive-ui/selfhost/run-02/user-stop-restored-project.log)와 [보존한 r1~r4 volume 목록](../../../.analysis/progressive-ui/selfhost/run-02/retained-volumes.txt)을 남겼다. 모든 이미지·volume·백업·소스 snapshot·원시 화면과 로그를 보존했다. 기존 r2 manifest/보고서는 덮어쓰지 않았다. 사용자 Electron 5221 창·프로필을 조작하거나 종료하지 않았다.
