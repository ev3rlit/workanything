# Canvas ADE 실행 기록

[기능별 구현과 검증 근거](acceptance.md) · [사용법과 실제 화면](ux.md) · [실기 인수 조건](devices.md)

[추적표](TODO.md) · [분야별 인수](domains.md) · [제품 요구](README.md)

## 2026-12-17 · 전체 갤러리 사본을 CLI로 편집

[11종 예제](../../../examples/canvas-templates/Templates.wa) · [필드별 사용법](templates.md#에이전트로-11종-수정하기) · [화면](../../screenshots/template-edits-2026-12-17/README.md) · [프로필과 파일별 해시](evidence/template-edits.json)

- [조회와 변경](../../../crates/wa-cli/src/template.rs)은 기존 캔버스 조회 API와 공통 문서 명령을 쓴다. JSON Pointer로 지정한 필드만 교체하고 같은 대상의 변경을 합친다. 본문은 공통 UTF-16 변경 계산을 사용한다. 이전 revision, 잠긴 대상, 모호한 문자열 찾기, 타입 불일치와 부분 실패를 검사했다.
- [게임 초기값](../../../apps/web/src/ade/game/entry.ts)과 [실험 설정](../../../apps/web/src/ade/game/trialPlan.ts)을 프로젝트에 복제했다. 게임 개발 예제는 기존 연결 코드가 원문이다. 플레이 테스트와 밸런스 실험에는 규칙 함수 원문을 게임 데이터에 직접 넣었다. 화면·표·일정·HTML은 기존 문서 형식을 그대로 쓴다. 이전 사본은 새 필드가 없으면 기존 기본값으로 동작한다.
- `task test:ade:solstice -- templates`에서 macOS 개발용 Electron으로 앱의 갤러리 11종을 만들었다. 기본 상태를 따로 보관하고 각 작업 사본에서 [드라이런·저장·재조회](../../../scripts/dev/template-edits.mjs)를 수행했다. 새 프로필에서 두 게임과 React·HTML을 실행하고 비교 조건 3개와 기준을 40회씩 실행했다. 두 시안의 정본 수정이 각각 2개와 3개 화면에 반영됐다. 조명 수정본은 직접 실행할 때까지 대기했다. 일정 고정비는 재조회로 확인하고 화면에서는 인원 변경에 따른 작업일을 확인했다. 전환 중 Chromium의 GPU 오버레이 경고가 있었으며 검사에서 수집한 페이지 오류는 없었다.
- `task build:services`, `task build:web`, `task test:cli`(57건), `task lint:web`, `task test:web`(821건), `task test:web:e2e -- role-templates`(15건), `task skills:check`를 통과했다. 실행 검사는 외부 에이전트가 쓰는 CLI 명령으로 수행했다. 모델 호출, Windows 실기, 배포 패키지 및 모든 템플릿의 다인 동시 편집 인수는 포함하지 않았다.

## 2026-12-17 · 에이전트로 레벨 조명 수정

레벨 전용 코드 편집기와 미리보기 창을 제거했다. 기존 IDE와 다른 도구의 편집기를 유지했다. [CLI 절차](../../../skills/workanything/references/canvas-ade.md)는 최신 revision과 전체 data를 보존하는 `object patch`를 사용한다. 프로젝트에 직접 연결하지 못하는 경우 **더 보기**에서 원문 JSON을 주고받는다. 가져오기는 구문을 확인한 뒤 문서에 저장한다. 수정본의 실행과 채널 허용은 사용자에게 남는다.

[Electron 검사](../../../scripts/dev/solstice-e2e.mjs)는 작업 복사본에서 CLI로 전망대의 색조를 바꾼 뒤 나머지 데이터가 그대로인지 대조한다. [브라우저 검사](../../../apps/web/tests/level-source.e2e.ts)는 오프라인 파일 교환과 실행·정지·복원을 다룬다. 첫 검사에서 기본 소스로 복원하고 실행 취소하면 예전 실행 상태가 살아났다. 소스 교체나 삭제 시 해당 실행 권한을 해제하도록 수정하고 [회귀 검사](../../../apps/web/src/ade/levels/source.test.ts)를 추가했다.

수정 후 `task build:web`, `task lint:web`, `task test:web`(817개), `task skills:check`(Node 24 격리 설치), 프로덕션 웹의 `level-source` 오프라인 검사와 macOS의 `task test:ade:solstice -- templates`를 통과했다. [실제 실행 화면](../../screenshots/harbor-2026-12-17/templates-agent.png)과 [실행 기록](evidence/level-agent.json)은 마지막 Electron 검사에서 생성했다. 이 검사는 테스트용 프로젝트에서 외부 에이전트가 사용할 CLI 명령을 실행했다. 모델 호출, Windows 실기와 패키지 실행은 포함하지 않았다.

## 2026-12-17 · 프로젝트 안의 레벨 소스 (편집기 제거 전)

[원문 편집 방법](harbor-plugin.md) · [기본 프로젝트](../../../examples/canvas-templates/Studio-Source.wa) · [실제 화면](../../screenshots/harbor-2026-12-17/level-source-applied.png) · [예제 해시와 프로필별 결과](evidence/level-source.json)

- `task build:web`, `task lint:web`, `task test:web`(118개 파일, 816개 테스트), `task build:harbor-plugin`을 통과했다. 첫 프로덕션 검사에서 Vite의 모듈 목록에 빠진 변환 워커가 오프라인에서 로드되지 않았다. 오프라인 캐시 생성 시 워커 파일을 확인하고 포함하도록 수정했다. 재빌드한 `offline-shell.json`의 SHA-256은 `4908014b8f582d5b7fcec6115727115906140681a11dcc48be75b601a8248911`이다.
- 프로덕션 웹의 [소스 편집](../../../apps/web/tests/level-source.e2e.ts)과 [개인 확장](../../../apps/web/tests/harbor-plugin.e2e.ts) 검사 2건을 통과했다. 캐시 준비 후 네트워크를 끊고 캔버스를 생성했다. JSON·TypeScript 구문 오류, 미리보기, 두 화면의 픽셀 차이, 연결 허용, 재열기 후 실행 대기와 권한 초기화, 원본 복원과 실행 취소, 다른 화면에 원문을 가져와 실행하는 과정을 검사했다.
- `role-templates`의 조명 관련 검사 6건도 통과했다. 두 사용자가 각각 조절기 값을 바꾸는 흐름, 실행 취소, 오프라인 재진입, 카메라와 전체 화면, WebGL 2 미지원과 복구, 부동소수점 버퍼와 MSAA가 없는 조건 및 공유 컨텍스트 복구를 검사했다. 수정 원문의 동시 편집과 권한 회수 등 전체 협업 인수는 별도다.
- macOS 개발용 Electron에서 `task test:ade:solstice -- templates`로 생성한 프로젝트를 CLI로 읽었다. 두 화면 각각 파일 14개와 셰이더, 카메라, 설정 원문을 확인했다. 기본 상태의 예제 SHA-256은 `011e522e41de93a2cb9ec05d1a6ce9baafe1cadd229bf9066b16ebfc72612052`다. 별도 프로필에서 기존 `Studio.wa`의 작업 복사본을 열어 원문이 없는 두 시점 중 하나만 노출 0.6으로 수정했다. 다른 프로필에서 같은 파일을 열었을 때 수정한 화면만 실행을 기다렸다. 직접 실행한 뒤 두 화면이 동작했고 CLI에서 저장된 원문도 한 벌만 확인했다.
- 새 예제와 기존 `Studio.wa`, `Studio-Metal.wa`, `Solstice.wa` 각각의 복사본을 열어 Three.js와 Metal 경로를 구분했고 원본 해시가 유지됐다. `task test:ade:solstice`에서 기존 C++·Metal의 카메라와 조명, 메트릭, 재시작 복구도 통과했다. Windows 실기와 설치 배포본은 검사하지 않았다.

## 2026-12-17 · 천문항 II 플러그인 분리

[소스와 설치](harbor-plugin.md) · [실행 화면](../../screenshots/harbor-2026-12-17/plugin.png) · [빌드 해시와 프로젝트별 결과](evidence/harbor-plugin.json)

- `task build:harbor-plugin`으로 만든 JSON과 [브라우저 검사](../../../apps/web/tests/harbor-plugin.e2e.ts)가 같은 소스에서 만든 JSON이 바이트 단위로 일치했다. 실행 HTML은 Three.js와 MIT 고지를 포함해 592,795바이트였다. 웹 타입 검사·빌드와 단위 테스트 813개를 통과했다.
- 내장 렌더러 식별자를 바꾼 첫 시도에서 CLI 검색 자료와 입력 정의 비교가 실패했다. 기존 `three` 값과 입력 정의 순서를 유지했다. 별도 확장은 `plugin:org.workanything.harbor`로 등록된다.
- 개인 확장 테스트에서 파일 설치, 실제 픽셀과 카메라 전환, 황혼 입력의 허용과 철회, 오프라인 재열기, 비활성화와 복귀를 검사했다. 처음에 최근 항목 순서에 의존해 다른 캔버스를 연 경우가 있었다. 만든 캔버스의 이름으로 다시 열도록 수정하고 두 번 연속 통과했다. 브라우저 검사 18건 중 직군별 템플릿 15건이 첫 실행에서 통과했다. 서버 준비 전 접속이 거부된 천문항 검사 두 건과 수정한 개인 확장 검사를 묶어 같은 프로덕션 웹에서 다시 실행해 세 건 모두 통과했다.
- macOS의 개발용 Electron에서 JSON을 개인 확장으로 설치하고 새 `.wa`에 추가했다. 재시작 후 설치본이 다시 그려졌고 CLI가 입력 다섯 개를 찾았다. 미설치 프로필에서는 실행 프레임을 만들지 않았고 CLI로 읽은 오브젝트 종류·버전·시점이 같았다.
- `task test:ade:solstice -- templates`의 세 항목과 `task test:ade:solstice`의 아홉 항목을 통과했다. 기존 예제 세 개를 각각 새 프로필에서 복사본으로 열어 Three.js와 Metal 화면 수, 네이티브 프레임 이벤트, 원본과 복사본의 SHA-256을 대조했다. Windows 실기, 배포 앱, 설치용 JSON의 팀 서버 등록은 검사하지 않았다.

## 2026-12-17 · 게임 개발자의 Three.js 레벨 조명

[조작법](templates.md) · [천문항 II 영상과 캡처](../../screenshots/harbor-2026-12-17/README.md) · [실제 예제](../../../examples/canvas-templates/Studio.wa) · [생성 기록](evidence/studio-three.json) · [렌더링 측정값](evidence/harbor-render.json)

1. [새 템플릿](../../../apps/web/src/templates/workspaces.ts)만 두 오브젝트에 `renderer: "three"`를 넣는다. [표면](../../../apps/web/src/ade/Surface.tsx)과 [포트](../../../apps/web/src/ade/channels/contracts.ts)가 같은 값을 읽는다. 황혼·안개·구름·바람·등불 채널을 전망대와 다리에 각각 연결한다. 카메라 위치와 GPU 자원은 저장하지 않는다. 이전 [Studio-Metal.wa](../../../examples/canvas-templates/Studio-Metal.wa)는 12월 16일 생성한 원본과 SHA-256이 같다. 기존 팔레트와 [천문항](solstice.md)은 기존 경로로 열린다.
2. [장면](../../../packages/harbor-plugin/renderer.ts)은 이미 사용하는 Three.js로 작성했다. [천문대와 다리](../../../packages/harbor-plugin/observatory.ts), [해안과 범선](../../../packages/harbor-plugin/coast.ts)의 정적 표면을 합치고 움직이는 부품을 따로 둔다. [하늘과 바다](../../../packages/harbor-plugin/atmosphere.ts)에는 입체 구름, 달과 별, 평면 반사와 선체·해안선의 거품을 넣었다. [표면](../../../packages/harbor-plugin/surfaces.ts)의 금속과 석재, [후처리](../../../packages/harbor-plugin/grade.ts)의 접촉 음영·빛 번짐·톤 매핑을 조절했다. 외부 파일을 내려받거나 별도 실행 기기를 연결할 필요가 없다.
3. [렌더링 세션](../../../packages/harbor-plugin/session.ts)은 탭 안에서 WebGL 2 컨텍스트 한 개와 2048px 그림자 맵을 공유한다. 카메라마다 수면 반사를 다시 계산한다. 사용 중인 버퍼는 두 가지 크기까지 유지한다. 색과 깊이 버퍼가 함께 지원하는 MSAA 표본 수를 쓰고 부동소수점 렌더 타깃이 없으면 8비트로 전환한다. 느린 기기에서는 해상도를 낮춘다. 전체 화면에 가린 보기와 숨겨진 탭은 렌더링을 멈춘다. WebGL 2를 열 수 없을 때와 컨텍스트를 잃었을 때는 실제 장면에서 얻은 정지 화면에 복구 방법을 표시한다.
4. [바람 조절](../../../packages/harbor-plugin/light.ts) 시 변경 직전의 구름·깃발·물결 위치를 유지한다. 960×540에서 시간을 1,800초로 고정하고 풍속을 0.40에서 0.41로 한 칸 바꿨다. 이전에는 새 속도를 처음부터 적용해 RGB 채널의 평균 절대 차이가 12를 넘는 픽셀이 157,968개였다. 같은 입력의 두 시점이 이동량을 함께 누적하도록 바꾼 뒤 3,881개로 줄었다. 10초와 7,200초도 별도로 비교했다. 이 검사는 경과 시간을 지정한 렌더링이다.
5. Mac의 Apple M1 Max, macOS 26.2, Chromium 156.0.8078.4, ANGLE Metal에서 프로덕션 웹과 로컬 debug 서버를 실행했다. 별도 데이터 폴더와 빈 브라우저 저장소에서 개인 레벨 조명 캔버스 하나를 만들었다. 두 번째 참여자, 트래픽 부하, 인위적 지연이나 재접속은 없었다. 창은 1440×900이었다. 모드마다 1.9초 준비 후 5초간 대상 캔버스에 `drawImage`를 호출한 시각을 수집했다. 꽃·담쟁이·거품을 더하기 전 두 미리보기는 각각 약 29.99fps, 전체 화면은 60.01fps였다. 최종 미리보기 두 개는 960×540에서 각각 30.01fps, 편집 화면은 1600×900에서 60.09fps, 단독 전체 화면은 1920×1080에서 60.00fps였다. 전체 화면의 제출 간격 95백분위는 18.2ms였다. 이 수치는 합성 후 표시율이나 원격 입력 지연을 측정하지 않는다.
6. 전체 화면에서 P로 자동 비행을 시작하고 57.10초 동안 3,426프레임을 제출했다. 3.5초 간격으로 뽑은 16개 화면의 픽셀 서명이 모두 달랐다. 문서함으로 나간 뒤 약 1.8초에 첫 컨텍스트 해제를 확인했고, 다시 열어 새 컨텍스트 하나로 두 화면이 작동했다. 렌더러 단독으로 두 구도의 네 가지 광량을 검사했을 때 첫 그림자와 반사를 포함해 24~29회 그리기, 삼각형 702,846~743,773개, 지오메트리 11~14개, 텍스처 8개였다. 삼각형이 참고 상한 75만 개에 가까워 프레임마다 정적인 그림자를 갱신하지 않는다.
7. [브라우저 검사](../../../apps/web/tests/role-templates.e2e.ts)는 다섯 조절기와 픽셀 변화, 실행 취소, 독립 카메라, 전체 화면, 동작 줄이기, 오프라인 재열기를 다룬다. WebGL 2를 차단한 경우와 HDR·MSAA 기능을 숨긴 경우를 구분했다. `WEBGL_lose_context`로 컨텍스트를 잃은 뒤 재진입했다. [팀 검사](../../../apps/web/tests/role-templates-team.e2e.ts)는 두 사용자의 황혼·안개 동시 변경, 소유자의 변경만 취소하기, 편집자의 새로 고침을 확인했다. 협업 전체와 장치별 장애 복구 검사는 별도다.
8. Mac의 개발용 Electron 44.9.2에서 [여섯 작업을 직접 생성](../../../scripts/dev/solstice-e2e.mjs)하고 CLI로 다섯 입력과 연결 열 개를 대조했다. 기본값인 상태에서 앱을 닫아 배포용 Studio.wa를 복사했다. 작업본의 두 화면에서 낮의 평균 밝기 147·150과 밤의 60·68을 확인했다. 네이티브 프레임 이벤트는 없었다. 새 프로필에서 여섯 작업, 조명과 기획 변경이 복구됐다. `task ade:templates`를 두 번 실행해 전용 작업 복사본이 재사용되고 원본이 그대로인지 확인했다. Windows 실기, portable ZIP과 macOS 설치 패키지의 새 화면은 [후속 검증](TODO.md)에 남긴다.

9. 풍속 개선 뒤 같은 프로덕션 웹으로 `task test:ade:solstice -- templates`와 `task test:ade:solstice`를 다시 통과했다. 새 템플릿 검사 세 항목과 기존 네이티브 검사 아홉 항목을 구분했다. 저장소에 포함한 예제 세 개의 복사본도 각각 새 프로필에서 열었다. 새 Studio는 Three.js 화면 두 개와 네이티브 이벤트 0개, 이전 Studio와 Solstice는 각각 Metal 화면 두 개와 한 개가 확인됐다. 세 복사본 모두 닫은 뒤 SHA-256이 원본과 같았다.

**검사 범위**

`task lint:web`, `task build:web`, `task test:web`의 117개 파일·812개 테스트, `task desktop:test`의 77개 데스크톱 검사와 설치 정책 9개, `task test:web:e2e -- role-templates ade-solstice`의 17개 시나리오가 통과했다. 별도 브라우저 검사에서 동작 줄이기를 켜고 황혼에 Home과 End를 입력했다. 두 시점의 화면을 64×36으로 줄여 비교한 밝기는 WebKit 26.0에서 148·152 → 61·69, Firefox 146.0.1과 Chromium 156의 SwiftShader에서 147·151 → 61·68이었다. 세 브라우저 모두 이 Mac에서 실행했다.

**재실행 기록**

예제를 만드는 과정에서 두 번째 프로필이 개인 저장소를 읽을 때 `desktop:personal` 시간 초과가 한 차례 발생했다. 같은 빌드로 이어진 두 번의 검사에서 재현되지 않았으며 원인은 미확정이다. 기존 Metal 검사를 마치고 창을 닫을 때도 기본 편집 화면 밖의 개인 저장소 요청 거부가 한 번 기록됐다. 재실행에서는 나타나지 않았다. 개인 저장소의 접근 조건과 시간 제한은 변경하지 않았다.

다른 웹 빌드가 출력 디렉터리를 교체하던 중 별도 재검사에서 팀원 브라우저의 `GET /` 요청과 Electron 창이 404를 받았다. 웹 검사를 중단하고 해당 테스트 전용 Electron 프로세스를 종료했다. 웹은 같은 해시의 별도 복사본으로, Electron은 빌드 완료 이후 다시 검사했다. [생성 기록](evidence/studio-three.json)은 예제 파일과 초기 캡처를 만든 시점 기준이고 [렌더링 측정값](evidence/harbor-render.json)은 풍속 개선 후 기준이다.

## 2026-12-16 · 프로젝트 안에서 직군별 작업 시작

[여섯 템플릿 사용법](templates.md) · [화면 기록](../../screenshots/canvas-roles-2026-12-16/README.md) · [당시 프로젝트 파일](../../../examples/canvas-templates/Studio-Metal.wa)

1. 개인 생성과 팀 라디오 선택에서 [같은 목록](../../../apps/web/src/templates/Gallery.tsx)을 쓴다. 모바일 팀 생성 창의 저장 버튼이 목록을 가리는 문제를 재현했다. 이름과 하단 동작을 유지하고 목록만 스크롤하도록 수정했다. 키보드로 기존 다섯 예제까지 이동하고 Esc로 포커스를 복귀시켰다. 그림은 실제 게임 렌더와 직접 작성한 SVG다. 목록을 둘러보는 동안 iframe과 게임 캔버스는 생성되지 않는다.
2. [기존 채널·게임·기획 모델을 조합](../../../apps/web/src/templates/workspaces.ts)했다. 휴대폰의 세로 연결선이 수치를 통과하던 배치를 입력·출력별 두 열로 바꿨다. 실제 Three.js 이동, 별도 프레임 표본, 50회 조건의 네 실험 결과, 팀원 두 명의 동시 입력과 재접속 후 19일·668만 원을 확인했다. [UI 원본](../../../apps/web/src/templates/booking.ts)은 반응형 보기와 전환형 흐름 양쪽에 사용한다. 18시에서 15시로 바꾸고 확정한 뒤 뒤로 가기와 초기화를 검사했다.
3. 별도 프로필에 개인 카메라가 없어 Electron 오른쪽 화면이 약 78%, 다른 팀원에게는 작업일 오브젝트가 약 43%만 보였다. 문서 분류와 함께 템플릿 ID·버전을 저장하고 [첫 화면 맞춤](../../../apps/web/src/ade/opening.ts)을 실제 패널과 저장 뷰 복원 이후 한 번만 적용했다. 팀원이 처음 보는 다섯 오브젝트와 새 Electron 프로필의 두 조명 화면이 각각 99% 이상 노출됐다. 축소 직후 이동하면 120ms 저장 타이머가 취소되던 문제는 마지막 뷰 저장으로 고쳤다. 캔버스 전환·새로고침 후 83% 복구를 네 번 반복했다.
4. macOS 26.2 arm64, Electron 44.9.2에서 [프로덕션 웹과 실제 앱](../../../scripts/dev/solstice-e2e.mjs)으로 여섯 캔버스를 만들고 CLI로 각각 읽었다. 저장 직후의 [예제와 화면 해시](evidence/studio-electron.json)를 남겼다. 자동 검사가 마지막 시안을 연 직후 종료를 요청해 프로세스가 남은 한 회는 통과로 집계하지 않았다. 저장 완료를 확인하고 문서함으로 돌아온 뒤 종료하도록 고쳐 새 프로필로의 재열기와 정상 종료까지 확인했다. 원본에는 입력 변경 전의 기본값이 들어 있다. SQLite를 읽기 전용으로 열어 무결성과 프로젝트 1개, 문서 6개를 확인했다. `task ade:templates`를 두 번 실행해 파일 식별자와 SHA-256, 앱에 연결한 CLI의 여섯 캔버스 ID 및 조명 채널이 유지되는지 비교했다.
5. 브라우저의 정지 화면 두 장은 같은 [카메라](../../../apps/web/src/ade/solstice/camera.ts)를 사용해 Metal로 직접 렌더했다. `task ade:solstice:frame -- role-overlook-dusk.jpg 1600 900 4 -20.3 12.72 39 -4 10.4 -4 50 1.2 1`과 `task ade:solstice:frame -- role-bridge-dusk.jpg 1280 720 4 -9.9 9.97 33 6 14 1 59 1.2 1`을 사용했다. 브리지 없는 환경에서 두 장면의 황혼 입력과 실행 취소, 실시간 캔버스 미표시를 확인했다.

6. 승률 비교를 편집하는 동안 임시로 커진 패널이 결과 일부를 가린다. Esc 후 **모두 보기**를 누르면 원래 크기의 승률 그래프 오른쪽에 기록이 놓인다. 두 경계가 떨어져 있고 기록 전체가 보이는지 검사했다. 문서함으로 나가 새로고침한 뒤 같은 기록 ID와 네 조건의 승수·승률·평균 시간, 그래프를 대조했다.
7. 1440×900에서 녹화 중 시안 테스트의 마지막 버튼이 가려졌다. 두 템플릿에서 모두 기기 화면의 89.25%만 노출되는 것을 재현했다. [시안 뷰어](../../../apps/web/src/UiDesignViewer.tsx)가 도구 막대와 안쪽 여백을 뺀 실제 영역을 관찰해 배율을 조정하도록 했다. 시안의 기기 높이는 800px로 유지한다. 1440×900과 1024×960에서 기기 프레임과 완료 동작, 창 크기를 바꿔도 유지되는 선택 회차를 검사했다. 1024×620에서는 세로 스크롤로 마지막 버튼에 도달해 다음 회차를 고를 수 있다.
8. [기존 섹션 템플릿 검사](../../../apps/web/tests/decisions-templates.e2e.ts)가 예전 저장 문구와 항상 열려 있던 메뉴를 기다려 실패했다. 현재의 동기화 표시와 활성 캔버스를 확인하고 문서 메뉴, 레이어와 속성 패널을 열어 Enter로 본문에 들어간다. 기능 검토·API 설계·버그 재현의 원문과 참조를 두 계정에서 교차 검증했다.

테스트 소스는 [생성과 배치](../../../apps/web/src/templates/workspaces.test.ts), [개인·오프라인·시안](../../../apps/web/tests/role-templates.e2e.ts), [팀](../../../apps/web/tests/role-templates-team.e2e.ts)에서 확인할 수 있다. 이번 검사에는 Windows·Linux 데스크톱 실기, 실물 태블릿과 휴대폰, 설치 패키지 배포가 포함되지 않는다.

### 최종 검사

[빌드 식별자·검사별 결과·해시](evidence/studio-validation.json) · [30초 시연](../../screenshots/canvas-roles-2026-12-16/studio-tour.mp4)

| 범위 | 결과 |
| --- | --- |
| `task check` | Rust 403건 통과, 기본 제외 21건. 웹 115개 파일 804건, Electron 77건, 설치 절차 9건, 세 호스트 42건 통과. 빌드와 자체 문서 검사 통과. 팀 테스트 보강 뒤 `task fmt`와 `task lint`도 재실행했다. |
| `task e2e` | 임시 서버와 별도 저장소에서 11개 시나리오 통과. WebSocket 두 사용자 동시 편집, 재접속, 개별 undo, 권한 회수, 재시작과 백업 복원을 포함한다. |
| 최종 프로덕션 웹 | Chromium에서 직군별 캔버스 12건, 기존 ADE 46건, 섹션 템플릿과 탐색 5건을 함께 실행해 63건 통과. 건너뜀과 재시도 통과는 없다. 공통 시안의 CLI·발표·상태 전환 2건도 별도로 통과했다. 팀 검사에 작업일과 비용을 함께 대조하는 조건을 추가해 재실행했다. [재접속한 편집자 화면](../../screenshots/canvas-roles-2026-12-16/role-team-reopened.png)에 19일과 6,680,000원이 보인다. |
| 개발 서버 | 소스 모듈을 직접 불러오는 `personalPersistence.e2e.ts` 6건은 Vite에서 실행했다. 개인 문서·첨부·뷰포트 복구와 저장 실패 처리를 포함한다. |
| macOS Electron 44.9.2 | 예제 원본을 만든 뒤 최종 웹 빌드에서 `task test:ade:solstice -- templates`를 세 번 재실행했다. 세 번 모두 CLI 조회와 두 카메라의 밝기 변화, 새 프로필의 재열기까지 통과했다. 브라우저 검사와 동시에 실행한 한 회에서 Chromium GPU가 `Invalid mailbox`를 출력했다. 이후 단독으로 두 번 실행한 로그에는 나타나지 않았다. 원인은 미확정이다. |

최초 전체 검사에서 Rust `worker_stops_when_owning_desktop_pipe_closes_even_in_native_intrinsic`이 한 차례 시간 제한에 걸렸다. 코드와 제한을 그대로 두고 해당 테스트 파일과 두 차례 전체 재실행에서 통과했다. 웹 서버 준비 전에 시작해 접속이 거절된 시도와 소스 모듈 테스트를 프로덕션 서버에 보낸 시도는 위 통과 건수에 넣지 않았다. 마지막 웹 검사는 서버가 제공한 `offline-shell.json`과 빌드 파일의 SHA-256을 대조한 뒤 시작했다. 시연은 그 웹 앱에서 조작한 구간을 이어 붙인 영상이며, 인코딩 후 914프레임을 모두 디코딩했다.

## 2026-12-16 · 천문항 3D 레벨

1. [C++ 장면과 Metal 표현](solstice.md)을 카메라와 분리해 만들었다. 초기 시점과 걷기 경로를 대조해 계단과 천문대 입구의 충돌, 등대 문을 가리던 기단, 깃발과 등불의 세부 표현을 고쳤다. 메시 검사와 56초 비행 경로 3,360개 위치의 충돌 검사, 두 방향의 걷기와 다리 밑 통과가 성공했다.
2. macOS Electron의 공유 텍스처를 기존 ADE 오브젝트에 연결했다. 격리한 개인 .wa에서 팔레트 추가, 드래그·휠·걷기·자동 비행, 낮과 밤, 전체 화면과 Esc를 검사했다. 서버가 저장한 [세 캔버스 프로젝트](../../../examples/solstice/Solstice.wa)를 독립적으로 재실행했다. CLI로 연결한 숫자 포트 세 개와 마지막 조명값, 두 메트릭이 다시 동작했다.
3. 브라우저에는 Metal로 출력한 장면을 빌드 의존성으로 포함했다. 네트워크를 끄고 서비스 워커로 다시 열어 이미지 크기와 경로를 대조했다. 별도 모의 실패 검사에서 한 차례 재시도·정지 후 재진입 복구를 확인했다. 장치의 실제 GPU 고장을 유발하지 않았다. [사용법과 검증 조건](solstice.md)
4. [네 시점 비교](../../screenshots/canvas-ade-2026-12-16/solstice-four.png)를 위해 시작 시점만 저장하도록 했다. 서로 다른 네 개의 표면 ID를 실제 Metal 카메라 위치와 대조했다. 5번으로 상공에 올라가도 문서가 바뀌지 않았고, 프로세스를 새로 띄우자 언덕과 해협은 낮, 천문대와 등대는 밤으로 돌아왔다. [패키지 검사](evidence/solstice-packaged.json)에서는 프로젝트 무결성 검사와 별도로 선택·카메라·저장·재열기·연결 복원을 기록했다.
5. [시연 영상](../../screenshots/canvas-ade-2026-12-16/solstice.mp4)과 [처리 성능 세 회](evidence/solstice-performance.json)를 분리했다. 창과 앱 모두 목표는 60fps였다. Electron의 1080p 제출률 중앙값은 59.90fps, 4K는 59.13fps였다. 자동 입력 144건 모두 변경된 카메라 방향이 확인됐다. 최장 입력과 [잠금 중 합성 피드백](evidence/solstice-trace-locked.json)은 [측정 조건](solstice.md)에 따로 기록했다.
6. [최종 패키지 연속 실행](evidence/solstice-soak.json)에서 1,800.014초 동안 같은 1080p 오브젝트로 107,737프레임을 제출했다. 첫 1분 이후 116개 구간에서 네이티브 Metal 할당량은 모두 239.375MiB였다. 종료 후 유휴 해제를 확인했다. 이전 지형 버전의 30분 예비 실행과 합산하지 않았다.
7. `task check`, `task test:ade`, `task test:web:e2e -- ade-`와 `task e2e`를 통과했다. [회귀 검사](solstice.md#회귀-검사)에서 제품 패키지, 브라우저 정지 화면과 모의 오류, 문서 협업을 구분한다.
8. 첫 영상의 확대 구간에 357ms의 촬영 공백이 있어 캡처 부담을 낮추고 다시 촬영했다. [최종 영상의 원본 구간](evidence/solstice-video.json)에서 가장 긴 간격은 49.09ms다. 1,298프레임을 끝까지 디코딩해 0.16초 이상 화면 정지와 0.06초 이상 검은 구간이 없음을 확인했다. 마지막에는 서로 다른 시점과 조명의 네 장면을 동시에 담았다.
9. [개발 셸](evidence/solstice-dev.json)에서도 세 캔버스를 새로 만들고 앱 재시작 뒤 9개 검사를 통과했다. 예제 실행 명령으로 준비한 작업 파일이 원본과 일치했고 `wa canvas show`로 네 시점, `wa ade channels`로 조명·메트릭 세 연결을 확인했다. 최종 서명 앱의 파일과 영상 등 13개 산출물의 SHA-256을 측정 기록과 대조했다.

## 작업 기준과 실행 순서

2026-12-15 KST에 로컬 main `5c489ad`에서 시작했다. origin/main의 Windows 배포 관련 2개 변경은 병합하지 않았다. 기존 docs/README.md, docs/features/README.md 변경, 미추적 제품 설명·analytics·canvas-ade 원문을 보존한다. 기존 자료의 통과 기록을 이번 실행 결과로 합산하지 않는다.

| 순서 | 사용자가 수행할 작업과 원자료 | 구현 경계와 실패 시 동작 | 독립 판정 |
| --- | --- | --- | --- |
| P0 C01·02 | 개인 .wa에서 게임 기획 Markdown과 밸런스 표를 선택해 외부 도구로 전달하고 결과를 원본에 연결 | 공통 객체·Yjs·owner·CLI 사용. 위치와 공유 데이터는 위임 권한이 아니다. 명시적으로 허용한 내용만 전달하고 취소·만료·변경 후 결과는 자동 반영하지 않는다 | 실제 수신 JSON의 선택 밖 표식 부재, 모델 응답, 무로그인 재열기·CLI 대조 |
| P1 C03·04·07, G01~04·15~17 | 같은 표를 바꾸고 TS 게임 실행·입력·관찰·재연결 | 코드와 렌더러 수명 분리. 잘못된 표와 권한 회수 시 쓰기를 차단하고 원본을 유지한다 | TS 컴파일, 실제 게임 화면과 HUD·입력·상태·자원 해제 비교 |
| P2 C05·06·09, X03, G05·06·13·14 | 기준 버전에서 전투 1만 회와 세 개선안을 같은 조건으로 실행·검토·채택 | 독립 실행·조건 고정, 충돌 시 채택 보류. 실패와 기존 시도를 보존한다 | 시드·게임 입력 재생, 독립 통계, 취소·부분 채택·undo |
| P3 SDK·C08·X01·02 | 사용자 도구·워크플로를 저장하고 다른 입력과 환경에서 실행 | 권한 있는 명령과 격리 실행, 확장 없는 원본 보존 | 반복 실행·내보낸 결과 재실행·설치 해제 후 복원 |
| P4 G→D·A·P·M·F, X04·06 | 게임 제작 12단계와 분야별 원자료·파생 결과 연결 | 기기 자료와 비용을 명시 승인하고 미설치·실패·사람 검토를 구분 | 각 분야별 [인수 기준](domains.md)과 원본·실행 결과·재생 대조 |
| P5 X05·C10·X07 | 머신별 작업 배정, 출처·영향 조회와 확장 배포 | 다른 사용자의 기기 권한을 상속하지 않고 재연결·중복·버전 불일치를 처리 | 별도 머신과 저장소, 권한 회수·복구·미설치 환경 |
| 통합 | 기존 폴더·새 파일, 브라우저·Electron, 두 사용자와 별도 자체 설치 | 개인 원본을 변경하거나 자동 업로드하지 않는다 | task check, task e2e, UI와 실제 대상별 실행 결과를 분리 |

## 재사용 판단

- [기존 예제](../../../apps/web/public/ide-examples/threejs/src/main.js)는 [enemies.csv](../../../apps/web/public/ide-examples/threejs/data/enemies.csv) → Papa Parse 헤더·범위 검사 → 매 프레임 이동·접촉 [simulation.js](../../../apps/web/public/ide-examples/threejs/src/simulation.js) → [HUD](../../../apps/web/public/ide-examples/threejs/src/hud.js) 구조다. document.hidden 중단, ResizeObserver, context 손실 처리와 dispose를 확인했다. JS 정적 예제·독립 HUD는 보존하고 ADE는 TS 진입점과 공통 표의 행·열 ID를 사용한다.
- [문맥 조회](../../../crates/wa-core/src/context.rs)는 선택한 부모의 자식, 테마, IDE 의존성을 확장한다. 외부 전달은 검토한 목록을 상한으로 정하고 숨은 메타데이터·공동 의견·기기 바인딩을 자동 포함하지 않는다. [기존 CLI·권한](../../design/cli-and-agent.md) 및 [개인 프로젝트](../local-project-files/implementation.md)의 저장 owner를 재사용한다.
- [고정 checkout](../../../reference/README.md)의 FigCraft 594dc8c6cf50a03b6d88abce877794f286f759b9 crates/engine/src/lib.rs의 preview 분리, Desigma db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab crates/desigma-engine/src/edit.rs의 취소·batch undo, OpenPencil d155cd08c09cdb79f4c0a2c733dc5f9376765abd crates/op-ai-skills/src/lib.rs의 skill 조합·예산을 소스로 확인했다. 시도와 채택을 분리하고 한 번의 확정에 한 undo를 적용한다. 외부 코드 복사·실행은 하지 않았다.
- 현행 도구를 task --list, task doctor로 확인했다. macOS ARM64, Node 22.16.0, npm 10.9.2, Rust 1.88.0이다. 사용 가능한 모델과 장치 설정은 문서에 복사하지 않는다.

## 실행 결과

검사별 입력과 재현 명령을 아래에 누적한다.

### P0 · C01·C02, LOCAL 일부

- `crates/wa-core/src/ade.rs`의 오브젝트/영수증 계약, `crates/wa-cli/src/ade.rs`의 inspect·answer·local·attach, `apps/web/src/ade/agent/`의 범위 검토·요청·상태·결과·채택과 게임 템플릿을 연결했다. 사용자 owner가 검토한 결과를 기존 revision 조건으로 적용한다. 외부 프로세스에는 선택한 요청 JSON만 제공하고, 실행 연결 위치는 공유 문서에 저장하지 않는다. 일시정지와 중단은 결과 수신을 제어하며 임의 공급자의 프로세스 정지를 보증하지 않는다.
- `task test:ade` Rust 1개, 웹 4개 통과. `task build:services`, `task lint:web`, `task build:web` 성공. 이후 게임 코드는 이 빌드에 포함되지 않았다. `task agents:models:serve -- general --port 18761`로 사용자가 보유한 Qwen2.5 0.5B Q4_K_M을 로컬에 띄우고 `WA_ADE_MODEL_PORT=18761 task test:ade:ui` 실행. [6개 검사와 빌드·입력·화면 해시](evidence/personal-agent.json) 및 [화면](../../screenshots/canvas-ade-2026-12-15/README.md). 외부 .wa 경로 선택기는 임시 파일로 지정하고 Electron·서버·CLI·실제 모델·다운로드·앱 종료와 재시작은 실제 경로를 사용했다.
- 처음에는 편집 비활성 영역 더블 클릭, 입력 이름의 중복, 기본 세션에서 다운로드를 기다린 테스트가 실패했다. `scripts/dev/canvas-ade-e2e.mjs`에서 편집 대상과 role을 명확히 하고 현재 창의 실제 다운로드를 검사했다. 비공개 표식 누출·승인 밖 수정·일시정지 응답·중복 수신을 거부했다. 재열기 후 두 캔버스, 원본·결과·영수증을 대조했다. 모델은 목표 승률을 HP 비율로 잘못 읽었다. 전달 성공과 답변 품질을 구분하고 통계 판정에 해당 답을 사용하지 않는다.
- 다른 공급자의 실제 세션 제어, 권한 변경 중 수신, 렌더·파일 문맥, 여러 에이전트와 팀 경로의 종합 인수는 남아 있다. 다음은 P1 G15·G01~04, G16·17이다.

### P1 · C04·07, G01~04·G06·G14~17

**사용자 작업과 계약.** 달빛 정원 템플릿의 [src/main.ts](../../../apps/web/src/ade/game/entry.ts)와 [CSV·표](../../../apps/web/src/ade/template.ts)를 선택한다. [기존 TypeScript 언어 엔진](../../../apps/web/src/ideLanguageEngine.ts)으로 가상 프로젝트의 SHA-256 revision과 오류를 확인하고 [격리 컴파일](../../../apps/web/src/ade/compiler.ts) 후 별도 QuickJS Worker에서 main을 실행한다. 파일·네트워크·DOM 콜백은 없다. 스크립트 64 KiB, VM 메모리 8 MiB, 평가 250 ms, 비동기 전체 취소와 종료를 적용한다. 값과 타입·범위를 검사하고 seed와 [규칙](../../../apps/web/src/ade/game/garden.ts)을 30 Hz로 진행한다. 외부 라이브러리 임의 import와 네이티브 빌드 실행은 이 진입점에서 지원하지 않는다.

**엔진 선정.** package-lock.json에 고정했다. 각 배포본의 license, npm 게시 정보와 아래 원본을 확인했다. 앱에서 쓰는 기능만 동적으로 불러오며 [고지](../../../apps/web/public/notices/)를 빌드에 포함한다. 숫자는 패키지 압축 해제 크기와 첫 production Vite 청크 크기이며 설치 비용·FPS와 별개다.

| 구현 및 원본 | 라이선스·게시·크기 | 실행 방식과 차이 |
| --- | --- | --- |
| [Three.js 0.186.1](https://threejs.org/docs/pages/WebGLRenderer.html) · [직접 렌더러](../../../apps/web/src/ade/game/threeView.ts) | MIT · 2026-10-30 · 20,443,256 B · 584 kB | 기존 예제 버전. 직교 카메라, 인스턴스 정원, 뼈대·옷·잎·파동, 실제 draw와 삼각형 수 |
| [Excalibur 1.0.1 TS](https://github.com/excaliburjs/Excalibur/blob/704426c7af38ec6831b1417af7c1e6396e9b6f06/src/engine/engine.ts) · [2D](../../../apps/web/src/ade/game/excaliburView.ts) | BSD-2-Clause · 2026-11-13 · 5,319,051 B · 578 kB | 2D Actor/Scene·입력 한정·Engine.start 후 수동 clock.step으로 실제 ECS 갱신과 draw를 진행한다. 3D 삼각형 수 없음. dispose의 입력·화면·그래픽 정리 확인 |
| [Babylon.js 9.39.0 TS](https://github.com/BabylonJS/Babylon.js/blob/master/packages/dev/core/src/Engines/engine.ts) · [3D](../../../apps/web/src/ade/game/babylonView.ts) | Apache-2.0 · 2026-12-08 · 75,380,944 B · 1,127 kB | 설치본 Engines/engine.pure.js.map의 dev/core/src/Engines/engine.pure.ts 원문과 dispose 대조. 개별 모듈로 Engine·Scene·Camera·Mesh·조명과 활성 인덱스 사용 |

**인수.** macOS ARM64, Node 22.16.0, Electron 44.9.2, TS 앱 7.0.2 및 격리 서비스 6.0.3. `task lint:web`, `task build:web`, `task test:ade` Rust 1 + 웹 9, `WA_ADE_SUITE=game task test:ade:ui` [7개 검사와 입력·출력·측정치](evidence/engines.json) 통과. [화면](../../screenshots/canvas-ade-2026-12-15/README.md). 세 엔진에 실제 방향키·2·Space를 보냈다. 정지 tick 고정 중 원본 표 HP를 순서대로 1200→1210→1220→1230 변경했고 런타임도 각각 +10이었다. 씬 메아리 선택, 재개, 기록, 종료 후 canvas 제거, 새 실행, 앱 종료와 .wa 재열기 후 각각 36·43·39 tick의 HP와 x·z를 검증했다. 테스트는 위치 이동에 기존 reveal 이벤트를 쓰고 이후 조작에 Playwright 입력을 사용한다. CPU는 JS 갱신과 렌더 제출, GPU는 EXT_disjoint_timer_query_webgl2, 메모리는 JS 힙 전체다. 구간 평균과 짧은 샘플이며 기기 비교 벤치마크가 아니다.

**실패와 후속.** 가상 프로젝트 revision 형식과 TS2591 오류 기대치, 엔진의 isVisible·타입 오류를 수정했다. 실행/재생 경로의 코드와 테스트는 [game/](../../../apps/web/src/ade/game/) 및 [ade-game-e2e](../../../scripts/dev/ade-game-e2e.mjs)다. [실행기](../../../apps/web/src/ade/game/runtime.ts)는 숨김과 편집 해제 시 중단하고 복귀 시 자동 입력을 보내지 않는다. 브라우저 그래픽 손실·권한 회수와 실제 자원 해제의 추가 검사, G07~12 편집과 적용, 프로파일러 부하 진단이 남아 있다. 다음은 P2의 실제 실험실과 분기 비교다.

### 데모 2~4 · A01·A06·D05 원자료

내장 이미지 생성기로 [세 프롬프트](../../../apps/web/src/ade/game/concepts.ts)를 별도 호출했다. [새싹](../../../apps/web/public/ade/lumi-sprout.png) 18045f50, [등불](../../../apps/web/public/ade/lumi-lantern.png) 014dcfd3, [나방](../../../apps/web/public/ade/lumi-moth.png) 312867b7. 색과 장식, 검은 얼굴·발광 눈·두 등신·후드 실루엣을 확인하고 [직접 구성한 저폴리 모델](../../../apps/web/src/ade/game/lumi.ts)에 반영했다. 기본 새싹은 구현자가 정한 비교 기준이고 사람 채택은 대기다. 원화의 자수와 질감 전체를 스캔한 모델은 아니다.

### P2 · G05·06·13, C05·06·09 및 X03의 게임 경로

[실험실](../../../apps/web/src/ade/game/Simulation.tsx)에서 기준 버전과 시드 7341을 고정했다. [전투](../../../apps/web/src/ade/game/trials.ts)는 가장 가까운 별빛부터 수집하는 규칙 기반 플레이어다. 대화 보너스 없이 30 Hz, 최대 60초, xorshift32 난수, i번째 시드는 `1 + (7340 + i × 2654435761) mod 4294967295`다. [독립 Worker 4개와 채택](../../../apps/web/src/ade/game/experiment.ts)은 각각 구조화 복제한 입력과 자체 상태를 쓰고 활성 구간이 겹쳤다. 생성 모델의 평가를 승패로 쓰지 않는다.

`task lint:web`, `task build:web`, `WA_ADE_SUITE=simulation task test:ade:ui` macOS ARM64 Electron 44.9.2 성공. [원본 데이터와 빌드 식별](evidence/simulation.json) · [설정·비교·실패·선택](../../screenshots/canvas-ade-2026-12-15/README.md). [검증기](../../../scripts/dev/ade-simulation-e2e.mjs)는 순수 게임 step과 입력 정책만 재사용해 Node에서 BigInt 시드·승패·HP 분포·시간 분포·평균·중앙값·p95와 첫 실패 최대 16개를 다시 집계했다. 별도 게임 규칙 구현의 정확성 증명은 아니다.

| 실험 | HP, ATK, DEF, 속도 | 승리/10,000 | 평균 시간 | 결과 식별값 |
| --- | --- | --- | --- | --- |
| 기준 | 1200, 150, 80, 3.20 | 7,201 | 7.884 s | 2913192963 |
| A | 1230, 150, 80, 3.20 | 7,714 | 7.917 s | 3244280551 |
| B | 1200, 150, 85, 3.20 | 7,783 | 7.920 s | 1758328247 |
| C | 1200, 154, 80, 3.40 | 7,410 | 7.664 s | 3686386145 |

기준 승률의 Wilson 95% 구간은 71.12~72.88%였다. 최초 실패 seed 1013911568의 245 tick 중 종료 2초 전부터 재생해 HP 0을 확인했다. 기준 1만 회 재실행 일치, 10만 회 실행 중단 시 원본 유지, C의 ATK만 채택한 이유와 undo·redo, .wa 재열기 후 기존 실험 보존·재실행, 동일 셀 충돌 거부와 채택 값 복원을 확인했다. C 전체 승률은 부분 채택의 측정치와 분리한다. 최초 비교 이후 부분 채택 직전의 별도 재측정 코드를 추가했다.

다음 작업은 코드·디자인·모델·가설·기획·프롬프트·캔버스까지의 버전 선택과 분기, 공통 검증기 및 연결의 취소·중복·형식 검증이다. 실험별 화면 판정과 실제 사용자 검토는 별도다.

**부분 채택 재측정.** 수정 후 같은 명령으로 다시 통과했다. [전체 실행·부분 채택 검증](evidence/partial-adoption.json)에서 ATK 154, 속도 3.20 조합은 7,878승/10,000회, Wilson 95% 구간 77.97~79.57%, 평균 7.768 s, 식별값 3611191392다. C 전체와 다른 측정이며 독립 집계도 일치했다. 실제 사용자의 밸런스 채택을 대신하지 않도록 임시 .wa에서 원본으로 복원했다.

### P2 · C05·06의 보존·분기·부분 채택

- [시점 저장](../../../apps/web/src/ade/history/snapshots.ts)은 선택 또는 캔버스를 읽고 비공개·숨김·기기 파일·버전 관리용 오브젝트를 제외한다. 첫 정책은 일반 공유 문서 안의 명시적 시점, 280 KB 초과 시 기존 첨부 owner를 사용하는 최대 16 MiB의 JSON이다. 읽을 때 바이트와 SHA-256을 대조한다. 시점 자체는 다른 기록 안에 재귀 복사하지 않는다. 게임을 분기하면 표와 진입점, 모델이 함께 새 ID로 바뀐다.
- [비교와 적용](../../../apps/web/src/ade/history/merge.ts)은 BSD-3-Clause diff 9.0.0으로 본문 묶음을 계산하고, 속성은 보호 필드를 제외하고 비교한다. 충돌 시 자동 적용하지 않는다. 원본과 제안이 검토 중 바뀌지 않았는지 다시 확인하고 한 개 Yjs 거래로 적용하며 직전 상태를 복원 시점으로 남긴다. [기존 가져오기](../../../apps/web/src/importExport.ts)와 문서 변경 추적을 재사용한다.
- `task test:ade` Rust 1개, 웹 12개 통과. 5개 분기, 해시 변조, 동료 변경과 동일 부분 충돌, 검토 메타데이터 보존을 단위 검사했다. `task lint:web`, `task build:web`, `WA_ADE_SUITE=history task test:ade:ui` 통과. [macOS ARM64 Electron 44.9.2 인수](evidence/history.json) · [화면](../../screenshots/canvas-ade-2026-12-15/README.md). 독립 CLI가 분기 규칙 2.25→2.6과 원본 앞줄을 수정한 뒤 UI에서 분기 취소·재개·한 묶음 채택·undo·redo를 실행했다. 재열기 후 코드만 복원해 CLI의 후속 줄과 분기를 유지했다. 전체 시점에는 18개 항목이 있었다. 이는 같은 owner 경로의 검사다. 별도 사용자 수렴, 큰 첨부, 각 매체와 비교 화면 검사는 남아 있다.

### P2·P3 · C03과 X01의 실행 경로

- [단계 정의와 연결](../../../apps/web/src/ade/workflow/graph.ts), [입력 잠금과 실행](../../../apps/web/src/ade/workflow/run.ts), [저장과 부분 함수](../../../apps/web/src/ade/workflow/store.ts). 검토한 입력·실행 계획·승인 응답의 SHA-256을 시작 전에 다시 계산하고 의존 단계를 한 번씩 순서대로 실행한다. 참고와 파생선은 실행하지 않는다. 실패한 선행 작업·불충족 조건은 건너뛰며 중단·실패 자료도 남긴다. 데이터베이스의 게시된 열과 행만 사용한다. 수식은 기존 Node 및 웹 환경과 호환되는 Apache-2.0 mathjs 15.3.0의 number 빌드와 허용된 스칼라 구문만 사용한다. [구문 제한](../../../apps/web/src/ade/math/expression.ts).
- `task test:ade` Rust 1개와 웹 16개 통과. 여덟 관계, 실행 순환·중복·오류·취소 전파, 비공개 자료와 숫자 오류, 응답과 원본의 버전 불일치 거부를 포함한다. `task build:web`, `WA_ADE_SUITE=workflow task test:ade:ui` 통과. [Electron 44.9.2 · Node 22.16 · TS 6.0.3](evidence/workflow.json) · [화면](../../screenshots/canvas-ade-2026-12-15/README.md). CSV HP 1200·980에 1.1을 곱해 그래프를 확인했다. 중복은 거절하고 명시적 재실행만 허용했다. 구간을 함수로 저장하고 실제 메모리 SQLite 조회값 100·200·600으로 바꾸면 110·220·660이다. 재열기 후 원래 표에도 재사용했다. 검증 통과한 통계 보고서 파일을 원문과 대조했다.
- 두 에이전트의 독립 요청을 동시에 열고 Codex가 작성한 응답 본문을 CLI 검토·승인 경로로 전달했다. 개발 결과의 TS 테스트(빛 세 개와 HP, 종료 조건)는 실제 QuickJS에서 true, 분석 결과는 평균 300을 포함한 별도 Markdown이다. 이 과정은 무인 모델 호출 또는 예산 정산 검증이 아니다. 세 번째 시안으로 모델과 뷰어 설정까지 생성했으며 렌더는 D에서 인수한다. 첫 Electron 자동화에서 끝 선택 상자를 못 찾은 문제를 올바른 콤보박스 역할 조회로 고쳤다. 다음은 독립 검증 오브젝트, 분석을 포함한 전체 흐름의 새 입력 재승인이다.

## 재사용할 수 있는 오브젝트 SDK와 공통 연결

작업 단위는 화면에 정보 패널을 덧붙이지 않고 배율 오브젝트를 따로 만들어 입력을 구독하고 이력과 권한 경계를 유지하는 것이다. [계약·삽입·재실행 절차](channels.md) · [독립 SDK 실행 결과](evidence/sdk-consumer.json)

- [SDK](../../../packages/ade-sdk/src/index.ts)는 DOM·Yjs·React와 기기 연결에 의존하지 않는다. 구조에 맞는 기존 편집·권한·저장을 재사용한다. [호스트](../../../packages/ade-sdk/src/host.ts)는 상태, 이벤트, 명령 수명이 다르고 당사자별 권한과 단일 입력이 필요해 제품에서 제공한다. 모든 값은 JSON 복사본으로 전달하고 수신자마다 검사한다. 강한 연결 요소로 순환 구간만 차단한다. 한 리스너의 재발행이 다른 리스너에 도착할 순서를 앞지르는 경우와 숨은 직렬화 메서드를 회귀 검사에 넣었다.
- 2026-12-15 KST macOS arm64, Node 22.16.0. `task test:ade-sdk`로 아카이브 생성 후 임시 외부 프로젝트에 오프라인 설치했다. TypeScript 6.0.3 strict로 실제 예제와 금지된 호출을 컴파일하고 Node에서 12.5 → 18, 종료 후 오브젝트·연결·진행 요청 각 0을 확인했다. `task build:services`, `task lint:web`, `task test:ade` Rust 3·웹 24 통과. 요청 중 권한 회수, 구독 복제, 시간 초과, 연결 만료, 재연결, 입력 타입과 패키지 권한도 검사했다.
- 확장은 [기존 격리 프레임](../../../apps/web/src/ExtensionView.tsx)을 쓰며 [호스트 bridge](../../../apps/web/src/ade/channels/rendererBridge.ts)는 문서와 별도로 연결선별 승인을 요구한다. [wa-core](../../../crates/wa-core/src/ade.rs)·[wa CLI](../../../crates/wa-cli/src/ade.rs)·서버에서 v1 채널과 확장의 형식을 확인한다. 최초 Electron 검사에서는 선택 상태인 프레임에 입력을 주어 명령 버튼에 클릭이 전달되지 않았다. 재현 입력은 1.25, 배율 2.4, 기대값 3, 실제 1.25였다. `scripts/dev/ade-extension-e2e.mjs`가 더블클릭 후 inert 해제까지 확인하도록 교정했다. 개발용 Electron 재실행에서 계약 6개와 미승인·재열기 후 차단을 확인했다. 생산 웹 결과는 별도로 기록한다.

### C03·C07·UX 매개변수 → 함수 → 메트릭

첫 사용자는 [오브젝트 연결 템플릿](../../../apps/web/src/ade/channels/contracts.ts)을 연다. 본문 안에 상시 버튼을 놓지 않는다. 드래그와 키보드 양쪽으로 포트를 잇고, 수식을 바꾸거나 값을 확정한다. [캔버스 선택 도구](../../../apps/web/src/ade/channels/Tools.tsx)와 [값·식·그래프](../../../apps/web/src/ade/channels/signals.tsx)가 [문서별 런타임](../../../apps/web/src/ade/channels/session.ts)을 공유한다. [캡처](../../screenshots/canvas-ade-2026-12-15/README.md) · [인수 결과와 실행 파일 해시](evidence/channels.json)

- macOS arm64, Electron 44.9.2, Node 22.16.0. `task build:web` 후 `WA_ADE_SUITE=channels task test:ade:ui` 통과. 새 .wa, 두 캔버스, 미리보기 버튼 0개, Enter와 화살표 조작, 드래그 도중 미저장, 한 번의 undo·redo, 연결 제거·마우스 재연결·키보드 재연결, 꺾은선 값 탐색, CLI 반영, 동작 줄이기와 재열기를 확인했다. `task test:ade` Rust 3·웹 26개 통과.
- 1.25에서 한 단계 올린 1.3이 드래그 도중 숫자 칸에 남고 그래프는 보간 중 잘못된 신호를 그리던 사례를 재현했다. 초안과 숫자를 함께 갱신하고 그래프 좌표 보간을 없앴다. `scripts/dev/ade-channels-e2e.mjs`가 3 Hz에서 실제 SVG의 201개 높이를 독립 `Math.sin` 계산과 대조한다. 확정 전 CLI는 1.3, 입력 후 3, undo 후 1.3, redo 후 3을 읽었다. CLI로 2를 쓰고 x=0.25에서 중앙선, 키보드 한 단계 후 2.05가 재시작 후에도 유지됐다.
- 루프 차단·표본 수 제한·재연결은 단위 검사로 분리했다. 모션은 연결선의 짧은 전달 표시와 조작 반응에 적용한다. 뷰어 권한 회수·다중 접속, 모바일 실제 터치와 다른 실행기의 관측은 별도 인수다.

### SDK·C03·C07·X07 개인 확장

[실행 결과](evidence/extension.json) · [JSON 생성원](../../../packages/ade-sdk/examples/meter.ts) · [실제 입력 검사](../../../scripts/dev/ade-extension-e2e.mjs) · [승인과 회수 화면](../../screenshots/canvas-ade-2026-12-15/README.md)

- `task test:ade-sdk`, `task build:services`, `task build:web`, `WA_ADE_SUITE=extension task test:ade:ui`. macOS arm64 Electron 44.9.2, Node 22.16.0. 독립 프로젝트에서 생성한 JSON을 실제 파일 입력으로 등록했다. 생성·설치 해시가 일치한다. 쓰기 권한 없는 명령 포트, 이전 revision, 자신에게 잇는 선이 거부됐다. 동일 오브젝트 쌍 사이의 실선·점선·파선이 각자 선택된다. 
- 개인 .wa에서 CLI가 추가한 4개 채널과 기존 2개를 확인했다. 개별 승인 전에는 값이 없었다. 승인 후 1.25 × 2 = 2.5, 배율 변경 2.4, 실행 취소 2, 다시 실행 2.4를 owner로 읽었다. 프레임에서 보낸 명령으로 입력값 3, 확정 이벤트 3, 메트릭 7.2를 확인했다. 명령과 상태 승인을 따로 취소한 뒤 쓰기 버튼과 연결된 값이 사라졌다. 재시작과 패키지 비활성화·활성화 후 데이터 2.4만 유지되고 승인과 측정치는 폐기됐다.
- 외부 제작자 API의 로컬 경로다. 공유 설치·사용자별 승인·협업 undo, 다른 기기와 버전 변경·마이그레이션은 이 실행의 범위 밖이다.

### UX · C04 · C07 · G01~04 · G14~17 장면과 도구의 분리

[실행 수치·시점·해시](evidence/scene-and-probes.json) · [선택과 연결 화면](../../screenshots/canvas-ade-2026-12-15/README.md) · [인수 코드](../../../scripts/dev/ade-game-e2e.mjs)

- 독립 화면에 연결한 편집기에서 실행 중의 CSV와 계층을 확인하고 HP는 메트릭으로 읽는다. 게임 본문에 실행 도구·안내·HUD가 없고 기본 선택에서 애니메이션만 재생되는지 검사했다. 이전 게임 내 HUD 기준은 사용자의 후속 결정으로 외부 표시로 변경됐다. 관련 모듈은 `ade/game/{Game,Stage,Idle,Editor}.tsx`, `game/transport.ts`, `ade/{channels/Tools.tsx,focus.ts}`다.
- `task lint:web`, `task build:web`, `WA_ADE_SUITE=game task test:ade:ui` 통과. macOS arm64 Electron 44.9.2, TS 6.0.3. 같은 .wa의 실제 Three.js r186, Excalibur 1.0.1, Babylon.js 9.39.0에서 입력, 일시정지, 연결된 슬라이더로 HP +10, 표 원본·정지 시점·씬 선택 일치, 재개, 별도 연결 메트릭과 당시 시뮬레이션 HP 대조, 기록, 종료, 다시 실행, 앱 재시작 후 재생을 확인했다. 종료 tick은 순서대로 58·47·38, HP는 1140·1076·1143이었다. 기록의 CPU 소요·타이머 쿼리·힙 값은 이 호스트의 몇 프레임 표본이다. 성능 기준·병목 분석은 별도다.
- Electron의 네이티브 전체 화면 요청만으로 화면 전환이 관찰되지 않아 실제 창의 top layer로 같은 DOM을 확장했다. 1450 × 950과 좌표 0,0을 대조했고 Escape와 이전 장면 유지, 모션 축소 시 정적 스틸, 종료 때 캔버스와 실시간 값의 제거를 검사했다. 엔진 세 종류 모두 장면 내 가시 문자열·버튼·입력·출력·오버플로 0. 브라우저 네이티브 전체 화면과 다중 사용자 권한 전환은 별도다.

### UX · C04 입력, 보기 전환과 여백

[실행 크기와 자르기 검사](evidence/zoom-interaction.json) · [인수 코드](../../../scripts/dev/ade-usability-e2e.mjs) · [화면](../../screenshots/canvas-ade-2026-12-15/README.md)

- 입력 오브젝트에서 34% 개요 → 일반 미리보기 → Enter 편집, 그래프에서 전체 창 → Escape 편집 → Escape 미리보기를 검사한다. 키보드 포커스가 선택한 도구 안에서 유지되는지, 잘못된 수치가 저장되지 않는지, 수식과 설정을 다시 열 수 있는지, 오브젝트가 기존 항목을 가리지 않고 추가되는지 확인한다.
- 같은 웹 빌드에서 `WA_ADE_SUITE=usability task test:ade:ui` 통과. `Palette.tsx`에서 ADE 묶음은 기본 접힘, 개별 검색 가능. 960 × 690에서 End로 201번째 표본, Tab 포커스 유지, 축소된 창의 수식 입력 4개와 일반 창의 범위 폼 6개 잘림 0. 50 거부 후 1.25 유지, 상한 5.25·kHz와 cos 식 저장·재열기, 검색 '슬라이더' → Enter 추가 후 한 번에 실행 취소를 확인했다.
- 실제 화면에서 34%의 축 눈금과 설명이 지나치게 작았다. 축소 보기에서 수치·형상과 대상 식별에 집중하는 후속 조정을 진행한다. 좁은 창에서 주변 오브젝트 일부는 뷰포트 밖으로 나가며 선택한 오브젝트 내부와 구분해 검사한다.

### SDK · C03 · C07 확장 보기에 입력 상태 제공

- 사용자가 제작한 오브젝트의 미리보기에는 도구를 숨기고 편집 중에만 입력·명령을 보여 준다. `packages/ade-sdk/src/object.ts`의 `editing`은 입력 상태이고 쓰기 권한 `readOnly`와 독립이다. `ExtensionView.tsx`에서 같은 origin·source·nonce 검사 후 현재 편집 중인 프레임만 입력을 끝낸다. 다른 오브젝트 선택·수정이나 명령 실행은 허용하지 않는다. 보기 전용으로 전환할 때 명령과 임시 확장 수신 승인을 해제한다.
- `task test:ade-sdk`, `WA_ADE_SUITE=extension task test:ade:ui`, `WA_ADE_SUITE=channels task test:ade:ui`. 같은 macOS arm64 생산 번들에서 [독립 빌드](evidence/sdk-editing.json)와 [설치된 확장](evidence/extension-editing.json)의 SHA-256이 일치했다. Escape를 이중 프레임 안에서 눌렀을 때 편집기가 닫히고 승인된 값은 유지됐다. 재진입 후 편집, 명령, undo, 재열기, 비활성화와 [기본 채널 회귀](evidence/channels-focus.json)도 통과했다. 권한 변경은 공유 세션에서 별도로 검사한다.

### C09 · 원본과 분리한 검증, 상태와 근거

- 작업 명세. 편집자가 검증 대상을 고르고 입력을 바꿔 재검사한다. 이전 실행의 판정과 원본 버전은 유지하고, 저장소와 UI에서 실패·취소·대기·미실행을 구분한다. 원본 변경 뒤 연결한 측정값은 과거 값임을 표시한다. 취소된 TS 작업자는 종료하고 권한이 사라지면 결과를 새로 쓰지 않는다.
- [검증 오브젝트](../../../apps/web/src/ade/verification/)와 [인수 시나리오](../../../scripts/dev/ade-checks-e2e.mjs)를 구현했다. 실행 당시의 입력 스냅샷과 SHA-256, 명령·빌드 환경·시각·담당자·조건·상세 판정을 별도로 보존한다. 반복 검사는 이력 안에 모으고 직접 선택하거나 고정·연결한 결과만 캔버스에 펼친다. 원본을 찾을 수 없을 때도 이력을 숨기지 않는다.
- `task build:web`, `WA_ADE_SUITE=checks task test:ade:ui`로 [macOS arm64 Electron 개인 .wa, CLI, 생산 웹 버전과 실행 결과](evidence/verification.json)를 남겼다. [캔버스](../../screenshots/canvas-ade-2026-12-15/verification-counterexamples.png). 1,200과 980의 평균 1,090을 독립 계산했다. 상한 1,100은 실패, x=0 반례, 누락·금지·모순 각 1건, TS2322 진단·취소 후 재실행, 기대값 5 실패·4 통과를 대조했다. 231 tick 자동 플레이를 재생하고 네 조건 각각 250회 재계산했다. 실측이 없을 때는 성능 검사 미실행이다. 실제 6,796 삼각형·UV 누락 0, 1,254² 두 원본의 RGBA 차이 1,572,437픽셀·최대 245를 확인했다.
- [검토 요청](../../screenshots/canvas-ade-2026-12-15/verification-review.png)은 의견 없는 승인·반려가 비활성이며 사람의 판단을 기다린다. 자동으로 사람 평가를 기록하지 않았다. [원본 변경](../../screenshots/canvas-ade-2026-12-15/verification-stale.png) 뒤 저장·재열기까지 검사했다. 키보드 복귀에서 Escape가 선택까지 해제하던 오류를 수정해 이전 위치 버튼과 함께 재검사했다. 실제 성능 예산·형식 증명·사람의 미술 평가 및 협업자 권한 변경은 별도 인수다.

### UX · 작은 배율과 키보드

`WA_ADE_SUITE=usability task test:ade:ui`를 [생산 웹에서 재실행](evidence/compact-zoom.json)했다. [34% 개요](../../screenshots/canvas-ade-2026-12-15/compact-signals.png)에서는 작은 축 눈금과 부가값을 덜어내고 값·수식·파형을 남겼다. 작은 창, 전체 화면 포커스 순환, 키보드 그래프 탐색, Escape로 두 단계 복귀, 동의어 검색·Enter 삽입·undo, 재열기를 확인했다. 앞선 격리 실행은 저장 확인 창에서 멈춰 해당 테스트 프로세스만 종료했다. 저장 대기 0건과 완료 상태를 확인하고 닫도록 실행기를 수정했다.

### SDK · 확장 미리보기에서 출력 중복 제거

[소비자 빌드](evidence/sdk-tool.json)의 확장 SHA-256 `653a7657…907a39`을 [Electron이 실제 설치한 파일](evidence/extension-multiplier.json)과 대조했다. `task test:ade-sdk`, `WA_ADE_SUITE=extension task test:ade:ui`. [기본 화면](../../screenshots/canvas-ade-2026-12-15/extension-multiplier.png)에는 변환율과 별도 관측 결과가 각각 한 번만 보인다. 편집 중에만 입력과 명령을 노출하고 Escape로 연결을 유지한 채 캔버스로 돌아온다. 권한 없는 설치·사용 거부, 명령·이벤트·상태와 권한 회수, 재실행 후 재승인, 비활성화·복구, undo/redo를 확인했다.

### C08 · 데이터로 정의한 도구를 캔버스에서 생성하고 다시 사용

- 작업 명세. 사용자가 짧은 요청 또는 종류를 선택해 도구를 만들고, 설정을 바꾸거나 바깥 오브젝트의 출력을 연결한다. 결과는 별도 표·그래프에 적용한다. 실행 코드를 주입하거나 사용자 환경·입력을 파일에 몰래 붙이는 일은 허용하지 않는다.
- [독립 SDK](../../../packages/ade-sdk/src/tool.ts)와 [생성·채널·편집·적용](../../../apps/web/src/ade/generator/). 현재 요청 해석은 지원하는 문구와 미리 정의한 9종을 매칭한다. 요청이 맞지 않으면 이유를 표시하고 사용자가 종류를 선택할 수 있다. 임의 런타임 코드를 컴파일하는 기능은 포함하지 않는다. `.wa-tool.json`은 버전·종류·이름·매개변수를 검증하고 실행 권한·원본 ID·연결을 내보내지 않는다.
- `task test:ade-sdk` [외부 소비자 실행](evidence/sdk-tool.json), `task build:web`, `WA_ADE_SUITE=generator task test:ade:ui` [실행 결과·입력값·파일 해시](evidence/generated-tools.json) 및 [인수 코드](../../../scripts/dev/ade-generator-e2e.mjs). 100 × (5/4)ⁱ를 독립 구현해 [경험치](../../screenshots/canvas-ade-2026-12-15/tools-experience.png) 100행, 300셀과 JSON·CSV, 전체 표의 누적합을 대조했다. 채널 입력은 기본 성장률을 덮어쓰지 않는다. 연결된 값 1.20 → 1.15에 따라 별도 메트릭이 바뀜을 확인했다. 외부 코드가 포함된 정의를 거부하고 원래 연결을 복사하지 않고 1개를 재사용했다.
- [팔레트](../../screenshots/canvas-ade-2026-12-15/tools-palette.png), [확률](../../screenshots/canvas-ade-2026-12-15/tools-probability.png), 애니메이션 곡선, 시드 아이템·함수·변환, 프레임 15를 314×314 PNG로 저장한 시트 편집기, 권한 있는 표의 단일 셀 수정·undo와 10개 인스턴스 재열기를 확인했다. 표본 순번과 레벨 축을 구별하는 보완과 협업 인수는 별도로 진행한다.

### C10 · 질문에 답하는 탐색 오브젝트

- 작업 명세. 캔버스에서 영향을 확인할 원본과 질문을 고르고, 실제 기록을 열어 당시 검사와 버전을 대조한 뒤 앞선 선택·시점으로 돌아온다. 문구와 관련 기록이 없을 때는 이유·가정을 추정하지 않는다.
- [탐색](../../../apps/web/src/ade/intelligence/)은 공개한 문서 안의 연결·검증 입력·참조를 순환과 중복 없이 추적한다. 현재는 열린 캔버스 범위다. 선택 이유·가정은 사용자가 특정 원본에 남긴 근거와 버전을 사용한다. 유사도는 공통 입력과 실험 유형으로 설명한다. 기획 대조는 명시된 기준, 검사 결과와 누락·모순에 근거한다. [버전 비교](../../../apps/web/src/ade/versions.ts)는 기하 이동을 제외하며, 검증기에는 스냅샷을, 외부 응답과 실행 흐름에는 전달한 실제 본문만 적용한다. 판정을 보존하고 간접 독자에게 원본 변경을 전파한다.
- `task lint:web`, `task test:ade` Rust 3·웹 42 통과. [순환·숨은 상위 항목·삭제·전이·복사 검사](../../../apps/web/src/ade/intelligence/graph.test.ts). `task build:web`, `WA_ADE_SUITE=intelligence task test:ade:ui` [생산 번들·실제 입력·결과](evidence/intelligence.json). [검사 실패 열기](../../screenshots/canvas-ade-2026-12-15/explore-gaps.png), Alt+←로 돌아온 뒤 같은 질문과 위치, CLI 본문 변경에 따른 [세 기록 무효화](../../screenshots/canvas-ade-2026-12-15/explore-changed.png), 재열기 및 내용 복원을 확인했다. 첫 실행에서 임의 text 속성 변경은 CLI가 거부했다. 이동 직후 저장 경합을 재현해 소유자의 새 리비전을 읽고 본문 전용 textInsert·textDelete 명령을 사용했다.
- 프로젝트의 다른 캔버스까지 연결하는 탐색, 매체별 원본 열기 및 P04의 실제 구현 추적은 별도 인수다.

### C08 · 원본 좌표와 파생 표 추적

[그래프의 가로축](../../screenshots/canvas-ade-2026-12-15/tools-metric-levels.png)을 표의 실제 레벨로 맞췄다. `WA_ADE_SUITE=generator task test:ade:ui`가 [시작점 1·중점 50.5·끝점 100과 연결 변경·저장·재열기](evidence/tool-axes.json)를 통과했다. 표 적용 시 채널과 상위 입력의 버전까지 보관해 뒤늦은 변경을 표시한다.

### UX · 선을 놓는 위치에서 오브젝트와 연결을 함께 생성

- 작업 명세. 빈 공간에서 선을 놓으면 현재 방향과 빈 포트에 맞는 항목만 제안한다. 한 동작을 취소하면 새 오브젝트와 연결이 함께 없어지고, 선택 전 Escape는 문서를 바꾸지 않는다. 입력을 이미 쓰고 있거나 원본이 사라졌으면 중단한다. 권한은 새로 부여하지 않는다.
- [생성 후보와 트랜잭션](../../../apps/web/src/ade/channels/extend.ts), [드래그·메뉴](../../../apps/web/src/ade/channels/Tools.tsx), [실제 입력 검사](../../../scripts/dev/ade-compose-e2e.mjs). 화면 안의 빈 가로·세로 구간에 가깝게 배치한다. 상태 채널에만 적용하며 명령·이벤트·확장 승인은 기존 경로를 유지한다.
- `task lint:web`, `task build:web`, `WA_ADE_SUITE=compose task test:ade:ui`. [생산 웹·Electron·CLI와 세 오브젝트 및 저장 연결](evidence/wire-compose.json). 처음에는 열리는 프레임에서 메뉴 위치를 너무 일찍 읽었다. 표시된 위치가 실제 드롭 좌표이고 창 안에 들어오는지 기다려 검사했다. [새 함수와 메트릭·역방향 함수](../../screenshots/canvas-ade-2026-12-15/compose-reverse.png)의 201개 표본 좌표를 sin 함수와 대조했다. 포트 중복·겹침이 없고 undo/redo와 재열기를 통과했다.

### X06 · 실행 문서

- 작업 명세. 사용자가 본문과 실행 원본의 쌍을 고른다. 기획서는 지정한 빌드의 플레이 영역을, 논문은 함수와 조절용 계수를, API는 검토해 저장한 응답을 포함한다. 과거 값에는 원본 변경을 표시하고 직접 갱신한다. 세션에 대한 두 번째 제어 권한을 만들지 않는다.
- [문서·임베드](../../../apps/web/src/ade/documents/)에서 기존 Markdown 공동 편집기, 요청·응답·스냅샷, 시뮬레이션과 그래프를 재사용한다. 글과 함께 보존한 버전을 검사한다. 기기 HTTP 기능과 외부 응답 공유를 구분하고 로컬 헤더·실행 URL은 공유하지 않는다. 저장한 플레이 규칙은 스키마를 검증하고 문서를 열어서 빌드를 실행하지 않는다.
- `task build:web`, `WA_ADE_SUITE=documents task test:ade:ui`, [macOS arm64·실행 버전과 입력](evidence/living-documents.json), [재현 시나리오](../../../scripts/dev/ade-documents-e2e.mjs). 빈 개인 프로젝트에서 201점 그래프, 계수 1→1.01 후 원본 불변, 식 변경 후 갱신, 기획서와 키보드 이동, TS 변경과 재빌드를 확인했다. 격리 프로필에서 기기 실행 중지·복구 후 실제 loopback GET 2회 200, 평균 1,090, 비공개 URL·헤더 표식 부재를 대조했다. 서버 종료 후 3개를 재열어 재요청이 없음을 확인했다.
- [기획서](../../screenshots/canvas-ade-2026-12-15/document-stage.png)의 자연 크기에서 하단이 잘렸다. 영역 맞춤과 조판·응답 시각 중복을 개선하고 고친 버전은 별도로 검사한다.

### X06 · 실행 문서의 표시 영역 재검사

- 작업은 원본과 실행 결과를 함께 볼 수 있게 유지하고, 외부 요청은 명시한 경우에만 수행하는 것이다. `documents/Document.tsx`와 `scripts/dev/ade-documents-e2e.mjs`에서 본문과 장면의 크기, 조판과 요청의 경계를 다뤘다.
- `task build:web`와 `WA_ADE_SUITE=documents task test:ade:ui`의 [macOS arm64 Electron 44.9.2, 입력 버전·해시·5개 검사](evidence/living-documents-fit.json). [수식과 201점](../../screenshots/canvas-ade-2026-12-15/document-typeset.png), [장면과 기획서](../../screenshots/canvas-ade-2026-12-15/document-stage-fit.png), [실제 HTTP](../../screenshots/canvas-ade-2026-12-15/document-http.png). 화면 잘림을 교정하고 재실행해 게임 영역 99% 이상 표시와 키보드 이동, 원본 변경 후 세 가지 갱신, 저장 후 재진입 시 요청 수 2 유지와 URL·헤더 비저장을 확인했다.

### UX · C03 · C07 · C10 · X01 · 조작 단계 단축과 버전 회귀

- 캔버스의 값 조절을 선택·편집과 분리했다. `CanvasView`와 `ade/channels/signals.tsx`에서 편집 권한과 줌을 확인하고 손잡이만 직접 반응한다. 이동 중에는 신호만 흐르고 놓을 때 한 번 저장한다. Esc는 연결된 파형도 원래대로 돌린다. 원격 쓰기·권한 회수는 입력을 중지해야 한다.
- `task build:web`, `WA_ADE_SUITE=<이름> task test:ade:ui`. [usability 6개 검사](evidence/direct-slider.json)와 [드래그 장면](../../screenshots/canvas-ade-2026-12-15/slider-direct.png). [compose 메뉴](evidence/compose-menu.json), [channels 잘못된 입력 제거와 재연결](evidence/channels-direct.json), [intelligence 버전 추적](evidence/project-query.json) 회귀 통과. [game 세 엔진과 리플레이](evidence/provenance-game.json), [workflow 재실행과 입력 세트 전환](evidence/provenance-workflow.json)도 버전 보강 후 확인했다. 각 JSON에 실행 일시와 해당 빌드 해시가 있다. 다음 X02는 내보낼 데이터의 사전 검토와 다른 실행 환경에서의 재현이다.

### X02 · 선택한 결과를 별도 환경에 제공하고 편집안을 검토한다

- 대상자는 작업자가 명시한 제목과 선택한 패널의 값·버전만 받는다. `ade/export/{Application,store,contract,portable,offline}`에서 고른 대상의 연결 입력과 첨부 상태·권한을 확인한다. HTML 준비와 다운로드 직전 다시 검사한다. 텍스트와 데이터에 실행 권한을 주지 않으며, 단일 HTML에는 오프라인용 자체 제품 코드·라이브러리 고지와 데이터가 별개로 들어간다. `progressiveFrameAssets.ts`에서 기존 esbuild를 재사용했고 문서의 임의 코드는 번들에 넣지 않는다. 진입점 컴파일은 별도 기존 QuickJS 경로이며 결과 설정만 전달한다.
- [형식과 포함 대상](../../screenshots/canvas-ade-2026-12-15/app-source-scope.png) → [격리 미리보기](../../screenshots/canvas-ade-2026-12-15/app-sandbox.png) → HTML 저장. 팀원은 변경안 파일을 건네며 작성자가 [행·열과 전후 비교](../../screenshots/canvas-ade-2026-12-15/app-diff.png)를 채택한다. `.wa`에는 실행 HTML이나 세션 없이 입력 버전·구성과 다운로드를 요청한 바이트의 SHA-256을 둔다. 다운로드의 OS 대화상자 취소는 브라우저가 작성자에게 알려 주지 않으므로 전달 성공 영수증으로 취급하지 않는다.
- 첫 빌드에서는 가상 모듈 이름 중복으로 미리보기가 비었다(실행 1797269750587). 이름을 구분했다. 1797269889195에서는 프로그램으로 파일을 주입한 직후 작업 영역 밖에서 호출한 undo를 확인할 수 없었다. 파일 입력에서 Esc로 나와 캔버스 포커스까지 검증했다. `task lint:web`, `task test:ade`(Rust 3, 웹 44), `task build:web`, `WA_ADE_SUITE=export task test:ade:ui`의 [생산 번들·7개 파일 해시와 실행 기록](evidence/application.json). Electron 44.9.2에서 출력하고 Chromium 156.0.8078.4에서 HTTP와 오프라인 파일로 재검사했다.
- 웹 탐색·이전 페이지·스크립트 태그 평문, 로컬 조절기·CSV 10행, 문서 수식 재계산, [게임 이동·중지·초기화 및 내용 외 버튼 0](../../screenshots/canvas-ade-2026-12-15/app-game-independent.png), 교육 오답·정답, [대시보드 1060px](../../screenshots/canvas-ade-2026-12-15/app-dashboard-independent.png)·[390px](../../screenshots/canvas-ade-2026-12-15/app-dashboard-mobile.png), 팀 수치 1200→1410, 중복 거부, ⌘Z, 재열기를 통과했다. 첫 HTTP 요청 한 건, 페이지 오류 0. 요청 외부의 메모·비공개 원본과 파일 경로 미포함.
- 인수 범위는 독립 HTML 7가지다. 실시간 협업과 다중 사용자 동기화는 원본 ADE에 남는다. 단일 게임 출력은 Three.js, 지표는 특정 시점의 관측값, 퀴즈는 클라이언트 자가 학습용이다. 다음은 X04·D01~11 원본에서 파생한 연결 뷰다.

### X04 · D02~05 · D07~08 · D11 · 원본과 네 개의 연결 보기

- `ade/modeling/{ModelView,Stage,viewer,store,schema,inspect,appearance,surface}`, `game/{Editor,lumi}`, `channels/{contracts,session,local}`에서 원본과 독립 시점의 수명을 분리했다. `wa.model/v1`은 연결된 원본의 ID만 전하고, 현재 문서에 같은 포트·같은 출처가 있고 읽기 가능한 경우에만 보여준다. 광량·거칠기·패턴 주파수·재생 위치를 일반 수치로 받고 정점·삼각형·관절 수를 별도 메트릭에 발행한다. 화면 밖 GPU 작업은 해제하고, 활성 보기들은 WebGL 컨텍스트를 하나만 공유한다.
- [전체 배치](../../screenshots/canvas-ade-2026-12-15/model-assembly.png). 편집할 때 한쪽에 한 종류의 도구만 노출한다. [씬](../../screenshots/canvas-ade-2026-12-15/microscope-scene.png)에서 캐릭터 → [모델](../../screenshots/canvas-ade-2026-12-15/model-workspace.png) → [메시와 UV](../../screenshots/canvas-ade-2026-12-15/model-uv.png) → 재질 → [실제 GLSL](../../screenshots/canvas-ade-2026-12-15/microscope-glsl.png) → [마스크 함수](../../screenshots/canvas-ade-2026-12-15/microscope-equation.png)로 이동하고 Alt+←로 선택·카메라·씬 초점을 복구한다. 색·거칠기·금속성과 연산자·강도·주파수를 선택하는 제한된 셰이더 식이다. 임의 GLSL을 호스트에 주입하지 않는다.
- 개발 실행 1797270499592에서 중첩 입력이 카메라를 158.5px 움직였다. `style.css`의 캔버스는 `overflow:clip`으로 지정하고 스크롤은 내부 패널에 남겼다. 중복된 보조 메시 이름도 좌우로 분리했다. `CanvasView`의 여러 보기 맞춤과 복귀는 240ms, 모션 줄이기 설정과 입력 시 즉시 전환한다.
- `task lint:web`, `task test:ade` Rust 3·웹 48, `task build:web`, `WA_ADE_SUITE=model task test:ade:ui`. [생산 실행과 해시](evidence/model-views.json). macOS arm64 Electron 44.9.2. [같은 각도 비교](../../screenshots/canvas-ade-2026-12-15/model-light-compare.png), 예산 100/60000, [관절](../../screenshots/canvas-ade-2026-12-15/model-rig.png), 둘레 12→64와 생성 재질의 게임 채택, 네 보기 생성·undo·redo, 모션 재생, 원본 교체와 [재투영](../../screenshots/canvas-ade-2026-12-15/model-synced.png), 재열기 후 정면 픽셀과 저장한 28°를 확인했다. 연결 보기의 재질 카메라는 확대 검사 전용이다.

### D01 · D02 · D06 · 프로젝트 첨부 재사용과 원본 대조

- [3D 파일 처리](../../../apps/web/src/ade/modeling/formats.ts)는 설치한 Three.js 0.186.1의 GLTFLoader·OBJLoader·MTLLoader·FBXLoader·USDLoader·HDRLoader·GLTFExporter를 사용한다. 외부 주소를 가져오지 않으며 같은 디렉터리에서 고른 파일명만 본체·사이드카의 바이트로 해석한다. 임의 보조 파일이나 압축 USDZ는 허용하지 않는다. 파일 48개·총 32 MiB, 2백만 삼각형 및 4백만 정점 이내의 기본 메시 경로다. 원본 바이트와 해시를 보존하고, 직접 만든 캐릭터는 전용 GLB로도 출력한다. 임의 DCC 확장·전체 셰이더·압축 코덱의 상호 변환 호환성을 전제하지 않는다.
- `scripts/dev/ade-geometry.mjs`의 같은 좌표로 만든 [glTF와 BIN](../../screenshots/canvas-ade-2026-12-15/loaded-gltf.png)·[OBJ](../../screenshots/canvas-ade-2026-12-15/loaded-obj.png)·[FBX 7.4 ASCII](../../screenshots/canvas-ade-2026-12-15/loaded-fbx.png)·[USDA 형식 .usd](../../screenshots/canvas-ade-2026-12-15/loaded-usd.png) 각각 8개, 실제 알파 픽셀과 UV 누락 경고를 확인했다. [의도한 잘못된 glTF](../../screenshots/canvas-ade-2026-12-15/model-blocked-remote.png)는 요청 0건, 이전 모델 유지. 원본 [GLB](../../screenshots/canvas-ade-2026-12-15/loaded-glb.png)의 독립 대조에서 첫 계산은 공유 메시 정의 12개만 합산했다(1797270403530). 실제 노드가 참조하는 메시 22개를 기준으로 고쳐 6,796개로 일치했다.
- `motion.ts`는 대상 관절의 초기 자세에 원본의 상대 회전과 크기를 반영한다. 명시적 매핑과 누락 목록을 제공하고 다른 축·피벗의 결과는 [동일 카메라](../../screenshots/canvas-ade-2026-12-15/model-light-compare.png)로 비교한다. 임의 휴머노이드 IK 자동 교정은 하지 않는다. `task test:ade`에서 다른 이름과 0.3rad 초기 회전을 사용한 관절과 상대 회전을 검사했다. `WA_ADE_SUITE=geometry task test:ade:ui`의 [보존한 해시·실행 기록](evidence/geometry.json). Apple Silicon·Electron 44.9.2. 원본 바이트 일치, [5개 트랙 매핑·재생 및 0.10초 탐색](../../screenshots/canvas-ade-2026-12-15/model-motion.png), [Radiance HDR](../../screenshots/canvas-ade-2026-12-15/model-hdr.png) 픽셀 변화와 재열기, 파일 선택 전후 동일한 카드 좌표를 확인했다. D09·D10은 외부 프로세스·분산 작업과 분리한다.

### UX · 탐색, 검증, 분기와 실행 흐름 재검사

- 명세. 포커스를 받을 때 브라우저가 화면을 한 번 더 스크롤하던 문제를 고친 뒤 선택 이동, 확대, 복귀가 문서의 입력과 실행을 손상하지 않는지 검사한다. 같은 macOS ARM64 환경에서 각 실행은 새 개인 프로필과 별도의 프로젝트 파일을 사용했다.
- `WA_ADE_SUITE=<이름> task test:ade:ui` 생산 웹. [checks](evidence/viewport-checks.json), [usability](evidence/viewport-usability.json), [intelligence](evidence/viewport-intelligence.json), [history](evidence/viewport-history.json), [workflow](evidence/viewport-workflow.json) 통과. 첫 intelligence 실행은 CLI 반영·화면 갱신을 함께 기다리는 5초 내 세 번의 관찰을 마치지 못했다. 입력 위치와 revision을 함께 기록하고 대기 한도를 20초로 조정했다. 제품 결과의 판정 조건은 유지한다.
- 개발자와 분석가 응답은 격리된 외부 CLI 응답 두 개로 검증했다. 자율 모델 품질이나 다른 컴퓨터의 실시간 변경 동기화는 이 시험의 대상에 포함하지 않았다.


### X07 · 확장 보관함과 설치 버전 관리

- 제작자가 기존 오브젝트 또는 새 정의를 게시하고 같은 ID의 새 버전을 만든다. 다른 사용자는 파일을 가져와 내용을 확인한 뒤 설치한다. 카드는 이력에 저장하고 배치는 별도 명령으로 처리한다. 네이티브 설정과 격리 확장 데이터는 설치 수명과 분리한다. 기존 플러그인 등록·저장·자산 해시 검사를 재사용했다.
- [확장 보관함](../../../apps/web/src/ade/marketplace/)과 [SDK](../../../packages/ade-sdk/README.md)에 도구, 에이전트, 스킬, 템플릿, 실행 흐름, 렌더러, 인스펙터, 통합, 분야 묶음을 구현했다. 에이전트 배포는 역할·지침·완료 조건·스킬만 포함한다. 흐름은 로컬 단계 이름을 부여하고 저장된 응답과 권한을 제외한다. 배포 JSON 64 KiB 이내, SHA-256은 변경 검사에 쓰며 서명 기능은 없다. 확장 보관함은 고정된 렌더러 코드·자산, 입력, 권한 및 필드까지 대조한다. 사용자 정의 HTML은 별도 확장 관리자를 사용한다.
- [독립 소비자](evidence/sdk-catalog.json) `task test:ade-sdk`, `task test:ade` Rust 3·웹 60, `task build:web`, [macOS arm64 Electron](evidence/shelf.json) `WA_ADE_SUITE=catalog task test:ade:ui` 통과. 9종 모두 1.0.0 게시·파일 저장·설치·배치 → 1.0.1 게시·설치 → 1.0.0 설치 제거 → 앱 재시작 후 배치 데이터가 같다. 변조 파일을 거절하고 독립 SDK가 만든 sample.scale을 설치했다. 스킬은 에이전트 지침에도 추가했다.
- 첫 실행에서 실제 owner가 최신 revision과 다른 두 번째 연결을 거절했다. [검사](../../../scripts/dev/ade-catalog-e2e.mjs)가 일치하는 대상과 빈 입력을 재확인한 경우만 다시 요청한다. 미설치 화면에 JSON이 노출되던 문제는 원본을 접고 제목과 누락 버전을 표시하도록 수정했다. 검색은 최신 일치 항목 한 줄, 과거 버전은 상세 보기에서 선택한다. 숫자·색상 편집과 JSON 전환, 승인 전 미전달·쓰기 불가, 승인 후 1 → 1.05 → 2.1 및 재실행 시 재승인을 검사했다. [연결 화면](../../screenshots/canvas-ade-2026-12-15/package-controls.png)의 오른쪽 메트릭 일부는 화면 밖이며 값은 DOM과 문서 양쪽에서 따로 확인했다.

### TEAM · SDK · C03·07 · 생산 웹, 두 사용자와 저장소 복구

- [재현 스크립트](../../../scripts/dev/ade-team-e2e.mjs), `task test:ade-sdk`, `task build:services`, `task build:web`, `task test:ade:team`. [실행 환경과 해시](evidence/team-mac.json). macOS ARM64, 서로 독립된 Chromium 계정과 저장소 2개, 초기 프로젝트·캔버스 각 1개, 실제 HTTP·WebSocket, loopback, 인위적 지연 없음. 외부 브라우저 요청 0. 별도 AI 호출 없음. 로컬 서버 재시작 및 새 저장소 복원 포함 3회 구동. [개인 확장 재검사](evidence/extension-catalog.json)도 통과했다.
- 동시 작업으로 한 사람이 1.25 → 1.30을 바꾸면서 다른 한 사람은 함수를 편집했다. 양쪽 그래프 경로와 owner 값을 대조했다. 사용자별 undo가 상대 수식을 남겼다. SDK 패키지 설정 2 → 2.5는 공유하고 세션 승인은 사용자별로 분리한다. 읽기만 허용했을 때 쓰기가 막혔다. 변경을 허용한 뒤 외부 오브젝트가 입력을 3.25로 바꾸고 별도 계측값 8.125를 표시했다. 상대에게 전송된 저장 본문에 이 값은 없었다.
- Chromium 연결 중단 시 기존 측정값을 비우고 오프라인 수식과 온라인 슬라이더 변경을 재접속으로 합쳤다. 최초에는 오프라인을 ‘권한 필요’ 오류로 표시했다. 연결 대기로 수정해 문서 편집과 런타임 실행을 구분했다. 첫 실행의 테스트 초기화가 하위 sandbox에도 localStorage 설정을 시도해 거부됐다. 테스트를 origin 한정 브라우저 저장 상태로 수정했으며 sandbox 격리는 그대로 뒀다.
- 뷰어 강등 시 입력을 닫고 측정값을 지웠다. 접근 회수 뒤 읽기·쓰기와 CLI 명령이 차단됐다. 서버 중단 중 수식 변경 후 재시작과 명시적 재초대, 정지 백업 → 별개 저장소 복원 → 새 브라우저에서 오브젝트 SHA-256과 배율 2.5를 확인했다. 다시 승인한 후 3.30 × 2.5 = 8.25를 검산했다. 외부 OS 호스트는 별도 실행한다.

### HOST · 별도 Linux 배포와 복원

- 두 사용자가 각자 빈 브라우저로 가입한 뒤 같은 문서의 값과 공식을 편집하고 확장 권한을 따로 관리한다. 서버 재시작 후에도 회수는 유지하고 새 저장소에 복원한 뒤 재승인한다. 백업 전후 같은 정렬의 오브젝트 SHA-256과 실제 그래프 및 확장 렌더를 검사한다.
- `docker build -f deploy/Dockerfile -t workanything:ade-test-20261215 .` 로 빌드한 linux/arm64 이미지 88192d2d…와 `WA_ADE_IMAGE=workanything:ade-test-20261215 task test:ade:team`으로 [6개 시나리오와 재시작 3회](evidence/team-linux.json) 통과. [화면](../../screenshots/canvas-ade-2026-12-15/linux-restored.png). Chromium 156의 두 새 프로필, 동일 Mac의 격리 Linux Docker, 인위적 지연 없음, 통신 중 외부 요청 0개. 실기 두 대 사이 부하 실험으로 해석하지 않는다.
- AI가 꺼진 상태에서 편집·저장·복구했다. [개인 모델 연결](evidence/personal-agent.json)과 구분해 같은 Linux 배포에서 별도 사용자 소유 모델을 선택했을 때도 점검한다.

### C01·02 · 공간과 권한을 구분하는 에이전트

- 기획서·표·프로젝트 파일·과거 결정과 직접 지정한 시안 및 모델 화면을 전달한다. 에이전트별 권한표는 선택 범위에 쓰이는 열만 표시하고 이미 연결된 오브젝트가 있으면 검색은 접어 둔다. [자료 선택](../../screenshots/canvas-ade-2026-12-15/agent-linked-inputs.png) · [검토 화면](../../screenshots/canvas-ade-2026-12-15/agent-visual-review.png). [구현](../../../apps/web/src/ade/agent/Agent.tsx) · [검사](../../../scripts/dev/ade-context-e2e.mjs).
- `task test:ade` Rust 3개와 웹 63개, `task build:services`, `task build:web`, `task agents:models:serve -- vision --port 18762`와 `WA_ADE_VISION_PORT=18762 WA_ADE_SUITE=context task test:ade:ui` [실행 결과](evidence/spatial-context.json). macOS arm64 Electron 44.9.2 실제 .wa, 선택 2·프레임 1·방향 연결 2·현 캔버스 2·여러 캔버스 2·이력 1. 각 입력 ID와 파일 내용을 대조했다. 삭제 파일, 절대 경로, 비공개 조상, 접근할 수 없는 IDE 프로젝트와 연결선을 제외한다. 실행·수정은 요청 범위이며 현지 실행 승인을 대신하지 않는다. 외부 수신 일시정지 중 다른 작업 완료, 비용 1.50 USD 한도에서 1.51 거절, 중단 후 지연 응답 거절 및 재열기를 확인했다.
- 빠른 재실행에서 CLI가 그림 제목을 바꾼 직후 1.5초 개인 저장 폴링을 기다리지 않으면 검토본을 그대로 받는 경우를 발견했다(로컬 실패 `electron-1797272420222`). 요청 파일·복사 직전 최신 owner를 다시 읽고 검토 입력·관계·화면 해시 및 에이전트 설정을 대조한다. 기존 입력 순서 그대로 요청이 거절되고 작업 수가 0임을 확인한 뒤 다시 검토했다.
- WebP 한 장씩 가로세로 최대 640px, 8장·합계 480KB, 전체 요청은 960KB 제한이다. CLI가 해시·크기·연결을 검사하고 `--images`가 없으면 거부한다. 기존 image-webp 0.2.4(MIT OR Apache-2.0, Rust 1.80.1 이상)를 직접 재사용했다. 승인 시 로컬 SmolVLM-256M에 모델과 시안을 전달했다. 모델이 색을 잘못 묘사해 텍스트 정확도와 사람의 미술 승인은 통과로 보지 않는다. 공유 영수증은 이미지 본문을 제외한다. 외부 도구 자체 요금·프로세스는 회수할 수 없다. 다음은 팀원 자료 격리와 X01이다.

### X01 · 바뀐 입력으로 분석·검증과 파일 출력을 반복

- [계획과 실행](../../../apps/web/src/ade/workflow/run.ts)에서 에이전트에 앞선 연산 중 명시한 데이터 처리 단계만 실행한다. `데이터 → 통계 → 분석가 → 검증 → 내보내기`를 연결하면 통계와 별도 분석가를 준비한다. 분석가는 전달 직전 통계만 검토한다. 요청에는 원본 행·SQL·연결 정보가 없다. 입력을 교체하면 결과와 승인 선택을 비운다. 동일한 수치라도 행 출처·연산 경로가 다르면 거절한다. 새 수신 기록의 outputHash로 수신 뒤 편집한 결과도 차단한다. 이전 해시가 없는 기록은 기존 검토 입력 대응을 검사한다.
- `task test:ade`, `task build:web`, `task build:services`, `task agents:models:serve -- general --port 18761`, `WA_ADE_MODEL_PORT=18761 WA_ADE_SUITE=analysis task test:ade:ui`. [테스트 소스](../../../scripts/dev/ade-analysis-e2e.mjs) · [두 실행 해시와 실제 모델 답변](evidence/analysis.json). Electron 44.9.2 arm64, Node 22.16, Rust 로컬 owner. HP [1200, 980]과 SQLite 조회 [4, 14, 28, 30]을 동일한 7단계에 넣었다. 각각 평균/중앙값 1090/1090, 19/21을 원문에서 대조했다. 두 차례 Qwen 로컬 추론·명시적 수신·보고서 합성·표준편차 문구 검증을 거쳐 .md를 내려받고 재열기 후 파일 SHA-256을 재검사했다. 문구 검사는 해석의 인과성이나 타당성을 보증하지 않는다.
- 첫 사용자 흐름에서 요청 뒤 사라진 버튼에 키보드 포커스가 남아 Alt+←로 못 돌아갔다(로컬 `electron-1797272504552`). 수신 탭으로 포커스를 옮겼으며 첫 결과는 뒤로 버튼, 다음 결과는 단축키로 복귀했다. [두 번째 입력](../../screenshots/canvas-ade-2026-12-15/analysis-2.png). 같은 분석을 새 표에 쓰려는 [거절 화면](../../screenshots/canvas-ade-2026-12-15/analysis-mismatch.png)도 보존했다. 다음은 X03이다.

### HOST·C02 · Linux 복원과 선택적 사용자 모델

- 현재 소스로 Linux 이미지를 다시 만들었다. `WA_ADE_IMAGE=workanything:ade-test-20261215 WA_ADE_MODEL_PORT=18761 task test:ade:team` [실행 환경·이미지·결과](evidence/team-model.json). Chromium 두 사용자로 권한 회수와 재접속까지 반복한 뒤 멤버가 프로젝트 범위에서 수식 한 개만 승인했다. 다른 사람만 소유한 별도 프로젝트는 REST 읽기가 차단되고 공유 캔버스의 비공개 표식 자료도 요청에 들어가지 않았다. 비공개 표식은 AI 입력 제외 기능이다. 같은 문서 편집자에게서 본문 자체를 격리하려면 권한을 분리한 프로젝트를 쓴다.
- 멤버의 로컬 Qwen 프로세스에 인증 토큰 없이 명시한 포트로만 전달했다. 소유자가 대신 수신하려는 CLI 명령은 거부됐다. 요청한 멤버의 검토와 수신 뒤 모델 주소가 공유되지 않고 [결과](../../screenshots/canvas-ade-2026-12-15/host-model.png)가 동기화됐다. 외부 요청 0건. 서버 정지 백업 후 새 데이터 볼륨 내 별도 경로에서 복원해 전체 오브젝트와 응답 해시가 일치했다. 이전 무모델 배포와 함께 선택 연결 조건을 확인했다.

### C03·X01 · 실행 경로와 부분 함수 사용자 인수

- [연결 해석](../../../apps/web/src/ade/workflow/graph.ts)은 참고·파생을 실행하지 않고 입력·출력·변환·검증의 데이터 전달, 의존 순서와 실행 조건을 구분한다. 비공개 연결·대상을 막고 잘못된 자료형, 중복 선/ID, 순환, 검증 실패 및 중단과 후속 단계 보류는 [단위 검사](../../../apps/web/src/ade/workflow/graph.test.ts)에 포함한다. 명시한 재실행만 새 기록을 생성한다. 결과 UI에서는 단계별 중복 버튼과 상시 보이던 내부 해시를 걷어냈다. 에러 이유와 실제 출력은 펼치고 통과 상세와 계획 JSON은 접는다.
- `WA_ADE_SUITE=workflow task test:ade:ui` [생산 Electron 결과](evidence/workflow-live.json) · [인수 코드](../../../scripts/dev/ade-workflow-e2e.mjs). 표에 ×1.1 후 1320·1078을 그래프 양 끝의 키보드 값과 대조했다. 입력→공식만 함수로 저장해 SQLite 행 100·200·600으로 110·220·660, 재열기 후 원래 표로 다시 확인했다. 승인한 외부 응답 2건은 테스트용 작성 코드와 보고서로 TS 6.0.3 빌드 및 QuickJS 반환값 true, SQL 제외와 Markdown 결과를 확인했다. 3번째 시안의 실제 [모델 뷰어 WebGL](../../screenshots/canvas-ade-2026-12-15/workflow-rendered.png), 파일 일치와 [실제 모델을 쓴 전체 실행](evidence/analysis.json)까지 연결했다.

### X03 · 같은 입력에서 독립 요청, 검토와 조합

- 대상을 한 번 검토하고 조건·모델을 각 열에 배정한다. `agent/{Agent,ComparisonView}.tsx`, `agent/{parallel,run}.ts`, `crates/wa-cli/src/ade/parallel.rs`에서 원본 읽기만 허락한 하위 요청, 센트 단위 총 한도, 역할·기준·승인 해시를 분리했다. `skills/workanything/references/canvas-ade.md`에 외부 도구 절차를 추가했다. Node 24.18.0, npm offline cache, skills 1.7.4에서 `task skills:check`로 격리 설치 8파일과 로컬 참조를 확인했다.
- [최초 요청](evidence/parallel-input.json)의 전체 봉투를 작은 모델에 주니 360/1024 토큰 모두 세 응답 중 둘이 잘렸다. 요청 서명과 승인 근거는 유지하고 실제 추론에는 역할, 지시, 자료, 관계만 번호로 전달한다. [같은 입력 재실행](evidence/parallel-retries.json)에서 360으로 셋이 끝났다. HP와 속도를 혼동하거나 한 값만 뽑는 등 품질 편차가 남는다. 정상 종료나 키워드 일치는 사실 판정이 아니다.
- macOS ARM64, Electron 44.9.2 생산 웹. `WA_ADE_MODEL_PORT=18761 WA_ADE_CODER_PORT=18763 WA_ADE_VISION_PORT=18762 WA_ADE_SUITE=parallel task test:ade:ui` → [실행 기록](evidence/parallel.json). `wa --timeout 60 ade parallel --request batch.json --ports 18761,18763,18762 --max-tokens 360`에서 Qwen 2.5 0.5B·Coder 0.5B·SmolVLM 256M 동시 시작, 각각 349/435/465 ms, 출력 21/12/37토큰. 0.11 USD 한도 분배 0.04/0.04/0.03, 실제 요금 미측정. 유료 제공자 계정이나 결제는 사용하지 않았다.
- 누락·순서 교환·권한 변경 거부, 전체 승인 후 세 응답 중 두 발췌 및 원본 연결, 단일 undo/redo, .wa 재열기와 후속 요청의 권한 초기화를 확인했다. 축약 후 [분석](evidence/analysis-compact.json)·[범위](evidence/context-compact.json)·[중단과 재시도](evidence/agent-compact.json)도 재통과했다. 다음은 C05·C06의 매체 비교와 동시 편집 복원이다.

### C05 · 매체별 차이와 공통 복원

- 사용자가 선택한 시점에 돌아가 방향키로 원본을 탐색한다. Enter로 해당 영역을 확대하고 Home으로 돌아온다. [버전 도구](../../../apps/web/src/ade/history/)는 화면을 읽기 전용으로 재구성하고 새 분기에 실행용 입력·연결을 복제한다. 숨은 상위 항목, 직접 연결되지 않은 비공개 데이터, 기기 권한, 에이전트 수신 권한은 넘기지 않는다.
- macOS ARM64, Electron 44.9.2, 생산 번들. `WA_ADE_SUITE=branches task test:ade:ui` [세 분기의 원본·화면 해시](evidence/branches.json). 코드·이미지·표·모델·수학 가설·기획안·프롬프트를 포함하는 캔버스 전체를 3벌로 복제했다. [같은 회전 각도에서 라이트 비교](../../screenshots/canvas-ade-2026-12-15/branch-models.png)와 이미지 두 장의 불투명도 0~1을 확인했다. 전체 채택 후 충돌한 가설만 검토·채택하고 모델과 원래 코드 참조, 세 분기, 채택 직전 스냅샷을 재열기로 대조했다.
- 같은 방법으로 [history](evidence/history-upstream.json)의 독립 hunk, 분기 취소·재개, 외부 편집 보존·undo/redo·복원과 [workflow](evidence/workflow-order.json)의 저장·재실행을 확인했다. 시뮬레이션 그래프와 시드는 [실험 인수](evidence/simulation.json)에 있다. 채택 화면은 [인수 코드](../../../scripts/dev/ade-branches-e2e.mjs)에서 반복한다.
- 이후 저장한 워크플로 내부 노드·연결·승인 결과와 검증 대상, 조합 문서의 참조를 [복사·역변환 공통 함수](../../../apps/web/src/ade/objectRefs.ts)로 정리했다. 문장·검사 당시의 내용·요청 ID에는 치환을 적용하지 않는다. [회귀 검사](../../../apps/web/src/ade/history/history.test.ts) 포함 `task test:ade` Rust 5·웹 68 통과. 다음 C06의 실제 공동 편집 복원.

### C01 · C06 · C08 · 권한, 시점 복원과 공동 편집

- `WA_ADE_MODEL_PORT=18761 task test:ade:team` [실행 기록](evidence/team-time.json) 및 [시점](../../../scripts/dev/ade-team-history.mjs)·[생성 도구](../../../scripts/dev/ade-team-tools.mjs)·[세션](../../../scripts/dev/ade-team-e2e.mjs) 검사. macOS ARM64, Chromium 156.0.8078.4 계정 둘, 생산 웹, 독립 서버와 저장소. 페이지별 외부 요청 0, 재시작·백업 복원 포함.
- C06. 사용자 B의 수식 x²−1, 입력 3.3, 연결을 사용자 A가 보존하고 구간 [−10, 10]에서 세 점을 검사했다. x=0에서 −1 ≥ 0이 거짓이었다. B가 수식과 입력을 바꾼 뒤 A가 최초 수식만 복원할 때 3.35가 유지됐다. A의 undo는 수식, B의 undo는 입력만 되돌렸다. 저장 시점의 3.3과 수식에 새 ID를 배정하고 두 단자 재연결·분기 취소 후 실패 근거와 원본 해시가 같았다. 복원 흐름은 [매체별 회귀](evidence/branches-refs.json)와 함께 확인했다.
- C01. 첫 재실행에서 같은 이름 ‘계산’이 둘이 되어 권한 대상을 고를 수 없었다. [동명 자료](../../../apps/web/src/ade/captions.ts)에만 원본, 분기명 또는 구별되는 접미사를 보여 준다. 검토 화면에도 적용하되 파일 본문이나 제목을 고치지 않는다. [세션 주소](../../../apps/web/src/ade/agent/sessionLink.ts)는 자격증명이 없는 HTTPS와 로컬만 허용하고 기기/사용자/문서/오브젝트마다 분리한다. 통제하는 루프백 링크를 눌러 opener·referrer 비노출과 다른 계정, 승인 파일, 저장본에 주소가 없는 것을 확인했다. 로컬 Qwen 실행 응답은 승인한 계정만 부착 가능했다. [독립 세션과 중지·재열기](evidence/context-names.json)·[실제 세 모델](evidence/parallel.json)·[이미지와 로컬 모델](evidence/context-compact.json). 외부 채팅은 요청·응답과 수신 제어 계약이다. 외부 서비스의 중지·진행률·과금은 제공자가 관리한다. 제3자 계정 로그인이나 결제는 실행하지 않았다.
- C08. A가 만든 도구에서 B가 성장률 1.25→1.26을 적용했다. 표 300셀 해시 `a73c835b…46b0` 대조. B의 권한을 내리면 쓰기·표 적용은 거부되고 A가 바꾼 최신 입력으로 다시 계산한다. 기존 표는 고정되고 백업 복원 뒤에도 100레벨 출력이 재현된다. [9개 유형 개인 인수](evidence/generated-tools.json)에 이어 8개 추가 유형도 팀에서 확인한다. 다음 C10의 캔버스 간 이동.

### C10 · 다른 캔버스를 포함한 근거와 버전 탐색

- 현재 캔버스에서 여섯 질문을 조회하고 필요할 때만 다른 캔버스를 포함한다. 저장된 자료를 다시 읽는 시점을 사용자가 선택한다. 새 쓰기 세션이나 외부 모델을 시작하지 않는다. [그래프](../../../apps/web/src/ade/intelligence/graph.ts)는 문서별로 공개 가능한 오브젝트를 검사한 뒤 선택한 캔버스 쌍의 에이전트 입력 영수증으로 관계를 만든다. 원래 ID와 본문 해시를 변경하지 않는다. [탭 이동](../../../apps/web/src/DockWorkspace.tsx)은 같은 프로젝트의 새 캔버스가 준비된 후에만 목적지를 찾아 이동한다.
- `task lint:web`, `task test:ade`(Rust 5, 웹 71), `task build:web`, `WA_ADE_SUITE=project task test:ade:ui`와 같은 명령의 `intelligence`. 생산 웹 Electron 44.9.2, Apple Silicon. [두 캔버스](evidence/cross-canvas.json)와 [질문·간접 변경·기록 검증](evidence/intelligence-scopes.json). [실제 입력](../../../scripts/dev/ade-project-e2e.mjs)에서 외부 도구 역할은 `wa ade answer`로 직접 기록한 답변이다. 닫힌 캔버스의 중력 계수 9.81을 1.62로 바꾸고 다시 읽은 뒤 원래 입력 해시 보존, 미갱신 상태, 비공개 식 제외, 다른 탭의 화면 밖 원본으로 이동과 새 식을 대조했다. 열린 캔버스는 즉시 반영하고 다른 캔버스는 선택하거나 저장본을 다시 읽을 때 조회한다. P04의 요구사항별 구현·누락 연결은 이어서 별도로 검사한다.

### C08 · UX · 공동 사용과 탐색 목록

- [공동 작업 시나리오](../../../scripts/dev/ade-team-tools.mjs)로 생성 도구 아홉 가지를 모두 계정 A에서 만들고 B에서 열었다. macOS ARM64 생산 웹 Chromium 156.0.8078.4, `WA_ADE_MODEL_PORT=18761 task test:ade:team` [결과와 파일 해시](evidence/team-tools.json). 성장률 1.26의 300셀, 성공 확률 99.4079%, 애니메이션 끝점 1, 시드별 아이템, 함수 끝점, 변환 100, 팔레트 6색, 스프라이트 프레임 15, 표 수정 100→123과 undo를 확인했다. 개인 .wa 재사용은 [이전 실행](evidence/generated-tools.json)에 있다. 전체 문서 해시를 서버 중지·백업·복원 후 대조했다. 자동 검사이며 미적 품질에 대한 사람의 승인은 포함하지 않는다.
- [기존 목록](../../screenshots/canvas-ade-2026-12-15/team-same-title.png)에는 “파생”, “출력”, “connector”가 반복됐다. [CanvasNavigator](../../../apps/web/src/CanvasNavigator.tsx)는 ADE가 자동 생성한 선만 묶고 양 끝점 이름을 사용한다. [접힘](../../screenshots/canvas-ade-2026-12-15/team-compact-links.png)과 [Enter로 열기](../../screenshots/canvas-ade-2026-12-15/team-expanded-links.png)를 검사했다. 동료가 취소한 기록의 로컬 복구 사본과 안내는 그대로 보존한다. 다음 M01~12·C04의 상호작용과 수식 실험.

### M01~08 · M10 · M12 · 수학 작업과 계수 채널

- [작업 화면](../../../apps/web/src/ade/math/MathLab.tsx)에서 매개변수 오브젝트의 출력을 a로, 함수 표본을 별도 메트릭으로 연결한다. 계수·x 채널과 미연결 기본값을 구분한다. [실험](../../../apps/web/src/ade/math/study.ts)은 사용자·입력 버전·조건·결과·해시·환경을 보관한다. 기록 재실행은 명시적으로 눌렀을 때만 저장한 조건으로 시작한다. 현재 입력을 바꾸지 않는다. 조건이나 권한이 도중에 바뀌면 채택을 중단한다. 증명과 유한 표본의 관측을 분리한다.
- KaTeX 0.18.10(MIT)의 HTML·MathML, mathjs 15.3.0(Apache-2.0)의 숫자 평가와 행렬, Nerdamer 2.1.0(Apache-2.0)의 기호 미분·적분을 재사용했다. 수식은 허용된 스칼라 노드만 해석한다. 행렬은 숫자 전용 엔트리에서 det·inv가 정의되지 않아 전체 엔트리를 수학 도구 안에서 사용한다. 0과 −0의 직렬화 차이를 제거했다. 기호 계산은 전용 worker, 셀은 기존 TS 컴파일러와 시간·메모리 제한 QuickJS에서 실행한다.
- macOS ARM64, Electron 44.9.2 생산 번들. `task lint:web`, `task test:ade`, `task build:web`, `WA_ADE_SUITE=math task test:ade:ui`. [첫 실행과 재생 해시](evidence/math-study.json), [인수 코드](../../../scripts/dev/ade-math-e2e.mjs), [독립 수치 검사](../../../apps/web/src/ade/math/experiments.test.ts). a=2의 241점과 범위, LaTeX 교체, 원시함수 미분 잔차 및 중앙 차분, Three.js 3,025 정점·시점·전체 화면·회수, 삼각형 포인터·방향키와 넓이, 대각행렬 역, 다섯 조건과 반례를 대조했다. 두 번째 셀의 TS2304에서 첫 출력 8을 보존했고 수정해 15를 얻었다. 이항분포 n=12, p=0.3, 5회 이상, 시드 7621의 1만 회 관찰값 0.2787, 이론 0.27634453. .wa 재열기 뒤 확률과 노트북 결과 해시가 각각 일치했다.
- 첫 검사에서 가로축이 차트의 자식이라고 가정한 탐색을 형제 요소까지 포함하도록 수정했다. 기본 화면의 이중 도구 막대와 불필요한 스크롤, JSON 중심 기록, 초안 취소를 후속 UX 대상으로 확인했다. 다음은 개선 후 회귀 및 M09~11이다.

### UX · M01~08 · M12 · 실제 키보드와 복원

- `task build:web` 뒤 `WA_ADE_SUITE=math task test:ade:ui` 재실행. macOS ARM64 Electron 생산 [인수 결과](evidence/math-edit.json)와 [계수 → 그래프 → 메트릭](../../screenshots/canvas-ade-2026-12-15/research-linked.png). [편집 도구](../../../apps/web/src/ade/workbench.tsx)를 한 줄로 통합하고 그래프 크기와 슬라이더·메트릭의 여백을 조절했다. 기본 608×530과 240×170에서 두 패널의 스크롤 넘침이 각각 1px 이하임을 측정했다. 수식, 범위, 점과 시점은 키보드로 변경 가능하다.
- [셀 오류](../../screenshots/canvas-ade-2026-12-15/research-cell-error.png)를 수정할 때 입력 중 한 글자마다 저장하지 않는다. 포커스 이탈이나 ⌘/Ctrl+Enter로 한 번 반영한다. Esc가 초안과 오브젝트 편집을 동시에 닫는 실패를 확인해 캔버스·전체 화면·편집기에서 초안이 먼저 처리하게 했다. 같은 셀을 다른 곳에서 바꾸면 적용을 거부한다. .wa 재열기 후 셀 2의 출력 15를 자동 실행 없이 다시 표시했다. [재실행 화면](../../screenshots/canvas-ade-2026-12-15/research-replay.png)은 시드·식·코드가 먼저 보이고 원본 JSON은 펼쳐 볼 수 있다.
- 기호 연산 worker의 UI 의존을 [계수 설정](../../../apps/web/src/ade/math/settings.ts)으로 분리했다. 개발 서버에서도 12개 실험 레코드와 재열기가 통과했다. 임의 포트 Vite의 HMR 비활성 경고는 개발 전용으로 구분했다. 열지 않은 화면에서 실험을 자동 시작하지 않는다. [기하](../../screenshots/canvas-ade-2026-12-15/research-geometry.png), [기호 연산](../../screenshots/canvas-ade-2026-12-15/research-algebra.png), [확률](../../screenshots/canvas-ade-2026-12-15/research-probability.png), [3D 함수](../../screenshots/canvas-ade-2026-12-15/research-surface.png).

### M09 · M10 · C09 · 형식 증명과 근거

- [증명 그래프](../../../apps/web/src/ade/math/ProofGraph.tsx)에서는 정의·가정·가설·정리·증명에 이름과 내용을 붙이고 선행·후속을 탐색한다. [공통 배치](../../../apps/web/src/ade/graphLayout.ts)는 기존 Mermaid 의존 트리의 dagre-d3-es 7.0.14(MIT)를 직접 명시해 사용한다. 노드와 간선 크기를 제한하고 내부 숫자 ID로 정렬한다. [단위 검사](../../../apps/web/src/ade/diagram.test.ts)에 중복·순환·특수 이름을 포함한다. 증명기는 선택한 정리 한 줄만 검사한다. 그래프에 적힌 모든 가정과 서술의 타당성까지 보장하지 않는다.
- [기기 실행](../../../apps/desktop/ade-tools.cjs)에서 로컬 실행 정책, 사용자가 지정한 실행 파일과 매번의 명제 승인을 확인한다. [wa ade prove](../../../crates/wa-cli/src/ade/proof.rs)는 Int 또는 Nat의 x, 정수와 제한한 산술·관계식 및 닫힌 전술 목록을 사용한다. 디렉터리와 환경을 분리하며 표준입력·시간·메모리 제한을 적용한다. 설치된 실행 파일은 공유·배포하지 않는다. [화면](../../../apps/web/src/ade/math/Lean.tsx)에서 요청을 내려받아 `wa ade prove --request 입력.json --lean /절대경로/lean > 결과.json`으로 실행한 뒤 같은 요청에 가져올 수도 있다. 이때 [검사 코드](../../../apps/web/src/ade/math/proof.ts)는 ID·입력·플래그·정리 원문·SHA-256·진단을 확인한다. 사용자가 편집 가능한 외부 보고서의 실행자 신원은 보증하지 않는다. 출처를 분리해 표시한다.
- [Lean v4.36.0 공식 릴리스](https://github.com/leanprover/lean4/releases/tag/v4.36.0)의 darwin_aarch64 .tar.zst SHA-256 `49acada8749ad1343eff1224a3d2510ac61ed53363d37b5e738e8c587e7deabd` 일치. arm64-apple-darwin24.6.0, commit `611c117bfaf7b7ae1cfcf246ce6fba31e8f509e9`. `task build:services`, `task lint:web`, `task test:ade`(Rust 7개, 웹 79개), `task build:web`, `WA_ADE_LEAN=/절대경로/lean WA_ADE_SUITE=proof task test:ade:ui` [생산 Electron 결과와 진단 원문](evidence/math-proof.json). [인수 도구](../../../scripts/dev/ade-proof-e2e.mjs)가 테스트용 네이티브 파일 선택과 취소·확인 응답만 공급하고 실제 Lean을 호출했다. [승인 해제 회귀 검사](../../../apps/desktop/tests/ade-tools.test.cjs)도 통과했다.
- a=2인 이차식의 두 전개형이 일치했다. x+1=x에 omega는 실패했고 sorry는 종료 코드 0이지만 미완성으로 분류했다. 별도 검증 오브젝트가 레코드와 진단을 다시 검사해 통과·실패·대기를 구별했다. 명제 주입·변조한 해시·그래프 순환은 거부됐다. 사용자 명제를 계수로 복원할 때 Yjs 병합이 이전 값을 남긴 실패와 암시적 기본값에만 원본 변경 표시가 남는 실패를 수정했다. [연결된 정리](../../screenshots/canvas-ade-2026-12-15/research-proof-links.png)와 이전 진단은 승인 재사용 또는 실행 없이 복원됐다.

### M11 · PDF와 인용

- [논문 작업](../../../apps/web/src/ade/math/Reader.tsx)과 [보관](../../../apps/web/src/ade/math/papers.ts)은 프로젝트 첨부를 사용한다. pdfjs-dist 6.4.299(Apache-2.0)를 재사용한다. 쪽을 전환하거나 화면을 떠나면 렌더와 읽기를 중단한다. 원본 해시·바이트 수·쪽 수를 대조하고 주석은 페이지 상대 좌표에 기록한다. 인용·확장·반론·재현 관계, 역참조, 실험·증명 연결을 편집할 수 있다.
- `WA_ADE_SUITE=paper task test:ade:ui` macOS ARM64 생산 Electron [검사](evidence/math-paper.json). [직접 작성한 두 연구 노트](../../../scripts/dev/ade-paper-e2e.mjs)를 pdf-lib로 만들어 잘못된 PDF·동일 파일 거부, 서로 다른 1·2쪽 렌더와 원문, 2쪽 주석 (0.46, 0.4), [인용](../../screenshots/canvas-ade-2026-12-15/research-citations.png)·역탐색, 실험 연결, .wa 재열기·전체 화면·해제와 undo를 확인했다. [첫 표식](../../screenshots/canvas-ade-2026-12-15/research-reader.png)이 문자를 가려 반투명 밑줄과 호버·키보드 포커스 시 번호로 바꿨다. 다음 회귀에서 이 차이를 확인한다.

### P01·P02·P06 · 기획과 일정

- 기획자는 [기획 작업](../../../apps/web/src/ade/planning/Planning.tsx) 한 곳에서 요구사항을 작성하고 같은 원본을 PRD·여정·칸반·일정으로 본다. [세 종류 그래프](../../../apps/web/src/ade/planning/Views.tsx)는 공용 키보드 다이어그램과 실제 자료 연결을 재사용한다. 의사결정은 대상·근거·작성자·입력 버전과 함께 남는다. 편집 중 다른 사람이 바꾼 필드를 덮어쓰지 않고 메시지와 초안을 보존한다.
- [일정 계산](../../../apps/web/src/ade/planning/schedule.ts)은 선행·우선순위·지정 담당자 중복과 주말을 반영한 배정이다. 공휴일 또는 최적 일정 보장은 범위에 포함하지 않았다. 인원·단가·예비 일수를 채널로 바꾸어 별도 메트릭으로 확인한다. [기준 저장](../../../apps/web/src/ade/planning/store.ts)은 입력 버전과 연결 값이 확정 직전까지 같아야 한다.
- macOS arm64 Electron 44.9.2, 프로덕션 웹, 새 개인 .wa. `task build:web`, `WA_ADE_SUITE=plan task test:ade:ui` [실행 근거](evidence/product-plan.json) · [자동 입력](../../../scripts/dev/ade-plan-e2e.mjs) · [화면](../../screenshots/canvas-ade-2026-12-15/plan-schedule.png). 12월 11일 금요일부터 3일과 종속 2일, 병렬 4일은 두 명으로 17일 목요일까지 5일, 9인일 × 5만 원 + 고정 1,200원. 1명이면 9일이고 예비율 50%는 항목별 올림 후 14일이다. 순환 거부, 키보드와 드래그 이동 및 한 번의 undo, 이력·연결 재열기와 독립 Markdown 발행을 확인했다. 단일 수치가 시계열로 전환될 때 현재 값 검사를 유지했다. 다음은 P03·04·07이다.

### P03·P04·P07 · 요구사항에서 검토와 모의 발표까지

- [요구사항 추적](../../../apps/web/src/ade/planning/trace.ts)은 표시가 허용된 실제 화면·코드, 연결된 검사와 작업 이력만 대상으로 삼는다. 자동 발견한 결과도 검사 입력 버전에 포함하고 추적 검사가 자신을 다시 증거로 쓰지 않게 한다. 연결 없음, 명시한 문자열 포함·제외 규칙 위반, 테스트 대상 불일치와 구버전 결과를 구분한다. 이 방식이 코드의 제품 의미 전체를 판정하지는 않는다.
- 화면 밖 자료가 강조되어도 보이지 않는 문제가 있어 [모아 보기](../../screenshots/canvas-ade-2026-12-15/plan-trace.png)에 맞춤 이동을 연결했다. 축소 시 윤곽 굵기를 보정하고 나머지를 흐리게 한다. Alt+←로 편집 위치에 복귀한다. [시안 테스트](../../../apps/web/src/ade/planning/Study.tsx)는 기존 UI 시안의 격리 프레임에서 선택한 시안과 이동 가능한 화면의 버전을 고정한다. 액션·대상 ID·시간과 관찰 및 판정을 저장한다. 발표에서의 연습과 실제 서비스 실행은 분리한다.
- 같은 환경에서 `WA_ADE_SUITE=prototype task test:ade:ui` [결과](evidence/product-trace.json) · [시나리오](../../../scripts/dev/ade-prototype-e2e.mjs). 폼의 고유 입력이 문서에 남지 않았고 클릭·이동을 확인했다. 일반 자료와 시안을 함께 발표하고 조작했을 때 저장한 관찰은 1개 그대로였다. 실제 TS 실행의 단위 검사와 요구사항 추적이 통과한 뒤 코드에 금지 문자열을 넣으면 불일치와 이전 테스트 만료 2건이 탐지됐다. 재열기까지 통과했다. 조작과 관찰 기입은 Electron 자동화이고 외부 사용자 연구 결과는 아니다. 다음은 P05다.

### P05 · 인터페이스와 데이터 설계

- [설계 UI](../../../apps/web/src/ade/planning/InterfaceEditor.tsx)에서 메서드·경로 매개변수·상태·JSON Schema를 편집하고 OpenAPI 3.1을 내보낸다. 설계에서 만든 요청은 실행하지 않은 상태로 시작한다. 기존 기기 실행 승인과 검토 후 저장 흐름으로 응답을 가져오고 [검사](../../../apps/web/src/ade/planning/interfaces.ts)는 로컬 Ajv 워커에서만 수행한다. 잘린 응답은 미실행이다. 기기 설정에서 돌아올 때 실행 권한만 새로 확인한다. 설정 창이 열린 상태에서 너무 일찍 실행을 시도한 첫 검사는 실패했다. 별도 프로필에서 비활성·승인 상태 전환과 갱신을 각각 확인한 뒤 재검사했다.
- 테이블의 이름·형식·기본 키·외래 키를 검사하고 이름 변경을 종속 테이블까지 반영한다. 참조를 깨는 삭제는 거부한다. [관계 그림](../../screenshots/canvas-ade-2026-12-15/plan-tables.png)과 [아키텍처](../../screenshots/canvas-ade-2026-12-15/plan-architecture.png)는 공용 다이어그램을 사용한다. SQL은 SQLite 단일 기본 키 형식이다.
- `WA_ADE_SUITE=interfaces task test:ade:ui` 프로덕션 웹·macOS Electron, [실행 근거](evidence/product-data.json) · [테스트](../../../scripts/dev/ade-interfaces-e2e.mjs). 내보낸 DDL을 독립 Node SQLite 엔진으로 실행하고 외래 키 거부와 정상 JOIN을 확인했다. 실제 루프백 GET 1회, 같은 응답에 일치와 실패(예상 201·문자열 대신 정수 요구)를 각각 확인했다. URL 쿼리의 고유 값은 미저장, 서버 종료 후 재열기 때 재요청 없음. 다음은 C04 DB와 기존 실행 도구다.

### M11 · 읽기 화면 재검사

[원래 리더](../../screenshots/canvas-ade-2026-12-15/research-reader.png)에서 점이 글자를 가려 표시를 얇은 강조선으로 바꾸고 번호는 포인터 접근 또는 포커스 때만 보인다. 같은 `WA_ADE_SUITE=paper task test:ade:ui`로 [주석·페이지·전체 화면·재열기·인용 복구](evidence/paper-note.json)를 다시 통과했다. [수정 화면](../../screenshots/canvas-ade-2026-12-15/reader-highlight.png).

### C04 · 데이터베이스를 원본과 분리해서 편집
- 사용자는 연결된 DB의 읽기 권한을 유지하고 별도 SQLite 사본에서 SQL과 데이터를 편집한다. `ade/live/{LiveSurface,Sqlite,database,sql,sql.worker}`에 연결 DB/사본 전환, 명령 실행·취소·실패 원복, 형식 지정 셀 편집, 사본 저장과 결과 게시를 분리했다. [sql.js](https://github.com/sql-js/sql.js/) 1.17.0 MIT와 [Database API](https://sql.js.org/documentation/Database.html)를 사용했다. 자체 SQL 해석기를 만들지 않고 WebAssembly를 일회용 Worker에서 실행한다. 외부 쿼리·원본 DB를 자동 저장하지 않는다. 사본 저장은 SQL과 DB 전체를 프로젝트 첨부로 넣으므로 민감한 데이터는 선택 전에 확인한다.
- macOS ARM64, Electron 44.9.2, production `task build:web`, `WA_ADE_SUITE=sql task test:ade:ui`. [실행과 SHA-256](evidence/live-database.json). 실제 SQLite 3.54.1에서 중단·오류 후 원본 보존, 미리보기→Enter→전체→Esc→축소, 열 순서 변경 후 people 연결 유지, 별도 Node SQLite에서 합계 136, .wa 재열기 및 로컬 파일 원본 해시 일치를 확인했다. 일반 DB 서버에 대한 쓰기는 허용하지 않는다.

### C04 · 셰이더 결과와 코드
- `ShaderPanel.tsx`, `useMaterials.ts`, `ade/live/LiveSurface.tsx`에서 선택 전에는 결과만 보이고 편집 시 코드와 렌더를 나란히 둔다. 작은 배율에서 마지막 프레임을 보존하고 시간 갱신을 중지한다.
- 같은 배포용 빌드의 `WA_ADE_SUITE=glsl task test:ade:ui` [프레임버퍼 측정](evidence/live-shader.json). 빨강·초록·파랑을 직접 읽고 `not_defined` 컴파일 실패 후 복구, 전체·편집·미리보기·축소, 정지 후 재개와 .wa 재실행까지 확인했다.

### C04 · HTTP 응답과 비공개 입력
- 폼 초안은 메모리에 유지하고 미리보기와 메트릭은 명시적으로 게시한 응답만 사용한다. `ApiObjects.tsx`, `ade/responses.ts`, `ade/channels/contracts.ts`의 상태 코드·경과 시간 포트는 요청 비밀·본문을 내보내지 않는다. 사용자가 게시한 응답 본문은 문서에 저장된다.
- 같은 배포용 빌드의 `WA_ADE_SUITE=api task test:ade:ui` [서버 관찰](evidence/live-http.json). 실제 로컬 서버에서 한 요청을 받은 뒤 취소를 관찰하고 다음 GET의 202를 독립 메트릭에 연결했다. 네 배율, 재열기 후 재요청 없음과 비공개 값 미저장을 확인했다.

### C04 · 터미널 입력과 렌더링 수명 분리
- `terminalLaunch.ts`가 서버의 개인 프로젝트별 actor를 확인하도록 맞췄다. `RuntimePanel.tsx`는 화면 정리 시 xterm과 크기 관찰을 해제한다. 이미 받은 키는 해당 세션의 전송 큐에서 처리하고 권한·바인딩 변경과 실제 종료 시에는 큐를 폐기한다. 명시적으로 정지한 프로세스는 확대해도 다시 시작하지 않는다.
- `npm run test --workspace @workanything/web -- src/terminalLaunch.test.ts src/ade/live` 16건과 `task lint:web` 통과. 같은 배포용 빌드의 `WA_ADE_SUITE=pty task test:ade:ui`에서 실제 PTY 1개, 네 배율, 입력 직후 축소, 백그라운드 출력과 셸 환경 보존(11554 + 39, 41, 43), 중지 및 연결 정보 미저장을 확인했다. [실행 기록](evidence/live-terminal.json).

### C04 · 웹 서비스 실행
- `BrowserPanel.tsx`와 `ade/live/LiveSurface.tsx`에서 미리보기는 웹 페이지를 채우고 편집 시 같은 한 줄에 로컬 주소, 페이지 조작, 요소 선택, 종료와 전체 화면을 둔다. 기기 연결과 실제 세션 생성은 별도 사용자 동작이다. 주소는 공개 URL만 표시한다. 화면을 줄이면 프레임 수신과 object URL을 회수한다. 사용자 세션은 창 닫기 또는 명시 종료까지 기존 기기 정책을 따른다.
- [최초 실패와 수정 경로](../../../crates/wa-server/src/device.rs). .wa에서 생성한 기기 actor는 개인 사용자와 프로젝트 세션을 묶는다. 기존 ID 검사가 거부한 정확한 `personal-UUID:UUID`는 브라우저·외부 창의 인증된 actor에서만 받는다. 탭·오브젝트·일반 사용자 지정 ID는 변경하지 않았다. 회귀 `cargo test -p wa-server live_actor_accepts_only` 1건 통과.
- `task build:services`, `task build:web`, `WA_ADE_SUITE=browser task test:ade:ui` [macOS ARM64 Electron 44.9.2](evidence/live-web-service.json). Chrome의 분리된 프로필에서 네 배율, 마우스·키보드와 DOM의 실제 HTTP 회신을 대조했다. 창 축소 전 studio, 같은 세션 복귀 후 studio42, 서비스 방문 1번, URL 쿼리 미저장, 종료 후 .wa 재열기에서 재실행 없음을 확인했다.

### C04 · 외부 창의 지원 경계
- `NativeWindowPanel.tsx`에서 명시 등록한 창만 편집 화면의 한 줄로 연결한다. 스냅샷과 실제 영상을 분리하고 미리보기에서는 입력·연결·세션 정보를 펼치지 않는다.
- `WA_ADE_SUITE=window task test:ade:ui` [배포용 Electron](evidence/live-window-mac.json). macOS에서는 비지원 상태를 표시하고 등록·입력·캡처를 시작하지 않는다. 네 배율과 화면 해제를 확인했다. Linux의 실제 입력과 구분한다.

### C04·C07 실행 창 · X11 실제 입출력

- `WA_ADE_IMAGE=workanything:ade-x11-service-20261215 task test:ade:x11` [실행 기록](evidence/live-window-linux.json)과 [실제 입력 화면](../../screenshots/canvas-ade-2026-12-15/window-linux.png). macOS 호스트의 Linux arm64 Docker 내부에서 네트워크·사용자 화면 마운트 없이 Xvfb·Openbox·xterm을 띄우고 별도 Rust 협업 서버와 기기 권한 서버를 연결했다. 정확한 창 이름과 PID·1회 등록·확인·기기 키를 검사하고 잘못된 값과 재사용을 거부했다.
- 실제 창이 `_NET_WM_NAME` 없이 `WM_NAME`만 가진 경우 빈 응답에서 대체 이름을 찾도록 수정했다. 마우스와 키 입력 후 표시 변화(JPEG 해시), 480×172 PNG와 별도 파일의 `Canvas Channel 108` 출력을 대조했다. 공유 문서에 로컬 입력·세션은 없었다. 분리 후 원본 프로세스 보존, 재등록, 프로세스 종료 뒤 입력 회수를 확인했다.
- Linux 기기 API에 대한 실행이다. Linux에서 React 창을 직접 조작한 근거 및 별도 물리 머신 근거와 구분한다. macOS 미지원 표시와 브라우저 세션은 앞의 별도 기록 참조.

### 협업 회귀 · Linux 셀프호스팅

- `WA_ADE_MODEL_PORT=18761 WA_ADE_IMAGE=workanything:ade-test-20261215 task test:ade:team`의 [별도 Linux 저장소](evidence/team-linux-streams.json). 생산 웹, 실제 사용자 두 명, 오프라인 동시 편집·개인 undo·권한 전환·재시작, 이력·도구·기기 권한과 선택 Qwen 결과 동기화, 중지 후 백업·새 저장소 복구를 재검사했다. 외부 브라우저 요청과 페이지 오류는 0건이었다.
- 서버가 변경을 수락해도 상대 화면 표시가 끝났다고 가정하지 않도록 이력 검사에서 상대 문서 값을 기다린다. 뒤의 X11 이미지와 별도 실행이다.

### C03·C04·C07 · HTML 안의 React와 공통 채널

- 사용자는 ‘React · 반지름과 넓이’를 열고 원의 크기를 드래그하거나 키보드로 조작한다. 수치는 입력과 메트릭 오브젝트에만 둔다. `apps/web/src/ade/live/`의 HTML 선언·브리지, `HtmlObject.tsx`, `channels/Tools.tsx` 및 [SDK 예제](channels.md)를 연결했다. 실행·코드·전체 화면·케이블은 선택 도구에서만 연다. 권한을 하나씩 허용할 때 메뉴를 닫지 않으며 양방향 탭이 메뉴 폭을 넘지 않는지 검사했다.
- `<!--wa:react-->`가 있는 문서에서만 로컬 번들 React 19.3.1과 MIT 고지를 사용한다. 격리된 프레임과 전용 MessageChannel에서 `apiVersion`, `channels`만 공개한다. 선언 최대 8 KiB, 초당 64건 제한. 읽기·출력·명령을 케이블별·세션별로 허용한다. 코드 변경·실행 종료·재열기로 권한이 되살아나지 않는다.
- `task build:web`, `WA_ADE_SUITE=react task test:ade:ui` [macOS Electron 실행](evidence/react-channels.json). [권한 메뉴](../../screenshots/canvas-ade-2026-12-15/react-permissions.png), [시각화](../../screenshots/canvas-ade-2026-12-15/react-linked.png), [집중 화면](../../screenshots/canvas-ade-2026-12-15/react-focus.png). 초기 권한 거부, 반지름 68에 넓이 14,527을 별도 Node 계산과 대조했다. 입력·출력만 허용했을 때 원본 쓰기 거부, 명령 허용 후 69→59, 취소 후 거부, 편집·축소로 인한 프레임 해제와 .wa 재열기·재동의를 확인했다.

### C09 · 검토 요청과 검토자의 개별 의견

- `verification/reviews.ts`에서 같은 요청과 같은 원본 해시의 의견만 모아 승인·반려·의견 나뉨을 구분한다. 의견이 나뉘면 기획 추적에서도 통과로 간주하지 않는다. 요청 원문과 당시 대기 상태, 각 검토자의 의견은 별도 객체로 보존한다. 검토 객체는 필요할 때 이력에서 연다.
- `WA_ADE_MODEL_PORT=18761 task test:ade:team` [두 사용자 실행](evidence/team-review.json). 새 로컬 서버·생산 웹과 두 개의 Chromium 프로필에서 숫자 입력을 대상으로 빈 근거 거부, 두 계정의 반대 의견, 중복 방지, 한 사용자의 undo·redo와 원래 요청 해시 보존, 새 저장소 복구를 확인했다. [목록](../../screenshots/canvas-ade-2026-12-15/team-review-conflict.png)과 [세부 근거](../../screenshots/canvas-ade-2026-12-15/team-review-decisions.png)에서 의견이 갈린 뒤에도 제목에 과거 상태가 남는 것을 발견해 제목과 현재 판정을 분리했다.
- 테스트용 두 계정이 합성 입력을 사용했다. 실제 창작물의 미감 판단이나 사용자 승인은 아직 요청 대기다.

### G14·C07·C09 · 독립 프로파일러와 실제 예산 판정

- `packages/ade-sdk/src/index.ts`의 `standard.profile`을 받은 `live/Profiler.tsx`가 최근 연속 900프레임을 보존한다. 프레임 시간 평균이 급증을 감추는 문제를 피하기 위해 표본을 모아 보내면서 각 값을 유지한다. 화면은 게임과 분리한다. 중복은 버리고 신규 실행·누락 구간·설정 변경은 초기화한다. 약 1.5초 동안 수신하지 못하면 그래프에 중지를 표시하고 하위 출력은 지운다. 원본·진입점·표 버전과 환경을 포함한 명시적 측정 기록만 저장한다.
- `task test:ade-sdk`, `task lint:web`, `task test:ade`, `task build:services`, `task build:web`, `WA_ADE_SUITE=profile task test:ade:ui`. [Electron 실제 입력](evidence/profile.json)에서 30fps 기준 64프레임을 Node에서 독립 정렬했다. p95는 프레임 10ms, CPU 0.5ms(64개), GPU 0.790124ms(8개), JS 힙 30.66MiB(5개)였다. 검사 한도 0ms 실패·11ms 통과와 재열기 해시를 확인했다. [실행](../../screenshots/canvas-ade-2026-12-15/profile-live.png)과 [키보드로 두 번째 프레임 33.2ms 탐색](../../screenshots/canvas-ade-2026-12-15/profile-focus.png). 기본 크기의 13px 세로 넘침을 없애 X·Y 모두 0px다.
- 숫자 왕복 중 CPU 값 0.40000009536743164가 0.4000000953674317로 바뀌는 현상을 Rust 단위 테스트에서 재현한 뒤 workspace `serde_json/float_roundtrip`을 사용했다. [회귀 테스트](../../../crates/wa-core/src/ade.rs)의 정확한 비트 및 위 UI 대조가 통과했다.
- 표본 수가 작은 로컬 장면의 기능 시험이다. CPU는 콜백 내 시뮬레이션과 렌더 제출 구간, GPU는 WebGL 타이머 쿼리 결과가 도착한 시점의 표본이며 해당 행의 CPU와 동시 실행을 보장하지 않는다. JS 힙은 Chromium 렌더러 관측값이다. 미지원·미수신은 0으로 대체하지 않는다. 진단은 추가 관찰할 구간을 가리키며 협업 지연·시스템 전체 사용량·엔진 간 속도 순위는 측정하지 않았다.

### D03 · 머티리얼 편집과 셰이더 그래프

- `modeling/ScalarEditor.tsx`가 [공통 그래프 뷰](../../../apps/web/src/ade/Diagram.tsx)와 SDK의 [스칼라 연산](../../../packages/ade-sdk/src/graph.ts)을 사용한다. 같은 모델에서 색·금속성·거칠기를 정하고 U·V, 상수, 삼각함수, 산술·경계 등 13개 연산자를 조합한다. 연결점을 입력 위·아래에 드롭하거나 선택한 노드의 입력 A·B를 키보드로 바꾸고, 출력·수식·실제 적용한 GLSL을 확인한다. 단순 모드의 단색·줄무늬·격자도 그래프로 변환한다.
- 이미 쓰는 dagre-d3-es 레이아웃을 재사용하고 SDK는 32개 이하 노드의 허용된 연산만 검증해 topological order로 한 번씩 계산한다. 순환·끊긴 연결·임의의 코드 문자열을 거부하며 표현식 중복 확장을 피한다. Three.js 재질의 `onBeforeCompile`과 CPU 마스크가 같은 입력을 쓴다. 좁은 화면의 첫 노드가 일부 잘려 노드와 간격을 줄이고 GLSL을 접었다. [기본](../../screenshots/canvas-ade-2026-12-15/field-small.png)·[확대](../../screenshots/canvas-ade-2026-12-15/field-workspace.png)·[재연결](../../screenshots/canvas-ade-2026-12-15/field-linked.png).
- `task test:ade-sdk`, `task lint:web`, `task test:ade`, `task build:web`, `WA_ADE_SUITE=field task test:ade:ui` [Electron 실측](evidence/shader-graph.json). 112×112 모든 지점에서 격자·반전·한쪽 입력 공유 결과를 별도 JS 식과 대조(8비트 오차 1 이하), 동일 카메라 GPU 픽셀 SHA-256 변화와 입력 복구 후 정확히 일치, 순환 거부·삭제·undo·장면 적용·.wa 재열기를 확인했다. 기본 그래프의 X·Y 스크롤은 0px다. `model`, `geometry` 회귀에서 4뷰와 5형식·HDR·리타게팅도 통과했다.

### CLI 연결의 버전 충돌

- 실제 기획 표 검증에서 자동 저장 시점과 겹쳐 CLI가 버전 변경에 `INVALID_INPUT`을 반환했다. `wa ade connect`는 같은 대상을 고른 경우와 버전 충돌을 구분하고 후자에 `REVISION_CONFLICT`·종료 4와 관측 버전을 제공한다. 제품은 자동 덮어쓰지 않는다. 검사기만 새 문서에서 양 끝과 비어 있는 입력을 대조했다.
- `task build:services`, `WA_ADE_SUITE=extension task test:ade:ui` [실제 낡은 버전 거부](evidence/connection-revision.json)와 `WA_ADE_SUITE=plan task test:ade:ui` [인원·기준선·작업일 재계산](evidence/plan-revision.json) 통과.

### 공통 규칙을 오브젝트로 연결하기

- **작업**. 슬라이더나 계측값에서 임계값 판정을 만들고 다른 오브젝트가 값과 전이를 독립적으로 관찰하게 한다. 새 버튼은 본문에 상시 배치하지 않는다.
- **구현**. `@workanything/ade-sdk/decision`은 우선순위 순으로 최대 24개 분기와 각 6개 비교를 검사한다. 동적 코드를 실행하지 않는다. 규칙 카드와 편집기는 같은 표 편집 컴포넌트를 쓰며 분기마다 입력과 출력을 대조한다. [사용법](channels.md#입력을-조건에-따라-분기하기).
- **검증**. `task test:ade-sdk`의 독립 소비자와 프로덕션 `WA_ADE_SUITE=rules task test:ade:ui` [Electron 결과](evidence/decisions.json). B가 없을 때 출력이 막히고, 연결 후 A=1.25, 1.30, 1.35, 0.25에서 결과 −1, 12, 12, 0과 사건 2회를 구별했다. 실행 취소·분리·전체 화면·재열기에서 오래된 값과 이벤트를 남기지 않았다.

### 아트·미디어 작업 명세

- 캔버스 사용자는 이미지 하나를 열어 다른 원본을 참고하고, 포인터로 레이어·마스크·벡터·픽셀 영역을 바꾼다. 한 획은 한 작업이고 Escape는 초안을 버린다. 다시 렌더링할 조건, 첨부 해시, 새 이미지와 원본 링크를 분리한다. 미리보기에는 결과만 둔다. 타임라인·채널은 새 작업에서도 같은 파일을 재사용한다.
- FigCraft `594dc8c6`의 `crates/pathops/src/brush.rs`는 경로별 반복 가능한 브러시와 크기 한도, Desigma `db4a3cd`의 `crates/desigma-doc/src/brush.rs`는 경로와 지우개 판정 분리, OpenPencil `d155cd08`의 `crates/op-image-enrich/src/apply.rs`는 기존 이미지와 새 채움의 구분을 확인했다. 소스 비교만 했다. 이 제품에서는 Canvas 2D·Path2D의 합성/픽셀 API, 기존 색상 선택기, 저장 owner·명령과 검증기를 사용한다. 별도 캔버스 편집 프레임워크로 문서 모델을 복제하지 않는다.
- 인수 기준은 파일을 다시 읽어 픽셀과 원본 해시·마스크 경계·시트 위치를 대조하고 권한 회수, 원본 변경, 취소와 재열기를 확인하는 것이다. [ComfyUI 공식 경로](https://docs.comfy.org/development/comfyui-server/comms_routes)와 고정 [v0.48.2](https://github.com/Comfy-Org/ComfyUI/tree/d17e3b67206f516a278a7b4b22bd312cdb0ec2ca)를 별도 로컬 프로세스로 검사한다. GPLv3 코드를 제품에 포함하지 않는다. 측정 가능한 기준 통과와 사람이 내리는 시각 판정은 별도 기록한다.

### 실행 중인 오브젝트의 조건·분기·배치와 원본 탐색

- **작업**. 기존 씬·입력·리플레이를 이용해 별도 편집기에서 상태와 원인을 추적한다. 게임에 지표나 버튼을 그리지 않는다. 공통 규칙 편집기와 채널을 사용하고 설정 변경은 한 번의 undo로 확정한다.
- **사용성**. 제목·탭·제어를 작업 선택기 한 줄로 합쳤다. 실행 화면과 편집기가 82% 이상으로 들어갈 때 함께 연다. 좁은 창은 편집기에 맞춘다. 직접 둘을 다시 보거나 Alt+←로 돌아갈 수 있다. 배치와 대화 줄이 두 줄로 접히던 문제를 고치고 368px 기본 폭에서 조작부와 가로 스크롤을 대조했다.
- **구현**. G07~09는 한 틱에 한 번씩 이전 상태·정렬한 전이·조건을 평가한다. 먼저 맞는 조건을 선택하는 행동 트리와 퀘스트 조건은 선택된 줄, 입력값과 실제 결과를 채널로 보낸다. 규칙을 바꿔 기존 실행과 달라지면 다시 빌드한다. G10의 대화는 최대 24장면·장면당 선택지 4개이며 순환·끊긴 링크를 거부한다. 분기 재생을 되돌리고 마지막 선택을 수동 실행에 명시적으로 보낼 수 있다. G11은 좌표 변환을 적용한 드래그, Escape 취소와 방향키, 현재 위치 오버레이를 제공한다. G12는 검색한 에셋에서 원본과 양방향 참조를 연다.
- **증거**. [배치·조건·에셋](evidence/authoring.json). `task lint:web`, `task test:ade`에서 웹 104개, 프로덕션 `WA_ADE_SUITE=designer task test:ade:ui`에서 시작점 (−1.5, 1), 체력 100% 조건, 순찰 경로, 정화 목표, 두 대화 선택 결과와 실제 리플레이의 2번 선택을 대조했다. 원본 시안·3D·실행 바인딩·편집 조건을 .wa 재열기로 확인했다. 자동 검사는 화면의 미적 완성도에 대한 사용자 승인을 대신하지 않는다.

### 함께 보기와 전체 화면 회귀

작은 창에서 선택 도구의 전체 화면을 누르면 편집이 시작되는 순간 키보드 리스너의 정리 코드가 같은 팝오버를 닫았다. 리스너 교체와 실제 오브젝트 해제를 분리했다. 프로덕션 `WA_ADE_SUITE=usability task test:ade:ui` [960×690 결과](evidence/focus-transition.json)에서 전체 화면, End, Tab 순환, Escape 2단계와 드래그 취소·저장을 확인했다. [편집 화면 보완](../../screenshots/canvas-ade-2026-12-15/editor-hierarchy.png) 후 [세 엔진](evidence/focus-paired.json)과 [모델 탐색 복귀](evidence/model-rules.json)도 통과했다. 공통 규칙을 붙인 뒤 [기준과 세 변경안의 각 1만 회](evidence/trial-rules.json)도 별도 계산과 일치했다.

### 아트 보드와 드로잉 작업

- A02·03에서 원본은 .wa의 첨부로 두고 레이어별 정규화 좌표와 펜·직선·도형 경로, 픽셀 격자, 마스크·반전, 지우개, 위치·불투명도·색조를 기록한다. 마스크는 해당 레이어만 자른다. 저장 전에 형식·권한과 대상 버전을 확인한다. SVG에 원본은 내장 이미지, 새 선과 격자는 경로로 내보내며 PNG 편집본에는 원본 해시와 상대 연결을 남긴다.
- A01·05 일부. 참조 보드에서 추가·해제·undo를 확인했다. 첫 실행에서 연속 추가 시 `toggle`이 늦게 도착해 검색어가 초기화되던 흐름을 수정했다. 비교는 이미지 경계선 위에서 포인터와 방향키로 조절한다. RGBA 차이는 동일 해상도에만 표시한다.
- `WA_ADE_SUITE=art task test:ade:ui` [프로덕션 macOS 결과](evidence/drawings.json). PNG 두 원본의 변경 픽셀 1,572,437개. Escape로 취소한 선은 미저장, 확정한 선·격자 및 반전은 내보낸 SVG를 별도로 디코딩해 픽셀을 대조했다. PNG 결과와 레이어 합성본은 변경 픽셀 0개였다. 재열기 후 원본 파일 해시와 편집 가능성을 다시 확인했다.

### A04·A05·C09 · 영역을 정해 비교하고, 신호로 미리 보기

- 세 원본의 셀 순서·반전·위치·배율과 캡션을 편집했다. `art/Sheet.tsx`와 `sheets.ts`가 투명 2×2와 캡션 3×1 PNG를 별도 버전에 만들며 애니메이션 재생 중 셀 전환도 관찰했다. `Guide.tsx`에서 추출색과 직접 선택, 얼굴·의상 영역, 비율과 스타일 기준을 등록했다. `style.ts`의 프레임 비율·영역별 64² 오차·색 거리 비교는 동일 대상에서 0이며 다른 캐릭터에서는 실패했다. 숫자에 얼굴 동일성 판정이나 사람 승인의 의미를 부여하지 않는다.
- `art/channel.ts`와 `channels/contracts.ts`로 색조를 60°→200°→180°로 움직였다. 범위 밖인 200°에서 밝기가 사라지고 180°에서 복귀했다. 적용 동작 한 번으로 파생 이미지 하나를 저장하고 재열기 때는 다시 실행하지 않는다. 연결 요청 간 revision 충돌과 재열기 중 탐색 시점 문제를 발견해 같은 대상·포트를 확인한 뒤 재시도하고 로딩을 기다리는 회귀 검사를 남겼다.
- macOS ARM64, 생산 웹 + Electron에서 `WA_ADE_SUITE=style task test:ade:ui` [기록](evidence/art-style.json) · [화면](../../screenshots/canvas-ade-2026-12-15/art-style.png). `task lint:web`, `task test:ade` 웹 109건과 Rust 8건 통과. 다음 A01·A06·A07 생성 조건의 재사용과 외부 실행.


### X05·D09·D10·A07 · 실행 기기 계약과 독립 대조

- 사용자가 기기에서 허용한 장면 별칭·프레임·작업량만 요청한다. `apps/compute-host`는 기존 협업 relay와 분리한 선택 서비스다. Node 22.16.0 내장 HTTP·SQLite·Worker·crypto와 이미 웹에서 고정한 Zod 4.6.7로 송신·수신 계약을 함께 검사한다. 별도 실행기나 셸 명령을 문서에 실을 수 없다. `task test:compute-host` 6건에서 Origin·키·상한·키 회수·취소·타임아웃·중단 후 복구·재전송·실제 워커·균등 표본 분할을 대조했다. macOS 샌드박스는 로컬 포트 개설을 막아 5/6이었고 루프백을 허용한 재실행은 6/6이다.
- `task test:compute-host:tools` [해시·버전과 수치](evidence/compute-tools.json). 기존 Blender 조명 스킬의 turntable 예제로 기본 큐브 장면에 카메라 애니메이션을 넣은 자체 파일을 준비했다. macOS ARM64 Blender 5.2.4 Workbench 2 threads, 1920×1080. 별도 CLI로 원본을 직접 그린 1·4번 프레임과 대기열의 각 결과를 FFmpeg로 RGB 디코드한 차이는 모두 0이었다. 두 프레임 사이는 1,423,812개 채널 값이 달랐다. 5번 요청은 거절했고 원본 해시 불일치는 실행 전 실패했다. 원본 파일 해시를 확인했다.
- ComfyUI 0.48.2 (`d17e3b67206f516a278a7b4b22bd312cdb0ec2ca`, GPLv3, 제품에 포함하지 않음) 별도 CPU·오프라인 환경에서 custom node를 끄고 기존 두 원화의 LoadImage → ImageScale → ImageBlend → SaveImage를 실행했다. 0·0.3·1 비율을 대조했다. FFmpeg 독립 RGB 계산과 0.3 결과의 MAE 0.01084/255, 최대 1/255. ImageInvert, ImageBlur, ImageQuantize, EmptyImage와 soft light도 출력·해시를 확인했다. 대용량 PNG 표준입력에서 멈추던 독립 검사는 전용 파일과 시간 제한으로 바꿨다. 여기서는 실제 모델 추론, 다른 실기와 사용자 화면은 검증하지 않았다. 다음은 ADE 기기별 명시적 실행·복구와 결과 채택.


### D09·D10·C07·X05 · 기기를 고르고 실행과 결과 채택을 분리

- [실행 기기 설정과 API](devices.md). `devices/Planner.tsx`에서 기기와 작업량을 고른다. `devices/plan.ts`가 허용한 버전·엔진·처리량과 부하를 대조한다. `queue.ts`는 번호를 재사용하는 상태 조회와 실패를 확인한 뒤 새 번호로 시작하는 재시도를 분리한다. `Results.tsx`에서 선택한 프레임만 프로젝트 자산으로 올리고 별도 아트 오브젝트에 보존한다. 코드와 실행 경로, 원본 Blender 파일, 기기 ID와 개인 큐는 보내지 않는다.
- macOS ARM64와 Electron 생산 웹에서 `WA_ADE_SUITE=devices task test:ade:ui` [실행 결과](evidence/devices.json). 실제 두 실행 프로세스에 낙하 표본 100,003개를 네 조각으로 보내 평균 1.424895초를 얻었다. 균등 분포에서 독립적으로 적분한 값은 1.425445초다. 카메라가 회전하는 정원 장면의 1~4번 중 한 호스트의 2·4번은 파일 버전 불일치로 실패했다. 정상 기기에 두 건만 다시 보낸 뒤 재생·겹쳐 보기와 4번 프레임을 저장했다. [원본과 두 출력의 독립 픽셀 대조](evidence/compute-tools.json).
- 프레임 채널 4→25(거부)→1과 실제 기기에서 승인 후 반환한 값 1을 별도 메트릭으로 확인했다. 연결을 끊으면 수치가 사라졌다. Electron이 누락한 Origin 때문에 인증 전 403이었으며, 주 UI의 브라우저가 확인한 요청 주체·개인 페어링 헤더·전용 경로/메서드만 복원해 잘못된 키에 401을 얻었다. `task desktop:test` 69+9건, 모호한 출처와 외부 프레임에는 권한을 추가하지 않는 회귀를 포함한다. 저장 후 Electron과 기기 재시작, 다시 승인한 기기의 기존 결과 회수까지 인수했다.
- `task test:ade:linux-render` [별도 Linux x64 가상 환경](evidence/linux-render.json). Node 22.14.0과 공식 Blender 5.2.4 Linux x64, 네트워크 없이 Mesa·Xvfb에서 4번 프레임을 1920×1080으로 출력했다. 5천만 회 실험을 수행하던 서비스 프로세스를 강제 종료하고 재시작했다. 완료한 프레임은 같은 번호와 SHA-256으로 돌아왔고 중단한 작업은 자동 실행되지 않았다. 물리 장비는 Mac 한 대다. 연결 가능한 등록 워크스테이션도 현재 컴퓨터 한 대였다. Windows와 독립된 다른 물리 컴퓨터 정식 인수는 계속 열어 둔다.


### A01·A06·A07 · 기준을 고르고 이미지를 생성해 검증하기

- `art/library.tsx`는 선택한 프로젝트 캔버스를 저장 owner에서 읽고 비공개·숨김·내보내기 제한 자료를 제외한다. 선택한 가이드만 다시 읽어 얼굴·의상 범위, 비율, 색과 표현, 원본 버전을 현재 캔버스에 가져왔다. `art/imageJob.ts`는 전송 전·결과 회수 후 권한과 입력 버전을 대조한다. 미리 보기 단계에서는 결과가 다른 사용자에게 노출되지 않는다. 저장하면 원본과 연결된 PNG, 시드, 조건, 노드 목록과 SHA-256이 남는다. 생성 조건을 다시 불러올 때 기준을 두 번 덧붙이거나 자동 실행하지 않는다.
- `WA_ADE_SUITE=pictures task test:ade:ui` macOS 생산 웹 + Electron [실행 근거](evidence/generated-art.json). `apps/compute-host/images.mjs`에서 CPU 전용 ComfyUI 0.48.2의 실제 내장 노드와 [SD 1.5 FP16 2.13 GB](https://huggingface.co/Comfy-Org/stable-diffusion-1.5/blob/main/v1-5-pruned-emaonly-fp16.safetensors)를 사용했다. 공개 SHA-256 `e9476a13728cd75d8279f6ec8bad753a66a1957ca375a1464dc63b37db6e3916`과 로컬 파일 일치. [모델 카드](https://huggingface.co/Comfy-Org/stable-diffusion-1.5)의 CreativeML OpenRAIL-M 조건을 따르는 외부 모델이다. 제품에 가중치나 외부 서비스를 포함하지 않는다. [Comfy 서버 요청](https://docs.comfy.org/development/comfyui-server/comms_routes)은 승인된 전용 기기의 정해진 노드 조합으로 제한했다. 유료 API 호출은 없었다.
- 시드 513, 384², Euler 14단계로 같은 기준과 프롬프트를 사용했다. 텍스트 경로는 배경과 의상이 달라졌고 VAEEncode와 마스크를 사용한 0.35 변형은 얼굴 차이를 56.89에서 4.10으로 낮췄다. [첫 비교](evidence/art-palette-v1.json)에서는 배경이 상위 세 색을 차지해 두 이미지 모두 허용 오차 36을 넘었다. 1만 픽셀 중 붉은 강조색 50개가 있는 표본에서 기존 검사는 차이 122.03으로 그 색을 놓쳤다. 회귀를 추가한 후 출현 면적이 전체 알파 가중치의 0.1% 이상인 색 구간을 모두 검사한다. 1픽셀 잡음·완전 투명 색은 미검출, 실제 강조색은 거리 0으로 통과했다.
- 같은 입력과 허용 오차로 다시 평가한 독립 검사 v2에서 [텍스트 결과](../../screenshots/canvas-ade-2026-12-15/image-generated.png)는 56.89로 실패, [기준 이미지 결과](../../screenshots/canvas-ade-2026-12-15/image-variation.png)는 최대 16.43, 팔레트 14.39로 통과했다. **사람의 디자인 승인 대기**다. 닫힌 상세 조건에 프롬프트가 중복되던 이력을 수정했고 등록 기기·경로·키를 저장하지 않고 재열기했다. 다음 A08·A09·F04.


### 작업 명세 · A08·09, F04, C04·07

편집자는 공유 가능한 기존 미디어·시안 또는 선택한 파일을 타임라인에 배치한다. 화면에서 먼저 장면을 보고, 음원 구간을 드래그했을 때만 편집 동작을 공개한다. 원본·시작 시점·페이드·분기와 채택은 문서에 남기고 재생 위치와 디코더, 오디오 출력은 로컬에서 회수한다. 연결된 매개변수는 재생 위치와 이득만 바꾸며 자동 재생하지 않는다. 캔버스 밖 이동, 실행 취소, 잘못된 범위, 권한 회수와 재열기에서 이 경계를 검사한다. 동일한 입력을 실시간·오프라인에서 재생하고 저장한 WAV를 별도 FFmpeg로 복호화해 구간별 RMS, 무음, 채택 전후 차이를 대조한다.


### X05·D10·C07 · macOS와 Linux 실행기 분할

- [생산 앱 기록](evidence/cluster.json) · [화면](../../screenshots/canvas-ade-2026-12-15/cluster-assigned.png) · [재현](devices.md). macOS arm64 Electron에서 동일한 .blend를 Blender 5.2.4 Workbench로 1·3 f는 Mac, 2·4 f는 Linux x64 컨테이너에 배정했다. 1 f와 4 f를 겹쳐 보고 재생한 뒤 Linux 결과 4 f를 선택해 해시까지 대조했다. 100,003회 분할 실험은 독립적 해석 평균과 대조했다. Linux가 5천만 표본을 계산하는 중 실행기를 강제 종료하고 재시작해 중단 영수증을 읽었다. 해당 부분만 Mac에 다시 맡기고 이전 렌더도 회수했다. 앱과 실행기 재시작 후에는 명시적으로 다시 연결해야 한다.
- 실패 입력은 중력 9.81 → 49 → 0.01 → 0.11, 높이 10 m, 편차 0이다. 숫자와 단위를 함께 파싱한 테스트를 고친 뒤에도 두 번째 측정 13.447796 s가 틀렸다. 대기열에서 편집으로 복귀할 때 편차가 0.2로 초기화됐다. 설정 상태를 동일 오브젝트 안에서 작업별로 보존해 두 유효 입력을 각각 √(20/g)와 오차 0.001 s 이내로 대조했다. 잘못된 값은 실행되지 않았다. 연결 인증 거부와 프로세스 종료 시 누락된 값을 지우며, 렌더 프레임 채널도 임의로 실행하지 않는다. `devices`와 `cluster` 모두 통과했다.
- 이 Linux 실행기는 동일 Mac의 Docker에 두 CPU를 배정했다. 별도 시스템은 하나만 등록돼 있어 독립 물리 장비 간 검증은 보류한다. 별도 호스트에서 소유자 승인 후 같은 장면과 실행기 버전으로 분할·재시작·실패 재배정·키 회수·중복 방지·재접속을 반복해야 한다. Windows 실기도 후속이다. 다음 A08·09와 F04.


### A08·09 / F04 · 타임라인

- `apps/web/src/ade/timeline`의 장면은 원본 시작·끝, 순서와 연출 메모를 저장한다. 파형에서 선택한 시간을 같은 구간의 자르기·삭제·분할·페이드·역재생·겹쳐 놓기와 편곡에 사용한다. 원곡과 편곡은 동일 시점을 기준으로 전환하며 분기별 반복·음량·방향·음소거를 적용한다. 원본 변경 시 이전 버전 비교는 남기고 채택을 거부한다. 위치와 음량 입력 채널은 자동 재생하지 않는다. 영상은 무음으로 편집하고 담긴 소리가 필요하면 지원 형식에서 별도 파형으로 추출한다. 이 도구의 파일 출력은 스테레오 WAV다.
- 기본 브라우저 [오디오 예약](https://developer.mozilla.org/en-US/docs/Web/API/AudioBufferSourceNode/start)·[오프라인 렌더](https://developer.mozilla.org/en-US/docs/Web/API/OfflineAudioContext/startRendering)·[영상 재생 시각](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/currentTime)을 활용한다. [wav-encoder](https://github.com/mohayonao/wav-encoder) 1.3.0은 직접 의존성이 없는 MIT 모듈로 고정해 PCM 직렬화에 한정했다. 동기 재생·대안 분기·권한과 저장은 제품에서 관리한다. 파일당 32 MiB·열린 미디어 합계 128 MiB, 모노·스테레오, 한 타임라인 5분·음원 합계 10분 이내다. 유효한 캔버스 참조의 경우 해시·식별자만 남기고 타임라인에 원본 픽셀을 복사하지 않는다.
- `task lint:web`, `task test:ade`(Rust 9, 웹 116), `task build:web`, `WA_ADE_SUITE=timeline task test:ade:ui` 통과. [생산 Electron](evidence/timeline.json) · [실제 입력](../../screenshots/canvas-ade-2026-12-15/timeline-wave.png). FFmpeg 8.0.1로 VP9 480×270 25 fps와 440 Hz 모노 PCM을 준비했다. 100~3100 ms 영상과 1600 ms 연결 이미지, 120/100 ms 페이드, 600~2100 ms의 반대 방향·2회 반복·0.25배 편곡을 적용했다. WAV를 FFmpeg로 다시 읽어 202,860 샘플에서 구간 RMS 비 0.24998456, 구간 밖 불변과 마지막 무음을 확인했다. 미리듣기 B·채택·재시작 후 복호화 PCM 해시 일치, 채택 취소 시 A 복원, 1000~2000 ms 삭제 후 무음과 이후 소리 유지. 재생 중 한 표본은 오디오 827 ms에서 영상 원본 967.858 ms로 소스 오프셋 보정 후 차이 40.858 ms였다. 시각·청각에 대한 사람 평가나 지연 상한 보장은 아니다.
- 처음에는 CLI 생성이 화면에 도착하기 전에 이동을 요청하고, 재시작 뒤 닫힌 창의 파형 요소를 참조하는 인수 코드가 실패했다. 현재 창과 실제 요소가 준비된 뒤 검사한다. 이후 과제는 여러 도구의 입력 범위와 찾기 동작을 개선하고 F01·02·03·05를 인수하는 것이다.

### 작업 명세 · 공통 입력과 F05·C09

입력에 연결될 매개변수의 범위를 제작자가 한 번 선언한다. 그 범위를 기본 슬라이더, SDK 수신 검사, 연결 설정과 실제 런타임에서 확인한다. 큰 도구 목록은 접고 이름 검색과 키보드 이동을 유지한다. 데이터 분석은 기존 Papa Parse·수식 평가기·게시한 표를 재사용한다. 편집자는 열과 처리 규칙을 정하고 변환과 검증 결과를 별도 보고서로 남긴다. 두 버전의 자료에서 이전 보고서의 재계산과 현재 입력 결과를 대조한다. 실패한 검사, 접근 금지, 오프라인 재열기, 캐시된 원본 없이 독립 실행, 영향 추적을 확인한다.


### SDK · C07 · 수신 범위와 별도 계측

- 패키지의 `numericInput` 및 HTML·확장의 `controls`는 제목·단위·편집 범위·간격·기본값을 정의한다. 유효하지 않은 상태를 구독자만 받던 문제를 고쳤다. 수신 검사는 메시지와 수신 포트 조합마다 한 번 실행하고 관찰자마다 새 값을 복사한다. 범위·키·종류·잘못된 속성을 TypeScript와 Rust에서 거부한다. `task build:services`, `task test:ade-sdk` [오프라인 설치](evidence/numeric-sdk.json), `task lint:web`, `task test:ade`(웹 118, Rust 4+1+4), `task build:web` 통과.
- 생산 Electron에서 `WA_ADE_SUITE=extension`, `game`, `timeline`, `probe`를 각각 `task test:ade:ui`로 실행했다. [실제 외부 확장·명시 허용·회수](evidence/numeric-extension.json), [Three.js·Excalibur·Babylon.js 재생과 입력](evidence/numeric-engines.json), [외부 입력 → 실행 설정 → 메트릭 → 리플레이](evidence/numeric-probes.json). 기존 [프레임·CPU·GPU·JS 힙](evidence/profile.json), [HP·적·초당 피해](evidence/scene-and-probes.json), [브라우저 앱](evidence/react-channels.json), [Blender·시뮬레이션](evidence/cluster.json)과 함께 C07을 인수했다.
- [화면](../../screenshots/canvas-ade-2026-12-15/probe-values.png)에서 입력점으로 생성한 슬라이더는 0.1~8 m/s, 0.05 간격, 3.2 초기값이었다. 생성·연결을 한 번에 undo/redo하고 속도 3.25, 중력 9.8, 생성률 0.76을 별도 메트릭에서 읽었다. 45 m/s²에서는 적용 중지와 값 회수, 정상 입력에서 수동 재개, 해제 시 원본 표 값 복귀를 확인했다. 원본 CSV·TS·게임 설정은 그대로 두고 실제 시점과 값을 테이프에 기록했다. 처음에 테스트가 화면 너비 720px를 고정값으로 가정했다. 실제 맞춤 배율 97%를 확인하고 레이아웃 안정화 후 입력했다.


### C09·F05 · 선택한 열로 보고서 재현
- 명세. 사용자가 CSV·표·공개한 DB 결과 또는 연결 수열을 골라 입력 조건과 변환식, 분류 열, 오류 정책과 기댓값을 정한다. 다른 열과 비공개 오브젝트를 제외하고 저장 당시의 행과 조건으로 다시 계산할 수 있어야 한다.
- [데이터 분석](../../../apps/web/src/ade/laboratory/)은 기존 표 파서, 수학식 평가기와 SDK를 사용한다. 오류·제외 행과 대입값을 구분한다. 자료 두 열의 사본을 저장한다는 점을 선택할 때 표시하고, 검토 중 변경된 입력·끊긴 원본을 검사한다. 저장 시 개인 또는 팀의 [보관 계약](../../../apps/web/src/ade/assets.ts)을 따른다. 저장된 보고서에는 선택한 열의 원래 값도 들어간다.
- `task lint:web`, `task test:ade`(Rust 9, 웹 123), `task build:web`, `WA_ADE_SUITE=science task test:ade:ui` 통과. [macOS arm64 Electron 44.9.2 생산 앱](evidence/data-reproduction.json), [시나리오](../../../scripts/dev/ade-science-e2e.mjs), [장면](../../screenshots/canvas-ade-2026-12-15/science-bound.png). 6행 중 4행을 사용해 평균 11, 모표준편차 4.47213595499958, 분류별 평균 7과 15를 Node의 별도 계산과 대조했다. 매개변수와 원본 변경 뒤 평균은 16과 19로 바뀌고 기존 결과는 11로 재현됐다. CSV와 사본에 비공개 자료와 미선택 열이 없었다. 재시작 후 결과 해시도 일치했다.
- 재현 시 mathjs와 기존 집계 결과·표시 문구·사본 해시를 대조한다. 오류 한 행을 가진 보고서는 같은 실패를 재현했다. 문구를 바꾼 사본은 불일치했다. 처음에 다른 카드가 검사 버튼을 가려 [편집 중에만 내 화면에서 우선 표시](../../../apps/web/src/CanvasView.tsx)하도록 고쳤다. 문서 순서를 바꾸거나 강제 클릭하지 않고 같은 배치를 통과했다.
- [검사 유형](evidence/verification.json)과 [Lean](evidence/math-proof.json), [실측 예산](evidence/profile.json), [두 검토자 입력](evidence/team-review.json), [스타일 분석](evidence/art-style.json)을 함께 대조했다. 검토 요청·판정 경로와 실제 작가의 최종 미적 승인은 별도다. 다음은 F01 원본 분리와 C04 전체 수명 회귀다.

### UX · 마우스와 키보드로 작업 도구 찾기
- 생성 목록이 길어져 찾을 때마다 전 영역을 훑어야 했다. [Palette](../../../apps/web/src/ade/Palette.tsx)에서는 매개변수·함수·메트릭·규칙과 네 묶음만 먼저 보인다. 묶음을 열면 다른 목록을 접고 방향키로 이동한다. Esc는 한 단계씩 돌아간다. 검색은 전체에서 찾는다. [기본](../../screenshots/canvas-ade-2026-12-15/directory.png) · [미디어 선택](../../screenshots/canvas-ade-2026-12-15/directory-media.png).
- 첫 회귀에서 스크롤바가 사라질 때 검색창 너비가 269→284px로 변했다. 메뉴에 고정 여백을 주고 같은 위치와 크기, 포커스 이동·복귀, 동의어 검색, Enter로 한 번 추가 및 실행 취소를 다시 검사했다. [생산 Electron 실행](evidence/directory.json) `WA_ADE_SUITE=usability task test:ade:ui`. 작은 창의 선택·수치 드래그 취소와 확정·확대·Tab·Esc·재열기 포함. 이어서 겹친 오브젝트와 멀리 있는 출력의 수명을 검사한다.

### F01 · 로컬 코드 이력과 실행 결과를 비교하고 적용
- 명세. 개인 프로젝트 폴더에 연결한 TypeScript 파일의 이력을 보고 변경안에서 테스트를 실행한다. 공유·첫 열기·실행·닫기만으로 파일을 바꾸면 안 된다. 일반 편집의 자동 저장은 유지한다. [연결 파일](../../../apps/web/src/LinkedFile.tsx)의 편집 상태에서 검토 아이콘을 누르면 [변경안과 테스트](../../../apps/web/src/ade/software/)가 열린다. Esc는 기기에 보관하고 ⌘/Ctrl+Enter는 격리 검사를 실행한다. 닫았다가 다시 열면 재검사가 필요하다.
- [기기 이력](../../../apps/desktop/project-history.cjs)은 승인된 폴더 루트의 Git에서 연결 파일을 바꾼 최근 24개 로컬 커밋으로 한정한다. 외부 메타데이터가 필요한 worktree, 다른 경로, 상위 저장소 탐색과 네트워크 가져오기를 허용하지 않는다. 서버 기기 실행의 Git 조회와 달리 실제 폴더 권한과 변경안은 Electron의 로컬 파일 연결에만 있다. 변경안은 프로젝트 파일로 옮기지 않는다. [기존 파일 저장](../../../apps/desktop/project-files.cjs)에 변경안 버전·기존 초안과 원본 해시 검사를 연결했다. 원본이 바뀌면 바뀐 줄을 보여 주고 사용자가 최신 원본과 다시 비교·검사해야 한다. 스테이징·커밋은 하지 않는다.
- 단일 TS 파일 64 KiB, 테스트 32 KiB·최대 16건의 동기 함수와 JSON 입력에 한정한다. 임의 패키지·호스트 API를 노출하지 않는다. TypeScript 진단과 QuickJS 워커, CodeMirror, diff 9를 재사용한다. 첫 통합 빌드는 4 GiB 힙에서 멈췄다. 세 TS 컴파일 소비자를 [같은 워커 진입점](../../../apps/web/src/ade/compute.ts)으로 정리한 뒤 같은 제한에서 `task build:web` 통과. 첫 가격 사례의 기대 통과 건수가 잘못돼 150+1과 150×1의 차이를 확인하고 둘 다 4인 (2,2)를 양성 사례로 넣었다.
- `task test:project-files` 6건, `task test:local-projects` Rust 8·데스크톱 2건, `task lint:web`, `task test:ade`, `WA_ADE_SUITE=code task test:ade:ui` [생산 Electron 44.9.2 macOS arm64](evidence/software.json). 별도 [임시 저장소](../../../scripts/dev/ade-code-e2e.mjs)의 두 버전과 실제 검사를 대조했다. 1/3, 잘못된 형식, fetch 미노출, 검사 취소, 재열기, 3/3, [외부 변경](../../screenshots/canvas-ade-2026-12-15/code-conflict.png), 외부 주석 보존 후 채택·재시작, Git HEAD·인덱스 불변, CRLF와 문서·파일에서 기기 자료 제외 확인. 생성한 테스트 원문과 바이트 대조한 고정 함수만 Node 22.16으로 재실행해 600, 0, 4와 일치했다.

### LOCAL · 원본과 사본, 연결과 재열기
- [기존 폴더·새 파일·연결 충돌 기록](evidence/local-files.json). macOS arm64에서 `task test:local-projects:ui`는 생산 웹과 개발 Electron·debug 서버 및 CLI로 프로젝트 생성 취소, 세 캔버스와 첨부, 사본 격리, 폴더에서 한 번 생성 후 다시 열기, 앱 종료 상태의 CLI, 새 프로필로 이동, 읽기 전용·메뉴 복귀, 기존 개인 프로젝트의 명시적 사본 생성과 원본 보존 10개를 통과했다. 절대 경로만 제외해 보관했다.
- `task test:project-files:e2e`는 개발 Vite·Electron으로 새 파일·같은 원본 선택·실제 내용 편집·외부 저장과 [충돌](../../screenshots/canvas-ade-2026-12-15/local-links-conflict.png)·[재열기](../../screenshots/canvas-ade-2026-12-15/local-links-reopened.png), HTML 입력, 구문 색상·줄바꿈을 검사했다. 구 테스트는 문서 안에서 상시 보이는 서식 버튼을 찾다가 실패했다. 선택한 텍스트 위에 나타나는 실제 도구를 사용하게 바꾼 뒤 원문 전환·undo·redo·포커스와 충돌 시 저장 금지를 다시 확인했다. [별도 기기 설정과 테스트](../../../scripts/dev/project-files-e2e.mjs).
- 별도 [ADE 실제 변경안](evidence/software.json)과 [개인 에이전트](evidence/personal-agent.json)에서 동일 저장 경로를 거쳤다. Linux와 Windows에서의 데스크톱 파일 관리자 인수는 이 기록의 범위 밖이다.

### F03 · C04 · C07 · F05 — 회로·수치 실험과 오브젝트 연결

- 작업 명세. 분석자가 저항을 키보드나 연결한 슬라이더로 바꾼다. 전압·전류 변화, 기준 곡선과 시정수를 비교하고 같은 자료를 그래프와 통계 도구로 보낸다. 편집 권한과 값 범위를 지키고 연결 중 형식 전환은 막는다. 잘못된 입력은 이전 결과를 지우고 복구 후 재계산한다. 회로도·파형·이력·파일과 실행 중 계산을 분리한다.
- `apps/web/src/ade/scenarios/`에서 [RC 회로 해](https://openstax.org/books/university-physics-volume-2/pages/10-5-rc-circuits)로 시간·전압·전류 501행을 계산한다. CSV와 [ngspice 제어문](https://ngspice.sourceforge.io/ngspice-control-language-tutorial.html)을 포함한 .cir을 내보낸다. 같은 실험 도구에 월별 현금 흐름·자유 낙하·시드별 성공 횟수를 제공했다. 실제 회로 제작이나 범용 회로 해석은 범위 밖이다. `channels/{session,local}.ts`에서 분석 및 실험 계산 노드를 화면 표시와 분리했다. 캔버스 밖 분석 오브젝트가 평균을 돌려준다. 전압 파형의 가로축은 원본과 같은 ms다.
- 첫 실행에서 확률 0.3 → 0.5 직후 기존 분포가 CSV에 남아, 입력과 계산이 일치할 때만 결과를 내보내도록 수정했다. 12회 모두 실패할 확률은 부동소수점 오차를 감안해 1/4096과 절대 오차 1e−15 이내로 비교한다. `task lint:web`, `task test:ade`(Rust 9, 웹 127), `task build:web` 통과. `docker build -t workanything:ade-spice-20261215 - < scripts/dev/ade-spice.Dockerfile` 후 `WA_ADE_SPICE_IMAGE=workanything:ade-spice-20261215 WA_ADE_SUITE=scenario task test:ade:ui` 실행. macOS arm64 Electron 44.9.2에서 내보낸 두 회로를 네트워크가 꺼진 Linux ngspice로 독립 계산했다. 1,000개 시점의 최대 오차는 0.00003517 V, 0.00003911 mA 미만이다. 복리식·에너지 보존·시드별 CSV 바이트·연결 끊김과 복구·.wa 재열기까지 통과했다. [기록과 해시](evidence/circuit.json) · [연결 화면](../../screenshots/canvas-ade-2026-12-15/rc-linked.png). 다음은 C04 실행 수명, F02 공간 비교다.

### F02 · 작업 명세 — 평면도와 연결한 공간 모델

- 설계자가 캔버스에서 평면도를 열고, 방을 나누거나 합치고 벽을 드래그·방향키로 이동한다. 편집 중 같은 캔버스의 3D 보기와 수치에 바뀐 위치가 반영된다. 마지막에 한 번 저장하고 Esc·입력 권한 상실·원본 변경으로 중단하면 임시 위치를 지운다. 연결된 층고는 로컬 편집으로 덮어쓰지 않는다.
- 기존 채널·권한·버전·결과 이력·한 번의 undo를 재사용한다. 직교 벽과 미터 단위 한 층을 대상으로 한다. 기본 화면은 도면이나 공간 하나에 집중하고 편집할 때 선택한 방의 도구만 연다. 별도 보기에는 입력 원본을 복제하지 않는다. 기준안과 변경안을 같은 축과 시점으로 비교하고 도면 파일 및 공간 모델을 다른 도구에서 열 수 있도록 한다.
- 독립 검사. 경계·겹침·빈 공간·고립 방과 잘못된 원격 값을 거부하는 단위 테스트, 실제 React/Electron에서의 마우스·키보드·4단계 줌·연결 해제·취소·저장·재시작, 수치 및 내보낸 도형과 3D 메시를 다시 읽어 대조한다. 자기 판단으로 건축 규정 적합성이나 실측을 보증하지 않는다.


### C04 · UX — 보기 단계와 입력 경계

- 요구. 축소된 도구에서 Enter로 조작하고, 이전 위치로 돌아가거나 화면 밖으로 나갔다가 재진입한다. 확대·편집·전체 화면을 구분하고 실행과 렌더링의 수명을 분리한다. 강제 재생과 숨은 입력을 금지한다. `CanvasView`에서 배율 65% 미만의 ADE 및 공통 라이브 오브젝트를 읽을 수 있게 확대하고 직전 위치를 Alt+← 이력에 둔다. 편집 전 미리보기는 입력을 받지 않는다.
- `modeling/{Stage,viewer}`, `game/{Stage,runtime}`에서 WebGL을 놓기 직전 2D 프레임을 보존한다. `math/Editors`는 작은 화면에서 코드와 버튼 대신 결과로 전환한다. 첫 테스트는 배율 34%에서 편집기가 작아지는 문제를 드러냈다. 두 번째는 입력이 비활성화된 미리보기에 P를 보내 펜 도구가 켜졌다. 정상 경로에서 재개 도구가 입력 포커스를 넘기는지, 플레이 영역에서 소비한 키가 선택을 바꾸지 않는지 검사했다.
- macOS arm64 · Electron 44.9.2 · `task lint:web`, `task test:ade`, `task build:web` 통과. `WA_ADE_SUITE=levels task test:ade:ui` [생산 웹](evidence/levels.json)에서 360×287(1,083색) 모델과 360×203(2,356색) 장면의 실제 픽셀 표본을 읽었다. 15틱에서 정지, 연결 해제, 같은 틱으로 복귀, 명시적 재개 후 진행을 확인했다. 노트북 두 번째 셀 값 21은 재시작 후에도 남았다. [노트북 요약](../../screenshots/canvas-ade-2026-12-15/levels-notebook-summary.png) · [타임라인 축소](../../screenshots/canvas-ade-2026-12-15/levels-timeline-overview.png).
- 동일 빌드에서 같은 명령의 SUITE를 [timeline](evidence/levels-timeline.json), [game](evidence/levels-game.json), [model](evidence/levels-model.json), [math](evidence/levels-math.json)로 교체해 재실행했다. 실제 미디어 해제·세 엔진의 각각의 저장과 재생·모델 뷰 4종·수식과 잘못된 셀 복구가 모두 통과했다. 다음 C04의 Linux 외부 창 React 경로, F02.

### C04 · TEAM · HOST — 실제 Linux UI와 13개 실행 유형의 인수

- 실행 명세. Linux에서 협업 서버와 개인 실행 기기 서버를 별개로 두고 데스크톱 게이트웨이를 통해 명시적으로 등록한 한 창을 연결한다. 사용자가 개인 창에 텍스트를 보내고 별도 동작으로 Enter를 누른다. 입력 권한은 화면으로 돌아왔다고 복구하지 않는다.
- `NativeWindowPanel.tsx`에서 입력 모드일 때만 전송할 문자를 보여 준다. 입력란의 Enter는 텍스트만 보낸다. 명시적 키 전송은 비어 있는 입력 옆의 버튼이다. 두 번 클릭, 재전송, 조합 중 Enter로 의도치 않게 원격 명령을 실행하지 않도록 분리했다. `scripts/dev/ade-x11-browser.mjs`가 Linux Chromium 156.0.8078.149로 실제 앱의 React·게이트웨이·Rust 기기 권한을 함께 확인한다. Xvfb 안의 xterm은 테스트용 tee로 실행했다. 터미널의 로컬 에코와 tee 출력은 화면에 각 두 번 보이고, 파일에는 한 줄씩만 기록됐다.
- 첫 입력 대상은 프레임을 그리는 읽기 전용 canvas였다. 실제 클릭 표면으로 검사를 옮기자 편집을 마친 Esc 한 번에 선택도 사라지는 회귀를 확인했다. `CanvasView`에서 같은 키 이벤트를 재처리하지 않도록 수정했다. `WA_ADE_IMAGE=workanything:ade-test-20261215 task test:ade:x11` [Linux arm64 실행](evidence/live-application.json) · [화면](../../screenshots/canvas-ade-2026-12-15/window-browser.png). 480×172의 실제 창, 입력·출력 파일 대조, 네 단계 보기, 축소 후 1.3초간 추가 프레임 요청 0건, 재진입 시 입력 비활성, 연결·프로세스 종료 후 입력 거부를 통과했다. 호스트의 화면·키보드에 연결하지 않았다.
- `WA_ADE_IMAGE=workanything:ade-test-20261215 WA_ADE_MODEL_PORT=18761 task test:ade:team` [생산 웹과 Linux 셀프호스팅](evidence/team-linux-live.json). 명령 수락 후 대상이 WebSocket으로 표시되기 전에 이동하던 테스트를 고쳤다. 재실행에서 두 사용자 동시 편집·각자 undo·오프라인 병합·권한 하향과 회수·재시작·허가한 로컬 모델 응답 검토·새 저장소 복원 후 객체 해시 일치까지 통과했다. 이미지 태그는 재사용하므로 기록의 해시로 구분한다. X11·협업 환경은 같은 macOS 컴퓨터 위의 별도 Linux 환경이다.

| 유형 | 실제 입력과 결과 | 독립 검사·상태 전환 근거 |
| --- | --- | --- |
| Web | HTML·React와 실제 페이지 실행, 세션 중지 | [React 및 격리](evidence/react-channels.json) · [웹 서비스](evidence/live-web-service.json) |
| 3D | 회전·조명·재질·메시·화면 회수 | [원본과 파생 보기](evidence/levels-model.json) · [확대·축소](evidence/levels.json) |
| Game | 입력·별도 상태 관찰·재생 | [세 엔진](evidence/levels-game.json) · [정지 프레임](evidence/levels.json) |
| Shader | 소스 변경·컴파일 오류·복구 | [픽셀 검사](evidence/live-shader.json) |
| Notebook | TypeScript 셀 실행과 오류·재시작 | [실행](evidence/levels-math.json) · [출력 요약](evidence/levels.json) |
| Terminal | 로컬 PTY 입출력, 렌더와 프로세스 종료 분리 | [PTY](evidence/live-terminal.json) |
| Database | 연결 읽기, SQL과 SQLite 사본 셀 편집 | [DB](evidence/live-database.json) |
| API | 실제 요청과 취소·응답·별도 상태값 | [로컬 서버](evidence/live-http.json) |
| Math | 수식·그래프·기하와 검산 | [수치와 키 조작](evidence/levels-math.json) · [배율](evidence/levels.json) |
| Simulation | 물리·경제·확률·회로 실험 | [해석해와 ngspice](evidence/circuit.json) |
| Audio | 파형 구간·편집·재생 해제 | [PCM과 FFmpeg](evidence/levels-timeline.json) |
| Animation | 타임라인·시각 오프셋·모션과 조명 보기 | [재생 시간](evidence/levels-timeline.json) · [3D](evidence/levels-model.json) |
| Application | 정확한 창에 대한 권한·연결·프레임 회수 | [Linux Chromium](evidence/live-application.json) · [macOS 지원 경계](evidence/live-window-mac.json) |

다음은 F02 공간 간 연결 및 GAME 공통 기능의 연속 검증이다.


### F02 · C03 · C07 · UX — 평면도와 3D 보기의 설계 변경 인수

- `apps/web/src/ade/architecture/`는 도면을 10 cm 정수 격자로 다룬다. `channels/{contracts,local,session}`에서 층고를 입력받고 [wa.floor/v1](channels.md) 상태·면적·부피·방 수를 내보낸다. `modeling/gpu`는 모델 뷰어와 WebGL 문맥을 공유하고 화면을 떠나거나 축소하면 놓는다. 별도 3D 보기를 한 단계로 연결하고 취소할 수 있다. 연결된 층고로 평면을 편집해도 기존 높이를 보존한다.
- 1차 전수 검사에서 오른쪽 방에 출입구가 생기면 통로 탐색이 한쪽으로만 진행해 정지했다. 해당 테스트 프로세스만 종료하고 양 끝을 방문하며 방 개수 이내에서 끝내도록 수정했다. 오른쪽 출입구, 역방향 이동, 경계 이동 전수·면적 보존, 분할·합치기, 잘못된 계약·치수, 모델 실측과 가까운 벽 제거를 자동 검사한다. `task lint:web`, `task test:ade`(Rust 9, 웹 132), `task build:web` 통과.
- 처음에는 SVG 선의 조작 영역 너비가 0이었고, 입력 중 도구 배치가 바뀌면 이동량이 달라졌다. 사각형 조작 영역을 두고 처음 포인터를 눌렀을 때의 좌표계로 끝까지 계산한다. `WA_ADE_SUITE=architecture task test:ade:ui`에서 원본을 쓰기 전 드래그로 별도 모델이 바뀌었고 Esc 후 PNG 픽셀이 처음과 일치했다. 키보드 10 cm, 드래그당 한 번의 undo, 방 나누기·이름·합치기, 오류 취소, 기준안 저장·복원 후 다시 undo를 확인했다.
- 같은 각도의 57.6 → 60.8 m² 설계 비교에서 부피 변화 +8.64 m³를 확인했다. SVG를 XML로 읽어 조작 요소 없이 도면과 일치함을 확인했다. GLB를 GLTFLoader로 다시 열어 각 바닥 경계·10개 벽 구간과 세 출입구·높이 2.7 m·부피 164.16 m³를 대조했다. 슬라이더 3.1 m에서 외부 수치 188.48 m³, 범위 거부 시 오래된 값과 영상 제거, 해제·undo·축소, .wa 재열기 후 원본 및 기준안 유지까지 통과했다. [macOS arm64 Electron 44.9.2 실행 및 파일 해시](evidence/architecture.json) · [연결과 수치](../../screenshots/canvas-ade-2026-12-15/floor-ports.png) · [설계 비교](../../screenshots/canvas-ade-2026-12-15/floor-comparison.png).
- 모델은 한 층을 빈 곳 없이 직사각형 방으로 분할한 배치 검토용이다. 면적과 부피는 벽 중심선 기준이고 개구부는 자동 배치한다. 다층 BIM이나 건축 법규 인수를 뜻하지 않는다. 다음은 UI·에이전트의 구조화 결과와 GAME 연속 인수다.

## C01·02·04·07 · 필요한 값만 검토하고 공개하기

기존 [응답](../../screenshots/canvas-ade-2026-12-15/agent-result.png)은 상태·날짜·연결마다 버튼을 보여주고 두 원문 전체를 펼쳤다. [수정할 줄](../../screenshots/canvas-ade-2026-12-15/answer-change.png)을 먼저 읽고 필요할 때 전체 비교와 출처를 펼치게 했다. [숫자 선택](../../screenshots/canvas-ade-2026-12-15/answer-fields.png)에서 Enter로 [메트릭](../../screenshots/canvas-ade-2026-12-15/answer-meter.png)을 만든다. 데이터 항목을 자동 공개하지 않는다.

- Rust CLI `ade/structured.rs`가 기존 서버와 같은 jsonschema 0.33(MIT, Rust 1.71.1 이상, 기본 기능 비활성)을 사용한다. [llama.cpp의 response_format](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)에서 닫힌 스키마를 전달하고 실제로 반환된 JSON과 종료 이유를 별도로 검사한다. [실행법](channels.md)과 설치 스킬에 `--schema`, `--propose`, `--find`를 추가했다. 원문과 수정 목록의 SHA-256을 별개로 수신 기록에 보관한다.
- 웹 `agent/{Result,run,material,publish,fields}`, `patch.ts`, `channels/{contracts,session}`에서 권한, 저장 버전, 변경 내용, 자료형을 확인한다. 기존 diff 9.0.0으로 줄 번호와 실제 전후 변경을 표시한다. 큰 문서는 전체 비교로 전환한다. 평면도·시나리오·규칙·편집 구간의 값만 문맥에 추가했다. URL·원본 파일명·다른 시나리오 설정을 제외하는 단위 검사를 포함했다.
- `task lint:web`, `task test:ade`(Rust 4+1+7, 웹 137), `task build:services`, `task build:web`, 로컬 coder 모델을 지정한 `WA_ADE_SUITE=structured task test:ade:ui`. [Mac ARM64 생산 번들·Electron 44.9.2](evidence/agent-outputs.json)에서 Qwen2.5 Coder 0.5B Q4_K_M이 제안한 0.18 → 0.21과 CSV의 HP 1200, ATK 150을 원문 대조했다. 쓰기 미승인·반복 문자열 거부, [원문 충돌](../../screenshots/canvas-ade-2026-12-15/answer-stale.png), 수신 후 제안 수정 차단, 한 번의 취소와 재실행, 후속 수정으로 수신값 제거, 재열기 후 중복 방지를 검사했다.
- 초기 재현에서 본문을 일반 patch로 쓰거나 복원할 때 공동 의견까지 patch하는 잘못된 테스트를 서버가 거부했다. 전용 textDelete·textInsert와 ADE 데이터 범위로 고쳤다. 채택 직후 서로 모순되는 ‘반영됨’·‘원본 변경’을 함께 보이던 상태도 채택 기록과 원문이 일치하는 동안만 경고를 숨기도록 수정하고 회귀 검사했다. 수치 의미와 생성 품질은 임의의 다른 모델에서 보장할 수 없다.
- 다음은 응답의 파일 묶음 비교와 후속 도구 연결, 같은 문서 안에서 승인한 실험안의 출처 추적이다.

## C01·02·03·05 · 이미지 원본과 응답 세 장의 비교

**사용자 흐름**. 사용자가 아트 원본의 화면과 기획서만 승인한다. 외부 작업자가 [SDK](../../../packages/ade-sdk/README.md)로 시안을 반환한다. 결과와 원본 파일을 확인하고 방향키로 시안을 선택하며, 원본·다른 후보·생성 지시문과 채택 이유를 보존한다.

- `packages/ade-sdk/src/images.ts`의 플랫폼 Blob·Web Crypto, 기존 이미지 디코더·개인/팀 첨부 저장소와 `agent/{output,images,ImageSet}`를 사용했다. 파일명과 선택 순서에 의존하지 않는다. 외부 URL·로컬 경로·중복·다른 MIME·해시 불일치를 거부한다. 실행 중단·자료 교체 전에 권한을 재확인한다. 문서 오브젝트 및 연결 삽입은 하나의 undo이며 첨부 저장 자체와 별개다. [방법과 제한](channels.md).
- `task test:ade-sdk`로 [배포 형태의 모듈과 타입을 별도 오프라인 소비자에서 실행](evidence/sdk-image-reply.json)하고 Node의 SHA-256과 대조했다. `task lint:web`, `task test:ade` Rust 12개와 웹 141개, `task build:web` 후 `WA_ADE_SUITE=images task test:ade:ui`. [생산 번들·Electron 44.9.2·macOS ARM64](evidence/image-handoff.json)의 3D 뷰어에서 실제 원본을 캡처했다. 검토한 WebP 한 장과 기획서만 내려받고, 기존에 ImageGen으로 생성한 세 원본을 그대로 썼다. 이 검사는 파일을 다시 전달하는 과정이며 신규 모델 생성을 호출하지 않았다.
- 잘못된 파일을 섞었을 때 0개, 순서를 바꿔 전달했을 때 3개, .wa에서 원본 바이트 일치, 묶음 취소·다시 실행, [전체 화면 비교](../../screenshots/canvas-ade-2026-12-15/response-compare.png), 키보드로 선택한 [등불](../../screenshots/canvas-ade-2026-12-15/response-chosen.png)과 다른 [후보](../../screenshots/canvas-ade-2026-12-15/response-art.png), 선택 기록과 재열기를 확인했다. 테스트의 선택은 사람의 디자인 승인이 아니다.
- 개발 검사에서 React가 새 오브젝트를 읽기 전에 먼저 이동했고, 같은 이름의 다른 유형이 유형명으로 구분된 사실을 반영하지 못했다. DOM 반영 대기와 명확한 원본 이름으로 교정했다. 최초 전체 화면의 시안이 위쪽에 몰려 화면 중앙으로 옮기고 폭을 1380px까지 썼다. 다음은 동일한 결과를 쓰는 실행 흐름과 .wa 통합 검사다.

## UX · C03 · C07 · 여러 도구를 함께 보는 기본 배치

1. 원본을 이동하지 않고 연결한 도구와 현재 입력을 바로 확인하는 것이 목표다. 여러 번 실행한 실제 .wa에서 원본 오른쪽에는 420px가 비어 있었다. 고정 72px 간격과 너비 368px, 여백 20px이 겹쳐서 편집기가 1,116px 아래로 밀렸다. 화면 밖 실행기를 정지·해제하는 정책에 따라 편집기가 대기를 표시했다. [저장된 HP 1210과 표시했던 1200의 불일치](evidence/paired-layout-before.json)와 [실패 화면](../../screenshots/canvas-ade-2026-12-15/failure.png)을 보존했다.
2. [기존 배치 탐색](../../../apps/web/src/ade/channels/geometry.ts)의 후보에 양쪽 최소 여백을 만족하는 좁은 열을 추가했다. [메트릭과 원본](../../../apps/web/src/ade/channels/Tools.tsx)은 선택 직후 함께 보인다. [편집기](../../../apps/web/src/ade/game/transport.ts)는 원본 옆 빈터를 우선하며, 사용자가 옮긴 기존 카드와 실행 권한은 건드리지 않는다. 정지 정책을 해제하지 않았다.
3. `task lint:web`, `task test:ade`의 Rust 12개와 웹 142개가 통과했다. 정렬과 무관한 배치, 최소 여백, 별개 읽기 도구와 충돌하지 않는지 검사했다. `WA_ADE_DEV=1 WA_ADE_SUITE=journey task test:ade:ui`에서 같은 배치의 12단계를 통과했다. 생산 번들 및 전체 도구별 UI 재검사를 계속한다.

## UX · C04 · 키보드로 도구를 찾고 열고 닫기

- [오브젝트 평가 기준](../../design/object-ux-review.md)에 따라 1,000×720 Electron의 오브젝트 추가 검색, 선택, Ctrl+휠 축소, Enter, Tab, Escape와 전체 화면을 확인한다. 축소 보기는 작은 조작 요소를 제거하고, 편집은 가능한 경우 바로 주 입력을 받도록 한다. [화면별 검사](../../../scripts/dev/ade-audit-e2e.mjs)는 오브젝트 내부의 실제 표시 상태에서 클리핑, 가로 넘침, 포커스 위치와 꺼내지 않은 버튼을 검사한다. 27종 중 템플릿 3종과 실행 기록 1종을 제외하고 팔레트로 추가했다.
- 검사에만 쓰는 axe-core 4.14.1을 루트 개발 의존성에 고정했다. MPL-2.0, Node 4 이상, 런타임 의존성 없음, 설치본 약 3.4 MB. 제품에 번들하지 않는다. 실제 앱의 각 패널에 대해 WCAG 2.0/2.1/2.2 A·AA 관련 규칙을 실행한다. 미확정 노드, 외부 프레임, 읽기 프로그램과 실물 터치 기기는 별도다. 자동 검사만으로 접근성 적합 판정을 하지 않는다.
- [첫 검사](evidence/ux-audit-before.json)에서 시간 편집의 숨겨진 파일 입력, 비동기 로딩 때 남은 본문 포커스, 역할이 없는 래퍼의 중복 이름, 축소한 매개변수에 남은 비활성 입력을 발견했다. [첫 포커스](../../../apps/web/src/ade/focus.ts)는 보이는 대상만 선택하고 로드가 늦으면 그 카드가 여전히 포커스를 가진 경우에만 연결한다. 타임라인은 키보드로 재생할 수 있는 편집 영역을 지정했다. 작은 매개변수는 값과 비율을 그린다.
- `task lint:web`, `task test:ade`, `WA_ADE_DEV=1 WA_ADE_SUITE=audit task test:ade:ui`와 같은 환경의 `usability`가 통과했다. 27종 모두 미리보기의 버튼과 축소 보기의 조작 요소가 없었다. 수치 입력과 작은 그래프의 전체 화면은 선택 도구에서 열었다. 후속으로 버전 기록의 다중 선택과 좁은 화면을 점검한다.

## GAME · C01·02·03·04·05·07·09 · 한 파일의 12단계

- ADE 공통 기능의 연속 사용을 검증했다. macOS arm64, Electron 44.9.2에서 `task build:web` 후 `WA_ADE_CODER_PORT=18763 WA_ADE_SUITE=journey task test:ade:ui`. 사용자가 허용한 로컬 추론만 사용한다. [테스트](../../../scripts/dev/ade-journey-e2e.mjs), [실행 파일 SHA-256·입력·제안·시드·결과](evidence/linked-journey.json), [화면 모음](../../screenshots/canvas-ade-2026-12-15/README.md). 이전 실행의 [배치 실패](evidence/paired-layout-before.json)를 재현하는 오브젝트 간격이 포함되어 있다.

| 단계 | 실제 조작과 대조 |
| --- | --- |
| 1 | 로그인 없는 개인 프로젝트에서 원래 세계관과 목표, 캐릭터 설명, CSV의 1200·150·80을 읽고 설명을 보탰다. |
| 2 | 기획서와 승인한 이미지 1개를 외부 작업 요청으로 내보내고, 이 작업에서 ImageGen으로 제작한 서로 다른 원본 3개를 SDK 응답에 사용했다. 자동 검사에서 재과금하거나 새 이미지를 만들지 않았다. 다른 파일을 거부하고 순서를 바꿔도 해시가 맞았다. 방향키로 등불을 골라 이유와 원본을 저장했다. |
| 3–4 | 선택한 자료와 연결된 절차적 캐릭터를 만들고 28° 회전, 프레임 변화, Hood 재질과 셰이더를 확인했다. 지정된 캐릭터 구성 방식이다. 임의의 사진으로부터 메시를 복원하는 기능은 검증하지 않았다. |
| 5 | 검토한 모델을 명시적으로 장면에 적용했다. 같은 모델과 장면, 진입점을 받은 로컬 Qwen2.5 Coder가 허가된 TS 한 곳의 0.18→0.21 변경을 제안했다. 운영자가 diff를 채택하고 Three.js r186의 실제 빌드·플레이와 테이프에서 재질·상수를 대조했다. 에이전트가 임의로 편집·실행을 승인하지 않는다. |
| 6–7 | [장면](../../screenshots/canvas-ade-2026-12-15/journey-stage.png) 안 버튼·입력·텍스트 0개, 실제 이동·선택·행동·정지. [별도 편집기와 메트릭](../../screenshots/canvas-ade-2026-12-15/journey-live.png)에서 1210·151·81과 같은 tick의 HP 변화, 재개·기록을 확인했다. |
| 8–10 | 실험 에이전트에 허용한 조건은 seed 7341, 각 10,000회와 대안별 숫자 후보였다. 승인 후 독립 실행한 기준 76.97%, A 78.70%, B 80.10%, C 79.02%를 별도 계산의 횟수·입력별 집계·분포와 대조했다. 기준 실패 입력에서 종료 2초 전으로 이동한 뒤 HP 0·패배까지 재생했다. |
| 11 | 세 대안 중 목표 구간 중앙에 가장 가까운 A를 선정해 이유와 HP 1220을 저장했다. 기존 실험 네 개의 결과와 대안의 재측정 서명이 유지됐다. 이 선택 규칙은 세 대안 사이의 예시이며 기준보다 개선됐다는 통계적 판정은 하지 않는다. |
| 12 | 오브젝트 76개인 같은 .wa를 재열었다. 핵심 13개 내용·설정, 기획서·코드·표 변경, 결정 이유를 다시 확인했다. 자동 실행 0건. 명시적 기준 재실행도 7697/10000으로 일치했다. |

- G16·17의 다른 엔진 동작은 [공통 스테이지](evidence/engines.json)와 [화면·메트릭 분리](evidence/scene-and-probes.json)로 별도 검사했다. 아트의 사람 검토는 별도 상태다. 다음은 좁은 입력 화면, 실제 두 기기와 제품 전체 검사다.

### UX · C04 · 키보드와 네 단계 보기

- 목표는 1,000×720 작업 창에서 선택 후 Enter로 바로 작업하고 Esc로 원래 캔버스에 돌아오는 것이다. [수정 전 관찰](evidence/ux-audit-before.json)에서 축소 후에도 슬라이더가 남고, 타임라인이 숨은 첨부 입력에 포커스를 보내고, 이름을 지원하지 않는 컨테이너에 ARIA 이름이 있는 경우를 재현했다. `Surface.tsx`, `signals.tsx`, `focus.ts`, `CanvasView`, `timeline`에서 전체 보기의 이름 있는 영역, 축소 전용 정적 바, 숨김·비활성 제외, 게으른 로딩 후 본문 첫 입력을 적용했다. 첫 프레임의 로딩 표시가 검사 대상에 섞이지 않도록 `scripts/dev/ade-audit-e2e.mjs`에서도 본문과 폰트 준비를 기다린다.
- macOS arm64 · Node 22.16 · Electron 44.9.2 생산 웹 `WA_ADE_SUITE=audit task test:ade:ui` [결과](evidence/ux-27.json). 실제 개인 .wa에서 27종 × 4단계 108개 상태를 검사했다. 축소 시 조작 0, 미리보기 버튼 0, 편집 중 조작 잘림·가로 넘침 0, 전체 보기 Tab 내부 이동 및 종료 후 캔버스 복귀 27/27. 매개변수 미리보기의 슬라이더는 직접 조작을 유지한다. [화면 묶음](../../screenshots/canvas-ade-2026-12-15/README.md).
- 미리보기·편집·전체 보기 81회에 로컬 axe-core 4.14.1의 WCAG 2 A·AA / 2.1 A·AA / 2.2 AA 규칙 태그를 적용했다. 오브젝트 내부의 확정 위반 0. 자동 판정이 보류된 색 대비 9상태는 불투명 배경까지 얻을 수 있는 CSS 쌍 15개를 추가 계산했다(4.834~15.184). 그래픽끼리 겹친 픽셀, 사용자 제공 iframe 내부, 스크린리더 실기 및 전체 WCAG 준수 판정은 이 검사의 범위를 벗어난다. 다음은 선택 범위와 좁은 화면 입력이다.

### UX · C05·C06 · 버전 범위

`history/Scope.tsx`의 다중 선택 목록은 오브젝트 수에 무관하게 Tab 한 번으로 진입한다. 방향키와 Home·End로 이동하고 Space로 포함 여부를 바꾼다. 검색 필터가 바뀌어도 선택과 개수를 유지한다. macOS arm64 생산 웹 `WA_ADE_SUITE=history task test:ade:ui` [실제 입력과 재열기](evidence/history-scope.json), [화면](../../screenshots/canvas-ade-2026-12-15/history-scope.png). 마우스와 키보드로 범위를 바꾼 뒤 CLI 동시 편집을 보존하고 코드의 일부만 병합·실행 취소·다시 실행했다. `WA_ADE_SUITE=branches task test:ade:ui` [세 분기·충돌·화면 비교](evidence/history-hunks.json)도 통과했다. 다음은 좁은 화면과 전달 상태다.

### X05·D10 · 작업 응답이 끊긴 경우와 잘못된 장면

- [두 소유자의 사전 승인과 재현](devices.md) 절차와 `scripts/dev/ade-paired.mjs`를 추가했다. 서비스와 앱의 `apps/compute-host/protocol.ts`를 공유하고, 별도 HTTP 소비자가 실제 이력·결과를 검증한다. 설정·키는 소유자 전용 파일에서만 읽고 승인한 루프백 포트 두 곳에 새 소켓으로 접속한다. 기기 검색, 원격 셸, 자동 포트 전달이나 설정 변경은 없다.
- macOS arm64 · Node 22.16.0 · Blender 5.2.4. 전용 루트 두 곳과 기존 자체 완결형 장면을 사용해 `task test:ade:paired -- --local`을 실행했다. [디스크에서 읽은 결과 대조](evidence/paired-workers.json). 중복 ID와 주소, 익명 접속, 충돌하는 작업 거부. seed 7341에 표본 100,003개를 네 구간에 배정했다. 높이 10, 중력 9.81, 높이 균등 변동 ±20%에서 관찰 평균 1.425045초와 균등분포의 적분값 1.425445초 차이는 0.000401초 미만이다. 작업 접수 응답을 읽지 않고 소켓을 닫았다가 같은 키로 다시 요청했다. 잘못된 장면 해시는 SOURCE_CHANGED로 실패하고 기존 결과를 돌려주지 않았다. 다른 실행기에 올바른 버전으로 배정한 뒤 네 장의 1920×1080 PNG 헤더·SHA-256·프레임·입력 버전을 확인했다. 두 저장소의 해당 실행 기록 9건에서 성공 8건·실패 1건, 중복 0건이다.
- [다른 OS 프로세스를 실제 중단한 기록](evidence/cluster.json)과 이번 검사는 물리 Mac 한 대에서 실행했다. 이 세션에서 허용된 물리 컴퓨터는 한 대다. X05·D10 및 이를 포함한 DOMAIN·PLATFORM은 미체크다. 서로 다른 물리 기기에서 같은 절차와 기기 한 곳의 실제 장애·재접속을 확인할 때 마무리한다. 다음은 ADE의 입력 집중과 채널 동작이다.


### SDK · C03·07 · UX · 실제 전달이 있을 때만 움직이는 선

- 한 번에 여러 값을 보내는 동안 매번 출발점으로 돌아가는 현상을 줄인다. [ChannelHost](../../../packages/ade-sdk/src/host.ts)는 호스트에만 `watchActivity(linkId, listener)`를 제공한다. [계약과 예](channels.md). 값·사용자·시간을 넘기지 않고 수신자가 있는 실제 상태·이벤트 또는 명령 요청과 응답의 종류만 보낸다. 구독을 시작할 때 받은 과거 값에는 표시하지 않는다. 한 수신자가 끊거나 관찰자가 실패해도 섞이지 않도록 검사했다.
- [앱 밖에서 실행](evidence/sdk-activity.json)한 `task test:ade-sdk`는 빈 디렉터리에 패키지를 오프라인 설치하고 strict TS 6.0.3으로 예제를 컴파일했다. request → state → reply 순, 종료 후 오브젝트·연결·대기 모두 0. `task test:ade`에서 거부, 회수, 제거와 관찰 중 변경도 검사한다.
- React의 `channels/Tools.tsx`는 SVG로 270ms 동안 한 번에 한 표시를 보낸다. 새 값 때문에 진행 중인 표시가 출발점으로 되감기지 않는다. 요청은 반대 방향이다. 숨겨진 문서와 동작 줄이기, 끊긴 연결에서 정지한다. 전달 데이터는 합치거나 지연시키지 않는다.
- macOS arm64 생산 웹 `WA_ADE_SUITE=motion task test:ade:ui` [실측](evidence/delivery-motion.json). 실제 포인터 60단계 이동 중 서로 다른 61개 값·508ms, 두 선의 위치는 각각 3→99%에 도달했다. 움직임 줄이기는 60개 값·500ms, 이동 표시 0프레임이며 그래프는 갱신됐다. 중간에 설정을 바꾸면 즉시 정지했다. Esc와 실행 취소로 그래프와 문서 값을 복원했다. 측정은 현 기기의 한 입력 사례이며 최소 프레임률 보장은 아니다. 다음은 양끝 이동이다.

### C03 · UX · 연결을 지우지 않고 한쪽만 바꾸기

- 목표는 오브젝트 설정과 검토 기록을 가진 선을 유지하며 계산기 또는 측정기를 교체하는 것이다. `channels/WireTools.tsx`는 선택된 선의 두 끝만 표시한다. 다른 오브젝트로 끌거나 누른 뒤 방향키와 Enter를 쓰면 된다. 한쪽 포트를 고정하고 반대편에서 형식이 맞는 빈 입력만 제시한다. 움직이는 중, 빈 공간에 놓거나 Esc를 누르면 원본을 유지한다. 잘못된 대상은 거부하고 명시적 오류를 보인다.
- [editLink.ts](../../../apps/web/src/ade/channels/editLink.ts)와 `session.ts`는 현재 저장된 양 끝과 버전을 확인하고 같은 ID에서 출발·도착·계약을 한 트랜잭션으로 쓴다. 기존 색·댓글·잠금과 관계없는 필드를 덮어쓰지 않는다. 서로 다른 버전을 동시에 편집하면 선택하지 않은 조합이 나오지 않도록 바뀌지 않은 쪽도 같은 트랜잭션에서 교체한다. Yjs 두 복제본의 반대쪽 변경·복제·실행 취소 및 후보 필터를 [단위 검사](../../../apps/web/src/ade/channels/editLink.test.ts)했다. `task lint:web`, `task test:ade` Rust 12건·웹 38파일 147건 통과.
- macOS arm64 생산 웹 `WA_ADE_SUITE=rewire task test:ade:ui` [결과](evidence/rewire.json). 포인터 미리보기 때 원래 그래프를 유지하고 취소·형식 거부 후에도 변경 0. 입력 교체 후 이전 그래프는 비우고 한 번의 취소·다시 실행으로 복구했다. 키보드로 출력을 새 식으로 교체하고 0~2 구간의 x² 201개 점과 .wa 재열기를 검사했다. 실제 팀의 확장 승인 변경은 별도 인수한다.

### TEAM · C03 · 실제 두 계정의 연결 교체

macOS arm64 · 생산 웹 · Chromium · 전용 저장소의 wa-server와 독립 브라우저 두 개에서 `WA_ADE_MODEL_PORT=18761 task test:ade:team` [실행](evidence/team-rewire.json). 세션 1만 확장 전달을 승인했고 다른 계정은 값을 받지 못했다. 같은 선 ID를 새 출력으로 옮기자 두 계정이 동일한 변경을 관찰했다. 새 조합은 전달이 거부되고 실행 취소로 예전 선을 복원해도 승인이 살아나지 않았다. 최초 사용자만 다시 허용하자 그 화면에서만 2.6을 측정했다. [상대 화면](../../screenshots/canvas-ade-2026-12-15/team-rewired.png). 오프라인 복구·권한 회수·확장 수정·개인 undo·백업 및 별도 저장소 복원·로컬 모델 응답 재호출 없음까지 통과했다. 다음은 좁은 화면의 빈 입력 영역이다.

### UX · C01 · X01 · 세 가지 너비에서 편집과 복귀

- 목적은 좁은 화면에서도 읽을 수 있는 크기로 직접 입력하고, 키보드와 터치로 같은 작업을 끝내는 것이다. [실행 전 실패 기록](evidence/narrow-before.json)에는 목표란 대신 바깥 영역으로 간 초점, 세로 90px의 문서 입력창, 자동 완성 창을 닫은 뒤 남은 Esc 처리 속성, 오버레이로 인해 높이가 0이 된 본문, 서식 기호가 화면에도 나타난다고 가정한 잘못된 검사를 보존했다.
- [useWorkspaceFocus.tsx](../../../apps/web/src/ade/useWorkspaceFocus.tsx)와 [focus.ts](../../../apps/web/src/ade/focus.ts)가 한정된 폭이나 높이를 감지한다. 편집을 시작한 넓은 도구만 같은 창 안에서 펼친다. 미리보기, 직접 조절할 수 있는 값·함수·메트릭, 게임은 그대로 둔다. [CanvasView](../../../apps/web/src/CanvasView.tsx)는 도구 막대 여백을 두고 본문이 준비된 뒤 처음 편집할 필드로 초점을 옮긴다. 다른 곳을 직접 누른 경우 초점을 다시 가져오지 않는다. 좁은 창에서 에이전트 목표·자료를 바로 조작하고, 읽기·전달·제안 각각의 이름까지 눌러 선택한다. 읽기를 눌러도 외부 전달이 선택되지 않는다.
- [실행 문서](../../../apps/web/src/ade/documents/Document.tsx)는 동일한 CodeMirror를 유지하고 서식·슬래시 메뉴를 작업 영역 안에 띄운다. 메뉴가 열린 Esc는 메뉴만 닫고 다음 Esc는 편집을 종료한다. CSS 높이 708px 중 아래 78% 지점 터치 → 한글 입력 → 굵게 → 실제 원문 `**실험 계획**`과 렌더된 글자 확인 → 실행 취소 → 원문 `실험 계획`을 서버에서 읽었다. Playwright의 문자열 입력을 사용했다. 한글 조합기·가상 키보드 실기 시험은 별도다.
- macOS arm64, Chromium 156, 생산 웹·분리된 로컬 서버에서 `WA_ADE_RESPONSIVE=1 task test:ade:team` [통과](evidence/responsive.json). 1440×900, 강제 대비·동작 줄이기 1024×768, 터치·DPR 2·동작 줄이기 390×844에서 실제 휠 50/100/200/100%, 슬라이더 드래그 중 Esc와 편집 종료 Esc, 함수 초점, 측정기 확대·키 입력·복귀를 확인했다. 23개 편집기마다 접근 불가능한 컨트롤·가로 잘림 0건, OS 전체화면 전환 0건, 선택·카메라 좌표 오차 1px 이하, 편집 후 캔버스 초점 복귀. 두 사용자 수렴·회수·별도 저장소 복원도 같은 실행에서 확인했다.

### A01 · C01 · 큰 이미지 비교 시 원본과 화면용 픽셀 구분

- [픽셀 읽기](../../../apps/web/src/ade/art/pixels.ts)에서 가져오기 시 크기만 필요하면 비트맵의 치수를 읽고 해제한다. 목록은 긴 변 240px, [에이전트 비교](../../../apps/web/src/ade/agent/ImageSet.tsx)는 640px, 채널에 연결되지 않은 아트의 기본 미리보기는 최대 960px로 읽는다. 페인팅·채널 측정에는 원래 크기를 사용한다. 파일·버전·승인 대상과 썸네일을 구분한다.
- macOS arm64, Electron 44.9.2, 개인 .wa에서 `WA_ADE_SUITE=images task test:ade:ui` [비교 결과](evidence/image-extent.json). 참고 파일은 430×466, 세 후보는 각각 640×640으로 표시했다. 프로젝트에서 원본을 다시 읽어 SHA-256을 일치시켰고 잘못된 파일 거부, 후보 선택과 이유, 1회 취소·복원까지 확인했다. 이번 실행에서는 보존한 원본을 재사용했다. 작품 적합성의 사람 승인은 여전히 별도다.

### UX · C01 · X01 · 편집 도중 가로와 세로 전환

- [첫 측정](evidence/narrow-before.json)에서 900px로 돌아간 직후 캔버스가 여전히 직전 390px 레이아웃에 맞춰 배율 54%로 시작했다. 작은 미리보기에서 Enter를 누르면 원래대로 읽기 쉬운 배율로 이동하므로 편집 전후의 비교 기준이 달랐다. [브라우저 검사](../../../scripts/dev/ade-responsive.mjs)에서 캔버스 자체의 크기가 반영된 다음 최초 위치를 정했다.
- macOS arm64 · Chromium 156 · 생산 웹 4452a415… · `WA_ADE_RESPONSIVE=1 task test:ade:team` [재검사](evidence/rotation.json). 화면을 900×760 → 844×390 → 390×844 → 900×760으로 바꿔도 목표와 문서 입력란의 포커스·커서·초안을 유지했다. 마지막 문자 앞의 원래 위치에 문자를 넣고, Esc 후 목표 (251,159) 100%, 문서 (190,127) 95%로 각각 동일하게 돌아왔다. 23개 편집기와 두 사용자 복구 검사를 함께 통과했다.

### C03 · UX · M01 · 화면 밖 계산과 데이터 전달

- 질문은 많은 오브젝트를 배치한 캔버스의 반대편으로 이동하더라도 앞에서 편집한 값이 살아 있는지다. [CanvasView](../../../apps/web/src/CanvasView.tsx)는 화면 밖의 값·함수·측정기만 컨테이너까지 제외한다. 선택·편집·포커스가 있거나 초안·실행 상태를 가진 도구는 유지한다. [CanvasChannels](../../../apps/web/src/ade/channels/session.ts)는 컴포넌트가 없는 동안에도 수신·계산·발행을 담당한다. 검색·연결선으로 이동하면 그 위치의 오브젝트를 다시 그린다.
- [시험](../../../scripts/dev/ade-density.mjs) · macOS arm64 M1 Max, Chromium 156, DPR 1, 1420×910. 매 실행마다 새 저장소와 브라우저 프로필, 로컬 HTTP·WebSocket, 지연 주입 없음. 복구 시험 전 별도 문서 1개에 입력→함수→메트릭 100조, 먼 끝의 수신자 하나까지 301개와 201선을 배치했다. 좌우 각 90px의 휠과 60단계 드래그에서 3.87을 저장하고 수신값 7.74를 반대편·복귀 후 모두 대조했다. 독립 그룹은 계속 2.5였다.
- `WA_ADE_DENSITY=1 task test:ade:team` [최종 실행](evidence/dense-canvas.json) · [서버·번들·측정 조건과 전체 비교](evidence/density-runs.json). 첫 화면의 본문 301 → 3개. 브라우저 요소는 전체 1,652 → 본문만 줄였을 때 1,354 → 컨테이너도 제외한 뒤 162개였다. 최종 두 번의 근처·반대편·복귀 본문 수 3/4/3, 요소 162/183/162. 최초 두 성공의 드래그 p95 18.8/19.4ms, 최종 19.2/19.1ms. 휠 프레임 간격 p95는 16.7~16.8ms 범위였다. 입력 이벤트에서 값과 일치한 DOM 변경 직후 다음 프레임 콜백까지의 측정이다. 요소 수 감소를 확인했으며 속도 향상이나 물리 디스플레이·원격 지연으로 해석하지 않는다.
- 한 번은 복원 직전 생산 웹 폴더를 다른 빌드가 갱신해 최초 번들과 나중 청크가 달라졌다. 측정은 통과하고 복원은 실패한 실행도 분리해 보존했다. [팀 시험](../../../scripts/dev/ade-team-e2e.mjs) 시작 시 검증한 번들을 매 실행의 임시 폴더에 고정한 뒤 기준과 변경 버전의 협업·회수·복원을 통과했다.

### D01 · D03 · C01 · C03 · 3D 원본이 있는 경우에만 렌더링과 발행

- 범용 3D를 팔레트에서 추가하려는 사용자가 원하지 않은 게임 예제를 먼저 편집하게 되는 문제가 있었다. [공통 파일 열기](../../../apps/web/src/ade/FileDrop.tsx)에서 파일 선택과 끌어놓기를 같은 처리기로 보낸다. [작업 수명](../../../apps/web/src/ade/useOperation.ts)은 취소·작업 전환 시 요청 중단을 관리한다. 입력 변경은 권한과 버전을 다시 확인하고 한 번의 변경으로 남긴다.
- [3D 작업](../../../apps/web/src/ade/modeling/ModelView.tsx)은 새로 추가된 경우에만 원본을 기다린다. 배치한 직후 편집 상태에서는 내 파일과 명시적인 ‘예제로 시작’ 두 가지를 제공한다. 일반 미리보기에는 버튼이 없다. [채널](../../../apps/web/src/ade/channels/local.ts)은 빈 상태의 원본 ID 및 삼각형·정점·관절 출력을 비운다. 늦은 측정도 폐기한다. 에이전트 입력에서 이 상태를 제외하고 기존 절차적 모델·연결 보기·이미 가져온 원본은 보존한다. [테스트](../../../apps/web/src/ade/channels/modelSource.test.ts)의 첫 검사에서는 빈 원본에 데이터가 없을 것으로 기대했으나 전송 자체가 거부되었다. 거부를 명시적으로 확인하도록 고쳤다.
- macOS arm64 · Electron 44.9.2 · 생산 웹 · `WA_ADE_SUITE=geometry task test:ade:ui` [통과](evidence/model-import.json). 키보드로 열기 후 취소, 모델 둘 드롭 거부, BIN을 먼저 놓아도 glTF 원본과 정렬·해시 일치·8개 삼각형, 한 번의 실행 취소로 빈 상태, 직접 선택한 뒤에만 예제 렌더링. OBJ·FBX·USD·GLB(6,796△)와 외부 참조 거부, 애니메이션 트랙과 조명·재열기까지 재확인했다. 8개 삼각형 파일의 메시 검사 경고는 유지한다.

### A01 · UX · 이미지 파일 열기

[아트](../../../apps/web/src/ade/art/Art.tsx)도 [공통 입력](../../../apps/web/src/ade/FileDrop.tsx)을 쓴다. 3D에서는 모델과 의존 파일을 함께 받고 이미지 한 장을 여는 곳에서는 여러 장 중 임의의 첫 장을 저장하지 않는다. 사용자가 파일을 하나만 놓아 다시 시도할 수 있다. macOS arm64 · Electron 44.9.2 · 생산 웹 · `WA_ADE_SUITE=art task test:ade:ui` [통과](evidence/art-import.json). 다중 파일 거부 직후 첨부 없음, 올바른 원본 드롭과 다른 파일 선택, 두 SHA-256 대조, 픽셀 비교, 레이어·마스크·그리기 취소·재열기까지 확인했다.

### LOCAL · TEAM · SDK · 공통 바탕 회귀 (2026-12-15 KST, 파일 입력 적용 시점)

- 관련 파일만 `task fmt:rust:files`, `task fmt:web:files`, `task fmt:client:files`와 프로젝트 Prettier로 정리했다. 첫 전체 검사는 큐의 중첩 map이 두 번째 포맷에서 달라져 멈췄다. 해당 파일만 다시 포맷하고 멱등성을 대조했다. 기존 실행 스크립트의 관계없는 줄바꿈은 유지했다.
- [두 번째 task check](evidence/check-import.json). macOS arm64에서 포맷·clippy·타입, Rust 401개 통과와 조건부 21개 미실행, 웹 109개 파일 660개 통과, 데스크톱 71·설치 정책 9·창 호스트 34·기기 호스트 6·IDE 호스트 2 통과. 빌드와 자체 Markdown 링크·예시·JSON 검사를 통과했다. 외부 URL·앵커 및 선택적 로컬 산출물은 검사 범위 밖이고 큰 번들과 의존성 주석 경고가 있었다. 이 빌드에는 후속 명령 검색 변경이 포함되지 않았다.
- [별도 task e2e](evidence/collaboration-e2e.json). 두 독립 Yjs 참여자와 CLI로 동시 쓰기, 오프라인 충돌·중복 재전달, 사용자별 undo/redo, CLI·스킬, 확장 보존, 보기 전환과 권한 회수, 저장 응답 직후 종료·재시작, 새 저장소로 복원·재편집 등 11건 통과. 브라우저·다른 물리 기기의 실행과 구분한다.
- [실제 로컬 파일 회귀](evidence/file-regressions.json). `task test:project-files`, `task test:local-projects`, `task test:local-projects:ui`, `task test:project-files:e2e`, `task test:base64-images:ui` 통과. 새 프로필에서 3개 캔버스·내장 첨부 이동, 기존 폴더 파일 변경·외부 변경 충돌·재읽기, 앱 종료 뒤 CLI 왕복, 원본 보존, Base64 이미지의 개인·팀 저장·실제 보기 권한 거부를 확인했다.
- [task test:ade-sdk](evidence/sdk-isolated.json). 새 소비자 프로젝트에 로컬 배포 파일을 오프라인 설치했다. TypeScript 6.0.3 엄격 검사, 채널과 사용자 정의 도구·이미지 응답·확장 패키지 조립, 요청 → 상태 → 응답, 측정값 12.5와 18, 종료 후 오브젝트·연결·처리 중 요청 모두 0. Node 24.18.0과 npm 오프라인 모드에서 `task skills:check`도 통과했다. skills 1.7.4가 격리된 Codex 복사 설치에서 8개 파일과 패키지 내부 참조를 확인했다.

### UX · 기존 화면과 키보드 명령의 호환성 (2026-12-15 KST)

격리된 실서버, 별도 계정과 실제 React 화면에서 기존 UI 시안도 같은 명령 검색·선택 모델을 거치는지 확인했다. [네 차례의 실행, 실패 지점·소스 해시·판정](evidence/design-states-recovery.json)을 남겼다. 첫 실행은 네 건 모두 시간 초과였다. 캔버스 본문 전체의 `inert`가 시안의 선택 레이어까지 막아 클릭을 상위 카드에서 받았다. 잠기지 않은 공유 가능한 시안의 선택 레이어를 열고, 조작 중이 아닌 내부 프레임과 복구 동작은 따로 막았다. 다중 선택 시 이미 없어진 안내 문구를 찾던 검사는 두 프레임의 비활성, 키 입력 차단과 원문 불변을 직접 검사하도록 바꿨다.

고정 스트림을 루트 수신 직후 중단하면 미완성 개인 초안에 아직 루트 요소가 없다. 기존 조작은 이 초안을 기준으로 다음 생성을 막지만 사용자가 이유를 알기 어려웠다. 생성 기준 선택란의 오류에서 정식 화면으로 전환하는 방법을 표시한다. 원본을 자동 대체하지 않는다. `task test:web:e2e -- design-prototyping-states.e2e.ts --max-failures=1` 4/4. 긴 한글·선택 및 키보드, 실제 viewer와 403, 잘못된 JSON·다른 사람의 후속 변경, 취소 초안 재열기 후 명시적으로 새 실행 ID를 받아도 문서가 그대로임을 확인했다. 합성 IME 이벤트와 고정 스트림이며 실기 IME나 모델 호출 판정에는 쓰지 않았다.

`WA_ADE_SUITE=audit task test:ade:ui`에서 [생산 화면 27종 × 4상태](evidence/audit-production.json)를 다시 측정했다. 파일을 기다리는 3D·아트부터 기존 실행 기록까지 미리보기·축소·편집·전체 보기와 Esc 복귀를 조사했다. 두 파일 도구에서 편집 진입 시 파일 열기에 포커스된다. 다음 변경인 추가 메뉴 위치는 별도의 입력 검사로 분리했다.

### UX · TEAM · 보기 전용으로 바뀐 직후의 명령 검색 (2026-12-15 KST)

`WA_ADE_RESPONSIVE=1 task test:ade:team`의 [격리 팀 인수](evidence/command-viewer.json). 실제 편집자를 viewer로 변경한 직후 `함수`를 검색했다. [이전에는 매 행에 같은 사유](../../screenshots/canvas-ade-2026-12-15/viewer-commands-before.png)가 반복됐다. 모든 항목의 비활성 사유가 같은 경우 [공통 사유를 한 번만 표시](../../screenshots/canvas-ade-2026-12-15/viewer-commands.png)하고 각 항목의 `aria-describedby`를 같은 상태 영역에 연결했다. 실행 가능한 항목이 함께 있거나 사유가 다르면 해당 행의 이유를 유지한다. 비활성 결과를 Enter로 선택해도 문서는 바뀌지 않는다. 권한 철회 시 창에서 문서가 사라지고 서버와 CLI의 요청도 거부됐다. 독립 계정의 문맥·undo와 중단 후 복구, 별도 저장소로 백업 복원까지 통과했다.

### UX · 화면 크기에 따라 도구 모음 옆에 열리는 메뉴 (2026-12-15 KST)

이전에는 모든 도구가 펼쳐졌을 때의 높이를 기준으로 `+`의 왼쪽 끝에 정렬했다. [폴더 안으로 들어가도 화면 위쪽 모서리에 남았다](../../screenshots/canvas-ade-2026-12-15/tools-position-before.png). 변경 후 버튼 오른쪽에 12px 간격을 두고 배치한다. 높이는 한 폴더를 기준으로 잡고 긴 목록만 내부 스크롤한다. 공간이 아주 좁으면 창 가장자리 안으로 옮긴다. 검색어 변경과 다시 열 때 목록의 맨 위로 돌아간다. `EditorMenu.placement`로 지정하므로 위치가 따로 정해진 기존 팝오버에 적용되지 않는다.

`WA_ADE_RESPONSIVE=1 task test:ade:team`에 별도로 빌드한 생산 번들을 전달했다. [실서버 2계정과 Chromium의 측정값](evidence/responsive-tools.json)에서 창 너비 순서대로 [1440](../../screenshots/canvas-ade-2026-12-15/tools-1440.png)·[1024](../../screenshots/canvas-ade-2026-12-15/tools-1024.png)·[390](../../screenshots/canvas-ade-2026-12-15/tools-390.png)px일 때 메뉴 너비는 300·300·265px였다. End로 목록 끝까지 간 뒤 Esc와 다시 열기, 폴더와 검색 결과 전환 전후 입력 위치, 메뉴 넘침과 버튼으로 포커스 복귀를 검사했다. 390px에서는 터치 입력과 DPR 2를 사용했다. [강제 색상에서 경계가 지워진 상태](../../screenshots/canvas-ade-2026-12-15/tools-contrast-before.png)를 재현한 뒤 1px 시스템 색 경계와 [선택 행의 2px 키보드 윤곽선](../../screenshots/canvas-ade-2026-12-15/contrast-commands.png)을 계산 스타일 및 캡처로 확인했다. 반응형 검사에는 나머지 23개 패널, 편집 중 회전, 권한 변경 및 복원도 포함된다.

### UX · TEAM · 시안 도구와 포털·권한 회수 회귀 (2026-12-15 KST)

`task test:web:e2e -- design-prototyping-states.e2e.ts design-prototyping-editing.e2e.ts progressive-renderer.e2e.ts progressive-responsive.e2e.ts progressive-ui.e2e.ts --max-failures=2`를 Chromium 156과 실제 서버에서 실행했다. [13/14, 단독 0/1 → 1/1, 합산 18/18](evidence/design-regression.json). 화면별 편집·Play, 한글 필드, 17개 등록 유형, iframe 이벤트, 레이아웃과 두 사용자 변경·수렴을 포함한다. 측정 테스트의 통과를 성능 보장으로 해석하지 않는다.

이전 개인 Play 검사는 형제 레이어에 있는 확인 대화상자를 플레이어 내부에서만 찾았다. 실제 창 전체에서 당사자에게만 열린 것을 검사하고 닫은 후 메모 값도 확인한다. 고정 송신원의 다른 예시에는 기존 상호작용 두 개의 출발점이 없어 해당 결과의 적용 불가를 검사한다. 이어서 협업으로 합친 원문의 제목만 수정한 유효한 JSON을 개인 초안으로 들이고 편집자일 때 적용 가능, 권한 회수 후 적용 불가와 HTTP 403, 개인 초안 제목과 공동 원본 보존을 각각 대조했다. 서버를 의도적으로 중단한 구간의 웹소켓 연결 거부가 기록됐고 재시작·정지 백업 복원과 별도 브라우저 재열기는 성공했다. 진행 중 변경 시 발생한 별도 개발 변환 오류를 수정한 후 정본 파일의 해시가 검사 구간 동안 동일한 실행만 최종 근거로 사용했다.

### UX · C03 · TEAM · 좁은 화면의 연결 취소 (2026-12-15 KST)

작은 표시점에 손가락으로 접근하고 가장자리에 머물다가 OS가 입력을 취소한 경우를 재현했다. 별도 출력 폴더로 빌드한 웹과 격리 서버에서 `WA_ADE_RESPONSIVE=1 task test:ade:team`을 실행했다. Chromium 156.0.8078.4의 390×844, DPR 2, 동작 줄이기 설정에서 [44×44 조작점으로 시작한 터치](../../screenshots/canvas-ade-2026-12-15/touch-edge.png)로 가로 위치가 −48.525에서 −166.052로 움직였다. Chromium 입력 프로토콜의 `touchCancel`을 보냈다. 같은 줌과 세로 위치, 시작 가로 위치와 선택 도구가 복구됐고 임시선은 사라졌다. 서버 원문 10개(연결 5개 포함)를 취소 전후 전부 대조했다. 터치 입력은 데스크톱 Chromium의 에뮬레이션이다.

[세 해상도·23개 확장 편집기·협업·복원 결과](evidence/touch-recovery.json). 1440×900, 강제 색상 1024×768, 390×844에서 메뉴·확대·복귀도 통과했다. 사용자 둘의 동시 편집과 오프라인 변경, 열람자로 강등, 회수, 서버 재시작과 별도 저장소 복원까지 같은 실행에 포함했다.

### SDK · X07 · UX · 커스텀 인스펙터와 명령선 (2026-12-15 KST)

[전환 검사 일곱 차례 중 실패 다섯 건과 통과 두 건](evidence/inspector-selection.json)에서 로컬 파일의 저장 owner가 CLI에 연결 ID를 반환하는 시점과 열린 창에 그 ID가 렌더되는 시점이 달랐다. 렌더 전의 대상을 강제로 선택한 테스트는 기존 오브젝트에 머물렀다. UI에는 임의 지연이나 강제 포커스를 남기지 않았다. 검사에서 해당 ID를 가진 연결선이 실제로 생긴 것을 기다린 후에만 선택한다.

`WA_ADE_SUITE=inspector task test:ade:ui`로 [확장 프레임에서 명령선으로 여덟 번 이동](evidence/inspector-command.json)했다. 자료를 볼 수 있어도 변경이 허용되기 전에는 입력이 비활성이다. 허용 후 키보드 한 단계가 주파수를 1.25에서 1.30으로 바꿨다. [화면](../../screenshots/canvas-ade-2026-12-15/inspector-command.png)의 배경 카드는 인수용 보관함이다.

`WA_ADE_SUITE=catalog task test:ade:ui`의 [아홉 패키지 재인수](evidence/catalog-final.json)에서도 프레임과 명령선 사이를 여섯 번 전환했다. 최초 미허용, 데이터만 승인, 명령 승인 상태를 따로 판정했다. [원본 1 → 1.05, 상류 신호를 두 배로 변환한 2.10](../../screenshots/canvas-ade-2026-12-15/inspector-granted.png)과 게시·설치·갱신·제거·재열기·오프라인 파일 재설치를 확인했다. 입력과 셸은 각 JSON의 SHA-256 및 macOS arm64 Electron 44.9.2 기준이다.

### UX · C04 · 도구 검색과 작업 위치 복귀 (2026-12-15 KST)

`WA_ADE_SUITE=usability task test:ade:ui`의 [생산 Electron 인수](evidence/command-search.json). 선택이 없는 상태에서 ⌘K 또는 Ctrl+K를 열면 기존 디자인 명령 두 개와 자주 쓰는 ADE 도구 네 개가 먼저 보인다. `ADE`로 새로 만들 수 있는 26종을 찾는다. 실행 기록은 작업 결과에서 만든다. `ade/search.ts`가 대소문자·전각·한글 조합 형태와 여러 단어를 처리한다. [명령 검색](../../screenshots/canvas-ade-2026-12-15/command-find.png)과 [추가 메뉴](../../screenshots/canvas-ade-2026-12-15/command-add.png) 모두 `함수`를 관련어로 포함한 수학 · 연구보다 정확한 이름의 함수를 먼저 보여줬다. 조합 중 Enter로 생성되지 않고 Esc로 포커스가 복원됐다. IME 조합은 합성 이벤트다.

`CanvasView.revealAddition`은 새 오브젝트가 가려질 때만 카메라와 선택을 되돌아갈 경로에 넣는다. `ｇＬＴＦ` 검색으로 [빈 3D 편집기](../../screenshots/canvas-ade-2026-12-15/command-result.png)의 파일 불러오기에 포커스됐다. 줌 1에서 y=15 → −394로 이동했다. Alt+←는 위치만 복원했고 생성한 오브젝트는 남았다. 두 진입점의 추가를 각각 한 번의 실행 취소로 되돌렸다. 슬라이더의 미리보기 취소, 단위·범위·수식 수정과 재열기까지 같은 실행에서 통과했다.

### UX · C03 · C07 · 화면 밖까지 잇는 작업 (2026-12-15 KST)

초기 시험은 입력을 확정하지 않은 채 결과를 기다려 [시간 초과](evidence/reach-options-before.json)됐다. 실제로는 [후보 두 개가 반대편 출발점에 열려](../../screenshots/canvas-ade-2026-12-15/reach-options-before.png) 있었다. 새 연결과 기존 선 옮기기 모두 `channels/edgePan.ts`의 같은 속도 계산을 쓴다. 캔버스 가장자리에서 145ms 머물면 경계까지 남은 거리에 따라 움직이며 모서리에서도 초당 660 CSS 픽셀을 넘지 않도록 제한한다. 동작 줄이기를 켜면 직접 끌 때의 이동률은 55%다. 중앙 복귀·포인터 해제 시 멈추고, 포트 확정 전에는 변경을 저장하지 않는다.

`WA_ADE_SUITE=reach task test:ade:ui`의 [생산 Electron 측정](evidence/edge-pan.json). 가로 1401인 캔버스에서 x=100인 매개변수를 [x=1560인 메트릭에 연결](../../screenshots/canvas-ade-2026-12-15/reach-connection.png)했다. 놓은 자리에는 [값 → 숫자, 확정 → 이벤트](../../screenshots/canvas-ade-2026-12-15/reach-options.png) 두 후보와 임시선만 보였다. 첫 항목에 포커스되고 출발점 도구가 감춰졌다. 드래그, 빈 곳에서 새 도구 선택, 여러 입력 선택 중의 Esc 모두 최초 줌·위치·선택으로 돌아갔다.

이어서 x=2990인 대상까지 [입력 끝점을 옮기는 동안](../../screenshots/canvas-ade-2026-12-15/reach-rewire.png) 원래 메트릭에 3이 전달됐다. 놓고 나서 수신 대상이 바뀌었다. 원래 선의 ID가 실행 취소·다시 실행과 .wa 재열기 후에도 같았다. [터치 취소](evidence/touch-recovery.json)와 별도로 마우스·키보드로 확인했다.

### UX · SDK · C01~04 · G · 생산 Electron 시나리오 14개 (2026-12-15 KST)

[빌드 336020e1의 실행 목록과 해시](evidence/interaction-batch.json). macOS arm64, Node 22.16.0, Electron 44.9.2. `task build:web` 후 각각 다른 프로필에서 `WA_ADE_SUITE=<suite> task test:ade:ui`를 실행했다. 14개 명령이 모두 종료 코드 0을 반환했고 결과 JSON의 통과 여부, 런타임 예외 배열, 웹·CLI·서버의 동일 해시, 원래 스크린샷 69개의 해시를 대조했다. 76개 확인 단계에는 각 프로필의 공통 시작 조건이 포함된다. 이후에 변경한 순환 후보 및 화면 설정은 별도 인수한다.

[같은 파일에서 12단계를 다시 거친 근거](evidence/journey-current.json). 로컬 모델 연결은 명시적으로 지정했다. 이전에 만든 세 이미지 파일을 검토하는 흐름으로, 새 생성이나 사용자의 미감 승인을 뜻하지 않는다. Three.js r186, TypeScript, 원본 수정의 명시적 채택 후 seed 7341로 기준과 세 후보 각각 10,000건을 실행했다. 승률은 기준 76.97%, HP 78.70%, ATK 80.10%, DEF 79.02%였다. 시험에서는 세 후보 중 목표 중앙값에 가장 가까운 HP 항목만 바꿨다. 재생·실패 위치·새 측정, 원본과 나머지 후보 보존을 확인하고 닫았다가 다시 열어 기준 시뮬레이션을 재실행했다.

### UX · TEAM · 고대비에서 이동 가능한 범위 표시 (2026-12-15 KST)

강제 색상에서는 Chromium이 슬라이더에 지정한 그라데이션을 지우므로 [이전 화면](../../screenshots/canvas-ade-2026-12-15/contrast-rail-before.png)에 손잡이만 남았다. 기본 ADE 색을 제품의 문자·선·선택 토큰에 연결하고, 이 모드에서는 슬라이더 트랙과 연결선을 시스템 전경색, 조작점을 강조색으로 표시한다. 도형과 데이터의 원래 팔레트는 일괄 변경하지 않았다. [수정한 화면](../../screenshots/canvas-ade-2026-12-15/contrast-rail.png).

`WA_ADE_RESPONSIVE=1 task test:ade:team`의 [빌드 45a12cc9, Chromium 156.0.8078.4](evidence/contrast-recovery.json). 두 1024×768 캡처의 같은 사각형 x=567~766, y=410~439에서 적색 채널이 140보다 작은 픽셀의 행별 최댓값은 11에서 190으로 바뀌었다. [회귀 검사](../../../scripts/dev/ade-responsive.mjs)는 매번 실제 입력 영역을 별도로 캡처해 위쪽 배경과 중앙이 RGB 중 한 채널에서 90 이상 차이 나는 열을 센다. 201열 중 190열(94.5%)로 기준 74%를 넘었다. 390×844 터치 취소, 23개 편집 화면, 권한 변경·동기화·별도 저장소 백업 복원까지 19단계가 통과했다.

### UX · C03 · 피드백 경로를 끌기 전에 제외 (2026-12-15 KST)

함수 다섯 개와 선 세 개에서 기존 후보 계산은 정방향으로 이어야 할 두 대상 외에 앞 단계 두 개까지 허용했다. [수정 전과 후에 사용한 동일 테스트](../../../apps/web/src/ade/channels/editLink.test.ts)로 재현했다. 처음에는 세 테스트 중 이 경우만 실패했다. [후보 계산](../../../apps/web/src/ade/channels/editLink.ts)은 현재 드래그의 고정점에서 반대편 방향으로 연결을 한 번 순회한다. 다른 화면에 있는 단계도 포함하며 옮길 선은 제외한다. 최종 저장 때는 동시 변경을 감안해 별도로 그래프를 검사한다. 키보드 목록에서 후보를 제거하고, 마우스로 가져가면 선택점에 붙지 않는 점선과 놓을 때의 오류로 구별한다.

첫 Electron 검사는 뷰포트 밖 선이 처음부터 렌더될 것을 가정하여 [이동 전 실패](evidence/cycle-setup-before.json)했다. 대상을 찾아 이동한 뒤 실제 연결선의 생성을 확인하게 고쳤다. `task lint:web`, `task test:ade`(Rust 4+1+7, 웹 41파일 155건)와 `WA_ADE_SUITE=cycles task test:ade:ui` [생산 웹 기록](evidence/cycle-picker.json). 정·역방향, 두 단계에 걸친 되먹임, 키보드 후보, 끝점 이동을 확인했다. 거부와 Esc 뒤 전체 원문을 대조했다. 호환되는 다른 두 입력에서는 임시선 유지, 선택 도구 숨김, Enter 확정·실행 취소 후 같은 ID를 확인했다.

### UX · C03 · C04 · 설정에 따른 움직임 제어 (2026-12-15 KST)

기존 OS 설정만 보던 부분을 [기기의 화면 설정](../../../apps/web/src/preferences.ts)과 합쳤다. 운영체제 또는 ‘보기 → 화면 설정 → 동작 줄이기’ 중 하나라도 켜져 있으면 연결 신호, 그래프 강조, 조작점과 선택 도구의 애니메이션, 카메라 보간과 대기 장면의 자동 움직임을 줄인다. 값이나 문서에 쓰지 않는 기기 설정이다. 범위를 전달하는 그래프는 실제 값으로만 그린다.

`WA_ADE_SUITE=motion task test:ade:ui` [macOS arm64 Electron 44.9.2, 생산 빌드](evidence/motion-preference.json). 통상·OS 감소·앱 감소·통상 복귀 순으로 연속 드래그에서 각각 61·60·61·61개의 서로 다른 값을 읽었다. 두 감소 조건에서 양쪽 전달 표시의 가시 프레임은 각각 0이었다. [앱 설정만 켠 때](../../screenshots/canvas-ade-2026-12-15/motion-device.png) 카메라 움직임 0, 메뉴·조작점 진입 애니메이션 없음, 전환 0초를 확인했다. 통상 복귀 후 두 표시가 다시 선의 양 끝을 통과했다. 드래그 중 설정 변경, 취소와 실행 취소도 포함한다. 프레임 시각은 입력 지연이나 서버 처리량 측정치로 쓰지 않는다.

### UX · G01·G03·G06·G15~17 · 대기 장면과 직접 재생 (2026-12-15 KST)

`WA_ADE_SUITE=game task test:ade:ui` [웹 45a12cc9와 Electron 결과](evidence/playback-preference.json). 선택 시 게임 본문과 1450×950 전체 화면 모두 가시 텍스트 0, 도구·입력·출력 요소 0, 넘침 0을 확인했다. 앱 설정을 켜면 [최초 프레임의 이미지](../../screenshots/canvas-ade-2026-12-15/idle-reduced.png)만 남기고 대기 장면의 렌더러와 루프를 해제한다. 운영체제 설정이 켜져 있으면 앱 설정을 꺼도 계속 정지한다. 양쪽을 해제했을 때만 움직이는 시안으로 돌아왔다.

미리보기에서 실행 코드를 자동 시작하지 않았다. 플레이를 명시적으로 시작한 뒤 Three.js, Excalibur, Babylon.js에서 각각 입력, CSV 반영, 별도 HP 메트릭, 장면 명령, 정지·재연결과 저장한 기록을 대조했다. 재열기 후 세 엔진에서 입력을 재생해 중간 표본과 최종 위치·HP를 확인했다. 대기 상태의 장식 효과를 줄인다고 직접 조작한 게임의 시뮬레이션 시계를 늦추지 않는다.

### TEAM·HOST·C01·C04 · Linux의 권한과 재연결 (2026-12-15 KST)

- 웹 인덱스 SHA-256 `45a12cc9…`를 포함한 Linux arm64 이미지 `sha256:a848a997…`를 `deploy/Dockerfile`로 다시 만들었다. `WA_ADE_IMAGE=workanything:ade-test-20261215 WA_ADE_MODEL_PORT=18761 task test:ade:team`에서 [두 브라우저 계정의 15개 검사](evidence/team-linux-recovery.json)가 통과했다. 서로 다른 변경, 사용자별 undo, 편집자 강등, 재연결, 중지 후 백업과 다른 저장소로의 복원, 재설치한 렌더러의 실행 동의를 확인했다. 상대 계정의 결과 승인은 거부됐고, 원래 사용자가 검토한 Qwen2.5 0.5B Q4 결과는 모델을 다시 부르지 않고 복원됐다. 외부 HTTP 요청은 없었다.
- 같은 이미지에서 `WA_ADE_IMAGE=workanything:ade-test-20261215 task test:ade:x11`의 [5개 검사](evidence/window-linux-recovery.json)가 통과했다. 별도 Xvfb의 xterm 창에 Chromium 156에서 문자를 보내고 Enter를 눌렀다. 독립 파일과 JPEG 변화를 대조했고, 축소 시 폴링 중단·재진입 동의·명시 해제·재등록·프로세스 종료에 따른 권한 회수를 확인했다. 이 컨테이너는 별도 물리 기기로 세지 않는다.

### UX·C03 · 연결할 수 없는 이유 (2026-12-15 KST)

`WA_ADE_SUITE=rewire task test:ade:ui` [수정 전 실패](evidence/rewire-issue-before.json)를 보존했다. 함수의 시계열을 자기 상류의 매개변수로 되돌릴 때 입력 자체가 없는데도 순환부터 표시했다. [연결 후보 계산](../../../apps/web/src/ade/channels/editLink.ts)에서 잠금, 입출력 타입·예약된 포트, 순환을 구분한다. [단위 회귀](../../../apps/web/src/ade/channels/editLink.test.ts)에서 수정 전 1건 실패, 수정 후 3건 통과. 새 연결과 끝점 교체 모두 같은 한 번의 계산을 사용한다. 메뉴를 만들 때는 순환 경로를 미리 제외한다.

`WA_ADE_DEV=1 WA_ADE_SUITE=rewire task test:ade:ui` [수정 후 개발 서버 결과](evidence/rewire-issue.json). 개발 게이트웨이에서도 Vite 웹소켓은 데스크톱과 같은 직접 루프백 방식으로 연결했다. 취소와 부적합 대상에서 원본이 유지되고, 키보드로 출력을 교체한 뒤 201개 표본이 모두 제곱값과 같았다. 재열기까지 오류 0. 생산 빌드 재인수와 구분한다.


### UX · C03·04 · 도구 3개와 캔버스만 보기

- 캔버스에 ADE 오브젝트가 있을 때 선택·이동·추가만 기본 도구로 보인다. 변경 이력이 생기면 실행 취소·다시 실행을 함께 표시한다. 펜·텍스트·메모·도형은 추가 메뉴 검색과 기존 단축키로 쓸 수 있다. `CanvasView.tsx`, `DockWorkspace.tsx`, `docking.ts`, `docking.css`, `App.tsx`, `DeviceSettings.tsx`에서 같은 활성 캔버스를 유지하며 주변 패널만 감춘다. 보기 → 도구 숨기기, ⌘+백슬래시 또는 Ctrl+백슬래시. 열린 메뉴나 입력을 마친 뒤 Esc 혹은 도구 표시로 돌아온다. 문서·공유 카메라·레이아웃 프리셋에 숨김 상태를 쓰지 않는다.
- [처음 검사](evidence/quiet-history-before.json)는 같은 세션에서 방금 CLI로 편집한 기록까지 비어 있을 것으로 가정해 실패했다. `scripts/dev/ade-quiet-e2e.mjs`가 .wa를 다시 열고 유휴 상태와 편집 이후를 나눠 검사하도록 바꿨다. macOS arm64, Electron 44.9.2, Node 22.16.0에서 `WA_ADE_SUITE=quiet task test:ade:ui` 개발/제품 웹 08136aaa로 [5개 경로 통과](evidence/quiet-workspace.json). [도구를 감춘 화면](../../screenshots/canvas-ade-2026-12-15/canvas-only.png)과 [복귀](../../screenshots/canvas-ade-2026-12-15/canvas-return.png)에서 슬라이더 DOM, 카메라 중심, 기존 패널, 문서가 같았다. 조절 후 실행 취소 한 번으로 값과 그래프를 복구했고 재열기에도 일반 화면을 유지했다. 다음은 좁은 화면의 입력과 연결 권한이다.

### UX · C03·04·07 · 새 캔버스와 탐색, 권한, 돌아오기

- [실패 입력과 화면 좌표](evidence/first-use-before.json). 제품 웹 45a12cc9의 390px 창에서 오른쪽 함수와 메트릭을 처음부터 볼 수 없었다. 세로로 배치한 뒤 08136aaa의 768·1024px에서 파일 기능이 없는 브라우저가 사이드바 자리를 차지했다. 개발 웹에서 420px로 늘린 패널이 창을 줄일 때 남았고, 문서함의 폴더 패널도 템플릿을 가렸다. 검색 결과의 선이 같은 이름의 오브젝트보다 앞에 나오고, 선으로 이동했을 때 실제 두 끝점의 중심과 캔버스 중심은 116.5px 차이가 났다.
- `canvasTemplates.ts`, `ade/channels/starter.ts`에서 생성 시 가용 폭에 맞춰 가로 또는 세로 배치한다. 배치는 문서에 최초 한 번 기록한다. `curve.ts`, `figjamDrawing.ts`, `editLink.ts`, `geometry.ts`, `floatingGeometry.ts`, `SelectionToolbar.tsx`가 세로로 마주 보는 연결점, 여러 경로와 선택 도구의 위치를 맞춘다. `CanvasView.tsx`는 선의 현재 끝점과 곡선으로 이동하고, 오브젝트 이동 이력과 같은 뒤로 가기 동작을 쓴다.
- `navigatorState.ts`, `CanvasNavigator.tsx`, `PersonalWorkspace.tsx`에서 기기의 실제 파일 기능을 확인한다. 700px 이하에서는 임시 패널을 쓴다. 창이 넓어지면 원래 탭과 너비를 복원한다. 더 좁은 작업 공간에 들어갈 때는 최소 360px을 남기고, 이 때문에 줄인 너비는 기본 설정에 덮어쓰지 않는다. Esc는 탐색 버튼으로, 좁은 화면에서 검색 결과 선택은 캔버스로 초점을 돌린다. 편집 중인 검색어에 도구 숨김 단축키가 개입하지 않는다. `App.tsx`, `canvas-chrome.css`, `PresentationView.tsx`는 ADE 화면에서 발표 대상이 없을 때 시작 버튼을 숨기고 좁은 화면의 팀 공유를 문서 메뉴에 둔다.
- `ade/channels/ChannelGrant.tsx`, `signals.tsx`, `Tools.tsx`, `focus.ts`에서 기존 채널 관리 화면과 메트릭이 한 허용 함수를 공유한다. 권한이 필요할 때만 메트릭에서 검토를 연다. 생산자에게 들어오는 데이터와 이 메트릭으로 향하는 출력을 개별 승인한다. 명령은 목록에 없고 허용은 실행 중인 세션에 한정된다. 읽기 전용·오프라인에서 승인 UI를 닫는다. 시작할 때나 연결선을 그릴 때 자동 승인하지 않는다.
- [브라우저 회귀 36건](evidence/first-use.json). macOS arm64, Node 22.16.0, Playwright 1.64.1의 Chromium. 별도 로컬 서버와 새 저장소의 제품 웹 8b411ab0에서 35건, 자체 Vite 서버를 띄우는 영역 선택 1건으로 나눠 `WA_TEST_URL=http://127.0.0.1:19586 task test:web:e2e -- /ade-first-use.e2e.ts /shortcuts.e2e.ts /canvas-minimal.e2e.ts /canvas-marquee.e2e.ts /navigation.e2e.ts /object-selection.e2e.ts --max-failures=4` 통과. [원본 캡처 모음](../../screenshots/canvas-ade-2026-12-15/README.md). 두 템플릿 × 360·390·768·1024·1440px에서 세 본문 모서리와 중앙의 직접 적중, 내부 넘침, 선과 카드의 교차 표본, 터치 변경과 undo, 도구 복원을 검사했다. 390px에서 양 끝 조작점도 터치로 접근했다. 390·1440px에서 검토만 하고 닫으면 반지름 52, 입력 허용 시 68, 출력 추가 허용 시 Math.round(π×68²) = 14,527. 취소 시 값이 사라지고 다시 허용하면 돌아왔다. 사이드바 420 → 임시 → 420 → 제한 360 → 420px, 이름 우선순위, Enter·Esc·Alt+←와 포커스도 검사했다. 모바일 입력은 브라우저 에뮬레이션이다.
- 현재 제품 빌드의 [task check](evidence/check-interaction.json)에서 Rust 401 통과·21 무시, 웹 111개 파일 668건 통과, Node 71·9·34·6·2 통과, 빌드와 문서 검사 통과. [task e2e](evidence/collaboration-final.json)는 실제 HTTP·WebSocket, CLI, 오프라인 이력 병합, 권한 회수, 서버 재시작과 백업 복원 11건 통과. 미실행 Rust 테스트는 기록의 이름으로 구분한다. 선택적 로컬 산출물 링크와 외부 URL 검사는 포함하지 않는다.


### UX · TEAM · SDK · 닫힌 탐색과 권한 전환

- 대형 문서의 오브젝트 301개와 연결 201개를 그대로 두고, 캔버스 안과 옆의 탐색 목록을 따로 측정했다. [이전 제품 웹 08136aaa](evidence/navigator-before.json)의 `scripts/dev/ade-density.mjs`는 패널을 닫은 뒤 hidden 505행을 발견해 실패했다. 이 수에는 연결 201행을 접고 펴는 버튼 1개가 포함된다. [현재 제품 웹 8b411ab0](evidence/navigator-and-grants.json)는 트리에서 302행, 연결을 펴면 503행, ‘계수 100’ 검색 결과 2행, 닫을 때 0행, 재개 503행. 각 단계에서 숨은 행은 0개다. 닫힌 탐색 패널 내부 요소 5,797 → 34개. `CanvasNavigator.tsx`는 열어 본 목록만 만들고 검색할 때만 본문을 순회한다. 카메라 이동과 파일 추가 좌표 갱신을 분리했다.
- `WA_ADE_DENSITY=1 task test:ade:team` 14단계 통과. 조회 당시 macOS arm64·Chromium 156, 1420×910·DPR 1, 격리 저장소와 루프백 HTTP/WS, 인위적 지연 없음. 로컬 서버·CLI·웹 해시와 원격 대조 조건은 JSON에 있다. 화면을 이동하고 돌아올 때 활성 본문 3/4/3개, 캔버스 하위 요소 162/183/162개, 멀리 있는 소비자 값도 일치했다. 입력 61건 중 DOM 변경 뒤 프레임까지 60개 표본 p95 17.7ms, 이동 시 프레임 간격 133개 p95 16.7ms. 다른 Electron 검사가 병행됐다. 물리 화면이나 원격 사용자 표시 지연을 측정한 값이 아니다.
- `scripts/dev/ade-team-e2e.mjs`에서 [메트릭 검토](../../screenshots/canvas-ade-2026-12-15/team-review-data.png)를 연 상태로 공동 편집자를 오프라인으로 전환했다. 판정은 메뉴·값 제거, 재연결 후 두 허용이 모두 꺼짐, 명시적 재승인 뒤 보기 전용 전환으로 다시 제거, 소유자 쪽 8.25 유지다. 문서 복원 뒤에도 렌더러 접근은 별도 승인이 필요했다.

### UX · 시작 화면에서 연결을 미리 보고 창 크기 바꾸기

- 개인 작업에서 어떤 템플릿을 열지 고른다. [이전 그림](../../screenshots/canvas-ade-2026-12-15/template-before.png)에는 작은 글자가 중복됐다. `CanvasTemplateThumbnail.tsx`·`personal-home.css`에서 오브젝트 연결, React 반지름, 달빛 정원, 블록의 그림을 정적 SVG로 제공한다. 호버·키보드 포커스·터치 중에만 300ms 전환한다. 새 프레임이나 게임 실행을 시작하지 않는다. OS 또는 앱에서 동작 줄이기를 켜면 전환이 없다.
- [휴대폰 폭](../../screenshots/canvas-ade-2026-12-15/template-phone.png)과 [큰 창](../../screenshots/canvas-ade-2026-12-15/template-desktop.png). `apps/web/tests/ade-first-use.e2e.ts`의 [개발 웹 전후 검사](evidence/template-preview.json)는 macOS arm64·Playwright 1.64.1·Chromium에서 시작 위치, 손잡이 19px, 원 배율 1.38, 새싹 이동 −5px 및 OS 동작 줄이기를 대조한다. [시안·발표와 독립 렌더러 회귀 18건](evidence/design-integration.json)도 개발 웹에서 별도로 실행했다.
- [팀 창 회전 실패](evidence/rotation-panel-before.json). 기본 패널을 지정하지 않은 390px 새 브라우저에서 900×760으로 회전할 때 목록이 열리며 591px만 남았다. 기준은 735px 초과다. `navigatorState.ts`와 `CanvasNavigator.tsx`가 좁은 화면의 최초 기본값과 사용자가 넓은 창에서 저장한 설정을 구별한다. 단위 검사 `navigatorState.test.ts`의 1건 실패를 수정해 4건 통과했다. `scripts/dev/ade-responsive.mjs`는 폭과 패널 부재를 함께 검사한다.
- 웹 8b411ab0에서 별도 개인 프로젝트를 연 [Electron 20종, 체크 108개, 캡처 해시 107개](evidence/interaction-core.json)가 통과했다. 이 실행은 위의 회전 보정과 그림 전환 이전이다. `impeccable detect`로 ADE, 선택·탐색·시작 화면, 도구 막대와 메뉴 소스를 검사했다. 글자 크기 157건, 색 175건, 모서리 57건은 디자인 시스템과의 차이를 나타내는 권고다. 비권고 지적은 없었다. 이 결과로 화면 인수를 대신하지 않았다.

### UX · 회전 재검사와 기존 데이터 회귀

- macOS arm64·Node v22.16.0 빌드 `c673eaeb`. [task check](evidence/check-final.json) 통과. Rust 401건 통과·기본 제외 21건(목록은 JSON), 웹 112개 파일 672건, 데스크톱·설치·네이티브·연산·IDE 호스트 71·9·34·6·2건. 의존성 주석, 정적·동적 가져오기 혼용 및 청크 크기 경고는 남아 있다. 이 시점의 [오프라인 소비자](evidence/sdk-final.json)는 `task test:ade-sdk`로 다시 설치했다.
- [브라우저 38건](evidence/controls-final.json)은 `task test:web:e2e`에서 첫 사용 13, 최소 화면 5, 탐색 2, 개체 선택 12, 단축키 5건을 격리한 제품 웹으로 실행했다. 나머지 영역 선택 1건은 자체 Vite 서버를 시작한다. 제외·재시도·실패는 없었다. [별도 프로젝트 검사 5종](evidence/files-final.json)은 Electron과 임시 폴더, 개인 저장, CLI의 대상 구분 및 충돌, 첨부와 이동, 두 사용자 이미지 표시를 확인했다. 데스크톱 8·Rust 8건, 개인 파일 10단계와 이미지 7단계 및 실제 폴더 편집이 모두 통과했다.
- `WA_ADE_RESPONSIVE=1 WA_ADE_DENSITY=1 WA_ADE_MODEL_PORT=18761 task test:ade:team` [24단계](evidence/responsive-final.json). 위의 [회전 실패](evidence/rotation-panel-before.json)와 같은 입력에서 열린 목록이 없고 가용 너비가 735px을 넘었다. 900×760 → 844×390 → 390×844 → 900×760에서 에이전트 목표와 문서의 커서, 임시 입력과 초점을 유지했다. 돌아온 편집 영역의 입력 폭은 각각 692·852px이다. 390×844에서 편집기 23종의 입력과 복귀, 1024·1440px, 키보드·고대비·터치·동작 줄이기까지 대조했다. Chromium 156.0.8078.4의 에뮬레이션이며 실물 휴대폰 인수와 구분한다.
- 같은 검사에서 탐색을 닫은 동안 숨은 행은 0개, 301개 오브젝트와 201개 연결에서 캔버스 하위 요소 162 → 183 → 162개였다. 1420×910·DPR 1, 로컬 루프백과 새 계정, 별도 Chromium 회귀 병행. DOM 변경 관찰 뒤 프레임까지 p95 17.9ms(60개), 이동 중 프레임 간격 p95 16.7ms(133개). 네트워크 왕복이나 실제 표시 지연으로 일반화하지 않는다. 두 편집자, 한쪽의 권한 회수, Qwen2.5 로컬 응답과 복구, 새 저장소에서 모델 재호출 없는 백업 복원, 외부 요청 0건도 확인했다.

### C03·C04·C07·SDK · 화면에 다시 돌아왔을 때의 측정값

- 사용자가 시뮬레이션을 멈추고 다른 창에 다녀온다. 오브젝트 간 선과 이전 그래프는 유지하되 현재 읽는 값은 유효해야 한다. 타이머만 기다리던 빌드의 [20종 검사](evidence/controls-electron.json)는 `c673eaeb`에서 108개 체크와 캡처 해시 107개가 통과했지만 이 조건을 다루지 않았다.
- [먼저 실패한 입력 4개와 수정 후 17건](evidence/timer-boundaries.json). 기한이 지난 뒤 새로 구독하기, 첫 수신기가 지연된 사이 다른 수신기에 전달하기, 늦은 명령의 반영과 응답을 분리했다. 요청 중 만료와 같은 요청 ID 재사용도 포함한다. [SDK 호스트](../../../packages/ade-sdk/src/host.ts)는 현재 시각과 경과 시간을 대조하고, 만료된 상태를 읽거나 남은 수신기에 보내지 않는다. 명령의 `deadline`과 반영 직전의 `assertCurrent()`를 [격리된 클라이언트](../../../apps/web/src/ade/channels/rendererClient.ts)까지 전달한다. 브라우저 복원과 창이 다시 보이는 시점에는 [세션](../../../apps/web/src/ade/channels/session.ts)이 수명을 재검사한다.
- `WA_ADE_SUITE=profile task test:ade:ui`. [실패](evidence/profile-deferred-before.json)는 17ms 후에도 현재 값이 연결된 상태였다. [수정 후](evidence/profile-deferred.json)는 13ms 뒤 만료로 바뀌었고 90개 표본을 유지했다. 재개 후 126개로 증가했다. 실제 Electron과 Three.js에서 렌더링을 멈추고 [복원 이벤트 동안만 시각을 2초 이동](../../../scripts/dev/ade-profile-e2e.mjs)했다. 물리적 절전이나 복귀 성능 측정과 구분한다. 자연 만료, 프레임 예산 초과와 통과, 저장 후 재열기도 검사했다.
- `67e99adb`의 [task check](evidence/check-deadlines.json), [오프라인 SDK](evidence/sdk-deadlines.json), [Electron 21종](evidence/deadline-electron.json) 통과. 새 개인 프로젝트를 각자 연 21개 검사에서 체크 114개, 캡처 해시 112개를 확인했다.

### C01·C07·X07·TEAM · 기존 확장, 에이전트와 권한 회귀

- Playwright에서 격리 문서를 만들 때 UI 의존성까지 불러와 `fast-json-patch`의 `validate`를 가져오지 못했다. [이 실행은 수집 단계에서 중단됐다](evidence/extension-collection-before.json). [문서 생성](../../../apps/web/src/extensionDocument.ts)을 분리하고 기존 내보내기도 유지했다. [실패한 화면 찾기와 입력 경로](evidence/extension-selectors-before.json)를 남겼다. 옛 상태 이름, 중복된 상태, 두 번 누르기로 여는 편집기와 상세 속성의 초점 대상을 실제 UI에 맞췄다. 계정 2개의 마이그레이션, 읽기 전용 및 미설치 상태, CLI 변경, 삭제와 되돌리기, 재설치·이전 버전 열기를 확인했다. [격리 프레임](../../../apps/web/tests/extensions-sandbox.e2e.ts)에서 시각을 제어해 오래된 값 12를 표시하지 않고 다음 18을 받는지도 검사했다.
- [브라우저 42건](evidence/controls-channels.json)은 위 빌드와 별도의 영역 선택용 Vite, 격리 문서 검사를 포함한다. [로컬 2인 협업 24단계](evidence/team-deadlines.json)와 [Linux 자체 호스팅 23단계](evidence/team-linux-deadlines.json) 통과. `docker build -f deploy/Dockerfile -t workanything:ade-channels-20261215 .` 후 `WA_ADE_IMAGE=workanything:ade-channels-20261215 WA_ADE_RESPONSIVE=1 WA_ADE_MODEL_PORT=18761 task test:ade:team`으로 실행했다. Docker Linux arm64, 별도 저장소와 macOS의 Chromium 세션 둘, 로컬 모델을 썼다. 권한 회수, 재시작과 백업 복구를 확인했다. 이 이미지는 이후의 내장 React 동작 설정 변경 전 결과다.

### UX·SDK · 반응하는 화면과 동작 줄이기

- 개인 프로젝트에서 **오브젝트 연결**, **React · 반지름과 넓이**를 열고 도구를 숨긴다. 원은 렌더링만 맡고 넓이는 별도 오브젝트가 표시한다. 사용자가 입력을 끄지 않고 움직임만 줄일 수 있어야 한다. 앱만 설정했을 때 격리 화면에 애니메이션이 하나 남는 [실패와 변경 전후 5회 실행](evidence/motion-records.json)을 남겼다.
- [호스트 연결](../../../apps/web/src/ade/channels/rendererBridge.ts)과 [공개 API](../../../packages/ade-sdk/src/object.ts)는 현재 기기에서 동작 줄이기를 적용할지 여부만 제공한다. 연결 전에는 움직임을 줄인다. [새 예제](../../../apps/web/src/ade/live/webTemplate.ts)는 `useSyncExternalStore`로 읽고 드래그 중, 직전 입력에서 85ms 미만, 반지름 차이가 3 미만이면 현재 값을 즉시 그린다. 나머지 변화에는 280ms를 사용한다. 연속 넓이 전송은 25ms 간격으로 가장 최근 값을 보낸다. 저장된 사용자 HTML은 자동으로 고치지 않는다.
- macOS arm64·Node 22.16.0, 웹 `42ebb11a`. [task check](evidence/check-motion.json)는 Rust 401건 통과·21건 기본 제외, 웹 112개 파일 677건, Node 검사 71·9·34·6·2건 통과다. 빌드 중 의존성 주석·가져오기 방식·청크 크기 경고는 남는다. `task test:ade-sdk`가 [0.1.0 묶음](evidence/sdk-motion.json)을 새 프로젝트에 오프라인 설치하고 TypeScript 6.0.3 strict로 컴파일했다. 레지스트리 배포는 하지 않았다. `task test:ade`의 코어 4·서버 1·CLI 7·웹 162건도 통과했다.
- `WA_ADE_SUITE=extension task test:ade:ui`로 [실제 확장 설치와 설정 수신 해제](evidence/extension-motion.json), `WA_ADE_SUITE=react`로 [양방향 명령과 권한](evidence/react-motion.json)을 확인했다. 승인 전 확장에는 동작 여부만 전달되고 값과 변경 권한은 전달되지 않는다.
- `WA_ADE_CAPTURE=1 WA_TEST_URL=http://127.0.0.1:19586 task test:web:e2e -- /ade-motion.e2e.ts` [3건](evidence/motion-records.json). 첫 수정 검사는 같은 증거 경로를 다시 써서 중단됐다. 네 조합을 모아 한 번만 쓰도록 바꿨다. 초기 녹화의 여백은 800px Playwright 추적 이미지가 먼저 시작된 탓이어서 녹화 중 추적 이미지 수집만 껐다. 운영체제 설정은 브라우저에서 에뮬레이션했다. 한쪽 이상 켜면 실행 중인 애니메이션이 0개, 모두 끄면 1개였다.
- [주파수 → 함수 → 파형](../../screenshots/canvas-ade-2026-12-15/wave.mp4) · [반지름 → 원 → 넓이](../../screenshots/canvas-ade-2026-12-15/radius.mp4). 1280×720 캡처의 서로 다른 파형 경로 62개, 넓이 74개를 관찰했다. 드래그 세 지점에서 실제 값과 연결 상태를 확인하고 도구를 다시 연 뒤 한 번의 실행 취소와 별도의 Esc로 원래 값을 복구했다. MP4는 원본 WebM 전체를 무음 H.264로 변환해 FFmpeg 디코딩과 ffprobe로 366·344프레임을 확인했다. 60fps는 녹화 설정이고, 화면 표시 성능을 이 수치로 판단하지 않았다.

### LOCAL·TEAM·UX · 통신이 끊긴 뒤 같은 오브젝트로 돌아오기

- `42ebb11a`에서 [브라우저 42건](evidence/controls-motion.json)과 [task e2e의 실제 HTTP·WebSocket 11건](evidence/collaboration-motion.json) 통과. 전자는 별도 Vite를 쓰는 영역 선택 1건과 격리 렌더러 검사를 포함한다. 후자는 macOS 로컬 프로세스에서 두 사용자 동시 본문과 개별 undo, 권한 회수, 양쪽이 오프라인일 때 생긴 변경의 수렴과 중복, 서버 재시작 및 새 저장소로 복원을 검사했다.
- [두 계정 24단계](evidence/team-motion.json). `WA_ADE_RESPONSIVE=1 WA_ADE_DENSITY=1 WA_ADE_MODEL_PORT=18761 task test:ade:team`을 같은 제품 웹에 사용했다. 편집 중 창 회전, 390px 편집기 23종, 50·100·200% 줌, 강제 색상, 입력 철회와 협업 복구를 확인했다. 격리된 루프백 서버·브라우저 프로필, 1420×910 DPR 1, 오브젝트 301개·배선 201개를 둔 별도 캔버스, Electron 인수 병행. 이동 중 프레임 간격 132개 p95 16.7ms, 값의 DOM 변경을 관찰하고 다음 프레임까지 60개 p95 18.1ms였다. 원격 표시나 장치 전체 응답 속도와 구분한다.
- [고립된 개인 저장](evidence/offline-motion.json) 두 경우 모두 통과. `WA_TEST_URL=http://127.0.0.1:19586 task test:web:e2e -- /ade-offline.e2e.ts`는 [실제 서비스 워커](../../../apps/web/public/sw.js)가 제어하는 페이지에서 네트워크를 끊고 재탐색한다. 응답의 서비스 워커 출처, 오프라인 상태, 프로젝트 → 캔버스 목록과 원래 이름을 확인한다. 주파수 1.25 → 1.30 → 1.25의 경로 전체와 선 2개, 반지름 68 → 69 → 68의 넓이 14,957 → 14,527과 선 3개를 [각각 두 번 검사](../../../apps/web/tests/ade-offline.e2e.ts)했다. 다시 열 때마다 실행 프레임과 실제 표시 값은 없고, 새 실행에서 양쪽을 허용해야 값이 나온다. 페이지 예외와 API 쓰기 요청은 모두 0개다.

### C03·C04·C07·UX · 직접 조작할 때의 취소와 연결 순서

- [수정 전 5개 실패와 재검사](evidence/gesture-red-green.json). [입력 검사](../../../apps/web/tests/ade-motion.e2e.ts)에서 원의 반지름 68을 30까지 끌었다가 Esc 후 놓으면 30이 저장됐다. Home 키는 10에 도달하지 못하고 68을 유지했다. 입력의 최댓값을 120으로 바꿔 허용 범위를 초과하거나 원본 제공을 취소해도 메트릭은 연결된 채였다. 이 네 경우를 제품 빌드 `42ebb11a`에서 재현했다.
- [React 예제](../../../apps/web/src/ade/live/webTemplate.ts)가 미리 보는 크기와 승인된 입력을 구분한다. 포인터를 잃거나 취소하면 미리보기를 버린다. 마우스를 놓고 확정한 한 값만 명령으로 전달한다. Home·End와 Shift+방향키를 지원한다. 범위 오류·수신 중단은 `clear("area")`로 처리하므로 마지막 값 또는 대기 화면의 52가 실제 넓이로 남지 않는다.
- 이 수정 후 출력만 먼저 허용하고 검토를 닫자 넓이에 ‘입력 대기’만 남아 같은 자리에서 다시 허용할 수 없었다. [메트릭](../../../apps/web/src/ade/channels/signals.tsx)은 직접 연결된 [데이터 입력](../../../apps/web/src/ade/channels/session.ts)의 권한을 확인한다. 아직 필요한 입력을 허용할 때까지 같은 검토 버튼과 초점을 유지한다. 변경 명령은 포함하지 않는다. [메뉴](../../../apps/web/src/ade/channels/ChannelGrant.tsx)를 닫았다가 Enter로 열어 14,527을 확인했다. 개발 빌드 3건과 20건·3건은 중복 검사를 포함한다.

## 2026-12-16 KST · C03·C04·C07 · 이동·직접 조작과 보이는 연결

[화면 비교](../../screenshots/canvas-ade-2026-12-16/README.md) · [수정 전과 반복 실행](evidence/direct-manipulation.json)

오브젝트 연결 템플릿을 연 사람이 먼저 선택할 필요 없이 조작한다. `CanvasView`와 `ade/channels/{interaction,wireView,Tools}`에서 그립, ⌘/Ctrl 이동, 입력 포트와 출력 포트의 시작, 선택과 호버에 따른 강조를 분리했다. 기본 채널은 흐리고 보기 → 관련 연결선만 보기는 관계 없는 채널의 히트 테스트까지 끈다. 일반 다이어그램 선을 유지한다. 계정·서버·캔버스에 한정한 로컬 선호이며 프로젝트 lease, 공유 데이터와 undo에는 포함하지 않는다. 저장소 차단 시 같은 창 안에서만 사용한다.

macOS arm64, `target/debug/wa-server`의 별도 저장소와 Vite 19585에서 `WA_TEST_URL=http://127.0.0.1:19585 task test:web:e2e -- /ade-canvas.e2e.ts --repeat-each=3 --timeout=25000`를 실행했다. 처음에는 흰 배경, 이동 핸들과 선택 전 연결점 부재로 3건 실패했다. 변경 뒤 Chromium에서 드래그를 끝낸 클릭이 방금 열린 브라우저 팝오버를 닫는 것을 beforetoggle 로그로 확인해 다음 이벤트 처리 때 열도록 바꿨다. 재열기에서는 프로젝트 목록으로 이동한 후 개인 캔버스를 다시 열고 포인터를 대상 밖으로 옮겼다. 같은 z값의 선은 DOM 순서 대신 출발지·목적지로 확인하고 반복 촬영의 이름도 구분했다. 이동과 독립 실행 취소, 호버에서 새 수신기 생성·취소, 보기 재열기를 3회씩 9건 통과했다. 이전 실패를 성공 건수에 합산하지 않았다.

### 2026-12-16 · 포인터가 있는 곳에서 생성하고 같은 오브젝트에 집중하기

`CanvasView`, `ade/QuickPicker`, `quickInput`, `channels/signals`에서 빈 공간의 더블클릭과 초점이 있는 빈 캔버스의 Enter를 연결했다. 검색은 기존 ADE 도구와 일반 도구·등록한 확장을 함께 찾는다. 숫자는 수평 드래그, 범위는 슬라이더, 함수와 그래프는 기존 수식 검증과 채널을 사용한다. 색은 원형 도형이다. 붙여넣은 CSV는 실제 표, TypeScript는 코드, 공개 주소는 브라우저 오브젝트, 이미지는 기존 첨부 소유자를 거친다. 생성으로 실행·사이트 방문·공유가 시작되지 않는다. `TableObject`의 값 중심 미리보기는 새 템플릿과 빠른 생성에 적용하며 기존 표 데이터·도구는 유지한다.

[생성과 첫 화면](evidence/creation-entry.json)에서 구현 전 2건 실패를 보존했다. 생성·붙여넣기와 재열기 경로를 확인한 후, 기존 빈 캔버스까지 걸리는 테스트 선택자를 새 문서 제목으로 한정했다. 별도 개인 저장소, Vite 19585와 macOS Chromium에서 `task test:web:e2e`로 새 입력·첫 사용·모션·360~1440px 템플릿을 묶어 31건 통과했다. [실행 화면](../../screenshots/canvas-ade-2026-12-16/README.md)을 함께 확인했다.

`ade/ObjectBody`, `focus`, `useWorkspaceFocus`는 선택한 코드·표·Markdown·이미지·PDF 본문을 같은 창에서 펼친다. 기존 ADE 도구와 같은 포커스·복귀 처리, 동작 줄이기와 브라우저 전체 화면을 구분한다. [코드와 표, 평면도와 3D](evidence/focus-viewports.json)에서 확대 전후 코드와 표 변경, 카메라 행렬 및 위치 복구를 확인했다. 3D 검사의 첫 시도는 빈 화면 중앙 단추와 좌표가 겹쳐 좌표를 바꿨고, 다음 시도에서는 파일 입력이 제거되어 Esc가 빠지는 결함을 찾았다. 편집 중 초점이 본문으로 사라진 경우를 처리했다. 평면도 벽은 미리보기 취소·저장·undo를, 예제 3D는 시점만 회전하고 취소하는 과정을 실제 포인터와 렌더러 각도로 확인했다. 개별 화면의 네이티브 OS 전체 화면이나 터치 하드웨어를 여기서 인수하지 않았다.

### 2026-12-16 · 값 입력부터 채널 연결까지

**입력과 취소.** 빈 개인 캔버스의 입력을 `ade/quickInput.ts`, `math/vocabulary.ts`, 기존 수식 검증과 Papa Parse로 분류한다. 수식으로 오인한 일반 문장, 유니코드 음수, 변수만 있는 식, 인용 CSV와 초기 뷰 교체를 회귀 입력으로 남겼다. `npm run test --workspace @workanything/web -- src/ade/quickInput.test.ts src/ade/channels/geometry.test.ts tests/figjamDrawing.test.ts tests/dataObjects.test.ts`의 [수정 전 17건 실패와 수정 후 69건 통과](evidence/parsing-tests.json)를 분리했다.

**조작.** 매개변수의 [값과 범위](../../screenshots/canvas-ade-2026-12-16/parameter-options.png)는 선택한 뒤에만 보인다. `channels/ParameterSettings.tsx`는 값·단위·범위·간격을 한 번에 검사하고, 편집을 시작한 뒤 원본이 바뀌었는지 확인한다. Space로 이동하던 중 슬라이더까지 움직이던 경우와 창이 초점을 잃을 때 이동 초안이 남던 경우는 `CanvasView`에서 취소한다. [실패 후 재검사](evidence/compact-controls.json)에는 설정 3건, 공간 배치와 직접 조작 16건, 취소·복구 10건의 실행을 구별했다. 새 표만 `data.tablePreview`로 값 중심 보기를 사용한다. 셀을 누르면 해당 좌표를 편집하고 Esc로 돌아간다. 세로로 쌓은 예제의 자동 관계 경로는 `channels/curve`와 `figjamDrawing`에서 조정했다. 사용자가 그린 선의 제어점은 유지한다.

**웹과 데스크톱.** macOS arm64, Node 22.16.0, Playwright Chromium 1248, [제품 웹 3d466f56 공통 검사](evidence/check-quick-entry.json), [실제 협업 11건](evidence/collaboration-entry.json). [개발 서버의 42건 중 1건](evidence/controls-vite-entry.json)은 서비스 워커를 등록하지 않은 환경에서 오프라인 재열기를 기다리다 시간 초과했다. 제품 웹으로 [탐색·저장·동작 줄이기 등 33건](evidence/browser-storage-entry.json)이 통과했다. [두 계정 24단계](evidence/team-compact.json)는 별도 서버에서 좁은 화면, 같은 값으로 다시 계산, 권한·복원과 현재 연결을 확인했다. 모바일은 Chromium 에뮬레이션이다.

`WA_ADE_SUITE=usability task test:ade:ui`는 [별도 Electron 프로필에서 42를 43으로 바꾸고 단위와 보기 설정을 보존](evidence/electron-direct-entry.json)했다. `WA_ADE_CAPTURE=1`과 `task test:web:e2e -- /ade-create.e2e.ts -g '빈 캔버스에서'`는 [실제 입력 영상](../../screenshots/canvas-ade-2026-12-16/connect.mp4)과 [값·그래프 경로·undo 및 파일 해시](evidence/connect-video.json)를 남겼다. 그래프의 a 입력이 실제 슬라이더 값을 받고 변경 중에도 곡선이 달라진다. [task test:ade-sdk](evidence/sdk-direct.json)는 SDK 0.1.0을 별도 프로젝트에 오프라인 설치해 strict 타입 검사, 상태 값 12.5와 18, 요청·상태·응답 순서, 해제 뒤 오브젝트·연결·진행 중 요청 0건을 확인했다.

### 2026-12-16 · 선택한 원본과 편집 범위

`game/Designer.tsx`와 `ade/assets.ts`는 채택한 예제 이미지의 권한과 예상 해시를 검사해 프로젝트에 보존한다. [채택 직후 원본 해시 누락](evidence/selected-asset-before.json)과 [검색 결과 이동이 실패한 1회](evidence/source-click-before.json)를 보존했다. 원본 이동을 추적한 [재검사](evidence/original-image-roundtrip.json)에서는 원본으로 이동한 뒤 편집기에 포커스가 들어갔다. 첫 이동 실패 원인은 이 실행만으로 단정하지 않는다. PNG 원본은 앱을 재시작한 뒤에도 1,964,786바이트 전체가 일치했다. 제품 웹에서는 내장 PNG 요청을 차단한 뒤 저장해 둔 그림의 픽셀 해시를 비교했다.

[작은 오브젝트가 데스크톱에서도 전체 화면으로 열린 실패](evidence/inspector-before.json)를 확인했다. `model.inspectorFrame`, `CanvasView`, `useWorkspaceFocus`에서 에이전트와 실험실의 짧은 미리보기만 편집 중 중심을 유지해 넓힌다. 저장 크기와 협업 좌표는 유지하고, 창이 좁으면 같은 편집기를 창 전체로 펼친다. [브라우저의 이전 실패와 변경 후 결과](evidence/opening-feedback.json)에 5개 화면 크기, 1024px의 검색 초점 문제, 두 번째 반복에서 캡처 파일 덮어쓰기를 거부한 검사 환경의 실패가 있다. `CanvasNavigator`는 검색창 Enter와 고정 목록의 방향키 탐색을 구분한다. 반복 시 각 파일명 앞에 시도 번호를 넣고 기존 검사 파일을 보존했다. [두 번씩 10건](evidence/opening-search.json)이 통과했다. 중간 빌드 73a1947a의 [공통 검사](evidence/check-inline.json)와 [외부 에이전트 문맥](evidence/agent-inline.json), [4만 회 전투와 부분 채택](evidence/simulation-inline.json)은 각각 독립 실행이다.

평면도는 [이전 이미지 단일 역할을 찾던 검사](evidence/architecture-role-before.json)를 고쳐 [벽 조작과 키보드·undo](evidence/architecture-keys.json)를 확인했다. [27종 검사](evidence/floor-semantic-before.json)에서 역할이 없는 방 세 개에 이름을 지정한 문제가 따로 검출됐다. `architecture/Drawing.tsx`에서 방을 미리보기의 이미지, 편집 중의 선택 버튼으로 표현한다. 같은 면적 문구는 한 번만 읽힌다. [벽 이동 중 면적, 취소, 키보드로 방 선택](evidence/floor-semantic.json)을 확인했다. 12단계 통합 과정에서 [지정한 로컬 코드 모델 미실행](evidence/coder-unavailable.json) 때 대체 모델 호출 없이 중단했다. 필요한 모델을 로컬에 다시 열고 개별 준비 상태를 확인했다. 다음은 새 빌드에서 전체 검사와 27종 접근성, 실행기와 앱 통합 재검사다.

### 2026-12-16 · macOS C++·Metal을 실제 Electron 캔버스에 합성

[실측 결과와 실행 절차](metal-canvas.md). 동일한 셰이더와 장면을 독립 AppKit 창과 Electron에서 실행했다. 후자는 테스트 전용 N-API 모듈, IOSurface, Electron 공유 텍스처와 WebGPU를 거쳐 실제 개인 .wa의 오브젝트 안에 그린다. 기존 앱에 임의 프로세스를 연결할 수 있는 제품 기능은 추가하지 않았다. 잠금 전 단기 실행, 자동 잠금이 포함된 연속 실행, 잠금 후 비교 시험을 구분했다. 표시 시각이 유효하지 않은 독립 실행을 표시 성능 집계에서 제외했다.
