# Canvas ADE 구현 추적표

[기능별 구현과 검증 근거](acceptance.md) · [사용법과 실제 화면](ux.md) · [실기 인수 조건](devices.md)

[기획](README.md) · [분야별 체크리스트](domains.md) · [구현 메타프롬프트](implementation-prompt.md)

**모든 항목이 구현 목표다.** P0~P5는 ADE 내부 순서이며 루트 TODO의 기존 우선순위를 대체하지 않는다. 후속 사용자 결정에 따라 ADE 사용성과 UI·UX, 오브젝트 간 [채널과 SDK](channels.md), [실행 기기](devices.md)를 먼저 개발한다. Three.js + TypeScript 게임과 복수 엔진은 이 기능들을 검증하는 데모로 사용한다. 후반 단계 기능이 앞선 작업에 필요하면 해당 부분을 먼저 진행하고 남은 범위를 유지한다.

| 단계 | 목표 | 주요 항목 |
| --- | --- | --- |
| P0 | AI가 캔버스에서 작업 | C01·C02, 작업 상태·결과 연결, 게임 입력 자료 선택 |
| P1 | 실제 실행 | C03·C04·C07, 데이터 바인딩·파라미터, 게임 실행·관찰 |
| P2 | 실험·비교 | C05·C06·C09·X03, 밸런스 실험과 독립 평가 |
| P3 | 사용자 확장 | SDK·C08·X01·X02, 생성 도구·워크플로·앱 출력 |
| P4 | 전문 분야 | G → D·A·P·M·F, X04·X06, 게임 데모 전체 |
| P5 | 대규모 작업 | X05·C10·X07, 분산 실행·지식 그래프·마켓플레이스 |

## 2026-12-17 · 전체 템플릿 데이터 수정

- [x] [갤러리 11종](templates.md)의 사본에서 에이전트가 필요한 필드만 조회·변경하고 앱 재빌드 없이 결과를 확인한다. [실행 근거](evidence/template-edits.json)
- [ ] Windows 배포본과 두 사용자 동시 변경·재접속에서 원문 교체, 실행 상태, 변경 충돌을 확인한다.

## 2026-12-17 · Three.js 레벨 조명

[천문항 II 사용법](templates.md) · [실제 화면과 영상](../../screenshots/harbor-2026-12-17/README.md) · [실행 기록](implementation.md)

- [x] [화면별 원문](harbor-plugin.md)을 프로젝트에 복제하고 에이전트가 수정한 결과를 앱 재빌드 없이 실행·복원한다. 오프라인에서 원문을 다른 화면에 가져오고 기존 프로젝트에 수정한 화면만 저장되는지 확인한다.
- [ ] 수정본을 팀에서 동시에 편집할 때의 충돌과 권한 회수, 재접속 후 실행 대기와 연결 허용 상태를 서로 다른 사용자로 확인한다.
- [x] Windows와 macOS에서 새 레벨 조명에 같은 WebGL 2 렌더러를 사용한다. 기존 C++·Metal 오브젝트와 [예전 Studio](../../../examples/canvas-templates/Studio-Metal.wa), 편집한 작업 복사본은 보존한다.
- [x] 두 시점과 다섯 조절기를 연결하고 미리보기·직접 이동·전체 화면·자동 비행을 확인한다. 포커스 복귀, 동작 줄이기, 오프라인, WebGL 2 비활성화와 컨텍스트 손실·복구를 검사한다.
- [x] macOS의 Chromium·WebKit·Firefox와 개발용 Electron에서 두 시점의 밝기 변화를 측정한다. 웹의 두 사용자 입력과 실행 취소, 데스크톱의 새 프로필 복원과 기존 Metal 경로를 확인한다.
- [ ] 다음 macOS 패키지에서 새 레벨 조명과 기존 Metal 예제를 각각 열어 본다. 두 번째 프로필에서 개인 저장소 시간 초과가 반복되면 서버 요청과 시작 시각을 함께 수집한다.
- [ ] Windows x64 실기에서 `task build:services`와 `task build:web` 후 `task test:ade:solstice -- templates`를 실행한다. 그래픽 어댑터·ANGLE 백엔드와 제출률을 기록하고 portable ZIP을 풀어 실제 창에서 입력·재열기·전체 화면을 확인한다.

## 2026-12-16 · 직군별 캔버스

[사용법과 설계](templates.md) · [실행 기록](implementation.md) · [실제 화면](../../screenshots/canvas-roles-2026-12-16/README.md)

- [x] 개인 프로젝트와 팀 초안에서 게임 개발·기획·UI 개발용 작업을 각각 두 가지씩 제공한다. 빈 문서와 기존 예제 다섯 개를 보존한다.
- [x] 매번 새 오브젝트 ID로 캔버스 하나를 만들고 내부 참조·채널·시안 변형을 검증한다. 최초 화면 맞춤과 저장된 개인 시점 복구를 구분한다.
- [x] 게임 표와 속도·편집기·프레임 분석을 연결한다. 게임 본문에 조작 UI와 수치를 넣지 않는다. 레벨 두 시점의 실제 Metal 조명과 브라우저 정지 화면을 따로 검사한다.
- [x] 기획 입력 두 개로 일정·비용을 갱신하고 두 사용자 동시 변경 후 수렴을 확인한다. 밸런스 표로 기준과 세 조정안을 실행한다.
- [x] 공통 시안을 너비별·예약 단계별로 표시한다. 원본 편집, 오프라인 재열기, 매진·회차 변경·확정·뒤로·초기화를 검사한다.
- [x] [당시 Studio.wa](../../../examples/canvas-templates/Studio-Metal.wa)를 실제 데스크톱으로 생성하고 `task ade:templates`의 첫 실행과 재실행에서 원본 보존과 복사본 재사용을 대조한다.

