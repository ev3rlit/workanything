# Progressive UI 별도 Linux 자체 설치·복원 검증

2026-10-24. 현재 제품 소스를 별도 Linux arm64 컨테이너 이미지로 빌드하고, 새 계정·프로젝트·named volume 두 개에서 UI 화면 편집·저장·정지 백업·복원·시연을 확인했다. 외부 연결을 막은 실행에서 통과한 범위를 아래에 기록한다. 같은 Mac의 Docker Desktop Linux VM이며 다른 물리 서버나 신규 인간 운영자의 설치 평가로 일반화하지 않는다.

정본은 [실행 manifest](../../../.analysis/progressive-ui/selfhost/run-01/manifest.json), [고정 소스 목록·SHA-256](../../../.analysis/progressive-ui/selfhost/run-01/source-final-02.json), [원본 설치 결과](../../../.analysis/progressive-ui/selfhost/run-01/original-result.json), [새 volume 복원 결과](../../../.analysis/progressive-ui/selfhost/run-01/restored-result.json), [실제 화면](../../screenshots/progressive-ui-selfhost-2026-10-24/README.md)이다. [운영 절차](../../../deploy/README.md)와 루트 Taskfile을 사용했고 새 검증 전용 태스크는 만들지 않았다.

## 소스·이미지와 설치 경계

| 항목 | 실제 사용한 값 |
| --- | --- |
| 제품 이미지 | `workanything:pui-selfhost-20261024-final-r2` |
| 이미지 ID | `sha256:d1f9dd50ff8d73beb8ff281189cc5376692f252d409daac5fc364fd10a208503` |
| 서버 | Linux arm64, kernel `6.12.76-linuxkit`, UID/GID `10001:10001` |
| Docker | 29.3.1, Docker Desktop aarch64 |
| 빌드 | Rust 1.88.0 release·`Cargo.lock`, Node 22.14.0 기반 웹·`package-lock.json` |
| 실제 브라우저 | 별도 Linux 컨테이너의 Chromium 156.0.8078.4, Node 22.16.0·기존 Playwright |
| 첫 설치 프로젝트 | `wa-pui-selfhost-20261024-r1` |
| 복원 설치 프로젝트 | `wa-pui-selfhost-20261024-r2` |
| 문서 저장 | 서로 다른 새 Linux named volume 두 개 |

기존 [Dockerfile](../../../deploy/Dockerfile)의 웹 단계에 새 renderer가 실제 import하는 `third-party-notices.txt`의 COPY가 필요했다. 해당 경로를 반영한 현재 소스·lock·자산 765개를 `.analysis/progressive-ui/selfhost/context-final-02/`에 복사해 동결했다. 약 13.29 MB이며 `.git`, `.cache`, `.analysis`, 사용자 `var/`, host `node_modules`, `target`, 빌드 결과·원본 앱·외부 reference는 들어가지 않는다.

최종 context는 앞선 `context-final-01` 대비 ProgressivePanel과 Electron E2E 두 파일을 갱신해 최종 제품 동작과 맞췄다. 실행 종료 때 재확인한 제품 runtime 소스의 SHA 차이는 0개다. 이후 바뀐 Electron 테스트 파일 하나는 manifest의 `sourceDriftSinceSnapshot`에 따로 남겼다. [이미지 식별](../../../.analysis/progressive-ui/selfhost/run-01/image-final.txt)과 이미지 안의 [완성 웹 build manifest](../../../.analysis/progressive-ui/selfhost/run-01/web-build-manifest.json)를 함께 보존한다. 기존 브라우저 도구 이미지는 드라이버로만 사용했으며 화면 JS/CSS는 새 제품 이미지가 제공했다.

## 빌드 명령과 최초 실패

첫 `task deploy:build`는 npm 다운로드의 `ECONNRESET`로 실패했고 병행 Rust 빌드를 BuildKit이 취소했다. [최초 로그](../../../.analysis/progressive-ui/selfhost/run-01/build.log)를 보존한다. 이 명령을 성공으로 표시하지 않는다.

