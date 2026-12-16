# Progressive UI 전체 카탈로그 화면

실제 Chromium 156.0.8078.4의 opaque sandbox iframe에서 현재 고정 renderer를 실행했다. 17개 등록 type의 편집 미리보기, 실제 Dialog, 한글 Input·Textarea, Select 선택, Checkbox 토글, Tabs 선택, Table 열·행, Grid 반응형 배치와 설계자가 지정한 비활성 상태를 assertion으로 확인했다. 외부 HTTP/HTTPS 요청은 차단했고 요청이 없었다.

- [17종 편집 미리보기](all-17-edit.png)
- [실제 입력 후 Play](all-17-play-input.png)
- [390px 화면](all-17-mobile.png)

스크린샷은 실행 근거와 함께 읽는다. 실제 Electron·협업·모든 접근성 도구·대상 사용자 평가를 이 검사로 대체하지 않는다. Tabs는 등록 카탈로그의 선택 상태를 확인하며 임의 탭별 콘텐츠 편집을 구현했다고 주장하지 않는다.
