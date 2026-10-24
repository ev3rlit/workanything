# Familiar shortcuts — 상태와 권한을 통과하는 키 명령

분석 대상: Pen.app 1.2.18의 제공된 번들. 분석일: 2026-10-20.
분석 수준: 렌더러의 단축키 등록·입력 분기·명령 실행 코드 정적 확인.
실제 OS 키보드, 한글 입력기, Figma·Sketch와의 전체 호환성은 검증하지 않았다.
[공통 분석 기준](README.md)을 따른다.

## 구현의 중심

단축키는 거대한 단일 `switch`에 직접 편집 코드를 넣는 방식만으로 구현되어 있지 않다.
여러 action을 `gr()`로 등록하고 `Cae` map을 keyCode로 조회한다.
action에는 label, modifier 조건, 선택 상태 기반 `enabled`, 읽기 전용 제한 flag, 실제 `run` 함수가 들어간다. [K1, K2]

키 입력은 먼저 현재 편집 상태가 소비할 기회를 가진다.
일반 선택, path 편집, 발표, 텍스트 편집에서 같은 키의 의미가 달라질 수 있다.
따라서 “Figma와 익숙한 키”라는 문구를 모든 컨텍스트의 동일 동작 보장으로 읽을 수 없다. [K2, K5, K6]

## 입력에서 문서 변경까지

1. `handleKeydown`이 modifier 상태를 갱신한다. macOS의 platform modifier는 Meta, 나머지는 Ctrl이다. [K2]
2. 편집 입력이 비활성인지 확인한다. input·textarea·contenteditable·option·menu에 포커스가 있으면 일반 캔버스 action으로 넘기지 않는다.
3. 허용된 키는 pressed-key 집합에 넣고 `stateManager.handleKeydown()`에 보낸다.
4. 상태가 `Consumed`를 반환하면 여기서 일반 action 탐색을 끝낸다.
5. 그렇지 않으면 Mod·Shift·Alt·Ctrl bitmask를 구성하고 `xcn(keyCode)`로 후보를 찾는다.
6. platform 조건과 `ignoredModifiers`를 반영하여 후보를 순서대로 비교한다.
7. `actions.getAvailability()`가 사용 가능한지 평가하고, 선택한 action에 따라 propagation을 중단한 뒤 `actions.run()`으로 보낸다. [K1–K3]
8. action은 layout을 최신화한 뒤 선택 관리·도구 상태·undo 관리자·scenegraph 변경을 수행한다. [K3, K4]

열린 dialog/menu가 있을 때의 Escape는 일반 action 목록을 실행하지 않는 예외도 있다.
이는 Escape로 캔버스 선택을 지우는 동작과 팝업 닫기가 충돌하는 것을 피하는 분기다. [K2]

## 실제 등록에서 확인한 키

`Mod`는 macOS에서 ⌘, 다른 플랫폼에서 Ctrl을 뜻한다.
다음은 조사한 등록의 예시이며 전체 목록은 아니다. [K1, K4]

| 명령 | 등록된 키 | 적용 조건·결과 |
| --- | --- | --- |
| Move | V | move 도구 전환 |
| Hand | H | hand 도구 전환 |
| Scale | K | 편집 가능 문서, scale 입력 포커스 요청 |
| Frame | A 또는 F | 편집 가능 문서 |
| Text / Note | T / N | 각각 text / sticky note 도구 |
| Rectangle / Ellipse | R / O | 도형 도구 |
| Pen | P, Shift도 무시 | pen 도구 |
| Group / Frame selection | Mod+G / Mod+Alt+G | 선택이 있을 때 wrapper 생성 |
| Flex 추가 / 제거 | Shift+A / Shift+Alt+A | 선택 또는 layout 조건 |
| Undo / Redo | Mod+Z / Mod+Shift+Z | 편집 제한·propagation flag 적용 |
| Duplicate / Delete | Mod+D / Backspace·Delete | 선택이 있을 때 |
| Select all | Mod+A | 현재 선택의 parent 조건에 따라 범위 결정 |
| Nudge | 방향키, Shift 포함 허용 | 자유 배치 노드 이동 또는 layout 순서 변경 |
| Presentation | Mod+Enter, Shift 무시 | slides manager 진입 |
| Pixel grid 표시 | Mod+' | 설정 토글 |
| Pixel snap | Mod+Shift+' | 좌표 반올림 설정 토글 |

zoom in/out 등록은 `Equal`·`Minus`와 숫자 키패드 대체 키를 함께 가진다.
해당 등록은 `ignoredModifiers`로 Mod와 Shift를 무시하는 형태여서 “반드시 Mod가 있어야 한다”라고 요약하면 부정확하다.
OS 기본 페이지 zoom 키는 handler 앞부분에서 별도로 preventDefault/stopPropagation 처리한다. [K2, K4]

방향키 이동량 기본값은 `smallNudge=1`, `bigNudge=10`이다.
`vX()`는 Shift면 큰 이동량을 쓰고, 자유 배치 노드만 부모 좌표계로 환산하여 `x/y`를 갱신한다.
모든 선택이 layout 안에 있으면 별도 `wX()` action이 layout 방향을 보고 reorder를 수행한다.
이때 Alt는 뒤로/앞으로 한 단계가 아닌 맨 뒤/맨 앞 동작으로 바꾼다. [K4, K7]

## 임시 navigation과 상태 우선권

`Edn.handleKeydown()`은 Space를 누르면 hand 상태를 활성화한다.
modifier 없는 Z는 pointer가 눌리지 않았을 때 임시 zoom 상태를 hold한다.
keyup은 hold를 풀고, Space·hand 도구 상태에 맞춰 cursor를 복구한다. [K5]

