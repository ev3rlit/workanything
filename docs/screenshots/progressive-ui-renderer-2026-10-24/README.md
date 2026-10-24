# Progressive UI 독립 renderer 화면

2026-10-24 macOS 26.2 ARM64, Playwright Chromium 156.0.8078.4에서 고정 HTML을 실행했다. 외부 HTTP/HTTPS 요청을 차단하고 한글 긴 문구·메모 입력·확인 모달을 표시했다. 아래 배율은 **브라우저 CSS zoom**이며 WorkAnything 캔버스 zoom·실제 Electron·대상 사용자 사용성 평가와 구분한다.

| 화면 크기 | 50% | 100% | 200% |
| --- | --- | --- | --- |
| 1440×900 | [화면](final-modal-1440x900-50.png) | [화면](final-modal-1440x900-100.png) | [화면](final-modal-1440x900-200.png) |
| 1024×768 | [화면](final-modal-1024x768-50.png) | [화면](final-modal-1024x768-100.png) | [화면](final-modal-1024x768-200.png) |
| 390×844 | [화면](final-modal-390x844-50.png) | [화면](final-modal-390x844-100.png) | [화면](final-modal-390x844-200.png) |

9개 최종 조합의 document 가로 overflow가 없었고, 확인한 모달 rect가 viewport 안에 있었다. 가장 좁은 390×844·200%에서는 x28/y89, 폭334/높이665였다. [최종 geometry·fixture hash](../../../.analysis/progressive-ui/renderer-visual-results-final.json), [빈 초안](final-empty.png), [비호환 카탈로그 오류](final-error.png), [상태별 예외 결과](../../../.analysis/progressive-ui/renderer-state-results-final.json)를 보존한다.

초기 캡처 `modal-*`와 [초기 geometry](../../../.analysis/progressive-ui/renderer-visual-results.json)도 보존한다. 초기 화면에서 확인한 기본 Button variant와 demo Dialog 제목 중복을 수정해 위 `final-*` 화면을 다시 얻었다. 입력·이동·모달·뒤로 가기 복구는 [새 E2E 원본](../../../.analysis/product-tests/runs/2026-10-24T07-50-39-449Z-20049-417ecd5d/results.json)에 있다. 스크린샷만으로 저장·협업·셀프호스팅 성공을 추정하지 않는다.

[의존성·격리와 고지](../../features/progressive-ui/dependencies.md), [독립 renderer 검증 범위](../../features/progressive-ui/renderer-validation.md), [기획서 V09/V14](../../features/progressive-ui/README.md)를 함께 본다.
