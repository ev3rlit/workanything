# 오브젝트 연결과 SDK

[제품 정의](README.md) · [인수 추적](TODO.md) · [검사와 실행 기록](implementation.md)

**2026-12-15 우선순위는 ADE의 사용성과 UI·UX다.** 사용자가 필요한 기능을 작은 오브젝트로 구성할 수 있게 한다. 게임은 이 흐름을 검사하는 예제다. 새 게임 콘텐츠 제작을 앞세우지 않는다. 아래는 구현과 인수를 위한 계약이며 확인한 사항은 실행 기록에서 구분한다.

## 화면에서의 동작

- 오브젝트 본문에서 결과를 본다. 한 번 눌러 선택하고 드래그해 옮긴다. 두 번 누르거나 Enter로 조작하고 Escape로 돌아온다. 편집하지 않을 때 설정 양식·버튼·도움말을 펼쳐 두지 않는다.
- 값을 내보내는 오브젝트에서 원하는 입력으로 선을 잇는다. 같은 형식의 포트가 여러 개면 사용자가 고른다. 드래그가 어려운 경우와 키보드 사용자를 위한 클릭 경로를 둔다. 기존 참고선에는 실행 효과가 없다.
- 기존 데이터 선을 누르면 양 끝에 조작점이 나타난다. 바꿀 끝을 다른 오브젝트로 끌어 놓는다. 조작점을 누르거나 Enter로 열어 키보드로 고를 수도 있다. 빈 곳에 놓거나 Esc를 누르면 취소한다. 이동 전까지는 원래 값이 계속 전달된다. 실행 취소로 선을 복구한 뒤에도 확장에 대한 승인은 새로 확인한다.
- 화면 밖에 대상이 있으면 [연결점을 끈 채 캔버스 가장자리에 잠시 머문다](../../screenshots/canvas-ade-2026-12-15/reach-connection.png). 안쪽으로 돌아오면 이동이 멈춘다. [선택지가 여러 개면 놓은 자리](../../screenshots/canvas-ade-2026-12-15/reach-options.png)에서 방향키로 고르고 Enter로 확정한다. 이때 Esc나 터치 취소는 원래 위치를 복원한다. 빈 공간에 놓고 새 도구를 만들 때도 선택 후에만 저장한다.
- 새 선을 끌면 연결할 수 있는 대상에만 점이 나타난다. [입력이 다시 자기 쪽으로 들어오는 경로](../../screenshots/canvas-ade-2026-12-15/cycle-draft.png)는 점선으로 표시된다. 다른 연결을 옮기는 중에도 원래 선은 확정할 때까지 살아 있다.
- 매개변수를 바꾸면 연결된 그래프와 메트릭에서 값이 바뀐다. 값의 변화와 연결 방향만 짧게 움직인다. 화면 밖이나 움직임 줄이기 환경에서 불필요한 애니메이션을 멈춘다.
- 실행 화면에 코드·관찰값·성능·설정 버튼을 겹치지 않는다. 필요한 메트릭과 편집기를 별도 오브젝트로 추가한다. 연결이 끊기거나 권한이 회수되면 마지막 값을 현재 값으로 표시하지 않는다.

## 전달 계약

내장 [천문항](solstice.md) 도구 `solstice`는 숫자 상태 `dusk`(0~1)를 받아 하늘·등불·반사를 함께 바꾼다. `gpu`(ms)와 `fps`(프레임 제출률)는 각각 별개 메트릭의 `value`로 연결한다. 세 포트의 계약은 `wa.number/v1`이다. 수신한 카메라 입력과 GPU 자원은 해당 창에만 남는다.

| 포트 | 수명과 전달 방식 | 예 |
| --- | --- | --- |
| 상태 | 최신 값 하나를 보관하고 새 구독자에게 전달한다. 만료 시간이나 연결 해제를 확인한다. | 숫자, 곡선, 관측값 |
| 이벤트 | 구독 중 발생한 사건만 순서대로 전달한다. | 재생 완료, 수동 측정 |
| 명령 | 요청 ID와 제한 시간, 중단 신호를 사용한다. 응답에도 같은 버전의 계약을 확인한다. | 조건부 값 변경, 일시정지 |

