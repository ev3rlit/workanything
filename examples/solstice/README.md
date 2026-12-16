# 천문항

[프로젝트 파일](Solstice.wa) · [43초 시연 영상](../../docs/screenshots/canvas-ade-2026-12-16/solstice.mp4) · [장면 구성과 조작법](../../docs/features/canvas-ade/solstice.md)

![같은 섬을 네 시점에서 실행한 WorkAnything 캔버스](../../docs/screenshots/canvas-ade-2026-12-16/solstice-four.png)

[데스크톱 개발 환경](../../docs/development/desktop-dev.md)이 준비된 Mac에서 저장소 루트로 이동해 실행한다.

```sh
task ade:solstice
```

- **천문항**을 열고 장면을 두 번 누른다. P로 비행하고 N으로 밤을 켠다. 다리를 걸어 보려면 2를 누르고 W로 전진한다.
- **황혼과 렌더링 지표**에서 슬라이더를 움직이면 하늘과 수면, 등불이 함께 바뀐다. 두 메트릭에서 Metal 시간과 초당 프레임 제출 수를 볼 수 있다.
- **네 시점**에서 원하는 장면을 두 번 누르고 드래그한다. R로 시작 구도에 돌아가고 Esc로 캔버스 조작을 재개한다.

처음 실행할 때 별도 개발 프로필에 작업용 파일을 만든다. 다음에 실행할 때는 그 파일을 다시 연다. 실시간 렌더링에는 천문항이 포함된 macOS 앱과 Metal이 필요하다. 브라우저에서는 각 시점의 정지 화면을 볼 수 있다.
