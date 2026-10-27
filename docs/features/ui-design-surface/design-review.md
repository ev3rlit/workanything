# UI 시안 디자인 검토

2026-10-27. Impeccable documenter 기록. 기존 WorkAnything의 작업 UI를 확장한 결과를 대조했다. 새 시각 체계의 승인이나 A01~A10 전체 인수 판정은 아니다. [PRODUCT.md](../../../PRODUCT.md), [DESIGN.md](../../../DESIGN.md), [디자인 sidecar](../../../.impeccable/design.json)는 보존했다.

## 기존 체계와 구현의 관계

| 항목 | 확인한 구현 |
| --- | --- |
| 색 | 흰 도구·편집 패널, 옅은 회색 작업 바탕, 청색 선택·활성 버튼·포커스를 이어간다. 시안 콘텐츠의 색은 주변 제어 UI와 분리한다. |
| 글자 | 도구는 시스템 sans-serif 13px, 안내는 13~14px, 원문은 monospace 13px을 사용한다. 원문 대화상자 제목은 현재 19px이며 기존 제목 규격과 차이가 있다. |
| 배치 | 캔버스에 콘텐츠 전체 길이를 펼치고 선택 도구를 하단 chrome에 두어 줌과 독립된 크기를 유지한다. 같은 Tailwind 정본의 390/768/1440 보기와 직접 입력 폭을 개인 상태로 다룬다. |
| 형태·깊이 | 제어의 6px 모서리와 얇은 경계, 원문 modal의 12px 모서리, 연결 안내의 9px 모서리와 약한 그림자가 기존 어휘를 이어간다. |
| 상호작용 | 요소 선택과 발표/시안 테스트를 구분하고, 원문은 별도 modal에서 편집한다. 첫 Escape는 입력을 유지하며 닫기·재열기에서 개인 초안을 복구한다. 실제 HTML·IDE 실행은 별도 경로다. |

[스타일](../../../apps/web/src/ui-design.css), [캔버스 오브젝트](../../../apps/web/src/UiDesignObject.tsx), [통합 뷰어](../../../apps/web/src/UiDesignViewer.tsx), [원문 편집기](../../../apps/web/src/UiDesignSourceEditor.tsx), [브라우저 개인 CLI 연결](../../../apps/web/src/BrowserDesignLink.tsx)을 [피처 계약](README.md)·[구현 기록](implementation.md)과 대조했다. 연결 UI는 현재 개인 창의 허용 범위·원본의 브라우저 저장·일회용 연결·해제를 문장으로 설명한다.

인디 아케이드의 크림·초록·자주색과 한국어 serif 제목은 외부 에이전트가 작성한 **가상 게임 인수 자료**다. 제품의 고정 템플릿이나 앱 테마로 채택하지 않는다. 모바일 제목의 단어 보존 수정도 해당 자료에 적용했으며 모든 사용자 콘텐츠의 서식을 강제하지 않는다.

## 확인한 화면과 판정 범위

다음 저장된 캡처를 열어 내용과 파일명을 확인했다. 이 문서 작업에서 앱 조작·테스트·detector를 다시 실행하지 않았다.

- [모바일 홈](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/indie-arcade-home-mobile.png)·[데스크톱 홈](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/indie-arcade-home-desktop.png)·[footer](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/indie-arcade-home-footer.png): 같은 콘텐츠의 반응형 배치, 모바일 제목의 단어 보존, 페이지 하단을 확인했다.
- [원문과 연결](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/indie-arcade-source-connections.png)·[브라우저 개인 CLI](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/ui-design-browser-personal-cli.png): 별도 편집 modal과 개인 저장·연결 상태·내부 선택·CLI 수정 결과가 보인다.
- [분할 선택](../../../.analysis/product-tests/runs/2026-10-26T18-56-52-349Z-99825-6bfb7e3b/ui-design-split-selection.png): 각 pane 주변에 선택 도구가 놓인 구성을 확인했다. 앞선 실행의 캡처이므로 최종 전체 회귀 근거로 확대하지 않는다.

최신 [실행 결과](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/results.json)는 인디 아케이드 전체 과제와 브라우저 개인 원본 과제 **2개 통과, 실패·skip·flaky 0**을 기록한다. [소스·환경 기록](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/ui-design-source-evidence.json)은 Vite development·Chromium 156.0.8078.4·실행 전후 소스 hash 불변·합성 테스트 재생·외부 모델 미호출을 명시한다. [개인 원본 기록](../../../.analysis/product-tests/runs/2026-10-26T19-46-31-114Z-28234-e90a2012/ui-design-browser-owner.json)은 실제 CLI 생성/선택/수정, 브라우저 저장 ACK, undo/redo, 해제와 재열기 후 문서·초안 보존을 기록한다.

독립 [최종 리뷰](../../../.analysis/ui-design-review-BbZCpD/review.md)의 판정은 **`ship`**이다. 채점 범위는 브라우저 개인 CLI 누락, 첫 Escape/닫기의 초안 유실, 인디 모바일 제목 단어 분리의 세 수정과 스킬의 미지원 문구 직접 회귀이며 모두 `resolved`다. 이를 전체 화면·A01~A10의 승인으로 확대하지 않는다.

## 정본에 반영하지 않은 차이와 남은 확인

기존 [기계 검사 결과](../../../.analysis/ui-design-review-BbZCpD/findings.json)의 15건은 모두 advisory다. 색상 관련 14건과 대화상자 제목 19px 1건이며 자동 material 오류 판정이 아니다. 중간색·hover·안내색과 기존 캔버스 색을 새 공통 palette로 승격하지 않았다. 기존 DESIGN.md 안의 제목 토큰 18px·대화상자 서술 17px 차이도 이번 작업에서 자동 수정하지 않았다.

이 독립 리뷰 당시 실제 OS IME는 native focus를 확보하지 못해 미검증이었다. 이후 부모 작업의 별도 CUA 검사에서 통과한 근거는 [구현 기록](implementation.md)에 추가했으며 이 리뷰의 채점 범위를 소급 확대하지 않는다. 최종 생산 환경·기존 HTML/발표 회귀와 전체 인수 상태는 [TODO](TODO.md)·[구현 기록](implementation.md)에서 계속 추적한다. 이 문서는 Windows·모바일 실기·스크린리더의 완료 증거도 제공하지 않는다. 기존 사용자 변경, HTML·IDE·옛 시안과 원본 근거는 이 기록을 위해 변경하지 않았다.
