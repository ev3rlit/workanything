# 다각형·베지어 제어와 점 편집

`task verify:vectors`의 [실제1개 경로](../../design/evidence/2026-10-21-vectors.json)는 2026-10-21 08:45 UTC에 macOS arm64·실제 Rust 서버·고정 생산 웹·두 계정에서 통과했다. 원본은 `.analysis/product-runs/2026-10-21T08-45-34-263Z-vectors-256a9a8b/`, [세부 assertion](vector-verification.json)은 같은 실행에서 그대로 복사했다.

[작성자 제어점 화면](vector-controls-owner.png)에서 닫힌 다섯 점 다각형과 out45/−30 필드·실제 굽은 첫 세그먼트, [참여자 재열기](vector-reloaded-peer.png)에서 같은 곡선과 별도 원본 베지어를 직접 확인했다. UI로5점 생성·닫힘 토글, 서로 다른 두 계정의 in/out offset 동시 편집, 양쪽 SVG의 실제 cubic 제어 좌표 `[165,-18,188,53,223,73]`·native `getTotalLength`, 점 추가/상대 삭제·기존 ID/제어값·reload 보존을 검사했다.

검증은 stable point 사이의 cubic offset 편집이며 Pen 호환 boolean/path topology나 SVG 원본 arc parameter 편집을 의미하지 않는다. 사각형/타원·SVG 가져온 점은 [기본 표현](../product-figjam-2026-10-21/README.md)과 [입력 검증](../../design/evidence/2026-10-21-html-assets-portable.json)의 별도 실제 증거와 조합한다. 파일 bytes·hash는 [manifest](manifest.json)에 보존했으며 private fixture는 삭제됐다.
