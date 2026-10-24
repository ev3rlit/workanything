# 독립 Progressive UI renderer 실행 근거

2026-10-24. 이 문서는 고정 renderer의 독립 Chromium 실행 결과다. 실제 Electron·실제 모델·서버 협업·별도 셀프호스팅 결과는 기능의 전체 실행 보고서와 구분한다. [의존성·고지와 격리](dependencies.md), [기획서 V01~V14](README.md)를 함께 본다.

## 실행한 검사

```sh
task lint:web
task test:web:e2e -- progressive-renderer.e2e.ts
task libraries:progressive:licenses
task docs:check
```

TypeScript 검사, 아래 3개 실제 브라우저 E2E, 고지 재생성, 문서 검사를 통과했다. [최신 E2E 결과](../../../.analysis/product-tests/runs/2026-10-24T07-50-39-449Z-20049-417ecd5d/results.json), [입력 화면](../../../.analysis/product-tests/runs/2026-10-24T07-50-39-449Z-20049-417ecd5d/portable-renderer-input.png)을 보존한다.

- HTTP/HTTPS를 차단한 독립 재생 HTML에서 버튼으로 목록→상세→확인 모달→완료, 뒤로 가기, 한글 입력 유지, Escape 모달 닫기, 처음으로 후 입력 초기화를 확인했다. 전체 Apache 고지 사본도 HTML 안에 있다.
- opaque sandbox iframe에서 props가 아직 없는 Input header를 Skeleton으로 표시하고 예외가 없음을 확인했다. 편집 모드의 버튼은 작성한 enabled 상태를 유지하며 Tab 대상이 아니다. 본문 클릭은 요소 선택을 보내고 press를 실행하지 않았다.
- 100/500 요소와 1/4/12 실제 iframe에서 각각 20회 메시지→DOM commit 뒤 다음 requestAnimationFrame 시점을 측정했다. 단순 Text/Stack 중심의 synthetic fixture다.

초기 실패도 삭제하지 않았다. native dialog 안의 Radix portal이 top layer 바깥으로 이동해 클릭이 막힌 [DOM·hit-test 원본](../../../.analysis/progressive-ui/renderer-modal-diagnostic.json), 입력값이 즉시 비었던 [상태 공급 로그](../../../.analysis/progressive-ui/renderer-input-debug-2.json), 실패 `renderer-replay-result-2~6.json`은 `.analysis/progressive-ui/`에 남아 있다. 공식 API 구현을 확인한 뒤, 신뢰한 renderer에서 `$bindState`를 생성해 resolve된 prop을 adapter로 넘기고 단일 store 경로에서 입력을 소유하도록 고쳤다.

## 제한된 renderer 성능 값

| 한 화면 요소 수 | iframe 수 | p50 | p95 |
| --- | --- | --- | --- |
| 100 | 1 | 17ms | 17ms |
| 100 | 4 | 16ms | 17ms |
| 100 | 12 | 16ms | 16ms |
| 500 | 1 | 16ms | 17ms |
| 500 | 4 | 16ms | 17ms |
| 500 | 12 | 16ms | 17ms |

[각 표본·환경 원본](../../../.analysis/product-tests/runs/2026-10-24T07-50-39-449Z-20049-417ecd5d/renderer-performance.json). macOS 26.2 ARM64, Node 22.16.0, Chromium 156.0.8078.4에서 실행했다. 케이스마다 새 브라우저 context를 만들고 IndexedDB·서버를 사용하지 않았다. production-mode esbuild IIFE와 Vite로 생성한 실제 CSS를 썼다. 측정은 검증된 synthetic 전체 Spec 메시지를 parent에서 보낸 `Date.now()`부터 renderer DOM commit 다음 rAF의 `Date.now()`까지다. 화면 수만큼 실제 iframe을 만들고 초기 표시가 모두 끝난 뒤 활성 화면 하나를 갱신했다.

이 값은 모델 대기·UTF-8/SpecStream 파싱·네트워크·권한 검사·서버 저장·캔버스 입력→원격 표시 시간을 포함하지 않는다. 서버/생산 웹 식별·저장 문서 수가 있는 제품 E2E 측정이 아니므로 V01의 패치 수신 p95 목표나 실시간 협업 성능 통과로 옮기지 않는다. 편도 지연 주입·재접속·대역폭/메모리/CPU 프로파일은 수행하지 않았다.

## 수신 파이프라인 후속 측정

`UiStreamRun.receiveBytes → 부분 Spec → 기존 ProgressiveFrame → opaque iframe DOM → onRendered`의 실제 코드 경로를 독립 JSONL 송신원으로 추가 측정했다. [원자료·환경·모든 ID 표본](../../../.analysis/progressive-ui/stream-pipeline-run-01/stream-pipeline-performance.json)을 보존한다. 완성된 UI를 타이머로 나눈 렌더 효과가 아니라 루트·그룹·노드 패치를 발행하고 실제 Uint8Array 청크를 수신한 시험이다.

| 요소 수 | resident 화면 수 | local p95 | 10ms 청크 간격 p95 |
| --- | --- | --- | --- |
| 100 | 1 / 4 / 12 | 26 / 29 / 28ms | 32 / 32 / 31ms |
| 500 | 1 / 4 / 12 | 35 / 34 / 33ms | 32 / 32 / 31ms |

각 조건은 새 브라우저 context에서 화면 하나만 스트리밍하고 나머지를 resident로 유지했다. 프레임 묶음으로 중간 렌더가 생략된 노드도 해당 ID가 최초 DOM에 나타난 시각과 대응해 모든 100/500개 노드를 표본에 포함했다. 지연 조건은 한글 UTF-8 중간 경계도 나눴다. 최종 Spec은 독립 예상값과 일치했고 ready로 끝났다. 취소 상태 전환은 0~1ms, 마지막 정상 DOM은 8~27ms에 관찰했고 늦은 패치를 거부했다.

이 측정은 source React host·production-mode iframe IIFE·실제 compiler와 renderer를 사용했으나 production 웹 dist 전체가 아니다. Rust/API·IndexedDB·DB·owner 저장·실제 모델/프로세스·네트워크를 만들지 않았다. 따라서 앞의 renderer-only 수치와도 구분하고 실제 모델 첫 출력/협업/전체 앱 지연으로 확대하지 않는다. 100요소·1활성 화면의 local fixture에 대한 초기 제안 목표 p95 100ms 이내는 이 제한된 파이프라인에서 충족했다. 저장·재접속·네트워크 지연의 제품 E2E 측정은 별도다.

## 시각·상태별 범위

[최종 화면 11장](../../screenshots/progressive-ui-renderer-2026-10-24/README.md)은 1440×900·1024×768·390×844 각각 CSS zoom 50/100/200%의 한글 긴 문구·입력·확인 모달 9장과 빈 초안·비호환 오류 2장이다. 외부 통신을 차단했다. 9개 조합의 document 가로 overflow가 없었고 모달 rect가 viewport 안에 있었다. 390×844·200%의 최종 모달은 x28/y89·폭334·높이665였다. 좁은 화면의 텍스트 줄바꿈과 버튼·모달 clipping은 캡처를 직접 확인했다.

CSS zoom과 WorkAnything 캔버스 zoom·운영체제 배율은 다르다. 독립 renderer 화면을 실제 Electron V07/V09 완료 증거로 재사용하지 않는다. 실제 대상 사용자의 사전 설명 없는 과제 수행·승인된 시각 기준에 대한 평가(V14), 스크린 리더·플랫폼별 고대비·Windows 실기는 수행하지 않았다.
