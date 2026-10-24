# Components — 재사용 심볼과 인스턴스 override

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. 스키마·번들 사용 문서·렌더러의 prototype, mutation, 직렬화 경로를 정적으로 확인했다. 앱에서 실제 컴포넌트를 생성하거나 저장 파일을 왕복 검증하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

컴포넌트는 별도 UI 위젯 클래스가 아니라 `reusable: true`인 일반 문서 노드다. 인스턴스는 저장 형식에서 `type: ref`와 `ref` 경로를 갖고, 로딩 뒤에는 원본 노드와 연결된 prototype 관계와 확장된 자식 트리로 동작한다. 원본 속성 전파와 인스턴스별 override를 함께 유지하는 모델이다. [S1][S2]

| 층 | 확인한 데이터 | 의미 |
| --- | --- | --- |
| 저장 원본 | `id`, `reusable: true`, 일반 노드 속성·children | 재사용 가능한 트리 |
| 저장 인스턴스 | `type: ref`, `ref`, root 속성 | 원본 참조와 root override |
| 저장 descendant | `descendants[path]` | 하위 속성 override 또는 트리 교체 |
| 메모리 prototype | `node`, `overriddenProperties`, `childrenOverridden` | 상속 대상, 변경된 필드, 자식 교체 여부 |
| 메모리 원본 | `instances: Set` | 변경을 전파할 인스턴스 목록 |
| 경로 | instance boundary를 `/`로 연결 | 중첩 인스턴스 내부의 주소 |

`Entity.id`는 `/`를 포함하지 않는 고유 문자열이다. `Ref.descendants`의 키가 계층 경로이므로 ID와 경로를 구분한다. 인스턴스의 하위 노드 이름을 저장 ID로 대체하는 모델로 읽으면 안 된다. [S1]

## 생성과 연결

`Create component` 명령은 `beginUpdate()` 뒤 선택 노드의 `isUnique`를 검사한다. instance 내부에서 독립적이지 않은 노드는 컴포넌트로 전환하지 않고 오류를 표시한다. 적합한 노드에 `setReusable(rollback, true)`를 적용하고 undo 가능한 block으로 commit한다. [S3]

`attachToPrototype`은 이미 prototype이 있으면 오류를 내며 `{node, overriddenProperties, childrenOverridden}`를 설정하고 원본의 `attachInstance`를 호출한다. attach/detach와 reusable 변경에는 rollback 작업이 기록된다. 원본과 인스턴스 사이를 단순 ID 문자열 조회만으로 처리하지 않는다. [S2]

`copyNode`는 `createInstancesFromSubtree()` 결과에 새 unique ID를 부여하고, 명시된 override를 적용한 뒤 `ensurePrototypeReusability()`를 호출한다. 복사한 객체는 원본의 reusable 여부와 기존 prototype chain에 따라 연결·독립 관계가 정규화된다. 모든 Copy가 원본과 완전히 독립한 deep clone이라는 뜻은 아니다. [S4]

## 원본 변경이 전파되는 방법

```text
원본 property assignment
  → onPropertyAssigned
  → 원본 instances 순회
  → 각 instance.prototypePropertyChanged(property)
  → override가 없으면 prototype 값 대입
  → 해당 노드의 layout/transform/visual cache invalidation
```

`prototypePropertyChanged`는 다음 예외를 둔다. width/height가 고정 크기가 아닌 경우와 layout 안의 x/y는 원본 값을 무조건 복사하지 않는다. `overriddenProperties`에 들어 있는 필드도 상속하지 않는다. 이 때문에 원본의 색 변경은 전파되더라도 특정 인스턴스의 색 override는 유지되는 구조다. [S2]

여기서 override는 노드 단위다. 번들 guide도 한 노드의 override가 모든 자식에게 자동 상속되는 것은 아니라고 설명한다. theme inheritance 같은 별도 문서 상태와 component property override를 혼동하면 안 된다. [S5]

`ensurePrototypeReusability`는 더 이상 reusable이 아닌 prototype을 지나 다음 유효한 원본을 찾으며 override 집합과 childrenOverridden을 합친다. 적절한 원본이 없으면 detach하고 필요한 descendant에 새 ID를 부여한다. 원본의 reusable 표시를 끄는 동작은 참조를 그대로 방치하는 단순 flag 변경보다 범위가 넓다. [S2]

## 중첩 주소와 subtree 교체

`getPath`는 `isInstanceBoundary`를 만날 때 상위 instance ID를 `/`로 앞에 붙인다. `canonicalizePath`와 `getNodeByPath`는 이 주소를 scenegraph 노드로 해석한다. `button/icon/path`처럼 중첩 인스턴스를 지정할 수 있지만 각 segment는 해당 경계의 ID 규칙을 따른다. [S2]

공개 계약에서 `descendants[path]`에 `type`이 없으면 속성 patch이고, 있으면 그 descendant를 완전한 새 노드 트리로 교체한다. 번들 guide의 `Update(instanceId + "/childId", …)`와 `Replace(...)`가 이 차이를 설명한다. `enabled:false` override는 하위 노드를 삭제한 것처럼 숨기는 방법이다. [S1][S5]

