# Linux 설치에 호스트 브라우저·CLI로 접속한 화면

2026-10-21 14:19 KST의 [일반 bridge 설치 결과](../../design/evidence/2026-10-21-installation-ingress.json)에서 원본 PNG를 수정 없이 복사했다. [manifest](manifest.json)에 원본 경로·해상도·SHA-256을 보존한다. Mac 소유의 Docker Linux arm64 VM에 새 Compose project·data volume·loopback port 4796을 만들고, **macOS arm64에서 실행한 Chromium 156.0.8078.4 두 context**와 복사한 실제 Rust CLI를 연결했다.

| 화면 | 보이는 상태 |
| --- | --- |
| [Alice](bridge-alice.png) | UI로 가입·프로젝트/캔버스 생성·공유를 마친 관리자 계정. 두 사용자 본문 변경·호스트 CLI 메모·Linux 자체 서버 PNG와 저장/참여자 반영 표시 |
| [Bob](bridge-bob.png) | 독립 browser 저장소·별도 editor 계정에서 같은 문서와 CLI 변경·PNG를 읽은 상태 |
| [Linux TLS 설치 후](linux-tls-installed.png) | 폐쇄망의 별도 Linux Chromium에서 실제 HTTPS 로그인·두 계정 편집을 마친 상태. 검증 CA만 임시 NSS 프로필에 신뢰하고 sandbox·TLS 검증을 유지했다. |
| [1시간 뒤 새 volume 복원](linux-tls-restored.png) | 원래 브라우저 메모와 복원 뒤 만든 메모가 같은 문서에 남아 있다. 새 메모가 위에 겹쳐 보이며 속성 패널에는 복원한 원래 메모의 본문을 확인한 상태다. |

테스트 계정·문서·이미지이며 비밀번호·token을 화면에 표시하지 않았다. PNG는 실제 32×24 원본을 확대해 표시한다. 원본 바이트 일치·익명 접근 401·브라우저 디코드·공동 편집 수렴은 화면과 별도의 실행 assertion으로 확인했다. 기존 Pen 원본과 앞선 캡처는 덮어쓰지 않았다.

검증 제품은 source context `06202ed5…`에서 만든 Linux image `6006c99d…`이며 이후 제품 source를 포함하지 않는다. native CLI는 이 실행 시점 binary를 따로 복사·해시 기록해 프로토콜 1 호환 경로를 사용했다. 이는 기본 Compose의 호스트 접속 증거이며 폐쇄망·TLS·장시간 WSS는 별도 실행이다. 새 인간 운영자, 다른 물리 서버·WAN, 네이티브 앱 셸·IME까지 검증했다는 뜻은 아니다.

후속 [폐쇄망 1시간 TLS·복원 결과](../../design/evidence/2026-10-21-selfhost-one-hour.json)는 7단계를 모두 통과했다. 두 실제 TLS WebSocket의 측정 시간은 3,600,053.142ms, 양방향 round는 713회이며 예상 밖 종료·오류는 0이었다. 서버 정지·읽기 전용 archive·새 volume 복원 뒤 기존 두 계정과 실제 Linux Chromium이 다시 편집했다. 화면은 이 동작의 특정 상태이며 1시간 전체 연결 유지의 근거는 JSON과 원본 실행 로그다. Linux 검증용 Chromium image와 별도 고정 sandbox profile은 제품의 optional browser-host 서비스 전체 검증과 구분한다.
