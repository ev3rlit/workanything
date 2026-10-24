# React 오브젝트 UX 화면 · 2026-10-23

[실행·문제·재검증 기록](../../design/object-ux-2026-10-23.md)을 함께 읽는다. 이 폴더는 허구의 자료를 사용한 새 평가 화면이며 기존 2026-10-21 기능 검증을 대체하거나 새 경로의 통과로 재사용하지 않는다.

`before/`에는 실제 수정 전 긴 본문, 첫 입력, 숨겨진 modal 포인터 차단과 좁은 창 패널 충돌의 원본을 보존했다. [manifest](before/manifest.json)에 출처·SHA-256을 기록했다. `hidden-modal-pointer.json`은 표시된 reset 버튼의 hit가 HTML이고 크기 0의 열린 modal이 남았던 실제 DOM 진단이며 인증정보를 포함하지 않는다.

수정 후 전체/개별 화면과 실행 manifest는 해당 실행이 완료된 뒤 새 폴더에 추가한다. `.analysis`의 auth storageState·토큰·프로필·서버 저장소는 공개 화면 자료로 복사하지 않는다.

[기본 전종·관리 UI 새 실행](baseline-170109Z/README.md): 35종·변형 74사례와 library 연결/독립 삽입 2사례의 개별 원본, 좁은 크기, 390/1024/1440 창, 50/200%·DPI 2, viewer/회수·오프라인을 보존했다. manifest의 브라우저·소스·서버 hash와 실행 한계를 함께 읽는다.

[생산 웹 전종·상세·개인 4 test](2026-10-22T17-14-06-241Z-rYgYFI/README.md): 별도 생산 빌드에서 기본 74사례와 관리 삽입 2사례, JSON Schema·상세·개인 Bundle/35종 입력을 실행했다.

[생산 웹·실제 Electron·확장/라이브러리 수명 6 test](2026-10-22T18-10-50-901Z-wCUf8c/README.md): 기본 배치는 SKIP인 새 실행이다. M01~03 누락/실패 복구, M05 설명 공동 편집·자기 undo·viewer·문서함, 개인/Electron35종+확장 fallback·저장·종료복원, 확장 v1/v2 migration·제거/재설치와 library 권한 회수·portable 복구를 별도 결과로 남겼다.

[코드·미디어 상세 및 실제 Electron 원본 보기](media-detail/README.md): 5종 상세 입력·손상 복구·두 사용자 의견/undo/viewer와 기기 승인·명시 코드 실행·내부 원본 이미지 보기의 개별 원본을 보존했다.

[데이터5종 상세 상태와 표 헤더 개선](data-detail/README.md): 깊은 JSON 검색·비교·오류 복구, 대형 표·CSV 왕복·협업, OpenAPI schema, 결정 투표·의견, 좁은 보드의 개별 원본을 보존했다.
# 개인 확장 화면 연결

[개인 확장 양모드 22단계의 전후 화면](personal-extensions/README.md)은 무로그인 브라우저·실제 Electron의 SDK·버전 변환·오류 복구·Bundle 재설치·확정 원문 복원을 별도로 추적한다.

[최신 전종74·후속20 실제검증 묶음](2026-10-22T19-53-52-541Z-9m7mBG/README.md)은296개원본과30개결과를보존한다. [긴Mermaid/hidden확장 수정전](before-detail/README.md)과같은fixture의입력·읽기·맥락복원을비교한다.