같은 고정 source/lock으로 Rust와 웹 단계를 분리해 준비했다. `.analysis` 안의 실행용 Dockerfile 사본에서는 `npm ci`에 `--fetch-retries=0 --fetch-timeout=30000 --maxsockets=5`만 더해 네트워크 실패의 긴 재시도를 제한했다. 제품 Dockerfile 원본의 명령을 이 사본으로 덮어쓰지 않았다. [변경 이유·정확한 옵션](../../../.analysis/progressive-ui/selfhost/run-01/build-variant.json), [Rust 빌드](../../../.analysis/progressive-ui/selfhost/run-01/build-rust-final.log), [웹 빌드](../../../.analysis/progressive-ui/selfhost/run-01/build-web-final.log), [최종 제품 조립 로그](../../../.analysis/progressive-ui/selfhost/run-01/build-runtime-final-02.log)를 보존한다.

```sh
docker build --target rust --file .analysis/progressive-ui/selfhost/context-final-01/deploy/Dockerfile --tag workanything:pui-selfhost-20261024-rust-r1 .analysis/progressive-ui/selfhost/context-final-01
docker build --target web --file .analysis/progressive-ui/selfhost/context-final-01/deploy/Dockerfile.web-timeout --tag workanything:pui-selfhost-20261024-web-r1 .analysis/progressive-ui/selfhost/context-final-01
docker build --file .analysis/progressive-ui/selfhost/context-final-02/deploy/Dockerfile.web-timeout --tag workanything:pui-selfhost-20261024-final-r2 .analysis/progressive-ui/selfhost/context-final-02
```

중간의 별도 registry 읽기 probe는 자동 승인 검토가 제한 시간 안에 끝나지 않아 실행 여부를 확인할 수 없었다. 이를 네트워크·제품 실패 판정으로 사용하지 않았다. 이후 승인된 위 소스 빌드는 정상 실행됐다. [해당 상태 기록](../../../.analysis/progressive-ui/selfhost/run-01/probe-permission-timeout.json)은 최초 npm 실패와 구분한다.

## 외부 연결 차단과 실제 GUI 검사

기존 Compose 보안 설정을 유지하고 default network에 `internal: true`만 적용한 [실행 설정](../../../.analysis/progressive-ui/selfhost/run-01/internal.compose.yml)을 사용했다. 새 volume에서 healthcheck를 통과했다. 이 Docker 환경은 internal network의 publish 요청을 실제 포트 공개로 만들지 않았고, inspect의 `4780/tcp`는 빈 배열이었다. 호스트의 49280 접속 실패도 원본에 남겼다.

이 경계를 풀지 않고 새 브라우저 컨테이너를 `--network container:<해당 테스트 서버>`로 실행했다. 클라이언트는 해당 Linux namespace의 `http://127.0.0.1:4780`에 접속한다. loopback의 secure context에서 실제 production 웹을 사용했다. 서버와 브라우저에 IPv4 default route가 없고 외부 `curl`은 DNS 해석 실패(exit 6)였다. 브라우저 HTTP는 설치 origin으로 제한했고 request interception을 보장하도록 service worker를 차단했다. 이는 PWA의 오프라인 shell 시험과 구분한다.

[첫 설치의 차단·UID·route](../../../.analysis/progressive-ui/selfhost/run-01/egress-probe.txt), [복원 설치의 같은 검사](../../../.analysis/progressive-ui/selfhost/run-01/restored-egress-probe.txt), [실제 volume/network 식별](../../../.analysis/progressive-ui/selfhost/run-01/install-identities.jsonl)을 보존한다.

화면 4개(목록·상세·완료·확인 모달)는 신규 운영자 계정의 공통 create 명령 API로 배치했다. 이후의 로그인·속성 편집·저장·시연·내보내기는 production UI에서 수행했다. 디버그 React mount나 최종 JSON의 타이머 재생을 사용한 검사가 아니다.

