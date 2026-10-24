# NativeWindow 문서 삭제 수명 검증

[요약](../2026-10-21-native-window-scope.json)의 실제 원본과 소스 스냅샷이다. 최종 현재 제품 소스의 전용 Linux X11 시험은 9/9 통과했다. UI·키보드·macOS 종료·Windows·장시간 안정성 검증과 구분한다.

- `passed/`: 최종 실행 원본. 네 개 자기 창만 명시 등록하고 실제 Rust/CLI/NativeHost와 JPEG 캡처를 사용했다.
- `expectation-race/`: 7사례 통과 뒤 두 유효 취소 경로 중 NATIVE_SCOPE_GONE HTTP400이 먼저 도착하여404 기대와 달라 멈춘 첫 harness 원본.
- `immediate-assertion/`: 7사례 통과 뒤404를 받은 직후 receiver0을 즉시 단정해1을 관찰한 두 번째 harness 원본. 제품의 비동기 정리 완료를 관찰하기 전 종료했다.
- `build-cancelled/`: 삭제 hook 위치와 harness를 고치는 동안 명시 중단한 첫 빌드. 실제 앱은 실행되지 않았다.
- `sources/`: 최종 실행 sourceHashes와 일치하는 제품·검증 소스. Taskfile·운영 README는 공개 시점 스냅샷이며 이미지 sourceHashes에 포함되지 않는다.
- `validation/`: 전체 check와 문서 검사 기록.

최종8번은 proxy에서 유지보수 scope-inventory/scope-close만503으로 두고 create/delete를 통과시켰다. 늦게 도착한 create의404 응답 뒤에도503을 유지한 채 직접 인증된 host inventory가 비고 실제 receiver가0이 되는 것을 모두 확인한 다음 유지보수를 재개했다.7번은 실제 새 자기 receiver의 file navigation만 공개 Electron webRequest로 잠시 지연했으며, scope-close의 cancelledPending1 응답을 관찰한 후 해제했다. 미디어 API·제품 메서드는 대체하지 않았다.

공개 raw파일은 exactCopyOf와 byte/SHA256이 일치한다. 실패 harness는 해당 불변 Docker 이미지에서 실행 없이 docker create/cp로 추출하고 wrapper sourceHashes와 대조했다. 원본·실패 상태를 덮어쓰지 않았다. 운영자 토큰·계정 토큰·암호·실제 OS 식별자는 보고서에 포함하지 않았다.
