# Pen 공식 문서 보관

**2026-10-24 명령 정리:** 사용자 요청으로 `verify` 계열 및 전용 검증 준비·수집 태스크를 제거했다. 아래의 해당 명령과 실행 결과는 과거 기록으로 보존하며, 현재 실행 가능한 명령은 루트 Taskfile의 `task --list`를 기준으로 한다. 일반 빌드·테스트·운영 명령은 유지한다.

원본: [docs.pen.dev](https://docs.pen.dev/). 수집·검토일: **2026-10-20**.

홈에서 연결된 같은 호스트의 공개 HTML 문서 **24페이지**를 수집하고, 각 페이지에 독립 요약을 작성했다. 아래 문서는 원문 전체 미러가 아니라 기능·제약을 확인하기 위한 요약과 출처 기록이다. 이미지·영상·다운로드 파일과 외부 사이트는 수집 범위에 포함하지 않았다.

공식 문서가 설명하는 기능과 로컬 Pen.app의 실행 검증은 다르다. WorkAnything의 채택 여부와 우선순위는 [기능 목록](features.md)과 [TODO](../../../TODO.md)에 별도로 기록한다.

## 페이지별 보관 문서

| 공식 페이지 | 로컬 요약 |
| --- | --- |
| [Documentation](https://docs.pen.dev/) | [개요](pages/workflows/index.md) |
| [Installation](https://docs.pen.dev/getting-started/installation) | [설치·제공 형태](pages/workflows/installation.md) |
| [Authentication](https://docs.pen.dev/getting-started/authentication) | [인증·provider](pages/workflows/authentication.md) |
| [AI Integration](https://docs.pen.dev/getting-started/ai-integration) | [AI·MCP 연결](pages/workflows/ai-integration.md) |
| [Create your first design](https://docs.pen.dev/getting-started/create-your-first-design) | [첫 디자인](pages/workflows/create-first-design.md) |
| [.pen Files](https://docs.pen.dev/core-concepts/pen-files) | [문서·저장·복구](pages/workflows/pen-files.md) |
| [Design as Code](https://docs.pen.dev/core-concepts/design-as-code) | [Git과 디자인](pages/workflows/design-as-code.md) |
| [Interface](https://docs.pen.dev/core-concepts/pencil-interface) | [캔버스·레이어·설정](pages/workflows/pencil-interface.md) |
| [Drawing and editing](https://docs.pen.dev/core-concepts/drawing-and-editing) | [그리기·스타일·그라디언트](pages/features/drawing-and-editing.md) |
| [AI agents and Skills](https://docs.pen.dev/core-concepts/ai-agents) | [에이전트·스킬](pages/workflows/ai-agents.md) |
| [Variables](https://docs.pen.dev/core-concepts/variables) | [변수·테마](pages/features/variables.md) |
| [Components](https://docs.pen.dev/core-concepts/components) | [컴포넌트](pages/features/components.md) |
| [Slots](https://docs.pen.dev/core-concepts/slots) | [슬롯](pages/features/slots.md) |
| [Code on Canvas](https://docs.pen.dev/core-concepts/code-on-canvas) | [스크립트 노드](pages/features/code-on-canvas.md) |
| [Design Libraries](https://docs.pen.dev/core-concepts/design-libraries) | [디자인 라이브러리](pages/features/design-libraries.md) |
| [Build a small design system](https://docs.pen.dev/core-concepts/build-a-design-system) | [디자인 시스템 조합](pages/features/build-a-design-system.md) |
| [Import and Export](https://docs.pen.dev/core-concepts/import-and-export) | [HTML·이미지·Figma·PDF 입출력](pages/features/import-and-export.md) |
| [Share a design](https://docs.pen.dev/core-concepts/sharing) | [스냅샷 공유](pages/workflows/sharing.md) |
| [Slides and presentations](https://docs.pen.dev/core-concepts/presentations) | [발표·슬라이드](pages/workflows/presentations.md) |
| [Keyboard Shortcuts](https://docs.pen.dev/core-concepts/keyboard-shortcuts) | [단축키](pages/workflows/keyboard-shortcuts.md) |
| [Design ↔ Code](https://docs.pen.dev/design-and-code/design-to-code) | [디자인·코드 변환](pages/workflows/design-to-code.md) |
| [Troubleshooting](https://docs.pen.dev/troubleshooting) | [문제 해결](pages/workflows/troubleshooting.md) |
| [The .pen Format](https://docs.pen.dev/for-developers/the-pen-format) | [파일 스키마](pages/workflows/the-pen-format.md) |
| [pen.dev CLI](https://docs.pen.dev/for-developers/pen-cli) | [headless CLI](pages/features/pen-cli.md) |

## 수집 기록

- [manifest.json](manifest.json): URL, 응답 상태, 조회 시각, HTML 크기·SHA-256, 수집 범위·오류·제한.
- [page-index.json](page-index.json): 원본 URL·해시와 로컬 요약 파일의 대응.
- [이번 수집 snapshot](snapshots/20261020T145257059549Z/manifest.json): 최초 수집 기록을 고정한 파일.

이번 결과는 성공 24, 실패 0, robots 차단 0, 페이지 제한으로 남은 URL 0이다. “완료”는 홈에서 HTML 링크로 발견한 범위의 완료이며, 사이트에 존재할 수 있는 비공개·비연결·검색 전용 문서까지 전수 조사했다는 뜻은 아니다.

원문 HTML과 추출 본문은 Git에서 제외되는 로컬 분석 캐시에 두고, 이 폴더에는 요약·출처·수집 메타데이터를 보관한다. 원문 예제·이미지·라이브러리 자산을 WorkAnything의 제품 코드나 배포 자산으로 가져온 것은 아니다.

## 다시 수집하고 검토하기

```sh
task docs:pen:fetch
task docs:pen:verify
task check
```

`fetch`는 공식 호스트의 공개 HTML만 읽고 새 snapshot을 만든다. 기존 raw 캐시와 과거 snapshot은 보존하며 최신 manifest 포인터를 갱신한다. 새 원문을 받았다고 기존 요약·TODO가 자동 갱신되지는 않는다.

`verify`는 네트워크 없이 manifest·존재하는 캐시 해시·요약 URL 대응을 검사한다. 페이지가 추가·삭제되거나 원문 해시가 바뀌면 요약 검토가 필요하다고 실패한다. 검토 후 해당 요약과 `page-index.json`의 근거 해시를 함께 갱신한다. 캐시가 없는 환경에서는 원문 해시 재검증을 SKIP하고 그 범위를 표시한다.

기능 비교에서는 [공식 설명](features.md), [제공된 앱의 정적 분석](../../analysis/pen-app.md), [우리 제품 요구](../../design/product.md)를 구분한다.
