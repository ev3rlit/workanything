# Variables — 타입·테마·의존성을 가진 디자인 값

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. 공개 형식과 variable manager, 값 해석·구독, import·삭제·직렬화 경로를 정적으로 조사했다. 변수 UI 조작이나 렌더 결과는 실행 검증하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

변수는 이름 문자열의 단순 치환이 아니다. 문서 소유권·타입·테마별 후보값·다른 변수 의존성·변경 listener를 갖는 메모리 객체 `OH`로 로드된다. 노드 속성은 이 객체를 참조하며, 렌더·layout 직전 `properties.resolved`가 실제 값을 해석한다. [S1][S2][S3]

| 저장 계약 | 메모리 구현 | 의미 |
| --- | --- | --- |
| `variables[name].type` | `OH.type` | boolean, color, number, string |
| 단일 `value` | `values: [{value}]` | 테마와 무관한 값 |
| `[{value, theme}, ...]` | value와 Theme Map 배열 | 테마 조합별 후보 |
| `$name` | `si/OH` 객체 참조 | 다른 변수 또는 속성 binding |
| `themes[axis]` | theme 정의와 `defaultTheme` Map | 축별 허용 값·기본값 |
| `Entity.theme` | effective/inherited theme | 하위 트리의 해석 문맥 |
| library 이름 | `documentId:name` | 다른 문서와 namespace 분리 |

스키마는 NumberOrVariable, ColorOrVariable, BooleanOrVariable, StringOrVariable을 구분한다. 색과 간격뿐 아니라 글꼴·font size·텍스트·enabled·opacity·shader uniform 등의 허용 속성에도 연결될 수 있다. 모든 임의 JSON 필드에서 `$`를 자동 평가하는 범용 수식 언어는 아니다. [S1]

## 로딩과 타입 해석

`Cme`는 저장 variables를 Map으로 읽고 이름별 lazy 생성·해석을 수행한다. `$`로 시작하면 참조를 찾으며, number literal 문자열은 `parseFloat`, boolean 문자열은 false 여부 등을 처리하는 변환이 있다. 이 구현의 완화된 입력 허용과 public schema의 엄격한 계약은 구분해야 한다. [S4]

생성 중 방문 집합 `d`로 현재 해석 중인 변수를 표시하고 다시 만나면 cycle callback으로 빠진다. `u`는 이미 처리된 이름을 추적한다. `OH.hasDependency`도 자기 자신과 의존 변수를 재귀 검사한다. 임의 순환식을 무한히 평가하는 계약으로 설계된 것은 아니다. [S2][S4]

`getVariable(name, expectedType)`는 존재하는 변수의 타입이 예상과 다르면 오류를 던진다. `OH.defaultValue`는 boolean false, number 0, color `#000000`, string 빈 문자열이다. 모든 잘못된 참조를 사용자에게 조용히 같은 방식으로 처리한다고 일반화하지 않았다. importer의 callback·기본값 선택을 따로 확인해야 한다. [S2]

## 테마 선택의 실제 규칙

```text
노드의 inherited theme + 자체 theme
  → effectiveTheme
  → OH.getValue(effectiveTheme)
  → values 배열 뒤에서 앞으로 순회
  → theme 조건이 없거나 모든 축이 맞는 첫 항목
  → 다른 variable이면 resolveValue를 재귀 호출
```

`getValue`는 후보 배열을 **뒤에서부터** 검사한다. 조건의 개수가 더 많은 항목을 자동 선택하는 specificity 정렬이 아니다. 현재 theme가 후보의 모든 `[axis,value]`를 만족하면 선택하고, 조건이 없는 후보도 즉시 선택할 수 있다. 배열 순서가 의미를 가진다. [S2]

`unsafeSetThemes`는 각 theme의 첫 번째 값을 defaultTheme로 만든다. 변경 뒤 각 document root에 default theme를 적용하고 listeners와 documentModified를 통지한다. 빈 값 목록의 축은 default map에서 빠진다. [S2]

노드의 effective theme가 바뀌면 자식 속성의 inheritedTheme를 갱신하는 코드가 있다. 따라서 component root나 frame의 theme override가 하위 token 해석 문맥에 영향을 줄 수 있다. component property override와는 별도 상속 경로다. [S5]

## 값 변경에서 layout·렌더까지

`OH.unsafeSetValues`는 이전 값 목록을 rollback에 저장한다. 기존 참조 변수의 dependentVariables에서 자신을 빼고 새 참조 변수에 등록한 뒤 자체 listener와 의존 변수 listener를 재귀 통지한다. 마지막으로 `scenegraph.documentModified()`를 호출한다. [S2]

노드 properties의 `updateVariableListeners`는 각 속성 안에서 사용하는 변수 집합을 계산한다. listener는 resolved cache를 지우고 `owner.onPropertyChanged(propertyName)`을 호출한다. `attachVariableListeners`/`detachVariableListeners`가 scenegraph 연결·해제를 관리한다. 렌더링 전체를 매번 문자열 탐색하는 구조가 아니라 사용 속성별 dependency와 cache가 있다. [S3]

그 후 일반 노드 변경 경로가 시각 cache·transform·layout을 무효화한다. gap이나 font size에 연결된 number 변수는 단순 paint 변경에 그치지 않고 노드 치수·배치를 바꿀 수 있다. 실제 repaint 범위와 대규모 fan-out 비용은 측정하지 않았다. [S3][S5]

