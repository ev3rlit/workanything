# 관리형 캔버스 IDE의 별도 Linux 자체 설치·복원

2026-10-25. 관리형 HTML/CSS/JavaScript `web-static` 경로를 현재 소스·lock으로 새 Linux 이미지에 빌드하고, 서로 다른 새 named volume 두 개에서 production 웹·실제 Three.js·HUD·일반 웹·파일 편집·보존·정지 백업·복원을 확인했다. 같은 Mac의 Docker Desktop Linux VM이며, 다른 물리 서버나 새 인간 운영자의 설치 평가를 뜻하지 않는다.

정본은 [실행 manifest](../../../.analysis/ide-selfhost/run-01/manifest.json), [첫 설치 결과](../../../.analysis/ide-selfhost/run-01/original-result.json), [새 volume 복원 결과](../../../.analysis/ide-selfhost/run-01/restored-result.json), [실제 화면](../../screenshots/canvas-ide-selfhost-2026-10-25/README.md)이다. 이전 Progressive UI 설치 결과는 절차와 도구 캐시의 참고로만 읽었으며 이번 IDE 통과 근거로 사용하지 않았다.

## 실행 환경과 소스 범위

| 항목 | 실제 확인 |
| --- | --- |
| Engine | Docker 29.3.1, Docker Desktop Linux arm64 VM, kernel `6.12.76-linuxkit` |
| 서버 | Debian 12, UID/GID `10001:10001`, Rust 1.88.0 release·`Cargo.lock` |
| 정적 실행 호스트 | 별도 Node 22.14.0, UID 1000, esbuild 0.25.12·Linux native package |
| 클라이언트 | 별도 Linux Chromium 156.0.8078.4, Node 22.16.0, 전용 임시 프로필·UID 501 |
| 렌더 | 실제 WebGL2, ANGLE/SwiftShader software renderer. 하드웨어 GPU 측정이 아님 |
| 화면·자료 | 1920×1200, 네 문서의 오브젝트 수 `29 / 20 / 24 / 29`, 인위적 지연·트래픽 제한 없음 |
| 저장 | `wa-ide-selfhost-20261024-r01_workanything-data`, 별도 새 `wa-ide-selfhost-20261024-r02_workanything-data` |

초기 [R01 source manifest](../../../.analysis/ide-selfhost/run-01/source-manifest.json)는 소스·설계 고지·lock 등 958개 파일을 별도 context로 동결했다. `.git`, host `node_modules`, `target`, `dist`, `.analysis`, `.env*`, 사용자 DB와 기존 프로필을 넣지 않았다. 후속 UI 수정은 원본 context를 덮지 않고 다음 사본의 명시 delta로만 반영했다.

| checkpoint | 고정 소스 SHA-256 | 변경 범위 |
| --- | --- | --- |
| R01 | `4fe2da9dd380483468017d9a57e5ecc318460574586a3531638aa0e429487b28` | 첫 관리형 파일·정적 실행·원본 ZIP·언어 도구 checkpoint |
| R02 | `6a8b7edc84802d18508ca000dc21c9711f5a1e985d6fe8f482aafc5c3cb68e12` | Runtime 캡처 버튼을 이미지 앞에 배치 |
| R03 | `7ba6c59a2c40d0997b24c7bacac5967cae99f52a7eb9a694aeaac97d46b8a8c9` | Runtime의 선택적 desktop 숨김 신호·작은 언어 검토 영역 CSS |
| R04 | `15b63a0999f61af5c84e626ec131685dd5f457df06bffecab40df3a15bd24739` | 도킹의 현재 선택·최대화 모델에서 가시성을 파생하도록 두 파일 수정 |

첫 설치는 R03, 복원·최종 production 검사는 R04다. [R02](../../../.analysis/ide-selfhost/run-01/source-manifest-r02.json), [R03](../../../.analysis/ide-selfhost/run-01/source-manifest-r03.json), [R04](../../../.analysis/ide-selfhost/run-01/source-manifest-r04.json)에 부모 hash와 실제 변경 파일의 전후 hash를 남겼다. 최종 frozen source의 실행 후 byte drift는 0개다. 병행한 Desktop·checkout·CLI/agent·CSS 요소 선택·진단 확장은 [이후 저장소 차이](../../../.analysis/ide-selfhost/run-01/source-drift-at-finish.json)로 분리하며 이번 기본 설치의 통과 근거를 해당 신규 경로에 재사용하지 않는다.

최종 이미지는 [식별 원본](../../../.analysis/ide-selfhost/run-01/final-images.json)을 따른다.

