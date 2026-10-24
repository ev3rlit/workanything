# 기본 캔버스 표현과 링크 미디어

`task verify:runtime-ui -- --figjam`의 [3개 실제 브라우저 경로](../../design/evidence/2026-10-21-figjam-basics.json)가 2026-10-21 08:45 UTC에 통과했다. macOS arm64·자체 Rust 서버·독립 Chromium 두 계정·고정 생산 웹/CLI를 사용했고 추적 소스 변경0·개인 fixture 삭제를 확인했다. 원본은 `.analysis/product-runs/2026-10-21T08-45-34-349Z-runtime-ui-82fc01e3/`다.

| 원본 화면 | 직접 확인한 상태와 assertion |
| --- | --- |
| [native 펜](figjam-native-ink.png) | 실제25개 포인터 점의 녹색 획·단일 tap 점·상대 포스트잇. release 전 서버 미적용, peer 경로·round cap·개인 undo/redo·Escape 취소는 [실제 요약](figjam-ink-summary.json)으로 구분 |
| [도형·연결선·세 Mermaid](figjam-shapes-connectors-mermaid.png) | 타원/사각형 본문·연결선의 계약 확인 레이블·섹션, flowchart/sequence/state의 실제 SVG. endpoint 이동·원문 구문 실패/복구·두 앱 렌더는 [assertion](figjam-diagrams-summary.json)에 포함 |
| [링크 미디어](figjam-links-media-emoji.png) | 실제2초 MP4의 디코드/재생 위치와 기기별 일시 정지, 명시적 원본 링크·localhost 안내. 이 캡처에서는 이모지/메모와 오류 이미지가 영상 뒤에 가려져 있으며 해당 상태는 [별도 assertion](figjam-media-summary.json)에서 확인 |

URL PNG80×40·MP4 320×180/15fps/2초는 검증용 자체 HTTP fixture다. 실제 두 앱의 이미지 decode·영상 재생, 다른 참여자 플레이어의 일시 정지 유지, 외부 원본으로 앱 Authorization 미전송·이미지404 표시, 이모지👍✨·팀 의견·공유 포스트잇 본문을 검사했다. 영상은 ffmpeg가 만든 합성 testsrc이며 제품 영상 자산으로 번들하지 않았다.

첫 `92610998` 실패는 잘못된 toolbar selector와 실제 발표/검토 도구의 겹침을 드러냈다. 원본은 보존했고 정확한 접근성 이름·포인터 hit 진단 뒤 제품 toolbar 위치를 desktop64/mobile56px로 분리한 최신 빌드에서 같은 동작 검사가 통과했다. 물리 펜의 압력/기울기·모든 Mermaid 문법·임의 외부 영상 서비스·모든 브라우저의 미디어 정책까지 검증한 것은 아니다. bytes·hash는 [manifest](manifest.json)에 보존했다.
