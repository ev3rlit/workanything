# 실제 Linux WorkAnything 제품 화면

[7개 제품 경로 결과](../../design/evidence/2026-10-21-linux-desktop.json)와 [검증 방법·수정 전후·OS 비교](../../design/linux-desktop-verification.md)에 연결된다. 수정하지 않은 main.cjs와 고정 생산 웹을 실제 Linux Electron에서 실행했다. 예전 standalone native capability 화면과 구분한다. 원본 PNG를 수정하지 않고 복사했고 [manifest](manifest.json)에 원본 경로·bytes·SHA-256을 기록했다.

| 원본 | 내용 |
| --- | --- |
| [live](linux-product-live.png) | 실제 BrowserPanel과 별도 BrowserHost 세션의 인증 이미지 |
| [125% 확대·clip](linux-product-zoom125.png) | native125%·phone150%, 실제 stage/image 경계 |
| [가림 객체](linux-product-occluded.png) | 실제 높은 z의 객체가 프리뷰 입력을 가림 |
| [OS 입력 중](linux-product-input.png) | XTest click/key 단계. 최대2fps live 이미지의 마지막 poll 화면이며 최종 문자열은 JSON·고정 PNG로 확인 |
| [GUI가 저장한 원본 PNG](linux-product-fixed.png) | 390×844의 `linux-input` 최종 프리뷰 캡처 |
| [native 고정 화면](linux-product-snapshot.png) | BrowserHost 종료 후 제품 앱의 저장된 캡처 표시 |
| [다른 계정의 고정 화면](linux-product-peer-snapshot.png) | 같은 문서의 두 번째 제품 GUI도 PNG를 decode |

Windows/Wayland·GPU/FPS·Linux installer·임의 외부 OS 창 지원으로 확대하지 않는다.
