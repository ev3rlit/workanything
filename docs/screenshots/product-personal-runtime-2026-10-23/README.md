# 2026-10-23 개인 기기 실행 UX 화면

현재 React production 웹과 소스 Electron을 고정해, 소유한 fixture 작업 폴더·웹 페이지·정확한 Linux X11 창만 조작한 화면이다. 화면·입력의 실행 결과, 수정 이유와 미검증 범위는 [실행 기록](../../analysis/react-personal-runtime-verification.md)에 있다.

- [macOS 개인 실행](2026-10-22T19-49-33-890Z-066c8d3a/)
- [계정 전환·viewer 본인 기기 코드 실행](2026-10-22T18-22-05-805Z-4cf16d5d-identity/)
- [Linux X11 창·브라우저·한글 입력과 정적 상태 개선 후](2026-10-22T19-30-06Z-1f2497e9-linux/)
- [두 실제 Electron 참여자의 터미널 관찰·입력·복구](2026-10-22T19-46-40-002Z-88c57d7c/)
- [실행별 보고서와 화면 SHA-256](../../analysis/evidence/react-personal-runtime/index-v2.json)

키·프로필·DB·원본 로그는 이 폴더에 보관하지 않는다. `.analysis/`의 원본 실행은 보존한다. 반복 수집은 `task ux:personal-runtime:collect -- .analysis/<통과한 실행 폴더> ...`를 사용한다. 이전의 정적 캡처 ‘입력 모드’ 표시는 개선 전 근거로 보존하며, 이후 실행은 다른 run 폴더에 생성한다.
