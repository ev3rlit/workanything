# 별도 Linux 캔버스 IDE 자체 설치·복원 화면

2026-10-25. 새 production 이미지·Linux Chromium 156·별도 named volume 두 개에서 관찰했다. [실행 범위·source checkpoint·실패 이력](../../features/canvas-ide/selfhosting-validation.md)과 [원시 manifest](../../../.analysis/ide-selfhost/run-01/manifest.json)를 함께 읽는다. 같은 Mac의 Docker Desktop Linux VM이며 다른 물리 서버·사람의 UX 평가와 구분한다.

| 화면 | 확인한 것 |
| --- | --- |
| [첫 설치 Three.js·HUD](original-threejs-hud.png) | 실제 WebGL 실행, 같은 CSV/코드/CSS/문서 연결, 사용자 스타일 |
| [첫 설치 일반 웹](original-general-web.png) | 게임 없는 프로젝트가 같은 파일·표·정적 profile을 사용 |
| [WAzip의 실제 production UI 복원](original-wazip-restored.png) | 새 ID의 사본을 가져온 뒤 실제 Three.js 실행 |
| [R03 warm 전환 실패](before-warm-inactive.png) | 내용은 보이지만 header/Runtime controller가 비활성으로 남은 수정 전 상태 |
| [새 volume의 Three.js·HUD](restored-threejs-hud.png) | 파일·CSS·CSV·고정 결과와 원본 archive를 복구한 R04 production 실행 |
| [새 volume의 일반 웹·warm 전환](restored-general-web.png) | 수정된 header/도구 활성과 복원한 상품 데이터 실행 |

화면은 근거 사본이다. 원본은 `.analysis/ide-selfhost/run-01/`에 보존했다. 캡처만으로 백업 원문·외부 통신 차단·두 사용자 협업을 추정하지 않으며 실제 JSON·route·hash·CLI 기록을 따른다. WebGL은 SwiftShader software renderer이고 iframe 내부는 스크롤할 수 있다. 정확한 390px viewport·성능·전체 UX 인수는 이 전체 배치 사진으로 완료 처리하지 않는다.
