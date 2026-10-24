# Rust 클라이언트의 실제 입력·화면 지연

[새 release 4조건 요약](evidence/2026-10-22-rust-native-performance.json), [96개 원시 표본](evidence/2026-10-22-rust-native-performance-raw.json), [소유 container 종료·입력 바이너리](evidence/2026-10-22-rust-native-performance-cleanup.json)를 함께 읽는다. 2026-10-22 실제 Linux egui 두 프로필에서 측정했으며 모든 입력·화면 지연 목표를 통과한 결과는 아니다.

| 문서 오브젝트 | 추가 편도 지연 | 입력→원격 글자 p50 | p95 | 픽셀 timeout | 재접속→글자 |
| --- | --- | --- | --- | --- | --- |
| 100 | 0ms | 695.5ms | 1,060.9ms | 0/24 | 169.2ms |
| 100 | 50ms | 1,074.9ms | 1,603.1ms | 0/24 | 502.6ms |
| 1,000 | 0ms | 2,135.3ms | 3,885.5ms | 0/24 | 909.7ms |
| 1,000 | 50ms | 2,405.9ms | **5초 이상** | **2/24** | 1,707.1ms |

p95 목표는 추가 지연 0ms에서 500ms 미만, 50ms에서 750ms 미만으로 정했고 네 조건 모두 미달했다. 재접속은 네 조건 모두 5초 미만이었다. 마지막 조건의 2개는 5초 안에 픽셀이 일치하지 않았으므로 우측 절단된 표본이다. 원시 run이 기록한 마지막 캡처 시각 4,989ms를 정확한 p95로 해석하지 않는다. 별도 요약은 해당 p95를 `null`, 하한을 5,000ms로 표시하며 원시 JSON을 바꾸지 않는다. 표본을 제외하거나 목표 미달을 통과로 바꾸지 않는다.

측정 시작은 실제 XTest Shift+M/I 키 이벤트를 X11에 넣기 직전이다. 끝은 다른 프로필의 egui 속성 편집기에 실제 글자가 표시돼 root-window ROI의 잉크 형태가 일치한 캡처 시각이다. M/I의 서로 다른 안정된 고대비 픽셀을 네 번씩 보정해 선택하며 커서·presence와 밝은 선택 배경만의 변화는 성공으로 세지 않는다. 각 픽셀 확인 뒤 authority 원문과 상대 편집기의 실제 값을 별도로 대조한다. API ACK·접근성 값 확인 시각을 화면 지연이라고 부르지 않는다. 캡처·poll 간격도 각 표본에 남겨 관측 오차를 숨기지 않는다.

각 조건은 새 자체 서버·두 일반 계정과 editor 역할·독립 프로필을 사용한다. 오브젝트 1개는 고정 본문 코드 카드이고 나머지는 고정 영어 문자열을 10회 반복한 포스트잇이다. 배경은 화면 밖에 배치하고 문서와 레이어 목록에는 유지한다. 전체 1,000개를 한 화면에 동시에 그리는 시험은 아니다. source 편집기의 전체 선택을 준비한 뒤 M/I 한 글자를 교체하는 24개 표본을 모두 기록한다. 상대 연결을 명시 차단한 동안 로컬 본문을 변경하고 연결을 재허용한 시각부터 실제 원격 글자 복구까지도 측정한다.

TCP proxy는 각 방향의 reader가 계속 수신하면서 `수신 시각+지연`을 유한 queue에 넣고 별도 writer가 순서대로 보낸다. chunk마다 읽기→대기→쓰기를 직렬 반복하는 대역폭 제한을 넣지 않는다. 실제 0/50ms echo RTT와 분할 512KiB 전송 보정을 원시 결과에 보관했다. traffic은 두 native 앱의 HTTP/WebSocket을 포함한 TCP stream payload이며 IP/TCP framing은 제외한다. 별도 관측 API의 직접 연결은 proxy byte 합에 넣지 않는다. 이전 웹 검증의 JSON payload byte 합과 같은 지표라고 일반화하지 않는다.

환경은 Linux arm64의 자체 Xvfb 2560×1440×24, 두 native 창 1200×1040, Mesa software renderer 설정이다. OS·CPU 수·load·Mesa 패키지·RSS/cgroup와 입력 바이너리 SHA는 원시 결과에 있다. 같은 Docker VM에 다른 기능 검증과 별도 외부 창 1시간 검증이 실행 중이었다. 물리 display 제출, WAN·손실망, 모든 OS/GPU의 수치로 확대하지 않는다. 이 release image는 `.analysis/task-runs/rust-desktop-linux-20261021T235841Z-8e003966fb/report.json`에 고정한 5개 Rust 바이너리이며 이후 `layers_panel.rs`의 검색 변경은 포함하지 않는다.