범위는 위 여섯 템플릿과 명시한 경로다. 다른 ADE 항목과 기기별 미실행 인수는 기존 상태를 유지한다.

## macOS 네이티브 화면 실험

- [x] [천문항](solstice.md)을 정식 캔버스 오브젝트로 추가한다. C++ 지형·충돌, HDR 하늘과 대기 산란, 수면 반사와 조명 전환, 직접 조작과 비행을 실제 macOS 패키지에서 확인한다.
- [x] 탐색·조명·네 시점 캔버스가 있는 [예제 .wa](../../../examples/solstice/Solstice.wa)를 제공하고, CLI로 만든 세 채널과 별도 조명·메트릭, 카메라 네 개의 구도를 재시작 후 복원한다. 브라우저의 오프라인 미리보기와 렌더러 재시도도 따로 검사한다.
- [x] 천문항 프로젝트에서 [해상도별 세 회와 입력 144건](evidence/solstice-performance.json), [30분 비행과 해제](evidence/solstice-soak.json)를 실행했다. [잠금 중 표시 피드백](evidence/solstice-trace-locked.json)은 화면 표시율과 분리했다.
- [x] [독립 창과 실제 Electron 캔버스의 GPU 처리 비교](metal-canvas.md), 화면 대조, 이동·확대·축소, 네 개 동시 렌더링, 4K, 30분 메모리와 마우스·키보드 입력을 실측한다.
- [ ] 전면 창을 유지한 채 동일 해상도 순서로 표시 간격을 재측정한다. 잠금 중 기록한 GPU 완료·합성 피드백은 별도 보관한다.

## 공통 구현과 인수

**2026-12-15 사용자 후속 결정으로 ADE의 사용성과 UI·UX를 가장 먼저 인수한다.** 기능 개발이 우선이며 게임은 검증용 데모다. 공통 연결 조작 → SDK·API → 여러 분야의 재사용과 검증 순으로 진행한다. 기존 범위와 이력은 유지한다. [데이터 채널 계약](channels.md)

- [x] SDK 채널의 값 구독·이벤트·요청과 응답, 타입·버전·수명, 거부·중단·복구를 독립 모듈로 검사한다.
- [x] C03·07 별개 오브젝트의 채널 연결을 저장하고 권한 없는 구독·변경, 오래된 값, 재연결과 undo를 실제 앱에서 확인한다.
- [x] UX·G01~04·14 게임 화면에서 도구·메트릭·불필요한 안내를 제거하고 조작과 부드러운 움직임, 별도 계측·편집 연결을 재인수한다.

각 줄은 [본문의 같은 ID](README.md)에 명시한 모든 하위 동작을 포함한다. 아래는 대표 인수 기준이다.

- [x] C01 서로 다른 에이전트의 작업·문맥·권한·한도와 결과가 분리되고 중단·복구 상태가 일치한다.
- [x] C02 여섯 범위에서 기대한 문맥을 가져오며 권한 밖 파일과 다른 사용자의 비공개 자료는 제외한다.
- [x] C03 연결 여덟 종류의 의미와 네 예시 흐름을 확인하고 잘못된 입력·순환·중복 실행을 처리한다.
- [x] C04 13종 실행 오브젝트와 줌 네 단계에서 입력·상태·수명·자원 회수를 검증한다.
- [x] C05 여덟 대상의 분기와 매체별 비교, 부분 채택, 충돌, 원본 보존을 검증한다.
- [x] C06 과거 시점 탐색·단일 복원·새 분기 후 다른 작업자의 변경과 실패 근거가 남는다.
- [x] C07 실제 런타임과 관찰값을 대조하고 쓰기 반영·거부·연결 끊김을 확인한다.
- [x] C08 경험치 도구와 본문의 추가 도구를 생성·저장·공유·재실행하고 출력과 권한을 확인한다.
- [x] C09 분야별 검증기를 연결하고 의도적으로 실패한 결과와 미실행·사람 검토 대기를 구별한다.
- [x] C10 본문의 여섯 질문에 출처와 버전으로 답하고 변경 영향·미갱신 표시를 확인한다.
- [x] X01 전체 흐름과 부분 함수를 새 입력으로 반복 실행한다.
- [x] X02 일곱 결과물 형태를 내보내고 별도 대상 환경에서 동작을 확인한다.
- [x] X03 서로 격리한 병렬 결과를 공통 기준으로 비교하고 선택한 부분만 합친다.
- [x] X04 게임에서 공식까지 단계별 탐색 후 이전 선택·시점으로 복귀한다.
- [ ] X05 복수 실기에서 권한·작업 분배·장애·재접속·결과 회수와 중복 방지를 검증한다.
- [x] X06 API·게임·논문 문서에서 실제 결과와 원본 변경 후 재실행을 확인한다.
- [x] X07 아홉 배포 단위의 게시·설치·버전 변경·제거와 미설치 환경의 데이터 보존을 검증한다.
- [x] SDK 외부 제작자가 커스텀 오브젝트의 데이터·렌더링·편집·명령을 등록하고 공통 저장·권한·동기화·undo·복구를 통과한다.

