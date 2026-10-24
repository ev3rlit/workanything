# Rust HTML·Figma 가져오기

기준일: 2026-10-22. 기존 React `importSources.ts`·`importBackgrounds.ts`·`importExport.ts`를 보존하고, 새 앱의 입력·미리보기·변환·게시를 Rust로 구현했다. HTML을 기존 앱에서 여는 방식이 아니다. API 통합 검증과 실제 egui 조작 검증은 구분한다.

## 앱에서 사용

로그인 후 **내 기기 연결 → 브라우저·외부 창·HTTP → 가져오기**에서 원본 종류를 고른다. HTML 원문, URL/localhost, 연결한 작업 공간 안의 로컬 HTML, 소유한 열린 브라우저와 CSS 선택 범위, Figma REST/선택 레이어 JSON을 받는다. 로컬 파일은 먼저 같은 기기 패널에서 폴더 범위를 연결하고 작업 공간 ID와 상대 파일명을 지정한다.

URL 원문은 기기에서 GET한 뒤 정적 HTML로 측정한다. JavaScript로 생성된 화면·로그인·선택 요소는 **브라우저** 탭에서 사용자가 명시적으로 URL을 열고 입력한 다음, 가져오기의 **열린 브라우저**에서 현재 개인 세션을 선택한다. 페이지 JavaScript는 별도 Chromium 안에서만 실행한다. 가져오기를 위해 앱 UI나 Rust 권한을 JavaScript에 넘기지 않는다.

원본·선택 범위·기기 실행을 승인하고 **개인 미리보기 변환**을 누른다. 레이어 위치·본문·첨부 크기·변환 경고를 검토하고 **검토한 레이어·자산을 캔버스에 게시**한다. 게시 시 편집 권한을 다시 검사하고 이미지·폰트를 공유 자산 API로 올린 뒤, UI가 공통 `Operation::Create` 묶음을 적용한다. 미리보기·업로드 API 자체는 문서를 수정하지 않는다. viewer는 개인 변환을 할 수 있지만 공유 게시는 할 수 없다.

원본 HTML/JSON은 기본적으로 기기에만 남는다. **기기에 보존한 원본 보기**로 누락·고급 기능의 원문을 확인한다. 원본에 비밀이 없는지 검토한 뒤에만 별도 체크로 원문 첨부 게시를 선택한다. 취소·문서/기기 변경·로그아웃·프로젝트 회수·앱 종료가 원본·개인 자산과 작업을 정리한다. 서버 재접속이나 문서 수신으로 가져오기를 다시 실행하지 않는다.

## 변환과 책임

`wa-import`는 경로·토큰·네트워크 없이 HTML5/CSS 정제와 측정된 데이터·Figma JSON을 일반 편집 오브젝트로 바꾼다. `wa-server/src/imports.rs`는 기기 전용 작업·경로 범위·요청·비밀 수명·명시 업로드를 담당한다. `content_host.rs`의 격리 Chromium이 CDP `DOM.querySelector`·`DOMSnapshot.captureSnapshot`으로 실제 computed style과 DOM bounds를 측정한다. SVG geometry는 screen CTM을 보존한 정적 SVG로 정규화하고 기존 `wa-canvas::import_svg`의 편집 가능한 path로 변환한다.

현재 공통 모델은 자식도 절대좌표를 저장한다. `compute_layout`의 `parent + child - original_parent` 계약에 맞춰 HTML과 Figma bounds, SVG의 root/path 위치를 절대좌표로 유지한다. 중첩 텍스트와 SVG를 측정 위치와 대조하는 회귀 검사가 이를 고정한다. CSS layout/transform은 측정된 위치로 고정하며 원래 반응형 규칙·이벤트를 재현하지 않는다.

이미지·배경 이미지·상대 CSS와 재귀 `@import`·`@font-face`를 파싱하고 개인 data URI로 묶어 측정한다. 이미지 alt·폰트 family·computed style·원문과 누락 경고를 보존한다. 게시 직전까지 자산은 `wa-import://asset/…` 참조이며, 업로드 응답의 `/api/assets/…`로 치환한다. 소유 브라우저에 이미 로드된 자산은 CDP로 읽고, 추가 네트워크 요청은 별도 허용을 요구한다. 첫 URL 요청의 개인 헤더는 다른 origin 자산에 전달하지 않는다. 실패한 세션 이미지·배경 URL은 다른 참여자가 개인 주소를 요청하지 않도록 비운다.

Figma는 기존 범위인 REST `document`·`nodes`·선택 레이어 JSON의 bounds·계층·본문·첫 solid fill·폰트 이름을 일반 오브젝트로 바꾼다. 고급 effects/gradient/rotation/auto-layout/component 정보는 원문과 경고로 보존한다. `.fig` 바이너리와 원본 컴포넌트 실행은 지원하지 않으며 새 지원으로 표시하지 않는다.

