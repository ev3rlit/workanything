# 프레임과 문서 모델

상태: 구현 중. 종전 모델 제안과 아래의 현재 구현·실행 검증 기록을 구분한다. 제안으로 남긴 타입·필드·JSON은 Pen의 스키마나 현재 API를 뜻하지 않으며, 실제 계약은 연결된 제품 소스와 검증 기록을 따른다.

## 프로젝트·다중 캔버스 탐색의 현재 구현

프로젝트가 멤버십의 권한 단위이며 하위 캔버스는 같은 ACL을 검사한다. 프로젝트 생성은 생성자의 admin 멤버십과 함께 원자 저장한다. 캔버스 생성·이름 변경은 editor 이상, 프로젝트 이름 변경·삭제와 캔버스 삭제·멤버 변경은 admin만 수행한다. 삭제는 확인을 받으며 문서 undo와 구분한다.

`#canvas` 링크는 프로젝트·캔버스를 다시 조회한다. 새로 공유받은 프로젝트가 기기의 이전 목록에 없어도 연다. 다른 프로젝트 선택이나 새 프로젝트 생성은 이전 캔버스 hash와 오래된 목록을 정리한다. 진행 중인 이전 조회는 generation으로 무효화하며 선택 문서는 별도 DocumentSession을 사용한다. 같은 ID가 있는 다른 캔버스의 객체를 바꾸지 않는다.

실시간 역할 변경은 문서 도구와 프로젝트 탐색에 함께 반영한다. 서버 ACL이 최종 권한이며 장치 cache는 이를 우회하지 않는다. 삭제된 링크는 오류를 표시하고 다른 문서를 선택하면 그 링크의 배경 오류만 정리한다. 명시적 쓰기 실패를 성공으로 바꾸거나 자동 재시도하지 않는다. [실제 두 계정·GUI/CLI CRUD와 문서 격리](evidence/2026-10-21-project-canvases.json)는 마지막 전체 경로5.1초와 권한 버튼의 RED/GREEN을 포함한다. 아래 종전 모델 제안과 실제 통과 범위를 구분한다.

캔버스에 놓을 구체적인 콘텐츠는 [노드·창 후보 목록](canvas-node-catalog.md)에 정리한다. 후보마다 새로운 `kind`가 필요한 것은 아니며, 아래 7개 종류를 재사용하는 보기·템플릿과 새 렌더러를 구분한다.

이 7종은 초기 내장 타입 예시다. 제품은 FigJam에 가까운 다양한 오브젝트의 협업 캔버스이며, [README의 필수 지원 목록](../../README.md)에 따라 플러그인/확장으로 커스텀 오브젝트를 추가할 수 있어야 한다. 아래 초안이 지원 종류를 고정한 최종 계약은 아니다.

## 세 종류의 상태

| 범위 | 저장할 내용 | 수명과 공유 |
| --- | --- | --- |
| 문서 | 프레임, 본문, 연결, 결정, 자산 참조 | 영속 저장·협업 동기화 |
| Presence | 커서, 선택, 드래그 중 위치, 발표자 카메라 | 만료되는 세션 데이터 |
| Local binding | 작업 경로, PID, 포트, 인증, 브라우저 세션 | 장치별 저장 |

문서에는 공유할 수 있는 소스 식별자를 두고 실제 경로는 local binding으로 해석한다. 예를 들어 `workspace_main`은 다른 장치에서 다른 checkout 경로를 가리킬 수 있다. source reference와 runtime binding을 같은 필드로 표현하지 않는다.

## 문서의 논리 구조

```text
Document
  schemaVersion, documentId, title, goal
  frames: FrameId → Frame
  relations: RelationId → Relation
  sources: SourceId → SourceReference
  decisions: DecisionId → Decision
  annotations: AnnotationId → Annotation
  assets: AssetId → AssetReference
```

내부 협업 형식과 외부 JSON 교환 형식은 구분한다. CRDT의 actor/operation 이력을 일반 JSON으로 저장했다가 다시 읽는 것으로 오프라인 병합을 보장할 수 없다. 협업 이력은 선택한 CRDT의 원래 형식으로 보존하고 JSON은 검증 가능한 조회·내보내기 경계로 사용한다.

`revision`은 문서를 읽은 시점을 식별하는 불투명 토큰이다. CRDT의 여러 head를 담거나 그 상태를 지칭할 수 있으며, 전역 단조 증가 정수라고 가정하지 않는다.

## 프레임 공통 계약

```text
Frame
  id, kind, contentVersion
  title
  transform: x, y, width, height
  orderKey
  parentId?
  content: kind별 typed payload
  sourceRef?
```

초기 구현은 회전 없는 직사각형 프레임부터 시작한다. `parentId`에는 순환 금지, 삭제 후 고아 처리 규칙이 필요하다. `width`·`height`는 유한한 양수이고 좌표는 유한한 값이어야 한다. 문자열 길이·첨부 크기·프레임 수 제한은 측정 후 설정한다.

Rust 내부 모델은 `FrameContent`의 enum variant처럼 타입별로 구분한다. 모든 것을 자유 형식 문자열 map으로 두지 않는다. 알 수 없는 미래 `kind`는 원문 payload를 보존하고 읽기 전용 placeholder로 표시한다.

확장 오브젝트에는 확장 식별자·버전·콘텐츠 스키마와 migration을 연결하고, 등록된 명령을 공통 변경·권한·동기화·사용자별 undo 계약으로 처리해야 한다. 내장 타입과 확장 payload를 표현할 구체적인 Rust 타입·SDK는 아직 미정이다. 확장을 설치하지 않은 참여자나 headless client도 데이터와 참조를 유실하지 않아야 하며, 터미널 프로세스·DB 인증 등 실행 연결은 local binding 또는 명시적 실행 호스트에서 관리한다.

실제 레퍼런스의 widget·panel·닫힌 enum과 등록형 모델 선택지는 [오브젝트·확장 구조 조사](../research/object-model-and-extensions.md)에 비교했다. 이 자료의 envelope·view·runtime 구분은 검토안이며 위 타입 초안의 구현 확정을 뜻하지 않는다.

| 종류 | payload 핵심 | 협업 대상 |
| --- | --- | --- |
| image | assetId, alt, crop | 자산 참조와 crop |
| markdown | 협업 가능한 text | 텍스트 편집 |
| code | language, text, sourceRange? | 텍스트와 소스 참조 |
| diagram | engine, text | 다이어그램 원문 |
| openapi | specAssetId 또는 sourceRef | 명세 버전·참조 |
| preview | sourceRef, endpointRef, viewPolicy | 실행물의 공유 식별 정보 |
| workspace | repositoryRef, branch?, worktreeRef? | 저장소·작업 참조 |

텍스트 전체를 매번 덮어쓰는 update와 CRDT 텍스트 편집은 다른 명령이다. UI 편집은 insert/delete 기반 변경을 사용하고, 에이전트의 전체 교체는 읽은 revision과 충돌 정책을 요구한다.

## 예시: 공유 프리뷰와 로컬 연결

문서에 들어가는 공유 상태:

```json
{
  "id": "frame_membership_preview",
  "kind": "preview",
  "contentVersion": 1,
  "title": "멤버십 화면",
  "transform": {"x": 720, "y": 80, "width": 960, "height": 640},
  "orderKey": "a1",
  "sourceRef": "source_membership",
  "content": {
    "endpointRef": "preview_membership",
    "viewPolicy": "independent"
  }
}
```

장치별 binding의 개념 예시:

```json
{
  "workspaceRef": "workspace_main",
  "localPath": "/local/path/to/checkout",
  "previewRef": "preview_membership",
  "localUrl": "http://127.0.0.1:3000",
  "visibility": "local"
}
```

두 번째 객체는 문서 동기화 대상이 아니다. 원격 참여자에게는 접근 가능한 endpoint가 별도로 연결되거나, 해당 호스트에서 캡처한 스냅샷만 표시된다. 쿠키·Authorization header·환경변수는 자산이나 문서에 넣지 않는다.

## 소스, 실행, 신선도

`SourceReference`는 repository 식별자, 선택적 branch/ref, 커밋 ID, 상대 파일 경로와 선택적 범위를 가진다. 미커밋 변경은 커밋 ID만으로 식별되지 않으므로 별도의 작업 상태 digest 또는 실행 snapshot ID를 사용한다.

`PreviewStatus`는 로컬/공유 실행 서비스가 제공하는 파생 상태다. `sourceRevision`, `builtAt`, `observedAt`, `status`, `accessibility`를 포함한다. 문서에 영구 기록할 필요가 있는 검토 결과만 snapshot reference로 남긴다.

| 상태 | 의미 |
| --- | --- |
| starting | 실행·빌드 중 |
| ready | 표시된 소스 상태의 결과를 볼 수 있음 |
| stale | 소스가 바뀌어 현재 프리뷰가 이전 결과임 |
| offline | 실행 호스트 또는 endpoint에 접근할 수 없음 |
| failed | 빌드·실행 실패, 마지막 정상 화면과 구분 |
| unknown | 화면은 열리지만 어떤 소스 상태가 반영됐는지 확인되지 않음 |

사용자가 보는 프리뷰의 소스 상태와 주석이 참조한 소스 상태가 다르면 “검토 이후 변경됨”을 표시한다.

## 연결과 결정

`Relation`은 `fromFrame`, `toFrame`, `kind`를 가진다. 초기 관계 후보는 `implements`, `explains`, `calls`, `previews`, `validates`다. 캔버스상의 연결선은 이 관계의 표시 방법이다.

`Annotation`은 frame ID, 선택적인 요소 anchor·상대 좌표, 본문, 작성자, 대상 소스 상태를 가진다. DOM selector는 페이지 변경 후 깨질 수 있으므로 quote/label/bounds 같은 보조 anchor와 `unresolved` 상태를 둔다.

`Decision`은 결정 내용, 이유, 담당자, 관련 프레임, 검토한 revision, 상태를 가진다. 상태 후보는 `proposed`, `accepted`, `superseded`다. 시각적인 연결만으로 코드가 자동 수정되었다고 취급하지 않는다.

## 동시 변경과 실패 정책

- 서로 다른 프레임 변경은 병합한다. 같은 프레임의 같은 속성 충돌은 결정 규칙을 정하고 UI에서 확인 가능하게 한다.
- 프레임 이동·크기 변경은 사용자의 조작 단위로 묶는다. 드래그 중간점은 presence, 확정값은 문서 변경으로 처리한다.
- 삭제된 프레임에 도착한 수정은 조용히 새 프레임을 만들지 않는다. 삭제 우선 정책 또는 충돌 결과를 명시한다.
- undo는 전체 문서를 과거 snapshot으로 되돌리는 방식이 아니라 해당 사용자의 변경 범위에 적용한다.
- 배치 문서 명령은 전체 검증 후 적용한다. 파일 실행·프리뷰 시작은 문서 transaction 밖의 별도 작업이다.
- 문서 형식 migration과 CRDT 저장 형식 migration은 각각 버전을 관리하며 원본 복구 경로를 남긴다.

수렴 여부, 동시 삭제·수정, undo, crash recovery는 구현 후 검증해야 한다. 현재 문서는 그 동작을 보장하는 구현이 아니다.

## 2026-10-21 구현: 문서 입출력

[공통 코어](../../crates/wa-core/src/lib.rs)의 실제 오브젝트는 `id/kind/title/x/y/width/height/z/color/parentId/text/data/contentVersion`을 사용한다. 위의 `transform/content` 구조는 종전 초안이다. 본문은 Y.Text, 오브젝트 필드는 Y.Map이며 일반 JSON은 조회·교환 경계다. 디자인의 원본·인스턴스·변수와 런타임 참조는 오브젝트의 버전 있는 `data`에 두고 로컬 실행 상태는 서버 runtime과 분리한다.

[입출력 구현](../../apps/web/src/importExport.ts)과 [실제 브라우저 테스트](../../apps/web/tests/transfer.e2e.ts)는 다음을 제공한다. 이 절은 TODO 전체 완료 선언이 아니다.