## 분야와 통합 인수

- [x] GAME [G01~G17](domains.md) 및 [게임 데모 12단계](README.md)를 Three.js + TypeScript로 재현하고 복수 TS 게임 엔진의 실제 인수 근거를 별도로 남긴다.
- [ ] DOMAIN [D01~D11, A01~A09, P01~P07, M01~M12, F01~F05](domains.md)를 모두 인수한다.
- [x] LOCAL 로그인 없는 생성·편집·저장·재열기, 기존 폴더와 새 파일, 다중 캔버스, 원본·연결 파일 보존과 충돌 복구를 확인한다.
- [ ] UX 실제 React 화면에서 오브젝트별 선택·입력·상태·오류·키보드·줌과 개선 후 결과를 기록한다.
- [x] TEAM 두 사용자 동시 편집·수렴, 재접속·오프라인 복구, 사용자별 undo, 권한 변경·회수, 서버 재시작 후 복구를 확인한다.
- [x] HOST 외부 SaaS 없는 별도 환경의 설치·접속·편집·저장·백업·복원과 선택적 AI 연결을 검증한다.
- [ ] PLATFORM 웹·Electron 및 해당 OS·기기·외부 도구별 실제 실행과 미실행 범위를 구분하고 남은 실기 인수를 완료한다.

## 진행 기록 규칙

항목별로 하위 요구, 상태, 구현 위치, 테스트 명령·결과, 실제 환경·입력 버전, 증거 경로, 제한과 다음 작업을 기록한다. 미착수·진행·차단·인수 대기·완료를 구별한다. 한 항목 일부만 통과하면 하위 항목으로 분리하고 상위 체크를 열어 둔다. 기존 검증 기록은 재사용 판단의 근거로만 사용한다.

## 2026-12-15 실행 로그

[작업별 명세와 증거](implementation.md)에서 단계별 실행 경로·실패와 재개 지점을 관리한다. 상위 항목은 하위 동작 전부를 인수한 뒤 체크한다.

- P0 C01·C02·LOCAL 진행. [게임 기획·표 → 로컬 모델 → 별도 결과 → .wa 재열기](evidence/personal-agent.json). `task test:ade` 5개와 `WA_ADE_MODEL_PORT=18761 task test:ade:ui` 6개 검사 통과. [실행 경계와 후속 인수](implementation.md). 다음 P1 게임 빌드·입력.

- P1 C04·C07/G01~04·06·14~17 진행. [엔진별 인수와 해시](evidence/engines.json) · [계약·명령·원본·제한](implementation.md). 3개 실제 엔진에서 저장·재생까지 통과했다. 다음 P2 시드 실험과 C05·06·09·X03, C03 실행 그래프와 C04 나머지 도구.

