# 공통 오브젝트 모델과 플러그인·실행 확장 조사

조사일: **2026-10-21, Asia/Seoul**. 상태: **자료 조사와 비교를 바탕으로 한 검토안**. 제품 코드·SDK·스키마를 구현하거나 확정한 문서가 아니다.

## 조사 결과

터미널·DB 뷰어를 플러그인으로 추가하려면 **공유되는 오브젝트 데이터, 캔버스 표시·입력, 실제 실행 호스트**를 구분하는 구조를 검토하는 것이 적합하다. 플러그인 모듈을 실행할 수 있다는 사실만으로 새로운 오브젝트의 저장·협업·입력·내보내기를 지원하는 것은 아니다.

클론한 레퍼런스 중 **FigCraft의 WASM widget**이 커스텀 오브젝트에 가장 직접적인 구현 참고점이다. 기존 Frame과 기본 도형을 조합하고 공통 명령·undo를 사용하는 경로가 있다. **Desigma의 브라우저 패널 plugin**은 UI와 문서 변경의 bridge를 참고할 수 있다. **OpenPencil의 문서·명령·preview host 분리**는 실행 상태 경계를 참고할 수 있다. 세 프로젝트 어디에서도 이번 조사 범위 안에서 실제 터미널·DB 뷰어를 설치하는 완성된 오브젝트 SDK는 확인하지 못했다. 아래에 각각의 확인 범위와 근거를 기록한다.

현재 유력한 **검토 방향**은 공통 오브젝트 envelope와 등록형 타입 계약을 두고, 가벼운 위젯은 기본 도형 조합으로, 터미널·DB 같은 기능은 전용 뷰와 별도 실행 capability로 제공하는 방식이다. 이는 채택 결정이 아니라 후속 실험에서 비교할 가설이다.

## 1. 범위와 확인 수준

| 로컬 checkout | 조사한 고정 commit | 주로 읽은 범위 |
| --- | --- | --- |
| [FigCraft](../../reference/figcraft/) | `594dc8c6cf50a03b6d88abce877794f286f759b9` | doc·format·engine·plugin·collab·widget 예제·서버 directory |
| [Desigma](../../reference/desigma/) | `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | doc·engine·app plugins·render·export·MCP |
| [OpenPencil](../../reference/openpencil/) | `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | editor core/UI·preview·MCP script·collab |
| [Jian 서브모듈](../../reference/openpencil/vendor/jian/) | `338c0ba7356bef76b0cce670d49742ed456df63c` | node schema·action registry·logic provider |

`task refs:verify`로 세 checkout의 commit·origin·clean·서브모듈이 [lock](../../reference/sources.lock.json)과 일치함을 확인했다. 레퍼런스 파일은 수정하지 않았으며 의존성 설치·빌드·테스트 실행·앱 실행을 하지 않았다. 테스트는 존재하는 **테스트 소스**만 읽었다. 완전한 런타임 동작·성능·보안·다인 협업 검증 결과는 없다.

추가 자료는 tldraw, BlockSuite, VS Code, Extism, xterm.js, portable-pty, SQLx의 공식 문서다. 웹 자료는 조사일에 읽은 내용이며 로컬 commit에 고정된 증거와 구분한다. 여기서 제품에 복사한 제3자 구현 코드는 없다.

## 2. 레퍼런스 비교

| 비교 축 | FigCraft | Desigma | OpenPencil / Jian |
| --- | --- | --- | --- |
| 공통 모델 | `Node` + 닫힌 `NodeKind` + 문자열 맵 `plugin_data` | `Node` + 닫힌 `NodeKind`, 보드 타입 다수 | `PenNodeBase` + 닫힌 `PenNode` enum |
| 실제 확장 | WASM command·panel·API 3 widget | schema 2 HTML browser panel | Rust action registry·제작용 QuickJS script; 범용 object SDK는 미확인 |
| 캔버스에 남는 것 | widget Frame + 상태 문자열 + 기본 도형 subtree | plugin이 삽입한 SVG에서 변환한 기본 노드 | 기존 enum의 typed node |
| 새로운 renderer 등록 | widget은 기존 primitive renderer 재사용 | 상주 renderer 등록 경로는 미확인 | 기존 node·layout·property UI·export의 정적 분기 |
| 입력 범위 | widget named click target | 브라우저 패널 안의 UI 입력 | 기존 editor/preview 입력 |
| 협업 제약 | `plugin_data` 맵 전체가 property LWW 전송 단위 | 조사한 범위에서 실시간 협업 구현 근거 없음 | M1 노드 종류·필드 allowlist, guest 연결 상태 제약 |
| 확장 미설치 | 기존 기본 도형 모습은 문서에 남음 | SVG 삽입 후 결과는 plugin과 독립된 기본 노드 | unknown node 타입·payload 보존 경로 추가 설계 필요 |
| 터미널·DB 적용 | 선언형 표시 참고; PTY·DB capability 추가 필요 | 패널 bridge 참고; 새 document object·runtime 계약 필요 | 문서/host 분리 참고; 새 타입·동기화·runtime 계약 필요 |

