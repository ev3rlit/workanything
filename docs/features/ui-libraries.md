# UI libraries — 파일을 넘나드는 컴포넌트·변수 참조

대상은 제공된 Pen.app **1.2.18**, 문서 스키마 **2.21**이다. 분석일은 2026-10-20이다. library UI, 데스크톱 파일 탐색, import loader, namespace, clipboard, 저장 경로를 정적으로 읽었다. library 다운로드나 앱 실행은 하지 않았다. [공통 분석 기준](README.md)을 따른다.

## 확인한 구현

UI library는 `.lib.pen` 확장자를 갖는 문서이며 재사용 component와 variable을 다른 `.pen`에서 import하는 경로가 있다. `Document.imports`의 짧은 alias와 상대 URI, 메모리의 imported document, `alias:nodeId` namespace가 서로 연결된다. “Share component sets across files”를 뒷받침하는 실제 코드다. [S1][S2]

다만 파일 간 재사용, 링크 공개, 사람 간 실시간 공동 편집은 별개 기능이다. 이 문서에서 확인한 것은 library 참조·가져오기·보존 경로이며, 동시 편집 서버나 self-host 배포의 존재를 입증하지 않는다.

| 구성 | 데이터·동작 |
| --- | --- |
| library 파일 | 일반 문서 구조 + `.lib.pen` 확장자 |
| 문서 import | `imports: { alias: relativeURI }` |
| component 참조 | library namespace가 붙은 `ref`·descendant 경로 |
| token 참조 | namespace가 붙은 variable·theme 이름 |
| local discovery | 현재 파일 디렉터리 아래 `.lib.pen` 탐색 |
| 제공 library | `pencil:<id>.lib.pen` URI를 선택하는 UI |
| 누락 상태 | broken document와 `broken_ref`, Locate UI |

## library 만들기와 찾기

데스크톱의 `turnIntoLibrary()`는 파일 문서만 허용하며 이미 `.lib.pen`이면 거부한다. 미저장 변경이 있으면 저장/취소 선택 결과에 따라 진행하고, 충돌하지 않는 `.lib.pen` 이름을 찾은 뒤 `fs.rename`으로 파일 이름을 바꾼다. 기존 문서를 닫고 새 URI를 다시 열도록 `load-file`을 발생시킨다. 별도 “컴포넌트 집합” 바이너리로 컴파일하는 경로는 아니다. [S3]

`findLibraries()`는 file URI가 아니면 빈 배열을 반환한다. 현재 `.pen`의 디렉터리에서 하위 트리를 순회해 `.lib.pen` 파일을 찾으며 `node_modules`, `.git`을 제외하고 visited 집합을 유지한다. `browseLibraries()`는 데스크톱 파일 대화상자에 Pencil Libraries 필터를 둔다. 이 탐색은 사용자 파일 시스템 범위이며, 조직별 원격 library registry로 해석할 수 없다. [S3]

렌더러 `Qjn`은 Imported Libraries, Your Libraries, Libraries by Pencil.dev를 나눠 보여준다. 제공 library 선택은 `pencil:<id>.lib.pen` URI로 같은 load 경로를 호출한다. 이번 조사에서는 그 URI의 전체 원격 공급 정책과 캐시·라이선스를 확인하지 않았다. 제공 목록이 있다는 사실만으로 외부 서비스 없이 재배포 가능하다고 판단할 수 없다. [S4]

## import에서 참조 확장까지

```text
Qjn 선택 / clipboard import 동의
  → beginUpdate
  → fileManager.loadFile(block, URI, optionalAlias)
  → resourceLoader.readFile → TextDecoder → loadContent
  → imported document 생성 + ID/variable/theme/slot namespace 적용
  → insertNodesIntoParents → prototype 참조 연결
  → commitBlock(undo:true)
```

`loadFile`은 동일 URI의 중복 등록과 이미 사용 중인 document ID를 거부한다. URI를 읽어 `loadContent`에 넘기며 실패하면 broken imported document를 등록한다. 단순히 실패한 import 항목을 파일에서 지워버리는 방식은 아니다. 이후 matching alias를 가진 `broken_ref`를 찾아 다시 `replaceNode`로 복구하려는 코드도 있다. [S2]

root document의 `loadContent`는 `imports` URI를 현재 문서 URI 기준으로 해석해 먼저 읽는다. 반면 `.lib.pen` 문서에서 중첩 imports를 읽는 경로는 건너뛴다. library가 다른 library를 재귀 import하는 기능까지 지원한다고 일반화하지 않는다. [S5]

imported document를 읽을 때는 `sm(id, document)`으로 노드 ID를 namespace에 넣는다. `ref`의 각 경로 segment와 `descendants` key, frame의 slot 추천 ID에도 같은 변환을 한다. variable과 theme도 document에 속하므로 같은 짧은 이름의 token이 다른 library에 있어도 qualified name으로 구분한다. [S5][S6]

## 복사·붙여넣기의 두 갈래

clipboard payload `CVe`는 로컬 path 목록과 원본 URI를 담을 수 있고, remote payload에는 `serializeNode(..., {resolveInstances:true})`로 확장한 노드와 사용 variable·theme를 담는다. 원본을 재사용할 기회와 원본이 없을 때의 독립 복제 내용을 함께 제공하는 구조다. [S7]

`san`은 같은 편집기에서 온 payload면 localData를 사용한다. 다른 sourceURI가 있고 이미 해당 문서가 로드돼 있으면 그 document를 사용한다. 로드되지 않은 `.lib.pen`이면 import 확인을 거쳐 `loadFile`하고 path를 `documentId:path`로 만든다. 이를 통해 원본 component와 연결된 instance를 붙일 수 있다. [S7]