- 속성 패널에서 제목을 `별도 Linux 저장·복원 화면`으로 수정하고 서버 GET의 저장 내용을 확인했다. 페이지를 새로 열어 같은 제목을 렌더했다.
- Play에서 버튼으로 목록→상세→한글 입력→확인 모달→완료→뒤로 가기를 수행했다. 입력값이 보존됐고 실행 전후 서버의 설계 objects가 deep-equal이었다.
- 제품의 `재생 HTML 내보내기`로 받은 파일을 별도 페이지에서 열어 입력·모달·완료까지 재생했다. 이 파일에는 일시적인 Play 입력값이 들어가지 않았다.
- 최초·복원 실행 모두 pageerror 0, 다른 origin으로의 HTTP 요청 0이었다. 이 실행에서는 실제 모델을 연결하지 않았다.

## 정지 백업과 새 volume 복원

첫 설치를 정상 정지한 뒤 같은 제품 이미지의 `wa-server backup`을 실행했다. archive는 425,984 bytes·0600이며 SHA-256은 `0444c8d0c3925c97a7c1177b3470b8891adf3392586b039758f2396cf402c4eb`다. SQLite write/read header는 `[1,1]`이었다. [백업 결과](../../../.analysis/progressive-ui/selfhost/run-01/backup.log)와 [파일·volume metadata](../../../.analysis/progressive-ui/selfhost/run-01/backup-metadata.json)를 보존한다.

복원 프로젝트는 **새 named volume**으로 먼저 생성했다. 원본 volume은 `/backup`에 읽기 전용으로 mount하고, 새 volume의 `/data`에 제품 `restore --input /backup/pui-backup.sqlite`를 실행했다. [복원 결과](../../../.analysis/progressive-ui/selfhost/run-01/restore.log)는 schema 2·configuration 복원을 확인하며 `workspaceRootAutomaticallyActivated:false`다. 원본 DB를 복원 대상으로 사용하지 않았다.

복원 서버의 새 브라우저 context에서 원래 계정으로 로그인했다. 원래 canvas ID와 4개 화면·흐름·GUI 수정 제목을 복구했고, 백업 직전 objects와 deep-equal임을 확인했다. objects의 SHA-256은 두 실행 모두 `cdbc99cd86b51b66f2a563031e795853394c7bc5a385f073a06a38173eca09b7`이다. revision은 복원 설치의 값으로 별도 기록했다. 재열기·입력·모달·화면 이동·뒤로 가기와 내보낸 HTML 재생도 다시 통과했다.

## 정리와 미검증 범위

이번에 만든 두 Compose 프로젝트의 container/network와 정지한 일회성 backup/restore 컨테이너만 제거했다. [기존 실행 목록](../../../.analysis/progressive-ui/selfhost/run-01/initial-running-containers.txt)과 [최종 실행 목록](../../../.analysis/progressive-ui/selfhost/run-01/final-running-containers.txt)은 동일하다. 기존 kind/Kubernetes·registry 서비스와 사용자 저장소는 변경하지 않았다.

새 테스트 named volume 두 개와 이미지·0600 archive·화면·소스 snapshot은 보존했다. [남긴 volume 식별](../../../.analysis/progressive-ui/selfhost/run-01/retained-volumes.txt)을 확인한다. 테스트 자격정보는 별도 로컬 0600 파일에 두었고, manifest가 공개 로그/JSON/HTML에서 token·password 값의 일치 0건을 확인했다.

이 검사는 같은 Mac 안의 별도 Linux OS 컨테이너와 단일 운영자다. 다른 물리 서버·TLS/도메인 ingress·장기 soak·부하·신규 인간 운영자 평가·전체 Linux GUI/Electron을 포함하지 않는다. 이 fixture에는 첨부 bytes가 없으며 첨부 보존과 두 사용자 협업·권한 회수·실제 모델 스트림은 별도 실행 근거를 따른다. V14의 실제 대상 사용자 평가는 이 자동화로 완료 처리하지 않는다.
