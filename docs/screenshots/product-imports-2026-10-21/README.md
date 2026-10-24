# HTML·SVG·이미지·Figma JSON 가져오기 실행 화면

2026-10-21 14:05 KST에 macOS arm64·Playwright 1.64.1·headless Chromium에서 실행한 두 테스트의 캡처다. 실제 Rust 서버와 production 웹 파일을 시작 전에 복사해 고정했다. [전체 실행 결과](../../design/evidence/2026-10-21-html-svg-import.json)와 [원본 경로·PNG 해시](manifest.json)를 함께 읽는다. 계정·문서·원본 페이지는 disposable fixture이며 토큰·비밀번호는 화면에 없다. PNG 바이트는 수정하지 않았고 기존 Pen 원본 11장과 앞선 제품 캡처를 덮어쓰지 않았다.

| 화면 | 실제 상태와 확인한 범위 |
| --- | --- |
| [로컬 자산·SVG·Figma JSON](import-sources.png) | 폴더 CSS와 상대 PNG·JPEG·폰트를 분석해 자체 서버에 첨부하고, 다른 계정에서 배경 원본 픽셀과 FontFace 로드를 확인했다. 가져온 SVG의 원래 점 stable ID를 유지한 채 x를 8로 변경한 속성 화면이다. 여러 번 가져온 fixture가 같은 시작 좌표에 겹쳐 있는 최종 상태이며 자동 배치 품질을 검증한 화면은 아니다. |
| [localhost 전체·선택 요소](import-localhost-selection.png) | 전체 body와 `.selected`를 각각 정적 노드로 가져온 결과다. 원본 JavaScript는 실행하지 않으며 선택 범위 밖 본문·URL query·서버 인증정보가 새 선택 결과에 포함되지 않는 것을 별도 assertion으로 확인했다. 두 결과를 동일 위치에 삽입했으므로 서로 겹쳐 보인다. |
| [standalone HTML + CSS](import-standalone-html.png) | 14:27 KST 후속 실행에서 가져온 CSS 배경·상대 JPEG·TTF를 내장한 독립 문서를 실제 브라우저에 열었다. 배경 40×20·위치 10×5·반복 없음, 원본 PNG 픽셀과 FontFace 로드·외부 HTTP 요청 0을 검사했다. |
| [standalone Tailwind 유틸리티](import-standalone-tailwind.png) | 같은 문서의 유틸리티 CSS 출력이다. 실제 픽셀·폰트·배경 설정을 검사하고 두 PNG를 직접 열어 같은 표현을 확인했다. |

SVG arc는 cubic Bezier로 변환하며 여러 subpath의 winding·구멍 합성에는 경고를 표시한다. Figma는 REST 파일·선택 레이어 JSON의 제한된 정적 변환이고 `.fig` 바이너리·원본 컴포넌트 실행과 구분한다. 외부 폰트·효과·자동 레이아웃 등 누락은 분석 결과로 알린다. 사용한 Inter 파일은 수정하지 않은 Desigma 고정 checkout의 SIL OFL 1.1 테스트 첨부이며 `import-font-OFL.txt`를 원본 실행 폴더에 보존했다. 제품 내장 폰트로 배포한 것이 아니다.

이 결과는 native OS 입력·다른 브라우저·모든 HTML/CSS/SVG/Figma 호환성이나 전체 TODO 완료를 뜻하지 않는다. 화면만으로 동시 편집·원본 이미지 디코드·폰트 로드·자산 권한을 입증하지 않으며 실제 테스트 결과를 근거로 구분한다.

[후속 최종 실행](../../design/evidence/2026-10-21-html-assets-portable.json)은 앞선 두 경로를 다시 통과하고, 위 독립 출력·Bundle 다운로드/재가져오기·CSS 자산의 새 URL 연결·다른 참여자의 인증 표시와 수평 SVG stroke를 추가했다. 원본은 `.analysis/product-runs/2026-10-21T05-27-04-405Z-runtime-ui-068c3a8e/`이며 source·test·고정 웹/binary hash를 기록했다. 앞선 두 캡처와 후속 standalone 캡처의 실행 시점을 manifest로 구분한다.
