# Production 도킹·Three.js 자원 측정

측정일: 2026-10-24. **현재 production 웹의 실제 입력·정본·DOM·paint 기회와 실제 Three.js 실행을 관찰했다.** 이 결과는 단일 기기의 자동화 측정이며 DOCK-06의 전체 UX·OS IME·하드웨어 GPU 인수를 완료하지 않는다.

## 소스와 환경

- 명령: `WA_PERFORMANCE_E2E=1 WA_TASK_ARGS=apps/web/tests/canvas-ide-performance.e2e.ts task test:web:e2e`.
- [실행 코드](../../../apps/web/tests/canvas-ide-performance.e2e.ts). **2개 테스트 통과, 57.9초**. 측정 중 제품 코드를 변경하지 않았다.
- 원본: `.analysis/product-tests/runs/2026-10-24T14-07-18-271Z-38012-b00c9ccf/`. 두 하위 폴더 `canvas-ide-performance/`와 `canvas-ide-runtime-performance/`의 `result.json`, 도킹의 `samples.csv`, 실행의 상태별 `case-*.json`, 별도 물리 Chromium profile을 보존했다. 두 `page-errors.json`은 빈 배열이다.
- 생산 웹: Vite의 정적 production preview. `.workanything-build.json` SHA-256 **`5af5787ad999d0a6bec9dd09deeb1b4ffc8a655e6eab61c991c57c8d2cbee967`**. 두 테스트에서 시작/종료 marker의 바이트 동일성을 확인했다. 첫 결과에는 전체 build manifest와 측정 스크립트 SHA-256도 있다.
- Node **v22.16.0**, `darwin/arm64`, **HeadlessChrome/156.0.8078.4**, 1440×1000. 도킹 preview `http://127.0.0.1:52037`, 실행 preview `http://127.0.0.1:52055`, 별도 실제 snapshot host `http://localhost:52056`을 사용했다. 모두 해당 테스트가 소유한 프로세스/포트이며 종료 후 정리했다.
- 개인 저장은 각각 새 디스크 profile의 IndexedDB다. 협업 서버·다른 사용자·재접속 트래픽은 없다. 같은 기기 loopback이며 지연/대역폭 제한을 넣지 않았다. 테스트 브라우저를 격리했지만 OS의 모든 다른 프로세스까지 통제한 실험은 아니다.
- 실제 CDP 및 실행 canvas의 WebGL 정보는 **ANGLE / Vulkan SwiftShader / SwANGLE 5.0.0**이었다. 소프트웨어 렌더링이며 실제 하드웨어 GPU 이용률·VRAM·전력은 측정하지 못했다. 아래의 “GPU 프로세스 CPU”는 그 프로세스가 사용한 **CPU 시간**이다.

[실제 화면](../../screenshots/canvas-ide-performance-2026-10-24/README.md)을 함께 보존한다.

## 도킹 입력 측정 방법

같은 네 문서를 유지하고 각각 동일한 포스트잇 100개를 실제 제품의 JSON 가져오기 UI로 추가했다. 총 정본 오브젝트는 400개다. 네 문서를 모두 먼저 열고 각 100개를 렌더한 뒤 **1 → 2 → 4 → 4 → 2 → 1 영역** 순서로 측정했다. 보이는 각 캔버스에서 “모두 보기”를 실행하고 같은 A 문서의 같은 오브젝트를 선택했다. 숨긴 탭의 세션과 DOM 보존도 제품의 실제 정책을 그대로 사용했으며, 모든 블록에서 네 문서의 정본/렌더 루트 100개씩을 확인했다.

각 블록은 실제 키 입력 6개로 예열한 뒤 ArrowRight/ArrowLeft 40개를 번갈아 보냈다. 모드별 측정 입력은 **80개**다. 기본 1px 이동을 번갈아 적용하므로 블록 종료 때 대상의 정본 X 좌표가 시작과 같은지 검사했다. 같은 Yjs client ID가 유지되는 것도 원본에 기록했다.

측정 시각은 같은 renderer의 단조 시계다.