- 서버·웹: `workanything:ide-selfhost-20261024-r04`, `sha256:c4d59d2fa03d3eb1639bacaf3bcd6042815890499fe194d36ba918bd42e345ab`.
- 정적 호스트: `workanything-ide-host:ide-selfhost-20261024-r04`, `sha256:46a4ac2fc522cbadbf21b8dfec272c69a52d14933d64d636241fd36e5b873ac7`.

## 빌드·공급·격리

동결 context 안의 현행 Taskfile로 `task deploy:build`를 실행했다. [R01 표준 빌드](../../../.analysis/ide-selfhost/run-01/build-standard.log)는 npm lock 설치와 TypeScript 7 검사·production Vite 빌드, Rust 1.88 release를 통과했다. 이후 [최종 R04 표준 빌드](../../../.analysis/ide-selfhost/run-01/build-standard-r04.log)는 동일 Cargo/lock/source의 Rust 단계를 캐시로 재사용하고 웹을 새로 빌드했다. 소스나 dependency를 과거 제품 binary로 대체하지 않았다.

선택 `ide-host` target은 동일 Linux npm 설치의 esbuild와 `@esbuild/linux-arm64`를 포함한다. [최종 호스트 빌드](../../../.analysis/ide-selfhost/run-01/build-ide-host-r04.log)와 [설치 절차](../../../deploy/ide-host/README.md)를 확인한다. 최초 image/package 공급에는 네트워크를 사용했으며, 준비한 이미지·고정 예제·벤더 코드·lock으로 실행한 단계는 외부 필수 서비스 없이 진행했다.

기본 서버와 host/browser는 [namespace override](../../../deploy/ide-host/compose.namespace.yml)로 같은 Linux network namespace를 사용한다. 앱은 `127.0.0.1:4780`, 실행은 `localhost:4792`다. host는 계속 loopback에만 bind하며 Docker Desktop의 일반 port publish로 그 loopback을 공개했다고 주장하지 않는다. 폐쇄망 실행은 별도 `internal: true` override를 사용했다. 기존 `deploy:up` wrapper는 단일 기본 Compose 파일을 고정하므로, 이 선택 namespace/internal 구성을 실행할 때는 해당 Compose 파일들을 명시한 직접 CLI를 사용하고 실제 인자를 원본 로그에 남겼다. 새 verify 태스크나 Python 스크립트는 만들지 않았다.

[첫 설치](../../../.analysis/ide-selfhost/run-01/original-linux-network.json)와 [복원 설치](../../../.analysis/ide-selfhost/run-01/restored-linux-network.json) 모두 IPv4 default route가 없었다. 직접 외부 IPv4 HTTP는 curl exit 7, 외부 DNS/HTTPS는 exit 6이었다. 브라우저는 서비스 워커를 차단하고 앱/실행 origin 밖 HTTP를 중단·계수했으며 두 성공 결과의 외부 요청은 0개다. 이 조건은 PWA 오프라인 shell 또는 적대적 코드에 대한 모든 네트워크 방어의 검증과 구분한다.

기존 브라우저 이미지는 Playwright/Chromium 드라이버 캐시로만 재사용했다. 화면 JS/CSS는 새 production 이미지가 제공했다. ZIP 근거를 검사하는 순수 JS fflate 0.8.3과 고지는 별도 [tooling manifest](../../../.analysis/ide-selfhost/run-01/tooling.json)에 고정했고 제품 build context에 host `node_modules`를 넣지 않았다.

## 실제 production 작업

고정 예제 manifest의 파일별 bytes/SHA-256을 production 서버에서 확인하고 공통 create 명령으로 관리형 파일과 연결 보기를 배치했다. 이후 로그인·편집·실행·다운로드·가져오기는 실제 production 앱의 입력으로 수행했다. 개발 React mount, 가짜 iframe, 최종 JSON의 타이머 재생은 사용하지 않았다.

- 같은 `data/enemies.csv` 표에서 speed를 1.75, maxHp를 85로 바꾸고 게임과 별도 HUD entry의 새 실행에 반영했다.
- 실제 `styles/hud.css`와 `docs/design.md`를 수정해 같은 파일 정본에 저장했다. 게임과 HUD에서 사용자 CSS의 `h1` 색 `rgb(255, 223, 148)`을 확인했다. 앱 테마로 바꾼 고정 시안이 아니다.
- WebGL2 context·실제 animation frame·키보드 이동과 Escape를 확인했다. HUD 오브젝트의 명목 폭은 390px이고, 이 앱 chrome 안의 실제 iframe 폭은 372px였다. 정확한 390px viewport 비교와 구분한다.
- canvas를 캡처하고 당시 소스 ZIP을 내려받아 원문 hash를 검사했다. 고정 이미지와 원본 ZIP asset를 서버에 보존했고 WAzip도 내보냈다.
- 소스 ZIP과 WAzip을 각각 새 관리형 프로젝트/캔버스로 production UI에서 가져와 실제 Three.js를 다시 실행했다. 원본과 사본의 파일/프로젝트 ID를 혼동하지 않았다.
- 게임이 없는 일반 웹도 같은 `web-static` profile에서 CSV 가격 21000·합계 221000을 실제로 표시했다.
- 재열기만으로 실행되지 않았고 다시 명시적으로 시작했다. R04에서는 네 문서 사이의 warm 전환 다섯 번에서 클릭·reload 전에 해당 제목/header/agent 버튼이 활성화됐고 Runtime을 실행했다. 임시 문서 수정→저장→재열기 후 실제 Ctrl+A/키보드 입력으로 원문을 정확히 되돌렸다.

