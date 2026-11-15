# Orca·Codex 모바일/원격 연결 구현 조사

2026-11-15 조사. 2026-11-16 모바일 커넥션 피처로 이동. [연결 기획](README.md) · [연결 TODO](TODO.md) · [모바일 앱](../mobile-app/README.md).

## 조사 범위와 원자료

공개 저장소의 기본 브랜치 tree를 조회한 뒤 아래 commit에 고정한 원문을 읽었다. GitHub 연결 도구 일부가 응답하지 않아 GitHub REST/raw 원본을 직접 읽는 경로를 병행했다. 외부 소스 설치·빌드·실행·페어링·보안 검증은 하지 않았고 코드를 제품에 복사하지 않았다.

| 대상 | 조사 commit | 확인 범위 |
| --- | --- | --- |
| stablyai/orca | `ee2009e27144d39c78bd22d0b1c78e5338977ee5` | 모바일 README, host store, pairing offer/URL, E2EE v2 계약/키 파생, relay phone 계약, 모바일 세션 snapshot 생성 |
| openai/codex | `ee344ca9458351a6ea102795fa73110ad3ede5dc` | remote control CLI, app-server transport의 mod/protocol/server API/WebSocket |

이 문서는 현재 배포 앱 전체의 내부 구조나 서비스 운영 상태를 보증하지 않는다. 소스에 있는 테스트는 읽기 근거 또는 후속 실행 후보이며 이번에 통과시킨 테스트가 아니다.

## 1. Orca: 모바일 companion + 호스트별 RPC/상태

### 앱과 연결

[mobile/README.md](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/mobile/README.md)는 React Native companion 앱을 설명한다. 개발 환경은 데스크톱/Electron의 모바일 WebSocket RPC 서버와 Expo Metro를 분리한다. Settings > Mobile의 QR로 페어링하고, 문서의 LAN 개발 예시는 포트 6768을 사용한다. 개발 예시를 운영 환경의 유일한 연결 방식으로 일반화하지 않는다.

[pairing.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/shared/remote-runtime/pairing/pairing.ts)의 `encodePairingOffer`는 검증된 offer를 base64url로 인코딩해 `orca://pair?code=…` 딥링크로 만든다. 역변환에서는 scheme/host와 크기를 검사한다.

[mobile-relay-pairing-offer.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/shared/remote-runtime/pairing/mobile-relay-pairing-offer.ts)의 v2 offer에는 endpoint·deviceToken·publicKeyB64와 선택 relay 정보가 있다. relay 정보는 director/cell 주소·host ID·assignment epoch·초대 토큰·만료를 담고, 초대 만료는 최대 약 10분과 시계 오차 범위로 검증한다. 코드 주석은 페어링 시 Curve25519 공개키를 고정한다고 설명한다. QR의 데이터는 단순 주소가 아니라 연결 자격 증명을 포함하므로 로그/스크린샷에 그대로 남겨서는 안 된다.

### 여러 머신

[host-store.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/mobile/src/host-catalog/host-store.ts)는 호스트 프로필 목록을 읽고 호스트별 토큰과 relay overlay를 결합한다. 호스트 메타데이터 저장과 device token 저장 모듈을 나누고, 변경을 직렬화하며 삭제된 호스트의 자격 증명 정리를 예약한다. `resolvePairingHostIdentity`는 공개키로 기존 호스트를 찾는다.

따라서 여러 머신 연결은 단일 서버 주소를 바꾸는 설정보다 넓다. 호스트별 정체성·자격 증명·라우팅을 관리하는 구조다. WorkAnything도 화면의 머신 이름과 실제 인증된 머신 ID를 분리할 필요가 있다.

### 직접 연결·릴레이·암호화 계약

[mobile-e2ee-v2-contract.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/shared/remote-runtime/e2ee/mobile-e2ee-v2-contract.ts)는 direct/relay 전송을 구분하고, mobile initiator와 desktop responder의 hello/ready에 공개키·nonce·capability·context를 넣는다. 응답 nonce와 context 일치, 키 길이 등을 검증한다.

[mobile-e2ee-v2-node-key-schedule.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/shared/remote-runtime/e2ee/node/mobile-e2ee-v2-node-key-schedule.ts)는 shared secret·두 nonce·transcript hash를 HKDF-SHA256에 넣어 방향별 키 두 개와 session ID를 파생한다. 이 정적 확인은 전체 암호 구현이나 배포 서비스의 E2EE 검증을 의미하지 않는다.

[mobile-relay-phone-protocol.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/shared/remote-runtime/relay/mobile-relay-phone-protocol.ts)는 invite와 resume 자격 증명을 구분하고 lease/만료·credential version·grace 상태를 표현한다. relay 이동 응답에는 cell URL과 assignment epoch가 있다. 네트워크 주소가 바뀌는 일과 호스트 정체성이 바뀌는 일을 구분하는 참고 사례다.

