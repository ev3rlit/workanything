# 캔버스 이미지 위 직접 자르기

2026-11-15 사용자 요청에 따라 별도 자르기 dialog를 제거하고 [캔버스 이미지 위 편집](../../features/image-sizing.md)으로 변경했다. 이미지 자체는 현재 위치와 배율을 유지하고, 잘린 원본 부분을 펼쳐서 영역/핸들을 표시한다. 적용·취소·전체 선택은 이미지 근처의 도구에서 처리한다.

| 화면 | 관찰 |
| --- | --- |
| [데스크톱](desktop.png) | 캔버스 150% 상태의 이미지에서 오른쪽 변을 조절. 주변 캔버스·패널·도구는 유지되며 dialog 없음 |
| [터치](touch.png) | 캔버스 51%·390×844에서 터치로 영역 조절. 핸들의 화면상 크기와 이미지 근처 도구 유지 |

최종 Chromium 실행은 `.analysis/product-tests/runs/2026-11-15T14-20-39-468Z-25180-ca2d547e/`이며 두 테스트 모두 통과했다. 실제 `/Applications/WorkAnything.app/Contents/Resources/web`와 내장 `bin/wa-server`를 **새 테스트 저장소**에 연결했다.

- `image-ratio.e2e.ts`: 자르기 region이 `.canvas-object` 안에 있고 dialog가 없는 것, 확대된 캔버스의 변 조절, 적용 후 위치/크기가 선택 영역과 같은 것, 새 영역·이동·키보드·경계·취소·이미지 영역에서 Esc·undo/redo·전체 원본 복원·원본 교체·모바일 크기 변경·터치·기기 저장/재열기.
- `image-crop-conflict.e2e.ts`: 다른 계정의 crop·캔버스 위치·잠금 변경 후 열린 초안 적용 차단. 전체 다인 협업 인수로 일반화하지 않는다.
- `task test:web`: 69개 파일·504개 테스트 통과. 회전 기하와 배율/회전의 좌표 역변환은 단위 테스트 범위다. 실제 회전 이미지의 Electron 입력 검증과 구분한다.
- `task desktop:install`: release Rust·production 웹·패키징·코드 서명 확인·실제 앱 교체 완료. 정확한 manifest는 `.analysis/desktop-install/1794752246188-95e24c21/desktop-build.json`, 로그는 `.analysis/image-inline-crop-install-20261115.log`다.

같은 기록 폴더의 `installed-files-check.json`에서 웹 726개 파일·내장 서버/CLI의 SHA-256이 manifest와 일치함을 확인했다. 설치된 sourcemap의 `ImageCropEditor.tsx`, `CanvasView.tsx`, `SelectionToolbar.tsx`, `ImageReviewPanel.tsx`, `imageCrop.ts` 원문이 현재 소스와 같은지도 확인했다. 실제 앱의 실행 상태는 읽기 전용으로 확인했고, 사용자 문서는 검증 대상으로 편집하지 않았다. 이미지 조작의 실행 근거는 위 Chromium 두 경로다.

드래그 시작 지점이 속성 패널에 가려졌던 초기 테스트는 명시적인 ‘모두 보기’로 이미지를 화면에 배치한 뒤 재검증했다. 제품은 자르기를 시작할 때 문서 위치나 카메라를 자동 변경하지 않는다. 실패 trace와 이전 [별도 창 방식](../image-crop-drag-2026-11-15/README.md)의 증거는 보존했다. 테스트 서버와 Vite 개발 서버는 검사 후 종료했다.

복사한 PNG의 SHA-256:

```text
desktop.png 0bdb6b2f737e1a6841596ee78ba3eea345e705df2827ace0c347dbc90a8a4b02
touch.png af1496445b6b82d9d8c232c942250a7482dead44caa8abaa2e977c76b86271f2
```