첫 R03 실행의 warm 전환은 실패했다. 도킹이 layout 완료 후 갱신되는 `node.isVisible()`을 parent render에서 읽어 controller를 비활성으로 남겼다. [실패 화면/JSON](../../../.analysis/ide-selfhost/run-01/original-failure-1792853646566.json)과 context를 보존했고, R04의 두 파일 수정 후 실제 복원 환경에서 위 warm 흐름을 다시 통과했다. 첫 설치의 정상 전체 reload 경로를 warm 통과로 세지 않았다.

검사 드라이버의 모드 선택·첫 frame/권한/camera 대기·native fetch API 사용·가상화 CodeMirror의 DOM.fill 문제도 원본 실패로 남겼다. 마지막 경우는 API byte diff로 중복을 확인하고 [실제 키보드 복구 결과](../../../.analysis/ide-selfhost/run-01/repair-doc-keyboard-result.json)로 정확한 원문 복원을 확인했다. 최종 성공은 필요한 화면·내용·권한 상태를 기다리고 정상 입력을 사용한 결과이며, force click이나 내부 모델 값 주입으로 통과시키지 않았다.

## 정지 백업과 새 저장소 복원

첫 서버와 host를 정상 정지한 뒤 같은 새 제품 binary의 `backup` CLI를 실행했다. [백업 원본](../../../.analysis/ide-selfhost/run-01/backup.log)과 [metadata](../../../.analysis/ide-selfhost/run-01/backup-metadata.json)는 15,581,184 bytes·0600·SQLite header `[1,1]`을 확인한다. SHA-256은 `5c8f8490be34fe11aabb4346d71686a8e596d76d51da9bd1252a053045b3fd45`다. 운영자 host key가 backup에 들어 있지 않음을 검사했다.

두 번째 설치는 새 named volume을 먼저 만들고 정지한 상태에서 복원했다. 원본 volume은 `/backup`에 읽기 전용, 대상은 별도 `/data`에 mount했다. [복원 원본](../../../.analysis/ide-selfhost/run-01/restore.log)은 schema/config 복원과 `workspaceRootAutomaticallyActivated:false`를 확인한다. 원본 volume에 덮어쓰거나 로컬 checkout을 자동 공유하지 않았다.

새 Chromium 프로필에서 원래 계정으로 로그인했다. 네 문서의 파일·entry/profile·lock·연결·고정 이미지/소스 archive를 복구했고 실제 실행을 반복했다. 원본/복원 오브젝트의 합계 102개와 내용 SHA-256은 모두 `74912baa9269978c1b101eb9ae62626b0e0809c42743c01ccd783c569a488a3a`로 같았다. 로그인·추가 검사 때문에 달라지는 SQLite 전체 byte나 서버 revision과 현재 문서 내용의 동일성을 혼동하지 않는다.

## 정리와 남은 범위

[기존 실행 목록](../../../.analysis/ide-selfhost/run-01/initial-running-containers.txt)과 [최종 목록](../../../.analysis/ide-selfhost/run-01/final-running-containers.txt)에서 기존 컨테이너 여섯 개의 ID/name을 유지했다. 이번 두 Compose 프로젝트의 container/network와 일회성 드라이버만 제거했으며 [새 volume 두 개](../../../.analysis/ide-selfhost/run-01/retained-volumes.txt), 이미지·backup·원본 화면·고정 소스는 보존했다. private env/account는 0600 파일로 분리했고 공개 근거에서 실제 key/password/token 값의 일치는 0건이다.

이 결과는 관리형 정적 profile의 해당 checkpoint에 한정한다. 새 native/build host, 후속 checkout/agent/CSS 요소 편집 기능, 다른 물리 서버, 원격 도메인/TLS ingress, 장기 부하, 하드웨어 GPU 성능, 두 사용자 Linux 설치 시나리오와 대상 사용자 UX 평가는 포함하지 않는다. 해당 후속 기능이나 IDE 전체의 완료를 이 실행 하나로 선언하지 않는다.