- P2 C05·06·09, X03의 게임 경로 [실험·보존·재생·부분 채택·충돌 인수](evidence/simulation.json)를 확인했다. [구현과 판정 방식](implementation.md). 다른 매체와 검증 오브젝트, 에이전트별 위임을 이어간다.
- X03 부분 채택한 조합의 별도 [10,000회 재측정과 동일 셀 충돌 차단](evidence/partial-adoption.json) 완료. 분기 전체에 공통 적용되는 이력·비교를 구현 중이다.
- C05·06 [분기·CLI 편집·시점 복원](evidence/history.json) 진행. [기존 IDE와의 차이와 미실행](implementation.md). 다음 C03·C09 실행 그래프, 검증기와 X01 재사용.
- C03·X01 [네 실행 경로와 부분 함수 재사용](evidence/workflow.json), [구현·명령·제약](implementation.md). 3D 실제 렌더, 자동 분석 전후 검증과 재승인·재실행 인수가 남아 있다.
- SDK의 독립 패키지 [실행·해시](evidence/sdk-consumer.json), [구현과 제약](implementation.md), [외부 예제](../../../packages/ade-sdk/examples/consumer.ts). 독립 실행은 통과했고 실제 확장의 동시 협업과 배포판 인수는 별도다.
- C03·C07·UX [입력·연결·메트릭·재열기](evidence/channels.json) 통과. [독립 수치 대조와 수정](implementation.md). 다음은 사용자 확장의 승인·권한 회수와 별도 편집기다.
- SDK·C03·C07·X07 [외부 제작 오브젝트의 실제 설치·승인·변경·undo·재열기·비활성화 복구](evidence/extension.json) 통과. [실행 경계](implementation.md). 협업과 버전 전환 인수는 계속한다.
- UX·C04·C07 및 G01~04·16·17의 [실행 화면 분리·별도 도구·세 엔진 리플레이](evidence/scene-and-probes.json) 통과. [장면·편집·실측](implementation.md). 이후에도 데모를 공통 계약 검증에 쓴다.
- UX·C04 [네 가지 보기 단계와 키보드·검색·저장](evidence/zoom-interaction.json) 통과. [상태별 관찰](implementation.md). 개요의 작은 축과 수치 표시는 후속 조정한다.
- SDK·UX [패키지 편집 상태와 이중 프레임 Escape](evidence/extension-editing.json) 재인수. [기본 연결 회귀](evidence/channels-focus.json).
- C09·UX [17개 판정·근거·원본 변경·키보드 복귀·재열기](evidence/verification.json). [실행·미실행 구분](implementation.md). 형식 증명 및 실측 예산, 사람 평가를 이어간다.
- UX·C04 [개요의 눈금 간소화와 실행 종료 회귀](evidence/compact-zoom.json) 통과.
- SDK·UX [권한 회수와 재승인, 출력 분리](evidence/extension-multiplier.json) 및 [도구 SDK 패키지](evidence/sdk-tool.json) 통과.
- C08 [9종 생성·10인스턴스 재열기·적용·SDK 가져오기](evidence/generated-tools.json) 인수. [입력·검사·네트워크 공유 범위](implementation.md).
- C10 [질문 6개와 이전 위치로 복귀, 갱신·복원](evidence/intelligence.json) 통과. [검색 범위 및 제약](implementation.md). 다음은 실행 문서와 분야별 원본이다.
- C08·UX [결과 축·연결·재열기 회귀](evidence/tool-axes.json) 통과.
- UX·C03·C07 [빈 공간에서 양방향 생성·연결, 한 번의 undo, 재열기와 201개 좌표](evidence/wire-compose.json) 확인.
- X06 [Markdown과 함수·실제 API·플레이를 연결하고 원본 변경 뒤 갱신 및 재열기](evidence/living-documents.json) 통과. [시각 검토와 보완](implementation.md).
- X06 [조판·장면 가시성·실제 HTTP와 세 원본 변경 후 재실행](evidence/living-documents-fit.json) 인수.
- UX·C03·C07 [선택 없는 조절·취소·한 번의 undo](evidence/direct-slider.json), [연결 편집](evidence/channels-direct.json), [재연결 메뉴](evidence/compose-menu.json) 통과.
- X02 [일곱 형식별 별도 Chromium 인수·버전·전후 비교](evidence/application.json), [지원 조건과 실패 복구](implementation.md).
- X04·D04·D05·D07·D08·D11 [8단계 탐색·정확한 복귀와 4개 보기 동기화](evidence/model-views.json) 통과. D02·03·06은 형식·조명·모션·재질 흐름과 함께 기록한다.
- D01·D02·D06 [5개 형식의 원본·메시·모션·HDR와 재열기 확인](evidence/geometry.json).
- UX · C05·C06·C09·C10·X01 [포커스 이동 후 실제 편집·검증·부분 채택·재실행](implementation.md) 5개 생산 화면 회귀 통과. 다음 X07과 협업 권한 인수.
- X07 [9종 배포·갱신·제거와 복원](evidence/shelf.json), [독립 SDK 패키지](evidence/sdk-catalog.json) 인수. 실제 수신 거절 및 재승인 포함. 다음 TEAM·HOST와 SDK의 공동 편집 인수.
- TEAM · SDK · C03·07 [실제 2인 생산 웹](evidence/team-mac.json) 사용자별 undo·재접속·권한 강등과 회수·서버 재시작·새 저장소 백업 복원 통과. 다음 Linux HOST.
- HOST [Linux 셀프호스팅 2인·확장·장애 복구](evidence/team-linux.json) 통과. 같은 배포에서 선택적 사용자 AI 호출을 추가 검사한다.
- C01·02 [여섯 범위와 실제 시각 모델 입력](evidence/spatial-context.json) 통과. [저장소 재조회 수정](implementation.md). 팀원 프로젝트 및 응답자 권한을 이어서 검증한다.
- X01 [실제 Qwen 분석과 서로 다른 두 입력](evidence/analysis.json) 검증. [기존 부분 함수 경로](evidence/workflow.json)와 연계해 사용자 조작을 재검사한다.
- HOST·C02 [Linux 2인·선택 모델·작업자 일치·재시작·백업 복원](evidence/team-model.json)과 [여섯 범위](evidence/spatial-context.json) 통과.
- C03·X01 [4개 예시·실제 렌더·함수의 다른 입력](evidence/workflow-live.json) 및 [7단계 실제 분석의 반복](evidence/analysis.json) 통과. 다음 X03.
- X03 [실제 세 모델 병렬 처리](evidence/parallel.json)와 [실패 입력 재실행](evidence/parallel-retries.json). 스킬 격리 설치 및 모델 회귀는 [구현 기록](implementation.md) 참조. 다음 C05·C06.
- C05 [세 분기와 채택·충돌](evidence/branches.json), [복원](evidence/history-upstream.json), [실험](evidence/simulation.json). 공유 참조 정리는 [구현 기록](implementation.md) 참조. 다음 C06.
- C01·C06 [두 계정으로 독립 세션·단일 복원·실패 보존·분기·백업](evidence/team-time.json), [에이전트 경계](evidence/context-names.json) 통과. C08은 추가 8유형 팀 공유 확인 중. 다음 C10.
- C10 [기획과 구현·이유·가정·영향·유사도·미갱신 재검사](evidence/intelligence-scopes.json), [다른 캔버스 읽기와 이동](evidence/cross-canvas.json). 다음 C08·C04·M01.
- C08 [9가지 도구 2인 열기·수정·연결·권한·복원](evidence/team-tools.json)와 [개인 출력](evidence/generated-tools.json). UX 자동 생성 선 목록 개선. 다음 M01~M12.
- M01~08·10·12 [생산 Electron 첫 검산](evidence/math-study.json)과 [환경·입력](implementation.md). M09~11 및 편집 취소와 결과 재표시를 계속 확인한다.
- UX·M01~08·M12 [편집과 재현 재인수](evidence/math-edit.json), [변경 전 관찰·수정·환경](implementation.md). 다음 M09~11.
- M09·M10·C09 [실제 Lean 실행 및 별도 검증](evidence/math-proof.json). [구현과 외부 결과 신뢰 범위](implementation.md).
- M11 [두 PDF와 저장 인수](evidence/math-paper.json), [조건·표식 개선](implementation.md). 다음 P01~07.
- P01·02·06 [요구사항·세 가지 그래프·칸반·일정·결정과 재열기](evidence/product-plan.json). [구현과 수치 근거](implementation.md).
- P03·04·07 [시안 조작·관찰·발표·추적과 두 가지 불일치](evidence/product-trace.json). [검사 경계](implementation.md).
- P05 [실제 GET·Ajv 반례·SQLite 외래 키·재열기](evidence/product-data.json)로 P01~P07 인수. 다음 C04.
- M11·UX [가림을 줄인 주석과 확대 독서 재검사](evidence/paper-note.json).
- C04 · [SQLite 사본 편집](evidence/live-database.json)과 결과 열 연결, 별도 엔진 대조를 통과했다.
- C04 · [GLSL 렌더와 오류 복구](evidence/live-shader.json)를 측정했다.
- C04 · [HTTP 요청 취소·응답 발행](evidence/live-http.json)과 측정 연결을 확인했다.
- C04 · [터미널](evidence/live-terminal.json)은 네 배율에서 화면 수명과 로컬 프로세스를 분리했다.
- C04 · [기기 Chrome 웹 서비스](evidence/live-web-service.json)에서 편집 도구 한 줄, 프레임 회수와 세션 복귀를 확인했다.
- C04·PLATFORM · [macOS 외부 창 비지원 처리](evidence/live-window-mac.json)를 확인했다. 실제 Linux 실행을 별도 추적한다.
- C04·C07 [실제 X11 창](evidence/live-window-linux.json) 단일 등록·입력·캡처·회수와 레거시 창 이름 호환을 격리 Linux에서 검사했다.
- C03·C04·C07 [React 오브젝트](evidence/react-channels.json) 선택 도구와 독립 입력·메트릭, 실제 키보드 쓰기·허용 취소·수명 확인.
- C09 [검토 API와 UI](evidence/team-review.json) 두 격리 계정의 서로 다른 의견, 원문 보존, 개인별 undo·복구. 창작물 검토는 별개다.
- G14·C07·C09 [독립 프로파일러](evidence/profile.json) 실측·예산 실패/통과·보존·탐색 대조. [채널 SDK](channels.md)와 [정밀도 회귀](implementation.md).
- D03 [실시간 그래프 편집·GPU 대조](evidence/shader-graph.json). SDK에 스칼라 평가와 GLSL 변환을 추가했다.
- 공통 SDK 후속 [규칙 편집·상태/사건 채널](evidence/decisions.json)은 처리 조건과 실제 출력·호출 수를 함께 확인했다.
- G07~12 [연결 편집기](evidence/authoring.json)에서 입력·시각화·분기·리플레이·원본 검색과 참조를 확인했다.
- A02·A03 [레이어·마스크·벡터·픽셀과 재열기](evidence/drawings.json) 인수. 참조, 차이 보기와 원본 SHA-256도 대조했다.
- A04·A05 [시트·가이드·채널](evidence/art-style.json) 통과. [구현과 재현](implementation.md).
- X05·D09·D10·A07 [실행 기기 단위와 Blender·ComfyUI 실제 출력 대조](evidence/compute-tools.json). [환경과 한계](implementation.md).
- D09 [Blender 승인·분산 배정·검사·채택](evidence/devices.json)과 [원본 대조](evidence/compute-tools.json) 통과. X05·D10 [가상 Linux 강제 중단·재시작](evidence/linux-render.json)과 복수 실기를 구분한다.
- A01·A06·A07 [실제 이미지 생성·워크플로 회수·기준 재사용·재열기](evidence/generated-art.json)와 [초기 실패](evidence/art-palette-v1.json). [외부 도구와 미실행 사람 검토](implementation.md).
- X05·D10·C07 [macOS·Linux 작업 분할, 강제 중단과 재배정, 측정값 회수](evidence/cluster.json) 통과. 하나의 물리 호스트에서 분리한 두 OS다. 두 번째 등록 실기가 없어서 X05·D10은 유지한다. 다음 A08·09 / F04.
- A08·09·F04, C04 일부 [영상·파형·구간 편곡, 연결과 재열기](evidence/timeline.json) 인수. FFmpeg로 채택 전후와 재열기 음원을 다시 읽어 검증했다. 다음 C07·F01·02·03·05.
- C07·SDK [수신기 범위 힌트와 거부·복구](evidence/numeric-probes.json), [독립 설치](evidence/numeric-sdk.json), [실제 확장](evidence/numeric-extension.json), [세 엔진](evidence/numeric-engines.json) 통과. 다음 F05·C09.
- C09·F05 [6행 투영·기댓값 검사·독립 통계·변조와 재열기](evidence/data-reproduction.json) 통과. [이전 분야별 검증과 판정 구분](implementation.md). 다음 F01과 C04.
- UX [4개 도구와 4개 묶음의 키보드 탐색 · 검색창 고정](evidence/directory.json). [이전 화면과 개선 근거](implementation.md). C04와 도메인별 상태 점검 계속.
- F01·LOCAL [로컬 Git과 연결 파일의 변경안·격리 테스트·충돌·채택·복구](evidence/software.json) 통과. [범위](implementation.md). 일반 연결과 새 프로젝트·폴더의 화면 회귀를 계속한다.
- LOCAL [기존 폴더·새 프로젝트·연결 원본·CLI·이동과 복구](evidence/local-files.json)와 [변경안](evidence/software.json) 통과. [명령 및 환경](implementation.md). C04·F02·F03 인수 계속.
- F03 · C04 · C07 · F05 — 실험과 분석 노드, 파형·평균·시정수 연결. macOS arm64 생산 웹 `WA_ADE_SUITE=scenario task test:ade:ui`와 오프라인 Linux ngspice 충·방전 1,000시점 대조 [통과](evidence/circuit.json). 구현·실행 환경은 [기록](implementation.md) 참조. 다음 C04 · F02.
- C04 · UX — 배율 34% 오브젝트의 Enter 확대·이전 위치 이동, 정지 프레임·복귀, 미리보기와 입력 포커스 구분. macOS 생산 웹 `WA_ADE_SUITE=levels task test:ade:ui` [통과](evidence/levels.json). 다음 외부 창 · F02.
- C04 · TEAM · HOST — 13종 보기·편집·수명 [대조표](implementation.md), 실제 [Linux React 창](evidence/live-application.json)과 [두 사용자 셀프호스팅 재인수](evidence/team-linux-live.json). `task test:ade:x11` 및 `task test:ade:team` 통과. 물리 기기 인수와 별개다. 다음 F02 · UX.
- F02 · UX — 도면·공간 보기·수치 연결 및 설계 비교. `task test:ade`와 `WA_ADE_SUITE=architecture task test:ade:ui`에서 실제 SVG/GLB 역검사·저장 재열기 [통과](evidence/architecture.json). 다음 UX · GAME.
- C01·02·04·07 [구조화한 모델 응답과 채택·메트릭 공개](evidence/agent-outputs.json). [명령과 제한](channels.md), [충돌과 회귀](implementation.md). 다음은 파일 응답 비교와 GAME 통합.
- SDK·UX·A01 [이미지 응답에서 개별 아트로 연결](evidence/image-handoff.json). [설치와 실제 해시](evidence/sdk-image-reply.json), [방향키·비교·복구](implementation.md). 다음은 선택한 후보를 쓰는 연속 검사.
- UX·C03 [기존 배치 실패](evidence/paired-layout-before.json)와 [편집기·계측 위치 수정 및 개발 앱 재현](implementation.md). 다음은 같은 .wa 경로의 생산 번들과 전 도구별 입력 검사.
- UX [27종 첫 평가와 수정](implementation.md), [축소와 첫 포커스 실패 근거](evidence/ux-audit-before.json). 개발 화면 27종 재검사 통과. 생산 번들과 좁은 화면은 후속.
- GAME [같은 개인 .wa에서 12단계](evidence/linked-journey.json)와 [입력·대조 내역](implementation.md). 생산 웹과 Electron, 로컬 Qwen, 직접 제작한 세 시안 파일 재사용. 모델 적용과 코드 채택에는 명시적 검토를 거쳤다.
- UX·C04 27종 108개 화면 [생산 앱 검사](evidence/ux-27.json), [수정 전 실패](evidence/ux-audit-before.json)와 [범위](implementation.md). 다음 좁은 화면과 범위 선택.
- C05·06·UX [검색 후 선택 보존과 재열기](evidence/history-scope.json), [분기 충돌](evidence/history-hunks.json).
- X05·D10 [두 작업자의 접수 유실·버전 실패·중복 방지](evidence/paired-workers.json)와 [승인한 기기에서의 재현](devices.md). 물리 기기 한 대에서 실행했으며 두 번째 실기 인수는 남아 있다.
- SDK·C03·07·UX [독립 소비자 설치](evidence/sdk-activity.json), [연속 변화와 동작 줄이기](evidence/delivery-motion.json). 다음 연결선 옮기기.
- UX·C03 [한쪽씩 옮기기, 키보드, 취소, 재열기](evidence/rewire.json) 및 [동시 변경 단위 검사](implementation.md) 통과. 다음 실제 협업과 재승인.
- TEAM·C03 [실제 두 사용자에게 같은 연결 변경을 전파하고 이전 권한을 회수](evidence/team-rewire.json)했다. 복구 후 재승인까지 통과.
- UX · C01 · X01 · A01 — [390/1024/1440 화면 전환·23개 편집과 복귀](evidence/responsive.json), [개선 전 실패](evidence/narrow-before.json), [출처별 원본 대조와 비교용 썸네일](evidence/image-extent.json). 입력과 원문·서식·취소는 [실행 기록](implementation.md)에 분리했다. 다음은 창 크기 변경 중 입력과 다수 연결의 재표시다.
- UX · C01 · X01 — [작업 중 가로/세로 전환](evidence/rotation.json), 목표와 문서 모두 마지막 글자 앞에 이어 쓰고 같은 좌표로 복귀했다. 다음은 다수 연결 시험이다.
- C03 · UX — [301개 오브젝트·201개 연결](evidence/dense-canvas.json), [초기·중간·최종 측정](evidence/density-runs.json). 표시용 요소를 줄이면서 반대편 7.74와 저장·복원 값을 대조했다. 다음은 범용 도구에서 예제와 원본을 분리하는 흐름이다.
- D01 · D03 · C01 · C03 · UX — [원본 선택 전 무발행, 실제 파일과 명시적 예제](evidence/model-import.json) 통과. 원본이 없는 도구는 문맥·메시 값에서도 제외했다. 다음은 이미지와 공통 파일 동작 대조다.
- UX · A01 — [두 이미지 동시 드롭 거부, 단일 드롭과 직접 선택 비교](evidence/art-import.json) 통과. 다음은 두 검색 경로 통합과 키보드 인수다.
- LOCAL · TEAM · SDK — [전체 검사](evidence/check-import.json)·[11건 서버 통합](evidence/collaboration-e2e.json)·[프로젝트·이미지](evidence/file-regressions.json)·[SDK 설치](evidence/sdk-isolated.json). 파일 열기 변경까지 통과. 이후 검색·시안 경로는 별도 재검사한다.
- UX · [27종 생산 재검사](evidence/audit-production.json)와 [시안 선택·권한·입력 복구 4건](evidence/design-states-recovery.json)을 확인했다. 이전 타임아웃과 변경 전 원인도 함께 남겼다.
- UX · TEAM [실시간 viewer 전환과 검색](evidence/command-viewer.json)에서 동일 이유는 하나로 줄이고 각 행에 접근성 연결을 남겼다. Enter 후 문서 불변, 철회 후 서버·CLI 거부를 확인했다.
- UX · [버튼 옆에 고정된 추가 메뉴와 강제 색상](evidence/responsive-tools.json) 3개 크기와 스크롤·재열기·터치·포커스 복귀 통과.
- UX · TEAM [기존 시안과 협업 5개 테스트 파일 18/18](evidence/design-regression.json). 단일 사용자 전용 모달·입력 보존, 유효하지 않은 예시 거부, 실제 편집자에서 viewer로 변경 후 원본 보존을 포함한다.
- UX·C03·TEAM [390px 터치 취소와 5개 경로 원문 대조](evidence/touch-recovery.json). 데스크톱 Chromium 156의 터치 입력 에뮬레이션과 두 계정의 격리 서버 복구 통과.
- SDK·X07 [포커스 실패 조건](evidence/inspector-selection.json)과 [8회 전환](evidence/inspector-command.json), [6회 전환·아홉 확장 종류](evidence/catalog-final.json). CLI 수신과 창 내 연결 표시를 각각 확인한 뒤 권한별 입력과 재설치를 검사했다.
- UX·C04 [빠른 명령·추가 메뉴의 검색 결과 정렬, IME, 작업 위치 복귀](evidence/command-search.json). 검색되는 도구 26종, 결과용 기록 1종은 분리했다.
- UX·C03·C07 [가장자리 이동·포트 선택·취소·끝점 교체·재열기](evidence/edge-pan.json). [선택 대기로 실패한 첫 시도](evidence/reach-options-before.json)도 남겼다.
- UX·SDK·GAME [336020e1 생산 빌드의 14개 시나리오와 근거 확인](evidence/interaction-batch.json). [로컬 모델·매체·TS·세 개선안·재열기 연결](evidence/journey-current.json)에서 첫 승률 76.97%도 다시 확인했다.
- UX·TEAM [고대비 슬라이더의 실제 캡처 대조와 19단계 협업 검사](evidence/contrast-recovery.json). 배경과 구별되는 열 190/201, 390px 터치 취소, 세 화면 크기·23개 편집기와 복원 통과.
- C03·UX [호환되지만 순환이 생기는 연결의 후보 제거](evidence/cycle-picker.json). 직접 끌기, 키보드 경로, 원본 불변과 정상 변경을 인수했다. [초기 화면 밖 검사 오류](evidence/cycle-setup-before.json) 보존.
- UX·C04 [앱·운영체제 동작 설정을 독립적으로 전환](evidence/motion-preference.json). 연결과 값은 유지했고 장식용 움직임만 멈췄다.
- G01·03·06·15~17 [장치·OS별 대기 장면 정지, 세 엔진의 입력·메트릭·재열기 리플레이](evidence/playback-preference.json). 게임 화면 본문·전체 보기에 부가 UI 0.
- TEAM·HOST·C01·C04 [Linux 재빌드·두 사용자·복원](evidence/team-linux-recovery.json) 및 [X11 실입력·해제](evidence/window-linux-recovery.json) 재검사. 45a12cc9 기준 15건·5건 통과.
- C03·UX [입력이 없는 상류 카드의 안내 오류](evidence/rewire-issue-before.json)를 수정해 [연결 유지와 재열기](evidence/rewire-issue.json)를 확인했다. 다음 검사는 작은 화면의 최초 배치와 도구 숨기기다.
- UX·C03·04 [기본 도구 세 개, 도구 숨김과 복귀](evidence/quiet-workspace.json). 제품 웹 08136aaa에서 .wa 재열기와 실행 취소, 키보드 및 패널 복원 5건 통과. [초기 이력 가정 오류](evidence/quiet-history-before.json) 보존.
- C03·04·07·UX [첫 화면·터치·키보드·선 찾기·권한 36건](evidence/first-use.json) 통과. [잘림·가림·검색 우선순위 오류](evidence/first-use-before.json)를 수정했다. 웹 8b411ab0, [전체 검사](evidence/check-interaction.json)와 [협업 11건](evidence/collaboration-final.json). 다음은 큰 캔버스와 권한 변경 중 열린 메뉴다.
- C03·07·TEAM·SDK·UX [탐색·협업 14단계](evidence/navigator-and-grants.json). [닫아도 남은 숨은 행 505개](evidence/navigator-before.json)를 0개로 줄였다. 오프라인 및 권한 변경 도중 열린 검토 창과 값이 폐기된다.
- UX·C03·04 [템플릿 전후](evidence/template-preview.json)와 [기존 시안·발표 18건](evidence/design-integration.json), [독립 개인 프로젝트 20종](evidence/interaction-core.json)을 확인했다. [팀 창 회전 실패](evidence/rotation-panel-before.json)를 보존하고 `navigatorState.ts` 및 단위 검사 4건을 반영했다. [실행 조건과 다음 재검사](implementation.md).
- UX·TEAM·LOCAL·SDK [회전·실행 권한·복원 24단계](evidence/responsive-final.json), [브라우저 38건](evidence/controls-final.json), [개인 파일과 이미지](evidence/files-final.json), [SDK](evidence/sdk-final.json), [전체 검사](evidence/check-final.json) 통과. [실행 조건](implementation.md)에 빌드와 제외 항목을 명시했다. 다음은 중지된 창에서 채널이 만료되는 시점이다.

