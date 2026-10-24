# 실제 Linux 제품의 네트워크 heuristic 실패 원본

[수정 전 실패 JSON](../../design/evidence/2026-10-21-linux-desktop-red.json)과 [실패 원본 PNG](linux-product-failure.png)를 그대로 보존했다. network:none의 실제 Electron은 `navigator.onLine=false`였고, localhost HTTP·CLI·서버가 살아 있어도 문서 WebSocket을 시도하지 않았다. 화면의 기본 viewer·객체0·오프라인은 통과가 아니다.

[동일 network:none의 후속 제품 GREEN](../../design/linux-desktop-verification.md)과 구분한다. [원본 manifest](manifest.json)는 수정하지 않은 PNG의 byte/hash를 기록한다.
