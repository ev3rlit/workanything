# HTML 자동 프리뷰 실행 기록

2026-11-01 후속 요청: 카메라 버튼을 누르지 않아도 HTML 오브젝트 생성·코드 수정 시 프리뷰를 자동 갱신한다. [이전 수동 생성 구현과 근거](../html-preview-2026-11-01/README.md)는 당시 기록으로 보존하며, 현재 정책과 구분한다.

## 현재 동작과 화면

코드 변경 후 700ms 동안 추가 변경이 없으면 별도의 opaque sandbox 프레임으로 최신 HTML을 렌더링하고 저장한 뒤 제거한다. 한 번에 하나씩 처리하며 실제 게임 플레이 프레임·입력 상태를 건드리지 않는다. 저장된 소스 해시가 현재 코드와 같으면 재열기 시 다시 실행하지 않는다. 자동 결과는 저장·동기화하되 사용자 undo 스택에는 추가하지 않는다.

- [CLI 최신 장면](html-auto-latest-preview.png): A로 실행한 게임을 유지하면서 B·C 연속 수정과 CLI D 변경을 자동으로 캡처했다. 실제 게임은 A의 동일 iframe token·카운터 1·입력 상태를 유지했다. PNG의 상단·하단 실제 픽셀은 모두 배경색 RGBA [170,51,204,255]다.
- [정적 WebGL](html-webgl-stopped-preview.png): 한 번만 렌더한 Canvas를 자동 생성하고 현재 장면 수동 갱신·자동 실패 시 기존 이미지 보존을 확인했다.
- [Three.js](html-threejs-stopped-preview.png): 실제 템플릿 장면과 DOM HUD를 자동으로 저장했다.
- [개인 재열기](html-personal-reopened-preview.png): 무로그인 생성·자동 저장·object undo/redo, 코드 B의 자동 저장 후 undo 1회로 원래 HTML 복귀·자동 재생성·홈에서 재열기를 검사했다. 팀 첨부 업로드는 0회다.
- [실제 Electron 재시작](html-electron-reopened-preview.png): 별도 프로필의 개인 owner에 Three.js 프리뷰가 자동 저장되고, 앱 종료·재시작 후 실행 프레임 없이 로드됐다.

최신 코드·CLI 갱신 후 저장한 프리뷰는 reload 전 DOM observer를 설치해 재열기 후 1600ms 동안 자동 프레임 생성 횟수 0을 확인했다. 단순히 마지막 시점의 iframe 개수만 검사한 결과가 아니다.

## 실행한 검사

| 명령 | 결과 |
| --- | --- |
| `task lint:web` | TypeScript 통과. 최종 production 빌드에서도 TypeScript를 다시 검사했다. |
| `task test:web` | 63파일·442개 통과. 직렬 큐·중복/실패 자동 반복 방지·취소 후 재시도·크기 제한·업로드 중 소스 변경 거부·derived 저장을 포함한다. |
| `task build:web` | 최종 소스의 production 빌드 통과. 기존 chunk 크기·sourcemap·annotation 경고는 남는다. |
| production E2E (아래 명령) | production 웹·실제 Electron 검사 6개 통과. |

```sh
WA_UDS_PRODUCTION=1 WA_ELECTRON_E2E=1 task test:web:e2e -- ui-design-surface.e2e.ts --grep 'HTML 자동 프리뷰|HTML 저장 프리뷰|기존 HTML 회귀'
```

실행 원본은 `.analysis/product-tests/runs/2026-11-01T06-33-12-406Z-27613-07bc6919`에 보존했다. [실행 전후 웹·서버 해시](ui-design-source-evidence.json)와 [데스크톱·production 빌드 식별](runtime-evidence.json)을 구분한다. 실제 Electron은 현재 소스와 별도 개발 프로필로 실행했으며 사용 중인 앱·프로필·문서를 수정하거나 종료하지 않았다. 새 커밋·DMG 설치·릴리즈 게시 검증은 아니다.

## 화면 정확도 수정

시각 리뷰에서 body 배경색이 내용 높이에만 채워지고 viewport 하단이 흰색으로 남는 문제를 확인했다. html-to-image의 foreignObject 복제가 HTML 문서의 body 배경 전파를 재현하지 못해 생긴 차이다. html 루트에 배경이 없으면 body의 computed 배경색을 캡처 canvas의 바탕색으로 적용하고, 상단·하단 픽셀 검사를 추가했다. 수정 전 dev 이미지는 이전 run에 보존했다.

## 보고된 fallback 화면

[제공된 원본](reported-fallback.png)의 ‘이 형식의 보기를 사용할 수 없습니다’ 문구는 현재 `content.tsx`의 마지막 generic fallback이다. 현재 소스는 정확한 `kind === "html"`을 그 앞에서 HtmlSurface로 분기한다. 최종 production 검사에서는 같은 html 오브젝트가 프리뷰로 렌더되고 fallback이 0개임을 확인했다. 제공 화면을 현재 소스로 재현하지 못했으므로 구버전 실행 bundle 또는 실제 kind 문자열 차이를 원인으로 단정하지 않는다. 기존 사용자 앱을 재시작해 확인한 결과가 아니다.

## 범위와 한계

- 현재 최신 코드의 프리뷰가 없으면 생성·수정·재열기 때 임시 HTML을 실행한다. 500ms 캡처 대기는 앱의 로딩 완료 보장이 아니므로 늦게 준비되는 장면은 수동 갱신한다.
- 자동 렌더는 비활성·보기 전용·권한 회수·창 숨김·제거 시 취소하며 이런 취소는 재활성 때 재시도할 수 있다. 실제 실패는 같은 세션의 같은 소스로 자동 반복하지 않는다. 취소/실패·권한·대기열 경계는 단위 검사와 소스 확인 범위이며 실제 다인 권한 회수 전체를 실행한 것은 아니다.
- 소스는 UTF-8 1,000,000바이트 이내, 자동 뷰포트는 긴 변 1600px·약 150만 CSS 픽셀, 결과 PNG는 긴 변 최대 960px이다. WebGL framebuffer 보존의 GPU 메모리 비용은 유지한다.
- 프리뷰 포함 portable 왕복·개인→팀 공유·실제 두 사용자 동시 편집·오프라인/서버 복구 전체는 이번 실행 범위에 포함하지 않았다.
