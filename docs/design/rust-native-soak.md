# Rust 실행 서비스의 Linux X11 장시간 검증

이 검증은 Rust `DeviceService`·authority·outbound relay를 통해 명시 등록한 정확한 외부 창의 JPEG를 두 번째 참여자가 수신하고 실제 XTest 입력을 전달하는 경로다. 외부 창은 검증기가 별도로 만든 격리 Electron 창일 뿐이며 WorkAnything의 실행 host는 Rust다. 새 egui 캔버스의 실제 그리기 성능과 물리적인 서로 다른 기기의 WAN 시험은 별도 범위다. 기존 JavaScript NativeHost의 장시간 통과 결과를 재사용하지 않는다.

`task verify:rust-device:linux`가 만든 고정 이미지·소스 archive·서버/CLI hash를 입력으로 사용한다. 이전 결과의 기능 통과를 복사하지 않고 새 실행에서 실제 3,600초를 측정한다. `job.json`에는 입력 보고서와 archive hash, 새 runner/fixture hash를 보관하며 `source/`에는 당시 검증 스크립트를 동결한다. 최종 통과에는 `native-soak.json`의 `fullHourPassed: true`와 container의 정상 종료·정리가 모두 필요하다. 짧은 스모크의 `passed`는 1시간 통과가 아니다.

```sh
task verify:rust-native-soak -- --runtime-report .analysis/task-runs/실제-Rust-device-실행/report.json --seconds 3600
task verify:rust-native-soak -- status --run .analysis/task-runs/새-Rust-native-soak-실행
task verify:rust-native-soak -- collect --run .analysis/task-runs/새-Rust-native-soak-실행
```

기본은 3,600초다. 도구 준비는 `--seconds 15`로 별도 실행할 수 있다. 취소는 같은 실행의 `stop --run PATH`로 한다. 검증기는 workspace의 실행 폴더, 고정 image ID와 소유 label이 모두 일치하는 container만 읽고 정리한다. 기존 앱·서버·다른 검증 container를 중지하지 않는다. 각 실행은 `network none`, 전용 Xvfb, 읽기 전용 image와 개인 tmpfs에서 동작한다.

측정 중 목표 2fps로 실제 JPEG를 수신하며 변경 hash와 간격·누적 bytes를 기록한다. 15초마다 JPEG를 독립적으로 디코딩해 크기와 입력 확인 픽셀을 검사한다. 매 분 실제 창 입력의 원문 일치를 확인한다. 개인 창/PID·기기 key·bearer는 문서에 넣지 않는다. RSS는 authority·두 CLI/실행 서비스·검증용 외부 창을 역할별로 기록하고 cgroup 메모리와 namespace의 loopback traffic을 함께 보관한다. RSS 합은 공유 페이지를 중복 계산할 수 있고 외부 창에 포함된 관측기의 비용도 포함한다. 수신 JPEG fps를 egui 화면 제출 fps라고 부르지 않는다.

측정이 끝나면 공유 회수 후 프레임·입력 거부, 명시 재승인, 단일 입력 담당자 전환, 세션 해제·재연결, 개인 PNG 캡처, CLI stdin EOF와 로그아웃 수명, 정지 상태의 백업·새 디렉터리 복원, 원문 복구를 확인한다. 연결 해제가 원래 외부 앱을 종료하지 않는지도 검사한다. 마지막에 검증기가 소유한 외부 창·프로세스와 임시 데이터만 정리한다.

2026-10-22의 15초 준비 시험은 `.analysis/task-runs/rust-native-soak-20261021T235311Z-d2311cdf`에 보존했다. 독립 JPEG 디코딩과 후처리까지 통과하고 정상 종료했다. 해당 결과는 1시간 완료 근거가 아니며, 장시간 실행의 수치와 최종 상태는 별도 결과로 기록한다.

[새 실제 1시간 결과](evidence/2026-10-22-rust-native-one-hour.json)는 3,600.001061초와 8개 경로를 통과했다. [종료·추가 관측·소스 비교](evidence/2026-10-22-rust-native-one-hour-cleanup.json)에서 exit0, OOM 없음, 소유 container 정리와 독립 디코더 240회·서로 다른 clock 픽셀 49개를 확인했다. [고정 입력](evidence/2026-10-22-rust-native-one-hour-inputs.json)의 이미지·소스·바이너리와 새 실행을 연결하며 이전 43경로 결과를 장시간 결과로 재사용하지 않는다.

| 항목 | 새 실제 관측 |
| --- | --- |
| 측정 시각 | 2026-10-21 23:55:35.250 UTC → 2026-10-22 00:55:35.290 UTC |
| 프레임 | 7,200 JPEG, 평균 1.999999fps, 최대 프레임 간격 3,652.1ms |
| JPEG payload | 144,219,370bytes, 평균 40,060.9bytes/s |
| namespace loopback | 측정 구간 RX/TX 각각 558,797,871bytes; HTTP/control/relay 포함 |
| 실제 입력 | 총 65회; 측정 직전 초기 1회·측정 구간 매분 59회·후처리 5회 |
| 메모리 | cgroup 최대 790,466,560bytes, 종료 표본 435,703,808bytes |
| 추적 PID RSS 합 | 최대 687,492KiB; 공유 페이지 중복 가능, 전체 cgroup 합과 다른 지표 |
| 후처리 | 공유 회수/재승인·단일 담당자·재연결·PNG·EOF/logout·정지 백업/복원·원문 보존 통과 |

60.95초와 종료 표본의 RSS는 authority 59,380→59,568KiB, owner CLI+실행 서비스 52,328→55,836KiB, peer CLI+실행 서비스 46,068→46,128KiB, 검증 외부 창과 그 자식 498,660→522,924KiB였다. 검증 창에는 디코딩·상태 관측 비용이 포함된다. cgroup은 별도 Node controller·Xvfb/IBus·페이지 캐시 등의 비용도 포함하므로 초기 최대치 감소나 역할별 증가를 제품 누수의 해결·원인 확정으로 해석하지 않는다. 1시간 초과·다중 스트림·egui canvas 제출 fps를 통과했다고 확대하지 않는다.

최종 수집 때 기기 라이브러리·CLI entry·device/relay/live-window/native-content-host/local-owner/main의 선택 파일 hash는 고정 실행 소스와 같았다. `runtime.rs`는 기기 범위 승인 안내 문구가 바뀌었고 `store.rs`에는 별도 review 초기화 변경이 있다. 이 비교는 전체 최신 workspace의 장시간 통과를 뜻하지 않는다. 새 현재 API는 [고정 macOS 42경로](evidence/2026-10-22-rust-device-frozen-macos.json)와 구분해 기록했다. 장시간 측정 후 남아 있던 검증기 admin deadline 타이머는 이후 runner에서 clear하도록 보강했으며, 1시간 당시 원본 스크립트는 실행 폴더의 `source/`에 보존했다.
