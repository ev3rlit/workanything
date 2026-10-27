# Google Stitch 실제 화면 — 2026-10-25

로그인된 데스크톱 Chrome에서 Stitch 시작 화면과 기존 프로젝트를 직접 조작해 캡처한 **1920×815 JPEG 원본 10장**이다. 편집기 UI의 단계별 기능 노출을 보기 위한 자료다. 캔버스 내부의 F1 생성 웹사이트 디자인은 분석 대상에서 제외한다.

[벤치마크 분석](../../analysis/stitch-ux-2026-10-25/README.md)과 [구조화한 관찰](../../analysis/stitch-ux-2026-10-25/benchmark.json)을 함께 읽는다. 개인 캔버스 **Google Stitch · 미니멀 UX 벤치마크**(`f5ca37d1-b5b3-49a5-9945-62ffa6e5afe0`)에 저장했고 Electron에서 표시를 확인했다. [확인 기록](../../analysis/stitch-ux-2026-10-25/evidence-manifest.json)은 원본·개인 첨부 10개의 SHA-256 일치와 문서 재조회를 기록한다.

| 원본 | 화면에서 확인할 내용 | 직접 확인한 동작·한계 |
| --- | --- | --- |
| [01-editor-idle.jpg](01-editor-idle.jpg) | 넓은 캔버스, 가장자리 제어, 하단 입력창과 작은 Agent log | 최초 편집 화면. 줌 20%. |
| [02-project-menu.jpg](02-project-menu.jpg) | 프로젝트 관리 명령과 구분선 | 프로젝트 메뉴를 열었다. 삭제·공유·다운로드는 실행하지 않았다. |
| [03-home.jpg](03-home.jpg) | 중앙 입력창, App/Web, 보조 시작 버튼, 왼쪽 프로젝트 목록 | 프로젝트 목록으로 돌아가 실제 시작 화면을 확인했다. |
| [04-mode-disclosure.jpg](04-mode-disclosure.jpg) | 모드 이름·설명·모델 정보·현재 선택 표시 | 모드 메뉴를 열고 Escape로 닫았다. 모드를 변경하지 않았다. |
| [05-import-dialog.jpg](05-import-dialog.jpg) | DESIGN.md·파일·GitHub·웹사이트 등 가져오기 경로 | Start with your design을 열고 닫았다. 하단이 잘려 완료 버튼·폼 끝이 보이지 않으며 가져오기 미실행. |
| [06-agent-panel.jpg](06-agent-panel.jpg) | 로그 요약과 왼쪽의 상세 설명 패널 | 상세 패널 접기와 다시 열기 진입점을 확인했다. 생성 성공·복구 검증과 구분한다. |
| [07-object-selected.jpg](07-object-selected.jpg) | Generate·Modify·Preview·More, 선택 테두리, 대상 칩 | 실제 화면 오브젝트 클릭 후 나타난 상태. 줌 24%. |
| [08-modify-menu.jpg](08-modify-menu.jpg) | Modify 아래의 Edit·Annotate·DESIGN.md와 단축키 | 메뉴를 열고 Escape로 닫았다. 하위 편집 기능은 실행하지 않았다. |
| [09-preview-menu.jpg](09-preview-menu.jpg) | 새 탭·QR·기기 크기·Full Height | 메뉴만 확인했다. 미리보기·반응형·QR 공유 동작은 미검증. |
| [10-command-menu.jpg](10-command-menu.jpg) | 명령 검색 입력, 명령 목록과 단축키 | ⌘K로 열고 Escape로 닫았다. 검색 결과·명령 실행은 미검증. |

아래 PNG 3장은 Stitch 원본과 구분한 WorkAnything 결과 확인 화면이다.

| 결과 화면 | 확인 내용 |
| --- | --- |
| [11-workanything-overview.png](11-workanything-overview.png) | 개인 저장 상태, 제목·요약·원본 화면의 캔버스 배치 |
| [12-workanything-details.png](12-workanything-details.png) | 스크린샷과 관찰·해석·비용·적용안 문서 표시 |
| [13-workanything-recommendations.png](13-workanything-recommendations.png) | 하단 적용 우선순위와 후속 검증·관찰 한계 |

관찰 대상은 [Stitch 앱](https://stitch.withgoogle.com/)이다. [Google 공식 발표](https://blog.google/innovation-and-ai/models-and-research/google-labs/stitch-ai-ui-design/)의 무한 캔버스·프로젝트 문맥·DESIGN.md·미리보기 설명은 제품 방향의 교차 확인 자료로 사용했다.

Stitch 앱 버전 번호는 확인되지 않았다. 한 계정·한 데스크톱 뷰포트의 관찰이며 모바일·키보드 전체 흐름·접근성·성능·실시간 협업·오류 복구는 확인하지 않았다. 특히 `01`과 `07`은 줌과 패널 상태가 달라 공간 비용을 정량 비교하면 안 된다. 캡처와 메뉴 조작만으로 작업 시간·오류율·학습 비용의 개선을 주장하지 않는다.
