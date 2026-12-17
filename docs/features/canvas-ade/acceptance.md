# Canvas ADE 인수 근거 찾기

[게임 개발자·기획자·UI 개발자용 캔버스](templates.md) · [웹과 데스크톱 화면](../../screenshots/canvas-roles-2026-12-16/README.md) · [두 Electron 프로필과 네이티브 화면 검사](evidence/studio-electron.json)

[작업 순서와 상태](TODO.md) · [세부 기능](domains.md) · [조작과 화면](ux.md) · [SDK 사용법](channels.md) · [실행 조건과 이력](implementation.md)

2026-12-16 KST. 우선순위는 캔버스 사용성, 데이터 연결과 확장 API, 이를 다른 분야에서 재사용하는 과정이다. 각 링크는 해당 실행의 입력과 결과다. 서로 다른 날짜나 빌드에서 얻은 측정값은 합산하지 않는다. 현재 남은 실기 조건은 아래 X05와 D10에 함께 해당한다.

## 데스크톱의 네이티브 렌더링

제품에서 열 수 있는 [천문항 · 3D 레벨](solstice.md)은 macOS용 C++·Metal 내장 오브젝트다. 예제 프로젝트에는 탐색, 조절기·메트릭 연결, 네 시점 비교용 캔버스가 있다. [앱을 다시 연 화면](../../screenshots/canvas-ade-2026-12-16/solstice-four.png), [직접 조작과 채널 검사](evidence/solstice-packaged.json), [독립 창과 Electron 비교](evidence/solstice-performance.json), [30분 실행](evidence/solstice-soak.json)을 각각 기록했다.

[macOS Metal과 Electron 캔버스 비교](metal-canvas.md)에서 독립 앱과 공유 텍스처의 프레임 완료, 표시, 입력, 장시간 메모리를 구분한다. 테스트 전용 경로이며 X11 창 캡처와 별개다.

## 빈 캔버스에서 바로 만들기

[실제 입력 영상](../../screenshots/canvas-ade-2026-12-16/connect.mp4) · [동작과 촬영 조건](evidence/connect-video.json) · [숫자·범위·붙여넣기](ux.md) · [캡처별 비교](../../screenshots/canvas-ade-2026-12-16/README.md)

빈 곳 두 번 누르기 → `0.5..4` → 다른 곳에서 `y = sin(a*x)` → 출력점을 그래프로 끌어 `a` 선택. 손을 놓기 전의 값과 그래프 경로, 두 번의 실행 취소로 값과 연결을 각각 복구하는 동작을 [브라우저에서 확인](evidence/browser-storage-entry.json)했다. [개인 .wa를 사용하는 Electron](evidence/electron-direct-entry.json)에서 숫자와 단위, 관련 선만 보기의 재열기를 확인했다.

## 처음 열고 조작하기

[주파수 → 함수 → 파형](../../screenshots/canvas-ade-2026-12-15/wave.mp4) · [반지름 → 원 → 넓이](../../screenshots/canvas-ade-2026-12-15/radius.mp4) · [두 영상의 실제 입력과 테스트 결과](evidence/motion-records.json)

1. 개인 프로젝트를 연다. [템플릿에서 오브젝트 연결](../../screenshots/canvas-ade-2026-12-15/template-phone.png)을 고르면 값을 직접 바꿀 수 있다. [첫 사용·선택·키보드·터치 38건](evidence/controls-final.json)에서 입력과 실행 취소를 확인했다.
2. [연결선 끝](../../screenshots/canvas-ade-2026-12-15/first-wire-390.png)을 옮기거나 빈 곳으로 끌어 새 수신기를 만든다. [연결 해제 없이 원본 교체](evidence/rewire-issue.json), [빈 곳에서 생성](evidence/wire-compose.json), [순환 거부](evidence/cycle-picker.json), [멀리 있는 대상까지 이동](evidence/edge-pan.json)을 검사했다.
3. [React 템플릿의 넓이 메트릭](../../screenshots/canvas-ade-2026-12-15/first-react-review.png)에서 데이터 전달을 방향별로 승인한다. 값 변경 권한은 독립적이다. [두 계정으로 승인·철회·재접속](evidence/responsive-final.json)을 확인했다.
4. [캔버스만 보기](../../screenshots/canvas-ade-2026-12-15/canvas-only.png)와 [게임 실행](../../screenshots/canvas-ade-2026-12-15/probe-values.png)을 구분한다. 전자는 작업 공간 전체에서 주변 도구를 감춘다. 후자는 별도 입력·메트릭과 함께 쓰는 실행 오브젝트다.
5. 개발자는 [설치한 SDK 예제](../../../packages/ade-sdk/examples/)에서 시작한다. [독립 소비자](evidence/sdk-isolated.json)와 [실제 편집·연결](evidence/extension-editing.json)을 함께 본다. 오브젝트의 위치나 표시 여부로 쓰기·외부 전송 권한을 얻지 않는다.

