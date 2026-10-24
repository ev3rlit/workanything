# 선택 정적 IDE 실행 호스트의 자체 설치

공통 문서 서버는 기존 [배포 절차](../README.md)를 사용한다. `ide-host`는 사용자가 명시적으로 올린 HTML/CSS/JS snapshot만 메모리에 보관해 제공하는 선택 프로세스다. checkout·서버 DB·셸을 연결하지 않고 프로젝트 코드를 Node에서 실행하지 않는다. 고정 esbuild는 소스 구문 검사에 사용한다. 실행과 브라우저의 외부 주소 이동 허용은 제품 화면에서 별도로 선택한다.

이 파일은 실행 절차다. Linux 설치·자산 공급·실제 화면·정지 백업과 복구의 통과 여부는 새 실행 근거를 따라 판단한다. 기존 Progressive UI의 설치 기록을 IDE 완료 근거로 사용하지 않는다.

## 이미지와 의존성

루트 Dockerfile의 기본 최종 이미지는 기존 Rust 서버·CLI·production 웹이다. 선택 `ide-host` target은 동일 `package-lock.json`으로 설치한 esbuild와 해당 Linux 아키텍처의 native package만 Node runtime에 복사한다. host 머신의 macOS `node_modules`를 복사하지 않는다. 웹의 고정 예제 파일·Three.js·CSV parser·라이선스·lock은 production 자산으로 제공하며 실행 중 벤더 CDN을 필수로 사용하지 않는다.

```sh
task deploy:build
docker build --target ide-host --file deploy/Dockerfile --tag workanything-ide-host:0.1.0 .
```

최초 소스 빌드에는 패키지 저장소 접속이 필요하다. 설치 후 보존한 이미지·웹 자산·프로젝트 소스와 실행 원본 ZIP을 재사용할 수 있다. 패키지를 설치하거나 프로젝트 프로세스를 실행하는 native/build profile은 이 정적 호스트에 포함하지 않는다.

## Linux 호스트의 브라우저로 실행

현재 정적 profile은 앱 `127.0.0.1`과 실행 `localhost`의 서로 다른 hostname을 사용한다. 포트만 바꾸는 방식으로 cookie 격리를 주장하지 않는다. Node host는 `127.0.0.1`에만 bind하므로 Docker의 일반 port publish로 내부 loopback을 공개할 수 없다.

실제 Linux Docker Engine에서 [host network override](compose.yml)를 사용하면 Linux 머신의 loopback에 host가 열린다. 운영자만 읽는 개인 환경 또는 별도 `--env-file`에 32자 이상의 임의 `WA_IDE_HOST_TOKEN`을 설정하고 명령·로그·공유 문서에 원문을 넣지 않는다. `WA_IDE_APP_ORIGIN`은 브라우저가 실제 여는 앱 origin과 정확히 같아야 한다.

기술 경계는 Docker의 [host network 문서](https://docs.docker.com/engine/network/drivers/host/)와 [Compose network mode 문서](https://docs.docker.com/compose/how-tos/networking/#change-the-network-mode)를 따른다. host mode는 네트워크 격리를 줄이므로 운영자가 선택하며, namespace 모드는 해당 서비스의 네트워크만 공유한다. Docker Desktop은 Linux VM에서 Engine을 실행하므로 [Desktop 네트워크 경계](https://docs.docker.com/desktop/features/networking/)도 함께 구분한다.

```sh
docker compose -f deploy/compose.yml -f deploy/ide-host/compose.yml build
docker compose -f deploy/compose.yml -f deploy/ide-host/compose.yml up -d
```

기본 앱 주소는 `http://127.0.0.1:4780`, 실행 주소는 `http://localhost:4792`다. 프로젝트의 실행 보기에 host 주소와 개인 연결 키를 입력하고 소스를 검토한 뒤 실행 권한을 선택한다. 캔버스 열기·로그인·팀 공유만으로 실행하지 않는다. 이 구성은 원격 도메인과 모든 브라우저 origin의 지원 선언이 아니다. Docker Desktop의 host networking은 별도 설정과 동작 조건이 있으므로 이 override를 켰다는 사실만으로 macOS host 연결을 확인했다고 쓰지 않는다.

## 같은 Linux network namespace의 브라우저

[namespace override](compose.namespace.yml)는 IDE host를 서버의 network namespace에 둔다. Linux 브라우저도 `--network container:<해당 서버>`로 연결하면 앱 `127.0.0.1:4780`과 실행 `localhost:4792`에 접속한다. 이 모드에서는 IDE 포트를 publish하지 않는다. 폐쇄망 설치·운영용 컨테이너 브라우저에서 사용할 수 있으며, Mac의 일반 브라우저가 이 loopback에 바로 접속한다고 해석하지 않는다.

```sh
docker compose -f deploy/compose.yml -f deploy/ide-host/compose.namespace.yml up -d
```

외부 통신을 차단하는 설치는 별도 Compose override의 network `internal: true`와 실제 route·DNS·HTTP 차단 근거를 함께 확인한다. browser request 차단은 서비스 워커를 차단한 조건과 구분해 기록한다.

## 저장과 정지 복구

파일·entry/profile·lock·명시적으로 보존한 결과와 실행 원본 ZIP은 공통 서버/첨부 저장 계약을 사용한다. host의 메모리 run·URL·nonce·연결 키·입력은 백업 정본에 포함하지 않는다. 서버를 정지한 뒤 기존 `backup` 명령으로 archive를 만들고, 원본 volume은 읽기 전용으로 두어 새 named volume에 `restore`한다. 새 설치에서 원래 문서를 열고 실행은 다시 명시적으로 시작한다.

`ide-host` 재시작은 이전 run을 복원하지 않는다. 고정 결과의 실행 원본 ZIP이나 프로젝트 파일을 복원한 뒤 새 snapshot을 실행한다. 제품 DB는 Linux named volume을 사용하고 기존 사용자 volume을 초기화하거나 덮어쓰지 않는다.

2026-10-25의 [별도 Linux 실제 설치·복원](../../docs/features/canvas-ide/selfhosting-validation.md)은 새 source image·volume 두 개의 production 웹·Three.js/HUD·일반 웹·source ZIP/WAzip·정지 백업/복원과 R04 warm 전환을 확인했다. namespace-local browser 모드와 해당 고정 checkpoint의 결과이며, Linux host-network 모드·원격 TLS 도메인·후속 native/build profile을 함께 통과했다고 해석하지 않는다.
