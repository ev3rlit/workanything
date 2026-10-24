# Pen 문서 기능 목록과 WorkAnything 반영

공식 문서의 설명을 기준으로 분류한 목록이다. 실제 앱 실행·기능 완성도 검증은 하지 않았다. 상세 출처와 페이지별 요약은 [보관 인덱스](README.md)에 있다. 구현 체크박스는 [루트 TODO](../../../TODO.md)에서 관리한다.

## 사용자가 지정한 우선 지원 항목

| 항목 | 공식 문서 확인 | 우리 앱에 넣을 요구 |
| --- | --- | --- |
| HTML import | URL·localhost의 페이지/요소를 레이어로 변환 | 편집 가능한 노드 변환; HTML 파일 입력은 추가 목표 |
| Components | 원본·instance·override·중첩·detach, 별도 slot | 공동 편집 가능한 재사용 구조와 변경 전파 |
| UI libraries | `.lib.pen`와 기본 라이브러리·컴포넌트·변수 연결 | 패키지 탐색·버전·갱신·이름 충돌 처리 |
| Variables | typed 변수·alias·theme·속성 binding | 디자인 토큰과 코드 token 연결 |
| HTML export | HTML+CSS / HTML+Tailwind | asset·font 포함 출력과 브라우저 검증 |
| Gradients | Linear·Radial·Angular·Mesh | 기본 그라디언트부터 mesh 편집까지 확장 |

입출력 근거는 [Import and Export](https://docs.pen.dev/core-concepts/import-and-export), 재사용 구조는 [Components](https://docs.pen.dev/core-concepts/components)·[Slots](https://docs.pen.dev/core-concepts/slots), 디자인 데이터는 [Libraries](https://docs.pen.dev/core-concepts/design-libraries)·[Variables](https://docs.pen.dev/core-concepts/variables)·[Drawing](https://docs.pen.dev/core-concepts/drawing-and-editing)를 확인했다.

**shadcn/ui·Solaris·Halo UI·Nitro는 우리 지원 후보로 등록했다.** 공식 라이브러리 페이지가 네 이름을 모두 내장 번들로 명시하지는 않는다. shadcn/ui는 [디자인→코드 문서](https://docs.pen.dev/design-and-code/design-to-code)의 생성 대상 예시로 확인된다. 각 라이브러리의 정확한 원본·버전·자산 조건은 채택 전에 확인한다.

## 함께 반영한 기능군

| 기능군 | 공식 문서에서 확인한 범위 | 우리 TODO 분류 |
| --- | --- | --- |
| 캔버스·레이어 | 프레임·그룹·clip·flex·계층·snapping | P1 기본 편집 / 편집 편의 |
| 그래픽 | 도형·베지어·폰트·아이콘·fill·stroke·효과 | P1 디자인 편집 |
| 라이브러리 | 연결 유지·독립 복사·테마·경로 재연결 | P1 라이브러리 갱신 |
| 입출력 | Figma·이미지·SVG·HTML·PDF | P1 기본 import/export |
| 생성 코드 | Script node·입력·재생성·오류·레이어 변환 | P2 Code on Canvas |
| 웹 프레임 | live browser·device·viewport | P2 Live browser / 기술 검증 |
| 에이전트 | 문맥·세션·권한·이력·여러 시안·skill | P2 에이전트 작업 UX |
| 자동화 | headless CLI·조건별 MCP 도구 | P1 CLI / P2 capability |
| 문서 운영 | dashboard·draft·autosave·recovery·schema | P1 복구 / P2 휴대성 |
| 전달·검토 | snapshot 링크·bundle·슬라이드·PDF | P2 자체 공유·발표 |

세부 범위는 [인터페이스](pages/workflows/pencil-interface.md), [그리기](pages/features/drawing-and-editing.md), [라이브러리](pages/features/design-libraries.md), [입출력](pages/features/import-and-export.md), [스크립트](pages/features/code-on-canvas.md), [포맷](pages/workflows/the-pen-format.md), [에이전트](pages/workflows/ai-agents.md), [CLI](pages/features/pen-cli.md), [문서](pages/workflows/pen-files.md), [공유](pages/workflows/sharing.md), [발표](pages/workflows/presentations.md)에 기록했다.

## 구현할 때 유지할 차이

- HTML을 레이어로 변환한 결과와 실제 웹페이지 실행을 구분한다.
- 에이전트 코드 생성과 직접 HTML export는 서로 다른 경로다.
- 공식 스냅샷 공유를 실시간 동시 편집의 증거로 사용하지 않는다.
- custom AI endpoint·CLI API 설정을 제품 전체 셀프호스팅 지원으로 해석하지 않는다.
- Script 결과·preview·export 같은 파생 결과와 공동 편집 원본을 구분한다.

WorkAnything은 이러한 기능을 도입하면서 **실시간 공동 편집과 셀프호스팅이라는 P0 조건을 그대로 유지**한다. 문서·변수·컴포넌트·라이브러리 변경이 동시에 발생하는 경우도 같은 권한·동기화·undo 계약으로 다룬다.