발표 상태 `H5`는 Escape·좌우 화살표·Mod+Enter를 직접 처리하고 다른 키도 `Consumed`로 반환한다.
Undo·Redo·Cut·Paste 역시 발표 상태에서 소비된다.
이 때문에 일반 action에 같은 키가 등록되어 있어도 발표 중 문서 편집으로 바로 연결되지 않는다. [K6]

path 편집도 anchor/handle 선택에 맞춰 방향키 이동을 직접 처리한다.
동일한 작은/큰 nudge 설정을 읽되 geometry 좌표계로 이동량을 변환한다.
일반 layer 이동과 vector point 이동을 별개 상태에서 해석하는 구조다. [K7]

텍스트 입력 쪽에는 Tiptap/ProseMirror `addKeyboardShortcuts()` 경로가 별도로 들어 있다.
이는 캔버스 action registry와 독립된 편집 경로이므로 캔버스의 Undo 등록만 보고 텍스트 내부 undo까지 설명할 수 없다. [K8]

## 사용 가능 상태와 수명

`_cn`은 선택 수, group/frame 여부, layout 여부, component/instance/slot 여부 등을 계산해 action 상태로 캐시한다.
selection·node 추가/삭제·일부 property 변경 이벤트가 캐시를 무효화한다.
필요한 UI 알림은 `actionStateChangeDebounced` frame event로 보낸다. [K3]

사용 가능 상태는 unavailable, read-only, available의 세 종류다.
feature flag 또는 `enabled`가 거짓이면 unavailable이다.
편집이 필요한 flag가 있는데 문서가 read-only면 `rejectedUpdates`를 발생시킨다.
이는 UI 동작의 제한 경로다. 서버에서 동기화 명령의 권한을 검증한다는 증거는 아니다. [K3]

키 조합은 `keyCode`와 일부 `code` 비교를 함께 사용한다.
한글·비미국식 키보드 레이아웃, IME composition, OS 예약 조합의 정확한 동작은 정적 코드만으로 확정할 수 없다.
사용자 정의 keymap의 저장·충돌 해결·동기화는 조사한 registry 경로에서 확인되지 않았다.
별도 단축키 안내 dialog는 Shift+/ 입력으로 열린다. 안내 목록과 실행 registry가 완전히 동일한 데이터에서 생성되는지는 확인하지 않았다. [K2]

## 실행하지 않은 검증

- macOS·Windows에서 Mod 해석과 Ctrl/Meta가 함께 눌린 경우의 우선권 확인.
- 한글 입력 중 P·V·Space·Z가 캔버스 명령으로 새지 않는지 확인.
- input·contenteditable·메뉴·dialog·브라우저 내부 포커스별 단축키 경계 확인.
- 방향키가 자유 배치, flex 순서, path point, 발표 이동으로 각각 분기되는지 확인.
- read-only 전환 직후 undo·delete·도형 생성이 차단되는지 확인.
- window blur 뒤 pressed-key·Alt·Space·zoom hold 상태가 남지 않는지 확인.

## WorkAnything에 적용할 때

데스크톱 단축키와 메뉴, CLI, agent는 같은 도메인 명령을 호출하게 하고 키 해석은 UI 계층에 둔다.
임시 hand·zoom·text 상태는 장치별로 유지하되, 문서 수정은 사용자 ID·권한·undo 소유권을 포함하는 공통 변경 계약을 통과해야 한다.
read-only UI flag만으로 권한 회수를 완료 처리하지 않고 셀프호스팅 서버에서도 각 명령을 검증해야 한다.
협업·오프라인 병합 시나리오에서 사용자의 undo가 다른 사용자의 작업을 되돌리지 않는지 별도 검증이 필요하다.

## 원본 근거

경로는 ASAR member `out/editor/assets/index.js`, offset은 UTF-8 0 기반 byte다.
SHA-256: `932665e5eb0a9c7b9ef60b36b583ec0defe50ce9bcd50fc2a940d56abe2a2f46`.

| ID | 위치·anchor | 내용 |
| --- | --- | --- |
| K1 | byte 3342900 부근 `JVe`, `W1`, `QVe`; 3368578, `gr`, `xcn` | modifier/flag enum, keyCode registry |
| K2 | byte 6450300–6453000, `handleKeydown`, `updateModifiers` | focus·상태·modifier·dialog gate, 단축키 안내 |
| K3 | byte 3370396, `class _cn`, `getAvailability`, `run` | 선택 상태 캐시, read-only 제한, 공통 실행 |
| K4 | byte 3344099–3346430; 3358793–3368500, 각 `gr` 등록 | 표의 명령·키, nudge와 변경 block |
| K5 | byte 3486000–3491000, `Edn.handleKeydown`, `handleKeyup`, `handleWindowBlur` | 임시 hand·zoom, 상태 우선권 |
| K6 | byte 3635800–3636500, `H5.onKeyDown`, `onUndo`, `onPaste` | 발표 중 키 소비 |
| K7 | byte 3360886, `vX`, `wX`; 3614681 부근 path key handler; 5631815, `GV` | 일반·path nudge와 기본값 |
| K8 | byte 6082030 부근 `addKeyboardShortcuts` | 텍스트 편집기의 별도 undo/redo 등록 |

재현 검색: `task analysis:feature-source -- out/editor/assets/index.js 'function gr(t)' 'handleKeydown=async' 'getAvailability(e)' --context 1800 --limit 2`.
