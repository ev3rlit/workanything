# 개인 checkout의 실제 Electron 실행 근거

2026-10-25 KST, macOS ARM64, Electron 44.9.2/Chromium 152.0.7977.167, 새 전용 개인 프로필과 별도 임시 Git 저장소. 실제 데스크톱 승인/개인 저장 owner/native device API를 사용했다. 사용자 workspace·기존 Git 저장소·프로필은 수정하지 않았다.

- [Git diff 조회](checkout-conflict-receipts.png): 실제 UTF-8 BOM/CRLF·바이너리를 관리형 사본으로 가져온 뒤 source 수정·선택 PUT 성공과 외부 디스크 변경 거부를 수행했다. 촬영 시에는 Git diff 영역을 보고 있으며 아래 검토 원문/영수증은 패널 내부 스크롤로 읽는다. 파일 이름에 포함된 receipts만으로 영수증이 화면에 전부 보인다는 뜻은 아니다.
- [재시작·승인 해제 후 중지](checkout-reopen-paused.png): 이전 개인 검토를 복원했지만 폴더에 자동 접근하지 않으며, old source/연결의 반영 선택은 비활성이다. 실제 설정에서 실행 승인을 해제한 뒤 재연결 거부를 표시한다.
- [일반 브라우저 기기 연결 필요](browser-device-required.png): 새 일반 Chromium에는 개인 기기 bridge가 없어 runtime 네트워크 요청이나 파일 접근으로 우회하지 않았다.
- [결과·고정 원문·영수증 JSON](result.json): production marker, 복사해 고정한 Desktop/native binary SHA-256, 모듈별 source SHA, 실제 개인 owner에서 읽은 재시작 전후 source/disk snapshot과 `applied`/`refused` 영수증, Git HEAD·전후 dirty 상태, Electron 버전을 보존한다. 기기 key·절대 workspace 경로는 공유 문서에 넣지 않았고, 이 파일의 본문은 테스트 fixture다.

위 최초 실행: `.analysis/product-tests/runs/2026-10-24T15-46-32-143Z-81438-5035a15d/ide-checkout-electron/`, **production Electron 1개 통과 10.5초**. 일반 브라우저 실행: `.analysis/product-tests/runs/2026-10-24T15-43-16-652Z-75562-442afcaa/ide-checkout-browser/`, **1개 통과 3.4초**. UTC 이름의 2026-10-24 실행은 KST 2026-10-25다.

다중 보기의 private 기록 저장 guard를 추가한 뒤 production을 다시 빌드하고 같은 승인·읽기·SHA 저장/외부 충돌·재시작 영수증 흐름을 재검사했다. 최종 원본은 `.analysis/product-tests/runs/2026-10-24T15-53-41-556Z-87980-dd5a437c/ide-checkout-electron/`, **1개 통과 10.6초**다. [새 결과 JSON](result-review-guard.json), [최종 Git 조회](checkout-final-conflict.png), [최종 재열기](checkout-final-reopen.png)를 별도로 보존한다. marker `08da9f6b4262`, store `8806078ce208`, lazy chunk `d823aec5e543`이며 이전 사진/JSON을 교체하지 않았다. 이 통합 build에 들어간 다른 후속 도구의 인수는 각 기능의 실제 검사로 판단한다.

이 검사는 새 Linux 설치·Windows·OS IME·두 사용자 checkout UI·Git branch 생성/전환 검사가 아니다. [구현 범위와 제한](../../features/canvas-ide/git-checkout.md)을 함께 읽는다.