연결선에는 양쪽 오브젝트 ID, 출력과 입력 이름, 모드, 버전 있는 계약 이름을 기록한다. 실행 중인 값, 사용자별 승인, 비밀, 프로세스와 기기 경로는 기록하지 않는다. 문서를 열거나 연결선을 복제하는 것만으로 외부 프로그램이나 비용이 드는 작업이 시작되지 않는다. 변경은 대상이 확인하고 공통 변경·권한·undo 계약을 거친다. 같은 문서라도 다른 실행 세션의 실시간 데이터는 섞이지 않는다.

### 오래된 값을 새 값처럼 보이지 않게 하기

상태 포트에 수명(TTL)을 지정하면 패킷의 `expiresAt`은 만료 시각이다. 구독자는 `stale`이 오면 현재 값 표시를 지운다. 과거 그래프는 남겨도 된다. 새로 발행하면 다시 연결된다. 신뢰된 호스트를 직접 구현할 때는 문서가 다시 보이거나 방문 기록에서 돌아온 직후 `host.refresh()`를 호출한다. WorkAnything 캔버스는 두 경우를 처리한다.

명령은 `ctx.deadline` 안에 끝나야 한다. 비동기 작업에는 `ctx.signal`을 전달하고, 대기가 끝나면 **저장하거나 값을 바꾸기 직전**에 `ctx.assertCurrent()`를 호출한다. 이미 외부에서 실행한 작업은 응답을 버려도 취소되지 않는다. 영속적인 쓰기는 문서 변경 API와 별도의 중복 방지 키를 쓴다. [지연된 타이머와 취소 검사](evidence/timer-boundaries.json) · [실행을 멈췄다가 이어 보기](evidence/profile-deferred.json)

## 검증 순서

1. 게임과 무관한 숫자 → 함수 → 시각화 흐름을 먼저 검증한다. 사용자가 선을 만들고 끊고 복원하는 동작, 조건이 맞지 않는 연결과 접근성 경로를 확인한다.
2. 앱에서 분리해 설치한 TypeScript 패키지와 실제 확장 renderer로 데이터·렌더링·편집·명령을 검증한다.
3. 게임은 화면만 남기고 같은 API를 통해 별도 메트릭·편집기와 연결한다. 기존 엔진 동작·리플레이·실험을 다시 확인한다.
4. 캔버스의 다른 도구에 같은 모델을 적용하고 협업자별 권한·해제·재접속·데이터 보존을 확인한다.

## 직접 만들기

1. 루트에서 `task test:ade-sdk`를 실행한다. `.analysis/canvas-ade/`에 ESM과 선언 파일을 담은 `workanything-ade-sdk-0.1.0.tgz`와 [배율 예제](../../../packages/ade-sdk/examples/meter.ts)의 설치 파일 `meter.json`이 생긴다. 프로젝트 외부에서 `npm install /절대경로/workanything-ade-sdk-0.1.0.tgz`로 설치한다. 레지스트리에 게시하지 않는다.
2. 빈 개인 캔버스 또는 ‘오브젝트 연결’ 템플릿에서 프로젝트 패널을 열고 개인 확장에서 JSON 파일을 선택해 등록한다. 오브젝트 추가 검색에서 ‘배율’을 선택한다. 확장의 왼쪽 원을 누르고 ‘주파수’의 값과 reading을 잇는다. 새 연결선의 ‘연결 설정’에서 이 세션의 전달을 허용한다.
3. 배율의 오른쪽 포트 scaled를 메트릭의 숫자에 연결하고 허용한다. 확장의 본문을 더블클릭해 배율을 바꾸면 원본 주파수는 유지되고 메트릭이 갱신된다. ‘값 변경 → apply’는 결과를 주파수에 되돌릴 수 있는 별개의 명령 권한이다. 확장에 입력될 숫자와 확장이 요청할 변경의 범위를 개별 승인한다.
4. 재열기·장치 변경·접근 회수 후 다시 승인한다. 이전 패킷·승인을 복원하지 않는다. 실제 renderer 코드와 타입 예제는 [SDK 안내](../../../packages/ade-sdk/README.md)에서 확인한다.

### 공통 API

