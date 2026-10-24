# Rust 에이전트와 미디어 작업

2026-10-22의 [AgentPanel](../../apps/rust-desktop/src/agent_panel.rs)은 기존 모델·계정·CLI·Agent Skills·개인 미디어 도구를 Rust UI와 background API로 연결한다. 실제 모델/CLI/미디어 실행은 각 사용자의 Rust 기기 서비스가 소유하고 협업 서버는 개인 작업·제안·권한과 명시적 문서 적용을 검증한다. WorkAnything AI 구독·크레딧·토큰 중개료와 자동 유료 모델 전환은 없다. 제공자 자체 이용료·한도와 기기 연산 비용은 별개다.

앱의 에이전트/미디어 → 내 기기 연결에서 개인 JSON 프로필을 입력하거나 파일로 읽고 실행 대상·환경·요금을 확인해 등록한다. local-http/remote-http의 endpoint는 OpenAI 호환 **Chat completions 전체 URL**이다. 예를 들면 `http://127.0.0.1:8080/v1/chat/completions`를 사용한다. stdio와 미디어의 command·args·keyEnv·env·files는 기기에만 보관한다. API 키 값은 Agent 프로필에 저장하지 않고 해당 기기의 개인 환경변수에서 읽는다. 기존 CLI/플러그인 프로필의 기능·version·출력 계약도 그대로 사용한다.

프로필 등록은 `/runtime/workers/profile`에 `kind/profile/allowProcess/confirm`을 보내고 반환한 scope별 ID와 `configDigest`를 사용한다. 실행 시 선택한 run/job·프로필 지문·실행 위치를 다시 확인하고 `/runtime/workers`에 `confirm:true`로 전달한다. 실제 worker는 기존 Rust CLI를 재사용하며 실행 파일·symlink target/hash와 설정 일치를 검사한다. GET/DELETE worker와 DELETE profile로 종료·해제하고 앱/기기/계정/캔버스 scope가 바뀌면 소유한 worker·개인 프로필을 정리한다. 문서 수신·재접속·오브젝트 생성만으로 worker를 시작하지 않는다.

에이전트 작업은 선택한 오브젝트와 참조·변수·폰트 문맥을 서버 API로 미리 확인하고, 논리 이름의 텍스트 파일과 이미지 원본 전달을 직접 선택한다. 모델·모드·추론 수준·Skill·세션·역할과 대안 모델을 지정해 개인 작업을 준비한다. 두 모델의 실제 제안은 같은 대안 그룹에서 비교하며 자동 적용하지 않는다. 검토할 오브젝트 그룹을 선택해 diff/revision/previewHash를 확인하고, 명시적인 적용에만 기존 서버 CAS/권한/명령 계약을 사용한다. 사용량·개인 요율이 없으면 비용 미확인으로 표시하고 실제 수신한 단계·도구 이벤트와 오류를 구분한다. 개인·프로젝트 Skill의 등록과 조회·소유자 제거를 제공하며 프로젝트 공유는 기존 관리자 권한을 유지한다.

미디어는 도구가 지원하는 배경 제거·벡터화·생성을 선택하고 원본 이미지·크기·색상·프롬프트를 확인한다. 실제 결과를 인증된 bounded byte API로 개인 미리보기하고, 원본을 보존한 채 명시적 확인/CAS 뒤에만 새 이미지로 공유 문서에 게시한다. 사용자가 이미 쓰는 외부 생성 도구의 실제 파일 제출도 지원한다. 결과 파일 저장·중단·기기 worker 상태를 제공한다. viewer의 자기 기기 실행과 문서 게시 권한을 분리하며 최종 게시 권한은 서버가 검사한다.

[실제 두 로컬 모델·미디어 API 결과](evidence/2026-10-22-rust-agent-panel.json)는 별도 자체 authority와 비관리자 editor의 기기 서비스에서 Rust UI의 background API 코드를 실행했다. 기존 캐시 GGUF 두 개의 SHA256가 lock과 일치함을 확인한 뒤 별도 loopback 포트28089/28090에 자체 llama.cpp를 실행했다. 두 실제 Qwen 모델이 각각 두 오브젝트 그룹의 제안을 만들고, 한 그룹만 CAS 적용하여 다른 변경을 남겼다. 이어 실제 CPU vtracer가 고정한 worker 소스와 PNG 원본으로 SVG를 만들고 개인 byte 미리보기와 명시 게시를 통과했다. 실행은7.40초였고 자체 모델 프로세스만 종료했다. [앞선6.73초 결과](evidence/2026-10-22-rust-agent-panel-initial.json)도 덮어쓰지 않는다.

이 결과는 protocol mock을 실제 모델이라고 표시한 것이 아니다. 실제 GGUF 추론·Rust worker·vtracer와 새 API 경로의 검증이며, native 포인터·IME 조작, 모든 CLI 제공자의 계정·OS, 모든 미디어 엔진/사진의 품질 검증은 별도다. 기본 프로필의 `/v1` base endpoint 오류는 실제 실행에서 MODEL_FAILED로 확인한 뒤 전체 Chat completions URL로 수정했다. 실패 시 다른 모델로 바꾸지 않았고 실행 명령은 새 명시적 fixture에서 다시 수행했다. 원본 JSON에는 컴파일된 AgentPanel 소스 hash·모델 lock·통과 범위를 기록하며 비밀번호·token·개인 프로필 원문은 넣지 않는다.

`task rust:test -- agent_panel`은 네트워크 없는 단위를, `WA_NATIVE_MODEL_A=http://127.0.0.1:28089/v1 WA_NATIVE_MODEL_B=http://127.0.0.1:28090/v1 task verify:rust-agent-panel`은 명시한 두 실제 로컬 모델과 준비한 CPU 미디어 환경의 새 독립 검증을 수행한다. 모델 서비스는 `task agents:models:serve -- coder --port 28089`, `general --port 28090`으로 직접 시작하며 필요한 캐시가 없으면 별도 명시 설치가 필요하다. 검증 도구는 사용자 서버·기존 모델 서비스·개인 데이터를 사용하거나 종료하지 않는다.
