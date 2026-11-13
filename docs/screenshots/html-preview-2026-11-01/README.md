# HTML 저장 프리뷰 실행 기록

2026-11-01. 정지한 HTML 오브젝트에서 게임·Three.js 화면을 알아볼 수 있도록 저장 이미지를 표시한다. 처음에는 카메라 버튼으로 HTML을 잠깐 실행해 프리뷰를 만들고, 실행 중에는 원하는 장면을 갱신한다. 저장 후 재열기는 실행 프레임 없이 이미지만 표시한다.

## 실제 화면

- [정적 WebGL](html-webgl-stopped-preview.png): 한 번만 렌더한 녹색 Canvas와 DOM 제목을 함께 저장했다. PNG의 실제 픽셀과 실행 중 붉은 장면 갱신을 검사했다.
- [Three.js 템플릿](html-threejs-stopped-preview.png): 보존한 단일 HTML 템플릿의 하늘·나무·지면·DOM HUD를 함께 캡처했다.
- [무로그인 개인 재열기](html-personal-reopened-preview.png): IndexedDB 개인 첨부로 저장하고 undo·redo 후 홈에서 문서를 다시 열었다. 팀 첨부 업로드는 0회다.
- [실제 Electron 재시작](html-electron-reopened-preview.png): 별도 개발 프로필의 실제 개인 owner에 Three.js 프리뷰를 저장하고 앱을 종료·재실행한 뒤 재열었다. 이미지 로드와 iframe 0개를 확인했다.

## 실행한 검사

| 명령 | 결과·범위 |
| --- | --- |
| `task lint:web` | TypeScript 검사 통과 |
| `task test:web` | 62파일·438개 단위 테스트 통과. 프리뷰 생성·종료·첨부 저장·소스/권한/실행 변경 시 늦은 결과 거부를 포함한다. |
| `task build:web` | TypeScript 및 production Vite 빌드 통과. 기존 크기·sourcemap·annotation 경고는 남는다. |
| `WA_UDS_PRODUCTION=1 WA_ELECTRON_E2E=1 task test:web:e2e -- ui-design-surface.e2e.ts --grep 'HTML 저장 프리뷰|기존 HTML 회귀'` | 5개 통과. production 웹의 기존 실행·입력·전체 화면·편집·중지, WebGL 저장/갱신/오류 보존, Three.js, 개인 undo/재열기, 실제 Electron owner 재시작을 검사했다. |

최종 실행 원본은 `.analysis/product-tests/runs/2026-11-01T06-14-19-648Z-13260-332dcff4`에 보존했다. [웹·서버 소스 근거](ui-design-source-evidence.json)에 실행 전후 해시·Git HEAD·브라우저·production 모드·격리 서버/데이터 경로를 기록했다. [데스크톱·빌드 식별](runtime-evidence.json)은 해당 실행 직후의 Electron 패키지 버전·소스 버전·파일 해시·격리 프로필을 기록한다. 기존 사용자 앱·프로필·문서는 수정하지 않았다. 소스 작업 트리를 사용했으며 패키징한 DMG 실행이나 새 커밋·게시 검증은 아니다.

초기 테스트에서는 Three.js의 임의 색 개수 기준(20개 초과)에 19개가 검출되어 실패했다. 실제 이미지에서 장면이 정상임을 확인하고 하늘·녹색 지면의 픽셀 의미 검사로 바꿨다. 개인 재열기 테스트도 reload 후 홈에서 문서를 선택하는 현재 동선을 반영했다. 초기 실패 원본은 앞선 run 디렉터리에 보존하며 이 최종 성공 기록으로 덮어쓰지 않는다.

## 판단 범위

- 프리뷰는 최초 생성 때 명시적으로 HTML을 실행한다. 500ms 대기는 애플리케이션 로딩 완료 보장이 아니므로 늦게 준비되는 장면은 직접 실행한 뒤 갱신한다.
- WebGL framebuffer 보존에 추가 GPU 메모리·성능 비용이 있다. 장면 PNG는 긴 변 최대 960px이며 인쇄용 원본 해상도를 보장하지 않는다.
- 저장 데이터는 기존 첨부·undo·이식 가능한 번들 경로를 사용한다. 이번에는 개인 undo/redo·개인/팀 재열기를 직접 검사했으며, 프리뷰 포함 번들 왕복·개인에서 팀으로 공유·실제 두 사용자 동시 편집·권한 회수·오프라인 복구·셀프호스팅 복구 전체를 실행하지 않았다.
