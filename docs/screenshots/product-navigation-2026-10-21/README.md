# 오프라인 탐색과 레이어 키보드

- [재연결 후 오래된 오류가 없는 화면](navigation-online-no-stale-toast.png): 실제 오프라인 reload·명시적인 삭제 실패·온라인 재확인 뒤 사용자가 쓰기 오류를 닫은 화면이다. 실패한 삭제는 자동 재시도되지 않았다.
- [레이어 검색과 키보드 접근](navigation-keyboard-layer.png): 실제 Arrow/Home/End·Space 다중 선택·Enter 캔버스 초점 검증 후 검색 결과다. 움직임은 이미지로 추정하지 않고 아래 실행 assertion으로 검증했다.

[실제 2개 회귀 근거](../../design/evidence/2026-10-21-navigation.json), [원본·해시](manifest.json). 계정과 문서는 임시 fixture이며 Pen 원본과 구분한다. 실제 logout 뒤 401 확인·cache 없는 오프라인 실패도 검사했지만 이 두 캡처에 모든 후반 상태가 보인다고 주장하지 않는다.