1. `inputAt`: 실제 `isTrusted=true` keydown의 `event.timeStamp`.
2. `documentAt`: 실행 중인 production CanvasView의 실제 `DocumentSession`을 읽기 전용으로 찾아, 해당 Y.Doc의 `beforeObserverCalls`에서 X 변경을 확인한 시각. 원본 transaction의 `workanything-ui` origin을 확인했다. 테스트용 사본 문서나 다른 writer를 사용하지 않았다. 세션 식별에는 해당 버전 React의 host fiber를 사용하므로 이 관찰 코드는 제품의 공개 API가 아니다.
3. `domAt`: 실제 대상 오브젝트의 `style.left` 변경을 MutationObserver가 받은 시각.
4. `paintOpportunityAt`: 정본과 DOM 변경 뒤 두 번째 requestAnimationFrame의 시각. 사이에 최소 한 번의 **paint 기회**를 둔 관찰값이며, 물리 디스플레이 표시·GPU 완료·저장 ACK나 원격 사용자 지연이 아니다.

관찰 코드의 비용은 모든 모드에 포함한다. 예열 뒤 측정 밖에서 full GC를 요청하고 CDP Performance와 브라우저 SystemInfo의 프로세스 CPU 누적값을 전후 수집했다. 정본 변경 시각은 디스크 저장 완료 시각과 구분한다.

| 영역 | 정본 적용 p50 / p95 | DOM 반영 p50 / p95 | paint 기회 p50 / p95 |
| --- | --- | --- | --- |
| 1 | 0.30 / 0.71ms | 3.30 / 4.20ms | 29.80 / 31.61ms |
| 2 | 0.30 / 1.00ms | 3.30 / 4.60ms | 29.95 / 32.31ms |
| 4 | 0.30 / 2.00ms | 3.10 / 5.00ms | 57.95 / 66.10ms |

이 환경에서는 정본 적용의 중앙값은 같았고, 4분할의 paint 기회까지 시간이 늘었다. 원인을 특정 하드웨어나 한 함수로 단정하지 않는다. 이 측정은 포스트잇의 위치 변경이며 긴 소스 편집·Mermaid·PDF·여러 복잡한 코드 실행까지 같은 결과라고 일반화하지 않는다.

| 영역 | full GC 뒤 시작 JS heap 범위 | 측정 종료 JS heap 범위 | 종료 DOM node 범위 |
| --- | --- | --- | --- |
| 1 | 15.67–17.55MiB | 24.11–29.25MiB | 14,318–14,361 |
| 2 | 16.64–17.35MiB | 18.58–24.15MiB | 14,430–14,431 |
| 4 | 16.94–17.17MiB | 32.04–33.91MiB | 14,539–14,550 |

종료 heap은 살아 있는 객체·미수거 할당·편집 이력이 포함된 시점값이다. peak·누수량이나 문서당 고정 메모리로 읽지 않는다. 순서를 뒤집어 한 번 더 측정했지만 JIT·이력·GC와 OS 변동을 완전히 제거하지 않았다.

| 영역 | 입력당 layout+style | 입력당 script | 입력당 renderer CPU | 입력당 GPU 프로세스 CPU |
| --- | --- | --- | --- | --- |
| 1 | 0.642ms | 3.40ms | 48.58ms | 18.87ms |
| 2 | 0.635ms | 3.32ms | 51.54ms | 18.86ms |
| 4 | 0.673ms | 4.25ms | 98.03ms | 31.20ms |

layout/style/script는 CDP Performance duration 차이, CPU는 해당 전용 브라우저 프로세스들의 누적 CPU 차이를 80개 입력으로 나눈 값이다. 다중 스레드/코어의 합이므로 입력 지연 또는 wall time과 더하거나 같은 값으로 해석하지 않는다. 프레임 대기·브라우저 저장·관찰 코드 등도 측정 구간에 포함된다.

## 실제 Three.js 한/두 실행과 화면 밖 정리

생산 빌드의 `ide-examples/index.json`에서 각 파일의 바이트 수·SHA-256을 대조하고, **동일한 실제 Three.js 예제 소스·CSV·CSS·자산·lock**을 제품의 관리형 프로젝트로 가져왔다. 같은 `main` entry를 참조하는 독립 런타임 보기 두 개를 실제 CanvasIdeRuntime과 Node snapshot host에서 실행했다. 게임을 별도의 측정용 화면으로 다시 구현하지 않았다. 두 canvas의 실제 내부 크기는 각각 **536×291**이었다.

