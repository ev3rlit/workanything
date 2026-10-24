# HTML 화면 오브젝트와 Three.js 템플릿

2026-10-25 사용자 결정: **기존 캔버스 IDE는 유지한다.** 별도로 HTML 실행 오브젝트를 추가하고 개인/팀 캔버스 템플릿에서 사용할 수 있게 한다. IDE 프로젝트나 다중 파일 실행을 HTML 오브젝트로 전환하지 않는다.

## 사용

문서함의 새로 만들기에서 **Three.js · 작은 블록 월드**를 선택한다. HTML 화면 하나를 배치하며, 이 명시적인 템플릿 생성 동작에서만 첫 실행을 요청한다. 호스트 주소·연결 키·패키지 설치는 필요 없다. 저장한 문서를 다시 열거나 다른 사용자가 공유 문서를 열면 자동 실행하지 않는다.

캔버스에는 실행 화면만 표시한다. 선택한 오브젝트의 인스펙터에서 실행·다시 실행·중지·입력 시작과 HTML 원문 편집을 한다. 화면 더블클릭으로 입력을 시작한 뒤 클릭하면 마우스로 둘러본다. WASD 이동·Space 점프·좌클릭 부수기·우클릭 놓기·1/2/3 재질 선택을 사용한다. Escape 첫 입력은 내부 콘텐츠에 전달하고, 다른 키/포인터/스크롤/IME 입력 없이 Escape를 다시 누르면 마우스 잠금 해제 요청과 함께 실제 편집 캔버스로 포커스를 돌린다. 길게 누른 키 반복은 두 번으로 세지 않는다. Chromium이 마우스 잠금을 풀면서 Escape DOM 이벤트를 소비하는 경우 잠금 해제를 첫 입력으로 계산한다. 브라우저의 기본 보안 동작에 따라 첫 Escape에서 이미 마우스 잠금이 풀릴 수 있으며, HTML 내부 입력 종료와 캔버스 복귀는 두 번째 입력이다. 일반 HTML 화면은 오브젝트 추가 메뉴에서도 만들 수 있다.

## 구현 범위

- `html`의 기존 공통 `Object.text`가 HTML 정본이다. 코드·스타일·자산은 HTML 안에 포함하며 소스는 기존 저장·공동 편집·undo·내보내기 경로를 사용한다. 실행 상태와 입력은 개인 메모리뿐이다.
- `srcdoc`·`sandbox="allow-scripts allow-pointer-lock"`의 독립 프레임이며 앱 React 트리의 eval·Node·preload를 제공하지 않는다. CSP는 inline JS/CSS와 data/blob 자산만 허용한다. 상대 파일·CDN·패키지 빌드는 지원하지 않으며, 해당 작업은 기존 IDE 경로를 사용한다. CSP를 OS 전체 네트워크 격리라고 주장하지 않는다.
- Electron은 기본 권한 거부를 유지한다. 기본 편집 프레임의 전용 IPC로 내부 입력 nonce를 등록하고, 포커스된 main 창의 직접 자식 `about:srcdoc`·같은 nonce의 frame name이 모두 일치할 때만 `pointerLock`을 허용한다. 입력 종료·창 숨김·탐색·닫기에서 등록을 해제한다. 카메라·마이크·클립보드 등 다른 권한은 허용하지 않는다. [Electron 공식 session 권한 문서](https://www.electronjs.org/docs/latest/api/session#sessetpermissionrequesthandlerhandler)의 request/check 양쪽 정책을 사용한다. main/preload 변경은 앱 전체 재시작이 필요하다.
- [작은 블록 게임 원문](../../apps/web/templates/minecraft.html)은 실제 Three.js `WebGLRenderer`·`PerspectiveCamera`·`Raycaster`·`BoxGeometry`를 사용한다. 블록 지형·나무·이동·중력·점프·충돌·배치/제거만 두며 게임 코어/프레임워크를 추가하지 않는다. Three.js 0.186.1 MIT 원본과 고지를 보존하며 예제의 게임 규칙은 템플릿에만 있다.
- `task templates:html:build`는 기존 Node/esbuild로 정적 HTML과 크기/SHA 공급 목록을 생성한다. HTML은 선택할 때만 읽고 정본에 보관하므로 큰 vendor를 앱의 초기 JavaScript에 넣지 않는다.

고정 vendor 재생성은 `WA_TEMPLATE_THREE_SOURCE`에 npm Three.js 0.186.1의 추출 폴더를 명시한다. 기존 IDE 조사에서 보존한 두 build 파일 SHA와 일치해야 하며 upstream script를 실행하지 않는다. 일반 템플릿 재생성은 저장한 vendor만 사용한다.

사용자 요청에 따라 이 변경 후 테스트·lint·종합 검증은 실행하지 않았다. 템플릿 자산 생성과 실행 인수 검증을 구분한다. 기존 IDE 검증 기록을 이 새 HTML 오브젝트의 완료 근거로 재사용하지 않는다.

## 2026-10-25 입력 오류 후속

이후 사용자가 직접 플레이 검사를 요청했다. [새 실제 Electron 플레이와 55개 단위 회귀](../screenshots/html-input-2026-10-25/README.md)에서 버전 혼합의 원인·main/preload 계약 확인·정상 재시작·이동/점프·좌우클릭 블록 편집·두 번 Escape 복귀를 구분해 기록했다. 위 최초 미실행 기록을 소급해 통과 처리하지 않는다. 개발 실행기는 desktop 소스를 함께 갱신하고 저장 확인을 강제로 우회하지 않는다.
