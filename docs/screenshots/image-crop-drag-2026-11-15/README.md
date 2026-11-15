# 이미지 직접 드래그 자르기

2026-11-15 macOS·격리 Chromium에서 [이미지 직접 조작](../../features/image-sizing.md)을 확인했다. 실제 설치된 `/Applications/WorkAnything.app/Contents/Resources/web`와 내장 `bin/wa-server`를 새 데이터 폴더에 연결해 테스트했다. 사용자 문서는 테스트에 사용하지 않았다.

| 화면 | 확인한 상태 |
| --- | --- |
| [데스크톱](desktop.png) | 원본 이미지 위의 영역·3등분 격자·8개 핸들, 숫자 입력 없이 오른쪽 변 드래그 |
| [터치](touch.png) | 열린 편집기를 390×844로 바꾼 뒤 Chromium 터치 입력으로 만든 영역. 도킹 DOM 이동과 분리되어 편집기 유지 |

최종 실행은 `.analysis/product-tests/runs/2026-11-15T13-23-21-920Z-73093-150014a7/`, 두 테스트 모두 통과했다.

- `image-ratio.e2e.ts`: 원본 비율·실제 모서리 리사이즈·자르기 변/모서리 조절·양방향 새 영역·영역 이동·방향키·경계 제한·취소·적용·undo/redo·원본 URL 보존·원본 교체·모바일 크기 변경·CDP 터치 드래그·기기 저장/재열기.
- `image-crop-conflict.e2e.ts`: 격리 서버의 두 계정이 공통 명령으로 자르기·잠금을 변경하고, 열린 초안의 적용이 막히는 것을 확인. 두 브라우저 동시 편집·오프라인/재접속·전체 권한 인수는 실행하지 않았다.

단위 테스트 69개 파일·501개와 TypeScript 검사가 통과했다. 초기 모바일 검사에서 도킹 DOM 재배치가 열린 dialog를 top layer에서 빼는 현상을 발견해 편집기를 body portal로 분리하고 재검증했다. 실패 trace는 원래 실행 폴더에 남겼다.

`task desktop:install`이 코드 서명 검사 후 실제 앱을 교체했다. 이번 정확한 manifest는 `.analysis/desktop-install/1794748864583-fb54fb79/desktop-build.json`이며 같은 폴더의 `installed-files-check.json`에 설치 웹 726개 파일·내장 서버/CLI의 SHA-256 일치를 기록했다. 설치 후 실제 Electron의 프로젝트 목록 화면 기동을 확인했다. 이미지 조작은 위 Chromium 범위이며 실제 Electron에서 사용자 이미지를 편집한 인수로 표현하지 않는다.

설치 로그: `.analysis/image-crop-drag-install-20261115.log`. 격리 서버는 검사 후 종료했다. 이전 원본 비율 화면은 [기존 기록](../image-sizing-2026-11-15/README.md)에 보존한다.

복사한 PNG의 SHA-256:

```text
desktop.png 758ccf19af4bd06e783074b2c326a795f7621b6c5faea2b40123349180d9d5ba
touch.png aee6417049b144ac607663602f6a2574dfc42cb4cb987eea5b7dbe3234c41304
```
