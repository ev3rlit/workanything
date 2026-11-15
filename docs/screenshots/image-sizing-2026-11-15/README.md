# 이미지 원본 비율·가상 자르기 실행

2026-11-15 macOS의 격리 Chromium·무로그인 개인 저장으로 [구현](../../features/image-sizing.md)을 확인했다. 새 production 웹과 기존 release Rust 서버를 사용했으며 사용자 저장소나 설치된 앱 데이터는 사용하지 않았다.

| 화면 | 관찰 |
| --- | --- |
| [원본](original.png) | 400×200 두 색상 원본이 2:1 틀 전체를 채움 |
| [가상 자르기](crop.png) | 원본의 왼쪽 50%가 1:1 틀 전체를 채움. 원본 URL 보존 |
| [세로 원본](portrait.png) | 200×400으로 원본을 교체한 뒤 1:2 틀. 아래쪽 줌 컨트롤과 작은 선택 핸들은 편집기 오버레이 |

`image-ratio.e2e.ts`는 실제 모서리 드래그, crop 적용/undo/redo/전체 복원, 원본 교체/undo/redo, 기기 저장과 프로젝트 목록에서 캔버스 재열기를 확인했다. 색상 fixture로 기하와 여백을 확인한 범위이며 사진 가공 품질·실제 Electron 설치·연결 파일·다인 협업 전체 인수로 일반화하지 않는다.

최종 원본 실행: `.analysis/product-tests/runs/2026-11-15T12-55-48-467Z-49783-55387e6c/`, 1 test passed. 앞선 실패는 새 프로젝트 홈/새 캔버스와 재열기 탐색을 과거 선택자로 찾은 테스트 문제였으며 실패 trace를 그대로 보존했다.

격리 서버 데이터: `.analysis/image-ratio-20261115-6GCkIX/server/`. 서버는 검사 후 정상 종료했다. 빌드 로그는 같은 폴더의 `build.log`다.

SHA-256:

```text
apps/web/dist/index.html f4c160af9ef25da144e9a695a4fcebe228a094617fb62aaa9c0425c7f4ee11c3
target/release/wa-server 1c289671155f3531a2db83130e63fe54376359b83eb5c5f9b5611dd6e25abd47
original.png 36cdf1032354dcf2c7f144516c6cd61a83521a5122ab91db1504a3809b8d2e5e
crop.png 0144d21cf5cc890b0cf402d09133f5907de38859386acfc30e5c52ce9c9c0f33
portrait.png aacb208284caa96e213353d083588b2d911736be95e4e1973f93b916d373e823
```
