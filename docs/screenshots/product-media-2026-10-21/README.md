# 선택 미디어 가공의 실제 화면과 결과

2026-10-21 `task verify:media`의 macOS arm64·Rust 자체 서버·두 Chromium 계정 실행이다. [원시 결과](../../design/evidence/2026-10-21-media.json)의 11개 경로가 통과했으며 원본은 `.analysis/product-runs/2026-10-21T06-37-26-984Z-media-ada4155b/`에 보존한다. 원본 PNG·SVG를 편집하지 않고 복사했고 [manifest](manifest.json)에 bytes·SHA-256을 기록했다. 기존 Pen 캡처를 덮어쓰지 않았다.

- [개인 배경 제거 미리 보기](background-private-preview.png): 실제 NASA 사진의 알파 결과를 체크무늬 위에서 확인하고 명시적으로 적용한다. 미적용 파일은 다른 참여자가 읽을 수 없다.
- [실제 SVG 표시](actual-photo-vector.png): 원본 사진과 vtracer의 806-path 결과가 다른 계정의 실제 앱에서 디코드됐다. [SVG 원문](photo-vector.svg)은 정적 geometry이며 캔버스의 편집 가능한 점으로 자동 바뀌었다는 뜻은 아니다.
- [외부 도구 생성 파일의 공동 표시](external-generated-collaboration.png): 이 작업의 내장 image_gen 도구로 새로 생성한 파일을 실제 CLI로 제출하고 문서에 적용한 뒤 Bob이 본 화면이다. mock PNG 응답이나 서버의 모델 호출이 아니다. 여러 결과를 같은 위치에 추가해 겹친 상태이며 자동 레이아웃 품질을 보여주는 화면으로 사용하지 않는다.

원본 [astronaut.png](astronaut.png)는 scikit-image가 제공하는 NASA Eileen Collins 사진이며 [공식 데이터 설명](https://scikit-image.org/docs/stable/api/skimage.data#skimage.data.astronaut)에 public domain으로 명시돼 있다. [배경 제거 PNG](background-removed.png)는 rembg 2.0.80/u2netp CPU 결과다. 완전 투명 108,712픽셀, 정확한 알파255는414픽셀, 알파240 이상 전경은139,091픽셀이다. 전경3좌표는254·배경3좌표는0이며 원본 첨부 hash는 바뀌지 않았다. softmask를 이진화해 검사를 통과시킨 결과가 아니다.

[생성 원문](generated-succulent.png)의 요청은 “작은 화분의 다육식물과 닫힌 파란 공책이 있는 나무 책상, 창문에서 들어오는 따뜻한 햇빛, 정사각형의 자연스러운 사진, 글자·로고·사람·워터마크·UI 없음”이다. Codex 기본 내장 image_gen을 사용했고 별도 API CLI로 전환하지 않았다. WorkAnything은 이 생성 도구를 필수 의존성으로 요구하지 않는다.

검증한 플랫폼·사진·모델 하나의 결과이며 모든 사진의 경계 품질, GPU·OS·공급자 호환성이나 전체 TODO 완료로 일반화하지 않는다. 두 앱은 같은 호스트의 독립 계정·브라우저 저장소다. 화면의 삭제 복구 알림은 개인 undo로 제거된 오브젝트의 기기 사본 안내이며 결과 SVG 디코드 오류가 아니다.
