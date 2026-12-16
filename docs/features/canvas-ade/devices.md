# 실행 기기와 작업 대기열

[Canvas ADE](README.md) · [오브젝트 채널](channels.md) · [실행 기록](implementation.md)

**실행 기기**는 소유자가 직접 연결한 컴퓨터에서 허용한 작업만 처리한다. 앱에서 기기별 연결 코드를 입력한다. 여러 기기로 분할할 때 기기 이름과 작업 수를 확인하고 배정할 컴퓨터만 체크한다. 기기 설정과 코드는 프로젝트에 복사하지 않는다.

## 소유자 설정

Node 22.13 이상과 저장소의 고정 의존성이 필요하다. `task deps`를 이미 실행했다면 별도 백엔드 패키지를 설치할 필요가 없다. 다음은 개인 설정 파일 예시다. `origin`은 캔버스 앱을 실제로 열었던 주소의 스킴·호스트·포트다. 경로와 끝 슬래시는 포함하지 않는다. Electron 개발·패키지 앱에서 사용하는 로컬 화면의 포트는 프로필마다 다를 수 있다. `root`는 프로젝트 밖에 있는 기기 전용 절대 경로로 바꾼다. macOS·Linux는 소유자 전용 디렉터리를 사용한다. Windows에서도 소유자만 접근할 수 있는 사용자 폴더를 선택한다.

```json
{
  "name": "스튜디오",
  "origin": "http://127.0.0.1:4780",
  "port": 4786,
  "root": "/home/artist/.local/share/wa-compute",
  "slots": 1,
  "queue": 24,
  "limitMs": 120000,
  "simulation": {"maxSamples": 5000000}
}
```

```sh
task compute:host -- --config /home/artist/.config/wa-compute.json
```

1. 전용 폴더의 `pair.txt` 한 줄을 **실행 기기** 또는 **아트 · 미디어 → 생성 · 변형**에 붙여넣는다. 주소 뒤의 키 전체가 실행 권한이다. 메시지·문서·스크린샷·로그에 남기지 않는다.
2. 기기 호스트는 `127.0.0.1`에만 바인딩한다. 다른 컴퓨터의 기기를 쓰려면 소유자가 인증한 포트 전달이나 HTTPS 리버스 프록시로 해당 포트만 연결하고, 코드에서 `#` 앞의 주소만 전달받은 주소로 바꾼다. 여러 원격 기기에는 각각 다른 로컬 포트를 사용한다. HTTPS 프록시는 Origin과 인증·작업 헤더를 그대로 전달해야 한다.
3. 연결 해제는 이 캔버스 세션에서의 접근을 끝낸다. 앱을 다시 열면 재연결이 필요하다. 기기에 이미 접수된 작업을 멈추려면 대기열에서 먼저 중단한다. 소유자가 키를 회수하려면 기기의 `pair.txt`를 개인 보관 위치로 옮기고 서비스를 재시작한다. 이전 키의 결과는 새 키로 열리지 않는다. 새 시작 전에는 기존 서비스를 종료한다.
4. **이력**을 누르면 연결한 본인·캔버스·실행 오브젝트의 최근 작업을 해당 기기에서 읽는다. 연결 장애 때는 같은 번호로 먼저 조회한다. 실패·중단이 확인되면 허용된 기기에 다시 배정할 수 있다. 각 기기에서 최근 128개까지 읽으며 완료 결과는 **결과 받기**로 요청한다. 재열기는 재실행을 일으키지 않는다.

## 선택 작업

저장한 설정에 필요한 항목만 넣는다. 허용할 장면은 신뢰하는 자체 완결형 파일로 한정한다. 다른 파일을 출력하는 컴포지터, 외부 리소스에 의존하는 장면은 피한다. 호스트가 실행하는 Blender와 ComfyUI에는 각각 전용 OS 계정과 작업 공간을 권장한다. 파일 자동 실행과 네트워크를 끄는 플래그만으로 외부 프로그램의 모든 접근을 격리할 수는 없다.

```json
{
  "render": {
    "executable": "/opt/blender/blender",
    "engine": "BLENDER_WORKBENCH",
    "threads": 2,
    "scenes": [
      {"name": "정원", "file": "/home/artist/packed/garden.blend", "first": 1, "last": 24}
    ]
  },
  "images": {
    "port": 8188,
    "maxSide": 1024,
    "checkpoint": {"name": "작업실 모델", "file": "studio.safetensors"}
  }
}
```