undo block의 `setVariable`은 `unsafeSetValues`에 rollback을 전달한다. 연속 편집기 `bpn`은 같은 변수의 첫 변경만 snapshot하고 이후 값 변경을 합친 뒤 end 시 undo 가능한 block으로 commit한다. 입력 과정의 매 글자마다 독립 undo를 쌓지 않으려는 구조로 읽힌다. [S6]

## rename·삭제와 clipboard

`unsafeRenameVariable`은 같은 객체의 이름을 바꾸고 qualified-name Map의 key를 갱신한다. 노드가 메모리 객체를 참조하므로 이름 변경 때 모든 속성의 `$문자열`을 전부 다시 쓰는 방식과 다르다. 저장 시 현재 qualified name이 사용된다. [S2][S7]

`unsafeDeleteVariableInstance`는 해당 변수에 의존하는 다른 변수의 직접 참조를 **삭제 변수의 타입 기본값**으로 바꾼다. 노드 트리의 속성은 `resolveVariable`을 통해 해당 변수 참조를 풀고 rollback을 기록한다. 삭제 전 현재 theme에서 보이는 값이 모든 곳에 동일하게 고정된다고 단정하면 안 된다. 두 분기의 해석을 구별해야 한다. [S2]

clipboard는 선택 노드의 사용 변수뿐 아니라 변수의 의존성까지 재귀 수집하고, 값에서 사용하는 theme axis도 함께 담는다. 붙여넣기에서 이름·타입·값이 충돌하면 기존 변수로 매핑하거나 새 이름으로 import하는 경로가 있다. 시각 노드만 복사해서 token 연결을 잃지 않게 하려는 구현이다. [S8]

library 변수는 `sm(name, document)`의 qualified name으로 다룬다. 문서 직렬화 시에는 해당 document 소유 variable만 골라 저장하며, 자기 namespace는 `cf`로 줄인다. 원격 서버의 token registry가 필요하다는 증거는 아니다. [S2][S7]

## 직렬화와 리터럴 달러 문자

`Xn`은 variable 객체를 `$qualifiedName`으로 출력한다. 문자열 자체가 `$`로 시작하는 리터럴은 `Pin`으로 escape한다. `Nin`은 테마 없는 값 하나를 scalar로 줄이고, 여러 후보면 `{value,theme}` 배열을 저장한다. `CD`가 type과 value의 이름별 map을 만든다. [S7]

공개 계약은 `$name` binding과 문자열 literal을 같은 string type으로 운반한다. 따라서 CLI·agent가 JSON을 다룰 때 dollar prefix와 escape를 보존해야 한다. 문자열을 단순 템플릿 보간한 결과를 문서값으로 넣는 모델과 구분된다.

## 확인 범위와 미실행 검증

스키마에는 typed variable과 theme 조합이 있지만, 수학식·함수·단위 연산을 가진 일반 expression type은 없다. string 변수를 typography에 연결할 수 있다는 것과 text style 객체 전체가 하나의 composite token이라는 것은 다르다. composite type은 이 공개 목록에서 확인되지 않았다.

1. light/dark와 device 같은 두 축을 조합하고 후보 순서에 따른 값 선택을 확인한다.
2. 변수 alias chain·cycle·타입 불일치·삭제 후 default/frozen 결과와 undo를 비교한다.
3. 한글 text·font·gap·enabled에 binding한 문서를 저장·재열기한다.
4. 같은 이름의 library/local token을 복사·붙여넣고 매핑·새 이름·theme 충돌 UI를 확인한다.
5. 두 사용자의 rename·값 수정·삭제가 동시에 발생할 때 수렴과 사용자별 undo를 검증한다.

## WorkAnything에 대한 제안

타입·stable ID·문서 소유권과 표시 이름을 분리하고, theme 선택 순서를 공통 코어의 결정적인 규칙으로 정의할 수 있다. 데스크톱·CLI·agent 모두 같은 변환과 오류를 사용해야 한다. Pen의 name 기반 저장 형식을 그대로 채택한다는 뜻은 아니다.

실시간 협업에서는 rename과 binding 사이의 경합, token 삭제와 offline 편집의 충돌 정책이 필요하다. 셀프호스팅 서버의 권한·저장·백업·복구를 포함해 검증해야 하며 이 분석에서는 구현하지 않았다.

## 근거 위치

- **[S1]** `node_modules/@ha/schema/src/generated-types-public.ts:1–18,20–44,211–229,273–287,405–437` — typed binding과 theme·variable 저장 계약.
- **[S2]** `out/editor/assets/index.js` UTF-8 byte **1630550–1635374** 부근 — `si`, `OH`, `fnn`, resolve, dependency, rename/delete, `sm`.
- **[S3]** 같은 파일 byte **3774400–3775825** 부근 — properties resolved cache와 variable listeners.
- **[S4]** 같은 파일 byte **3766679** 부근 — `Cme` importer와 cycle detection.
- **[S5]** 같은 파일 byte **1602200**, **1607267–1609000** 부근 — effective theme 전파, scene attach, property invalidation.
- **[S6]** 같은 파일 byte **3719942–3721350** 부근 — update block 변수 API, `bpn` 연속 편집.
- **[S7]** 같은 파일 byte **2292869–2294581**, **3733177–3735100** 부근 — `Xn`, `Nin`, `CD`, serializeDocument.
- **[S8]** 같은 파일 byte **2758650–2764000** 부근 — `SVe`, clipboard variable/theme dependency·conflict 처리.
