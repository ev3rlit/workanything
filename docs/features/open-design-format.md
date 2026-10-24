# Open design format — `.pen` 문서와 에이전트 계약

대상: 제공된 Pen 1.2.18. 공개 스키마·private 스키마·직렬화기·로더를 정적으로 읽었다. [공통 분석 기준](README.md)을 따른다. 파일을 앱에서 열거나 에이전트로 변경하는 실행 검증은 하지 않았다.

## 핵심 구현

일반 `.pen`은 노드 트리를 담은 JSON 텍스트다. 런타임 scene graph를 그대로 덤프하지 않고 `FileManager`에 해당하는 `kpn`이 노드·참조·변수·테마·의존 파일 URI를 저장용 구조로 변환한다. 공유 전송에서는 같은 JSON을 Zstd로 압축하며, 자산을 묶은 ZIP snapshot도 별도 경로로 만든다. 이 세 표현을 하나의 파일 포맷으로 혼동하면 안 된다.

근거: `out/editor/assets/index.js` byte **3729893**, **3733585**, **6351191**; `node_modules/@ha/shared/src/share-pen-bytes.ts:4–11,65–83`.

## 데이터 계약

| 필드 | 관찰한 의미 |
| --- | --- |
| `version` | 현재 generated public/private 계약 모두 `2.21` |
| `children` | frame/group/도형/path/text/browser/script/ref 등의 트리 |
| `imports` | 별칭 → 상대 `.pen` URI; 파일 간 컴포넌트·변수 참조의 기반 |
| `themes` | 테마 축 이름 → 가능한 값 목록 |
| `variables` | boolean/color/number/string 값 또는 테마 조건별 값 |
| `id`, `ref`, `descendants` | 노드 식별·인스턴스 참조·하위 속성 override |
| `fileToken` | private 계약의 UUID 기반 파일 식별 토큰 |
| `fonts` | private 계약의 문서 폰트와 variable font 축 정보 |

Public `Document`는 `node_modules/@ha/schema/src/generated-types-public.ts:405–454`, private 확장은 `generated-types-private.ts:428` 이후에 있다. Private 노드 목록에는 public 목록에 없는 `line`, `connection`도 보인다. 공개 문서만으로 저장 파일의 모든 필드를 설명할 수 없다.

## 열기와 복구 순서

`kpn.open`은 undo·변수·자산·파일 watcher·기존 scene graph·문서 registry를 초기화하고 update block을 연다. `loadContent`를 거친 후 undo를 남기지 않는 block으로 commit하고 프레임을 요청한다. 초기화와 데이터 로딩이 같은 흐름에 있다는 정적 관찰이며, 실패 시 기존 문서가 반드시 보존된다는 보장은 아니다.

`loadContent`에서 관찰한 순서는 다음과 같다.

1. 빈 파일이면 현재 버전의 빈 `children` 문서를 만든다.
2. `JSON.parse`를 시도하고 실패하면 `_Wt` 변환 결과를 다시 파싱한다. `_Wt`의 모든 허용 구문을 이번 분석에서 규정하지 않았다.
3. 버전이 다르면 `hGe` migration 경로를 거친다.
4. `GGt` validator가 오류를 수집한다. 오류를 로그·telemetry로 알린다고 해서 곧바로 전체 파일을 거절하는 것은 아니다.
5. 누락된 노드 ID를 채우고, 중복 ID 수정과 placeholder 정리를 수행한다.
6. root 문서의 `fileToken`이 유효한 UUID이면 재사용하고, 아니면 새 토큰을 만든다.
7. 폰트·imports·테마·변수를 로드하고 노드를 부모에 삽입한다.
8. 지원하지 않는 버전·누락 library·잘못된 참조와 override를 오류 또는 경고로 알린다.

근거: renderer byte **3723751** `class kpn`, **3724784** 부근 `loadFile`, **3725980** `loadContent`. 정확한 literal 위치는 공통 검색 task로 재확인할 수 있다.

Library를 읽을 때는 ID와 참조 경로를 document 별칭으로 한정한다. `.lib.pen`을 root로 연 경우 imports를 재귀적으로 처리하는 일반 root 경로를 건너뛰는 조건도 있다. 임의 깊이의 library 의존성을 모두 지원한다고 해석하지 않는다.

