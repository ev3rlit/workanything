# 레이아웃·래스터 실제 화면

[생산 웹 실제 3경로](../../design/evidence/2026-10-21-layout-raster.json)와 연결한다. 최초 3개 실패와 수정 뒤 실행을 모두 보존했다. [manifest](manifest.json)는 원본 경로·해시를 기록한다.

- [두 사용자 레이아웃 행렬](layout-matrix.png): 가로/세로·30정렬 조합, Hug/Fill·free/absolute·clip/overflow. 실제 치수는 실행 보고서의 matrix JSON assertion과 대응한다.
- [음수 좌표의 합성 PNG](raster-combined.png): 변수 metadata가 출력 영역을 넓히지 않으며 빈 공간은 투명하다.
- [부모 Fill을 상속한 선택 출력](raster-derived-fill-leaf.png), [Hug 선택 출력](raster-derived-hug-export.png): 원본 저장 숫자 대신 실제 파생 치수의 2배 출력이다.

PNG/JPEG/WebP 원본·개별 ZIP과 PDF는 `.analysis`의 고유 실행 디렉터리에 남겼다. 회전·경계 밖 그림자의 visual bounds 확대와 전체 renderer 일치를 뜻하지 않는다.

최종 `f086ff0a`의 추가 5경로도 소스 변경 없이 통과했다. [색을 구분한 최종 geometry 행렬](layout-matrix-final.png), [상한 오류와 이전 생성 파일의 명시 재다운로드](raster-output-limit.png), [65개 출력 거부](raster-output-budget.png)를 원본 복사했다. 오류 전 생성한 파일을 최신 문서라고 재주장하지 않고 시각/크기를 표시하며 창 닫기 때 Blob URL 해제를 실제 검사했다.
