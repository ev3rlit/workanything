# 현재 문서의 구조화된 저장·종료 확인

[요약](../2026-10-21-desktop-save-guard.json)은 [기존 저장 근거](../../architecture.md)와 [앞선 정상 quit 수명](../2026-10-21-desktop-quit-reentry.json)에 이어진 독립 제품 수리다. native C++ 종료 tail을 고친 근거가 아니다.

기존 main998이 화면 문구를 정규식으로 읽어 connecting/denied+pending과 조회 오류에서 확인을 놓치는3개 VM 실패를 먼저 실행했다. before/에원본main·App·회귀 및8PASS/3FAIL로그를 보존한다.

현재 화면은 data-wa-save-state v1로 실제 DocumentSession의 connection, pending, localReady, localStored, localError 플래그만 제공한다. 문서함·로그인·읽기 전용 snapshot은 kind:none이다. marker 없음·복수·잘못된값·조회실패는unknown으로 확인을 거친다. online/pending0/기기저장완료만 무확인으로 진행하며, 새 flush·자동쓰기·전체문서 조회는 추가하지 않았다. 기존오프라인확인·종료재진입gate·DPO정책·서버정리순서는 유지한다.

passed/는 생산370475fd 패키지의 실제6경로 원본이다. denied/connecting의 pending1은 실제UI수정·실제서버권한회수와 WS update/auth 보류로 만들었다. 실제app.quit handler의 확인분기를 실행하되 dialog.showMessageBox만 cancel응답으로 대체하여 편집 유지를 확인했다. OS 대화상자 직접 조작 검증은 아니다. saved/dashboard는실제marker와정확ASAR main에서추출한순수함수의별도VM판정으로구분한다. 마지막dashboard의공개SDK정상종료1회는3158ms에exit0/PID·서버소멸을확인했고기존12초기준을유지했다.

setup-failed-1/2는초기문서준비실패다. localStorage 인증설정뒤hash만바꾸어기존React로그인state를유지한harness문제였으며두번째실제화면·kind:none으로확인했다. 실제page.reload 한줄로초기화를고친뒤같은불변패키지에서통과했다. 앞선두실행의강제fixture정리는정상종료로계산하지않는다.

source-verification.json은기존서버stop/DPO/최종gate바이트동일성,actualASAR main hash,생산웹source map과App/helper원본일치를기록한다. manifest.json은모든원본사본의byte/SHA256을기록한다. 로컬계정token·암호는보고서에서제거했고전용profile만삭제했다.
