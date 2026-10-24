# Progressive UI 별도 Linux 자체 설치·복원 화면

2026-10-24, 현재 source snapshot의 제품 이미지와 Linux Chromium 156.0.8078.4에서 실행했다. Docker Desktop의 새 Linux named volume 두 개와 외부 route 없는 namespace를 사용했다. [전체 실행 경계와 실패·복구 이력](../../features/progressive-ui/selfhosting-validation.md), [원시 manifest](../../../.analysis/progressive-ui/selfhost/run-01/manifest.json)를 함께 확인한다.

| 화면 | 확인한 것 |
| --- | --- |
| [첫 설치 GUI](original-saved.png) | 새 서버에 공통 API로 배치한 4개 화면, GUI로 바꾼 제목, 서버 동기화·페이지 재열기 |
| [첫 설치 portable 재생](original-portable-play.png) | 제품에서 내보낸 HTML의 입력·모달·완료 시연 |
| [새 volume 복원 GUI](restored-saved.png) | 원래 계정으로 로그인한 새 설치에서 동일 화면·제목·흐름 복구 |
| [복원 설치 portable 재생](restored-portable-play.png) | 새 설치에서 다시 내보낸 HTML의 독립 시연 |

원본 화면은 `.analysis/progressive-ui/selfhost/run-01/`에 그대로 보존하고 이 폴더에는 사본을 추가했다. 캡처만으로 백업 원문·권한·외부 통신 차단을 추정하지 않으며 실행 JSON·route·archive hash를 함께 본다. 같은 Mac의 별도 Linux 컨테이너이며 다른 물리 서버·신규 인간 운영자·실제 Electron 검증과 구분한다.
