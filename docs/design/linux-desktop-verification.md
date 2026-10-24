# 실제 Linux WorkAnything BrowserPanel 검증

2026-10-21의 [7경로 결과](evidence/2026-10-21-linux-desktop.json)는 **실제 WorkAnything `apps/desktop/main.cjs`와 생산 웹**을 Linux Electron에서 실행한 제품 통합 시험이다. 이전 [자체 native 창 capability](evidence/2026-10-21-linux-native.json)와 구분한다. 독립 데모 페이지를 WorkAnything 셸처럼 만들어 시험하지 않았다. 제어 가능한 HTML fixture는 실제 BrowserHost가 여는 원격 프리뷰 대상이며, WorkAnything BrowserPanel은 실제 인증 Rust proxy에서 받은 이미지를 표시하고 입력 RPC를 보냈다.

현재 Rust 소스를 개인 context에 고정해 `deploy/Dockerfile`의 `rust` target으로 Linux release 서버·CLI를 새로 빌드했다. 최종 시험은 과거 CI selfhost 이미지의 바이너리를 사용하지 않는다. 현재 생산 웹의 완료 manifest와 수정하지 않은 desktop source, BrowserHost source, skills를 별도 검증 이미지에 복사했다. Electron은 그 실제 product directory를 실행하며 `main.cjs` hash가 고정 원본과 같은지 확인했다. 소스에서 실행한 앱이며 Linux installer·배포 서명·패키징까지 통과했다고 해석하지 않는다.

| 고정 artifact | 최종 실행 값 |
| --- | --- |
| production web | `a8805daed06c90f7f5a22c55199a6c1fe65d8cd3516256a71e8858cbc65c1034`, 2026-10-21 10:08:38.985 UTC |
| Linux Rust source fingerprint | `3c03ca330c931b723cf177bb50932ed9b38d1c18532211f919df0b0f9fc190fd` |
| Linux server | `1b4004d0a103b8e016b28a51ec6050c7f3f1728a081dce98bc6f6793b540c8ba` |
| bundled Linux CLI | `afc826892a9cb7ba540ce88184d196922fa25cf1a04ebd3f2a5f516e4a2b89fb` |
| Electron / Chromium | 44.9.2 / 152.0.7977.167, Linux arm64 |
| product image | `sha256:ccf5cce3ae99c768b45c5ccb8efa04ce0c463ab9bd34ad704283ba3eec7ca28a` |

실행 중 고정 대상 source 변경은 0개다. 전체 source·binary·image·web hash, 실제 실행 결과와 원본 JSON hash는 공개 결과에 기록했다. 이후 변경을 이 snapshot의 검증으로 확대하지 않는다.

## 실제 제품 경로

1. Linux Rust 서버와 bundled CLI가 같은 자체 계정·문서·BrowserHost capability를 사용한다. 운영자 opt-in과 RPC 인증을 확인한다.
2. 실제 WorkAnything main.cjs가 격리 profile의 정상 `remote` 모드로 같은 Linux 서버에 접속한다. 기본 local owner는 BrowserHost 설정을 전달하지 않으므로 원격 자체 서버 설정 경로를 사용했다. renderer의 Node bridge는 없고 sandbox·webSecurity를 유지한다.
3. BrowserPanel GUI로 개인 세션을 만들고 명시적으로 공유한다. 독립 계정의 두 번째 제품 웹 GUI가 **동일 session ID**와 같은 DOM 상태를 보며 관찰자 입력은 거부된다. 인증 없는 frame 요청은 401이다.
4. phone 390×844·프리뷰 150%와 native 앱 125%를 함께 적용한다. 실제 decoded image 크기, 인증 fetch의 blob 표시, body의 `overflow:hidden`, stage/image bounds 일치와 클릭 좌표 전달을 확인한다.
5. 실제 캔버스의 높은 z 객체를 위에 추가한다. hit test가 가림 객체를 선택하고 프리뷰 상태 증가가 차단되며, 삭제 후 같은 위치 입력이 다시 프리뷰에 도달한다.
6. 자신의 Electron native X11 ID와 content bounds·zoom으로 OS 좌표를 계산한다. OS move로 메뉴/클라이언트 좌표만 보정한 뒤 **XTest click → 제품이 자동으로 키보드 초점 유지 → XTest `linux-input`**을 실행한다. hidden textarea에 테스트 코드로 다시 focus하거나 locator 입력을 하지 않는다. 실제 pointer의 `trusted=true`, `defaultPrevented=true`, 대상 객체와 최종 CLI의 같은 세션 상태를 기록했다.
7. 실제 GUI의 **화면을 문서에 고정** 버튼이 PNG 390×844·10,491 bytes를 공유 문서/첨부에 저장한다. SHA-256은 `1f0617b170b4a00c95ecbc4279bec3ac97c22217c3f17a97fdb01fd51657c7d0`이다. 실제 Linux CLI frame/capture도 같은 세션을 읽고 개인 출력 파일은 0600이다. 세션과 BrowserHost를 종료한 뒤 두 제품 GUI가 저장된 PNG를 decode한다.

[원본 화면 7개](../screenshots/product-linux-desktop-2026-10-21/README.md)를 보관한다. live JPEG는 최대 2fps이므로 OS 입력 도중 캡처의 화면은 마지막 poll 상태일 수 있다. 최종 입력 문자열은 실제 provider title·CLI와 고정 PNG의 `linux-input`으로 별도 확인했다.