HTML 5MiB, Figma JSON 16MiB, 편집 노드 1000개, 자산 각각 16MiB/전체 64MiB, CSS 재귀 8단계, 개인 작업 최대 16개/10분 수명을 적용한다. URL 요청은 인증정보 없는 HTTP(S)만 허용하고 리다이렉트를 자동 추적하지 않는다. 로컬 원문·자산은 승인한 canonical 작업 폴더 밖이나 symlink 우회로 읽지 않는다. Chromium은 OS sandbox를 유지하며 원문 script/iframe/이벤트/password 요소를 정적 측정에서 제외한다. 원본 파일은 수정하지 않는다.

## 라이브러리와 검증

문법 파서를 직접 만들지 않고 `scraper 0.24.0`(ISC, html5ever 0.35/Servo), `cssparser 0.35.0`(MPL-2.0, MSRV 1.63), `data-url 0.3.2`(MIT/Apache-2.0, MSRV 1.51)를 사용한다. parser upstream 파일을 수정하거나 제품 코드로 복사하지 않는다. Rust 1.88 workspace의 실제 macOS 컴파일·clippy와 Linux 소스 빌드로 호환성을 확인한다. Chromium CDP는 기존 고정 tungstenite를 사용한다. 설치된 Chromium 엔진은 별도 배포 조건이며 이 패키지는 엔진을 번들하지 않는다.

공식 계약: [scraper](https://docs.rs/scraper/0.24.0/scraper/), [cssparser](https://docs.rs/cssparser/0.35.0/cssparser/), [data-url](https://docs.rs/data-url/0.3.2/data_url/), [CDP DOMSnapshot](https://chromedevtools.github.io/devtools-protocol/tot/DOMSnapshot/), [CDP DOM](https://chromedevtools.github.io/devtools-protocol/tot/DOM/). 기존 프로젝트 비교는 [Rust 전환 기록](rust-transition.md)의 공통 명령·호스트 분리를 따른다. 외부 checkout 코드는 복사하지 않았다.

`task test:rust -- -p wa-import`의 4개 검사는 중첩 HTML/SVG의 공통 layout 결과, HTML5/CSS 정제·자산 수집, Figma 원문/좌표, 폰트 URL 보존을 확인한다. `task verify:rust-device`의 새 가져오기 검사는 실제 격리 Chromium에서 중첩 텍스트 `(115,135)`와 SVG `(130,200)`의 CDP bounds와 공통 렌더 계산을 대조하고, 상대 CSS·실제 TTF·이미지 alt·portable 첨부, viewer 게시 거부, 타인 작업 격리, 개인 원본 폐기, 명시 업로드 뒤 문서 미변경, 열린 개인 브라우저 DOM과 Figma JSON을 확인한다. 원시 결과는 `.analysis/task-runs/rust-device-20261021T193140Z.json`의 새 5개 case이며 두 물리 기기나 egui 조작 검증을 뜻하지 않는다. 최신 소스·Linux 재검증은 각 실행 보고서와 함께 판단한다.

최신 macOS 30경로는 [새 원시 결과](evidence/2026-10-22-rust-device-macos.json), Linux X11 31경로는 [고정 소스 보고서](evidence/2026-10-22-rust-device-linux.json)와 [실행 결과](evidence/2026-10-22-rust-device-linux-device.json)에 보존했다. Linux 원본·로그·리소스 기록은 `.analysis/task-runs/rust-device-linux-20261021T194446Z-bf4c34c6/`에 있으며 소스 tar.gz와 해시를 포함한다. 실행 중 다른 작업자가 추가한 identity 테스트·폰트 codec/variable resolver와 Cargo.lock 차이는 `changedSources`로 명시한다. 고정한 소스의 통과를 그 뒤 변경에 자동 적용하지 않는다.

첫 Linux 실패 세 번은 두 개인 Chromium과 X11 fixture를 유지한 채 세 번째 엔진을 시작하면서 PID 512 한도에 도달한 결과였다. 진단 실행의 `resources.json`은 peakPids512, pids.events max10, 약 881MiB를 기록한다. 사용하지 않는 Bob 세션의 명시 종료 뒤 가져오기를 수행한 최종 실행은 같은 PID512·읽기 전용·network:none·seccomp·OS sandbox 조건에서 peakPids424/max0, 약 790MiB로 통과했다. 원래 실패 보고서는 덮어쓰지 않았다. 세 번째 동시 엔진을 같은 512 PID 예산에서 보장한 결과로 확대하지 않는다.