`@workanything/ade-sdk`의 `definePorts`, `state`, `event`, `command`로 계약과 입력 검사기를 지정한다. 신뢰된 호스트에서만 `@workanything/ade-sdk/host`의 `ChannelHost`를 사용한다. `mount`로 받은 endpoint에서 상태·이벤트를 `publish`하고 `subscribe`한다. 명령 제공자는 `handle`하며 호출자는 `request`로 답을 받는다. 호스트는 양 끝의 모드·버전·권한과 데이터 검사기를 매번 확인한다. 실행 중 권한이 달라지면 `refresh()`를 호출하고, 비동기 처리자는 반영 직전에 `ctx.assertCurrent()`를 사용한다.

확장에는 `@workanything/ade-sdk/object`의 `defineObject`, `RendererApi`와 샌드박스의 `window.workAnything.channels`를 사용한다. 확장 v1에서 숫자·수열·문자열·불리언·수치 이벤트·수치 변경 요청을 지원한다. 임의의 기기 API와 새 코드 실행 권한은 노출하지 않는다. `patch`에는 최신 revision이 필요하다. 포트 전달 제한과 확장 bridge의 제한은 별개다. bridge의 기존 20건/초, 봉투 포함 64KiB, 명령 응답 최대 4.5초를 지킨다.

CLI는 기존 owner 또는 협업 권한으로 아래 명령을 실행한다. 조회 결과에는 연결 계약과 revision이 포함된다. 새 연결은 모드와 포트 선언만 기록한다. 설치 환경에 맞는 포트가 없으면 비활성 상태로 남는다.

```sh
wa ade channels --canvas CANVAS
wa ade connect --canvas CANVAS --revision REVISION --source PARAM --output value --target METER --input value --mode state --contract wa.number/v1
```

공통 채널은 현재 열린 문서 세션에서 동작한다. 협업자는 연결과 확정된 문서 변경을 공유하고 각자 실행한 장치의 관측값만 받는다. 연결선만으로 협업자 기기의 프로세스를 실행하거나 사용자의 샌드박스에 승인을 주지 않는다.

### 오브젝트 안에서 동작 줄이기

HTML과 확장 오브젝트는 같은 읽기 전용 API로 현재 기기의 움직임 설정을 따른다. 앱이나 운영체제에서 동작 줄이기를 켜면 `true`다. 호스트와 연결되기 전에도 기본값은 `true`다. 데이터 전송을 허용하지 않아도 쓸 수 있고, 두 설정을 따로 공개하지 않는다.

```tsx
function useReducedMotion() {
  const { motion } = window.workAnything.channels
  return React.useSyncExternalStore(motion.subscribe, motion.getSnapshot)
}
```

일반 JavaScript에서는 처음에 `motion.getSnapshot()`을 읽고 `const stop = motion.subscribe(update)`로 변경을 받는다. `update`에서 다시 읽어 진행 중인 애니메이션을 멈추고 최신 값을 즉시 표시한다. 표시 중인 값을 갱신하는 구독은 유지하고 오브젝트를 닫을 때 `stop()`으로 정리한다. [React 예제 코드](../../../apps/web/src/ade/live/webTemplate.ts) · [SDK 타입](../../../packages/ade-sdk/src/object.ts)

## HTML 화면에서 연결하기

1. 템플릿 **React · 반지름과 넓이**를 열고 넓이 메트릭의 [권한 검토](../../screenshots/canvas-ade-2026-12-15/first-react-review.png)를 누른다. `value → radius`를 허용하면 원의 반지름이 52에서 68로 바뀐다. `area → value`도 허용하면 [넓이 14,527](../../screenshots/canvas-ade-2026-12-15/first-react-value.png)이 보인다. 검토를 여는 것만으로는 허용되지 않는다. 원의 **데이터 연결**과 선의 **연결 설정**에서도 허용과 취소가 가능하다. [입력·출력·취소·재허용](evidence/first-use.json)과 [팀 권한 회수](evidence/navigator-and-grants.json) 검사 참조.
2. 원을 두 번 누르고 방향키를 누른다. 두 연결만 허용한 시점에는 슬라이더를 바꿀 수 없다. **변경 허용**으로 `set → resize`를 추가한 뒤에는 원의 둘레를 끌거나 방향키로 원본을 바꿀 수 있다. 첫 Escape는 페이지에 전달하고 두 번째는 캔버스로 돌아간다.
3. **HTML 코드**에서 소스를 바꾸면 기존 실행의 연결이 닫힌다. 다시 실행한 뒤 연결을 허용한다. 썸네일 생성에는 데이터 포트를 열지 않는다. 코드와 선은 문서에 저장되며, 실행과 허용은 복원되지 않는다.

