# 폰트·아이콘과 디자인 변수

[폰트·아이콘 원본 화면](09-fonts-icons-original.png)은 `.analysis/product-tests/runs/2026-10-21T00-57-38-481Z-664-209cfc97/design-fonts-icons-paints.png`를 변경 없이 복사한 캡처다. macOS arm64·실제 Rust 서버·Vite 앱·Chromium에서 [두 디자인 브라우저 경로](../../design/evidence/2026-10-21-design-assets.json)가 통과한 당시 화면이다. 후속 생산 빌드의 [컴포넌트·슬롯 시험](../../design/evidence/2026-10-21-design-followup.json)과 구분한다.

직접 이미지에서 팀 첨부 폰트 `WA Inter Verification`을 선택한 상태, 변수로 바뀐 `Token typography`, 한국어 검색으로 생성한 Heart 아이콘과 선·다중 채우기·그림자 패널을 확인했다. 실제 TTF 업로드·FontFace 로드·`document.fonts.check`·자산 URL·검색 동작은 캡처만으로 추론하지 않고 해당 브라우저 assertion을 근거로 삼는다. 폰트는 고정 Desigma checkout의 SIL OFL Inter를 테스트 프로젝트에 첨부했고 원본 OFL 고지는 같은 실행 폴더의 `inter-font-OFL.txt`에 보존했다.

기존 `07-css-token-diff.png`·`08-css-token-diff-readable.png`는 [CSS 토큰 실행](../../design/evidence/2026-10-21-css-tokens.json)의 별도 캡처다. 파일을 덮어쓰지 않았으며 [디자인 계약](../../design/frame-model.md)에서 지원하는 폰트·아이콘·테마 범위와 원본 보존 조건을 설명한다.
