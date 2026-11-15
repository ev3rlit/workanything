# iPad 공통 코어 최소 실험 화면

2026-11-16. [구현·검증 범위](../../features/mobile-app/implementation.md). 최종 UI 디자인이나 전체 모바일 앱 인수 자료가 아니다.

| 파일 | 실행 경로·확인 내용 |
| --- | --- |
| [세로](browser-portrait.png) | Chromium 1024×1366 터치 에뮬레이션 + 실제 macOS Rust 저장 adapter. 한글 본문·네트워크 차단 편집 |
| [가로](browser-landscape.png) | 같은 문서 1366×1024 viewport |
| [좁은 창](browser-narrow.png) | 같은 문서 744×900 viewport. 실제 iPad Stage Manager 검증은 아님 |
| [Electron 왕복](browser-desktop.png) | Simulator에서 생성한 `.wa` 사본을 새 Electron 프로필에서 열고 실제 공통 텍스트 편집기로 수정 |
| [Simulator 첫 재열기](simulator-first-reopen.png) | iPad Pro 11-inch M4 / iOS 26.5 / Tauri 네이티브 앱. XCTest 입력·드래그·회전·terminate/launch 후 화면 |
| [Electron 수정본을 Simulator에서 재열기](simulator-desktop-return.png) | Electron의 한글 수정과 Simulator의 추가 입력·드래그가 함께 남은 화면. 겹침/전체 캔버스 UX 평가 완료는 아님 |
| [SIGKILL 후 네이티브 재실행](simulator-after-sigkill.png) | 마지막 강제 종료 뒤 동일 Simulator 앱을 다시 launch. 별도 frontend 서버 없이 번들 화면과 저장 본문을 표시 |

브라우저 원본: `.analysis/mobile-app/1794766561387/`. Simulator 원본: `.analysis/mobile-app/simulator-1794766263510/`. 원본과 실패 시도 자료는 삭제하지 않았다. 이미지와 한글의 표시, 자동 삽입, OS 한글 키보드의 실제 조합을 구분한다. 실제 iPad·Pencil·VoiceOver·배터리/성능은 미검증이다.

데스크톱 수정본의 Simulator 재열기 원본은 `.analysis/mobile-app/simulator-1794766701357/`이며 `content-check.json`에 SIGKILL 후 읽은 본문·위치·opaque 데이터·첨부 해시를 남겼다.