- Bundle ZIP은 문서 JSON, 원본 CRDT 또는 선택 범위만의 CRDT, 자체 서버 첨부, SHA-256 manifest를 담는다. 선택 내보내기에는 선택하지 않은 오브젝트를 binary에도 포함하지 않는 회귀 검사가 있다. 가져오기는 새 ID의 독립 사본이며 원본 이력을 현재 캔버스에 무단 합치지 않는다. 미설치 확장 payload는 그대로 보존한다. 압축 해제 크기·경로·해시·스키마를 검사하고 누락된 자산은 오류로 알린다.
- HTML 파일·직접 입력·운영자 활성 실행 host의 URL/localhost 입력을 스크립트 없는 iframe에서 측정하고 편집 가능한 레이어로 변환한다. CSS 선택자, 기본 레이아웃·텍스트·색·이미지·폰트 이름을 보존한다. 이벤트·로그인 세션·JavaScript 동작은 실행하거나 가져오지 않는다. CSS transform, 누락 자산, SVG paint 참조 등의 변환 한계를 결과에 표시한다. URL 가져오기는 관리자만 요청하며 앱 인증정보를 원본 서버로 전송하지 않고 URL query를 문서 출처에서 제거한다.
- PNG·JPEG 이미지와 SVG의 기본 도형·베지어 경로를 가져온다. SVG transform은 [svgpath](https://github.com/fontello/svgpath)로 정규화한다. 복잡한 SVG filter·paint 서버·마스크의 완전한 변환은 아직 검증하지 않았다.
- Figma REST 파일·선택 레이어 JSON의 프레임·텍스트·기본 도형을 변환하고 원본 node ID와 누락·대체 사항을 보고한다. `.fig` 바이너리와 실제 Figma 계정 API 연결은 지원 완료로 취급하지 않는다.
- HTML+CSS와 Tailwind arbitrary utility class 및 대응하는 독립 CSS를 출력한다. 사용자의 자체 서버 첨부는 내장 data URI로 포함한다. 원본 애플리케이션 JavaScript나 터미널·DB 실행 세션은 내보내지 않고 명시적으로 공유한 snapshot만 사용한다.
- 고정 공유 viewer도 같은 `HtmlSource` renderer를 사용한다. 표·보드·의사결정과 의견·저장한 HTTP 응답을 정적으로 표시하고 첨부 오디오·영상은 내장 원본으로 재생한다. PDF는 최대 8파일의 첫 페이지를 5초·1024px 제한 안에서 PNG로 만들고 미리보기 페이지를 명시한다. 모든 페이지·주석 원문은 다운로드에 보존한다. 외부 자원은 자동 요청하지 않으며 출력 CSP와 script 허용 없는 iframe이 JavaScript·네트워크 실행을 차단한다. 세부 권한·고정 generation 계약은 [CLI·공동 검토·고정 공유](cli-and-agent.md#공동-검토버전-복원고정-공유)를 따른다.
- PNG·JPEG·WebP는 브라우저 Canvas와 html-to-image로 생성하고, PDF는 [pdf-lib](https://pdf-lib.js.org/)로 렌더링 이미지를 페이지에 배치한다. 선택 영역·0.25~4배·개별 최상위 프레임 출력과 ZIP 묶음을 지원한다. PDF는 래스터 페이지이며 검색 가능한 텍스트·벡터 PDF라고 표시하지 않는다. 외부 미디어 CORS·누락 첨부·출력 픽셀 제한은 오류·결과로 보고한다.

ZIP은 MIT [fflate](https://github.com/101arrowz/fflate) 0.8.3, PDF는 MIT pdf-lib 1.17.1, SVG path는 MIT svgpath 2.6.0을 선택했다. 자체 압축·PDF·SVG path parser를 만들지 않으며 버전은 npm lock에 고정한다. 각 라이브러리는 해당 패널을 사용하는 웹 경로에서 로드한다. HTML 입력의 실행 차단, SVG 경로 저장, Bundle 왕복, 실제 다운로드 형식과 PDF 페이지 수는 Chromium 테스트로 확인했고 사용자 폰트·고급 효과의 모든 renderer 간 표현 일치와 별도 OS 검증은 남아 있다.

## 2026-10-21 구현: 디자인 오브젝트와 파생 렌더

[디자인 모델과 명령](../../apps/web/src/design.ts), [실제 편집 패널](../../apps/web/src/DesignPanel.tsx), [DOM·SVG 렌더러](../../apps/web/src/DesignContent.tsx)를 공통 문서에 연결했다. 제품의 중심은 여러 종류의 오브젝트를 함께 편집하는 협업 캔버스이며, 아래 디자인 기능은 그중 일부다. 이 절은 TODO 전체의 완료 선언이 아니다.

### 저장과 변경 경계

- `component`는 실제 하위 오브젝트와 `data.component`를 가진 원본이다. `instance`는 `data.instance.sourceId`로 원본을 참조한다. 렌더 때 원본 트리를 해석하며 원본 변경마다 인스턴스를 복제·교체하지 않는다. 중첩 원본 참조의 순환·누락은 오류 표시와 원래 참조 보존으로 처리한다.
- 인스턴스 override는 stable source 경로와 속성 경로를 조합한 `data.instance.overrideFields`의 shared map에 저장한다. `sourcePath|fieldPath`의 각 부분을 URL encoding하며 점은 `%2E`로 보존한다. 같은 인스턴스의 서로 다른 첫 override가 새 중간 map 생성 경쟁으로 사라지지 않게 각 필드를 독립 key로 둔다. 종전 `overrides[path][field]` 입력도 읽는다. 원본의 binding을 literal override하면 해당 인스턴스에서만 그 binding을 해제한다.
- `data.design`의 채우기·stop·점·효과 등은 stable ID를 가진 map이다. 신규 디자인 오브젝트는 처음부터 nested Y.Map으로 만든다. 기존 plain JSON은 최초 디자인 변경 transaction에서 shared map으로 옮긴다. 영속 변경은 `LOCAL_ORIGIN`과 사용자별 UndoManager를 거친다. 파생 위치·해석된 변수값·인스턴스 확장 트리를 문서에 다시 쓰지 않는다.
- 같은 사용자의 CLI·확장 migration 명령은 서버가 `command:true`와 작성자 ID를 붙인 경우 별도 tracked origin으로 적용한다. 원격 적용 자체를 서버로 재전송하지 않으며, 그 변경의 GUI undo가 새로운 변경으로 전송된다. 같은 계정으로 연 여러 GUI는 각자 자신의 undo stack에 그 명령을 포함한다. 다른 사용자의 명령은 내 undo에 포함하지 않는다.
- `detach`는 사용자가 명시적으로 요청할 때 현재 파생 트리를 새 독립 자식 ID로 확정한다. 원본 연결·override metadata를 제거하고 슬롯의 실제 콘텐츠도 유지한다. 이 명령을 일반 원본 전파의 구현으로 사용하지 않는다.

### 제공한 편집 기능

| 기능 | 현재 구현 |
| --- | --- |
| 컴포넌트 | 선택 묶음에서 원본 만들기, 연결된 인스턴스 생성, 다른 원본의 중첩, 하위 target별 문구·디자인 override, 원본 선택, override 해제, detach |
| 슬롯 | 원본에 이름 있는 slot 추가, 인스턴스별 실제 텍스트 오브젝트 삽입, 공유 본문 편집, detach 뒤 콘텐츠 유지. slot ID와 실제 콘텐츠는 구분한다. |
| 변수 | color·number·string·boolean, stable ID를 유지하는 이름 수정·삭제, 같은 타입 alias, 순환·누락·타입 불일치 오류와 타입 기본값, 속성 binding |
| 테마 | 문서 light/dark, 추가 axis와 조합 조건값, 부모에서 상속, 오브젝트별 axis override. 후보는 order 순서로 검사해 뒤의 일치 값이 우선한다. |
| 레이아웃 | 가로·세로 Flex, gap, 4방향 padding, start/center/end/space-between/space-around, 교차 정렬·stretch, Fixed·Hug·Fill, absolute 제외, clip. 형제 z 순서를 배치 순서로 사용한다. |
| 채우기와 효과 | stable ID의 여러 fill, 선형·방사형 gradient와 stop 편집, fill·오브젝트 opacity/blend, 모서리 반경, inside/center/outside stroke, 여러 shadow·inset·blur |
| 벡터 | 다각형 생성, 열린·닫힌 경로, stable anchor ID, 좌표·Bezier in/out 제어값 편집, 캔버스 anchor 드래그. 가져온 `pathD`는 점 편집을 시작하기 전까지 보존한다. |
| 폰트와 아이콘 | 시스템·첨부 폰트 이름 검색과 적용, 자체 서버 폰트 파일 첨부와 FontFace 검증·로드, 12개 Lucide 아이콘의 한국어·영문 검색과 오브젝트 생성 |

`resolveDesignTree`, `resolveCanvasObjects`, `designCss`, `pathSvgMarkup`은 순수 파생 경로다. DOM 배치와 HTML 출력이 같은 world 좌표·CSS를 사용하고, 베지어의 gradient·stroke·SVG shadow/filter는 같은 SVG markup 생성 함수를 사용한다. SVG markup의 속성은 escape하며 외부 스크립트를 생성하지 않는다. 실제 텍스트 입력·한글 IME·본문 CRDT 바인딩은 기존 CodeMirror를 재사용한다.

### 실행한 검증과 근거

- [디자인 단위 테스트](../../apps/web/tests/design.test.ts) 6개는 원본과 override의 동시 병합·개인 undo, 같은 인스턴스의 서로 다른 첫 override 보존, 중첩과 슬롯·detach, 다축 테마·alias·타입 오류, Fixed/Hug/Fill·absolute 계산과 원본 불변성, 다중 fill·Bezier·SVG export markup을 확인한다.
- [두 사용자 브라우저 테스트](../../apps/web/tests/design.e2e.ts)는 실제 자체 서버에 서로 다른 계정을 연결한다. 원본 본문 수정과 개별 문구 override, 동시에 다른 스타일 변경, 개인 undo가 상대 변경을 보존하는지, 슬롯 삽입, dark alias·부모 light override, anchor 드래그, 효과 변경, detach 뒤 다른 참여자의 렌더·서버 저장을 확인했다. 통과 근거는 `.analysis/product-tests/runs/2026-10-21T00-45-17-928Z-90128-f2798950/results.json`과 `design-owner.png`, `design-member.png`다. 두 캡처를 직접 열어 패널·선택·실제 콘텐츠를 확인했다. 중첩 원본을 GUI에서 추가하는 후속 시나리오는 별도 최신 실행 결과로 구분한다.
- [자산·타입 브라우저 테스트](../../apps/web/tests/design-assets.e2e.ts)는 실제 Inter TTF 업로드·FontFace 로드·`document.fonts.check`, number·string·boolean 생성과 실제 속성 binding, 아이콘 검색, 다중 linear/radial fill, stroke·shadow를 확인했다. `.analysis/product-tests/runs/2026-10-21T00-48-17-614Z-92955-a3e5d05c/results.json`과 `design-fonts-icons-paints.png`가 통과 근거이며 캡처도 직접 확인했다.
- 폰트 테스트는 Desigma 고정 checkout `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-fonts/assets/inter/Inter[opsz,wght].ttf`를 수정하지 않고 격리된 테스트 프로젝트 첨부로 사용했다. 해당 파일의 SIL OFL 1.1을 먼저 읽었고 저작권·라이선스 원문을 같은 run의 `inter-font-OFL.txt`에 보존했다. 제품 폰트로 복사·일괄 번들링하지 않았다.
- Playwright의 artifact root는 실행마다 새 UTC timestamp·PID·UUID 디렉터리다. 명시적인 `WA_TEST_RUN_DIR`이 이미 있으면 거부하며, snapshot·trace·JSON을 이전 실행 위에 쓰지 않는다.
- 초기 디자인·자산 검증은 [공개 원시 결과](evidence/2026-10-21-design-assets.json)에 두 테스트 통과로 보존했다(13.5초, 원본 `.analysis/product-tests/runs/2026-10-21T00-57-38-481Z-664-209cfc97/results.json`과 동일 bytes). 기존 원본 안에 GUI에서 다른 원본의 nested instance를 추가하고 두 번째 참여자에게 실제 배지 본문이 전파되는 단계까지 포함했다. 같은 run의 `design-owner.png`, `design-member.png`, `design-fonts-icons-paints.png`와 OFL 고지를 직접 확인했으며 이전 run은 보존했다. 이는 Vite 개발 앱·당시 서버의 실행 결과이며 후속 고정 생산 빌드의 컴포넌트·슬롯·변수 검증은 [별도 결과](evidence/2026-10-21-design-followup.json)다.

### 참고한 소스와 남은 제한

Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 [components.rs](../../reference/desigma/crates/desigma-engine/src/components.rs)는 원본·override 분리와 원본 전파 경계를 참고했다. FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 [node.rs](../../reference/figcraft/crates/doc/src/node.rs)는 paint·stroke·effect·layout·bound variable·mode의 구분을 참고했다. 기존 [컴포넌트](../features/components.md), [슬롯](../features/component-slots.md), [변수](../features/variables.md), [Flex](../features/flex-layout.md), [화면 04](../screenshots/04-shadcn-library-inspector.png)의 관찰을 재사용했다. 참고 프로젝트의 실행 검증이나 소스 복사로 취급하지 않으며 WorkAnything은 파생 DOM/SVG와 자체 Yjs/Yrs 경로로 구현했다.

이번 결과는 Figma/Pen 전체 호환이나 TODO 전체 완료를 뜻하지 않는다. 서로 다른 브라우저·OS의 렌더 일치, 실제 한글 IME 조합, glyph 측정에 기반한 텍스트 자체 Hug, Flex의 wrap·baseline·임의 grow 가중치, angular/mesh gradient·shader·boolean path 연산·원본 SVG filter의 완전한 왕복은 확인하지 않았다. 기존 plain JSON의 최초 shared-map 전환을 두 사용자가 동시에 시작하는 경우와 같은 인스턴스 문구 override의 동시 문자 단위 편집도 별도 검증이 남는다. 슬롯의 실제 텍스트 오브젝트는 Y.Text이며 인스턴스 문구 override는 속성값이다. 디자인 특화 스키마의 서버 전체 검증, 외부 라이브러리 버전 pin·참조 remap·선택 export dependency closure는 공통 envelope 검증·동일 문서의 원본 연결 검증과 구분한다.

## 이미지 보기·원본 좌표와 코드 참조 — 2026-10-21

[보기 계약](../../apps/web/src/objectViews.ts)은 이미지의 `data.imageView.namespace:"workanything.image-view.v1"`에 원본 URL·치수와0–1 범위 crop을 둔다. 원본 파일을 재인코딩하지 않고 native SVG viewBox·contain으로 보이는 범위를 정하며 여백을 좌표 선택에서 제외한다. 원본 URL이 달라졌으면 과거 crop을 새 이미지에 적용하지 않는다. [이미지 UI](../../apps/web/src/ImageReviewPanel.tsx)는 crop 값 확인·전체 복원·개인 확대/스크롤·원본 좌표 의견을 제공한다. 아직 편집하지 않은 form은 원격 값을 반영하고 개인 draft가 있으면 덮어쓰지 않고 다시 읽기를 요구한다.

좌표 의견은 공통 review의 `anchor.kind:"image-point"`·정규화x/y·sourceRef·원본 width/height와 작성 당시 문서 revision을 저장한다. 이미지 크기·카메라·crop 변경 뒤에도 원본 기준 좌표를 유지하고, 의견의 버튼은 당시 원본을 개인 확대 보기로 연다. 다른 원본의 좌표를 현재 이미지에 표시하지 않는다. 원본이 선택 이후 바뀌면 새 위치 선택을 요구한다. [공통 Rust 검증](../../crates/wa-core/src/object_views.rs)은 알려진 built-in namespace의 crop·좌표 범위만 검사하며 plugin payload는 해석하지 않고 기존 review 작성자 검사를 유지한다. JSON/Bundle에는 source URL의 기존 자산 재작성 계약을 사용하고 HTML도 같은 viewBox로 내장 이미지를 표시한다.

[코드 참조 UI](../../apps/web/src/CodeReferencePanel.tsx)는 `workanything.code-reference.v1` namespace에 언어·논리 저장소/credential 없는HTTPS URL·상대 파일·시작/끝 행을 저장한다. 장치 절대 경로·`..`·인증 URL·query·fragment·잘못된 행 범위는 UI와 공통 Rust 명령에서 거부한다. 새 URL parser를 만들지 않고 기존 lock의 `url`2.5.8을 core에서 직접 재사용한다. 기존 CodeMirror/Y.Text를 유지하며 언어·행 변경은 Compartment로 재설정해 editor/undo를 새로 만들지 않는다. JS/TS는 기존 parser로 구문 강조하고 Python/Rust/PHP/SQL/JSON/HTML/CSS/Bash/C#는 언어 표시·원문·행 번호를 제공한다. 참조 등록으로 소스 파일을 실행·수정하거나 장치 경로를 공유하지 않는다.

[실제 두 경로](evidence/2026-10-21-image-code-views.json)는 자체 서버의 두 계정에서 crop의 녹색/노란색 실제 픽셀과 standalone HTML 픽셀, 원본75%/50% 의견·원본 치수·크기 변경 뒤 위치·200% 확대/스크롤, 개인 undo의 상대 제목 보존·원본 SHA 불변·잘못된 crop HTTP 거부를 검사했다. 별도 코드 경로는 Python·저장소/상대 파일12–20행·두 사용자 본문·실제 CLI readback·재열기·절대 경로/인증 URL 거부가 통과했다. 선택한 테스트는3.8초/2.3초, 전체 브라우저7.0초이며 [화면과 hash](../screenshots/product-object-views-2026-10-21/README.md)를 연결했다. 모드에 포함되지 않은 `runtime.e2e.ts`의 동시 변경은 raw metadata에 남기고 이 두 테스트·제품 코드 변경과 구분한다. 첫 strict screenshot selector 실패는 보존하고 실제 role=img SVG로 대상을 정한 뒤 같은 pixel 기준이 통과했다.

참고는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/render/src/paint.rs::image_transform`(pixel↔local box와crop/fit 구분), Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-doc/src/code.rs::CodeBlockProps`·`crates/desigma-engine/src/edit.rs`(언어/행 표시와단일undo 경계), OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-html/src/special_image.rs`(intrinsic ratio와object-fit 변환/누락 경고)를 실제 소스로 비교했다. 파일별 고지 범위를 읽고 소스를 복사하지 않았다. 우리는 native SVG와 CodeMirror를 재사용해 Yjs 공통 상태·원본 기준 주석·장치 경로 금지 정책을 통합했다. reference 앱 실행이나 모든 renderer의 픽셀 일치를 이 소스 비교로 주장하지 않는다.

## 선택 미디어 가공과 외부 생성 도구 — 2026-10-21

[서버 media 모듈](../../crates/wa-server/src/media.rs), [CLI 장치 worker](../../crates/wa-cli/src/media.rs), [개인 미리 보기 패널](../../apps/web/src/MediaPanel.tsx)을 공통 문서 명령에 연결했다. 서버는 사용자별 provider capability·profile digest·개인 작업·결과를 보관하고 프로그램 경로·환경·모델 파일은 받지 않는다. private 작업은 owner와 현재 프로젝트 권한을 매번 확인한다. 다른 참여자는 명시적으로 적용한 이미지와 첨부만 읽는다. 생성 prompt와 공급자 실행 설정은 공유 문서·URL·일반 이벤트에 넣지 않는다.

상태는 queued/running 또는 awaiting-external → ready → applied이며 실패·중단·서버 재시작의 interrupted를 별도로 유지한다. queued 이후 profile digest가 바뀌면 claim을 거부한다. worker는 WorkAnything 인증 환경변수를 제거한 사용자 장치 프로세스이며 셸 문자열을 실행하지 않는다. 입력 첨부 hash를 재검사하고 90초·8MiB 출력·작업 중단을 감시한다. Unix에서는 자식 프로세스 그룹을 종료한다. 이는 임의 프로그램을 OS sandbox에 넣는 기능이 아니며 사용자가 신뢰하는 실행 파일을 명시해야 한다. 생성 도구의 기존 구독·API 비용과 로컬 자원 비용은 선택한 도구의 경계이며 WorkAnything 유료 relay·필수 키·자동 fallback은 없다.

배경 제거는 선택 설치한 [rembg 2.0.80](https://github.com/danielgatis/rembg/tree/v2.0.80)의 명시적 u2netp CPU session을 사용한다. 기본 대형 모델을 묵시적으로 선택하지 않고 설치 때만 4,574,861-byte 가중치의 upstream MD5와 고정 SHA-256을 확인한다. 누락·변경된 모델을 가공 실행 중 다운로드하지 않는다. [vtracer](https://github.com/visioncortex/vtracer)의 안정 Python wheel 0.6.12로 분할·색상 군집·곡선 피팅을 수행하며 자체 segmentation·tracing 알고리즘을 만들지 않았다. 결과는 원본을 보존한 알파 PNG 또는 실제 path가 든 정적 SVG 이미지다. SVG→점 오브젝트 변환은 기존 가져오기 경로가 담당한다. Python 3.13 macOS arm64에서 설치한 정확한 30개 패키지와 artifact hash를 [requirements.lock](../../scripts/media/requirements.lock)에 고정하고 별도 cache/venv에 설치한다. 다른 플랫폼·GPU 지원을 이 설치로 선언하지 않는다.

외부 생성은 앱에서 도구를 선택하고 개인 요청을 만든 뒤 자신의 에이전트가 `wa media show`로 요청을 읽고 실제 생성 파일을 `wa media result`로 제출하는 흐름이다. 사용자의 기존 모델·계정·이미지 도구를 재사용하며 서버가 모델 API를 대리 호출하지 않는다. 커스텀 로컬 worker도 stdin의 protocolVersion/operation/inputPath/outputPath/prompt/options와 지정 output 파일·stdout MIME/engine 계약을 사용한다. 임의 출력 경로를 서버에 등록하거나 shared state에서 실행하지 않는다.

공유 적용 전 서버가 [image 0.25.10](https://github.com/image-rs/image/tree/v0.25.10)의 최소 PNG/JPEG/WebP decoder로 header의 8192px·1600만 픽셀을 먼저 검사하고 decoder allocation 128MiB 제한을 설정한다. 이것은 서버 프로세스 전체 RSS 상한이라는 뜻이 아니다. 검증은 한 개만 실행하며 추가 요청은 MEDIA_BUSY로 즉시 거부해 무제한 결과 검증 대기를 만들지 않는다. [roxmltree 0.21.1](https://github.com/RazrFalcon/roxmltree/tree/v0.21.1)의 DTD 금지·10000-node 제한으로 SVG를 읽고 정적 geometry 외 실행·외부 참조·inline style을 거부한다. 라이브러리 선택과 고지는 [배포 고지](../../deploy/notices/README.md), 설치·비용·계정 경계와 명령은 [운영 절차](../../deploy/README.md#선택-미디어-도구-연결)를 따른다.

적용은 현재 원본 첨부와 권한을 재검사하고 공통 CAS·idempotency 명령을 실행한다. 첨부 BLOB·문서·가공 승인 receipt는 같은 SQLite transaction에 저장하며 기존 agent receipt·review·dashboard·이력/metrics hook을 보존한다. S3 선택 시 일반 첨부 정책과 동일하게 원격 PUT 뒤 canonical SQLite를 저장하고 실패한 미커밋 object만 정리한다. 동일 요청 재시도는 공통 receipt를 먼저 확인하므로 S3에 다시 PUT하지 않는다. 개인 undo는 자신이 추가한 결과를 제거하고 원본과 다른 사람의 변경을 유지한다. 적용된 결과는 기존 portable/snapshot 첨부 계약을 사용하고 private 작업과 결과 원문은 SQLite 백업에 포함된다.

서버의 실제 PNG/WebP 치수·픽셀 제한, 정적 SVG 허용/실행 거부, 잘못된 공통 명령의 첨부·승인 rollback 단위 3개와 웹 typecheck가 통과했다. 이어 [실제 미디어 11경로](evidence/2026-10-21-media.json)는 NASA의 실제 512² 사진에서 배경 알파·전경/배경3좌표·원본 SHA 불변, 실제 256²/806-path SVG와 다른 계정의 디코드, 이 작업의 외부 image_gen 도구가 새로 만든 1254² 파일의 실제 CLI 제출·개인 preview·양 앱 표시를 검사했다. mock HTTP PNG나 서버의 생성 호출로 대체하지 않았다. 명시적 승인·공통 idempotency, 개인 undo의 원본/상대 변경 보존, 미설치·실제 프로세스 중단503ms 후 수동 협업, provider digest 변경·viewer/회수 거부, 첨부4개의 Bundle SHA와 결과3개의 고정 snapshot, 정지 백업→새dir 복원·기존 두 사용자의 재편집이 통과했다.

111-byte PNG·40-byte WebP의 가로8193과65,232-byte PNG의4097² decoded pixels를 실제 HTTP 결과 제출에서 각각2/2/3ms에 거부하고 shared revision 불변을 확인했다. 이는 제한 입력에 대한 실제 검증이며 임의 부하의 최대 RSS나 모든 codec 공격을 측정했다는 뜻은 아니다. [사진·가공 원문과 화면](../screenshots/product-media-2026-10-21/README.md)에 bytes/SHA를 보존했다. 환경은 macOS arm64·Python3.13·CPU·두 독립 Chromium 계정이며 실행 소스·binary·웹 manifest를 고정했다. 원본은 `.analysis/product-runs/2026-10-21T06-37-26-984Z-media-ada4155b/media.json`, 공개 사본 SHA-256은 `d14ae218da0aa2211e60be43faa00638d986e0153fa43e6039ccf3b9073f0cb5`다.

앞선 실패도 보존한다. 첫 사진 결과는 foreground의 알파 대부분이254인 softmask인데 정확255 픽셀만 충분해야 한다는 잘못된 검사였다. 동일 입력/모델의 원본·출력·histogram을 재현하고 실제 영상을 본 뒤 정확255 계수와 알파240 이상 coverage·공간 probe를 분리했으며 제품 출력을 이진화하지 않았다. 다음 검증용 `inspect.py`가 Python stdlib 이름을 가린 문제는 `inspect_result.py`로 바꿨다. 실제 SVG의 일반 첨부 응답이 octet-stream이던 제품 문제는 정적 geometry 검증을 통과한 SVG에만 정확 MIME을 제공하도록 고쳤다. 미검증 arbitrary SVG의 기존 다운로드 처리·sandbox CSP를 유지하며 같은 검사 조건의 실제 decode가 통과했다. 전체 모델/사진/OS 호환성과 임의 외부 생성 도구의 품질을 이 결과로 일반화하지 않는다.

## 2026-10-21 구현: 데이터·미디어·검토 오브젝트

[순수 어댑터와 생성 명령](../../apps/web/src/dataObjects.ts), [뷰 진입점](../../apps/web/src/DataObjectView.tsx)을 공통 문서에 연결했다. 새로운 오브젝트는 [document.ts](../../apps/web/src/document.ts)의 `insertObject`에서 데이터 내부까지 Y.Map으로 만든다. `DocumentSession.update`는 변경한 필드만 reconcile하며, 원문 JSON의 명시적 교체도 기존 shared map의 키를 조정한다. 기존 plain JSON의 최초 동시 변환 문제까지 해결됐다는 의미는 아니다.

| 종류 | 편집·표시와 공유 범위 |
| --- | --- |
| JSON·Schema | Y.Text 공동 편집 원문, 파생 JSON 트리, 다른 JSON 또는 명시적 HTTP 응답 snapshot과 JSON Patch 비교. 서버 `/api/validate-json`으로 선택 스키마 검증, 원문 변경 뒤 오래된 결과 표시 |
| 표·CSV | 열·행·셀에 고유 ID, 셀별 shared key 편집, 나에게만 적용하는 정렬·검색. 검증된 CSV parser로 따옴표·개행·한글 왕복. 가져오기는 기존 표를 보존하는 새 오브젝트 생성 |
| OpenAPI | OpenAPI 3.x JSON의 endpoint·파라미터·request body·응답 탐색, 로컬 `$ref` 해석과 외부·순환 참조 경고. 자동 요청 없이 별도 요청 템플릿 생성 |
| API 요청 | 공유 URL 템플릿과 메서드, 브라우저 메모리에만 있는 실제 URL·헤더·본문 분리. 명시적 Run, 쓰기 확인, 서버 운영자·프로젝트 관리자·실행 호스트 경계. 응답 원문 검토 후 선택적으로만 snapshot 공유 |
| PDF | 자체 서버 첨부 또는 CORS 허용 URL의 실제 PDF.js 페이지 렌더, 페이지 이동과 해당 페이지 의견. 로컬 worker·CMap·폰트·decoder 사용 |
| 영상·오디오 | 실제 브라우저 재생과 메타데이터, 현재 위치·시작/끝 시간 의견과 해당 시간으로 이동. 접근 불가·CORS·미지원 코덱 오류 표시 |
| 검토·결정 | Y.Text 이유, 상태·담당자·관련 오브젝트·검토한 revision, stable 선택지와 사용자별 투표 |
| 작업 보드·템플릿 | stable 열·카드별 제목·상태 이동·담당자·관련 오브젝트. 기능 검토·API 설계·버그 재현 템플릿은 실제 빈 편집 오브젝트와 관련 결정 생성 |

공통 의견은 `data.review.namespace = "workanything.review.v1"`에서만 공식 작성자 계약을 적용한다. `comments[uuid]`에 로그인 사용자의 `authorId/authorName`, 본문, 시각, 위치와 작성 당시 소스 revision·제목·일부 원문을 저장한다. 열림·해결·재검토 상태를 남기며 본인의 의견만 수정·삭제한다. `votes[userId]`는 본인 키만 바꾼다. 서버는 GUI·CLI 양쪽의 작성자 위조를 검사한다. 예전 `data.comments`, 독립 `comment` 오브젝트와 namespace 없는 `review`는 미검증 읽기 전용 원문으로 보존하며 임의로 공식 작성자 데이터로 바꾸지 않는다. 복제·detach의 새 ID는 공식 의견·투표를 `review.imported` 아래 미검증 원문으로 보존하고 활성 맵은 비운다. 기존 ID의 detach는 기존 review map을 유지한다.

CSV는 MIT PapaParse 5.7.0, JSON diff는 MIT fast-json-patch 3.1.1, PDF는 Apache-2.0 PDF.js 6.4.299를 사용한다. PDF.js의 Node 요구는 22.13 이상이며 검증 환경은 Node 22.16이다. [PDF 자산 플러그인](../../apps/web/pdfAssets.ts)은 설치한 버전의 CMap·standard fonts·WASM·ICC와 각각의 LICENSE를 같은 자체 서버의 버전 경로에 제공한다. PDF 페이지 canvas만 렌더하며 XFA·annotation scripting·PDF JavaScript 실행 UI를 만들지 않는다. v6에는 과거 `isEvalSupported` 옵션이 없으므로 그 옵션을 설정했다고 주장하지 않는다. 전체 PDF 양식·암호 PDF·모든 CJK 폰트·decoder·색상 프로파일은 별도 검증이 남는다.

### 실제 검증과 한계

- [단위 테스트](../../apps/web/tests/dataObjects.test.ts)는 한글·중복 열·따옴표·개행 CSV 왕복, OpenAPI 3 구조·참조, JSON diff·URL의 비밀 query 제거·시간 변환, 두 독립 Yjs 문서의 셀·의견·투표 병합과 개인 undo, 부분 reconcile·legacy 보존을 검사한다. 디자인 detach 테스트에도 동시 의견의 shared map 유지 회귀 검사를 추가했다.
- [실제 데이터 브라우저 테스트](../../apps/web/tests/data-objects.e2e.ts)의 두 사용자 경로와 JSON·미디어 경로가 9.6초에 통과했다. `.analysis/product-tests/runs/2026-10-21T01-31-47-536Z-30172-47676c9d/results.json`과 `data-team-owner.png`, `data-team-member.png`, `data-pdf-page2.png`, `data-audio-anchor.png`에 근거를 보존했고 [원시 JSON 공개 사본](evidence/2026-10-21-data-collaboration.json)은 원본과 같다. 실제 자체 서버 저장·스키마 API·OpenAPI 3 fixture, 생성한 두 페이지 PDF의 실제 픽셀, 2초 PCM WAV의 메타데이터·구간 의견·seek를 검사했다.
- 별도 실제 영상 경로는 `.analysis/product-tests/runs/2026-10-21T01-33-11-942Z-31335-96e86d00/results.json`에 4초 통과를 기록했고 [원시 공개 사본](evidence/2026-10-21-data-video.json)을 연결했다. 테스트 전용 ffmpeg가 외부 미디어 없이 만든 320×180·15fps·2초 MP4를 실제 첨부하고 브라우저 디코드·시간·구간 의견·seek를 검사했다. 원본 fixture와 도구 버전을 같은 run에 보존했으며 ffmpeg를 제품 의존성으로 추가하지 않았다.
- 격리 실행 검증 도구(당시 `../../scripts/tests/runtime-ui.mjs`, 2026-10-24 폐기 도구 제거)는 기존 실행 host 테스트와 [HTTP UI 테스트](../../apps/web/tests/http-request.e2e.ts)를 위한 별도 운영자·Git·SQLite·서버를 준비한다. binary·웹 자산·소스 hash를 보존하고 비밀번호는 환경으로만 전달하며 테스트 trace를 끈다. 도구 구현·구문 검사 자체는 실제 실행 통과 근거가 아니며 해당 run 결과로 구분해야 한다.
- 실제 격리 실행은 `.analysis/product-runs/2026-10-21T01-58-45-948Z-runtime-ui-4c80916e/runtime-ui.json`의 4단계와 `browser-run/results.json`의 2개 테스트가 통과했고 [원시 JSON 공개 사본](evidence/2026-10-21-runtime-ui.json)을 연결했다. PTY 입력·다른 계정의 관찰과 입력 거부, SQLite 실제 조회·취소·결과 고정, Git 이력·브랜치와 명시적 snapshot, 실제 HTTP 200 응답·로컬 헤더/query 비밀 비저장·명시적 본문 공유를 검사했다. `runtime-observer.png`, `runtime-ui.png`, `http-local-and-shared-boundary.png`도 같은 run에 보존했으며 화면을 직접 확인했다. 이전 실패 run은 삭제하거나 통과로 바꾸지 않았다.

[공통 오브젝트·실행 경계 조사](../research/object-model-and-extensions.md)와 [노드 카탈로그](canvas-node-catalog.md)의 공유 데이터·로컬 실행 분리를 재사용했다. 범용 CSV·PDF·JSON diff를 직접 작성하지 않았고 비교용 외부 checkout·분석 원본은 수정하지 않았다. 현재 CSV는 100열·1000행·10000셀·900KiB 제한이며 수식·Excel 호환 편집기가 아니다. OpenAPI YAML, 원격 `$ref`, 전체 OpenAPI 유효성 검증, 표의 가상 스크롤, 오디오 파형 편집·영상 인코딩, PDF 양식·텍스트 선택은 제공 완료로 취급하지 않는다. HTTP 실행 결과의 모든 비밀 자동 탐지·삭제를 보장하지 않으며 사용자가 검토한 본문만 명시적으로 공유한다. 기존 문서의 공식 review 초기화·plain JSON 전체 migration, 데이터 종류별 서버의 세부 스키마 검증, 다른 브라우저·OS·장치에서의 미디어 호환성은 남은 범위다.

## CSS 코드 토큰 연결 — 2026-10-21

[CSS token 모듈](../../apps/web/src/cssTokens.ts)은 브라우저 CSSOM 파서를 재사용하고 stylesheet를 문서에 적용하지 않는다. `:root`, `.dark`, `[data-theme="dark"]`, `[data-wa-theme-mode="dark"]`와 여러 `data-wa-theme-축` 조건을 typed 변수·테마 값으로 변환한다. Color·단위 없는 Number·따옴표 String·Boolean과 단일 `var(--이름)` alias를 같은 변수 ID 계약에 넣는다. 단위·calc·fallback이 있는 var 표현은 String 원문으로 보존하며 Number로 자동 환산하지 않는다. `@import`는 다운로드하지 않고 임의 선택자·조건 규칙은 변환하지 않았다는 경고를 표시한다.

`data.cssToken.name`은 CSS 이름을 보존하며 변수 이름과 분리한다. 이름 충돌·누락 별칭·별칭 순환·타입 불일치를 거부한다. 사용자는 원래 값과 적용 후 값·테마 조건의 diff에서 항목을 선택한다. 새 alias의 대상이 빠지거나 선택하지 않은 대상과 타입이 달라지면 적용하지 않는다. 미리보기 이후 다른 참여자가 같은 변수를 바꿨으면 다시 diff를 요구한다. 변경은 하나의 공통 Yjs transaction·개인 undo로 적용하고 CSS에 없는 기존 변수를 자동 삭제하지 않는다. 테마 축을 함께 등록하며 GUI·CLI의 변수 변경이 동일한 열린 캔버스 렌더에 반영된다.

내보내기는 실제 `text/css` 파일이며 alias와 다중 축 selector를 보존한다. 파일 자체는 standalone HTML이 아니고 소비 문서가 해당 `data-wa-theme-축` 속성을 선택한다. CSS 값의 parser round-trip 검증으로 속성·규칙 삽입을 차단한다. 이 기능은 명시적 import/export다. 장치 파일 감시·자동 양방향 동기화·코드 저장소 쓰기를 수행하지 않으며 이를 완료했다고 표시하지 않는다.

[실제 두 사용자 검증](evidence/2026-10-21-css-tokens.json)은 CSS 파일 생성·native CSS 렌더, alias 의존 선택·테마·부분 적용·미리보기 충돌·타인 변경을 보존하는 undo·외부 요청 미발생을 검사했다. 최초 3.6초 기능 통과와 UI 정리 후 3.6초 재검증은 각각 `.analysis/product-tests/runs/2026-10-21T02-33-35-655Z-81010-862bd601/`, `.analysis/product-tests/runs/2026-10-21T02-36-23-557Z-83038-ffb7e024/`에 보존한다. Vite 앱·실제 Rust 서버 검증이며 패키지 앱이나 모든 CSS 선택자 호환성 결과로 일반화하지 않는다.

## 문서 간 UI 라이브러리 — 2026-10-21

[라이브러리 모델](../../apps/web/src/libraries.ts)과 [패널](../../apps/web/src/LibraryPanel.tsx)은 기존 component/instance/variable/theme/font를 같은 Yjs 문서에 고정한다. 별도 vendor registry가 필수가 아니며 사용자가 접근할 수 있는 자체 서버의 다른 캔버스 또는 `workanything.library.v1` JSON에서 가져온다. `kind:library`의 `data.library`는 원본 canvas/revision·namespace·원본 ID→현재 문서 ID mapping·내용 fingerprint·복제 자산 mapping·제거된 정의 목록을 보존한다. 원본의 댓글·개인 투표는 재사용 정의에서 제외하고 원본 문서 자체는 변경하지 않는다.

가져온 정의는 `data.libraryMember.namespace = "workanything.library-member.v1"`일 때만 제품 정의로 해석한다. `libraryId/sourceId/missing`이 같은 문서의 정의를 가리키며 일반 캔버스·레이어 목록에서는 숨기고 라이브러리 패널에서 탐색한다. namespace 없는 필드와 plugin opaque payload를 임의로 숨기거나 재해석하지 않는다. 변수와 폰트 이름에는 라이브러리 namespace를 붙이고 실제 font-name 변수는 같은 scope의 FontFace 이름으로 해석한다. CSS가 따옴표를 요구하는 `team/Inter` 같은 폰트 이름도 실제 렌더·HTML export 경로에서 처리한다.

연결 삽입은 기존 instance/sourceId·override 계약이다. 원본 문서가 바뀌어도 자동 갱신하지 않으며 사용자가 새 revision의 diff를 보고 전체 고정 버전을 적용한다. 소비 문서의 인스턴스 override·독립 복사는 유지된다. 정의를 로컬에서 직접 수정했으면 덮어쓰기 확인을 요구하고, 미리보기 이후 대상 정의/연결이 바뀌면 다시 확인하도록 거부한다. 원본에서 제거된 정의는 기존 인스턴스 복구를 위해 누락 표시한 사본으로 남긴다. 여전히 존재하는 부모에서 삭제된 자식은 새 표현에 포함하지 않으며, 삭제된 원본 전체를 참조하는 인스턴스는 보관한 하위 정의를 표시한다. 누락 의존성은 설치 전에 거부한다.

독립 복사는 파생된 일반 프레임·레이어이며 원본 component와 변수 binding을 제거해 현재 표현을 보존한다. 연결 해제는 고정 정의를 로컬 원본으로 유지한다. 이때 폰트 범위만 `data.libraryFontScope = {namespace:"workanything.library-font.v1",scopeId}`로 보존하며 원격 갱신 권한을 의미하지 않는다. 원본 다시 연결은 사용자가 다른 캔버스/파일을 명시적으로 고르는 동작이고 같은 원본 ID는 기존 문서 ID를 재사용한다. ID가 달라진 항목은 추가·누락으로 표시한다.

자체 서버 첨부는 원본 ACL을 확인해 소비 프로젝트에 복제하고 소비 프로젝트 권한으로 제공한다. 따라서 원본 접근이 회수되면 이후 조회·갱신은 실패하지만 이미 권한을 갖고 복제한 고정 정의/첨부는 남는다. portable bundle에는 실제 자산과 필요한 정의·라이브러리 mapping을 포함한다. 새 문서 ID·자산 URL로 가져온 뒤에도 fingerprint를 원본 ID/자산 참조로 정규화해 갱신을 잘못 로컬 수정으로 판정하지 않는다. 알려진 library/instance/binding/alias 관계만 다시 연결하고 plugin payload는 해석하지 않는다.

[실제 브라우저 2개 경로](evidence/2026-10-21-libraries.json)는 총 10.3초에 통과했다. 다른 프로젝트의 source 권한, 중첩 컴포넌트·override, 고정/독립 삽입, 원본 갱신·삭제·권한 회수, PNG 실제 복제/디코드, SIL OFL Inter의 FontFace 로드와 font-name 변수, ZIP 왕복 후 갱신, 다른 원본 위치 재연결, 로컬 수정 덮어쓰기·이름 충돌·누락 참조·연결 해제 후 폰트 보존을 검사했다. 원본은 `.analysis/product-tests/runs/2026-10-21T03-45-27-025Z-33869-cf468f8c/`이며 [화면](../screenshots/product-libraries-2026-10-21/manifest.json)을 함께 보존한다. Vite 개발 앱·실제 Rust 서버 결과이며 새 패키지/배포 이미지 전체 통과로 일반화하지 않는다.

### 요청 라이브러리의 출처와 제공 범위

shadcn/ui는 공식 [저장소 commit](https://github.com/shadcn-ui/ui/tree/ba1503c64472b82256d9de95e2e62c5901a38e8b)의 `apps/v4/registry/new-york-v4/ui/{button,badge,card,input}.tsx`, 문서 사이트 `apps/v4/app/globals.css`, MIT 고지를 확인했다. [고정 source lock](../../scripts/libraries/shadcn.sources.json)과 [생성 도구](../../scripts/libraries/shadcn.py)는 upstream 코드를 실행하지 않고 읽은 클래스·토큰으로 편집 가능한 디자인 정의를 만든다. Button 4종·Badge 2종·Card·Input, 공식 문서 사이트의 light/dark 토큰을 제공하며 React 이벤트·hover/focus/disabled·responsive breakpoint·asChild는 포함하지 않는다. 시안용 명목 크기를 사용하므로 모든 원본 React 배치의 픽셀 일치를 주장하지 않는다. 원본 6개 파일과 MIT 고지는 자체 서버의 정적 자산 및 package provenance에 함께 보존한다.

`task libraries:fetch`는 이 commit만 수집하며 기존 source/lock 불일치를 덮어쓰지 않는다. `libraries:build`가 [편집 package](../../apps/web/public/libraries/shadcn-new-york-v4.json)와 [목록](../../apps/web/public/libraries/catalog.json)을 만들고 `libraries:verify`는 오프라인에서 hash·고지·재생성 일치를 확인한다. 앱은 자체 서버의 package SHA-256을 확인한 뒤 일반 라이브러리 diff/적용 경로로 설치하며 실제 test에서 외부 요청이 없었다.

Solaris·Halo UI·Nitro는 후보 목록에 남아 있지만 동일 이름의 프로젝트가 여러 개이고 보관된 Pen 자료는 정확한 원본·재배포 조건을 확정하지 못한다. 후속 사용자 답변에 따라 원본이 확인된 shadcn/ui부터 제공하고 세 후보의 원본 확인·패키지화는 후속으로 남긴다. 임의의 동명 프로젝트나 Pen 추출 자산으로 대체하지 않았으며 TODO의 요청 라이브러리 전체 항목은 아직 완료하지 않았다. [기존 UI library 관찰](../features/ui-libraries.md)의 linked/copy·namespace·Locate 경계를 참고했으며 Pen 소스나 자산을 제품으로 복사하지 않았다.

2026-10-21 원본 식별을 위한 제한된 후속 확인에서도 요구와 저장소를 일대일로 연결하지 못했다. [Gitnaseem745/solaris-ui](https://github.com/Gitnaseem745/solaris-ui)는 React 컴포넌트, [AureDulvresse/halo-ui](https://github.com/AureDulvresse/halo-ui)는 Laravel/Blade 컴포넌트다. Nitro라는 이름에는 [Python HTML 생성기](https://github.com/nitrosh/nitro-ui), [Angular 컴포넌트](https://github.com/asphub/nitro-ng-components), [생명과학용 React 패키지](https://docs.nitro.bio/)처럼 다른 프로젝트가 있다. 이 링크는 식별 후보이며 채택·버전 고정·전체 자산의 재배포 권한 확인·제품 지원을 뜻하지 않는다. 정확한 원본이 확인될 때 해당 라이선스와 자산 조건을 검토해 기존 라이브러리 패키징 경로에 연결한다.

## HTML·SVG·이미지·Figma JSON 가져오기 — 2026-10-21

[가져오기 어댑터](../../apps/web/src/importSources.ts)는 기존 `svgpath` 2.6.0과 PostCSS 8.5.31·postcss-value-parser 4.2.0을 사용한다. PostCSS의 AST 파싱·값 순회만 사용하고 플러그인·원본 JavaScript를 실행하지 않는다. 세 라이브러리는 MIT이며 [배포 고지](../../deploy/notices/README.md)에 설치한 package의 LICENSE 원문을 보존했다. Node 22.16·TypeScript·실제 Chromium 검증과 다른 OS/브라우저의 호환성을 구분한다.

선택한 HTML 파일과 자산 폴더의 논리 상대 경로를 사용한다. CSS `@import`는 최대 8단계까지 펼치고 순환·누락·지원하지 않는 조건을 알린다. CSS `url()` 이미지·`@font-face`·`img`는 실제 파일을 분석하고 적용 시 자체 서버 첨부로 복사한다. 단일 파일 16MiB·선택 자산 합계 64MiB·1024개 한도이며 임의 장치 경로를 열지 않는다. CORS·접근·크기 제한으로 읽지 못하면 누락 경고를 보인다. 폰트는 문서의 `font` 오브젝트로 등록하며 같은 family의 여러 weight/style face는 첫 파일과 수동 확인 경고를 제공한다. URL query·fragment·계정정보와 장치의 실제 폴더 경로를 공유 provenance에 넣지 않는다.

공유 문서의 CSS 배경에는 `/api/assets/...` 참조를 보존한다. [배경 로더](../../apps/web/src/importBackgrounds.ts)는 각 참여자의 bearer로 첨부를 읽어 로컬 blob URL로 해석하고 문서에 blob URL을 쓰지 않는다. 객체별 `data.importAssets = {namespace:"workanything.import-assets.v1",refs:[...]}`는 CSS 안의 자산도 공통 문맥·저장 경로에서 찾도록 명시한다. 원본 스크립트·이벤트·브라우저 세션·반응형 규칙을 실행 가능한 앱으로 가져오는 기능과 구분한다.

SVG의 상대·절대 좌표, H/V·S/T shorthand, quadratic·cubic·arc를 기존 parser로 해석해 stable point ID·Bezier 제어점 모델로 바꾼다. arc는 라이브러리의 cubic 근사이며 원래 반지름·회전 파라미터를 직접 편집하지 않는다. 여러 subpath는 공통 부모의 개별 편집 경로로 나누고 winding·구멍 합성이 달라질 수 있음을 알린다. SVG paint server·고급 filter의 완전한 왕복은 제공 완료로 취급하지 않는다.

Figma는 REST 파일·선택 레이어 JSON의 bounds·계층·텍스트·첫 solid fill·폰트 이름과 일부 정적 속성을 변환한다. 컴포넌트 연결·이미지/그라디언트 fill·고급 효과·원본 auto layout·벡터 geometry·문자별 스타일 등 미변환 자료를 분석 결과에 알린다. 폰트 파일은 별도 첨부가 필요하며 `.fig` 바이너리·실행 가능한 원본 UI를 재현하지 않는다.

14:05 KST의 [실제 두 브라우저 테스트 결과](evidence/2026-10-21-html-svg-import.json)는 4단계 runner와 두 테스트를 모두 통과했다. server·CLI·production 웹을 별도로 복사하고 실행 중 관련 source 변경이 없음을 기록했다. 원본은 `.analysis/product-runs/2026-10-21T05-05-39-731Z-runtime-ui-d7256161/runtime-ui.json`이며 공개 JSON과 [캡처](../screenshots/product-imports-2026-10-21/README.md)는 원본 byte를 바꾸지 않았다. 임시 계정·실행 workspace·DB는 종료 시 제거했다.

| 원래 TODO 요구 | 이 실행으로 확인한 부분 | 남은 경계 |
| --- | --- | --- |
| HTML 가져오기·로컬 HTML 입력 | localhost 전체 body와 선택 요소, 실제 폴더 CSS import·PNG 배경·JPEG·TTF, 새 첨부·다른 계정의 배경 원본 픽셀/FontFace 표시 | 모든 웹사이트·로그인 페이지·CSS 규칙의 재현이 아님. JS·세션·반응형은 미변환 경고 |
| 가져오기와 실행 분리 | 원본 script 미실행, 정적 레이어 경고, query 제외·원본 서버에 앱 bearer/cookie 미전달 | live browser는 별도 계약·실행 근거 사용 |
| 도형·경로와 기본 SVG 입력 | arc·quadratic을 실제 점으로 변환, stable ID의 점을 UI로 편집하고 다른 참여자에게 표시 | 복합 winding·arc 파라미터·고급 paint/filter 완전 보존은 아님 |
| 기본 PNG·JPEG 가져오기 | 실제 이미지 디코드로 30×20 치수를 얻고 자체 첨부·이미지 오브젝트 생성 | 선택 영역·배율·복수 파일 출력은 별도 내보내기 검증 필요 |
| Figma 가져오기 | 선택 레이어 JSON의 계층·본문을 앱에 생성하고 다른 참여자에게 표시, 효과·폰트·대체·수동 보완 경고 | `.fig`·컴포넌트 연결·전체 Figma 호환 결과가 아님 |

앞선 디자인 실행과 이 결과를 합쳐도 슬롯의 원본 동시 변경, gradient 크기·opacity·export, 변수 복제, 레이아웃/효과의 모든 제어, HTML 폰트·CSS 배경의 독립 출력과 복수 파일 출력까지 자동으로 완료된 것은 아니다. 해당 TODO 원문은 유지하고 후속 실행 근거로 판단한다.

### CSS 자산 출력·휴대성 후속 검증

14:27 KST의 [최종 후속 결과](evidence/2026-10-21-html-assets-portable.json)는 앞선 두 경로와 추가 standalone/Bundle 검사를 모두 통과했다. 실제 browser 부분은 9.4초이며 원본 `.analysis/product-runs/2026-10-21T05-27-04-405Z-runtime-ui-068c3a8e/runtime-ui.json`과 공개 사본은 같다. production 웹 manifest SHA `b59f5d55…7adc`, 서버 `21c35aeb…78b1`, CLI `8024ea13…88ec`를 별도 사본으로 고정했고 실행 중 관련 source·fixture 변경은 없었다.

CSS 배경의 `background-size`·`position`·`repeat`를 가져오기·실제 앱·HTML 출력에 보존한다. CSS URL 안의 자체 자산도 수집하여 첨부 manifest에 넣고, 지원하는 비플러그인 `data.importStyle`만 Bundle 주소로 바꾼다. 재가져올 때 실제 새 첨부 URL로 되돌리며 사용자 본문·opaque 확장 payload를 CSS로 해석하지 않는다. `styleEntries`의 값 검증은 허용 속성과 native CSS parser를 사용하므로 내장 data URI의 `;`를 속성 삽입으로 잘못 제거하지 않는다.

실제 두 standalone HTML/CSS·Tailwind 페이지에서 배경 40×20·위치 10×5·반복 없음, 원본 PNG 픽셀 `[236,36,72,255]`, 내장 FontFace의 loaded 상태와 외부 HTTP 요청 0을 확인했다. [두 출력 화면](../screenshots/product-imports-2026-10-21/README.md)을 직접 비교했다. 이어 Bundle의 CSS `bundle:assets/SHA`와 실제 재가져온 새 `/api/assets/ID`, 다른 계정의 blob 배경 표시를 검사했다. 수평·수직 SVG처럼 한 축 geometry bounds가 0인 stroke도 제외하지 않도록 변환된 stroke 폭·padding을 반영하고, 실제 4px 수평선의 두 점 보존을 확인했다. 비균일 transform의 stroke 폭은 근사 경고를 표시한다.

따라서 앞선 대조표의 HTML 폰트·CSS 배경 독립 출력과 관련 자산 Bundle 왕복 공백은 이 후속 실행으로 보완됐다. 선택 영역·배율·복수 파일의 모든 출력 형식, 전체 SVG filter/winding·모든 Figma 기능과 다른 OS/브라우저 렌더 일치는 별도 근거가 필요하다. 최종 실행 전 두 실패는 select의 접근성 이름과 UUID map 순서를 점 order로 잘못 가정한 테스트 문제였으며, 정확한 `aria-label`·stable point order를 적용한 후 기존 실패 원본을 보존했다.

## 팀 문서함·발표·실행 근거 — 2026-10-21

문서함은 접근 가능한 프로젝트의 캔버스를 grid/list, 제목 검색·정렬, 초안·디자인 시스템·보관함과 이 기기 최근 방문 범위로 찾는다. 분류 원본은 고정 ID `workanything-canvas-info`, kind `canvas-info`, `data.canvasInfo.namespace:"workanything.canvas-info.v1"`의 공통 오브젝트다. 상태는 draft/active/archived, 분류는 board/design-system이다. 예약 ID에 다른 종류·namespace·지원하지 않는 값이 있으면 보존하고 자동 분류 변경을 거부한다. 여러 문서의 변경은 각 문서의 현재 revision과 공통 명령·권한을 확인한다. 문서 간 하나의 transaction이라고 표시하지 않고 성공/실패를 나누며, 이번 분류 되돌리기도 이후 변경이 있으면 CAS로 거부한다.

서버 `canvas_summaries`는 목록 전용 파생 색인이다. 문서 mutation transaction에서 갱신하고, 기존·복원 문서의 누락/오래된 색인은 권한 있는 목록 조회 때 최대 64개씩 원본 CRDT에서 재생성한다. 색인 삭제·재생성은 문서 state/revision을 바꾸지 않는다. 최근 방문 ID·순서는 장치 기록이며 서버가 다시 ACL을 검사해 정렬·페이지 처리한다. 복구 표시는 이 기기의 마지막 확인 시점·서버 revision·pending·IndexedDB 완료/오류이며 현재 저장 성공을 추측하지 않는다. 별도의 삭제 충돌 복구사본은 부모의 RecoveryNotice 경로를 따른다.

발표·검토는 최상위 frame/section에 한정한다. `data.presentation.namespace:"workanything.presentation.v1"`의 order는 공통 문서와 개인 undo에 포함되고 z/layer 순서를 바꾸지 않는다. 선택한 발표 범위는 개인 상태다. ←/→·PageUp/PageDown·Home/End·Esc, 브라우저 fullscreen과 선택 프레임 PDF·슬라이드별 PDF ZIP을 제공한다. 기존 안전한 HTML·pdf-lib·html-to-image·ZIP 출력을 재사용하며 iframe은 script 없는 정적 렌더링이다. 터미널·DB·브라우저 입력을 발표로 자동 실행하지 않는다. 삭제된 슬라이드는 선택 범위에서 제외하고 범위가 비면 종료한다. `#canvas=…&frame=…&view=1` 형태의 링크는 토큰 없이 프로젝트 ACL로 열며 view는 이 기기의 입력 차단 UX다. 편집 권한 자체를 회수하는 공유 방식은 아니다.

카메라와 발표 상태는 문서가 아닌 ephemeral presence에만 전달한다. 각 참여자는 특정 연결을 명시적으로 따라가며 viewport 비율에 맞춰 중심·배율을 변환한다. 내 캔버스 조작·상대 연결/권한 변경 때 종료하고 다른 참여자의 화면을 강제 이동하지 않는다. 같은 사용자 계정의 연결도 별도로 표시한다. 실시간 공유 링크와 서버의 고정 snapshot ticket은 별개다.

실행·검증 비교는 현재 시안과 사용자가 저장한 `data.snapshot.kind:"browser"` 자산을 나란히/불투명도 겹침으로 표시한다. 캡처 시점·소스 revision/fingerprint·검증 방식을 보여 주고 고정 캡처를 현재 실행으로 자동 바꾸지 않는다. Live browser의 loaded-page-marker 검증과 외부 캡처의 자기 보고를 구분한다. 일반 외부 URL을 비교 화면에서 호출하지 않으며 같은 서버의 권한 있는 PNG/JPEG/WebP만 읽는다.

`task ci:record`는 사용자가 `--allow-process`로 명시한 실제 테스트 명령을 shell 없이 실행하고 exit code·시간·제한·Git HEAD/dirty 지문·원본 로그 SHA-256을 0600 JSON에 기록한다. 실행 경로·인자는 장치에 남고 문서에 자동 게시하지 않는다. 앱은 원본 해시를 확인한 뒤 최대 400행/64KiB의 선택 로그·시나리오·소스·대상 ID·문서 revision을 미리 보여 준다. 명시 승인 뒤 markdown 오브젝트의 `data.evidence.namespace:"workanything.evidence.v1"`와 공통 명령으로 저장하고 같은 오브젝트의 의견을 연결한다. 서버 인증은 게시한 작성자를 식별하며 테스트 실행/소스 최신성을 보증하지 않는다. 원격 CI 서비스 연동이나 전체 pipeline의 성공을 이 실행으로 주장하지 않는다. Git을 확인할 수 없으면 source unavailable, 시간 제한은 별도 실패로 기록한다. Unix process group 종료를 사용하고 Windows 자식 트리 종료는 미검증이다.

참고 소스는 lock의 FigCraft `594dc8c…` `crates/collab/src/message.rs` Presence의 viewport/selection과 `collab-net/src/driver.rs`의 일시 presence·재연결, Desigma `db4a3cd…` `desigma-app/src/present.rs`의 frame/revision별 발표 cache·입력 경계, OpenPencil `d155cd0…` `op-host-native/src/widget_host/viewport_fit.rs`의 페이지 변경 후 scene 재계산이다. 소스를 읽고 경계를 비교했으며 복사하거나 외부 프로젝트를 실행하지 않았다. WorkAnything은 기존 Yjs presence와 안전한 DOM/PDF 출력을 사용하고 프로토타입 transition/player·GPU texture cache를 새로 구현하지 않았다.

[실제 팀 기능 근거](evidence/2026-10-21-team.json)는 최초 2개22.8초 통과, 마지막 값 전송 누락을 발견한 실패 원본, 공통 presence 수정 후 발표 경로5.3초 통과와 같은 비교/CI UI 소스의4.5초 통과를 구분한다. [화면과 원본 manifest](../screenshots/product-team-2026-10-21/README.md), 실제2페이지 PDF·개별 PDF ZIP·통과/실패/timeout 원본 보고서를 함께 보존했다.

## Script node — 공유 원문과 로컬 파생 레이어

`kind:"script"`의 공통 Y.Text에는 `function generate(input, canvas) { return [...]; }` 또는 동기 화살표 함수를 저장한다. `data.script.namespace:"workanything.script.v1"`의 inputs는 안정된 ID·label·number/string/boolean/color/select 타입·기본값·선택적 범위/선택지, values는 입력별 현재 값이다. 원문과 입력 정의·값만 공유하고 생성 결과는 각 장치의 Worker에서 다시 계산한다. 서로 다른 입력의 동시 변경은 shared map으로 합치며 일반 레이어를 자동 생성해 협업 이력을 늘리지 않는다.

기본 반환값은 ID·종류·로컬 x/y·크기·색·텍스트·부모 ID를 가진 배열이다. frame/text/shape/path/sticky/emoji와 HEX 색, typography·radius·opacity·foreground·SVG 경로의 제한된 스타일을 지원한다. 생성물은 실행 세션·확장·컴포넌트·이미지 URL·임의 CSS를 등록할 수 없다. 지원하지 않는 종류·스타일, 중복 ID·부모 누락/순환·32단계 초과는 오류로 표시하고 중간 결과를 적용하지 않는다. 같은 명시적 입력에서 같은 성공 결과를 얻도록 현재 시각·난수·비동기 작업을 제공하지 않는다.

실행기는 MIT `quickjs-emscripten-core`와 `@jitl/quickjs-wasmfile-release-sync` **0.32.0**을 사용한다. Core JS와 하나의 release 동기 WASM variant만 선택했으며 asyncify·debug·별도 JS parser·호스트 eval을 추가하지 않았다. 패키지 unpacked 크기는 각각 794,874/649,548 bytes이고 npm metadata 갱신일은 2026-02-16이다. upstream `engines` 최소 버전 선언은 없으므로 실제 Node22/Chromium/macOS 실행 범위를 전체 플랫폼 지원으로 일반화하지 않는다. Rust MSRV에 새 native VM 의존성을 추가하지 않는다. [공식 API·variant](https://github.com/justjake/quickjs-emscripten/blob/main/packages/quickjs-emscripten-core/README.md), [runtime 자원 제한](https://github.com/justjake/quickjs-emscripten/blob/main/doc/quickjs-emscripten/classes/QuickJSRuntime.md), 원문 고지는 `deploy/notices/quickjs-emscripten/`에 보관했다.

VM에는 호스트 callback이 없으므로 DOM·fetch·파일·프로세스·계정·토큰을 얻을 경로를 만들지 않는다. 원문/입력 각 64KiB, 결과 512KiB·250노드, JS heap 8MiB·stack128KiB, 계산250ms와 별도 Worker3초 종료를 적용한다. 동시에 Worker4개·대기128개를 제한하며 소스·입력 변경/화면 해제는 이전 실행을 취소한다. JS heap 제한은 브라우저 전체 메모리 상한이라는 뜻이 아니다. 오류는 해당 오브젝트에 표시하고 수동 편집·공동 작업은 계속된다.

`일반 레이어로 변환`은 현재 원문·입력의 결과인지 다시 확인하고 하나의 공통 transaction으로 root ID를 유지한 frame과 새 자식 ID를 만든다. 원문/입력은 `workanything.script-archive.v1`에 남기며 기존 root 의견을 지우지 않는다. 기존 입력 map은 frame 안에서 비활성 상태로 보존한다. 삭제하면 오프라인 상대 입력이 tombstone 아래로 사라져 변환 취소 후 기본값으로 돌아가는 문제가 실제 시험에서 발견되었기 때문이다. frame은 이 정의를 실행하지 않으며 자신의 undo는 파생 레이어를 제거하고 상대 입력을 유지한 Script로 돌아간다. HTML·raster/PDF 출력은 선택한 최대8개 생성기를 정적으로 계산하며 출력 HTML에는 실행 코드를 넣지 않는다. JSON/portable bundle에는 원문·입력 계약을 보존한다. 외부 파일 감시나 TypeScript transpile은 지원하지 않는다.

[실제 실행 근거](evidence/2026-10-21-scripts.json)는 두 사용자 입력 병합·개인 undo, boolean/select 정의 UI, 실제 무한 루프 오류 동안 다른 문서 오브젝트 편집, 이미 로드한 WASM/앱의 오프라인 reload·재계산, 독립 HTML, 레이어 전환/undo를 검증한다. 별도 실제 VM 단위 검사는 결정성·네트워크/시각/난수 차단·메모리/stack 제한과 다음 실행 복구를 확인한다. 아직 로드하지 않은 코드를 오프라인에서 다운로드할 수 있다는 뜻은 아니다.

참고 소스는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/plugin/src/sandbox.rs`(fuel·메모리·명시 host imports), Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-app/src/plugins/runtime.rs`(제한된 panel→UI mutation 전달), OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-mcp/src/script_runner.rs`(QuickJS 제한과 실패 시 중간 명령 폐기)다. 비교는 읽기 전용이며 소스 복사·외부 앱 실행을 하지 않았다. OpenPencil의 경로명에 MCP가 있어도 이 기능은 WorkAnything MCP 구현이 아니다. 우리의 Script는 문서 명령 recorder가 아닌 파생 그래픽 생성기이며, 기존 라이브러리는 언어 실행을 맡고 WorkAnything은 입력·노드 검증·협업·undo 정책을 맡는다.

[후속 실행](evidence/2026-10-21-scripts-followup.json)은 두 번째 변환 중 오프라인 입력의 기기 사본 다운로드·원문 보존, 변환 취소 후 상대 입력 유지, 변환 전후 화면 좌표 일치를 포함한다. 오프라인 reload에서 첫 설치 전에 읽은 lazy 미디어 모듈이 캐시에 없어 앱이 비는 문제도 실제 재현했다. `build-ready.mjs`는 Vite의 정적·동적 모듈 그래프로 앱 셸을 생성하며 Service Worker 설치 완료 전에 전체 목록을 저장한다. 해당 빌드의 91개 파일·9,259,333 bytes와 모든 파일의 Cache API 존재를 실행 검증했다. 이는 계정·문서·비밀정보 캐시가 아니며 `/api/`는 이 캐시를 통과하지 않는다. 모델·새 외부 자료를 오프라인에서 받거나 서버 승인 없이 원격 변경을 저장할 수 있다는 뜻은 아니다.

## JSON 변경과 고정 Git 행의 검토

JSON 비교는 기존 `fast-json-patch`가 만든 add/remove/replace 경로를 표시한다. 변경을 선택하면 `anchor.kind:"json-change"`에 연산·경로·비교 대상 ID/제목·이전/이후 값의 제한된 발췌를 저장하고 공통 댓글이 작성 당시 문서 revision을 기록한다. 원문이나 비교 대상이 바뀌면 새 변경을 선택하기 전까지 의견 입력을 막는다. 기존 의견의 과거 값은 다시 계산해 덮어쓰지 않는다. 화면은 최대 500개 변경, 행 의견의 경로는 UTF-8 512 bytes까지이며 긴 원문·값은 문서에 보존하고 발췌임을 표시한다.

Git 실행 호스트는 요청의 `HEAD`·축약 hash를 `git rev-parse --verify …^{commit}`으로 전체 commit ID로 먼저 확정한 뒤 그 ID로 log/diff를 조회한다. 응답에는 base/head·관찰한 HEAD·서버 조회 시각·truncated가 있고 명시적 고정 시 같은 값과 결과를 함께 저장한다. 조회 후 보기 선택자나 workspace를 바꾸더라도 앞선 결과의 출처를 새 선택으로 바꾸지 않는다. 공유 문서에는 로컬 경로·Git 인증정보를 넣지 않는다.

고정 unified diff는 [parse-diff 공식 소스](https://github.com/sergeyt/parse-diff)의 MIT **0.12.0**으로 해석한다. npm metadata의 갱신일은 2026-04-17, unpacked 크기는 34,232 bytes이며 runtime 의존성·engines 선언이 없다. 실제 Node22/Chromium과 현재 TypeScript 빌드로 호환성을 확인했으며 고지 원본은 `deploy/notices/parse-diff-LICENSE.txt`에 보존한다. 직접 diff parser를 추가하지 않고 WorkAnything은 공유 댓글·권한·출처·표시 한도를 맡는다. 입력 1MiB, 화면 100파일/3,000행 한도이며 바이너리·행 없는 메타데이터 변경은 오브젝트 의견으로 검토한다.

`anchor.kind:"git-line"`은 path·before/after·행·base/head·작성 당시 행 발췌를 담는다. 현재 작업 파일을 자동으로 열거나 코드를 실행하지 않는다. 작성자가 고정한 출처이지 변조 방지 attestation은 아니며, 서버는 작성자·권한과 저장 transaction을 검증한다. [JSON 두 계정 시험](evidence/2026-10-21-json-change-review.json)은 값 1→2 의견을 남긴 뒤 원문이 8로 바뀌어도 이전 기록을 보존하고 재선택·새 의견·개인 undo·권한 변경을 확인했다. [Git 실행 시험](evidence/2026-10-21-git-review.json)은 실제 두 commit·브랜치·README 추가 행·고정 hash와 다른 계정의 같은 댓글 조회를 검증했다. UI 원문과 CLI·백업은 같은 문서 계약을 사용한다.

## 장치별 편집 설정과 키보드

`workanything.device-preferences.v1`은 origin별 localStorage에 그리드·스냅·두 nudge 거리(0.1–1000px)·도구 고대비·전환 효과 감소만 저장한다. 저장 실패는 이번 실행에만 적용됐다고 표시하며 공유 문서·다른 참여자의 설정을 수정하지 않는다. 캔버스에 초점이 있을 때만 단축키를 적용하고 폼·본문·dialog·버튼의 기본 키 동작을 우선한다. 레이어 목록은 하나의 Tab 위치와 방향키/Home/End, Space 선택 전환, Enter 캔버스 이동을 제공한다. 본문 Escape는 편집 모드를 닫고 캔버스로 초점을 돌린다. nudge는 키를 놓을 때 undo 구간을 닫으며 잠긴 오브젝트를 이동하지 않는다.

[실제 편집 검증](evidence/2026-10-21-editing.json)은 두 계정의 포인터 이동/resize·카메라 pan/zoom·개인 undo·다중 선택·순서/숨김, 설정 reload/계정 격리와 한국어 접근성 트리·강제 색상 조건을 확인했다. [원본 화면](../screenshots/product-editing-2026-10-21/README.md)은 디자인 내용의 색을 바꾸지 않는 편집 도구 고대비를 보여준다. 물리 OS 스크린리더의 음성 출력과 전체 접근성 인증은 별도 범위다.

### 오프라인 목록 재확인과 레이어 키보드

앱의 프로젝트·캔버스·plugin type 목록은 origin/user별 장치 cache를 사용한다. `NETWORK_UNAVAILABLE`이면서 status0·실제 navigator.offline·확인된 cache가 모두 있을 때만 초기 배경 읽기의 일반 오류를 중립 안내로 바꾼다. 확인된 빈 plugin 목록도 cache이고, cache 없는 실패·401/403·명시적 사용자 쓰기 실패는 숨기지 않는다. 온라인이 되면 목록과 권한을 다시 읽고 해당 배경 오류만 정리한다. 사용자 쓰기 실패를 성공으로 바꾸거나 자동 재시도하지 않는다.

레이어 listbox는 한 개 Tab stop, Arrow/Home/End 초점 이동, Space 다중 선택, Enter 캔버스 초점을 제공한다. 목록 키는 canvas nudge로 전파하지 않는다. [실제2개 회귀6.0초](evidence/2026-10-21-navigation.json)는 실제 offline reload·쓰기 실패 보존·logout401과 이전 WebSocket close를1200ms 지연한 뒤 새 연결의 문서 수신/online 유지, 목록 키보드의 서버 revision·geometry 불변을 확인했다. 재연결의 옛 소켓 callback guard는 공통 DocumentSession이 책임진다.


## Paint·Shader의 공유 원문과 파생 화면 — 2026-10-21

Paint의 stop/mesh point/Shader uniform·effect는 안정된 ID별 공유 Y.Map 경로를 편집하고 개인 undo를 적용한다. Linear length·center, Radial rx/ry·rotation은 percent 기하이며 CSS 배경과 SVG path가 같은 공통 SVG 계산을 쓴다. Angular·쌍선형 Mesh·유한 GLSL은 하나의 장치별 OffscreenCanvas Worker가 처리한다. 실시간 frame·time·pointer·프로그램 캐시는 공유하지 않는다. [계약과 원본 비교](../features/shaders.md), [실제 두 사용자·인증 첨부·native/web 검증](evidence/2026-10-21-effects.json)을 구분해 기록했다.

Shader 콘텐츠 효과를 명시 저장하면 현재 적용된 frame fingerprint를 기다리고 폰트/이미지를 포함해 전체 width×height 내부 PNG를 자체 첨부로 고정한다. 원문·실제 상속 theme·variable/font·자식이 바뀌면 이전 캡처로 표시한다. 원본 instance의 캡처를 다른 instance에 상속하지 않는다. export는 고정 PNG를 사용할 때 baked style/자식을 다시 합성하지 않으며, 고급 fill은 time0·중심 pointer의 유한 이미지로 출력한다. 경계 밖 shadow·임의 backdrop/SDF·Pen SkSL 호환은 포함하지 않는다.

최종 2/2 실행은 실행 중 소스 변경이 없었다. 기본 effect style 비교는 실제 macOS arm64/Electron과 web Chromium으로 제한하며, 전체 디자인/OS renderer 동등성 항목을 이 결과만으로 완료하지 않는다.


## Layout 파생 좌표와 선택 출력 — 2026-10-21

공유 x/y/width/height와 layout 입력을 저장하고 Hug/Fill/flow 좌표는 화면·HTML·raster에서 같은 resolver로 계산한다. 렌더 결과를 문서에 다시 쓰지 않으므로 화면을 연 것만으로 revision이나 undo stack이 바뀌지 않는다. 명시하지 않은 방향은 자유 배치이며 clip-only 설정은 자식의 원문 좌표를 바꾸지 않는다. 분산 정렬의 부족한 공간은 음수 gap을 만들지 않는다.

[실제 두 사용자 geometry·개인 undo와 파일 출력](evidence/2026-10-21-layout-raster.json)에 원래 3실패와 수정 뒤 3통과를 기록했다. 선택된 child도 전체 scene에서 파생한 크기/상속 theme를 사용하고, 시각 root에서 metadata를 제외해 개별 ZIP/PDF의 빈 파일을 막는다. 원본 JSON/Bundle과 의존성은 유지한다. 범용 CSS wrap/grid나 회전/그림자의 visual bounds 확대는 현재 제한된 Layout/model-box export 계약과 구분한다.


공통 파생 트리를 읽는 경계는 `resolvedConnectorChildren`을 사용한다. `plugin:*`의 같은 이름 `design`, `importStyle`, `__resolvedChildren`은 확장의 literal payload이며 core 디자인/CSS/트리로 재해석하지 않는다. 배열과 CanvasObject 형상·유한 geometry를 확인하고, opaque 값과 공유 문서는 변경하지 않는다. 선택 export·HTML walk·정적 paint·효과 fingerprint가 같은 경계를 쓴다. 이 경계의 문자열/가짜 child array·CSS·실제 HTML box·원문 불변 단위 회귀를 포함해 검증했다.

래스터 작업은 첫 async 작업 전에 문서 사본을 고정하며 같은 작업의 개별 파일에서 새 revision을 섞지 않는다. 한 변 16384px, 전체 pixel 합계 4000만, 개별 파일/PDF 페이지 최대64개와 누적 encoded64MiB·최종 PDF64MiB를 적용한다. 초과하면 부분 다운로드를 반환하지 않는다. 브라우저 인코더의 자동 축소는 끄고 ceil(width×scale) 치수를 명시한다. 생성한 파일의 다운로드 요청과 사용자의 실제 저장 완료는 구분하며, 최근 생성 결과 한 개의 Blob URL을 직접 다시 선택할 수 있다. 교체/창 닫기 때 URL을 해제한다. 실제 파일/동시 변경·상한의 후속 결과는 [래스터 근거](evidence/2026-10-21-layout-raster.json)에서 추적한다.

## 결정·작업 보드와 시작 템플릿

공통 `workanything.review.v1`은 결정 이유의 Y.Text, 담당 사용자 ID, 관련 오브젝트 ID 집합, 명시적으로 검토한 문서 revision, 상태·결정 사용자/시각, 선택지와 사용자별 투표를 저장한다. 보드 카드는 같은 문서의 결정 오브젝트를 참조할 수 있고 담당자·열 이동을 필드별로 합친다. 표시 이름이 바뀌어도 참조는 stable ID를 사용한다. 현재 문서 버전을 기록하는 버튼은 외부 소스나 사람이 실제로 읽었다는 자동 인증이 아니다.

기능 검토 템플릿은 보드·JSON Schema·결정, API 설계는 OpenAPI·명시적 요청·결정, 버그 재현은 보드·기대/실제 표·결정을 하나의 section에 생성한다. 초기 결정은 두 원본 자식을 참조하며 이후 원문/필드/투표는 공통 문서 명령과 권한·undo를 사용한다. 빈 계약/작업의 시작 틀이며 임의 서비스의 완성된 명세·요청 실행 결과를 넣지 않는다.

[실제 두 브라우저 경로](evidence/2026-10-21-decisions-templates.json)는 총8.9초에 통과했다. 이유·담당자·관련 frame·검토 revision·상태/행위자·두 사용자 투표, 카드의 결정 참조·담당자·동료의 열 이동과 reload를 실제 GUI/API로 확인했다. 세 템플릿 각각 초기 원문·부모/자식 종류·관련 원본 ID를 확인하고 동료가 수정한 본문이 작성자의 재열기 뒤에도 보존됐다. binary/생산 웹을 고정하고 소스 변경0·개인 fixture 삭제를 확인한 macOS arm64/Chromium 결과이며 [화면과 assertion 요약](../screenshots/product-decisions-2026-10-21/README.md)을 함께 보존한다.

### 가져온 결정의 현재 연결과 과거 기록

문서 복사의 현재 `workanything.review.v1.relatedIds` map key는 대상이 복사 집합에 있으면 새 ID로 바꾸고, 집합 밖 ID는 그대로 보존한다. connector fromId/toId도 현재 연결이다. 과거 댓글의 imported anchor.targetId·이전/이후 값·sourceRevision은 당시 기록이므로 재작성하지 않는다. 공식 review의 외부 작성자·투표는 기존 `normalizeImportedReviews`가 미검증 imported 기록으로 보관하고 활성 comments/votes와 구분한다. 이 예약 namespace 처리는 오브젝트 종류가 plugin이어도 적용하며, 다른 namespace의 plugin review·알 수 없는 payload는 해석하지 않는다.

[실제 JSON 가져오기 후속1경로](evidence/2026-10-21-portable-review-followup.json)는 두 계정의 현재 참조·connector 새 ID와 과거 원문·opaque plugin 보존을 실제 GUI/API로 검증했다. [원본 화면/실패 원인](../screenshots/product-decisions-2026-10-21/README.md#문서-가져오기의-현재-연결과거-의견-후속), [사전 RED 단위](evidence/2026-10-21-portable-review-red.log)를 보존한다. ZIP·전체 라이브러리 의존성의 왕복은 기존 별도 검증과 구분한다.

## 기본 캔버스 표현 — 펜·도형·연결선

펜 도구는 브라우저의 native pointer/coalesced event에서 받은 world 좌표를 한 획 최대2,048점으로 보존한다. 드래프트는 해당 기기에만 표시하며 포인터를 놓을 때 공통 `path` 오브젝트 하나를 생성한다. Escape·포인터 취소·창 초점 상실은 미적용 드래프트를 버린다. 단일 tap은 같은 두 점과 round cap으로 표현한다. 압력·기울기·손떨림 보정이나 곡선 fitting을 지원한다고 표시하지 않는다. 원문에는 `workanything.freehand.v1`과 실제 점·stroke를 저장하며 개인 undo의 단위는 한 획이다.

일반 도형의 사각형/타원 선택은 공유 속성이며 도형 본문과 연결선 레이블은 기존 Y.Text로 공동 편집한다. 연결선은 양 끝 오브젝트의 현재 파생 world 기하를 조회해 그리며, 가운데 레이블은 화면에서 최대500 UTF-16 단위·6줄을 표시하고 원문은 문서에 보존한다. 원본/인스턴스의 파생 자식은 `resolvedConnectorChildren` 경계로만 순회한다. 연결선 endpoint나 원본이 변경되면 표시 위치를 다시 계산하며 고정된 연결선 bbox를 원본 관계로 오해하지 않는다.

이미지·동영상의 URL은 명시적 원본 링크로 열 수 있다. 재생/일시 정지/오류·실제 재생 시간은 각 기기의 상태이며 문서나 다른 참여자의 플레이어를 자동 조작하지 않는다. localhost 링크는 참여자마다 다른 기기를 가리킨다는 안내를 제공한다. 외부 원본의 접근 가능 여부·CORS·로그인·삭제까지 보장하지 않으며, 서버 첨부는 공통 프로젝트 ACL 경로를 사용한다.

읽기 전용으로 비교한 소스는 FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9`의 `crates/ui-egui/src/canvas.rs` 포인터 Down/Move/Up 전달, Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab`의 `crates/desigma-app/src/canvas/interact.rs`·`canvas/create.rs` 획 입력/commit과 `crates/desigma-doc/src/board.rs` 연결선 레이블, OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd`의 `crates/op-editor-core/src/tool.rs` 도구 종류다. 외부 소스·smoothing 알고리즘을 복사하지 않았다. WorkAnything은 native 입력과 기존 공통 경로 모델을 통합하고 좌표·commit·권한·개인 undo 경계를 맡는다.

[실제3개 브라우저 경로](evidence/2026-10-21-figjam-basics.json)는 고정 생산 웹·서버·두 계정에서 통과했다. native pointer25점·release 전 미적용·다른 앱 round-cap 경로·획 undo/redo의 상대 포스트잇 보존·Escape 취소·단일 tap, 타원/사각형 본문과 연결선 레이블·endpoint 이동, flow/sequence/state SVG와 구문 오류/복구, 이모지/의견·링크 PNG/MP4의 decode·실제 기기별 재생 상태·404를 검사했다. [원본 캡처와 assertion](../screenshots/product-figjam-2026-10-21/README.md)은 처음 발견한 도구 겹침과 수정 뒤 생산 빌드 결과를 구분한다.

[벡터 후속1개 실제 경로](evidence/2026-10-21-vectors.json)는 UI에서 만든5점 다각형의 닫힘 토글, 두 계정의 독립 in/out offset 동시 변경, 양쪽 SVG cubic 제어 좌표·native 경로 길이, 점 추가/상대 삭제 뒤 stable ID·제어값과 reload 보존을 확인했다. [화면과 제한](../screenshots/product-vectors-2026-10-21/README.md)을 보존하며 boolean/path topology나 SVG 원래 arc parameter 편집을 지원한다고 표시하지 않는다. 두 실행 모두 추적 소스 변경0·private fixture 삭제를 확인했다.


## 잘못된 디자인 값의 표시와 복구 — 2026-10-21

`designValidation.ts`는 오프라인·낙관 편집에도 쓰는 동기식 표시 경계이며, 범용 JSON Schema 엔진이나 서버 migration이 아니다. 알려진 디자인 필드의 record/collection·유한 숫자·문자열 형태, binding과 instance override 경로·URI를 검사한다. source를 고치거나 삭제하지 않고 잘못된 디자인은 기본 색/본문과 경로별 경고로 표시한다. 불량 instance override는 적용하지 않고 연결된 원본을 표시하며, Inspector의 JSON 데이터로 복구한다. 모르는 필드는 원형을 보존한다.

`constructor`·`prototype`·`__proto__` 속성 경로와 깨진 URI는 전체 앱 예외가 아닌 복구 가능한 경고다. opaque sourcePath dictionary는 private null-prototype map을 사용한다. 원래 문서·라이브러리·정상 override를 변환하지 않는다. 실제 사전 재현한 binding/instance field·URI·null legacy override의 4실패와 수정 뒤 단위 84통과를 구분하며, 두 앱/CLI 실행은 별도 후속 근거로 기록한다.

JSON 복구 초안은 다른 오브젝트의 변경으로 지우지 않는다. 같은 데이터가 원격으로 달라졌으면 초안을 남기고 전체 JSON 적용을 막으며, 최신 값을 명시적으로 불러온 뒤 재편집한다. 권한과 개인 undo는 공통 DocumentSession을 사용한다. 원문은 계속 JSON/CRDT/Bundle에 남고, HTML 출력은 기본 표시와 경고를 전달한다.

[실제 두 앱·CLI 복구 검증](evidence/2026-10-21-design-recovery.json)은 1개 경로를 통과했고 실행 중 source 변화가 없었다. 잘못된 원문을 서버에서 읽어 확인하고, 개인 undo/redo와 상대 위치·미래 필드 보존, 다른 데이터 변경 시 초안 유지와 같은 데이터 충돌의 적용 차단을 검사했다. [원본 화면과 최초 QA 배치 결함](../screenshots/product-recovery-2026-10-21/README.md)은 후속 스타일 수리 검증과 구분한다.

후속 고정 빌드의 recovery case는 양쪽 앱의 경고 bbox가 Inspector 안에 놓이는지까지 3.8초에 재통과했다. [수정 뒤 캡처](../screenshots/product-recovery-2026-10-21/design-invalid-owner-inflow.png)와 이전 캡처를 함께 보존했으며, 같은 run의 별도 native 색 표기 fixture 실패를 복구 성공으로 대체하지 않았다.


## 대규모 표시와 native/web 대표 모델 — 2026-10-21 실제 검증

[측정과 원문 근거](evidence/2026-10-21-render-performance.json)는 5,000개·실제 두 계정에서 화면 밖 root/하위 frame의 파생 렌더를 제외하고 VM/GPU 중단·복원을 확인한다. scene index 재사용·memo와1회 viewport 측정은 공유 원문을 바꾸지 않는다. overflow·회전·typed shadow/blur를 bounds에 포함하고, 후처리 texture와 미해석 imported 효과는 보수적으로 유지한다. 선택 외곽은 남기되 비활성 본문을 일시 중단하고, 현재 편집 중인 CM/포커스와 선택 request의 개인 초안은 보존한다. 실제 CM identity·cursor/scroll·CDP 한글 조합 중 상대 Y.Text도 확인했다.

같은 macOS 앱/웹의 대표14모델(shape/path/text/flex/component instance override/theme/linear/radial/angular/mesh/shader/multiplefill·3stroke align·opacity/blend/shadow/blur)은 실제 x/y/크기·authored style과 요소 PNG를 비교했다. 반 픽셀 computed outlineOffset과 capture 색상 프로필 차이를 명시하며 byte identity로 확대하지 않는다. CPU 누적 초·JS heap·working set·RAF cadence·유한 GPU 작업 비용을 각각 [성능 해석](../features/smooth-performance.md#실제-제품-측정-결과)에 기록했다. 이전 [효과 native의 바깥 stroke/shadow 합성 비교](evidence/2026-10-21-effects.json)와 함께 보며 새 node crop을 외부 visual bounds 전체 검사로 대체하지 않는다.

픽셀/좌표 검증과 종료를 구분한다. 실제 정상 SDK exit0/stdio close315ms를 확인했으나 will/quit 이후12초 PID 지연의 과거 실패도 보존했다. 현재 원인 미확정인 자동화 종료의 한계를 모든 사용자/플랫폼 종료 성공으로 일반화하지 않는다.


후속 [낮은 배율/편집 상태](evidence/2026-10-21-render-performance.json)는 실제 wheel15%→100%·CM DOM/원문/선택/포커스와 기존 visible줄·개인 요청 초안 보존을 통과했다. CM의 가상gap 재측정으로 rawscroll24px/선택viewport7.2px 보정이 있었고 같은 숫자라고 숨기지 않았다. 별도 [Script 전환 회귀](evidence/2026-10-21-scripts.json)는 서버 자식3개/좌표를 먼저 확인하고 새UUID의 양쪽visible DOM을 기다린뒤 전환전후bbox402/288/116/76을 일치시켰다. lazy Suspense의숨겨진옛DOM을즉시측정하던 실패를 수정한 검사이며 제품기하/culling원문 변경은 없다.

### 기본 Angular와 GPU 활성 문서의 종료 후속

[기본값·0도·±360도 GPU 회귀와 정상 종료 3회](evidence/2026-10-21-desktop-gpu-quit.json)는 기본 각도를 바꾸지 않은 고정 release 패키지 `9d316b88`의 실제 결과다. `angularShader.ts`가 Worker에 전달할 float literal을 생성하며 정수 중심·반경과 음수 회전을 포함한다. 공유 Paint 원문·Y.Map/undo 계약은 변경하지 않는다. [수리 전 GLSL 오류](evidence/2026-10-21-angular-glsl-red.json)와 이후 입력별 실제 RGBA를 함께 보존했다.

시간 fill·내용 효과·Mesh와 네 Angular를 연 뒤 renderer CDP만 분리했다. 독립 로그인한 참여자가 같은 native client의 새 문서 revision 적용을 관측한 다음 정상 AppKit 종료를 요청했다. exit0/stdio close는 861/270/371ms였고 앱·Rust 자식·owner record가 정리됐다. main Node inspector·제품 종료 hook·강제 종료를 성공 조건에 사용하지 않았다. 이 고정 snapshot 이후의 native host 통합과 이전 SDK 간헐 종료 지연의 원인 해결은 별도다.
