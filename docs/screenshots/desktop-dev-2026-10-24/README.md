# 패키징 없는 Electron 개발 화면

2026-10-24 macOS ARM64의 실제 Electron에서 확인했다. 별도 테스트 프로필과 `127.0.0.1:55174` Vite를 사용했으며 기존 사용자의 패키지·개인 문서는 사용하지 않았다. [개발 실행 절차와 검증 경계](../../development/desktop-dev.md)를 함께 읽는다.

- [실제 개발 창](desktop-dev.png): 현재 Electron 소스와 debug Rust owner로 포스트잇을 작성·저장하고, CSS를 두 번 수정해 창 재실행 없이 반영한 뒤 캡처했다. 테스트용 CSS 속성은 화면에 장식을 추가하지 않으며 검사 후 원복했다.
- [프로세스 재실행 후](reopened.png): Electron을 종료하고 같은 개발 프로필로 다시 실행한 뒤 저장된 본문을 확인했다.

캡처만으로 HMR·저장 복구를 판단하지 않으며 [실행 결과](../../../.analysis/desktop-dev/smoke-1792824289934/result.json)와 [재실행 결과](../../../.analysis/desktop-dev/smoke-1792824289934/reopen.json)를 근거로 한다. Windows/Linux 또는 패키징된 앱의 실행 화면은 아니다.