- **Blender**는 한 묶음에 1~24개 연속 프레임을 처리한다. 장면 이름·SHA-256·엔진·프레임이 맞는 기기에서만 실행한다. 선택한 장면의 복사본을 렌더하고 원본 버전과 출력 PNG를 다시 검사한다. Workbench, Eevee, Cycles 중 소유자가 허용한 엔진을 사용한다. Cycles의 `cyclesDevice`는 `CPU`가 기본이며 `METAL`·`CUDA`·`OPTIX`·`HIP`·`ONEAPI`는 해당 장비가 지원해야 한다. 실제 인수 범위는 [실행 기록](implementation.md)을 따른다. 연결한 숫자 채널의 프레임은 미리 볼 요청 조건이다. 실행은 렌더링 동작으로만 시작한다.
- **낙하 실험**은 시드·높이·균일한 높이 편차·중력으로 재현하는 자유 낙하 시간 표본을 최대 64조각으로 나눈다. 같은 시드와 서로 겹치지 않는 표본 구간을 사용하며 전부 도착한 경우에만 합산한다. 중력 입력과 평균·소요 시간·완료 수는 [숫자 채널](channels.md)로 연결한다.
- **ComfyUI**는 소유자가 별도 설치해 같은 기기의 루프백에서 실행한다. `checkpoint`를 생략하면 모델 없이 이미지 혼합·감색·반전·색조·흐림을 처리한다. 모델은 해당 ComfyUI의 등록된 safetensors 파일 이름 하나를 지정한다. 제품에서 가중치를 자동 설치하거나 유료 엔드포인트를 호출하지 않는다. 생성에는 단계·시드·입력·제외 프롬프트를 쓴다. **기준으로 생성**은 기준 PNG를 넣고 얼굴 영역의 가장자리를 부드럽게 보존한다. 전송하는 정보는 원본 또는 선택한 기준과 작업 조건이다. 검토한 결과를 별도 버전으로 저장할 수 있다.
- ComfyUI 전용 인스턴스는 사용자 정의 노드를 끄고 사용한다. 입력 PNG와 최종 출력은 그 인스턴스의 로컬 보관 정책을 따른다. 취소는 해당 대기 번호만 제거하고 결과 채택을 멈춘다. 이미 처리 중인 외부 실행은 끝날 수 있다. 다른 사용자까지 중단시키는 전역 인터럽트는 쓰지 않는다.

## HTTP 인터페이스

[형식과 상한](../../../apps/compute-host/protocol.ts) · [작업 허용 정책](../../../apps/compute-host/policy.mjs) · [웹 클라이언트](../../../apps/web/src/ade/devices/client.ts)

모든 실제 요청은 등록한 **Origin**과 **Authorization** 헤더의 Bearer 키가 필요하다. 키나 프로젝트의 로그인 토큰을 URL 질의에 싣지 않는다. 응답에는 원본 경로·실행 인수·사용자 키·프로세스 로그를 넣지 않는다.

| 호출 | 효과 |
| --- | --- |
| `GET /v1/pulse` | 연결한 기기와 실행·대기 수 확인. 키 거부 또는 연이은 연결 실패 때 로컬 승인 해제 |
| `GET /v1/capabilities` | 허용 조건과 현재 실행 수, 장면 해시 조회 |
| `PUT /v1/jobs/{uuid}` | 검증한 JSON 한 건 접수. 같은 번호·조건은 기존 상태를 반환하며 조건이 다르면 409 |
| `GET /v1/jobs/{uuid}` | 대기·실행·완료·실패·취소·중단, 입력 해시와 시각 |
| `GET /v1/jobs/{uuid}/result` | 완료한 계산 결과 또는 PNG·SHA-256과 실행 조건 |
| `DELETE /v1/jobs/{uuid}` | 해당 작업 중단 요청. 완료 기록은 보존 |
| `GET /v1/history/{scope}` | 명시적인 `X-WA-Batch`로 등록한 렌더와 낙하 실험만 조회 |

기기별로 실행 수·대기열·시간·표본 수·허용 소스를 제한한다. 요청은 25 MiB, 이미지 한 장은 9 MiB, 결과 보관은 1 GiB 또는 10만 건에서 새 요청을 막는다. 마지막 동시 요청의 결과 크기는 이 합계에 추가될 수 있다. 오래된 큐 정리는 서비스 종료 후 전용 폴더 전체를 보관하고 새 폴더로 시작한다. 문서에서 경로를 수정하거나 실행 권한을 복제하지 않는다. `task test:compute-host`는 런타임과 독립된 상태·권한 검사다. Blender·ComfyUI 실제 대조는 `task test:compute-host:tools`로 분리한다.

## 격리된 Linux 실행기와의 회귀 검사