## 발견한 실패와 수정 전후

[네트워크 없는 원본 RED](evidence/2026-10-21-linux-desktop-red.json)는 실제 HTTP 프로젝트 조회·Linux CLI·서버가 정상인데 Electron의 `navigator.onLine=false` 때문에 DocumentSession이 localhost WebSocket을 시도하지 않던 실패다. 계정과 프로젝트 목록은 보이지만 문서 객체·역할은 동기화되지 않았다. 실제 WS 결과와 기존 유한 재접속이 판단하도록 선행 heuristic 차단을 제거했다. 최종 GREEN은 **같은 `network:none`에서 `onLine=false`인 채 실제 인증 sync와 문서 객체 표시가 성공**한 결과다. onLine 값을 덮어쓰거나 브라우저 보안을 해제하지 않았다.

[초점 원본 RED](evidence/2026-10-21-linux-desktop-focus-red.json)는 원인 분리를 위해 전용 internal bridge에서 실행한 중간 진단이다. 실제 제품의 프리뷰 pointer 후 초점이 숨은 키보드 대신 `편집 캔버스`로 이동했다. 이 RED의 pointer는 Playwright 경로이며 물리 OS 입력까지 통과한 것으로 표시하지 않는다. 원격 제어를 소유하는 유효 interact pointerdown에서 기본 focus 이동을 막고 기존 focus/capture/RPC를 유지하도록 수정했다. 최종 GREEN은 internal bridge로 우회한 결과가 아니라 위 network:none의 **실제 XTest OS 클릭·키** 결과다.

추가 실패 원본도 `.analysis/product-runs/`에 보존했다. 최초 실패의 오프라인 종료 확인 대화상자가 fixture 정리를 지연해, 검증 도구의 종료는 own app.exit와 3초 process kill로 제한했다. 또 진단용 `defaultPrevented`를 capture listener의 microtask에서 너무 일찍 읽던 도구 오류를 고쳐 native dispatch와 React handler가 끝난 뒤 동일 Event를 읽었다. 제품 동작을 대신하는 입력·초점 조작은 추가하지 않았다.

## macOS와 Linux 비교·지원 경계

| 선택한 Electron 이미지 합성 | 기존 실제 macOS 패키지 | 이번 실제 Linux 제품 |
| --- | --- | --- |
| 근거 | [browser-ui 8경로](evidence/2026-10-21-browser-ui.json) | [Linux 7경로](evidence/2026-10-21-linux-desktop.json) |
| native / 프리뷰 확대 | 125% / phone150% | 125% / phone150% |
| clip·가림·입력 복구 | 실제 패키지에서 통과 | 실제 main.cjs에서 통과 |
| stage/image bounds | 약814.368×567.936, 내부 일치 | 약814.368×567.120, 내부 일치 |
| 키보드 경계 | 기존 locator가 키보드를 focus한 경로 | 실제 OS 클릭 후 자동 focus·XTest 키 |
| snapshot | 실제 PNG와 HTML/PDF/ZIP | 실제 GUI PNG·Linux CLI·두 GUI decode·runtime 종료 후 표시 |

두 실행의 웹 snapshot·레이아웃 내용이 달라 전체 pixel byte 동일성을 주장하지 않는다. 이번 결과는 선택한 Electron 이미지 합성의 Linux 제품 통합을 검증한다. 도입하지 않은 native child WebView 후보를 추가 완료 조건으로 만들지 않는다.

Windows native 실행, Wayland/PipeWire, 모든 GPU·실장치·화면 배율·장시간 스트리밍·Linux installer는 미검증으로 남긴다. **이 BrowserPanel 시험은 임의 외부 OS 앱 창 캡처·스트리밍·다인 입력 제어 기능의 구현 증거가 아니다.** [macOS own-window blocked](evidence/2026-10-21-native-window.json)와 [Linux 자체 창 capability](evidence/2026-10-21-linux-native.json)의 원래 상태를 보존한다.

## 재현

`task verify:linux-desktop`는 완성 웹을 고정하고 현재 Linux Rust와 제품 검증 이미지를 빌드한 뒤 실행한다. 설치·라이선스·격리 규칙(당시 `../../deploy/verification-ime/README.md`, 2026-10-24 폐기 도구 제거)을 따른다. 기존 Node/Playwright·Electron 검증 runtime과 공식 Rust 1.88 builder, Cargo.lock/package-lock 및 표준 Node 도구를 재사용하며 제품 의존성을 추가하지 않았다.

최종 컨테이너는 비root·read-only·network:none·공개 포트0·cap-drop ALL·no-new-privileges·기존 seccomp를 유지한다. `--no-sandbox`, GPU 보호 해제, 호스트 화면 권한 변경은 하지 않았다. 프로세스·고유 fixture와 디스플레이를 정리했으며 기존 var/4780/Pen/reference는 사용하지 않았다. Docker build의 의존성 준비와 외부 연결 없는 실제 runtime 실행을 구분한다.

OS/client 좌표는 [Electron BrowserWindow의 공개 content bounds](https://www.electronjs.org/docs/latest/api/browser-window)와 실제 DOM pointer 좌표로 확인했다. 라이브러리 선언만으로 통과한 것이 아니라 위 실제 제품 흐름에서 확인했다.