- C03·04·07·SDK. [만료와 명령 회귀 17건](evidence/timer-boundaries.json), [실행 복귀](evidence/profile-deferred.json), [Electron 21종](evidence/deadline-electron.json)을 대조했다. [코드·실패·실행 조건](implementation.md) 참조.
- C01·X07·TEAM. [확장을 포함한 브라우저 42건](evidence/controls-channels.json), [두 계정](evidence/team-deadlines.json), [별도 Linux 저장과 복구](evidence/team-linux-deadlines.json). 설치된 호스트는 기기 두 대 인수로 합산하지 않는다.
- UX·SDK·C03·07. [독립 설치](evidence/sdk-motion.json), [앱 설정과 OS 설정 조합 및 두 영상](evidence/motion-records.json), [확장 구독 취소](evidence/extension-motion.json), [공통 검사](evidence/check-motion.json). 새 템플릿과 기존 사용자 HTML의 경계는 [실행 기록](implementation.md) 참조.
- LOCAL·TEAM. [브라우저 입력과 이동](evidence/controls-motion.json), [네트워크 없이 두 차례 재열기](evidence/offline-motion.json), [두 계정 24단계](evidence/team-motion.json), [서버 복원 11건](evidence/collaboration-motion.json). C03·C04·C07의 [데이터 철회와 입력 취소 실패](evidence/gesture-red-green.json)는 [실행 기록](implementation.md) 참조.

