# 천문항 II · 편집 가능한 레벨 조명과 개인 확장

[레벨 조명 사용법](templates.md#게임-개발자) · [플러그인 소스](../../../packages/harbor-plugin/) · [실행 기록](implementation.md)

프로젝트에서 **템플릿… → 게임 개발자 → 레벨 조명**을 선택하거나 [Studio-Source.wa](../../../examples/canvas-templates/Studio-Source.wa)를 복사해 연다. 전망대와 다리에는 각각 소스 파일 14개의 사본이 있다. 두 화면은 조절기 5개와 연결선 10개를 공유한다. 소스는 화면마다 따로 편집할 수 있다. 앱 재빌드나 확장 설치는 필요 없다.

## 에이전트에게 수정 맡기기

1. 프로젝트에 연결한 에이전트에게 “레벨 조명에서 전망대만 푸른빛으로 바꿔 줘. 다리와 조절기는 유지해 줘.”라고 요청한다. 에이전트는 [템플릿 수정 절차](templates.md#에이전트로-11종-수정하기)에 따라 해당 시점의 원문만 변경하고 다시 읽어 결과를 확인한다.
2. 수정한 화면을 선택하고 도구 막대에서 **레벨 실행**을 누른다. 신뢰하는 소스만 실행한다. **레벨 정지**로 멈출 수 있다. 프로젝트를 다시 열면 기본 원문과 같은 장면만 자동 실행한다.
3. 수정본에 황혼을 연결하려면 **데이터 연결 → value → dusk · 데이터 전달 허용**을 누른다. 허용 전에는 장면 자체의 기본값을 쓴다. 실행 상태와 연결별 허용은 프로젝트에 저장되지 않는다.

에이전트가 프로젝트에 직접 연결할 수 없다면 화면을 선택하고 **더 보기 → 소스 내려받기**로 `harbor.source.json`을 전달한다. 에이전트에게 같은 형식의 수정 파일을 받은 뒤 **더 보기 → 소스 가져오기**로 불러온다. 가져올 때 파일 구성과 JSON·TypeScript 구문을 검사한다. 타입 전체나 렌더링 결과는 검사하지 않는다. **기본 소스로 되돌리기**와 가져오기는 캔버스에서 실행 취소할 수 있다.

각자 새 캔버스를 만들면 서로의 작업에 영향을 주지 않는다. 같은 팀 캔버스의 같은 화면을 수정하면 원문도 함께 바뀐다. 에이전트는 저장 직전에 다른 변경이 생기면 최신 문서를 다시 읽고 변경 범위를 조정한다.

## 원문과 실행 환경

프로젝트의 두 화면에 각각 `data.ade.levelSource = { version: 1, files }`를 저장한다. `files`의 키는 파일명이고 값은 UTF-8 원문이다. 버전 1은 아래 파일 구성을 고정한다. 파일 추가나 임의의 npm 패키지 설치는 지원하지 않는다.

| 편집 대상 | 파일 |
| --- | --- |
| 색 보정과 후처리 | [settings.json](../../../packages/harbor-plugin/settings.json), [scene.ts](../../../packages/harbor-plugin/scene.ts), `grade.ts` |
| 장면과 광원 | `renderer.ts`, `light.ts`, `atmosphere.ts`, `surfaces.ts` |
| 지형과 구조물, 입자 | `geometry.ts`, `coast.ts`, `observatory.ts`, `motes.ts` |
| 카메라, 입력과 렌더링 수명 | `camera.ts`, `view.ts`, `session.ts` |

[원문 복제](../../../apps/web/src/ade/levels/source.ts)와 [실행과 파일 도구](../../../apps/web/src/ade/levels/Controls.tsx)가 문서 데이터를 다룬다. 실행 시 워커가 [TypeScript를 변환](../../../apps/web/src/ade/levels/compile.ts)하고 [격리 프레임](../../../apps/web/src/ade/levels/frame.ts)이 앱에서 제공하는 Three.js로 그린다. [실행 관리](../../../apps/web/src/ade/levels/runtime.ts)는 화면에 프레임을 전달한다. 기본 두 시점은 WebGL 2 컨텍스트를 공유하고 수정한 시점은 따로 실행한다. 변환 결과와 GPU 자원은 문서에 쓰지 않는다. 웹에서 오프라인으로 작업하려면 먼저 온라인에서 앱 캐시 준비를 마쳐야 한다.

이전 [Studio.wa](../../../examples/canvas-templates/Studio.wa)의 `renderer: "three"`에 원문이 없으면 기본 소스를 읽는다. 소스를 내려받아 변경한 파일을 가져오면 그 화면에만 원문을 저장한다. 렌더러 지정이 없는 [천문항](solstice.md)은 계속 C++·Metal로 실행한다.

## 개인 확장으로 설치하기

이 절의 `harbor.json`은 별도의 설치 패키지다. 더 보기에서 주고받는 `harbor.source.json`과 형식과 용도가 다르다.

**기존 캔버스에 한 화면만 추가하려면** 개인 확장으로 설치한다. 저장소 루트에서 아래 명령으로 패키지를 만든다.

```sh
task build:harbor-plugin
```

1. 개인 캔버스의 프로젝트 패널에서 **개인 확장**을 연다.
2. **확장 패키지 파일**에서 `.analysis/canvas-ade/harbor.json`을 선택하고 **확장 등록**을 누른다. macOS 파일 선택창에서 숨김 폴더로 이동하려면 ⌘⇧G를 누르고 경로를 입력한다.
3. **오브젝트 더 보기**에서 **천문항 II**를 검색해 추가한다. 화면을 두 번 클릭하고 숫자 2를 눌러 다리로 이동한다. Esc로 조작을 마친다.
4. 왼쪽 입력 단자를 빈 곳으로 끌어 **매개변수 추가 · 황혼**을 선택한다. 천문항 II의 **데이터 연결**에서 `value → dusk`의 데이터 전달을 허용한다. 값을 1로 올리면 밤이 된다. 허용을 취소하면 기본값 0.35로 돌아온다.

설치한 확장은 `org.workanything.harbor@1.0.0`이다. 문서 읽기 권한만 요청한다. 황혼·안개·구름·바람·등불 입력과 프레임 제출률 출력은 연결별로 허용한다. 오프라인에서 다시 열어도 오브젝트와 조절기 값, 연결은 유지된다. 새 실행 세션에서는 다시 허용해야 한다. 확장을 비활성화하면 해당 화면의 실행이 멈추고 저장된 데이터는 남는다. 기본 템플릿은 계속 사용할 수 있다.

## 기본 예제와 설치 패키지를 개발할 때

| 변경할 내용 | 소스 |
| --- | --- |
| 두 화면과 조절기의 배치 | [template.ts](../../../packages/harbor-plugin/template.ts) |
| 채널과 기본값, 패키지 ID와 버전 | [light.ts](../../../packages/harbor-plugin/light.ts), [manifest.ts](../../../packages/harbor-plugin/manifest.ts) |
| 장면, 조명, 후처리 | [renderer.ts](../../../packages/harbor-plugin/renderer.ts), [atmosphere.ts](../../../packages/harbor-plugin/atmosphere.ts), [grade.ts](../../../packages/harbor-plugin/grade.ts) |
| 입력, 구독 정리, 렌더링 수명 | [view.ts](../../../packages/harbor-plugin/view.ts), [session.ts](../../../packages/harbor-plugin/session.ts) |
| 내장 등록과 앱 연결 | [bundled.ts](../../../packages/harbor-plugin/bundled.ts), [등록 목록](../../../apps/web/src/ade/levelPlugins.ts), [캔버스 뷰](../../../apps/web/src/ade/LevelPluginView.tsx) |
| 설치용 SDK 연결과 빌드 | [extension.ts](../../../packages/harbor-plugin/extension.ts), [package.ts](../../../packages/harbor-plugin/package.ts), [build.mjs](../../../packages/harbor-plugin/build.mjs) |

[카메라 이동](../../../packages/harbor-camera/index.ts)은 두 구현이 공유한다. 캔버스가 오브젝트 ID·연결·문서 변경과 실행 취소를 담당한다.

설치용 JSON은 같은 뷰와 Three.js, 라이선스, 정지 화면 두 장을 묶는다. [기존 격리 화면](../../../apps/web/src/ExtensionView.tsx)에서 인스턴스마다 따로 실행한다. 같은 ID의 패키지를 설치해도 앱의 내장 코드를 교체할 수 없다. 내장 전망대와 다리는 WebGL 2 컨텍스트를 공유한다. 설치용 확장은 프레임 사이에서 GPU 자원을 공유하지 않는다.

설치본을 변경해 새 버전을 배포할 때는 [package.json](../../../packages/harbor-plugin/package.json)의 버전과 manifest의 `packageVersion`을 함께 올린다. 빌드는 버전 일치 여부와 앱 소스 의존성을 검사한다. [설치 테스트](../../../apps/web/tests/harbor-plugin.e2e.ts)는 실행할 때 소스로부터 JSON을 다시 만든다.

## 참고한 기존 구현

[조사 기록과 고정 커밋](../../research/object-model-and-extensions.md)의 FigCraft `crates/engine/src/widgets.rs`에서 문서에 남길 식별자와 상태를, Desigma `crates/desigma-app/src/plugins/store.rs`에서 패키지와 권한 검사를, OpenPencil `crates/op-editor-core/src/command.rs`에서 문서 변경의 책임 범위를 비교했다. 세 프로젝트는 소스만 읽었다. WorkAnything에서는 기존 ADE SDK와 채널 권한, 문서 명령을 재사용한다.