## 저장용 직렬화

`serializeDocument`는 해당 문서에 속한 root children, 테마, 변수를 모은다. Main 문서에는 imports와 fileToken을 추가하고 문서 폰트도 직렬화한다. `serializeNode`는 일반 트리와 prototype을 가진 instance를 구분하며 instance는 `ref`와 overrides 형태로 저장한다.

`export`는 `baseURI`를 기준으로 자산·script·shader·font·import URI를 다시 계산한다. Save As에서 의존 파일을 옮겨야 하면 충돌하지 않는 이름을 계획하고, library는 새 URI를 기준으로 재직렬화한다. 반환값에는 JSON `content`, library 출력, 이동할 의존 파일 목록이 함께 있다. JSON 출력은 `JSON.stringify(..., null, 2)`다.

근거: renderer byte **3729893–3730798**, **3733585–3734600**. 저장 요청 입구 `SceneManager.serializeDocument`는 byte **3506072**이며 사용자 저장 시 placeholder를 정리한 뒤 file manager로 위임한다.

실제 디스크 쓰기는 host 쪽 `out/file-storage.js:29–46,73–95`와 `out/file-io.js:94–126`에 있다. 임시 파일·sync·rename 방식의 원자적 저장과 URI 기반 backup을 사용한다. 복구 선택은 `out/load-document.js:42–95`에 있다. 이는 코드상 내구성 설계이며 강제 종료 복구 실험 결과가 아니다.

## 자산과 이동성

일반 JSON은 이미지·폰트·shader·script·다른 library 파일의 존재를 대체하지 않는다. `draftSnapshot`은 이 의존성을 별도 map에 수집하고 `zip:///images`, `fonts`, `scripts`, `shaders`, `libraries`, `browser-previews` URI로 다시 배치한다. ZIP은 문서와 의존성을 이동시키는 보조 산출물이다.

근거: renderer byte **3730798–3732567**; ZIP 구성 `$On`은 byte **6348000** 이후의 동일 공유 모듈. 브라우저 preview는 선택적으로 포함되며 cookie·인증 세션 자체를 문서에 담았다는 증거는 없다.

## 에이전트가 다루는 방법

JSON 구조가 있어 외부 도구가 파일을 읽고 쓸 수 있고, MCP `execute`는 열린 scene graph에 조회·변경 요청을 보낸다. `Copy as JSON`도 renderer byte **3354712** 부근에서 선택 노드를 같은 serializer로 출력한다. 열린 문서의 메모리 상태와 디스크 파일을 별개 프로그램이 동시에 덮어써도 안전하다는 의미는 아니다.

공개 형식이라는 제품 표현은 확인 가능한 스키마와 JSON 저장 구조에 대응한다. 이 사실만으로 앱 전체의 소스 공개·재배포·자산 라이선스를 허용한다고 판단하지 않는다. 제품 코드로 원본 구현을 복사하지 않았다.

## 미확인과 검증 시나리오

- 최소 파일, public/private 필드 포함 파일, 구버전 파일을 열고 저장해 round-trip 차이를 비교한다.
- 중복 ID, 잘못된 ref, 손상된 JSON, 누락 library·font·shader를 넣어 경고 이후 실제 보존 범위를 확인한다.
- Save As로 프로젝트를 다른 폴더에 옮기고 모든 상대 URI가 유지되는지 확인한다.
- 저장 중 프로세스를 종료하고 원본·backup 복구를 확인한다.
- 열린 문서에 MCP 변경과 외부 파일 수정을 동시에 보내 충돌 처리를 확인한다.

위 시나리오는 실행하지 않았다. 세부 migration 전체와 validator의 허용 범위, 서버 동기화 포맷은 미확인이다.

## WorkAnything에 적용할 설계 제안

안정된 ID·스키마 버전·이식 가능한 자산 참조·공통 직렬화기를 두되, JSON 파일 존재만으로 공동 편집을 해결하지 않는다. 데스크톱·CLI·agent는 같은 명령·권한·revision 계약을 사용해야 한다. 공유 문서에는 장치의 절대 경로·프로세스·비밀정보를 넣지 않고, 자체 서버의 변경 기록·snapshot·자산 백업과 복원을 함께 설계해야 한다.
