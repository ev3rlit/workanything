# Progressive UI 조사 근거

확인일: 2026-10-24. 공식 문서·공개 원자료와 현재 checkout의 제한된 소스 조사다. json-render 설치·샘플 실행·실제 모델 스트리밍·생산 웹/Electron 통합·벤치마크는 수행하지 않았다. 제품 제안과 완료 기준은 [기획서](README.md)에 있다.

이 문서의 ‘수행하지 않았다’와 package 조회값은 기획 시점의 조사 기록이다. 구현 승인을 받은 뒤의 실제 설치 배포물·lock·고지는 [의존성 기록](dependencies.md), 제품 변경과 새 실행 판정은 [구현·검증 기록](implementation.md)에 남긴다. 과거 조회값을 새 설치·호환의 증거로 사용하지 않는다.

## 1. 외부 원자료

| ID | 원자료 | 확인한 범위와 적용점 |
| --- | --- | --- |
| S01 | Dan Abramov, [Progressive JSON](https://overreacted.io/progressive-json/), 2025-05-31 | 먼저 보낸 구조의 미해결 참조를 나중에 채우는 개념. UI를 언제 보여 줄지는 별도 설계가 필요함. 특정 npm 패키지나 SpecStream과 동일한 프로토콜로 취급하지 않음 |
| S02 | json-render [Streaming](https://json-render.dev/docs/streaming) | JSONL의 JSON Patch로 Spec을 누적하며 `@json-render/core`의 스트림 compiler를 제공. 청크 수신과 유효한 UI 표시를 구분하는 출발점 |
| S03 | json-render [Specs](https://json-render.dev/docs/specs) | `root`와 ID별 `elements`, type·props·children 표현. 제품의 소유권/문서 revision/흐름 wrapper는 별도 설계 |
| S04 | json-render [Registry](https://json-render.dev/docs/registry) | 카탈로그 정의와 실제 컴포넌트/액션 구현을 연결. WorkAnything의 동작 allowlist·bridge 계약은 제품 책임 |
| S05 | json-render [shadcn API](https://json-render.dev/docs/api/shadcn) | 조회 문서는 36개 컴포넌트와 catalog/React 구현의 별도 진입점을 설명하며 Tailwind 설정을 요구. 필요한 정의만 선택하는 방식을 확인 |
| S06 | json-render [AI SDK Integration](https://json-render.dev/docs/ai-sdk) | SDK 연결의 공식 참고. 기존 외부 CLI와 같은 입력 경계를 설계하며 SDK/호스팅/특정 모델을 필수로 두지 않음 |
| S07 | [core package metadata](https://raw.githubusercontent.com/vercel-labs/json-render/main/packages/core/package.json) | 조회값은 0.21.2·Apache-2.0·Zod 4 계열. 실제 설치 가능한 배포물/lock과 실행 호환은 미확인 |
| S08 | [shadcn adapter metadata](https://raw.githubusercontent.com/vercel-labs/json-render/main/packages/shadcn/package.json) | 조회값은 0.21.1·Apache-2.0. React/React DOM 19, Tailwind 4, Zod 4 peer 범위와 Radix·스타일 관련 의존성을 확인 |
| S09 | json-render [LICENSE](https://raw.githubusercontent.com/vercel-labs/json-render/main/LICENSE) | 루트 Apache-2.0 원문 확인. 도입 시 선택 배포물의 LICENSE·NOTICE와 전이 의존성 고지를 별도 확인해야 함 |
| S10 | Figma [트리거](https://help.figma.com/hc/en-us/articles/360040035834-Prototype-triggers)·[액션](https://help.figma.com/hc/en-us/articles/360040035874-Prototype-actions) | 이벤트와 동작의 분리, 화면 이동·back·overlay 의미를 비교하는 사용자 경험 원자료 |
| S11 | Google [Stitch 소개](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/) | 화면을 연결해 Play로 사용자 흐름을 확인하는 제품 목표 참고. 실제 Stitch 계정 조작·내보내기 파일 분석은 이번에 하지 않음 |

웹의 `main` 및 문서 최신 페이지는 변할 수 있다. 위 package 조회값은 서로 다른 응답/캐시의 관찰값이며 동일 릴리즈의 호환 조합이나 npm 최신 버전으로 확정한 값이 아니다. 구현 착수 때 동일한 배포 세트·commit/integrity·공식 버전 문서를 고정한다. 새로운 외부 checkout·제품 의존성은 추가하지 않았다.

shadcn 원본의 MIT와 json-render adapter의 Apache-2.0 표기를 구분한다. 카탈로그의 제한은 모델 출력의 정확성을 보장하지 않으며 런타임·저장 경계의 검증을 계속 수행해야 한다.

## 2. 현재 WorkAnything 소스

루트에 Git 메타데이터가 없어 제품 commit을 식별하지 못했다. 아래는 확인일의 로컬 파일 기준이며 원자적 전체 workspace snapshot이나 실행 통과 기록이 아니다.

| 소스 | 관찰 | 기획에 적용할 점 |
| --- | --- | --- |
| [웹 package](../../../apps/web/package.json) | React 19.3.1·CodeMirror·Yjs·Ajv·fast-json-patch 등이 고정됨. json-render/AI SDK/Tailwind/Zod의 직접 의존성은 없음 | 기존 기반을 재사용하고 추가 의존성은 선택 도입. React peer 범위 일치만으로 통합 완료 처리하지 않음 |
| [라이브러리 목록](../../../apps/web/public/libraries/catalog.json) | shadcn 제공 범위를 정적 디자인 정의로 명시 | 실제 React 컴포넌트의 이벤트·접근성·반응형은 새 경로로 검증 |
| [shadcn source lock](../../../scripts/libraries/shadcn.sources.json) | `ba1503c64472b82256d9de95e2e62c5901a38e8b`의 원본 6개와 SHA-256·MIT 고지 기록 | 기존 고정 원본·provenance 보존. 이번 조회가 전체 source hash 재검증을 뜻하지 않음 |
| [Button 원본](../../../apps/web/public/libraries/shadcn-source/ba1503c64472b82256d9de95e2e62c5901a38e8b/apps/v4/registry/new-york-v4/ui/button.tsx) | Radix·variant·클래스 결합과 Tailwind 유틸리티를 사용하는 React 소스 | 정적 디자인 정의를 그대로 실행 컴포넌트로 간주할 수 없음 |
| [라이브러리 모델](../../../apps/web/src/libraries.ts)·[패널](../../../apps/web/src/LibraryPanel.tsx) | 원본/소비 문서 매핑·버전·diff·명시 적용 경로 | UI catalog 버전·호환·migration의 제품 계약에 참고 |
| [개인 저장](../../../apps/web/src/personalStore.ts)·[문서](../../../apps/web/src/document.ts) | 개인 저장과 공유 문서 편집의 기존 경계 | 정식 UI Spec과 개인 생성 초안을 구분해 통합 |
| [agent worker](../../../crates/wa-cli/src/agent_worker.rs) | HTTP 요청의 `stream: false`, 외부 stdout 수집 후 제안 처리 | 기존 모델 지원을 실제 점진 UI 출력 지원으로 간주하지 않음. 별도 capability/스트림 어댑터 필요 |
| [발표](../../../apps/web/src/PresentationView.tsx)·[StaticFrame](../../../apps/web/src/StaticFrame.tsx) | 스크립트·포인터 입력을 끈 정적 화면 표시 | 상호작용 Play의 새 런타임을 정의 |
| [ExtensionView](../../../apps/web/src/ExtensionView.tsx) | sandbox renderer와 nonce/source를 확인하는 메시지 경계 | UI 전용 bridge의 참고. 확장 SDK 기능 전체를 무조건 개방하지 않음 |
| [BrowserHost](../../../apps/browser-host/engine.mjs) | 별도 실제 브라우저 실행·캡처 경로 | 권한/실행 분리 참고. 생성형 UI를 화면 캡처로만 표시하는 설계로 고정하지 않음 |
| [오브젝트 선택 후속](../../design/object-chrome.md) | 본문 이벤트·iframe 포커스·섹션 테두리의 선택 경계 | 새 화면 편집/연결/Play 모드의 회귀 항목으로 유지 |

## 3. 고정 레퍼런스 비교

[레퍼런스 안내](../../../reference/README.md)를 먼저 읽고, 아래 실제 소스와 checkout HEAD를 확인했다. 외부 프로젝트의 설치·실행은 하지 않았고 코드를 제품으로 복사하지 않았다.

| 프로젝트·확인 commit | 읽은 소스 | 적용점·차이 |
| --- | --- | --- |
| FigCraft `594dc8c6cf50a03b6d88abce877794f286f759b9` | [proto.rs](../../../reference/figcraft/crates/doc/src/proto.rs) | navigate·back·overlay를 typed action으로 표현. WorkAnything의 SpecStream·React catalog·Yjs 연동 증거는 아님 |
| Desigma `db4a3cdcac0a2445d2d5ee06c79ef5451c2405ab` | [prototype.rs](../../../reference/desigma/crates/desigma-doc/src/prototype.rs) | trigger·transition·flow 모델을 분리. 전체 이벤트/애니메이션을 첫 구현에 일괄 도입하지 않음 |
| OpenPencil `d155cd08c09cdb79f4c0a2c733dc5f9376765abd` | [op-preview-core](../../../reference/openpencil/crates/op-preview-core/src/lib.rs) | 작성 문서와 실행 상태를 분리하는 구조 참고. 네이티브 런타임이며 React renderer로 바로 재사용하는 라이브러리는 아님 |

재사용이 필요해지면 [원본별 라이선스 구분](../../../reference/README.md)을 따라 파일·자산별 조건을 확인한다. 세 프로젝트에 관련 소스가 있다는 사실을 새 Progressive UI의 실행 검증으로 옮기지 않는다.

## 4. 이번 확인과 남은 확인

| 이번에 한 일 | 아직 하지 않은 일 |
| --- | --- |
| 공식 개념/API·package metadata·라이선스 원문 열람 | 선택 버전의 다운로드·의존성 설치·코드 실행 |
| 현재 라이브러리·agent worker·발표·renderer 경계의 소스 조사 | 기존 모델/CLI 연결의 실제 SpecStream 출력 검증 |
| 세 고정 레퍼런스의 특정 모델/런타임 소스 비교 | 신규 renderer의 화면·성능·협업·셀프호스팅 검증 |
| 기획서·개념 JSON·링크의 문서 검사 | 이 기능의 제품 코드·테스트·완료 표시 |

구현 착수 시 기록할 원자료는 실제 chunk 경계가 있는 스트림, 각 패치의 수신/표시 시각, 적용 전후 Spec/revision, 카탈로그 lock, 정상·오류 화면, 실제 사용자의 시연 결과다. API key·개인 실행 경로·로그인 상태는 공개 근거와 분리한다.
