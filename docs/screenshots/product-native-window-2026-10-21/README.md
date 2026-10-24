# 실제 선택 OS 창의 두 사용자 화면

[실행 근거](../../design/native-window-verification.md)와 [원본 보고서](../../design/evidence/2026-10-21-linux-native-product.json)를 함께 읽는다. 실제 Linux Electron 제품 앱과 두 번째 로그인 브라우저에서 자신의 격리 X11 테스트 창만 등록했다. Pen 원본·macOS/Windows 지원·물리 키보드 검증으로 집계하지 않는다.

- [운영자의 실제 앱](native-window-shared.png): 입력 담당자를 팀원에게 이전한 상태, 원본 OS 입력 결과 `owner-peer`와 초록색 새 프레임.
- [두 번째 사용자](native-window-peer.png): 같은 OS 입력 결과의 디코딩과 단일 입력 담당자 상태.
- [게시한 PNG 원본](native-window-fixed.png): 공통 프로젝트 첨부로 저장한 720×480 화면, 라이브 공유와 별개로 문서에 남는다.
- [창 종료·호스트 재시작 후 정적 출력](native-window-after-restart.png): 정적 PNG와 캡처 시각, 내장 PNG를 넣은 HTML의 실제 파일 생성 및 실행 호스트를 출력하지 않는 경고.

네 이미지 모두 원본 바이트를 복사했고 [SHA-256 manifest](../../design/evidence/2026-10-21-linux-native-product-manifest.json)에 경로와 해시를 기록했다. 실제 두 앱의 픽셀·권한·CLI·입력 이벤트와 파일 바이트 비교는 JSON assertion이며 이미지의 모양만으로 통과한 것은 아니다. 저장 범위 설명, UI 상태와 오류 겹침은 원본 이미지를 열어 확인했다.

수명·초점 확인·등록 수명 수리를 포함한 [현재 7/7 원본](../../design/evidence/2026-10-21-linux-native-product-current.json)의 네 화면도 새 이름으로 보존한다. 기존 이미지는 덮어쓰지 않았다.

- [현재 운영자 앱](current-native-window-shared.png)과 [현재 두 번째 사용자](current-native-window-peer.png): 실제 `owner-peer` 입력 결과와 초록 프레임·담당자 상태.
- [현재 게시한 원본 PNG](current-native-window-fixed.png): 같은 720×480 OS 화면의 명시적 첨부.
- [현재 호스트 재시작 후 HTML 출력](current-native-window-after-restart.png): 정적 PNG 시각·호스트 연결 불가 안내와 내보낸 HTML의 저장 화면 경고.

[현재 SHA-256 manifest](../../design/evidence/2026-10-21-linux-native-product-current-manifest.json)에 원본 경로와 exact byte 해시를 기록했고 네 원본 모두 열어 확인했다. 이 이미지는 장시간 검증 결과가 아니다.

단일 캡처 버퍼와 라이브 캔버스·비트맵 해제를 적용한 [후속 7/7 원본](../../design/evidence/2026-10-21-linux-native-product-canvas.json)도 보관한다. [운영자](canvas-native-window-shared.png), [두 번째 사용자](canvas-native-window-peer.png), [게시 PNG](canvas-native-window-fixed.png), [재시작 후 HTML 출력](canvas-native-window-after-restart.png)은 새 이름의 원본 사본이며 [별도 manifest](../../design/evidence/2026-10-21-linux-native-product-canvas-manifest.json)에 해시를 기록했다. 네 이미지를 열어 렌더링·상태·경고를 확인했으며, 손상 JPEG 후 입력 차단은 같은 JSON의 실제 assertion으로 구분한다.

실제2725.962초에 실패한0692608f의 [운영자](input-order-soak-failure-owner.png)와 [동료](input-order-soak-failure-peer.png) 화면도 보존한다. 두 화면 모두 원본 입력값 `round-`와 마지막 완료 명령44를 보여 주며 직접 열어 확인했다. 기대값 `round-45`를 확인하지 못한 전체 실패이며 1시간 통과 화면이 아니다. [원본·별도 입력 순서 진단](../../design/evidence/2026-10-21-native-input-order.json)과 [exact byte 해시](../../design/evidence/native-input-order-2026-10-21/manifest.json)를 함께 읽는다. 종료 전 원본 DOM·선택 범위를 수집하지 못한 한계는 화면만으로 채우지 않는다.

현재 canonical main과 검증기를 고정한 [234d585a의 전체7/7](../../design/evidence/2026-10-21-linux-native-product-canonical.json)도 새 이름으로 보존한다. [운영자](canonical-native-window-shared.png), [동료](canonical-native-window-peer.png), [명시 게시 PNG](canonical-native-window-fixed.png), [호스트 재시작 후 정적 HTML](canonical-native-window-after-restart.png) 네 원본을 열어 입력 결과·담당자·정적 출력 경고를 확인했다. [별도 manifest](../../design/evidence/2026-10-21-linux-native-product-canonical-manifest.json)는 원본과 byte 동일하며 장시간·macOS 종료 검증으로 일반화하지 않는다.

[실제3600.056초 결과](../../design/evidence/2026-10-21-linux-native-one-hour.json)의 최종 [명시 게시 PNG](one-hour-native-soak-fixed.png), [실행 종료 직전 앱](one-hour-native-soak-end.png), [호스트 재시작 후 정적 출력](one-hour-native-soak-after-restart.png)도 원본 그대로 보존했다. 세 이미지를 열어 실제 `round-59`와 마지막 색상·라이브 표시·재시작 후 연결 안 됨/정적 PNG 시각을 확인했다. 화면의 fixture clock은 준비 단계부터 시작하므로 보이는3614초를 연속 시험 기간으로 대신하지 않으며, JSON의 단조 시간3600.056초를 사용한다. [별도18개 manifest](../../design/evidence/native-one-hour-2026-10-21/manifest.json)는 이미지 해시와 원본 경로를 포함한다.
