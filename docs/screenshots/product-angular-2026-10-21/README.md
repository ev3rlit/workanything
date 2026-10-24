# 기본 Angular·GPU 활성 캔버스의 정상 종료 검증

[실제 3회 실행과 원시 값](../../design/evidence/2026-10-21-desktop-gpu-quit.json), [원본 위치·SHA-256](manifest.json)을 함께 본다. macOS arm64의 고정 release 패키지 `9d316b88`에서 자체 서버·두 테스트 계정과 같은 개인 profile을 재사용했다. 원본을 수정하거나 덮어쓰지 않았다.

- [첫 실행의 GPU 캔버스](angular-gpu-round-1.png)
- [세 번째 실행의 GPU 캔버스](angular-gpu-round-3.png)

위쪽은 시간 Shader fill과 본문 효과, 가운데는 실제 Mesh와 기본 Angular, 아래는 명시적 0도·360도·−360도다. 0도 모델은 정수 중심·반경도 사용한다. 각 모델의 GPU PNG에서 두 지점 RGBA와 오류 0건을 별도로 확인했다. 텍스트의 일부는 떠 있는 도구 모음에 가려져 있으므로 이 캡처를 본문 배치 전체의 검증으로 사용하지 않는다.

캡처는 각 실행의 renderer CDP 연결을 해제하기 전 화면이다. 세 번째 화면의 메모 제목은 앞선 실행에서 다른 계정이 바꾼 값이다. 이번 실행에서 연결 해제 이후 새 revision이 반영됐다는 근거는 별도 WebSocket 참여자가 관측한 같은 native client의 `appliedRevision`이다. 그 뒤 정확한 앱 PID에 정상 AppKit 종료를 요청하고 exit0·자체 Rust 자식 종료·owner record 삭제를 세 번 확인했다. 다른 앱·사용자 profile·OS 권한을 바꾸지 않았다.

이는 이후 추가된 native host 통합 전체나 이전 SDK 종료 지연의 원인 해결을 증명하지 않는다. 기존 실패와 [기본 Angular의 실제 컴파일 오류 원본](../../design/evidence/2026-10-21-angular-glsl-red.json)을 함께 보존한다.