## 공통 기능과 확장

| ID | 동작을 확인한 근거 | 구현을 찾을 곳 |
| --- | --- | --- |
| C01·02 | [역할·한도·6개 문맥 범위와 제외](evidence/spatial-context.json), [같은 이름 구별](evidence/context-names.json), [구조화 응답과 수정 권한](evidence/agent-outputs.json), [CLI와 에이전트 재개](evidence/personal-agent.json) | [에이전트](../../../apps/web/src/ade/agent/) · [CLI](../../../crates/wa-cli/src/) |
| C03 | [여덟 가지 관계와 네 흐름](evidence/workflow-order.json), [연결과 명령](evidence/react-channels.json), [활동만 표시](evidence/delivery-motion.json) | [채널](../../../apps/web/src/ade/channels/) · [흐름](../../../apps/web/src/ade/workflow/) |
| C04 | [줌 전환과 입력 수명](evidence/levels.json), [HTTP](evidence/live-http.json), [터미널](evidence/live-terminal.json), [DB](evidence/live-database.json), [셰이더](evidence/live-shader.json), [Linux 실제 창](evidence/window-linux-recovery.json), [유형별 대조](implementation.md) | [실행 보기](../../../apps/web/src/ade/live/) · [실행 호스트](../../../apps/) |
| C05·06 | [8개 대상 분기](evidence/branches-refs.json), [선택한 부분만 적용](evidence/history-hunks.json), [다른 사람의 변경과 복원](evidence/team-time.json) | [버전과 변경 비교](../../../apps/web/src/ade/history/) |
| C07 | [독립 입력과 관찰값](evidence/numeric-probes.json), [명령만 별도 승인](evidence/inspector-command.json), [복귀 시 만료와 재개](evidence/profile-deferred.json), [두 사용자의 거부·회수](evidence/navigator-and-grants.json) | [채널 실행 상태](../../../apps/web/src/ade/channels/session.ts) |
| C08 | [저장된 정의로 다시 생성](evidence/generated-tools.json), [다른 편집자에게 전달·읽기 전용](evidence/team-tools.json) | [생성 도구](../../../apps/web/src/ade/generator/) |
| C09 | [입력 버전·고의 실패·중단·대기](evidence/verification.json), [두 검토자의 서로 다른 판단](evidence/team-review.json) | [검증](../../../apps/web/src/ade/verification/) |
| C10 | [여섯 질문과 연결 근거](evidence/intelligence-scopes.json), [프로젝트 안의 다른 캔버스](evidence/project-query.json) | [프로젝트 탐색](../../../apps/web/src/ade/intelligence/) |
| SDK | [패키지 설치](evidence/sdk-motion.json), [동작 설정 구독과 해제](evidence/extension-motion.json), [확장 생명주기와 데이터·명령](evidence/extension-catalog.json), [원본 유지와 권한](evidence/team-linux-recovery.json) | [공개 모듈과 예제](../../../packages/ade-sdk/README.md) |
| X01 | [다시 쓸 수 있는 흐름과 입력 교체](evidence/workflow-live.json), [독립 통계 대조·보고서](evidence/analysis.json) | [흐름](../../../apps/web/src/ade/workflow/) |
| X02 | [일곱 출력 형태와 외부 실행, 가져오는 변경의 검토](evidence/application.json) | [내보내기](../../../apps/web/src/ade/export/) |
| X03 | [격리한 병렬 요청과 결과 조합](evidence/parallel.json), [실패·재시도](evidence/parallel-retries.json) | [병렬 비교](../../../apps/web/src/ade/agent/) |
| X04 | [게임부터 수식까지 이동 후 원래 시점으로 복귀](evidence/model-views.json) | [3D 도구](../../../apps/web/src/ade/modeling/) |
| X05·D10 | [Mac과 Linux 컨테이너 분할](evidence/cluster.json), [접수 유실·재전송·프레임과 표본 회수](evidence/paired-workers.json). **복수 실기 대기** | [연결·복구 절차](devices.md) · [기기 호스트](../../../apps/compute-host/) |
| X06 | [API·게임·논문을 원본과 연결](evidence/living-documents-fit.json), [오래된 값과 재실행](evidence/living-documents.json) | [실행 문서](../../../apps/web/src/ade/documents/) |
| X07 | [게시·설치·갱신·제거·미설치와 변조](evidence/catalog-final.json), [SDK 소비자의 패키지 생성](evidence/sdk-catalog.json) | [9종 패키지](../../../apps/web/src/ade/marketplace/) |