이 표는 아래 소스 관찰의 요약이다. “미확인”은 정해진 소스 범위에서 근거를 찾지 못했다는 뜻이며, 외부 코드·다른 버전까지 기능 부재를 증명하지 않는다.

## 3. FigCraft — 기본 도형을 재구성하는 WASM widget

### 공통 모델과 저장

`Node`는 ID·부모/자식·transform·치수·표시·잠금·paint·layout 등을 공통으로 가진다. 타입별 데이터는 `NodeKind`로 구분한다. `plugin_data`는 **`BTreeMap<String, String>`**이며 widget JSON도 문자열로 보관한다. `flatten`은 기존 필드와 enum을 합치는 용도다. 알 수 없는 node 타입이나 임의 추가 필드를 원문 그대로 보존하는 catchall 계약으로 볼 수 없다. 파일 loader도 버전을 검사한 뒤 typed deserialize·구조 검사를 수행한다. [Node 모델](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/doc/src/node.rs#L404-L520), [닫힌 NodeKind](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/doc/src/node.rs#L65-L126), [파일 로더](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/format/src/lib.rs#L312-L328).

### 실제 widget 경로

API 3 manifest의 `widget`을 사용한다. `widget.insert`가 callback을 호출하고 결과를 Frame과 primitive children으로 만든다. 루트의 `figcraft.widget` 키는 plugin ID, `figcraft.widget.state`는 상태 JSON, 자식의 `figcraft.widget.target`은 클릭 target을 나타낸다. 내부 레이어는 locked이고 루트 Frame은 일반 캔버스 오브젝트처럼 이동한다. [manifest](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/plugin/src/manifest.rs#L8-L94), [widget 식별·입력](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/widgets.rs#L23-L67).

각 callback은 새 WASM instance에 현재 문서 state와 event를 전달한다. 반환된 `WidgetRender`를 검사한 뒤 기존 children을 삭제하고 새 subtree를 만든다. 영속 상태를 WASM 메모리에만 두지 않고 문서에 남기는 점, callback 변경을 공통 engine에 전달하는 점이 참고된다. [callback·subtree 생성](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/widgets.rs#L92-L173), [counter 예제](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/plugins/examples/counter/src/lib.rs#L19-L42).

Plugin이 일반 문서 command를 호출하면 policy 검사 후 `Session::execute`를 사용한다. Callback은 `grouped` undo 단위로 처리하고 실패 rollback과 live 전송 hold 경로가 있다. Widget 자신을 다시 그리는 권한과 일반 문서 command의 read/write 권한은 다르며, 문서 view-only 검사는 별도로 있다. CLI/MCP의 headless session에서는 plugin을 import해야 한다는 문서 계약도 있다. [policy·공통 command](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/plugins.rs#L95-L194), [callback grouped](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/plugins.rs#L442-L460), [undo·live 묶음](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/lib.rs#L1270-L1326), [headless 계약](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/docs/plugins.md#L120-L141).

### 터미널·DB에 그대로 사용할 수 없는 이유

Widget 출력은 Frame/Text/Rectangle/Ellipse/Image로 제한된다. 상태 16 KiB, child 256개, 깊이 16 등 제한이 있고 입력은 named click target이다. 조사한 host API에는 PTY·process·DB·일반 network와 keyboard/IME/scroll surface가 없다. Sandbox는 등록된 `figcraft` import만 허용하며 WASI도 제공하지 않는다. 작은 결과 표나 터미널 모양의 snapshot은 표현할 수 있겠지만 **실제 셸·live DB 연결에는 새로운 실행·입력 계약이 필요하다**는 판단이다. [widget 출력과 제한](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/plugin/src/widget.rs#L11-L145), [host API](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/plugin/src/sandbox.rs#L1-L60), [미등록 import 거절](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/plugin/src/sandbox.rs#L254-L290).

### 협업과 버전의 빈틈

Live sync는 **`plugin_data` 맵 전체**를 하나의 `Prop::PluginData` 값으로 전송하고 서버 순서의 property LWW를 사용한다. 두 사용자의 counter 증가를 합산 보존하는 CRDT counter가 아니다. 같은 widget의 상태와 재생성된 children을 동시에 바꿀 때의 일치성도 실험이 필요하다. Branch three-way merge의 keyed-map 처리를 live 경로와 혼동하면 안 된다. [전체 맵 Set](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/collab/src/diff.rs#L23-L48), [property 모델](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/collab/src/change.rs#L86-L180), [협업 계약](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/collab/src/lib.rs#L6-L19).

Undo·파일 round-trip·plugin 미설치 시 모습 보존 등의 테스트 소스가 있고, widget sync 테스트는 단일 client 변경을 server에 전달해 결과를 검사한다. 두 사용자의 동시 수정·offline 병합·권한 회수·서버 복구까지 검증한 증거로 확대하지 않는다. Widget 문서 경로에서는 plugin 버전 pin과 state migration hook도 확인하지 못했다. [기존 테스트 소스](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/widgets_tests.rs#L153-L212), [미설치·실패 처리 테스트 소스](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/widgets_tests.rs#L265-L295), [단일 client sync 테스트 소스](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/crates/engine/src/widgets_tests.rs#L344-L360).

Plugin directory를 자체 서버에서 제공하는 코드·문서도 있다. Publish/unpublish는 operator key, 설치는 permission·SHA-256 확인 경로를 가진다. 자체 배포 참고점이지만 우리 계정·팀 ACL과 동일한 계약은 아니다. [directory 계약](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/docs/plugins.md#L143-L167), [서버 구현](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/apps/figcraft-server/src/directory.rs#L215-L263).

## 4. Desigma — 브라우저 패널에서 SVG를 삽입하는 plugin

`Node`와 `NodeKind`에는 Sticky·Connector·Table·TableCell·CodeBlock 같은 보드 모델이 있다. 하지만 범용 extension ID·schema version·opaque plugin payload 필드는 확인되지 않는다. `Unknown { type_name }`는 importer의 fallback이며 원본 node payload를 담지 않는다. 알 수 없는 native enum을 무손실로 저장하는 구조도 아니다. [공통 Node](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/node.rs#L5-L140), [NodeKind](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/node.rs#L228-L290).

내장 Table은 열 너비·행 높이와 텍스트 셀 자식으로 구성된다. **DB 연결이 있는 테이블 뷰어와는 다르다.** CodeBlock도 텍스트·언어·표시 속성의 모델이며 실행 환경이라는 근거는 없다. [Table 모델](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/board_blocks.rs#L191-L207), [CodeBlock 모델](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/code.rs#L123-L140).

실제 plugin manifest·설치·실행 코드는 존재한다. Schema 2는 HTML/CSS/JS panel이고 지원 permission은 `document:insert-svg`, `storage:local`이다. Runtime은 fresh loopback origin·session token을 만들며 SVG 삽입 요청의 Host·Origin·token·권한을 검사한다. Browser UI를 실행하는 기능과 canvas renderer를 등록하는 기능은 구분해야 한다. 일반 JavaScript 전체가 격리된 sandbox라는 보장도 아니다. [manifest 검증](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/plugins/store.rs#L150-L185), [runtime 시작](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/plugins/runtime.rs#L20-L74), [삽입 요청 검사](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/plugins/runtime.rs#L166-L218).

`storage:local`은 manifest가 허용하는 permission 이름이다. 확인한 host API에는 별도 KV 저장 endpoint가 없고, README는 fresh origin을 사용하는 패널의 즐겨찾기를 해당 브라우저 세션 범위로 설명한다. 영속적인 host 설정·비밀 저장소를 제공하는 것으로 해석하지 않는다. [manifest permission](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/plugins/store.rs#L181-L183), [패널 수명 설명](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/README.md#L288-L292).

`insert_plugin_svg → clipboard::place_svg → Tx + Command::Insert`가 결과를 기본 벡터 노드로 만든다. Plugin renderer가 문서의 상주 오브젝트로 남는 경로는 아니다. 새 내장 node를 추가하려면 모델, 생성 도구, 입력, 속성 UI, render lowering, geometry, export의 정적 분기를 연결해야 한다. [SVG 삽입](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/clipboard.rs#L43-L61), [보드 렌더 분기](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-render/src/board.rs#L206-L264).

공통 `Command`와 inverse, GUI 독립 `Edit/Tx`는 참고할 만하다. `Tx::commit`은 변화와 연결된 파생 변경을 undo step으로 모은다. 다만 `Command::Batch` 자체를 원자적 rollback으로 일반화하면 안 된다. MCP도 별도 파일 session을 사용하며 열린 desktop과 실시간 연결하는 구현으로 확인되지 않았다. [History·Batch](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/history.rs#L74-L199), [Tx](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-engine/src/edit.rs#L68-L121), [MCP session](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-mcp/src/server.rs#L142-L201).

현재 installer는 특정 GitHub plugin repository와 token 경로를 사용한다. 우리 앱에는 운영자 소유 배포 위치를 지원하는 별도 계약이 필요하다. 조사한 Rust·manifest 범위에서 PTY·DB connector·실시간 협업 구현 근거는 찾지 못했으며, README도 협업을 gap으로 적고 보드 투표는 single-user로 설명한다. [설치 저장소 경로](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-app/src/plugins/store.rs#L52-L101), [투표 범위](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/crates/desigma-doc/src/session.rs#L98-L106), [README의 상태와 plugin 설명](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/README.md#L272-L292).

## 5. OpenPencil / Jian — typed 문서·명령과 실행 host의 분리

Jian의 `PenNode`는 `type`으로 구분하는 닫힌 enum이고 `PenNodeBase`를 공통으로 쓴다. `Custom/Plugin/Unknown` node는 확인되지 않는다. OpenPencil의 `PenNodeExt`는 노드 공통 접근을 통일하지만, `PatchNodeData`는 수정한 JSON을 다시 `PenNode`로 역직렬화한다. 임의 plugin payload를 보존하는 등록형 저장소와는 다르다. [Jian node](https://github.com/ZSeven-W/jian/blob/338c0ba7356bef76b0cce670d49742ed456df63c/crates/jian-ops-schema/src/node/mod.rs#L57-L85), [공통 base](https://github.com/ZSeven-W/jian/blob/338c0ba7356bef76b0cce670d49742ed456df63c/crates/jian-ops-schema/src/node/base.rs#L37-L90), [공통 node API](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-editor-core/src/pen_node_ext.rs#L29-L91), [typed patch 경계](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-editor-core/src/command_node/state_ops.rs#L147-L176).

렌더링은 canonical 문서를 layout·paint scene으로 변환하며 property UI·SVG export도 concrete type 분기를 가진다. Preview는 원본을 복제해 runtime에 전달하고 host가 실행 상태를 소유한다. 문서와 실행 세션을 분리하는 이 경계가 터미널·DB에도 참고된다. [render adapter](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-pen-loader/src/layout_scene.rs#L58-L95), [property UI](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-editor-ui/src/widgets/property_panel_snapshot/node_props.rs#L29-L68), [SVG export](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-editor-ui/src/svg_export.rs#L315-L345), [preview host](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-preview-core/src/lib.rs#L1-L46).

확장처럼 보이는 다른 기능도 실제 지원 범위를 구분해야 한다.

- `ActionRegistry`는 이름과 Rust action factory를 연결한다. 새 object의 schema/render/input/export를 모두 등록하는 SDK는 아니다. [action registry](https://github.com/ZSeven-W/jian/blob/338c0ba7356bef76b0cce670d49742ed456df63c/crates/jian-core/src/action/registry.rs#L1-L41).
- MCP QuickJS는 I/K/U 호출을 기존 batch program으로 기록하는 제작 스크립트다. 지속 PTY·DB·custom renderer runtime의 근거가 아니다. [제한과 recorder](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-mcp/src/script_runner.rs#L274-L351).
- `logicModules`와 WASM 관련 schema가 있지만 logic provider 구현은 미제공으로 명시되어 있고 `NullLogicProvider`만 확인했다. **스키마 필드 존재를 WASM plugin 실행 지원 완료로 해석하면 안 된다.** [예약된 logic provider](https://github.com/ZSeven-W/jian/blob/338c0ba7356bef76b0cce670d49742ed456df63c/crates/jian-core/src/logic/mod.rs#L1-L38).

협업도 저장 모델 전체를 자동 지원하지 않는다. M1 신규 node는 frame/group/rectangle/ellipse/line/polygon/path/text로 제한하고, state·bindings·events·lifecycle 등의 필드는 거부한다. Guest mutation에는 Active·role·pending 상태 조건이 있으며, 연결이 끊긴 guest가 자유롭게 편집한 후 병합하는 경로로 확인되지 않았다. [노드 allowlist](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-collab/src/diff_index.rs#L147-L158), [필드 제한](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-collab/src/diff_fields.rs#L74-L116), [guest mutation 조건](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-collab/src/guest.rs#L300-L319).

## 6. 외부 공식 자료에서 비교할 패턴

### tldraw — 공통 record와 타입별 ShapeUtil

`TLBaseShape` 공통 record에 위치·회전·순서·부모·잠금·opacity·`props/meta`를 두고, `ShapeUtil`이 geometry·표시·입력·resize 등을 담당한다. Validator와 migration도 타입 정의에 연결한다. **새 오브젝트를 타입 등록으로 확장하는 API 구성**의 직접적인 비교 사례다. [Shapes](https://tldraw.dev/sdk-features/shapes).

협업에서는 client의 shape 등록만으로 충분하지 않다. 공식 sync 문서는 server schema에도 custom props·migration을 넣는 경로와 양쪽 버전 호환 필요성을 설명한다. WorkAnything의 headless/server에도 데이터 계약이 있어야 한다는 조사 근거다. 이 웹 문서를 근거로 우리 offline·권한·복구 요구가 이미 해결됐다고 판단하지 않는다. [tldraw sync](https://tldraw.dev/docs/sync).

도입 조건은 별개다. 조사일의 SDK 라이선스 문서는 기본 development 사용과 production용 trial/commercial/hobby license key를 구분하며, key의 offline 검증도 설명한다. 항상 vendor 서버에 접속해야 한다고 해석하지 않지만, **벤더 발급 라이선스 의존 여부**는 우리 셀프호스팅 요구와 별도로 평가해야 한다. 이번에는 구조 참고용이며 SDK 채택을 제안하지 않는다. [공식 라이선스 안내](https://tldraw.dev/community/license).

### BlockSuite — schema·service·view 분리

Block spec을 schema, service, view로 나누고 동일 모델에 다른 view·widget 구성을 붙일 수 있다. Schema는 `flavour` 식별자·props·version·부모/자식 제약을 정의하고 협업 text 타입도 구분한다. **문서 정의와 UI를 분리하고 블록별 명령을 등록하는 패턴**이 참고된다. Embed block 등록 예제도 있다. [Block spec 구성과 등록](https://blocksuite.io/guide/working-with-block-tree), [Block schema](https://blocksuite.io/guide/block-schema).

Snapshot JSON과 CRDT의 바이너리 상태를 구분하는 문서도 있다. JSON payload 한 덩어리를 저장하는 것만으로 세밀한 동시 편집이 해결된다고 가정하지 않는 데 참고된다. 이 문서의 패턴 비교를 Rust 코어와의 포맷 호환성 검증 또는 제품 backend 검증으로 확대하지 않는다. [Data synchronization](https://blocksuite.io/guide/data-synchronization).

### VS Code — 문서 모델·webview·실행 host

Custom editor는 문서 모델과 webview를 구분하며 하나의 문서에 여러 view가 붙을 수 있다. View는 메시지로 변경을 요청하고 문서 변경·undo·저장과 연결한다. Extension host도 local·web·remote 실행 위치를 구분한다. **오브젝트가 화면에 보이는 위치와 명령·프로세스가 실제 실행되는 위치를 분리하는 사례**다. 캔버스나 다인 협업 엔진으로 직접 사용할 수 있다는 뜻은 아니다. [Custom editors](https://code.visualstudio.com/api/extension-guides/custom-editors), [Webview](https://code.visualstudio.com/api/extension-guides/webview), [Extension host](https://code.visualstudio.com/api/advanced-topics/extension-host).

### Extism — WASM과 명시적 host function

Host function은 plugin이 host의 기능을 호출하는 경계를 제공한다. Manifest는 module·memory·허용 network/file 범위 같은 runtime 설정을 표현한다. **문서와 실행 기능 사이의 capability broker**를 검토할 자료다. Extism 자체가 canvas UI, PTY, DB viewer, 권한 서버를 제공하는 것은 아니며 host 함수의 실제 동작과 권한은 제품이 책임져야 한다. [Host functions](https://extism.org/docs/concepts/host-functions/), [Manifest](https://extism.org/docs/concepts/manifest/), [Configuration](https://extism.org/docs/concepts/configuration/).

## 7. 공통 오브젝트 모델의 검토 항목

아래 이름은 비교용 개념이며 확정 schema·Rust 타입·API가 아니다. 기존 [프레임 모델](../design/frame-model.md)을 폐기하거나 node/frame을 같은 개념으로 확정하지 않는다. 포스트잇처럼 가벼운 요소와 내부 편집기를 가진 큰 frame 모두 공통 배치·관계·권한의 대상이 될 수 있어야 한다.

| 계층 | 계약 후보 | 분리하는 이유 |
| --- | --- | --- |
| 공통 object envelope | 안정된 ID, namespaced type ID, 부모, transform, 순서, 제목·표시·잠금 | 플러그인이 달라도 이동·선택·연결·권한·저장을 공통 처리 |
| 영속 콘텐츠 | 타입별 payload, 콘텐츠 schema version, asset·source 참조 | terminal과 DB의 내용을 디자인 도형 enum에 억지로 넣지 않음 |
| 타입 정의 | validator, 기본값, migration, 허용 명령, 병합 단위 | 새 타입의 저장·협업 의미를 server·CLI에서도 해석 |
| 표시·입력 adapter | renderer, geometry/hit test, focus·IME·scroll·clipboard, inspector | 캔버스 조작과 내부 조작의 충돌 방지 |
| 출력·fallback | 정적 preview, export, 접근성 표현, 미설치·버전 불일치 표시 | plugin 실행 없이도 문서와 산출물의 의미를 보존 |
| 일시 참여 상태 | 커서, selection, 편집 중 표시, 선택적 발표 상태 | 영속 이력과 분리하고 만료 |
| 실행 binding | runtime host ID, session handle, credential handle, local 설정 | PID·DB 연결·개인 비밀정보를 문서에서 분리 |

Plugin ID·package version, object type ID, payload schema version, host API version은 역할이 다르다. Package가 갱신됐다고 모든 문서를 자동 변환하거나, server가 임의 plugin 코드를 실행하도록 만드는 결정은 후속 검증 없이 내리지 않는다.

알 수 없는 타입은 원문 payload·type/schema·자산 참조와 가능한 snapshot을 보존하는 fallback을 검토한다. **보존할 수 있다는 것과 새 내용을 수정할 권한·validator가 있다는 것은 다르다.** 미설치 client는 이동·연결 등 공통 envelope 변경만 허용하고 내부 내용 편집은 막는 방식도 비교할 수 있다. Plugin 파일을 문서에서 자동 실행하는 동작은 필요하지 않다.

## 8. 확장 등록과 문서 변경의 경로

비교를 위한 구조 가설은 다음과 같다. WASM·JavaScript·native 중 어떤 런타임을 선택할지는 미정이다.

```mermaid
flowchart LR
    Package[확장 패키지] --> Types[타입·스키마·명령 등록]
    Package --> View[캔버스 표시·입력 adapter]
    View -->|문서 변경 요청| Core[공통 검증·권한·undo]
    CLI[CLI·agent] --> Core
    Types --> Core
    Core --> Doc[공유 오브젝트·자산 참조]
    Doc <--> Sync[셀프호스팅 동기화·저장]
    View -->|별도 실행 요청| Host[실행 host·capability 검사]
    Host --> PTY[PTY·shell]
    Host --> DB[DB 연결·질의]
    Host -->|선택한 결과 고정 요청| Core
```

등록 계약에서 확인할 것은 manifest·호환 host API·object type/schema·명령·view·export·필요 capability·자산·설치 위치다. 동일 확장을 client·server·headless에 반드시 같은 실행물로 설치할지, 데이터 정의와 view/runtime 패키지를 분리할지는 아직 결정하지 않는다. Server가 저장할 타입을 검증할 방법과 migration 정책은 어느 방식에서도 필요하다.

영속 수정은 desktop·plugin·CLI·agent 모두 같은 command path를 거치고 작성자·revision·idempotency·오류·undo 단위를 남기는 방향이 필요하다. Plugin이 GPU cache나 내부 state를 직접 바꾼 결과를 문서 원본으로 삼지 않는다. 렌더링 중 동기화를 다시 유발하지 않도록 문서 데이터와 파생 렌더 결과도 구분한다.

협업 payload를 opaque JSON 하나로만 두면 다른 필드의 변경도 전체 값 교체로 충돌할 수 있다. 문자열·맵·목록·부모 이동을 어떤 operation으로 변경할지 타입 계약에 연결해야 한다. CRDT 엔진을 선택했다는 사실만으로 plugin 전체 상태의 올바른 병합이 보장되지는 않는다.

## 9. 터미널 오브젝트에 적용해서 볼 것

| 구분 | 저장·공유 후보 | 실행·로컬에 둘 후보 |
| --- | --- | --- |
| 오브젝트 정의 | ID·제목·배치·논리적 runtime 참조·공개 shell profile 참조 | 실제 cwd·env·자격 증명·접속 설정 |
| 실행 중 | 허용된 사용자에게 상태·host·입력 담당자 표시 | PTY handle·PID·프로세스·I/O queue |
| 출력 | 명시적으로 고정한 transcript/screenshot의 자산 참조 | live byte stream·terminal screen buffer |
| 표시 선호 | 팀이 공유하기로 정한 설정만 | 개인 font·scroll·selection·local view 크기 |

웹 UI 후보를 선택할 경우 xterm.js는 표시·입력 계층의 비교 대상이고 Rust PTY host 후보로 portable-pty를 살펴볼 수 있다. portable-pty 문서는 shell spawn, read/write, resize를 위한 시스템 PTY 추상화를 제공한다. 각 OS의 Bash·Command Prompt·PowerShell 동작은 별도 검증이 필요하다. xterm.js 공식 flow control 문서도 빠른 출력에서 backpressure와 WebSocket 위의 별도 ACK 처리를 설명한다. **설치·실행·성능 검증은 하지 않았다.** [portable-pty](https://docs.rs/portable-pty/latest/portable_pty/), [xterm.js](https://xtermjs.org/), [flow control](https://xtermjs.org/docs/guides/flowcontrol/).

여러 사람이 같은 terminal을 볼 때 PTY는 한 실행 host에 남기고, 입력 담당자·관찰 권한·resize 권위·재접속 offset을 별도로 정해야 한다. 캔버스에서 terminal을 삭제하거나 undo한다고 shell 명령의 파일 변경이 되돌아가지는 않는다. 문서 복원 시 과거 shell 명령을 자동 재실행하는 것도 문서 복구와 구분해야 한다. 이는 자료에서 도출한 제품 설계 쟁점이다.

## 10. DB 테이블 뷰어에 적용해서 볼 것

| 구분 | 저장·공유 후보 | 실행·로컬에 둘 후보 |
| --- | --- | --- |
| view 정의 | 논리적 data source 참조, schema/table, 표시 열, 정렬·필터 | 실제 DSN·password·TLS/SSH 설정·개인 연결 권한 |
| 질의 실행 | 선택한 요청 정의와 관찰 시각·결과 revision | connection pool·query handle·취소·timeout |
| 결과 | 명시적으로 공유한 row snapshot·asset 참조 | live page cache·실행 중 row stream |
| 편집 | view 설정·설명·의견은 문서 mutation | 실제 SQL write·transaction은 별도 실행 작업 |

Table geometry와 DB connector는 별개다. Rust 실행 host 후보의 예로 SQLx `Any`는 compile된 driver 목록에서 runtime driver를 선택하는 API다. 모든 DB·dialect·타입·pagination·취소 기능이 자동 통일된다는 의미는 아니다. 지원 DB와 메타데이터·값 표현은 adapter별로 검토해야 한다. [SQLx Any 문서](https://docs.rs/sqlx/latest/sqlx/any/index.html).

초기 실험은 읽기 전용 조회·제한된 페이지·명시적 snapshot 공유로 비교할 수 있다. 같은 view 정의를 가진 두 참여자가 서로 다른 DB 권한이나 다른 시점의 데이터를 볼 수 있으므로 결과의 출처·시각·live/snapshot 상태를 표시해야 한다. 문서 viewer 권한을 DB 연결 권한으로 자동 확대하거나 DB 쓰기 결과를 문서 undo와 동일시하지 않는다. DB 쓰기 지원은 별도 제품 결정과 실행 계약이 필요하다.

## 11. 확장 방식의 선택지

| 방식 | 근거·장점 | 터미널·DB에 남는 과제 | 현재 평가 |
| --- | --- | --- | --- |
| 기본 도형 조합 widget | FigCraft: 공통 render/export와 정적 모습 재사용 | 키보드·IME·scroll·고빈도 stream·실행 capability | 카드·표시 widget의 유력한 참고 |
| 브라우저 panel + 문서 bridge | Desigma: HTML UI와 한정된 document command | 상주 object 저장·canvas 합성·focus·export·협업 | 도구 panel의 참고; 단독으로 요구 충족 안 됨 |
| 등록형 object + view + runtime capability | tldraw/BlockSuite의 타입·view 분리, VS Code/Extism host 패턴 | 우리 명령·동기화·unknown 보존·self-host 검증 필요 | 주요 검토 방향; SDK·런타임 미선정 |
| 매번 core enum에 내장 타입 추가 | 세 Rust 프로젝트의 기존 모델 | 외부 plugin이 새 타입을 추가하려면 core rebuild와 여러 분기 수정 | 기본 내장 모델에는 가능하나 확장 전략 전체로는 부족 |

WASM은 로직·변환·선언형 결과 생성의 선택지다. DOM이나 native terminal UI가 자동으로 생기는 기술은 아니다. Browser view는 풍부한 UI의 선택지이지만 clipboard·IME·캔버스 zoom/clip·snapshot·비활성화의 별도 계약이 필요하다. Native host는 PTY·DB 같은 시스템 자원을 담당할 수 있으나 plugin과의 versioned message/capability 경계가 필요하다. 어떤 조합이든 **플러그인 런타임 하나의 채택으로 전체 요구가 해결되지 않는다.**

## 12. 라이선스와 셀프호스팅 확인 범위

- FigCraft public Rust와 별도 plugin SDK workspace는 `MIT OR Apache-2.0` 선언이다. 브랜드·외부 자산은 별도 조건이 있다. [루트 manifest](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/Cargo.toml#L8-L13), [plugin SDK manifest](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/plugins/Cargo.toml#L8-L13), [NOTICE](https://github.com/storytold/figcraft/blob/594dc8c6cf50a03b6d88abce877794f286f759b9/NOTICE#L1-L22).
- Desigma workspace는 `MIT OR Apache-2.0` 선언이며 font·icon·plugin bundle은 별도 고지를 확인해야 한다. [Cargo manifest](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/Cargo.toml#L18-L22), [라이선스 구분](https://github.com/deepfounder-ai/desigma/blob/db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab/README.md#L298-L304).
- 조사한 OpenPencil/Jian public source의 root 선언은 MIT다. Private production auth·ticket issuance·prebuilt의 권리를 포괄하지 않는다. 자체 서버의 인증·권한·확장 배포·복구는 별도 확인 대상이다. [OpenPencil LICENSE](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/LICENSE), [Jian LICENSE](https://github.com/ZSeven-W/jian/blob/338c0ba7356bef76b0cce670d49742ed456df63c/LICENSE), [auth 경계](https://github.com/ZSeven-W/openpencil/blob/d155cd08c09cdb79f4c0a2c733dc5f9376765abd/crates/op-auth-bridge/README.md#L3-L15).

어느 프로젝트도 이번 조사에서 외부 SaaS 없이 설치·두 사용자 편집·저장·백업·복구하는 전체 경로를 실행하지 않았다. License 파일·서버 코드·package directory의 존재만으로 WorkAnything의 셀프호스팅 완료 조건을 통과시킬 수 없다.

## 13. 다음에 확인할 실험과 미결정 사항

다음은 **실행하지 않은 검증 후보**다. 이번 요청에서는 조사 문서만 작성한다.

1. **타입 등록:** 작은 counter/card를 외부 package로 등록하고 core enum을 매번 바꾸지 않고 배치·저장·CLI 조회가 가능한지 확인한다.
2. **미설치·호환성:** 한 client에 확장을 설치하지 않거나 구버전을 사용해도 payload·asset·preview를 보존하고 서버가 부적합한 쓰기를 거절하는지 확인한다.
3. **동시 변경:** 같은 object의 다른 필드·같은 필드·text/list 삽입을 두 사용자가 동시에 변경하고 offline 재접속·자신의 undo 뒤 수렴을 확인한다. Widget 파생 모습과 원본 state도 비교한다.
4. **입력·합성:** terminal/table focus와 캔버스 drag, 한글 IME, scroll, clipboard, zoom·clip·가림·화면 밖 비활성화를 대상 OS별로 비교한다.
5. **터미널 실행:** 한 host의 PTY에 관찰자·입력 담당자를 연결하고 빠른 출력·resize 충돌·권한 회수·host 종료·재접속을 확인한다. 문서 undo가 실행 부작용을 재생/취소하지 않는지 본다.
6. **DB 조회:** 연결할 수 없는 참여자도 공유 view와 허용 snapshot을 볼 수 있는지, pagination·취소·큰 결과·권한 차이가 문서 상태와 구분되는지 확인한다.
7. **패키지 수명과 복구:** 자체 배포·설치·해제·업데이트·migration 실패·서버 재시작·백업 복원 후 object 원본과 자산을 보존하는지 확인한다. 문서 복원과 live 세션 재개는 구분한다.

결정 전 남은 질문은 UI/렌더링 stack, plugin UI 격리 방식, headless validator 배포, payload별 병합 단위, migration 실행 주체, 실행 host 위치, terminal 입력/resize 소유권, DB 결과 공유 정책이다. [기존 프레임 모델](../design/frame-model.md), [CLI·agent 계약](../design/cli-and-agent.md), [실시간 협업 조사](../design/realtime-collaboration.md)와 함께 검토해야 한다.

## 14. 로컬 소스 재탐색 안내

GitHub 링크는 고정 commit과 검증한 행 범위를 가리킨다. 아래 로컬 경로로도 같은 내용을 읽을 수 있다. `reference/` checkout은 구현 의존성으로 연결하거나 수정하지 않았다.

| 질문 | 먼저 읽을 로컬 경로 |
| --- | --- |
| FigCraft widget의 상태와 subtree | `reference/figcraft/crates/engine/src/widgets.rs`, `crates/plugin/src/widget.rs`, `plugins/examples/counter/` |
| FigCraft live sync의 실제 단위 | `reference/figcraft/crates/collab/src/diff.rs`, `change.rs`, `lib.rs` |
| Desigma plugin panel과 문서 bridge | `reference/desigma/crates/desigma-app/src/plugins/{store,runtime,mod}.rs`, `src/clipboard.rs` |
| Desigma 보드와 문서 command | `reference/desigma/crates/desigma-doc/src/{node,board_blocks,history}.rs`, `crates/desigma-engine/src/edit.rs` |
| OpenPencil의 문서와 preview host | `reference/openpencil/crates/op-editor-core/src/command_node/state_ops.rs`, `crates/op-preview-core/src/lib.rs` |
| OpenPencil의 협업 allowlist | `reference/openpencil/crates/op-collab/src/{diff_index,diff_fields,guest}.rs` |
| Jian의 실제 타입과 미제공 logic provider | `reference/openpencil/vendor/jian/crates/jian-ops-schema/src/node/`, `crates/jian-core/src/logic/mod.rs` |

부정 검색은 각 checkout의 위 모델·engine·plugin·host·관련 Rust/Cargo 경로를 대상으로 했다. `plugin/extension/widget`, `terminal/pty/xterm/bash/cmd.exe`, `database/sqlx/rusqlite/postgres/mysql`, `collab/CRDT/presence` 문맥을 확인했으며, 단어가 font database·아이콘·외부 agent 실행 안내에만 나타난 경우 구현 근거로 사용하지 않았다. 새 버전·외부 시스템·다른 언어 전체의 기능 부재를 주장하지 않는다.
