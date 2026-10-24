# Progressive UI 실제 Electron 최종 실행 화면

2026-10-24 macOS ARM64에서 현재 소스와 실제 Rust 개인 저장 owner를 실행한 최종 run12의 원본 PNG 사본이다. Vite는 별도 loopback 5192에서 watch/HMR을 끄고 제공했으며, Electron은 이 실행 전용의 새 프로필을 사용했다. [최종 결과](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/result.json)는 `passed: true`, `actualElectron: true`, 페이지 예외 0을 기록한다. [명령 출력](../../../.analysis/progressive-ui/electron-run-12-final.log)은 실제 Electron 시나리오 1개 통과를 기록한다.

| 원본 화면 | 관찰·검증 범위 |
| --- | --- |
| [고정 스트림 조립](progressive-ready.png) | 명시적 JSONL fixture 송신원의 종료 전 조립과 개인 초안 검토. 실제 모델 연결과 구분한다 |
| [실제 모델 조립](actual-model-ready.png) | 별도로 선택한 로컬 Qwen·llama 서버의 GBNF 구조 제약 SSE 결과. 일반 자유 형식 생성 성공을 뜻하지 않는다 |
| [화면 연결과 Play](prototype-play.png) | 목록·상세·완료·확인 모달의 실제 버튼·Tab/Enter·한글 입력·뒤로·초기화와 설계 원문 불변을 실행 assertion으로 확인했다 |
| [종료 후 재열기](reopened.png) | 같은 프로필로 Electron을 다시 실행해 5개 오브젝트와 시연 화면·내용을 복구했다 |
| [카탈로그 적용](catalog-migrated.png) | 실제 UI에서 이전 버전 입력→diff/미리보기→명시 적용, 개인 원문 백업·파일 저장·undo/redo를 확인했다 |

위 사본은 [최종 실행 원본 디렉터리](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/)의 같은 이름 PNG를 변환하지 않고 복사했다. 원본·프로필·JSON·실패 기록을 덮어쓰거나 삭제하지 않았다. 스크린샷만으로 입력·저장·복구를 판정하지 않고 아래 원자료와 함께 읽는다.

## 실제 수신과 종료 전 표시

실제 모델의 runId `35307d23-0804-4a79-8e82-21130c8aa64a`로 분리하면 수신 envelope 149개, 유효 패치 반영 5회이며 최종 초안은 `ready`다. [실제 청크](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/actual-model-chunks.json), [렌더 이벤트](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/actual-model-displays.json), [최종 초안](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/actual-model-draft.json)을 대응했다. 렌더 이벤트 파일에는 앞선 fixture 이벤트도 들어 있으므로 같은 runId만 비교한다.

| 유효 요소 수 | 실제 DOM 표시 시각, epoch ms | 종료 수신보다 앞선 시간 |
| --- | --- | --- |
| 1 | 1792838632730 | 990ms |
| 2 | 1792838633049 | 671ms |
| 3 | 1792838633342 | 378ms |
| 4 | 1792838633718 | 2ms |

종료 envelope의 수신 시각은 1792838633720ms다. 완성된 JSON을 받은 뒤 표시 간격을 만든 것이 아니라 실제 수신 패치에 따라 종료 전에 별도 DOM 렌더가 일어났음을 확인한 기록이다. 이 수치는 생성 대기나 생산 웹의 입력→원격 표시 성능 보장이 아니다. 문법 제약의 고정 구조 안에서 문구를 생성한 모델 결과이며 자유 생성 품질과 일반 모델 호환은 별도다.

## 입력·저장 근거와 진단 경계

실제 Electron에서 미선택 본문 선택, 배치/편집/연결 모드, Space pan, Play의 Tab/Enter/Escape·입력·이동·모달을 검사했다. 초안 숨기기/재열기·적용·undo/redo·중단 후 수동 인수도 포함한다. [고정 fixture 렌더 이벤트](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/fixture-display-events.json)와 실제 모델 이벤트는 별도 근거다.

45% 축소 iframe에서 Playwright 내부 요소 `.click()`은 내부 DOM 좌표를 축소하지 않아 빈 캔버스를 눌렀다. [최종 물리 좌표 기록](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/scaled-iframe-coordinates.json)과 [진단 원문](../../../.analysis/progressive-ui/transport/electron-final-findings.md)은 내부 DOMRect·실제 frame 크기로 계산한 물리 좌표 입력에서 올바른 요소 이벤트와 선택 유지가 확인됐음을 구분한다. 앱의 Canvas 선택·권한 동작을 바꾸거나 우회한 결과가 아니다.

파일 저장은 실제 Electron native DownloadItem의 `will-download → setSavePath → done=completed`로 확인했다. persistent partition에서 Playwright `download.saveAs` 관찰이 되지 않은 경로까지 통과했다고 표시하지 않는다. [독립 재생 HTML](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/prototype.html), [적용 전 카탈로그 원문](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/catalog-before.json), [개인 저장 원문 사본](../../../.analysis/product-tests/runs/2026-10-24T10-43-42-527Z-31578-ce2e6df6/electron/catalog-preserved-original.json)을 보존했다.

이 결과는 [PUI/V 판정](../../features/progressive-ui/implementation.md)의 실제 Electron 범위다. 별도 자체 설치 전체·다인 협업 전체·다른 OS·실제 대상 사용자 V14 평가는 각각의 근거가 필요하다. 사용자 평가 참여 의사는 평가 수행·통과와 구분하며 V14를 완료로 표시하지 않는다.
