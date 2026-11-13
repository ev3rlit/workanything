# 조사 근거와 판단 경계

확인일: 2026-11-01. 로컬 소스 읽기와 공식 문서 조회만 수행했다. Unity 설치·패키지 실행·렌더·성능·협업 실험은 하지 않았다. 제품 설계는 [README](README.md), 실행해야 할 검증은 [TODO](TODO.md)에 둔다.

## WorkAnything 현재 소스

| 자료 | 직접 확인한 내용 | 적용 판단 |
| --- | --- | --- |
| [document.ts](../../../apps/web/src/document.ts) | `CanvasObject`의 공통 필드와 `data`, Yjs 기반 문서·개인 저장 연결 | 새 종류도 같은 저장/변경 계약 사용 |
| [코어](../../../crates/wa-core/src/lib.rs) | `is_builtin_kind`, `builtin_conversion`의 ID/contentVersion/검증 조건 | 새 kind만 React에 추가해서는 부족 |
| [CanvasView](../../../apps/web/src/CanvasView.tsx), [content](../../../apps/web/src/content.tsx), [Inspector](../../../apps/web/src/Inspector.tsx) | 종류별 생성·lazy 본문·도구 연결 | 독립 본문과 선택 제어 추가 |
| [api](../../../apps/web/src/api.ts) | scope별 binding key, personal device bridge·허용 요청 경계 | 개인 연결과 문서 설정 분리 |
| [NativeWindowPanel](../../../apps/web/src/NativeWindowPanel.tsx), [live_window](../../../crates/wa-server/src/live_window.rs) | Linux X11 전용 안내·세션·frame/action 경로 | 화면 표시 패턴 참고, Unity 렌더 구현으로 간주하지 않음 |
| [wa-device](../../../crates/wa-device/src/lib.rs), [device_relay](../../../crates/wa-server/src/device_relay.rs) | 개인 실행 capability·수명, 제한된 중계 경로 | Unity 어댑터와 중계 allowlist의 명시 확장 필요 |
| [HTML 기획](../html-object.md), [UI 시안](../ui-design-surface/README.md), [화면 자료 색인](../../screenshots/README.md) | 별도 오브젝트·선택 도구·직접 조작과 실행 근거의 구분 | 기존 오브젝트 보존, 같은 UX 계약 적용 |

조사 시 다른 작업의 미커밋 변경이 존재했다. 현재 작업 트리의 읽기 결과이며 특정 릴리즈 전체의 검증 증거가 아니다. 해당 제품 소스를 수정하거나 되돌리지 않았다.

## 세 레퍼런스의 실제 소스 비교

[레퍼런스 안내](../../../reference/README.md)를 먼저 읽고 다음 파일과 checkout HEAD를 확인했다. 코드 복사·패키지 설치·실행은 하지 않았다.

| 프로젝트·commit | 읽은 파일 | 적용할 점과 차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | `reference/figcraft/crates/doc/src/node.rs` | 공통 노드 속성과 종류별 데이터 분리. WorkAnything도 공통 위치/권한 계약을 유지하되 실제 기기 연결은 노드에 저장하지 않음 |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | `reference/desigma/crates/desigma-doc/src/node.rs` | 노드의 parent/children·잠금·기하와 콘텐츠 구분. Unity 요소 트리를 캔버스 노드 전체로 복제하지 않고 한 오브젝트의 일시 검사 데이터로 취급 |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | `reference/openpencil/crates/op-editor-core/src/command.rs` | GUI·CLI 생산자가 공통 명령/검증 경로를 사용하도록 설명. 문서 변경 명령과 Unity 기기 요청의 권한은 별도로 유지 |

이 파일들은 Unity 연결 기능의 선행 구현이나 성능 증거가 아니다. 이번에는 구조만 참고했으며 제3자 코드·자산을 재사용하지 않았다. 향후 재사용 시 파일별 라이선스와 고지를 다시 확인한다.

## Unity 공식 자료

- [Unity 6.0 PanelSettings.targetTexture](https://docs.unity3d.com/6000.0/Documentation/ScriptReference/UIElements.PanelSettings-targetTexture.html): 패널 UI를 RenderTexture에 렌더하는 API. WorkAnything의 Edit Mode 프리뷰·프레임 전송이 작동한다는 증거는 아니다.
- [Unity 6.0 PanelSettings](https://docs.unity.com/en-us/engine/6000.0/script-reference/unityengine/uielements/panelsettings): 테마·텍스트 설정과 렌더 타깃을 프리뷰 조건으로 다루는 근거. 프로젝트 설정 복제와 원본 보존은 WorkAnything의 설계 제안이다.
- [UI Toolkit live reload](https://docs.unity.com/en-us/engine/6000.7/manual/uitoolkits/uielements/uie-test-ui/ui-toolkit-live-reload): UXML/USS 변경 반영 기능의 존재를 확인했다. 이 링크는 6000.7 문서이므로 6000.0 또는 다른 버전의 동일 동작 보장으로 사용하지 않는다. 정확한 대상 패치 버전의 import/reload 동작은 UP-01/02에서 확인한다.
- [Unity 6.0 UI Toolkit Debugger](https://docs.unity3d.com/6000.0/Documentation/Manual/UIE-ui-debugger.html): 요소 계층·상태·적용 스타일을 검사하는 공식 도구. 프리뷰 레이아웃 대조에 활용할 수 있지만 원본 UXML 파일/행을 항상 역추적하는 API가 있다는 뜻은 아니다.

공식 페이지는 조회 시 새 docs.unity.com 경로로 리다이렉트될 수 있다. 버전 선택을 확인하여 사용하며 최신 페이지의 기능을 모든 Unity 버전에 일반화하지 않는다. RenderTexture 캡처·메인 스레드 스케줄·최소화 갱신·custom element·바인딩의 실제 동작은 모두 미검증이다.