기존 HTML 오브젝트에도 아래 블록을 한 번만 추가할 수 있다. 숫자를 받고 두 배로 계산해 메트릭으로 보낸다. HTML 환경에는 `window.workAnything.apiVersion`과 `channels`만 있다. 네트워크, 문서 읽기·패치, 장치 API가 추가되지 않는다.

```html
<script type="application/wa-channels">
{"version":1,"inputs":{"amount":"number"},"outputs":{"total":"number"}}
</script>
<script>
const bus = window.workAnything?.channels;
const off = bus?.subscribe("amount", async ({packet}) => {
  try {
    if (packet) await bus.publish("total", packet.value * 2);
    else await bus.clear("total");
  } catch (error) { console.error(error); }
});
window.addEventListener("pagehide", () => off?.(), {once:true});
</script>
```

선택적으로 `<!--wa:react-->`를 넣으면 오프라인 프레임에서 React와 `ReactDOM.createRoot`를 사용할 수 있다. JSX와 TypeScript 소스는 먼저 JavaScript로 빌드한다. 프레임별 선언은 UTF-8 8 KiB 이내다. 1초에 64건을 넘기면 연결을 종료한다. 최대 대기 32건, 명령 시간은 최대 4.5초다. 웹 서비스·일반 브라우저 및 외부 창에는 이 API를 삽입하지 않는다.

[실행 가능한 React 소스](../../../apps/web/src/ade/live/webTemplate.ts) · [SDK 타입과 선언 생성](../../../packages/ade-sdk/src/object.ts)

## 프레임 측정 API

`@workanything/ade-sdk`의 `standard.profile`은 상태 출력 `wa.profile/v1`이다. 브라우저, 확장, 시뮬레이터 등 어떤 발행자든 같은 규격을 사용할 수 있다. 프레임을 재전송할 때 같은 순번을 쓰고 설정이나 실행이 바뀌면 새 `run`을 발급한다.

```ts
const ports = definePorts({ inputs: {}, outputs: { profile: standard.profile } })
const view = host.mount("viewer", ports)
view.publish("profile", {
  run: "run-3",
  first: 0,
  frames: [{ms: 16.4, cpu: 2.5, gpu: 1.2}, {ms: 16.7, cpu: 2.4, memory: 56}]
})
```

한 번에 1~120개의 연속 표본을 보낸다. `first`는 0부터 시작하는 순번, `ms`는 필수이며 시간은 ms, 힙은 MiB다. 측정 불가 항목은 생략한다. 1.5초 동안 새 표본이 없으면 측정 중지다. 프로파일러가 제공하는 `frameTimes`, `cpuTimes`, `gpuTimes`, `heap`은 각 유효 값의 계열이다. 서로 다른 계열의 같은 인덱스가 같은 시각이라는 보장은 없다. 전체 행은 측정 기록에서 확인한다. [실제 측정](evidence/profile.json).

## 입력을 조건에 따라 분기하기

슬라이더의 출력선을 빈 곳에 놓고 **규칙**을 고른다. 위에서부터 조건을 확인해 처음으로 맞는 줄을 강조한다. 한 줄의 조건은 모두 참이어야 한다. 줄을 열어 기준값·출력값·우선순위를 바꾸거나 비교할 입력을 늘릴 수 있다. A·B·C 중 규칙에 필요한 입력이 없거나 연결한 값이 유효하지 않으면 이전 결과를 지운다.

| 출력 | 전달할 때 | 사용 예 |
| --- | --- | --- |
| `value` · wa.number/v1 | 숫자가 달라질 때 | 메트릭에 현재 보정값 표시 |
| `state` · wa.text/v1 | 상태가 바뀔 때 | high, neutral, low 표시 |
| `change` · wa.pulse/v1 | 이전에 유효한 상태와 새 상태가 다를 때 | 알림 횟수 관찰 |