### 2026-12-16 · C03·C04·C07·UX

콘텐츠 중심 보기, 즉시 조작과 이동, 보기 → 관련 연결선만 보기, 선택하지 않은 출력점에서 생성과 undo를 [독립 Chromium 3회로 검사](evidence/direct-manipulation.json)했다. [비교 화면](../../screenshots/canvas-ade-2026-12-16/README.md). 이어서 빈 공간 생성, 편집과 집중 전환, 터치·협업·Electron 경로를 확인한다.

### 2026-12-16 · UX 및 C03·C04·C07 진행

[생성·붙여넣기·템플릿](evidence/creation-entry.json)과 [확대·취소·직접 조작](evidence/focus-viewports.json)을 확인했다. 항목별 입력·구현·실패 원인은 [진행 기록](implementation.md), 크기별 결과는 [화면 자료](../../screenshots/canvas-ade-2026-12-16/README.md)에서 확인한다. 다음 검증은 선택 도구에서 값과 범위 일괄 변경·취소, 생성 입력의 오인식, Electron 재열기 및 기존 접근성·협업 회귀다.

### 2026-12-16 · 빈 캔버스부터 직접 조작과 복귀까지

- C03·04·07·UX. [숫자와 수식 인식](evidence/parsing-tests.json), [설정·이동 취소](evidence/compact-controls.json), [검색 후 편집과 원래 위치 복귀](evidence/opening-search.json), [키보드와 면적 복구](evidence/floor-semantic.json). [22초 영상](../../screenshots/canvas-ade-2026-12-16/connect.mp4).
- LOCAL·TEAM·SDK. [.wa 재열기](evidence/electron-direct-entry.json), [제품 웹 33건](evidence/browser-storage-entry.json), [두 사용자 24단계](evidence/team-compact.json), [빈 프로젝트에 SDK 설치](evidence/sdk-direct.json).
- UX·C01·G12·F02. [선택한 PNG 원본 재확인](evidence/original-image-roundtrip.json), [제한한 문맥](evidence/agent-inline.json), [실험실](evidence/simulation-inline.json). 다음 인수는 [27종 검사에서 발견한 평면도 이름 문제](evidence/floor-semantic-before.json)와 [코드 모델을 준비하기 전의 중단](evidence/coder-unavailable.json)을 현재 빌드에서 재검사하는 일이다. [단계별 실행 기록](implementation.md).
