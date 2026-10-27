# UI 시안 실제 화면

2026-10-27. 새 `ui-design` 피처의 생산 웹 실행에서 얻은 원본 PNG다. 인디 아케이드는 이번 인수를 위해 작성한 가상 자료이며 제품 템플릿이 아니다. [시안·portable 자료](../../features/ui-design-surface/examples/README.md)와 [실행 결과·제한](../../features/ui-design-surface/implementation.md)을 함께 확인한다.

원본 실행은 `.analysis/product-tests/runs/2026-10-26T21-35-33-476Z-79747-705564d7/`이다. [source-lock.json](source-lock.json)에 원본 경로와 SHA-256을 보존했다. 이미지는 자르기·리사이즈·색 변경 없이 복사했다. 이후 목적 상태와 뒤로 가기의 개선은 별도 테스트 기록을 따르며 이 캡처를 덮어쓰지 않았다.

| 화면 | 관찰 범위 |
| --- | --- |
| [데스크톱 홈](indie-arcade-home-desktop.png) | 혼합 발표 안의 데스크톱 반응형 홈 |
| [모바일 홈](indie-arcade-home-mobile.png) | 같은 정본의 모바일 배치·제목 단어 보존 |
| [홈 footer](indie-arcade-home-footer.png) | 긴 페이지 끝의 콘텐츠 |
| [모바일 시안 테스트](indie-arcade-mobile-test.png) | 모바일 viewport의 모의 상호작용 |
| [원문과 연결](indie-arcade-source-connections.png) | 원문 편집과 화면 연결 목록 |
| [새 저장소 복원 후 흐름](indie-arcade-restored-flow.png) | portable 가져오기 후 상태·화면 전환 |
| [브라우저 개인 CLI](ui-design-browser-personal-cli.png) | 개인 캔버스의 내부 요소 선택·CLI 수정 결과 |
| [분할 화면 선택](ui-design-split-selection.png) | 도킹 pane별 도구와 활성 선택 |

화면만으로 저장·협업·권한·OS IME의 성공을 추정하지 않는다. 실제 두 사용자 수렴·복구·CLI·정적 출력의 판정은 테스트 결과에 기록되어 있으며, 후속 [실제 macOS IME 기록](macos-ime.json)과 [원본 화면](macos-native-ime.png)은 별도 경로의 Electron·Vite 개발 웹에서 CUA 키 입력·Escape·저장/재실행을 확인했다. `compositionend.isTrusted=false`를 포함한 원래 이벤트 플래그와 이미지 해시를 보존한다.