## 전문 분야

| ID | 실제 입력과 판정 |
| --- | --- |
| G01~04·G06·G15~17 | [Three.js·Excalibur·Babylon.js](evidence/playback-preference.json)에서 실제 플레이, CSV와 장면 변경, 독립 메트릭, 재시작과 재생 위치를 비교했다. [12단계 데모](evidence/journey-current.json)는 사용자 작업 흐름의 통합 검사다. |
| G05·G13 | [시드가 같은 4회 × 1만 건과 실패 재생](evidence/trial-rules.json), [자동 입력과 검증 결과](evidence/verification.json), [원본 일부 채택](evidence/partial-adoption.json). |
| G07~12 | [상태 전이·행동·퀘스트·대화·배치·자산 참조와 재열기](evidence/authoring.json). |
| G14 | [게임과 분리한 프로파일러](evidence/profile.json). 실행 환경이 제공한 카운터만 판정에 쓴다. |
| D01·D06 | [GLB·glTF와 BIN·FBX·OBJ·USD, 애니메이션과 리타게팅](evidence/geometry.json), [드롭 오류와 원본 해시](evidence/model-import.json). |
| D02~05·D07~08·D11 | [조명·카메라·메시·관절·재질·절차 형상·보기 네 개](evidence/model-rules.json), [셰이더 그래프](evidence/shader-graph.json). |
| D09·D10 | [Blender 원본 대조](evidence/compute-tools.json), [Linux 렌더 중단·재시작](evidence/linux-render.json). D10의 복수 실기는 X05와 함께 열린다. |
| A01·A05~07 | [프로젝트 스타일](evidence/art-style.json), [ComfyUI와 SD 1.5 실제 생성](evidence/generated-art.json), [초기 팔레트 불일치](evidence/art-palette-v1.json). 수치 통과와 개별 작품의 사람 승인을 구별한다. |
| A02~04 | [원본·레이어·마스크·벡터·픽셀](evidence/drawings.json), [스프라이트와 캐릭터 시트](evidence/art-style.json). |
| A08·09·F04 | [영상 구간·오디오 파형·편곡·분기·동기 재생과 FFmpeg 대조](evidence/timeline.json). |
| P01·02·06 | [요구사항, 흐름, 작업 분배·의존성과 비용·일정](evidence/plan-revision.json). |
| P03·04·07 | [발표와 테스트, 화면·코드·검사·결정 간 추적](evidence/product-trace.json), [기존 시안·반응형 렌더러와 협업 18건](evidence/design-integration.json). |
| P05 | [실제 응답, API와 DB 변경](evidence/product-data.json), [구조도](evidence/product-plan.json). |
| M01~08·M12 | [기호 계산·함수·기하·코드·매개변수·행렬·확률](evidence/math-edit.json), [조건과 재실행](evidence/math-study.json). |
| M09·10 | [증명 그래프, 반례, Lean 4 검사와 미완성 구분](evidence/math-proof.json). |
| M11 | [PDF 두 개, 페이지 주석과 인용 탐색](evidence/paper-note.json). |
| F01 | [로컬 코드, Git, 컴파일·테스트 실패, 검토와 채택](evidence/software.json). |
| F02 | [도면에서 공간 모델로 전달·비교](evidence/architecture.json). |
| F03 | [회로와 파형, ngspice 기준값 1,000점 대조](evidence/circuit.json). |
| F05 | [원본 선택, 파생 자료, 검증과 보고서 재현](evidence/data-reproduction.json). |

## 검증 범위

- [실제 .wa 프로젝트](evidence/files-final.json)와 브라우저 개인 저장은 따로 인수한다. [두 사용자 협업](evidence/collaboration-final.json)과 [별도 Linux 환경의 백업·복구](evidence/team-linux-recovery.json)도 구별한다.
- [사람 검토 기능](evidence/team-review.json)은 다른 계정의 의견을 각각 보존한다. 생성된 그림의 최종 채택에는 작업자의 판단이 필요하다. 개발용 평가 계정의 판정으로 갈음하지 않는다.
- X05·D10과 통합 DOMAIN·PLATFORM은 물리적으로 다른 두 컴퓨터의 소유자 승인, 작업 분배, 장애 복구와 결과 회수 전까지 미완료다. [실기 실행 조건](devices.md)에 로컬 파일로만 지정하는 방법이 있다. Windows 실기와 실제 터치 기기의 확인은 웹 에뮬레이션 또는 컨테이너 검증과 분리한다.
