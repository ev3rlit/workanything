# 격리 Linux native 능력 시험 화면

[실행 결과](../../design/evidence/2026-10-21-linux-native.json)와 [범위](../../design/linux-input-verification.md)에 연결된 자체 Electron 창 시험이다. **WorkAnything 제품에 외부 OS 창 기능을 통합한 화면이 아니다.** 네트워크 없는 X11/Xvfb 컨테이너 안의 자신이 만든 창만 사용했고 다른 사용자 창·호스트 권한·입력 소스는 접근하지 않았다.

- [실제 OS decoded frame](own-os-window.png): exact own native ID로 선택한 720×480 desktop stream의 첫 decoded frame. 입력칸의 `linux-os-input`은 실제 XTest 키로 입력됐다.
- [native 합성 snapshot](native-composite.png): 위 캡처를 별도 native renderer에서 125% 확대·clip·가림 레이어로 합성한 PNG. 이 snapshot만을 OS capture 근거로 삼지 않고 선행 decoded frame 결과와 구분한다.

원본 파일을 수정하지 않고 복사했다. [manifest](manifest.json)에 원본 경로·byte·SHA-256을 기록했다. 장시간 스트리밍·Wayland/PipeWire·Windows/macOS·임의 외부 앱 제어의 검증은 아니다.
