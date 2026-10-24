# JS/TS 언어 도구 — 실제 production 화면

2026-10-24 macOS ARM64·Chromium 156.0.8078.4·1440×1000, 새 개인 IndexedDB에서 현재 production 앱을 UI로 조작했다. 개발 harness·단위 library API 검사와 구분한다.

- [검토 결과가 잘리던 이전 상태](before-clipped-review.png): 언어 도구가 canvas 객체 안에서 줄어들지 않아 숨긴 바깥 영역이 96px 스크롤되었다. 자동 클릭은 통과했지만 원문 위쪽과 검토 결과가 함께 보이지 않았다.
- [수정 후 실제 휠로 이름 변경을 검토](rename-review.png): 코드·영향받는 두 파일의 세 위치·적용 버튼이 객체 안에 보인다. 바깥 scroll은 0이며 내부 도구 영역만 203px 스크롤됐다.
- [캐시 후 오프라인 worker의 실제 진단](offline-worker-diagnostic.png): 생산 JS bundle을 받은 같은 프로필에서 Chromium offline 상태로 worker를 다시 시작하고 TS2322를 확인했다.
- [production 빌드 식별·원본 결과](production-result.json), [개발 worker의 소스 해시·실제 CDP heap 표본](worker-result.json).

최신 production 원본은 `.analysis/product-tests/runs/2026-10-24T14-44-04-638Z-52464-c1642213/ide-language-production/`다. `task test:web:e2e -- canvas-ide-language-production.e2e.ts` **1개 통과**. `webBuildSha256`은 `6831fa50c1685d0d566ed91be2f8d7b2a299ec9c4c7e7d212cf7e0225670b2f7`, worker JS는 6,464,370바이트·SHA-256 `4978628bc9f74cb8ab1a6135072d0f4825c2c8e8c9c709ce304d776e120d5b91`이다.

실제 개인 캔버스→프로젝트/파일 생성→자동완성·진단→cross-file 이름 변경 검토/한 번의 undo→저장·재열기를 수행했다. 언어 도구를 켜기 전에는 worker가 없었으며, 최초 사용 자원을 캐시한 뒤 오프라인 재시작을 확인했다. 첫 사용부터 오프라인인 경우의 다운로드, 실제 OS IME, Electron·별도 Linux 설치는 이 실행에 포함하지 않는다. 기본 앱과 파일 저장은 언어 도구 켜기를 요구하지 않는다.

[구현과 범위](../../features/canvas-ide/language-tools.md)를 함께 읽는다. 전체 IDE 완료·UX 전체 인수·OS RSS/GPU 메모리 검증으로 확대하지 않는다.