확인 UI `Jjn`은 library import 시 instance 연결을 보존한다고 설명하며, 거절하면 “paste verbatim copies”를 선택하게 한다. 이 둘은 시각적으로 같아 보여도 후속 원본 변경 전파 관계가 다르다. 문서 간 단순 copy를 전부 library linking이라고 부르면 안 된다. [S4]

변수 충돌은 clipboard의 `MapToExisting`와 `ImportAsNew`, type/value 비교·이름 재할당 경로로 처리한다. library 연결을 하지 않는 fallback 복제에서도 참조하는 변수와 theme의 누락을 줄이려는 구현이다. 구체적인 token 처리는 [Variables](variables.md)를 함께 본다.

## 누락·제거·이동과 저장

누락된 항목은 UI의 broken 상태로 표시되고 Locate 대화상자로 다른 `.lib.pen`을 고른다. 복구 과정은 기존 imported document를 제거한 뒤 **같은 document ID**로 새 URI를 load한다. alias를 유지해 기존 참조 주소를 살리려는 구조로 읽힌다. 실제 ID 불일치 library를 지정했을 때의 복구 성공은 미검증이다. [S4]

`removeImport`는 valid library root의 노드를 지우고, 해당 document의 variables와 themes를 제거한 다음 document manager에서 library를 제거한다. UI도 component·variable을 사용할 수 없게 된다고 경고한다. 이를 모든 instance가 안전하게 독립 복제로 전환된다는 계약으로 해석하지 않았다. [S2][S4]

`serializeDocument`는 기본 문서에만 imported documents의 alias와 URI를 `imports`로 출력한다. URI에는 `F5(..., baseURI)` 상대화가 적용된다. library 자신의 component와 variable은 해당 document 소유 데이터만 직렬화한다. [S8]

Save As의 dependency move 계획은 사용 중인 library를 새 위치로 직렬화하고 결과의 `libraries`에 넣는다. host `save-document-as.js`는 이 library 파일을 `writeFile(..., {flag:"wx"})`로 생성한다. `draftSnapshot`도 zip 내부 libraries 경로와 별도 콘텐츠 map을 만든다. 단일 root JSON 저장만으로 의존 파일이 모두 해결되는 구조가 아니다. [S8][S9]

## 문서 충돌과 미확인 사항

번들 `guide/components.md:15`는 파일 간 참조가 불가능하다고 적는다. 실제 schema·UI·loader·clipboard 경로는 import를 지원한다. 이 버전의 guide 설명을 앱 전체의 제한으로 적용할 수 없다. agent API만의 제한인지 오래된 문서인지 원인은 확인하지 않았다. [S1][S4][S7][S10]

library 파일 UI에는 변경이 사용하는 모든 곳에 반영된다는 문구가 있다. 이번 추적에서는 import 시 파일 읽기와 같은 scenegraph 안의 prototype 전파를 확인했다. 별도 창/프로세스에서 library를 수정했을 때 열린 consumer가 언제 재로딩되는지까지 연결한 증거는 없다. 일반 `watchFile` 구현은 확인했지만 shader·script·image의 구독을 library 실시간 갱신으로 대체 인용하지 않았다.

아직 실행하지 않은 검증은 다음과 같다.

1. 두 consumer 파일에서 같은 library component와 token을 사용하고 별도 창에서 수정·저장 후 반영 시점을 본다.
2. library rename·이동·삭제 후 broken 표시, Locate, undo와 저장·재열기를 확인한다.
3. import 동의/거절한 clipboard 결과가 참조와 독립 복제로 각각 남는지 파일을 비교한다.
4. 외부 네트워크를 차단한 환경에서 local library 및 snapshot의 의존 자산을 복원한다.

## WorkAnything에 대한 제안

공유 component의 문서 ID와 자산 revision을 장치별 파일 경로에서 분리하는 편이 필요하다. 서버가 관리하는 안정된 library 참조와 로컬 checkout 매핑을 구별하고, CLI·agent도 같은 import·권한 계약을 쓰도록 설계할 수 있다. 이는 제안이다.

실시간 편집 중 library 원본과 여러 consumer의 변경을 어떻게 수렴시킬지, 권한을 회수한 뒤 캐시를 어떻게 처리할지는 별도 계약이 필요하다. 셀프호스팅에서는 원본·첨부·백업·복구까지 외부 유료 vendor 없이 검증해야 한다.

## 근거 위치

- **[S1]** `node_modules/@ha/schema/src/generated-types-public.ts:405–437` — imports, themes, variables.
- **[S2]** `out/editor/assets/index.js` UTF-8 byte **3724784–3726250** 부근 — `loadFile`, broken ref 복구, `removeImport`.
- **[S3]** `out/desktop-resource-device.js:1078–1184` — `turnIntoLibrary`, `findLibraries`, `browseLibraries`.
- **[S4]** `out/editor/assets/index.js` byte **6505572–6511900** 부근 — `Jjn`, `Qjn`, import/repair/remove UI.
- **[S5]** 같은 파일 byte **3726250–3728911** 부근 — imports URI 로딩, library namespace 적용.
- **[S6]** 같은 파일 byte **1622500–1623550**, **1633572–1635374** 부근 — document lookup, `sm`, qualified variables.
- **[S7]** 같은 파일 byte **2759638–2761300** 부근 — `CVe`, `san`, linked/fallback paste.
- **[S8]** 같은 파일 byte **3729293–3732000**, **3733177–3735100** 부근 — export, dependency move, draft snapshot, serializeDocument.
- **[S9]** `out/save-document-as.js:137–138` — library 파일 생성, exclusive write.
- **[S10]** unpacked `out/skills/pen-dev/guide/components.md:15` — cross-file 미지원 문구와 실제 코드의 불일치.