Node host SHA-256은 **`5edc925066fd2b50524a94845ed5960e9bfd88aaa4086f842faed9879848c46d`**, 예제 manifest SHA-256은 **`f7bfcb735d99b6dd3fbf67ccd710db80a8237ec0b9894525f99aa887f93f278d`**다. host 소스와 생산 marker의 전후 동일성을 확인했다. 프로젝트의 외부 이동/네트워크 허용을 사용자가 명시적으로 선택하는 현행 정적 프로필을 사용했다. 이 측정이 네트워크 완전 격리의 근거는 아니다.

각 상태에서 실행 화면이 보인 뒤 약 4초의 누적 프로세스 CPU와 JS heap·DOM을 수집했다. 화면 밖 상태는 실제 Space+포인터의 카메라 이동으로 만들었다. 제품 정책에 따라 iframe이 제거되고 host run 수가 0이 된 뒤 측정했다. 복귀 후에는 필요한 외부 네트워크 허용을 다시 선택하고 새 실행을 시작했다. 두 시뮬레이션은 시작 시각과 플레이 상태를 동기화하지 않은 독립 실행이다.

| 관찰 상태 | iframe / host run | renderer CPU | GPU 프로세스 CPU | 종료 JS heap | 종료 DOM node |
| --- | --- | --- | --- | --- | --- |
| 중지 | 0 / 0 | 0.012초 | 0.006초 | 11.74MiB | 3,082 |
| 한 실행 표시 | 1 / 1 | 2.165초 | 5.097초 | 16.14MiB | 4,102 |
| 두 실행 표시 | 2 / 2 | 2.359초 | 7.770초 | 19.66MiB | 4,300 |
| 화면 밖·정책에 의해 중지 | 0 / 0 | 0.008초 | 0.006초 | 13.99MiB | 2,937 |
| 복귀·두 실행 재시작 | 2 / 2 | 2.385초 | 9.206초 | 19.97MiB | 4,348 |

관찰 구간의 실제 wall time은 4.006–4.017초였다. SwiftShader의 다중 스레드 CPU 합이 wall time보다 클 수 있다. 재시작한 두 실행의 GPU 프로세스 CPU가 앞선 두 실행보다 컸으므로, 이 단회·짧은 구간을 일정한 배율이나 안정 상태 성능 보장으로 쓰지 않는다. 초기 shader/JIT·시뮬레이션 진행과 GC 변동도 영향을 줄 수 있다.

한 실행에서 4초 동안 240개, 두 실행에서는 각각 236개, 재시작에서는 각각 240개의 추가 rAF callback을 관찰했다. 이는 약 59–60회의 초당 **프레임 기회**이며 Three.js `render()` 호출 수나 물리 화면의 FPS를 측정한 값은 아니다.

실행 iframe은 이 Chromium에서 부모와 같은 CDP session을 사용해 별도 session을 붙일 수 없었다. 그 사실을 원본 `frameResources`에 기록했다. heap·DOM은 부모 target의 합계로 제시하며 iframe별 heap을 추정하거나 중복 합산하지 않았다. GPU VRAM과 하드웨어 GPU 이용률, Node host 자체의 CPU/메모리와 준비/빌드 지연은 미측정이다.

## 남은 판단과 보존

4분할에서 늘어난 paint 기회 구간은 추가 프로파일링 대상이다. 운영 OS·실제 GPU·더 큰 소스/문서·실제 입력 과제와 장시간 실행에서 다시 확인해야 한다. 이번 성능 관찰만으로 실제 사용자 과제 평가인 DEMO-05나 도킹의 OS IME·Electron 전체 입력을 완료 처리하지 않는다.

첫 도킹 run은 숨긴 탭의 최초 렌더 상태가 달라 최종 비교 전에 네 문서를 모두 100개씩 렌더하도록 통제했다. 첫 Three.js 측정은 복귀 후 필요한 네트워크 허용 재선택을 테스트가 빠뜨려 timeout됐고 측정 절차를 교정했다. 제품 코드를 우회하거나 권한을 자동 승인하지 않았다. 해당 실패·초기 run은 원래 `.analysis` 디렉터리에 보존하며 이 문서의 최종 표는 위 14:07:18 UTC run만 사용한다.
