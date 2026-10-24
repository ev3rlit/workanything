# 실제 Linux 제품의 초점 실패 진단 원본

[중간 진단 JSON](../../design/evidence/2026-10-21-linux-desktop-focus-red.json)과 [실패 PNG](linux-product-failure.png)를 보존했다. 원인 분리용 internal bridge에서 실제 제품의 pointer 입력 후 초점이 `편집 캔버스`로 이동했다. 이 진단의 pointer는 Playwright였고 OS 키 입력은 실행 전에 차단됐으므로 실제 OS 입력 통과로 집계하지 않는다.

[최종 제품 GREEN](../../design/linux-desktop-verification.md)은 network:none에서 실제 XTest OS click→자동 키보드 초점→키 입력을 통과했다. [원본 manifest](manifest.json)에 byte/hash를 기록했다.
