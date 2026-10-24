# WorkAnything AT-SPI 잠금 수정

`accesskit_atspi_common 0.14.2`의 crates.io 배포 소스다. 원본 commit은
`5801c4a49ff9b2c9ec3f77b3c31272d0da4c5cd3`이며 `upstream-lock.json`에
배포 archive·원본 파일·별도로 가져온 라이선스의 SHA256을 기록했다.
라이선스는 MIT 또는 Apache-2.0이다. 파일별 저작권 고지를 보존한다.

Linux 실제 egui 앱의 AT-SPI 상태 조회 중 UI writer와 접근성 reader가
교착했다. `PlatformNode::state`가 `resolve_with_context`에서 이미 보유한
tree read lock을 다시 획득하는 것이 원인이다. 대기 중인 writer가 있을 때
두 번째 reader가 writer 뒤에서 기다리므로 첫 read guard도 해제되지 않는다.

`state`에서 기존 `resolve`와 `node.tree_state`를 사용해 같은 guard의 focus를
읽도록 수정했다. API·역할·포커스 판정·접근성 활성화는 유지한다. 이 crate만
루트 `[patch.crates-io]`로 고정하며 전역 Cargo cache·외부 checkout은 수정하지 않는다.
현재 eframe 0.33.3의 AccessKit/consumer 계약을 유지하기 위해 큰 버전 전환을
동시에 수행하지 않았다. upstream의 최신 전체 조합 호환성을 주장하지 않는다.

추가 파일 `src/workanything_tests.rs`는 50,000회 상태 조회와 50,000회 tree
writer를 동시에 실행하고 두 경로가 제한 시간 안에 끝나는지 검사한다.
`task test:rust-accessibility`가 별도 사본과 제품 Cargo.lock으로 실행한다.
원본의 timeout 재현과 패치 후 결과는 별도 task-run에 보존한다. 이 테스트는
실제 Linux 두 창·스크린리더·장시간 동작 검증을 대신하지 않는다.

원본: [AccessKit](https://github.com/AccessKit/accesskit/tree/5801c4a49ff9b2c9ec3f77b3c31272d0da4c5cd3/platforms/atspi-common),
[MIT](https://github.com/AccessKit/accesskit/blob/5801c4a49ff9b2c9ec3f77b3c31272d0da4c5cd3/LICENSE-MIT),
[Apache-2.0](https://github.com/AccessKit/accesskit/blob/5801c4a49ff9b2c9ec3f77b3c31272d0da4c5cd3/LICENSE-APACHE).