다시 연결하거나 파일을 다시 열면 현재 값과 상태를 계산한다. 첫 계산을 변경 사건으로 발행하지 않는다. [실제 화면과 실행 검사](evidence/decisions.json)에서 4개 입력으로 사건 2회와 재열기 후 재발행 0회를 확인했다. 외부 TypeScript 도구는 [SDK 예제](../../../packages/ade-sdk/README.md#ordered-decisions)의 `compileDecision`으로 사용자 정의 필드·상태·이전 상태에 따른 전이를 정의할 수 있다.

## 입력에서 매개변수 만들기

입력점을 빈 곳까지 끌어 원하는 매개변수를 선택한다. 새 슬라이더는 수신기가 선언한 이름·초깃값·단위·범위·간격을 이어받는다. 오브젝트와 선을 함께 실행 취소한다. 편집 간격에 딱 맞지 않아도 범위 안의 연속 측정값은 받을 수 있다. 범위를 벗어나면 구독자와 연결 설정 모두 `invalid` 상태가 되고 패킷을 전달하지 않는다.

```ts
import { numericInput, definePorts } from "@workanything/ade-sdk"

const gravity = { title: "중력", unit: "m/s²", min: 0.1, max: 40, step: 0.01, value: 9.81 }
const ports = definePorts({ inputs: { gravity: numericInput(gravity) }, outputs: {} })
const manifest = { version: 1, inputs: { gravity: "number" }, controls: { gravity } } as const
```

`controls`는 HTML과 확장 SDK의 기존 v1 선언에 선택적으로 추가한다. 같은 키의 숫자 입력이 있어야 한다. 초깃값은 최소값에서 지정한 간격으로 도달할 수 있어야 한다. 제목은 최대 80자, 단위는 16자(UTF-16)다. 기존 연결·변경 허가는 그대로 필요하다. 범위를 바꾸면 설치한 버전과 현재 선언을 다시 확인한다.

- 게임의 `speed`·`gravity`·`spawnRate`는 실행 중인 설정과 리플레이 입력을 바꾼다. 원본 CSV나 TypeScript는 보존한다. 적용한 값은 `currentSpeed`·`currentGravity`·`currentSpawnRate`로 꺼낸다. 유효하지 않은 입력에서는 실행을 멈추며 정상 입력이 돌아와도 자동 재개하지 않는다.
- 실험 기기의 `gravity`·`frame`은 다음 실행 조건이다. `mean`·`rendered`는 조건에 맞는 실제 결과에서만 나온다.
- 타임라인은 위치 `time`(초), 출력 이득 `gain`(0~2)을 받고 `position`·`duration`(초), 현재 장면 번호 `shot`, 재생 중 `level`(RMS)을 내보낸다. 입력점에서 만든 탐색 슬라이더는 현재 편집본 길이를 기준으로 한다. 시간 입력이나 연결만으로 소리가 나지 않는다.


## 평면도와 공간 모델

평면도에서 방을 클릭하면 이름·분할·합치기를 편집한다. 벽을 끌거나 방향키로 10 cm씩 이동한다. Shift와 방향키는 50 cm 이동이다. 포인터를 놓으면 한 번의 변경으로 저장하고 Esc로 취소한다. **공간 모델 연결**으로 3D 보기를 만든다. 방향키로 회전하고 Home으로 시점을 복원한다. 기준안을 저장한 뒤 도면을 변경하면 같은 카메라로 전후를 비교할 수 있다.

| 방향 | 키 | 형식과 의미 |
| --- | --- | --- |
| 도면 입력 | `height` | `wa.number/v1` 층고 2.2~6 m. 연결 해제하면 저장한 높이를 사용한다. |
| 도면 출력 → 공간 입력 | `plan` | `wa.floor/v1` 상태. 직사각형 한 층의 치수와 방을 전달한다. |
| 도면 출력 | `area`, `volume`, `count` | `wa.number/v1` 벽 중심선 기준 m², m³, 방 수 |

`plan`은 `{widthDm, depthDm, heightM, rooms}`로 구성된다. `rooms`는 `{id, name, x0, z0, x1, z1}`의 배열이다. 층고만 m이고 나머지 길이 및 좌표는 10 cm 정수 단위다. 북서 모서리가 원점이다. 방은 1~16개, 가로·세로 각 1.5 m 이상이며 빈틈·겹침 없이 층을 채우고 모든 방으로 이어지는 통로를 배치할 수 있어야 한다. 중복 ID, 잘못된 높이, 연결이 끊긴 상태에서는 해당 신호를 비운다. 공유 문서에는 입력받은 일시 값과 카메라 동작을 쓰지 않는다. [검사 및 사용 예](evidence/architecture.json) · [화면](../../screenshots/canvas-ade-2026-12-15/floor-ports.png).


## 에이전트 응답을 채널로 연결하기

**입력 → 전달 내용 검토**에서 실제 외부로 나가는 값을 확인한다. 연결된 오브젝트마다 별도로 읽기와 외부 전달을 승인한다. 평면도는 치수·방·면적, 시나리오는 저장한 매개변수, 규칙은 조건·출력값, 타임라인은 편집한 구간과 메모를 제공한다. 타임라인에 연결한 미디어 원본·주소·기본 파일명, 장치 값과 실시간 입력은 포함하지 않는다.

### 지정한 형식으로 받기

표에서 행 하나를 골라 인원과 총작업량을 뽑는 경우 아래 내용을 `fields.json`으로 저장한다. 요청의 목표에는 행을 식별할 값과 열 이름을 명시한다.

```json
{
  "type": "object",
  "properties": {
    "people": {"type": "integer", "minimum": 1},
    "effort": {"type": "number", "minimum": 0}
  },
  "required": ["people", "effort"],
  "additionalProperties": false
}
```

```sh
wa --timeout 60 ade local --request request.json --port PORT --schema fields.json > response.json
wa ade attach --canvas CANVAS_ID --input response.json
```

[llama.cpp의 JSON Schema 출력](https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md)을 지원하는 로컬 모델을 직접 지정한다. 모든 객체에 `properties`·`required`·`additionalProperties: false`를 지정한다. 스키마는 32 KiB, 하위 깊이 8, 객체별 속성 48개까지다. 숫자·정수·문자열·불리언·null·배열·객체와 기본 길이·범위·열거 제약을 허용한다. 외부 참조와 정규식은 사용할 수 없다. 모델 응답은 CLI에서 다시 검사한다. 중단되거나 형식이 다르면 실패 응답에 원문을 남긴다. 형식 검사는 수치의 정확성을 보증하지 않는다.

검토한 응답에만 `--accept`를 더한다. 캔버스에서 결과를 열고 원하는 값 오른쪽의 차트 아이콘을 선택한다. 해당 필드만 `wa.number/v1` 또는 `wa.series/v1` 상태 포트로 공개되고 연결된 메트릭이 생긴다. 기존 메트릭이 있으면 그쪽으로 이동한다. 실행 취소 한 번으로 공개와 추가를 되돌린다. 다른 수신기로 연결할 때도 같은 포트를 쓴다.

- 표로 표시할 수 있는 응답은 64,000자 이내의 단일 객체, 1~48개의 최상위 값으로 구성한다. 숫자·텍스트·불리언·null과 유한한 숫자 1~4,096개의 수열을 받는다. 출력 키는 영문자로 시작하는 64자 이내의 영문·숫자·점·하이픈·밑줄 조합이다. 예약된 프로토타입 이름은 제외한다.
- 기존 값이나 수열을 변경한 응답은 해당 포트에서 이전 값을 계속 전송하지 않는다. 원본 입력이 바뀌면 과거 실행의 응답은 그대로 두고 원본 변경을 표시한다. 다시 열거나 연결하는 동작이 모델을 실행하지 않는다.

### 원문의 한 곳만 바꾸는 제안

요청에 **수정 제안**을 허용한 입력이 있어야 한다. `wa ade inspect --request request.json`으로 확인한 1부터 시작하는 입력 순번과 한 곳에서만 나타나는 원문을 지정한다. 예를 들어 두 번째 문서의 수치가 아래와 같다면 다음 명령을 쓴다.

```sh
wa --timeout 60 ade local --request request.json --port PORT --propose 2 --find 0.18 > response.json
```

모델은 교체할 값과 이유를 돌려준다. CLI가 원문에서 해당 부분 한 곳만 교체한 제안을 만든다. 숫자 형식의 원문에는 숫자 응답만 받는다. 이 명령은 문자열 치환이므로 식별자 등에서 일부만 일치하는지 변경줄을 확인한다. 응답 연결 후에도 원본은 유지된다. 사용자가 **이 변경 채택**을 선택할 때 제안과 수신 기록, 대상의 권한과 원본 버전을 다시 검사하고 채택 기록까지 하나의 변경으로 남긴다. 해시는 변경 감지에 쓰며 발신자를 인증하지 않는다.


## 이미지 응답과 선택

외부 도구는 [SDK 이미지 응답](../../../packages/ade-sdk/README.md)의 `imageReply`에 PNG·JPEG·WebP Blob과 제목, 생성 지시문을 전달한다. 출력 JSON을 `wa ade answer --request request.json --input images.json`으로 묶는다. 응답 본문의 `workanything.ade.images.v1` 형식은 제목과 각 후보의 제목·생성 지시문·SHA-256만 받는다. 경로·주소·실행 옵션은 거부한다. 이미지 원본은 사용자가 별도로 전달하고 앱에서 직접 선택한다.

1. 에이전트 입력에서 비교할 원본 그림에 **화면 포함**을 선택한다. 화면을 함께 승인한 같은 캔버스의 첫 번째 이미지 또는 아트만 원본 칸에 표시한다. 기획서와 목표도 함께 검토해 요청을 내보낸다.
2. 수신 내용을 검토해 응답을 연결한다. 결과를 열어 **이미지 연결**에서 해당 파일을 함께 선택한다. 순서와 로컬 파일명에 의존하지 않는다. 1~8장, 한 장 32 MiB·전체 64 MiB 이내, 각 변 8,192px 이하, 한 장 16,777,216픽셀 이하까지 지원한다. 같은 제목·같은 파일의 중복은 허용하지 않는다.
3. 방향키나 Home·End로 옮겨 보고 필요하면 선택 이유를 입력한 뒤 **이 시안 채택**을 누른다. 원본과 나머지 후보를 보존하고, 선택한 시안·요청·검토자의 관계를 별도의 기록으로 저장한다. 새 도구의 입력으로 쓰려면 연결한 아트 오브젝트를 선택한다.

파일 묶음은 전부 검사한 다음 저장하고, 캔버스의 오브젝트·연결은 한 번에 변경한다. 파일 저장 중 네트워크가 끊기면 저장소에는 참조 없는 첨부가 남을 수 있다. 사용자가 삭제한 후보는 남은 파일만 다시 연결한다. 이미지의 일치 검사는 생성 주체나 이용 권한을 증명하지 않는다.


## 실제 전달을 표시하는 호스트 API

캔버스와 같은 신뢰된 호스트에서 아래처럼 연결별로 구독한다. 렌더러에 데이터 읽기나 실행 권한을 추가하지 않는다.

```ts
import type { Activity, ChannelHost } from "@workanything/ade-sdk/host"

export function followWire(host: ChannelHost, id: string,
                           animate: (direction: "forward" | "back") => void) {
  return host.watchActivity(id, (kind: Activity) => {
    animate(kind === "request" ? "back" : "forward")
  })
}

const unsubscribe = followWire(host, "wire", drawPulse)
// 연결 표시를 없앨 때
unsubscribe()
```

전달한 상태는 `state`, 일회성 알림은 `event`다. 작업 요청은 입력에서 출력 쪽으로 향하는 `request`이고 응답은 반대로 향하는 `reply`다. 콜백은 이 네 종류만 받는다. 저장된 상태를 구독 시 돌려주는 동작이나 거부된 요청에는 애니메이션을 시작하지 않는다. 요청 중에 권한을 회수하면 회수 전 요청 표시는 남을 수 있지만 결과는 전달하지 않는다. [독립 프로젝트 설치와 타입 검사](evidence/sdk-activity.json)에서 요청·상태 변경·응답의 순서를 확인했다. 실제 실행 예제는 [consumer.ts](../../../packages/ade-sdk/examples/consumer.ts)에서 볼 수 있다.

