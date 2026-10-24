# 문서의 즉시 Markdown 편집 검증

2026-10-24 최종 React 웹과 새 macOS arm64 Electron 패키지의 실제 실행 근거다. [구현·사용법·평가 캔버스 열기](../../design/markdown-inline.md), [원본 위치·SHA-256·검증 범위](manifest.json)를 함께 확인한다. 이미지와 결과 JSON은 원본 바이트 그대로 복사했으며 테스트 계정·프로필·DB는 로컬 `.analysis`에 남겼다.

- [Electron 직접 입력과 서식 도구](native-live-editing.png)
- [Electron CRLF 표와 읽기 전용](native-crlf-table.png)
- [390px 창의 문서](web-narrow.png)
- [두 사용자 공동 편집](web-collaboration.png)
- [웹 실행](web-report.json), [개인 11단계](web-personal.json), [협업 5단계](web-collaboration.json)
- [Electron 실행](native-report.json), [개인 11단계](native-personal.json)
- [수정 중 CRLF 표 실패](crlf-table-red.json)

최종 웹·Electron은 같은 웹 빌드이며 페이지 오류는 각각 0건이다. 화면만으로 저장·undo·재접속을 추정하지 않고 각 결과의 실제 assertion을 근거로 삼는다. 실제 OS IME·Windows·Electron 외부 브라우저 확인창은 미실행이다. native 결과 안의 외부 링크 단계는 이 OS 동작을 미실행으로 명시하며 웹의 실제 modifier 클릭·새 창 검사와 구분한다.
