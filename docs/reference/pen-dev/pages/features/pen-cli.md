# pen.dev CLI

- 출처: [공식 문서](https://docs.pen.dev/for-developers/pen-cli)
- 조회일: 2026-10-20

공식 문서를 읽고 작성한 독립 요약이며 원문 미러·구현 검증 결과가 아닙니다.

별도 CLI가 같은 편집 엔진으로 headless 생성·수정·내보내기를 수행합니다. 프롬프트·첨부·모델·작업 폴더·사용량·미리보기를 지정하며 interactive 모드는 실행 중 앱이나 독립 문서를 다룹니다. MCP로 문서 실행·상태·스타일·skill을 다루고 이미지·PDF·HTML을 내보냅니다.

현재 agent·export·interactive·workspace 기능에는 인증이 필요합니다. 작업 파일은 첫 성공 이후 종료하며 export 실패가 종료 코드에 반영되지 않을 수 있어 결과 파일도 확인해야 합니다. Backend URL 설정이 있다는 사실은 셀프호스팅 지원을 증명하지 않습니다. 설치·실행 검증은 하지 않았습니다.