loader의 `insertNodesIntoParents`는 원본을 찾고 `attachToPrototype`으로 instance 트리를 만든다. 생성 중 reference graph의 방문 집합을 관리하며 순환이면 오류를 낸다. 원본을 찾지 못하면 `broken_ref` 노드를 만들고 원래 참조 데이터를 보관한다. [S6]

일반 인스턴스 내부의 상속 자식에 임의 Insert/Move를 허용하지 않는 guard도 있다. 명시적인 subtree replacement나 children override 없이 구조를 바꾸면 원본과 순서 대응이 깨지기 때문이다. slot은 제한된 예외이며 [Component slots](component-slots.md)에서 구분한다.

## 저장 경로

`serializeNode`는 prototype이 있고 `resolveInstances` 요청이 없으면 `ref`를 저장한다. 원본의 확장 트리 전체를 매번 복제해 저장하는 방식이 아니다. `collectOverrides`는 다음을 수집한다. [S7]

- root에 덮어쓴 속성은 ref 객체 자체에 기록한다.
- descendant의 변경 필드는 `descendants[path]`에 기록한다.
- 독립 replacement descendant는 전체 노드를 직렬화한다.
- `childrenOverridden`인 노드는 실제 children 배열을 저장한다.
- `resolveVariables` 요청 여부에 따라 변수 참조 또는 resolved 값을 선택한다.

`serializeNode`는 원본과 instance의 트리 구조가 허용된 관계인지 검사한다. `resolveInstances:true`이면 일반 노드 형식으로 확장한다. clipboard의 remote payload는 이 확장 옵션을 사용하므로 원본을 가져오지 못해도 복제 내용을 제공할 수 있다. [S7][S8]

## 번들 문서와 코드의 불일치

`pen-dev/guide/components.md`는 파일 간 컴포넌트 참조를 할 수 없으며 복사해야 한다고 적는다. 그러나 같은 제공 버전의 public schema에는 `Document.imports`가 있고, UI는 `.lib.pen` import·누락 복구·제거를 제공한다. clipboard도 library를 import한 후 `alias:node` 참조로 연결하는 구현을 갖는다. [S1][S8][S9]

따라서 이 버전 전체를 “cross-file reference 미지원”이라고 결론 낼 수 없다. guide의 시점 차이 또는 agent API용 제한일 가능성은 있지만 원인은 미확인이다. 실제 GUI import와 agent 도구의 지원 범위는 별도 실행 검증이 필요하다. 자세한 흐름은 [UI libraries](ui-libraries.md)에 있다.

또한 guide의 “컴포넌트 ID는 직접 지정할 수 없다”는 문장과 public Entity의 ID 필드만으로 모든 API의 ID 허용 정책을 동일시할 수 없다. 내부 loader는 ID를 처리하지만 GUI 생성·agent 생성 계약이 완전히 같다는 보장은 없다.

## 미실행 검증

1. 원본의 색·문자·크기를 바꾸고 override가 있는/없는 두 인스턴스의 전파 차이를 확인한다.
2. 3단계 중첩 instance에 property patch, subtree replacement, enabled override를 각각 저장·재열기한다.
3. 원본 reusable 해제·원본 삭제·library 누락 후 연결과 fallback 데이터, undo 복원을 비교한다.
4. 원본과 descendant override를 두 사용자가 동시에 변경하고 수렴·오프라인 복구·사용자별 undo를 검증한다.

## WorkAnything에 대한 제안

재사용 원본, 인스턴스 주소, 속성 override, 구조 replacement를 공통 변경 계약에서 구분하는 점은 참고할 만하다. GUI·CLI·agent가 같은 target 경로와 precondition을 써야 한다. 이는 설계 제안이며 Pen 코드를 복사하거나 기능 채택을 확정한 것이 아니다.

원본 변경 전파가 같은 프로세스에서 작동하는 것과 여러 사용자가 같은 원본을 동시에 편집하는 것은 다른 검증이다. 실시간 수렴·권한 회수·서버 재시작 복구와 셀프호스팅 배포를 별도로 충족해야 한다.

## 근거 위치

- **[S1]** `node_modules/@ha/schema/src/generated-types-public.ts:211–229,372–386,405–437` — reusable, Ref, descendants, imports.
- **[S2]** `out/editor/assets/index.js` UTF-8 byte **1601700–1606100** 부근 — prototype attach/detach, propagation, reusable 정규화, path.
- **[S3]** 같은 파일 byte **3351862** 부근 — Create/Detach component/instance 명령.
- **[S4]** 같은 파일 byte **3743714** 부근 — `copyNode`, `createInstancesFromSubtree`.
- **[S5]** unpacked `out/skills/pen-dev/guide/components.md:3–34` — override와 API 사용 계약; 구현과 별도 수준.
- **[S6]** `out/editor/assets/index.js` byte **3735640–3738536** 부근 — insert, prototype 확장, 순환 검사, broken_ref.
- **[S7]** 같은 파일 byte **3733177**, **3744714–3749100** 부근 — `serializeNode`, `collectOverrides`.
- **[S8]** 같은 파일 byte **2759638–2761300** 부근 — clipboard serialize/remote import.
- **[S9]** 같은 파일 byte **6505572–6509411**, **3724784** 부근 — library GUI와 loader.
