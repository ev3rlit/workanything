# 이미지 원본 좌표와 코드 참조의 실제 UI

2026-10-21 macOS arm64·자체 Rust 서버·독립 Chromium 두 계정에서 `task verify:runtime-ui -- --object-views`의 [실제 브라우저 2개 경로](../../design/evidence/2026-10-21-image-code-views.json)가 통과했다. 원본은 `.analysis/product-runs/2026-10-21T07-01-31-396Z-runtime-ui-fb3abb18/`다. 관련 binary·완성된 웹을 private 사본으로 고정했다. 실행하지 않은 다른 mode의 `runtime.e2e.ts`만 실행 중 편집됐으며 선택한 두 테스트와 해당 제품 소스가 바뀐 결과로 해석하지 않는다.

| 화면 | 직접 확인한 상태 |
| --- | --- |
| [이미지 crop 소유자](image-crop-owner.png) | 원본 오른쪽 절반을 표시하고 원본75%/50% 좌표에 의견을 남김 |
| [이미지 crop 참여자](image-crop-peer.png) | 다른 계정에서 같은 녹색/노란색 픽셀과 좌표 표시를 확인 |
| [원본 확대](image-original-coordinate-zoom.png) | 원본200%·내부 스크롤. 캡처는 왼쪽 위 영역이며75% 위치의 marker가 이 캡처 안에 있다는 뜻은 아님 |
| [코드 언어와 소스 참조](code-reference-two-user.png) | Python 표시·저장소/상대 파일12–20행·서로 다른 두 사용자의 실제 본문 입력 |

검증용 PNG는 브라우저 Canvas로 만든400×200 네 색상 이미지다. 다른 참여자와 standalone HTML의 실제 pixel을 확인했으며 원본 SHA-256은 `30460a81d4dc3c2d745422c66f23d069e0274a7d212f2b80a9abad897bb571bd`로 유지됐다. 사진 가공 품질을 이 색상 fixture로 검증한 것은 아니며 실제 사진의 가공은 [별도 미디어 증거](../product-media-2026-10-21/README.md)다.

PNG를 변경하지 않고 복사했으며 [manifest](manifest.json)에 원본 bytes·SHA를 기록했다. 첫 `2cc13a05` 실행은 제품의 crop·좌표·확대와 코드 경로가 통과한 뒤 동일 이름 div/SVG를 동시에 잡은 테스트 screenshot selector 때문에 실패했다. 해당 원본을 보존하고 실제 role=img SVG로 대상을 정확히 정한 뒤 같은 pixel 기준이 통과했다. 새 이미지·언어·OS·전체 renderer 호환성으로 일반화하지 않는다.