`scripts/dev/ade-linux-compute.mjs`는 테스트용 Linux x86-64 컨테이너를 네트워크·포트 공개·호스트 폴더 마운트 없이 실행한다. 테스트가 준비한 요청만 Docker 표준 입출력으로 전달하고 종료 시 컨테이너를 회수한다. Blender 5.2.4 LTS의 공식 Linux x64 압축 원본 SHA-256과 스크립트의 고정값이 같아야 한다. 로컬에 Blender 5.2.4와 1~24프레임을 가진 자체 완결형 1920×1080 테스트 장면을 준비한다. Electron과 Rust 서버·CLI, 생산 웹 번들과 `task test:ade-sdk`의 시험용 패키지를 먼저 빌드한다. 다음 경로를 로컬 파일에 맞게 지정한다.

```sh
docker build --platform linux/amd64 -t workanything:ade-cpu-test - < scripts/dev/ade-compute.Dockerfile
export WA_ADE_BLENDER=/Applications/Blender.app/Contents/MacOS/Blender
export WA_ADE_SCENE=/path/to/packed-test.blend
export WA_ADE_COMPUTE_IMAGE=workanything:ade-cpu-test
export WA_ADE_BLENDER_LINUX=/path/to/blender-5.2.4-linux-x64.tar.xz
WA_ADE_SUITE=devices task test:ade:ui
WA_ADE_SUITE=cluster task test:ade:ui
```

`devices`는 같은 호스트의 두 로컬 실행기에서 원본 변경을 거부하고 실패한 프레임만 재시도한다. `cluster`는 첫 번째 로컬 실행기와 Linux 컨테이너를 쓴다. [검증한 조건과 결과](evidence/cluster.json)는 서로 다른 컴퓨터 사이의 네트워크 상태나 실제 GPU 속도를 측정하지 않는다.


## 두 소유자가 허용한 실행기 검사

각 컴퓨터에서 위의 호스트를 실행한다. 테스트 중 항목이 없는 전용 대기열, 동일 조건의 `origin`, 25,001개 이상의 시뮬레이션, 같은 이름·SHA-256의 자체 완결형 Blender 장면에서 1~4 프레임과 BLENDER_WORKBENCH를 양쪽 모두 허용한다. 소유자가 설정한 인증 포트 전달을 사용한다. 각 `pair.txt`의 사본은 이 컴퓨터의 해당 포트에 맞게 주소만 바꾼다. 이 검사는 두 개의 서로 다른 `http://127.0.0.1:포트`로만 연결한다. 작업자별 `device.id`를 확인하고 기기 이름이나 키는 기록에 넣지 않는다.

프로젝트 밖의 설정과 두 개의 연결 파일을 소유자만 읽을 수 있게 둔다(macOS·Linux 0600). 아래 예시에서 UUID·장면 해시·경로를 실제 값으로 바꾼다. 설정은 어떤 두 실행기에 어떤 입력을 보낼지 지정하는 권한 경계다. 키를 명령줄에 직접 넘기지 않는다.

```json
{
  "origin": "http://127.0.0.1:4780",
  "devices": [
    {"pairFile": "/private/path/a.txt", "device": "첫 기기의 device.id"},
    {"pairFile": "/private/path/b.txt", "device": "두 번째 기기의 device.id"}
  ],
  "scene": "정원",
  "revision": "허용한 .blend 파일의 SHA-256 소문자 64자리"
}
```

```sh
WA_ADE_PAIR_CONFIG=/private/path/owners.json task test:ade:paired
```

- 키 없이 호출을 거부하는지, 등록한 ID·작업 여유·장면 해시·한도가 맞는지 먼저 확인한다. 일치한 두 실행기에만 seed 7341의 100,003개 표본을 네 구간으로 나눠 전송한다.
- 새 작업의 최초 응답을 버린 뒤 새 연결로 동일한 번호를 다시 보내고, 같은 번호에 다른 구간을 붙인 요청은 거부되는지 확인한다. 첫 프레임에서 의도적으로 다른 원본 버전을 요청한다. 원본 변경으로 확인된 실패만 다른 실행기에 올바른 버전으로 다시 배정한다. 기존 작업·키·파일은 건드리지 않는다.
- 해당 실행의 작업 기록 9건, 성공 8건, 원본 버전으로 인한 실패 1건과 네 PNG의 크기·해시, 표본 수·분석적 기댓값을 대조한다. 이력은 소유자별 전용 저장소에 남는다. 검사 결과는 `.analysis/canvas-ade/paired-*/result.json`에 쓴다. 물리 기기 두 대임을 ID만으로 증명할 수 없어 `physicalHostsVerified`는 항상 false다. 두 물리 장치와 장애·재접속 관찰 근거를 함께 남긴다.
- 같은 컴퓨터에서 격리해 연습할 때는 `WA_ADE_SCENE=/absolute/scene.blend WA_ADE_BLENDER=/absolute/blender task test:ade:paired -- --local`을 사용한다. 임시 루트는 연결 권한과 실행 이력이 들어 있는 개인 폴더다. 결과 JSON만 검토 후 공유한다.

