# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

2026-10-23 사용자 결정에 따라 React·TypeScript·Vite 웹 앱과 Electron 데스크톱 앱을 주 클라이언트로 발전시킨다. 기존 egui Rust 앱과 Rust 코어·서버·CLI·기기 실행·DB 구현은 보존한다. 현재 React 협업은 Yjs와 Rust 자체 서버, 장치별 IndexedDB 캐시를 사용한다. 무로그인 개인 저장은 새 요구이며 기존 협업 캐시만으로 완료됐다고 보지 않는다.

## Users

기획자, 디자이너, 개발자가 아이디어·문서·코드·실행 결과를 같은 캔버스에서 정리하고 검토한다. 외부 에이전트는 사용자의 모델과 계정으로 CLI를 호출한다.

## Product Purpose

새 프로젝트에 여러 캔버스를 만들고 다양한 오브젝트를 배치하며 팀원과 실시간으로 함께 수정한다. 셀프호스팅과 커스텀 오브젝트 확장이 필수다.

로그인 없이 바로 개인 캔버스에서 작업·저장·재열기하고, 협업이 필요하면 설정에서 로그인한다. 개인 문서는 선택한 경우에만 팀에 공유한다. 전체 오브젝트를 테스트 캔버스에 배치해 종류별 UX를 평가하고 개선한다. 구체적인 미완료 항목과 완료 조건은 [TODO](TODO.md)에서 추적한다.

## Capabilities and Constraints

공유 문서와 로컬 프로세스·경로·비밀정보를 분리한다. AI 없이 수동 편집과 협업을 제공한다. WorkAnything 전용 AI 과금과 MCP는 이번 구현 범위에 포함하지 않는다. TODO 전체가 최종 범위이며 실제 검증 전에는 완료로 표시하지 않는다.

## Brand Commitments

이름은 WorkAnything이며 UI는 한국어 중심이다. FigJam에 가까운 협업 캔버스가 제품 포지션이다. 제공된 Pen 화면은 배치·상호작용 참고이며 제품 동작의 증거가 아니다.

## Evidence on Hand

README.md, TODO.md, docs/design, docs/research, docs/features, docs/screenshots에 요구와 관찰 자료가 있다. 제품 완료 증거와 구분한다.

## Product Principles

- 캔버스의 콘텐츠가 중심이며 제어 UI는 주변에 배치한다.
- 동일한 문서·권한·변경 계약을 UI와 CLI가 사용한다.
- 저장·오프라인·권한 상태를 명시하며 미동기화 데이터를 보존한다.