검증기는 새 도구(당시 `../../scripts/verify/rust_native_performance.py`, 2026-10-24 폐기 도구 제거)와 별도 pixel/proxy/runtime 파일을 사용한다. 기존 GUI fixture 파일을 수정하지 않고 읽기 전용으로 재사용한다. 공개 결과에는 bearer·비밀번호·기기 descriptor를 넣지 않고 개인 프로필·서버 데이터는 소유 tmpfs에서만 만든다. 소유 label·image ID가 일치한 container만 정리한다. 처음 준비 과정의 centered login·역할 단언·가상 스크롤 위치·선택 배경 RGB 실패는 `.analysis/task-runs/rust-native-performance-*`의 각각의 원본에 보존하며 실제 96개 입력 표본에 합산하지 않는다. 초기 전체 창 참고 스크린샷은 구형 helper의 Openbox geometry 때문에 상단 crop 제한이 있다. 실제 glyph ROI는 AT-SPI root 좌표와 XGetImage를 사용해 해당 offset을 적용하지 않았다.

```sh
task verify:rust-native-performance -- --runtime-report .analysis/task-runs/실제-release-실행/report.json
task verify:rust-native-performance -- status --run .analysis/task-runs/새-performance-실행
task verify:rust-native-performance -- collect --run .analysis/task-runs/새-performance-실행
task verify:rust-native-performance -- summarize --run .analysis/task-runs/새-performance-실행
```

`--samples 4 --counts 100 --delays 0 --diagnostic --tcp-nodelay 0`와 동일 조건의 `--tcp-nodelay 1`은 짧은 추가 진단이다. 로컬 글자·별도 authority broadcast 수신·opaque proxy chunk 시각을 분리한다. 이미 설치된 libsoup GI WebSocket을 관측기에 재사용하며 새 앱의 Node 서비스 의존성을 추가하지 않는다. 이 진단과 기본 24×4 행렬의 범위·소스를 구별한다.

[NODELAY off 실제 4표본](evidence/2026-10-22-rust-native-performance-nagle.json)의 로컬 글자는 818/730/2,194/1,109ms, 별도 authority broadcast 수신은 774/790/1,881/924ms, 원격 글자는 880/1,164/2,572/1,175ms였다. [NODELAY on 실제 4표본](evidence/2026-10-22-rust-native-performance-nodelay.json)은 각각 로컬 1,016/1,615/1,155/882ms, authority 842/1,439/1,086/774ms, 원격 1,060/2,246/1,346/980ms였다. 두 진단 모두 실제 글자·원문과 4개 authority update를 확인했다. authority 값은 이미 저장한 변경을 별도 WebSocket에서 관측한 상한이며 서버의 정확한 commit 시각이 아니다. 모든 시각은 같은 Linux monotonic clock을 사용한다.

이 표본에서는 로컬 글자와 클라이언트 송신 전의 지연이 이미 크고 NODELAY on도 문제를 해결하지 못했다. UI 경로가 병목일 가능성을 뒷받침하지만 특정 함수·누수·Nagle의 인과 효과를 확정하지 않는다. 4개씩의 독립 실행과 당시 CPU 경합이 있는 환경이므로 두 진단의 작은 차이를 성능 개선으로 집계하지 않는다. 같은 소프트웨어 renderer 환경에서 두 native 프로세스가 각각 약 한 코어를 사용한 관측도 함께 보존한다.

이후 visibility cache·검색/접근성 metadata·opt-in frame trace를 포함한 새 release `fe34e72311`에서도 [100개/0ms 실제 4표본](evidence/2026-10-22-rust-native-performance-delta-raw.json)을 실행했다. [요약](evidence/2026-10-22-rust-native-performance-delta.json)의 p50은 1,416.8ms, p95는 2,222.5ms이고 네 표본 모두 실제 글자·원문이 일치했다. 새 전체 24×4 행렬이나 성능 개선의 통과로 합산하지 않는다.

같은 실행의 [Alice phase trace](evidence/2026-10-22-rust-native-performance-delta-alice.jsonl)와 [Bob phase trace](evidence/2026-10-22-rust-native-performance-delta-bob.jsonl)는 본문·ID·credential 없이 counts와 시간만 기록한다. 문서 100개 상태의 update work p95는 각각 45.9/58.8ms, update 간격은 353.3/365.8ms, 이전 eframe CPU는 242.2/241.5ms였다. canvas plan/paint phase는 13.0/15.4ms였다. update 바깥 비용과 간격이 크다는 관측이며 실제 화면 제출 시각이나 특정 GPU/함수의 원인 확정은 아니다. 현재 software renderer와 당시 경합 환경을 유지해 해석한다.