### 모바일에 무엇을 보여주는가

[mobile-session-snapshots.ts](https://github.com/stablyai/orca/blob/ee2009e27144d39c78bd22d0b1c78e5338977ee5/src/renderer/src/runtime/sync-runtime-graph/mobile-session-snapshots.ts)의 `buildMobileSessionTabSnapshots`는 worktree와 탭/그룹, 열린 파일, 에이전트 상태, 브라우저/터미널 정보를 모아 모바일용 session snapshot을 만든다. README는 terminal subscribe/read 재현 절차와 버전 호환 협상도 설명한다.

확인한 경로는 **호스트의 작업/세션 상태를 모바일에 전달하고 제어하는 구조**다. 이것을 모바일 자체 프로젝트 저장, 임의 SQLite 파일의 자동 복제, 오프라인 캔버스 공동 편집 구현으로 해석할 근거는 없다.

## 2. Codex: 공개 app-server 원격 제어 구현이 있다

사용자가 말한 원격 기능은 공개 코드에서 확인된다. [OpenAI 공식 Remote 설명](https://developers.openai.com/blog/mastering-codex-remote-for-engineering)은 모바일에서 연결한 호스트와 작업 공간을 선택하고 작업 시작·지시·승인·변경 검토를 수행하는 제품 흐름을 설명한다. 실제 실행은 연결한 컴퓨터에서 이뤄진다. 공식 제품 설명과 공개 저장소에 포함된 코드 범위는 구분한다.

### CLI와 호스트 등록

[remote_control_cmd.rs](https://github.com/openai/codex/blob/ee344ca9458351a6ea102795fa73110ad3ede5dc/codex-rs/cli/src/remote_control_cmd.rs)는 원격 제어용 app-server의 foreground/daemon 실행, 상태·중지와 페어링 출력 경로를 갖는다. 연결 중과 연결 완료를 구분하고, 페어링 결과에는 코드·environment ID·만료가 있다.

[remote_control/mod.rs](https://github.com/openai/codex/blob/ee344ca9458351a6ea102795fa73110ad3ede5dc/codex-rs/app-server-transport/src/transport/remote_control/mod.rs)는 활성화 상태, 관리 정책, 인증 변경, 등록 상태와 연결 수명을 관리한다. 원격 제어 활성화에 SQLite 상태 DB가 필요하며 관리 정책에 의해 금지될 수 있다.

[server_api.rs](https://github.com/openai/codex/blob/ee344ca9458351a6ea102795fa73110ad3ede5dc/codex-rs/app-server-transport/src/transport/remote_control/server_api.rs)의 `enroll_remote_control_server`는 이름·OS·아키텍처·app-server 버전·installation ID를 등록 요청에 넣는다. 응답의 environment/server ID와 토큰·만료를 보관하고 refresh 경로에서 갱신한다.

### WebSocket을 통한 app-server 메시지 전달

[protocol.rs](https://github.com/openai/codex/blob/ee344ca9458351a6ea102795fa73110ad3ede5dc/codex-rs/app-server-transport/src/transport/remote_control/protocol.rs)는 enroll/refresh/pair/pair-status와 WebSocket endpoint를 정의한다. `ClientMessage`에는 JSON-RPC 메시지가 들어가고 envelope에 client ID·stream ID·sequence/cursor를 둔다. 큰 메시지는 chunk로 분할하며 ACK는 stream별 sequence와 segment를 확인한다.

[websocket.rs](https://github.com/openai/codex/blob/ee344ca9458351a6ea102795fa73110ad3ede5dc/codex-rs/app-server-transport/src/transport/remote_control/websocket.rs)는 outbound buffer에서 ACK된 메시지를 제거하고 미확인 메시지를 유지한다. 연결/인증 복구와 backoff, client tracker 수명을 다룬다. **전송 복구가 존재한다는 것과 임의 파일 변경 명령이 정확히 한 번만 실행된다는 것은 별개**다. WorkAnything에는 별도 명령 receipt와 중복 실행 방지가 필요하다.

읽은 경로를 요약하면 다음과 같다.

```text
모바일 Remote 제품 UI
    ↕ 원격 서비스 (모바일/서비스 전체 구현은 이번 OSS 조사 범위 밖)
PC app-server의 outbound WebSocket + 호스트 등록/페어링
    ↕ JSON-RPC 요청·응답·이벤트
PC의 Codex 작업 실행
```

### 자체 호스팅과 공개 범위의 한계

위 `protocol.rs`의 URL 검증은 HTTPS의 허용된 ChatGPT 호스트/localhost, HTTP의 localhost를 허용한다. 테스트에서도 일반 `https://example.com`을 거부한다. 따라서 이 remote-control 경로를 범용 자체 호스팅 릴레이로 그대로 사용 가능하다고 판단할 수 없다.

공개 저장소에 원격 호스트 측 구현이 있다는 사실은 확인했지만, ChatGPT 모바일 UI·원격 서비스 전체의 공개/자체 호스팅 가능 여부를 확인한 것은 아니다. 이 조사에서 본 JSON-RPC 전달 코드를 Orca와 동일한 E2EE 설계라고 부르지 않으며, 별도 exec-server/Noise 경로와 혼동하지 않는다.

## 3. WorkAnything에 적용할 판단

| 관심사 | Orca에서 확인 | Codex에서 확인 | WorkAnything 제안 |
| --- | --- | --- | --- |
| 모바일 역할 | companion, 세션/탭/터미널 상태와 RPC | Remote 제품 UI, PC app-server 제어 | 독립 프로젝트 저장 + 연결 프로젝트 + 원격 결과 보기 |
| 여러 머신 | 호스트 목록·키·토큰·relay overlay | installation/environment/server 식별 | 머신·프로젝트·복제본·경로를 분리 |
| 연결 신뢰 | offer·키 고정·nonce/context·invite/resume | 등록·페어링·토큰 갱신·정책 | 읽기/편집/실행별 권한과 회수 계약 |
| 복구 | relay resume/만료 및 세션 snapshot | stream/sequence/chunk ACK·버퍼·backoff | 전송 복구 + 문서 수렴 + 영속 저장 + 실행 중복 방지를 각각 검증 |
| 자체 호스팅 | relay 계약 존재; 이번 배포 실행 미검증 | 해당 경로에 ChatGPT/localhost URL 제한 | 특정 벤더 서비스가 필수가 아닌 연결·저장 경로 설계 |
| 오프라인 자체 프로젝트 | 조사한 소스에서 확인 못함 | 조사한 소스에서 확인 못함 | 별도 핵심 요구로 구현·인수 |

원격 실행 요청과 문서 동기화를 나누는 것이 핵심이다. 기존 에이전트의 원격 제어를 활용하더라도 WorkAnything의 프로젝트 복제·첨부·충돌·개인 undo·권한 회수 계약은 별도로 필요하다. 코드를 재사용하게 되면 해당 파일/의존성의 라이선스·고지와 지원 인터페이스를 다시 확인한다.

## 4. 기존 캔버스 레퍼런스와 비교

[레퍼런스 안내](../../../reference/README.md)를 먼저 읽고 아래 로컬 고정 checkout을 읽기 전용으로 확인했다. 모바일 원격 제어의 직접 근거는 위 두 저장소이며, 기존 세 레퍼런스는 문서/명령 경계 참고다.

| 프로젝트/commit | 이번에 읽은 파일 | 적용점과 차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | [collab/src/lib.rs](../../../reference/figcraft/crates/collab/src/lib.rs) | 서버 순서·낙관적 변경·개인 undo·오프라인 큐/재접속 모델. 우리 CRDT를 이 방식으로 교체한다는 결정은 아님 |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [engine/src/edit.rs](../../../reference/desigma/crates/desigma-engine/src/edit.rs) | 드래그 중 여러 변경을 최종 Batch undo로 묶음. 모바일 터치 편집의 명령 경계 참고이며 네트워크 동기화 근거 아님 |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [op-collab/README.md](../../../reference/openpencil/crates/op-collab/README.md) | transport와 문서 프로토콜 분리, pending/replay/snapshot·owner/guest 계약. production ticket issuer와 실제 두 장치 검증은 별도 요구라고 명시 |

## 5. 후속 조사와 검증

- 외부 앱 실제 페어링/해제·PC 오프라인·외부망 재접속·동일 작업 중복 요청을 격리 환경에서 관찰한다.
- Orca의 실제 RPC 요청 처리·키 저장/회수·릴레이 배포와 파일 변경 이벤트를 추가 추적한다. 이번에는 전체 호출 사슬/암호 안전성/운영 환경을 검증하지 않았다.
- Codex app-server 공개 계약과 원격 서비스 연동 가능 범위를 확인한다. 공개 호스트 코드 존재만으로 제3자 모바일 앱이 ChatGPT 원격 서비스에 연결할 수 있다고 가정하지 않는다.
- 두 도구를 통해 WorkAnything CLI 수정이 실제 `.wa` 영속 저장과 모바일 표시까지 이어지는지 별도로 검증한다.
- 연결 라이브러리/프로토콜 채택은 [MC TODO](TODO.md), 모바일 앱 플랫폼은 [MA TODO](../mobile-app/TODO.md)에서 결정한다. 이번 자료는 소스 관찰과 계획이며 제품 구현 완료 근거가 아니다.
