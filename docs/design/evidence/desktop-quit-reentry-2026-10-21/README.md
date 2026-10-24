# 실제 데스크톱 종료 재진입 회귀 근거

같은 실제 main-process 콜백에서 `app.quit()`를 두 번 호출하고, 정확한 private 앱이 소유한 Rust 자식만 `SIGSTOP`으로 정지시켰다. 앱 정상 종료 시 그 저장 owner가 살아남지 않아야 한다는 순서를 검사한다. 실행 한계는 12초다.

| 기록 | 결과 | 앱 종료 | 앱 종료 시 Rust 자식 |
| --- | --- | --- | --- |
| baseline-diagnostic | 기대한 실패 | 673.474ms, code 0 | 정지 T·부모 PID 1 |
| baseline-product | 기대한 실패 | 279.328ms, code 0 | 정지 T·부모 PID 1 |
| fixed-coalescing | 통과 | 6365.989ms, code 0 | 없음 |
| fixed-latest-policy | 통과 | 6294.220ms, code 0 | 없음 |

각 하위 폴더의 `report.json`·`native-output.log`는 완료된 원본의 정확한 사본이다. 원본이 자체 harness snapshot을 저장하지 않은 실행은 현재 harness의 SHA가 원본 report의 `sourceSha256`와 일치할 때만 그 바이트를 복사했다. `package-identity.json`과 `copy-provenance.json`은 이 대조 결과를 기록한 파생 메타데이터다. 실제 패키지 `app.asar`에서 읽은 main 소스와 manifest의 SHA도 대조했다.

첫 diagnostic 기록은 request 2개·stop 2개와 첫 stop이 기다리는 동안의 `quitReady`를 추적한다. 추적이 없는 이전 제품 패키지에서도 같은 고아 자식 실패가 재현됐다. baseline 뒤의 `SIGCONT`는 원본 실패를 관측한 후 그 테스트 자식을 정리한 조치이며 정상 종료 통과로 세지 않는다.

이 검증에는 Node inspector가 붙는다. 실제 native modal이나 미저장 문서의 사용자 조작을 수행하지 않았다. 대화상자 병합·취소·다음 요청 허용은 실제 main 모듈을 stub과 함께 실행한 VM 검사의 범위다. 단일 AppKit 종료 뒤의 C++ 대기 문제와 독립된 재진입 결함이며, 새 macOS DPO 정책의 효과는 별도 근거다.

[전체 해석과 한계](../2026-10-21-desktop-quit-reentry.json) · [복사 출처](copy-provenance.json) · [파일 해시](manifest.json) · [실제 main 변경](sources/reentry-only.patch) · [VM 및 정책 검사](validation/desktop-tests.log)
